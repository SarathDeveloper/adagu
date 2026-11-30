import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { logDiagnostic, logInfo } from './logger'
import { getDataDir } from './paths'

/**
 * Keys that must never sit in the app data folder in the clear: the key that
 * encrypts customer Aadhaar/PAN numbers and KYC files, and the backup data key.
 *
 * - Windows: protected with DPAPI for the signed-in Windows user, through the
 *   PowerShell that ships with Windows. The `.dpapi` file in the data folder is
 *   useless on another computer or to another Windows user.
 * - macOS: kept in the user's login Keychain.
 * - Tests, E2E and other platforms: a plain JSON file, which protects nothing.
 *   `PAWNDESK_SECRET_STORE=file` forces this, as an escape hatch for a Windows
 *   PC whose policy blocks PowerShell.
 *
 * Everything is read once and cached; writes are rare (first start, turning on
 * backup encryption, a restore) and are read back to prove they landed.
 */

export type MachineSecrets = {
  v: 1
  /** keyId → base64 AES-256 key. Old keys are kept so older data still opens. */
  kycKeys: Record<string, string>
  /** The key new Aadhaar/PAN values and KYC files are encrypted with. */
  kycCurrent: string | null
  /** The backup data key (base64), when backup encryption is on. */
  backupDek: string | null
}

export type SecretStoreKind = 'dpapi' | 'keychain' | 'file'

const DPAPI_FILE = 'machine-secrets.dpapi'
const PLAIN_FILE = 'machine-secrets.json'
const UNREADABLE_MARK = '.unreadable-'
const KEYCHAIN_SERVICE = 'com.pawndesk.desktop.secrets'
/** Extra DPAPI entropy, so a generic "unprotect everything" tool does not open the file by accident. */
const DPAPI_ENTROPY = Buffer.from('PawnDesk machine secrets v1').toString('base64')

export class SecretStoreError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'SecretStoreError'
  }
}

export function emptySecrets(): MachineSecrets {
  return { v: 1, kycKeys: {}, kycCurrent: null, backupDek: null }
}

export function secretStoreKind(): SecretStoreKind {
  const forced = process.env.PAWNDESK_SECRET_STORE
  if (forced === 'file' || forced === 'dpapi' || forced === 'keychain') return forced
  if (process.env.VITEST || process.env.PAWNDESK_E2E === '1') return 'file'
  if (process.platform === 'win32') return 'dpapi'
  if (process.platform === 'darwin') return 'keychain'
  return 'file'
}

// ---------------------------------------------------------------------------
// Windows DPAPI through Windows PowerShell 5.1 (present on every Windows 10/11).

function powershellPath(): string {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
  // A full path, so a powershell.exe earlier on PATH is never picked up.
  return join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

function dpapi(operation: 'Protect' | 'Unprotect', inputBase64: string): string {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$data = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
    `$entropy = [Convert]::FromBase64String('${DPAPI_ENTROPY}')`,
    `$out = [Security.Cryptography.ProtectedData]::${operation}($data, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)`,
    '[Console]::Out.Write([Convert]::ToBase64String($out))',
  ].join('; ')
  const result = spawnSync(
    powershellPath(),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { input: inputBase64, encoding: 'utf8', windowsHide: true, timeout: 60_000, maxBuffer: 1024 * 1024 },
  )
  if (result.error || result.status !== 0) {
    const detail = result.error?.message || result.stderr?.trim() || `exit code ${result.status}`
    throw new SecretStoreError(`Windows data protection (DPAPI) failed: ${detail}`)
  }
  return result.stdout.trim()
}

// ---------------------------------------------------------------------------
// macOS Keychain through /usr/bin/security.

/** One Keychain item per data folder, so a dev or test folder never touches the shop's keys. */
function keychainAccount(): string {
  return `data-${createHash('sha256').update(getDataDir()).digest('hex').slice(0, 16)}`
}

function keychainRead(): string | null {
  const result = spawnSync(
    '/usr/bin/security',
    ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', keychainAccount(), '-w'],
    { encoding: 'utf8', timeout: 60_000 },
  )
  // 44 = errSecItemNotFound.
  if (result.status === 44) return null
  if (result.error || result.status !== 0) {
    const detail = result.error?.message || result.stderr?.trim() || `exit code ${result.status}`
    throw new SecretStoreError(`The macOS Keychain could not be read: ${detail}`)
  }
  return result.stdout.trim()
}

function keychainWrite(value: string): void {
  // `security -i` reads its command from stdin, so the secret never appears in
  // a process list. The value is base64, so it needs no quoting.
  const command = `add-generic-password -U -s ${KEYCHAIN_SERVICE} -a ${keychainAccount()} -l PawnDesk -w ${value}\n`
  const result = spawnSync('/usr/bin/security', ['-i'], { input: command, encoding: 'utf8', timeout: 60_000 })
  if (result.error || result.status !== 0) {
    const detail = result.error?.message || result.stderr?.trim() || `exit code ${result.status}`
    throw new SecretStoreError(`The macOS Keychain could not be written: ${detail}`)
  }
}

// ---------------------------------------------------------------------------

