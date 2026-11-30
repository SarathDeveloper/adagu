import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { RequestHandler } from 'express'
import { userHasFeature } from '../auth/middleware'
import { getDatabase } from '../db'
import { isSealedBuffer, openSealedBuffer } from '../lib/kycCrypto'
import { logDiagnostic } from '../lib/logger'
import { getUploadsDir } from '../lib/paths'
import { getShopSetting, SHOP_MEDIA_SETTING_KEYS } from '../lib/settingsStore'

const CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.pdf': 'application/pdf',
}

/** UUID-style names the app writes, plus any other plain PNG/JPEG/PDF name a backup restored. */
const UPLOAD_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g|pdf)$/i

function basenameOf(stored: string): string {
  const slash = Math.max(stored.lastIndexOf('/'), stored.lastIndexOf('\\'))
  return slash >= 0 ? stored.slice(slash + 1) : stored
}

function shopMediaNames(): Set<string> {
  const db = getDatabase()
  const names = new Set<string>()
  for (const key of SHOP_MEDIA_SETTING_KEYS) {
    const value = getShopSetting(db, key, '').trim()
    if (value) names.add(basenameOf(value))
  }
  return names
}

function notFound(res: Parameters<RequestHandler>[1]): void {
  res.status(404).json({ error: 'Not found' })
}

/**
 * Serves /uploads/<name>.
 *
 * Shop letterhead images are public and cached for a year (UUID names are
 * never reused). Everything else (Aadhaar/PAN scans, customer photos, pledge
 * item photos, and any file not known to be shop media) needs a signed-in user
 * with customer or Adagu access, is decrypted here, and is sent with
 * `no-store` so it is never written to the webview's disk cache.
 */
export const serveUpload: RequestHandler = (req, res) => {
  const name = typeof req.params.name === 'string' ? req.params.name : ''
  if (!UPLOAD_NAME.test(name) || name.includes('..')) {
    notFound(res)
    return
  }
  const filePath = join(getUploadsDir(), name)
  const contentType = CONTENT_TYPES[extname(name).toLowerCase()]
  if (!contentType) {
    notFound(res)
    return
  }

  if (shopMediaNames().has(name)) {
    if (!existsSync(filePath)) {
      notFound(res)
      return
    }
    res.sendFile(filePath, { maxAge: '365d', immutable: true, dotfiles: 'deny' })
    return
  }

  // Unauthorised callers get the same 404 as a missing file, so the response
  // does not confirm which customer files exist.
  const user = req.user
  if (!user || user.mustChangePassword) {
    notFound(res)
    return
  }
  if (!userHasFeature(req, 'customers') && !userHasFeature(req, 'adagu')) {
    notFound(res)
    return
  }
  if (!existsSync(filePath)) {
    notFound(res)
    return
  }

  let bytes: Buffer = readFileSync(filePath)
  if (isSealedBuffer(bytes)) {
    const opened = openSealedBuffer(bytes)
    if (!opened) {
      logDiagnostic('application', `Upload ${name} is encrypted with a key this computer does not have`)
      res.status(410).json({ error: 'This file was encrypted on another computer and cannot be opened here' })
      return
    }
    bytes = opened
  }
  res.setHeader('Content-Type', contentType)
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('Content-Disposition', 'inline')
  res.setHeader('Content-Length', String(bytes.length))
  res.end(req.method === 'HEAD' ? undefined : bytes)
}
