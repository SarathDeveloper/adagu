import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import type { BackupEncryptionStatus } from '@shared/types'
import {
  type BackupKeyMaterial,
  type BackupSecret,
  BackupSecretError,
  createKeyMaterial,
  keyIdFor,
  type KeyWrap,
  rewrapPassword,
  unlockWraps,
} from '../lib/backupCrypto'
import { HttpError } from '../lib/http'
import {
  countLockedKycCustomers,
  recoverKycKeysFromWraps,
  sealKycData,
  syncKycKeyWraps,
} from '../lib/kycCrypto'
import { logInfo } from '../lib/logger'
import { getDataDir } from '../lib/paths'
import { loadMachineSecrets, updateMachineSecrets } from '../lib/secretStore'

/**
 * This computer's backup key. The file in the app data folder holds only the
 * key's fingerprint and its password/recovery-key wraps. The data key itself
 * is in the OS secure store (secretStore.ts), because the KYC keys are wrapped
 * by it inside the database: with it in the folder, a copy of the folder would
 * open every Aadhaar/PAN number.
 *
 * Version 1 files kept the data key in the clear; the first load moves it.
 */
const KEY_FILE = 'backup-key.json'

type StoredKey = {
  v: 1 | 2
  /** Only in version 1 files. */
  dek?: string
  keyId: string
  wraps: KeyWrap[]
  createdAt: string
}

export const MIN_BACKUP_PASSWORD_LENGTH = 8

export const BACKUP_KEY_LOCKED_MESSAGE =
  "Backup encryption is locked on this computer. Unlock it in Settings → Backup with the backup password or recovery key."

function keyFilePath(): string {
  return join(getDataDir(), KEY_FILE)
}

function readStoredKey(): StoredKey | null {
  const path = keyFilePath()
  if (!existsSync(path)) return null
  const stored = JSON.parse(readFileSync(path, 'utf8')) as StoredKey
  if ((stored.v !== 1 && stored.v !== 2) || typeof stored.keyId !== 'string' || !Array.isArray(stored.wraps)) {
    throw new Error('The backup key file on this computer is damaged')
  }
  return stored
}

function writeStoredKey(material: BackupKeyMaterial, createdAt: string): void {
  const stored: StoredKey = { v: 2, keyId: material.keyId, wraps: material.wraps, createdAt }
  const path = keyFilePath()
  const partial = `${path}.tmp`
  writeFileSync(partial, JSON.stringify(stored), { mode: 0o600 })
  renameSync(partial, path)
}

function storeDek(dek: Buffer): void {
  const encoded = dek.toString('base64')
  if (loadMachineSecrets().backupDek === encoded) return
  updateMachineSecrets((next) => {
    next.backupDek = encoded
  })
}

/** The data key from the secure store, when it matches this key file. */
function dekFromStore(keyId: string): Buffer | null {
  const encoded = loadMachineSecrets().backupDek
  if (!encoded) return null
  const dek = Buffer.from(encoded, 'base64')
  return dek.length === 32 && keyIdFor(dek) === keyId ? dek : null
}

export function loadBackupKey(): BackupKeyMaterial | null {
  const stored = readStoredKey()
  if (!stored) return null
  if (stored.dek) {
    const dek = Buffer.from(stored.dek, 'base64')
    if (dek.length !== 32 || keyIdFor(dek) !== stored.keyId) {
      throw new Error('The backup key file on this computer is damaged')
    }
    // Store first, then drop it from the file, so it is never in neither place.
    const material = { dek, keyId: stored.keyId, wraps: stored.wraps }
    storeDek(dek)
    writeStoredKey(material, stored.createdAt)
    logInfo('backup', "Moved the backup data key into this computer's secure store")
    return material
  }
  const dek = dekFromStore(stored.keyId)
  if (!dek) {
    throw new HttpError(409, BACKUP_KEY_LOCKED_MESSAGE)
  }
  return { dek, keyId: stored.keyId, wraps: stored.wraps }
}

