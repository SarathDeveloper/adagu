import { Router } from 'express'
import { changePasswordSchema, loginSchema, navOrderSchema } from '@shared/schemas'
import { getDatabase } from '../db'
import { asyncHandler, HttpError, parseBody } from '../lib/http'
import { burnPasswordCheck, hashPasswordToHex, verifyPasswordAsync } from '../auth/password'
import {
  clearSessionCookieValue,
  createSession,
  destroySession,
  destroySessionsForUser,
  parseCookies,
  SESSION_COOKIE,
  sessionCookieValue,
} from '../auth/session'
import { findUserById, findUserByUsername, mapUser } from '../auth/users'
import { requireAuth } from '../auth/middleware'

const router = Router()

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const input = parseBody(loginSchema, req.body)
    // No lockout after wrong passwords: staff mistype at the counter, and a
    // wait only gets in their way. The API only answers on this computer.
    const db = getDatabase()
    const row = findUserByUsername(db, input.username)
    const valid =
      row && row.active === 1
        ? await verifyPasswordAsync(input.password, row.password_hash, row.password_salt)
        : (await burnPasswordCheck(input.password), false)
    if (!row || !valid) {
      throw new HttpError(401, 'Invalid username or password')
    }
    const session = createSession({ id: row.id, username: row.username, role: row.role })
    res.setHeader('Set-Cookie', sessionCookieValue(session.id))
    res.json(mapUser(db, row))
  }),
)

router.post(
  '/logout',
  asyncHandler((req, res) => {
    const cookies = parseCookies(req.headers.cookie)
    destroySession(cookies[SESSION_COOKIE])
    res.setHeader('Set-Cookie', clearSessionCookieValue())
    // Drop anything the webview cached for this origin. KYC files are sent
    // no-store, but builds before that cached them for a year.
    res.setHeader('Clear-Site-Data', '"cache"')
    res.status(204).end()
  }),
)

/** Save the signed-in person's own sidebar order. An empty list resets it. */
router.put(
  '/me/nav-order',
  requireAuth,
  asyncHandler((req, res) => {
    const input = parseBody(navOrderSchema, req.body)
    const db = getDatabase()
    const userId = req.user!.id
    db.prepare('UPDATE users SET nav_order = ? WHERE id = ?').run(
      input.order.length ? JSON.stringify(input.order) : '',
      userId,
    )
    const row = findUserById(db, userId)
    if (!row) throw new HttpError(404, 'User not found')
    res.json(mapUser(db, row))
  }),
)

router.get(
  '/me',
  requireAuth,
  asyncHandler((req, res) => {
    res.json(req.user)
  }),
)

router.post(
  '/change-password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const input = parseBody(changePasswordSchema, req.body)
    const db = getDatabase()
    const row = findUserById(db, req.user!.id)
    if (!row) {
      throw new HttpError(401, 'Authentication required')
    }
    if (!(await verifyPasswordAsync(input.currentPassword, row.password_hash, row.password_salt))) {
      throw new HttpError(400, 'Current password is incorrect')
    }
    // The forced change exists to replace a password someone else knows (the
    // default admin123, or one an admin typed in), so it has to be different.
    if (input.newPassword === input.currentPassword) {
      throw new HttpError(400, 'Choose a new password that is different from the current one')
    }
    const { hashHex, saltHex } = hashPasswordToHex(input.newPassword)
    db.prepare(
      `UPDATE users SET password_hash = ?, password_salt = ?, must_change_password = 0 WHERE id = ?`,
    ).run(hashHex, saltHex, row.id)
    // Anyone else signed in with the old password is signed out; this browser
    // gets a fresh session so the person changing it stays signed in.
    destroySessionsForUser(row.id)
    const session = createSession({ id: row.id, username: row.username, role: row.role })
    res.setHeader('Set-Cookie', sessionCookieValue(session.id))
    const updated = findUserById(db, row.id)!
    res.json(mapUser(db, updated))
  }),
)

export default router
