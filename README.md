# PawnDesk

Adagu (pledge loan) and Gold Savings software for a jewellery pawn shop. Tracks pledges from sanction through interest collections, renewals, redemption, forfeit and auction; and monthly gold savings schemes from enrollment through collections and a maturity cash payout. Ships as a **desktop app** (Windows and macOS) and can still run as a localhost web app.

This edition is intentionally small: there is no cash/tax billing, no invoicing, and no inventory or stock. It installs **beside** the full app (its own product name, identifier and data folder).

## Modules

- **Dashboard** — customer and pledge totals, today's pledges, due soon and overdue, and the attention list
- **Adagu** — pledge receipts list and the pledge editor (sanction, interest, extra loan, renew, redeem, auction, forfeit)
- **Gold Savings** — dashboard, schemes, enrollment, accounts, collections, ledger, maturity payout, overdue aging, reports
- **Dues** — Adagu-linked balances and manual customer dues
- **Daily Ledger** — cash wallets and bank accounts, expenses, daily cash count and close, bank statement checks
- **Customers** — customer records with pledges, scheme accounts and dues in the profile
- **Reports** — Adagu/pledge reports and two customer reports
- **Gold & Silver Rates** — daily metal rates used for valuation and Gold Savings payouts
- **Users** (admin only) — roles and per-feature access
- **Settings** — shop identity, Adagu settings and print template, printers, backup and data

## Stack

- **Desktop**: Tauri 2 (Windows NSIS installer, macOS DMG) with a Node sidecar for the Express API
- **Frontend**: React 19 + Vite + TypeScript + react-router
- **Backend**: Node.js + Express + Zod (localhost web, or packaged as the desktop sidecar)
- **Database**: SQLite via better-sqlite3

## Prerequisites