function encode(secrets: MachineSecrets): string {
  return Buffer.from(JSON.stringify(secrets), 'utf8').toString('base64')
}

function decode(base64: string): MachineSecrets {
  const parsed = JSON.parse(Buffer.from(base64, 'base64').toString('utf8')) as Partial<MachineSecrets>
  if (parsed.v !== 1 || typeof parsed.kycKeys !== 'object' || parsed.kycKeys === null) {
    throw new SecretStoreError('The stored machine secrets are not in a known format')
  }
  return {
    v: 1,
    kycKeys: { ...parsed.kycKeys },
    kycCurrent: typeof parsed.kycCurrent === 'string' ? parsed.kycCurrent : null,
    backupDek: typeof parsed.backupDek === 'string' ? parsed.backupDek : null,
  }
}

function dpapiPath(): string {
  return join(getDataDir(), DPAPI_FILE)
}

function plainPath(): string {
  return join(getDataDir(), PLAIN_FILE)
}

function writeAtomically(path: string, content: string): void {
  const partial = `${path}.tmp`
  writeFileSync(partial, content, { mode: 0o600 })
  renameSync(partial, path)
}

/** Raw read. Null when nothing is stored yet; throws when something is stored but cannot be opened. */
function readStored(kind: SecretStoreKind): MachineSecrets | null {
  if (kind === 'file') {
    if (!existsSync(plainPath())) return null
    return decode(readFileSync(plainPath(), 'utf8').trim())
  }
  if (kind === 'dpapi') {
    if (!existsSync(dpapiPath())) return null
    return decode(dpapi('Unprotect', readFileSync(dpapiPath(), 'utf8')))
  }
  const value = keychainRead()
  return value === null ? null : decode(value)
}

function writeStored(kind: SecretStoreKind, secrets: MachineSecrets): void {
  const encoded = encode(secrets)
  if (kind === 'file') {
    writeAtomically(plainPath(), encoded)
  } else if (kind === 'dpapi') {
    writeAtomically(dpapiPath(), dpapi('Protect', encoded))
  } else {
    keychainWrite(encoded)
  }
  // Prove it can be read back before anything is encrypted with these keys.
  const check = readStored(kind)
  if (!check || encode(check) !== encoded) {
    throw new SecretStoreError('The machine secrets were written but could not be read back')
  }
}

function merge(into: MachineSecrets, from: MachineSecrets): void {
  for (const [id, key] of Object.entries(from.kycKeys)) {
    into.kycKeys[id] ??= key
  }
  into.kycCurrent ??= from.kycCurrent
  into.backupDek ??= from.backupDek
}

/**
 * A DPAPI file that once could not be opened is set aside instead of being
 * overwritten, because it may hold the only copy of a key. Each start tries it
 * again; a failure caused by a passing PowerShell or antivirus problem then
 * heals itself.
 */
function adoptSetAsideFiles(secrets: MachineSecrets): boolean {
  if (secretStoreKind() !== 'dpapi') return false
  let changed = false
  for (const name of readdirSync(getDataDir())) {
    if (!name.startsWith(`${DPAPI_FILE}${UNREADABLE_MARK}`)) continue
    const path = join(getDataDir(), name)
    try {
      merge(secrets, decode(dpapi('Unprotect', readFileSync(path, 'utf8'))))
      changed = true
      rmSync(path, { force: true })
      logInfo('application', `Recovered machine secrets from ${name}`)
    } catch {
      // Still unreadable (another Windows user's, or another computer's). Keep it.
    }
  }
  return changed
}

let cache: { dataDir: string; secrets: MachineSecrets } | null = null

export function loadMachineSecrets(): MachineSecrets {
  const dataDir = getDataDir()
  if (cache?.dataDir === dataDir) return cache.secrets
  const kind = secretStoreKind()
  let secrets: MachineSecrets
  let needsWrite = false
  try {
    secrets = readStored(kind) ?? emptySecrets()
  } catch (error) {
    if (kind !== 'dpapi') throw error
    // Usually another Windows user's or another computer's file (the data
    // folder was copied). Set it aside and start a new key ring; data sealed
    // with the old keys stays locked until it is recovered from a backup.
    const aside = `${dpapiPath()}${UNREADABLE_MARK}${Date.now()}`
    renameSync(dpapiPath(), aside)
    logDiagnostic('application', `Machine secrets could not be opened and were set aside as ${aside}`, error)
    secrets = emptySecrets()
    needsWrite = true
  }
  if (adoptSetAsideFiles(secrets)) needsWrite = true
  if (needsWrite) writeStored(kind, secrets)
  cache = { dataDir, secrets }
  return secrets
}

/** Applies a change and stores it. The cache only changes once the store has it. */
export function updateMachineSecrets(change: (secrets: MachineSecrets) => void): MachineSecrets {
  const current = loadMachineSecrets()
  const next: MachineSecrets = {
    ...current,
    kycKeys: { ...current.kycKeys },
  }
  change(next)
  writeStored(secretStoreKind(), next)
  cache = { dataDir: getDataDir(), secrets: next }
  return next
}

export function resetMachineSecretsCacheForTests(): void {
  cache = null
}
