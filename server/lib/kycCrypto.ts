import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { keyIdFor } from './backupCrypto'
import { logDiagnostic, logInfo } from './logger'
import { getUploadsDir } from './paths'
import { loadMachineSecrets, updateMachineSecrets } from './secretStore'

/**
 * Encryption at rest for customer KYC data: the Aadhaar and PAN numbers in the
 * customers table, and the uploaded KYC scans, customer photos and pledge item
 * photos in the uploads folder. Shop logos and signatures stay plain.
 *
 * AES-256-GCM with a random key per installation, held in the OS secure store
 * (see secretStore.ts), never in the data folder. Each value and file names the
 * key it was sealed with, so keys can be added later without re-encrypting.
 *
 * So that a backup restored on another computer can still be read, each key
 * is also kept inside the database wrapped by the backup data key
 * (kyc_key_wraps). That key is itself in the secure store, and every encrypted
 * backup carries it wrapped by the backup password and recovery key.
 */

export type KycField = 'aadhaar' | 'pan'

const KEY_LENGTH = 32
const IV_LENGTH = 12
const TAG_LENGTH = 16
const KEY_ID_LENGTH = 16

/** Column value: `pdk1:<keyId>:<iv>:<ciphertext+tag>`, base64url parts. */
const FIELD_PREFIX = 'pdk1:'

/** File: MAGIC (8) | keyId (16 ASCII) | iv (12) | ciphertext | tag (16). */
const FILE_MAGIC = Buffer.from([0x50, 0x44, 0x4b, 0x59, 0x43, 0x00, 0x01, 0x0a]) // "PDKYC\0\1\n"
const FILE_HEADER_LENGTH = FILE_MAGIC.length + KEY_ID_LENGTH + IV_LENGTH

// ---------------------------------------------------------------------------
// Key ring

function keyFor(id: string): Buffer | undefined {
  const encoded = loadMachineSecrets().kycKeys[id]
  return encoded ? Buffer.from(encoded, 'base64') : undefined
}

/** The current key, created (and stored) the first time it is needed. */
function currentKey(): { id: string; key: Buffer } {
  const secrets = loadMachineSecrets()
  if (secrets.kycCurrent && secrets.kycKeys[secrets.kycCurrent]) {
    return { id: secrets.kycCurrent, key: Buffer.from(secrets.kycKeys[secrets.kycCurrent], 'base64') }
  }
  const key = randomBytes(KEY_LENGTH)
  const id = keyIdFor(key)
  updateMachineSecrets((next) => {
    next.kycKeys[id] = key.toString('base64')
    next.kycCurrent = id
  })
  logInfo('database', `Created the customer KYC encryption key ${id}`)
  return { id, key }
}

/** Makes sure a key exists before any request needs one. */
export function ensureKycKey(): void {
  currentKey()
}

function addKeys(keys: Buffer[]): number {
  const secrets = loadMachineSecrets()
  const missing = keys.filter((key) => !secrets.kycKeys[keyIdFor(key)])
  if (missing.length === 0) return 0
  updateMachineSecrets((next) => {
    for (const key of missing) next.kycKeys[keyIdFor(key)] = key.toString('base64')
  })
  return missing.length
}

// ---------------------------------------------------------------------------
// Column values

function fieldAad(field: KycField, keyId: string): Buffer {
  return Buffer.from(`pawndesk-kyc:customers.${field}:${keyId}`)
}

export function isSealedValue(stored: string | null | undefined): boolean {
  return typeof stored === 'string' && stored.startsWith(FIELD_PREFIX)
}

function sealedKeyId(stored: string): string | null {
  const id = stored.slice(FIELD_PREFIX.length).split(':')[0] ?? ''
  return id.length === KEY_ID_LENGTH ? id : null
}

export function sealValue(plain: string, field: KycField): string {
  if (plain === '') return ''
  const { id, key } = currentKey()
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(fieldAad(field, id))
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final(), cipher.getAuthTag()])
  return `${FIELD_PREFIX}${id}:${iv.toString('base64url')}:${body.toString('base64url')}`
}