- Node.js **20+**
- npm **10+**
- **Desktop builds** need [Rust](https://www.rust-lang.org/tools/install) (`cargo` on your PATH) and the Tauri CLI (`npm install` provides `@tauri-apps/cli`). After installing Rust, open a **new** terminal so `cargo` is on PATH. `npm run tauri:dev` also prepends `%USERPROFILE%\.cargo\bin` automatically.
- The Windows sidecar is a Node [single executable](https://nodejs.org/api/single-executable-applications.html) (SEA) plus the `better-sqlite3` N-API prebuild. `pkg` is not used.
- **Windows shop PCs** need 64-bit Windows 10 (1809+) and the [WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/). The installer carries the WebView2 offline installer and sets it up when it is missing, so a shop PC with no internet can still install PawnDesk.
- **Windows PCs** may also need the [Visual C++ Redistributable](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist) (x64) if Windows reports a missing `VCRUNTIME` DLL
- **macOS installer builds** need Xcode command-line tools
- The Windows installer is produced with the NSIS 3.11 toolchain. `npm run nsis:prepare` (included in `npm run desktop:prepare`) caches it in `%LOCALAPPDATA%\tauri\NSIS` before bundling. Tauri downloads the same tools on its own, but on a slow or filtered GitHub connection that download hits its global HTTP timeout and the bundle fails with ``failed to bundle project: `timeout: global` `` after the app binary has already been compiled.

### Cross-compile the Windows installer from macOS

Cross-compiling the Windows installer from macOS needs a few extra tools. On the macOS build machine:

```bash
rustup target add x86_64-pc-windows-msvc
cargo install cargo-xwin
brew install nsis
npm run tauri:build:win
```

If `cargo-xwin` or NSIS fails, build on a Windows machine or a Windows CI runner with the same `npm run tauri:build:win` command.

## Development (browser)

```bash
npm install
npm run dev
```

This starts the Vite frontend at `http://localhost:5173` and the Express API at `http://localhost:3000`. Vite proxies `/api` and `/uploads` to the API. If port 3000 is already in use, set `PORT` to another port (PowerShell: `$env:PORT = "3001"`) before `npm run dev` or `npm run tauri:dev`. Vite follows the same `PORT`.

## Development (desktop)

```bash
npm run tauri:dev
```

This opens a Tauri window on the same Vite + Express process as `npm run dev`. WebView2 keeps GPU acceleration enabled on Windows; set `PAWNDESK_SAFE_GRAPHICS=1` to fall back to software rendering on a machine whose graphics driver misbehaves.

## Packaged desktop app

```bash
npm run tauri:build      # installer for this OS
npm run tauri:build:win  # Windows NSIS .exe (Windows, or macOS with cargo-xwin)
npm run tauri:build:mac  # Apple Silicon .dmg (must run on a Mac)
```

Installers land in `src-tauri/target/release/bundle/` (or `src-tauri/target/<triple>/release/bundle/` for a cross target), and the Windows installer is copied to `release/PawnDesk-Setup-1.0.0.exe`. Shop data (database, uploads, logs, backups) is stored in the app's own user-data folder, so it sits beside a full JewelTrackerPro install. The first launch moves an existing `AdaguTrackerPro` (or older `JewelTrackerPro Adagu`) folder to `PawnDesk`, and renames `jeweltrackerpro.db` to `pawndesk.db`, when the new folder is not already there.

- Windows: `%APPDATA%\PawnDesk\`
- macOS: `~/Library/Application Support/PawnDesk/`

### macOS (Apple Silicon)

The Mac build runs on the build machine only: run it on a Mac, not on Windows. It targets Apple Silicon (`aarch64-apple-darwin`) and produces a `.dmg`.

Prerequisites on the Mac:

- Xcode command-line tools (`xcode-select --install`)
- Rust (`cargo` on `PATH`) and Node.js **20+** from [nodejs.org](https://nodejs.org) or `nvm` (a Homebrew Node also works, but the official build is the safe choice)
- `npm install` once in the repository root

```bash
npm run tauri:build:mac
```

The build runs in order: the frontend, the Node sidecar (ad-hoc signed), the packaged-resource copy, a source check, the `aarch64-apple-darwin` bundle, then a packaged check. The packaged check verifies the code signature and boots the sidecar against a temporary data directory, so a signing mistake fails the build instead of the shop Mac.

Copy the result to `release/`:

```bash
cp src-tauri/target/aarch64-apple-darwin/release/bundle/dmg/PawnDesk_1.0.0_aarch64.dmg \
  release/PawnDesk-Setup-1.0.0-mac-arm64.dmg
```

The app is ad-hoc signed, not notarized with an Apple Developer ID, so the first launch on another Mac is blocked by Gatekeeper. On macOS 15 open **System Settings → Privacy & Security**, click **Open Anyway**, and confirm. On older versions right-click the app and choose **Open**. The alternative for either:

```bash
xattr -cr "/Applications/PawnDesk.app"
```

If the window ever goes blank, what happened is written to `logs/crash.log` in that folder and reported with a `PD-ERR-…` reference ID the user can quote. The log folder is also shown under **Settings → Data**.

## Releasing an update

Installed desktop apps check `latest.json` on this repository's newest **published** GitHub release every six hours, and offer an admin **Install and restart**. Updates are signed with a Tauri updater key, separate from code-signing certificates. The app refuses an update whose signature does not match the public key built into it.

One-time setup:

1. Generate the key pair **outside the repository**: `npx tauri signer generate -w ~/.tauri/pawndesk-updater.key`. Choose a password.
2. Paste the contents of `pawndesk-updater.key.pub` into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` and commit it. Builds with an empty key run with updates switched off.
3. Add repository secrets `TAURI_SIGNING_PRIVATE_KEY` (the private key file's contents) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Keep an offline copy of the private key: losing it means installed apps can never accept another update.

Each release:

1. Set the same version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, and commit.
2. `git tag v1.0.1 && git push origin v1.0.1`. The **Release** workflow tests, builds Windows and macOS, and creates a **draft** release with the installers and `latest.json`.
3. Install the draft on a test PC. Publish the release only when it is good; shops see it from then on.

Only versions built after step 2 of the setup carry the key, so shops on an older build need one manual install of a keyed version first.

## Windows code signing

Release installers are Authenticode-signed so Windows SmartScreen and Smart App Control accept them. The certificate is an **OV code-signing certificate** from SSL.com whose key lives in their eSigner cloud HSM, so no USB token is needed on the build machine. `npm run release:win` refuses to build without it.

What gets signed (`scripts/sign-windows.mjs`):

- before bundling: the API sidecar `pawndesk-api.exe` and the `better-sqlite3` addon
- by Tauri's `signCommand`, which calls the same script: `pawndesk.exe`, the NSIS installer and its uninstaller
- after the build, every shipped binary is checked with `Get-AuthenticodeSignature`: it must be **Valid** and **timestamped**, or the release fails

One-time setup:

1. Buy an OV code-signing certificate from SSL.com and choose **eSigner** as the key storage. Validation needs the company's registration documents (an Indian Pvt Ltd/LLP is fine) and takes a few days.
2. In the SSL.com account, enroll the certificate in eSigner and switch on **automated signing** (eSigner → *Signing credentials*). Note the **credential ID** and the **TOTP secret** it shows. Keep an offline copy of the TOTP secret.
3. Add repository secrets `SSLDOTCOM_USERNAME`, `SSLDOTCOM_PASSWORD`, `SSLDOTCOM_CREDENTIAL_ID` and `SSLDOTCOM_TOTP_SECRET`. The Release workflow downloads CodeSignTool and passes them on.

Reputation: since 2024 an EV certificate no longer skips SmartScreen's reputation check, so OV is the right choice. A new certificate's first downloads can still show "Windows protected your PC" until Microsoft has seen enough installs; keep signing every release with the same certificate so that reputation builds up. Renewing to a new certificate starts it again.

To sign locally (rarely needed), set the four variables plus `CODESIGNTOOL_DIR` (the unzipped CodeSignTool for Windows) and run `npm run release:win`. To use another CA, replace `signFile()` in `scripts/sign-windows.mjs`; the rest stays the same.

## Production (localhost web)

```bash
npm run build
npm start
```

The Express server serves the built SPA from `dist/` plus the JSON API on `http://localhost:3000`.

## Database

- Web/dev SQLite file: `data/pawndesk.db` (override with `PAWNDESK_DATA_DIR`)
- Desktop: same file name inside the app's own user-data folder above
- Shop images: `uploads/` under the data directory
- Use **Settings → Backup** to download or restore a `.db` file
- Aadhaar/PAN values and customer KYC files (Aadhaar/PAN scans, customer photos, pledge item photos) are encrypted at rest with AES-256-GCM. Their key is in the OS secure store (`server/lib/secretStore.ts`: DPAPI for the Windows user, the macOS Keychain), not in the data directory. KYC files are served only to signed-in users with Customers or Adagu access, with `Cache-Control: no-store`; shop letterhead images stay public. Set `PAWNDESK_SECRET_STORE=file` only on a PC whose policy blocks PowerShell (it keeps the key in a plain file)
- With backup encryption on, off-machine copies and exports are AES-256-GCM `.pdenc` files. The backup data key is in the OS secure store; `backup-key.json` holds only its wraps by the backup password and by the recovery key, so either opens a backup on any computer. The database keeps the KYC keys wrapped by that data key (`kyc_key_wraps`), so a restored encrypted backup can read its Aadhaar/PAN and scans
- A daily backup is written to `backups/` under the data directory
- A backup from the full JewelTrackerPro app restores here: the required tables (`customers`, `pledges`, `gold_saving_accounts`) are present and the unused tables are simply ignored

## Project layout

```
src-tauri/  Tauri 2 desktop shell, sidecar binaries, and installer config
server/     Express API, SQLite, migrations
src/        React frontend
shared/     Types, Zod schemas, pledge and Gold Savings helpers
```

## Testing

```bash
npm run test:integration   # Vitest — API + SQLite
npm run test:e2e           # Build + Playwright web tests
npm test                   # Both suites
npm run test:tauri-e2e     # Live desktop scenarios (requires npm run tauri:dev)
```

## Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Vite + Express with reload |
| `npm run tauri:dev` | Desktop window with Vite hot reload |
| `npm run tauri:build` | Desktop installer for this OS |
| `npm run tauri:build:win` | Windows NSIS installer |
| `npm run tauri:build:mac` | macOS DMG |
| `npm run build` | Build the frontend |
| `npm run start` | Serve the built app and API |
| `npm run lint` | ESLint |
| `npm run test` | Integration + E2E tests |

## Printing

Documents open in a print preview served by a separate, lightweight `print.html` entry. Document routes:

- `/print/pledge/:id` — Adagu pledge receipt
- `/print/pledge-release/:id` — gold release receipt
- `/print/pledge-notice/:id` — auction notice
- `/print/gs-receipt/:id`, `/print/gs-passbook/:id`, `/print/gs-batch-receipt/:id` — Gold Savings receipts and passbook
- `/print/gs-refund/:id` — refund voucher
- `/print/gs-call-list` — overdue call list
- `/print/gs-payout/:id` — maturity payout voucher
- `/print/sample/adagu` — settings sample

Use the system print dialog to print or save as PDF. On macOS the app prints through the native webview instead of an iframe.