/** Startup: move a version 1 key into the secure store. A locked key is reported, not fatal. */
export function migrateBackupKeyFile(): void {
  try {
    loadBackupKey()
  } catch {
    // Locked or damaged: the Backup screen says so, and exports refuse to run.
  }
}

function readCreatedAt(): string | null {
  try {
    return readStoredKey()?.createdAt ?? null
  } catch {
    return null
  }
}

function saveBackupKey(material: BackupKeyMaterial, createdAt = new Date().toISOString()): void {
  storeDek(material.dek)
  writeStoredKey(material, createdAt)
}

function isLocked(): boolean {
  try {
    loadBackupKey()
    return false
  } catch (error) {
    return error instanceof HttpError && error.status === 409
  }
}

export function getBackupEncryptionStatus(db: Database.Database): BackupEncryptionStatus {
  const enabled = existsSync(keyFilePath())
  return {
    enabled,
    createdAt: enabled ? readCreatedAt() : null,
    locked: enabled && isLocked(),
    lockedKycCustomers: countLockedKycCustomers(db),
  }
}

function assertPassword(password: string): void {
  if (password.length < MIN_BACKUP_PASSWORD_LENGTH) {
    throw new HttpError(400, `The backup password must be at least ${MIN_BACKUP_PASSWORD_LENGTH} characters`)
  }
}

/** Turns encryption on. Returns the recovery key, which is shown once and never stored. */
export async function enableBackupEncryption(
  db: Database.Database,
  password: string,
): Promise<{ recoveryKey: string }> {
  assertPassword(password)
  if (existsSync(keyFilePath())) {
    throw new HttpError(409, 'Backup encryption is already on. Change the password instead.')
  }
  const { material, recoveryKey } = await createKeyMaterial(password)
  saveBackupKey(material)
  syncKycKeyWraps(db)
  return { recoveryKey }
}

async function unlockStoredKey(stored: StoredKey, secret: BackupSecret, wrongMessage: string): Promise<Buffer> {
  try {
    return await unlockWraps(stored.wraps, stored.keyId, secret)
  } catch (error) {
    if (error instanceof BackupSecretError) {
      throw new HttpError(400, wrongMessage)
    }
    throw error
  }
}

/** New password for the same key. Needs the current password or the recovery key. */
export async function changeBackupPassword(secret: BackupSecret, newPassword: string): Promise<void> {
  assertPassword(newPassword)
  const stored = readStoredKey()
  if (!stored) {
    throw new HttpError(400, 'Backup encryption is not on')
  }
  const dek = await unlockStoredKey(stored, secret, 'The current password or recovery key is not correct')
  saveBackupKey(await rewrapPassword({ dek, keyId: stored.keyId, wraps: stored.wraps }, newPassword), stored.createdAt)
}

/**
 * Puts the backup data key back into the secure store after it was lost (the
 * data folder moved to another computer or Windows user), then recovers the
 * customer KYC keys that the database keeps wrapped by it.
 */
export async function unlockBackupEncryption(db: Database.Database, secret: BackupSecret): Promise<void> {
  const stored = readStoredKey()
  if (!stored) {
    throw new HttpError(400, 'Backup encryption is not on')
  }
  const dek = await unlockStoredKey(stored, secret, 'The backup password or recovery key is not correct')
  storeDek(dek)
  if (stored.dek) writeStoredKey({ dek, keyId: stored.keyId, wraps: stored.wraps }, stored.createdAt)
  recoverKycKeysFromWraps(db, dek)
  sealKycData(db)
  syncKycKeyWraps(db)
}

/**
 * After an encrypted backup is restored on a computer with no key of its own,
 * keep that backup's key so the off-machine copies it finds can be read and new
 * backups stay encrypted with the same password and recovery key.
 */
export function adoptBackupKey(dek: Buffer, wraps: KeyWrap[]): boolean {
  if (existsSync(keyFilePath())) return false
  saveBackupKey({ dek, keyId: keyIdFor(dek), wraps })
  return true
}

export function removeBackupKeyForTests(): void {
  rmSync(keyFilePath(), { force: true })
  if (loadMachineSecrets().backupDek) {
    updateMachineSecrets((next) => {
      next.backupDek = null
    })
  }
}