/** The plain value, or null when it was sealed with a key this computer does not have. */
export function openValue(stored: string | null | undefined, field: KycField): string | null {
  if (!stored) return ''
  if (!isSealedValue(stored)) return stored
  const [id, ivPart, bodyPart] = stored.slice(FIELD_PREFIX.length).split(':')
  const key = id ? keyFor(id) : undefined
  if (!key || !ivPart || !bodyPart) return null
  try {
    const body = Buffer.from(bodyPart, 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivPart, 'base64url'))
    decipher.setAAD(fieldAad(field, id))
    decipher.setAuthTag(body.subarray(body.length - TAG_LENGTH))
    return Buffer.concat([decipher.update(body.subarray(0, body.length - TAG_LENGTH)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

/** What the screens show: a value that cannot be opened here shows as blank. */
export function displayValue(stored: string | null | undefined, field: KycField): string {
  return openValue(stored, field) ?? ''
}

/**
 * Value to store when a customer is saved. A locked value comes to the form as
 * blank; saving the form for another reason (a new phone number) must not wipe
 * it, because it may still be recovered from a backup.
 */
export function sealForSave(input: string, existing: string | null | undefined, field: KycField): string {
  const existingPlain = openValue(existing, field)
  if (existingPlain === null && input === '') return existing ?? ''
  if (existingPlain === input && isSealedValue(existing) && sealedKeyId(existing ?? '') === currentKey().id) {
    return existing ?? ''
  }
  return sealValue(input, field)
}

/** For workbooks and other exports that leave the app: only the last four characters. */
export function maskedValue(stored: string | null | undefined, field: KycField): string {
  const plain = openValue(stored, field)
  if (plain === null) return '(locked)'
  const clean = plain.replace(/\s/g, '')
  if (clean.length <= 4) return clean
  const tail = clean.slice(-4)
  return field === 'aadhaar' ? `XXXX XXXX ${tail}` : `${'X'.repeat(clean.length - 4)}${tail}`
}

// ---------------------------------------------------------------------------
// Files

export function isSealedBuffer(bytes: Buffer): boolean {
  return bytes.length >= FILE_HEADER_LENGTH + TAG_LENGTH && bytes.subarray(0, FILE_MAGIC.length).equals(FILE_MAGIC)
}

export function sealBuffer(plain: Buffer): Buffer {
  const { id, key } = currentKey()
  const iv = randomBytes(IV_LENGTH)
  const header = Buffer.concat([FILE_MAGIC, Buffer.from(id, 'ascii'), iv])
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(header.subarray(0, FILE_MAGIC.length + KEY_ID_LENGTH))
  return Buffer.concat([header, cipher.update(plain), cipher.final(), cipher.getAuthTag()])
}

/** Plain bytes of a sealed file, or null when its key is not on this computer or it is damaged. */
export function openSealedBuffer(sealed: Buffer): Buffer | null {
  if (!isSealedBuffer(sealed)) return null
  const id = sealed.subarray(FILE_MAGIC.length, FILE_MAGIC.length + KEY_ID_LENGTH).toString('ascii')
  const key = keyFor(id)
  if (!key) return null
  const iv = sealed.subarray(FILE_MAGIC.length + KEY_ID_LENGTH, FILE_HEADER_LENGTH)
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(sealed.subarray(0, FILE_MAGIC.length + KEY_ID_LENGTH))
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_LENGTH))
    return Buffer.concat([decipher.update(sealed.subarray(FILE_HEADER_LENGTH, sealed.length - TAG_LENGTH)), decipher.final()])
  } catch {
    return null
  }
}

export function isSealedFile(filePath: string): boolean {
  const header = Buffer.alloc(FILE_MAGIC.length)
  let fd: number | null = null
  try {
    fd = openSync(filePath, 'r')
    const read = readSync(fd, header, 0, header.length, 0)
    return read === header.length && header.equals(FILE_MAGIC)
  } catch {
    return false
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/** Writes an upload already sealed, so the plain bytes never touch the disk. */
export function writeSealedFile(filePath: string, plain: Buffer): void {
  const partial = `${filePath}.sealing`
  writeFileSync(partial, sealBuffer(plain))
  renameSync(partial, filePath)
}

/** Seals a plain file where it lies. Returns false when it was already sealed or is missing. */
export function sealFileInPlace(filePath: string): boolean {
  if (!existsSync(filePath) || isSealedFile(filePath)) return false
  writeSealedFile(filePath, readFileSync(filePath))
  return true
}

// ---------------------------------------------------------------------------
// Key wraps kept in the database, so a restored backup can recover its keys

function wrapAad(kycKeyId: string, backupKeyId: string): Buffer {
  return Buffer.from(`pawndesk-kyc-wrap:${kycKeyId}:${backupKeyId}`)
}

/** Stores every KYC key wrapped by the backup data key, when backup encryption is on. */
export function syncKycKeyWraps(db: Database.Database): void {
  const secrets = loadMachineSecrets()
  if (!secrets.backupDek) return
  const dek = Buffer.from(secrets.backupDek, 'base64')
  const backupKeyId = keyIdFor(dek)
  const existing = new Set(
    (
      db.prepare('SELECT kyc_key_id FROM kyc_key_wraps WHERE backup_key_id = ?').all(backupKeyId) as {
        kyc_key_id: string
      }[]
    ).map((row) => row.kyc_key_id),
  )
  const insert = db.prepare(
    'INSERT OR REPLACE INTO kyc_key_wraps (kyc_key_id, backup_key_id, iv, ct) VALUES (?, ?, ?, ?)',
  )
  const apply = db.transaction(() => {
    for (const [kycKeyId, encoded] of Object.entries(secrets.kycKeys)) {
      if (existing.has(kycKeyId)) continue
      const iv = randomBytes(IV_LENGTH)
      const cipher = createCipheriv('aes-256-gcm', dek, iv)
      cipher.setAAD(wrapAad(kycKeyId, backupKeyId))
      const ct = Buffer.concat([cipher.update(Buffer.from(encoded, 'base64')), cipher.final(), cipher.getAuthTag()])
      insert.run(kycKeyId, backupKeyId, iv.toString('base64'), ct.toString('base64'))
    }
  })
  apply()
}

/** Adds the KYC keys a restored database carries under this backup data key. Returns how many were new. */
export function recoverKycKeysFromWraps(db: Database.Database, dek: Buffer): number {
  const backupKeyId = keyIdFor(dek)
  const rows = db
    .prepare('SELECT kyc_key_id, iv, ct FROM kyc_key_wraps WHERE backup_key_id = ?')
    .all(backupKeyId) as { kyc_key_id: string; iv: string; ct: string }[]
  const keys: Buffer[] = []
  for (const row of rows) {
    try {
      const body = Buffer.from(row.ct, 'base64')
      const decipher = createDecipheriv('aes-256-gcm', dek, Buffer.from(row.iv, 'base64'))
      decipher.setAAD(wrapAad(row.kyc_key_id, backupKeyId))
      decipher.setAuthTag(body.subarray(body.length - TAG_LENGTH))
      const key = Buffer.concat([decipher.update(body.subarray(0, body.length - TAG_LENGTH)), decipher.final()])
      if (key.length === KEY_LENGTH && keyIdFor(key) === row.kyc_key_id) keys.push(key)
    } catch (error) {
      logDiagnostic('backup', `KYC key ${row.kyc_key_id} could not be unwrapped`, error)
    }
  }
  const added = addKeys(keys)
  if (added > 0) logInfo('backup', `Recovered ${added} customer KYC key(s) from the restored backup`)
  return added
}

// ---------------------------------------------------------------------------
// Sealing what is not sealed yet

function uploadPathOf(stored: string): string | null {
  const name = stored.startsWith('/uploads/') ? stored.slice('/uploads/'.length) : ''
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) return null
  return join(getUploadsDir(), name)
}

/** Every upload that holds customer data. */
export function kycUploadNames(db: Database.Database): Set<string> {
  const rows = db
    .prepare('SELECT path FROM customer_documents UNION SELECT path FROM pledge_photos')
    .all() as { path: string }[]
  const names = new Set<string>()
  for (const row of rows) {
    if (row.path.startsWith('/uploads/')) names.add(row.path.slice('/uploads/'.length))
  }
  return names
}

/**
 * Encrypts plain Aadhaar/PAN values and KYC files: the first start after this
 * update, and after a restore of an older backup or one from the full
 * JewelTrackerPro app. Values sealed with an older key that is still on this
 * computer move to the current key. Values whose key is missing are left alone.
 */
export function sealKycData(db: Database.Database): { values: number; files: number } {
  const { id: currentId } = currentKey()
  const rows = db
    .prepare(`SELECT id, aadhaar, pan FROM customers WHERE aadhaar <> '' OR pan <> ''`)
    .all() as { id: number; aadhaar: string; pan: string }[]
  const update = db.prepare('UPDATE customers SET aadhaar = ?, pan = ? WHERE id = ?')
  let values = 0
  const reseal = (stored: string, field: KycField): string => {
    if (!stored) return stored
    if (isSealedValue(stored) && sealedKeyId(stored) === currentId) return stored
    const plain = openValue(stored, field)
    if (plain === null) return stored
    values += 1
    return sealValue(plain, field)
  }
  db.transaction(() => {
    for (const row of rows) {
      const aadhaar = reseal(row.aadhaar, 'aadhaar')
      const pan = reseal(row.pan, 'pan')
      if (aadhaar !== row.aadhaar || pan !== row.pan) update.run(aadhaar, pan, row.id)
    }
  })()

  let files = 0
  for (const name of kycUploadNames(db)) {
    const path = uploadPathOf(`/uploads/${name}`)
    if (!path) continue
    try {
      if (sealFileInPlace(path)) files += 1
    } catch (error) {
      logDiagnostic('database', `KYC file ${name} could not be encrypted`, error)
      rmSync(`${path}.sealing`, { force: true })
    }
  }
  if (values > 0 || files > 0) {
    logInfo('database', `Encrypted ${values} Aadhaar/PAN value(s) and ${files} KYC file(s)`)
  }
  return { values, files }
}

/** Customers whose Aadhaar or PAN was sealed with a key this computer does not have. */
export function countLockedKycCustomers(db: Database.Database): number {
  const rows = db
    .prepare(`SELECT aadhaar, pan FROM customers WHERE aadhaar LIKE 'pdk1:%' OR pan LIKE 'pdk1:%'`)
    .all() as { aadhaar: string; pan: string }[]
  return rows.filter((row) => openValue(row.aadhaar, 'aadhaar') === null || openValue(row.pan, 'pan') === null)
    .length
}

/** Everything a database needs once it is open: a key, sealed data, and wraps for backups. */
export function prepareKycProtection(db: Database.Database): void {
  ensureKycKey()
  sealKycData(db)
  syncKycKeyWraps(db)
}
