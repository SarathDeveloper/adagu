// Authenticode-signs Windows binaries with an OV code-signing certificate held
// in SSL.com eSigner (a cloud HSM, so no USB token is needed on the build
// machine), then checks each signature with Windows itself.
//
//   node scripts/sign-windows.mjs <file> [...]   sign the given files (Tauri's
//                                                signCommand calls it this way)
//   node scripts/sign-windows.mjs --prebundle    sign the sidecar exe and the
//                                                SQLite addon before bundling
//   node scripts/sign-windows.mjs --verify       check every shipped binary in
//                                                the finished bundle is signed
//   node scripts/sign-windows.mjs --write-config write the Tauri config that
//                                                points signCommand here
//
// Needs (repository secrets in CI):
//   SSLDOTCOM_USERNAME, SSLDOTCOM_PASSWORD   eSigner account sign-in
//   SSLDOTCOM_CREDENTIAL_ID                  the certificate's credential ID
//   SSLDOTCOM_TOTP_SECRET                    eSigner automation (TOTP) secret
//   CODESIGNTOOL_DIR                         unzipped CodeSignTool for Windows
//
// To move to another certificate provider, replace signFile() below; the rest
// (what is signed, and the checks) stays the same.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const scriptPath = fileURLToPath(import.meta.url)
const target = 'x86_64-pc-windows-msvc'
const releaseDir = join(root, 'src-tauri', 'target', target, 'release')
const SIGN_CONFIG = join(root, 'src-tauri', 'tauri.windows-sign.conf.json')

// check-release.mjs lists the same names.
const REQUIRED_ENV = [
  'SSLDOTCOM_USERNAME',
  'SSLDOTCOM_PASSWORD',
  'SSLDOTCOM_CREDENTIAL_ID',
  'SSLDOTCOM_TOTP_SECRET',
  'CODESIGNTOOL_DIR',
]

function fail(message) {
  console.error(`Windows signing: ${message}`)
  process.exit(1)
}

function missingSigningEnv() {
  return REQUIRED_ENV.filter((name) => !process.env[name])
}

function findFile(dir, test, depth = 3) {
  if (!existsSync(dir) || depth < 0) return null
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isFile() && test(entry.name)) return path
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const found = findFile(join(dir, entry.name), test, depth - 1)
      if (found) return found
    }
  }
  return null
}

/**
 * CodeSignTool.bat only starts Java on its jar. Starting Java directly keeps
 * the password out of cmd.exe, which would mangle characters such as & ^ % !.
 */
function codeSignTool() {
  const dir = process.env.CODESIGNTOOL_DIR
  const jar = findFile(join(dir, 'jar'), (name) => /^code_sign_tool.*\.jar$/i.test(name), 1) ??
    findFile(dir, (name) => /^code_sign_tool.*\.jar$/i.test(name))
  if (!jar) fail(`no code_sign_tool*.jar found under ${dir}`)
  const bundledJava = findFile(dir, (name) => name.toLowerCase() === 'java.exe')
  const java = bundledJava ?? (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java.exe') : 'java')
  return { dir, jar, java }
}

function signFile(file) {
  const { dir, jar, java } = codeSignTool()
  const result = spawnSync(
    java,
    [
      '-jar',
      jar,
      'sign',
      `-input_file_path=${file}`,
      `-username=${process.env.SSLDOTCOM_USERNAME}`,
      `-password=${process.env.SSLDOTCOM_PASSWORD}`,
      `-credential_id=${process.env.SSLDOTCOM_CREDENTIAL_ID}`,
      `-totp_secret=${process.env.SSLDOTCOM_TOTP_SECRET}`,
      // Sign in place; without this CodeSignTool asks before overwriting.
      '-override=true',
    ],
    // CodeSignTool reads conf/ relative to its own folder.
    { cwd: dir, encoding: 'utf8', timeout: 5 * 60_000 },
  )
  // Its output names the file and the result but never the secrets; print it
  // so a failure can be diagnosed from the CI log. The command line is not printed.
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  if (output) console.log(output)
  if (result.error || result.status !== 0) {
    fail(`CodeSignTool could not sign ${file}${result.error ? `: ${result.error.message}` : ''}`)
  }
  // CodeSignTool has been known to exit 0 after a failed sign, so the
  // verifySignature() that always follows is the real check.
}

/** Asks Windows, not the signing tool, whether the signature is valid and timestamped. */
function verifySignature(file) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$s = Get-AuthenticodeSignature -LiteralPath '${file.replaceAll("'", "''")}'`,
    "Write-Output ('{0}|{1}|{2}' -f $s.Status, $s.SignerCertificate.Subject, [bool]$s.TimeStamperCertificate)",
  ].join('; ')
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
  })
  const [status, subject, timestamped] = (result.stdout ?? '').trim().split('|')
  if (status !== 'Valid') {
    fail(`${file} is not validly signed (status: ${status || result.stderr?.trim() || 'unknown'})`)
  }
  if (timestamped !== 'True') {
    // Without a timestamp the signature stops being trusted when the certificate expires.
    fail(`${file} is signed but not timestamped`)
  }
  console.log(`OK signed: ${file}\n   by ${subject}`)
}

function signAndVerify(files) {
  if (process.platform !== 'win32') fail('signing runs on Windows only')
  const missing = missingSigningEnv()
  if (missing.length) fail(`missing ${missing.join(', ')}`)
  for (const file of files) {
    if (!existsSync(file)) fail(`file not found: ${file}`)
    signFile(file)
    verifySignature(file)
  }
}

const sidecar = join(root, 'src-tauri', 'binaries', `pawndesk-api-${target}.exe`)
const addon = join(root, 'src-tauri', 'binaries', 'better-sqlite3-win32-x64.node')

function bundledBinaries() {
  const nsisDir = join(releaseDir, 'bundle', 'nsis')
  const installers = existsSync(nsisDir)
    ? readdirSync(nsisDir).filter((name) => name.endsWith('-setup.exe')).map((name) => join(nsisDir, name))
    : []
  if (installers.length === 0) fail(`no installer found in ${nsisDir}`)
  return [join(releaseDir, 'pawndesk.exe'), join(releaseDir, 'pawndesk-api.exe'), ...installers]
}

function writeConfig() {
  // An absolute path, so it does not matter which folder Tauri runs it from.
  const config = {
    bundle: {
      createUpdaterArtifacts: true,
      windows: {
        signCommand: { cmd: process.execPath, args: [scriptPath, '%1'] },
      },
    },
  }
  writeFileSync(SIGN_CONFIG, `${JSON.stringify(config, null, 2)}\n`)
  console.log(`Wrote ${SIGN_CONFIG}`)
}

const args = process.argv.slice(2)
if (args[0] === '--write-config') {
  writeConfig()
} else if (args[0] === '--prebundle') {
  signAndVerify([sidecar, addon])
} else if (args[0] === '--verify') {
  for (const file of [...bundledBinaries(), addon]) {
    if (!existsSync(file)) fail(`file not found: ${file}`)
    verifySignature(file)
  }
} else if (args.length > 0) {
  signAndVerify(args)
} else {
  fail('give files to sign, or --prebundle, --verify or --write-config')
}
