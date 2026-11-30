import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Customer } from '@shared/types'
import { closeDatabase, getDatabase, initDatabase } from '../../server/db'
import { readTableSheet } from '../../server/db/excelBackup'
import { isSealedValue } from '../../server/lib/kycCrypto'
import { getDataDir, getUploadsDir } from '../../server/lib/paths'
import { setShopSetting } from '../../server/lib/settingsStore'
import {
  loadMachineSecrets,
  resetMachineSecretsCacheForTests,
  updateMachineSecrets,
} from '../../server/lib/secretStore'
import {
  getTestAgent,
  loginAsAdmin,
  newTestAgent,
  skipPasswordChange,
  uniqueCustomerPhone,
  useIntegrationEnv,
} from './helpers/testEnv'

const PASSWORD = 'counter-safe-42'
const AADHAAR = '234567890123'
const PAN = 'ABCPK1234D'
/** PNG signature plus a little body: enough for the content check. */
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('scan-of-card')])

async function createCustomer(extra: Partial<Customer> = {}): Promise<Customer> {
  const response = await getTestAgent()
    .post('/api/customers')
    .send({ name: 'Meena', phone: uniqueCustomerPhone(), address: 'Salem', aadhaar: AADHAAR, pan: PAN, ...extra })
  expect(response.status).toBe(201)
  return response.body as Customer
}

function rawCustomer(id: number): { aadhaar: string; pan: string } {
  return getDatabase().prepare('SELECT aadhaar, pan FROM customers WHERE id = ?').get(id) as {
    aadhaar: string
    pan: string
  }
}

async function getCustomer(id: number): Promise<Customer> {
  const response = await getTestAgent().get(`/api/customers/${id}`)
  expect(response.status).toBe(200)
  return response.body as Customer
}

function binary(request: ReturnType<ReturnType<typeof getTestAgent>['get']>) {
  return request.buffer(true).parse((res, callback) => {
    const chunks: Buffer[] = []
    res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
    res.on('end', () => callback(null, Buffer.concat(chunks)))
  })
}

function reopenDatabase(): void {
  closeDatabase()
  initDatabase()
}

/** This computer's secure store is gone, as when the data folder is copied to a new PC. */
function loseSecureStore(): void {
  rmSync(join(getDataDir(), 'machine-secrets.json'), { force: true })
  resetMachineSecretsCacheForTests()
}

describe('customer KYC encryption at rest', () => {
  useIntegrationEnv()

  it('stores Aadhaar and PAN encrypted and returns them in the clear to the app', async () => {
    const customer = await createCustomer()
    expect(customer.aadhaar).toBe(AADHAAR)
    expect(customer.pan).toBe(PAN)

    const raw = rawCustomer(customer.id)
    expect(isSealedValue(raw.aadhaar)).toBe(true)
    expect(isSealedValue(raw.pan)).toBe(true)
    expect(raw.aadhaar).not.toContain(AADHAAR)

    const dbFile = readFileSync(join(getDataDir(), 'pawndesk.db'))
    expect(dbFile.includes(Buffer.from(AADHAAR))).toBe(false)

    const updated = await getTestAgent()
      .put(`/api/customers/${customer.id}`)
      .send({ name: 'Meena', phone: customer.phone, address: 'Erode', aadhaar: '345678901234', pan: PAN })
    expect(updated.status).toBe(200)
    expect(updated.body.aadhaar).toBe('345678901234')
    expect(isSealedValue(rawCustomer(customer.id).aadhaar)).toBe(true)
  })

  it('keeps the key out of the data folder copy and blank values blank', async () => {
    const customer = await createCustomer({ pan: '' })
    expect(rawCustomer(customer.id).pan).toBe('')
    expect(Object.keys(loadMachineSecrets().kycKeys)).toHaveLength(1)
  })

  it('encrypts plain values left by an older version on the next start', async () => {
    const customer = await createCustomer()
    getDatabase().prepare('UPDATE customers SET aadhaar = ?, pan = ? WHERE id = ?').run(AADHAAR, PAN, customer.id)

    reopenDatabase()

    expect(isSealedValue(rawCustomer(customer.id).aadhaar)).toBe(true)
    expect(isSealedValue(rawCustomer(customer.id).pan)).toBe(true)
    await loginAsAdmin()
    expect((await getCustomer(customer.id)).aadhaar).toBe(AADHAAR)
  })

  it('does not wipe a value it cannot open when the customer is saved for another reason', async () => {
    const customer = await createCustomer()
    const sealed = rawCustomer(customer.id).aadhaar
    loseSecureStore()

    const shown = await getCustomer(customer.id)
    expect(shown.aadhaar).toBe('')
    const status = await getTestAgent().get('/api/backup/encryption')
    expect(status.body.lockedKycCustomers).toBe(1)

    const saved = await getTestAgent()
      .put(`/api/customers/${customer.id}`)
      .send({ name: 'Meena', phone: uniqueCustomerPhone(), address: 'Salem', aadhaar: '', pan: '' })
    expect(saved.status).toBe(200)
    expect(rawCustomer(customer.id).aadhaar).toBe(sealed)
  })

  it('masks Aadhaar and PAN in the Excel workbook', async () => {
    await createCustomer()
    const sheet = readTableSheet(getDatabase(), 'customers')
    const row = sheet.rows[0]!
    expect(row[sheet.columns.indexOf('aadhaar')]).toBe('XXXX XXXX 0123')
    expect(row[sheet.columns.indexOf('pan')]).toBe('XXXXXX234D')
    expect(JSON.stringify(sheet.rows)).not.toContain(AADHAAR)
  })
})

describe('uploaded KYC files', () => {
  useIntegrationEnv()

  async function uploadScan(customerId: number): Promise<string> {
    const response = await getTestAgent()
      .post(`/api/customers/${customerId}/documents`)
      .field('kind', 'aadhaar')
      .attach('file', PNG, { filename: 'card.png', contentType: 'image/png' })
    expect(response.status).toBe(201)
    return response.body.path as string
  }

  it('writes scans encrypted and serves them only to signed-in staff, never cached', async () => {
    const customer = await createCustomer()
    const path = await uploadScan(customer.id)
    const onDisk = readFileSync(join(getUploadsDir(), path.slice('/uploads/'.length)))
    expect(onDisk.subarray(0, 5).toString('latin1')).toBe('PDKYC')
    expect(onDisk.includes(Buffer.from('scan-of-card'))).toBe(false)

    const served = await binary(getTestAgent().get(path))
    expect(served.status).toBe(200)
    expect(Buffer.compare(served.body as Buffer, PNG)).toBe(0)
    expect(served.headers['content-type']).toBe('image/png')
    expect(served.headers['cache-control']).toContain('no-store')

    const anonymous = await newTestAgent().get(path)
    expect(anonymous.status).toBe(404)
  })

  it('refuses staff without customer or Adagu access', async () => {
    const customer = await createCustomer()
    const path = await uploadScan(customer.id)
    const created = await getTestAgent()
      .post('/api/users')
      .send({ username: 'savings-only', password: 'temp-pass', role: 'staff', features: ['gold_savings'] })
    expect(created.status).toBe(201)
    skipPasswordChange('savings-only')
    const staff = newTestAgent()
    expect((await staff.post('/api/auth/login').send({ username: 'savings-only', password: 'temp-pass' })).status).toBe(200)

    expect((await staff.get(path)).status).toBe(404)
  })

  it('rejects a file that is not really an image or PDF', async () => {
    const customer = await createCustomer()
    const response = await getTestAgent()
      .post(`/api/customers/${customer.id}/documents`)
      .field('kind', 'aadhaar')
      .attach('file', Buffer.from('<html>not a scan</html>'), { filename: 'card.png', contentType: 'image/png' })
    expect(response.status).toBe(400)
  })

  it('encrypts KYC files left plain by an older version on the next start', async () => {
    const customer = await createCustomer()
    const name = '22222222-3333-4444-5555-666666666666.png'
    writeFileSync(join(getUploadsDir(), name), PNG)
    getDatabase()
      .prepare(
        `INSERT INTO customer_documents (customer_id, kind, path, mime_type, original_name) VALUES (?, 'pan', ?, 'image/png', 'pan.png')`,
      )
      .run(customer.id, `/uploads/${name}`)

    reopenDatabase()
    await loginAsAdmin()

    expect(readFileSync(join(getUploadsDir(), name)).subarray(0, 5).toString('latin1')).toBe('PDKYC')
    const served = await binary(getTestAgent().get(`/uploads/${name}`))
    expect(Buffer.compare(served.body as Buffer, PNG)).toBe(0)
  })

  it('keeps shop letterhead images public and cached for the login screen and prints', async () => {
    const name = '11111111-2222-3333-4444-555555555555.png'
    writeFileSync(join(getUploadsDir(), name), PNG)
    setShopSetting(getDatabase(), 'logo_image_path', `/uploads/${name}`)

    const response = await newTestAgent().get(`/uploads/${name}`)
    expect(response.status).toBe(200)
    expect(response.headers['cache-control']).toContain('immutable')
  })

  it('refuses names that try to leave the uploads folder', async () => {
    expect((await getTestAgent().get('/uploads/..%2Fpawndesk.db')).status).toBe(404)
    expect((await getTestAgent().get('/uploads/backup-key.json')).status).toBe(404)
  })

  it('tells the webview to drop its cache on sign-out', async () => {
    const response = await getTestAgent().post('/api/auth/logout')
    expect(response.status).toBe(204)
    expect(response.headers['clear-site-data']).toBe('"cache"')
  })
})

describe('KYC keys and backups', () => {
  useIntegrationEnv()

  async function enable(): Promise<string> {
    const response = await getTestAgent().post('/api/backup/encryption').send({ password: PASSWORD })
    expect(response.status).toBe(200)
    return response.body.recoveryKey as string
  }

  it('keeps the backup data key out of backup-key.json', async () => {
    await enable()
    const stored = JSON.parse(readFileSync(join(getDataDir(), 'backup-key.json'), 'utf8')) as Record<string, unknown>
    expect(stored.v).toBe(2)
    expect(stored.dek).toBeUndefined()
    expect(loadMachineSecrets().backupDek).toBeTruthy()
  })

  it('moves the data key out of a version 1 key file on the next start', async () => {
    await enable()
    const keyFile = join(getDataDir(), 'backup-key.json')
    const stored = JSON.parse(readFileSync(keyFile, 'utf8')) as Record<string, unknown>
    const dek = loadMachineSecrets().backupDek
    writeFileSync(keyFile, JSON.stringify({ ...stored, v: 1, dek }))
    updateMachineSecrets((next) => {
      next.backupDek = null
    })

    reopenDatabase()

    const after = JSON.parse(readFileSync(keyFile, 'utf8')) as Record<string, unknown>
    expect(after.dek).toBeUndefined()
    expect(after.v).toBe(2)
    expect(loadMachineSecrets().backupDek).toBe(dek)
  })

  it('unlocks a moved data folder with the backup password and recovers Aadhaar/PAN', async () => {
    const customer = await createCustomer()
    await enable()
    loseSecureStore()
    reopenDatabase()
    await loginAsAdmin()

    const locked = await getTestAgent().get('/api/backup/encryption')
    expect(locked.body).toMatchObject({ enabled: true, locked: true, lockedKycCustomers: 1 })
    expect((await getCustomer(customer.id)).aadhaar).toBe('')
    expect((await getTestAgent().get('/api/backup/export')).status).toBe(409)

    const wrong = await getTestAgent().post('/api/backup/encryption/unlock').send({ password: 'not-it-at-all' })
    expect(wrong.status).toBe(400)

    const unlocked = await getTestAgent().post('/api/backup/encryption/unlock').send({ password: PASSWORD })
    expect(unlocked.status).toBe(200)
    expect(unlocked.body).toMatchObject({ locked: false, lockedKycCustomers: 0 })
    expect((await getCustomer(customer.id)).aadhaar).toBe(AADHAAR)
  })

  it('restores an encrypted backup on another computer with its Aadhaar/PAN and scans readable', async () => {
    const customer = await createCustomer()
    const scan = await getTestAgent()
      .post(`/api/customers/${customer.id}/documents`)
      .field('kind', 'aadhaar')
      .attach('file', PNG, { filename: 'card.png', contentType: 'image/png' })
    expect(scan.status).toBe(201)
    await enable()

    const exported = await binary(getTestAgent().get('/api/backup/export-full'))
    expect(exported.status).toBe(200)
    const file = join(tmpdir(), `pd-kyc-${Date.now()}.zip.pdenc`)
    writeFileSync(file, exported.body as Buffer)
    try {
      // A new computer: no secure store, no backup key, no uploads.
      loseSecureStore()
      rmSync(join(getDataDir(), 'backup-key.json'), { force: true })
      rmSync(getUploadsDir(), { recursive: true, force: true })
      reopenDatabase()
      await loginAsAdmin()

      const restored = await getTestAgent().post('/api/backup/restore').field('password', PASSWORD).attach('file', file)
      expect(restored.status).toBe(200)
      await loginAsAdmin()

      const back = await getCustomer(customer.id)
      expect(back.aadhaar).toBe(AADHAAR)
      expect(back.pan).toBe(PAN)
      const served = await binary(getTestAgent().get(scan.body.path as string))
      expect(served.status).toBe(200)
      expect(Buffer.compare(served.body as Buffer, PNG)).toBe(0)
      expect((await getTestAgent().get('/api/backup/encryption')).body.lockedKycCustomers).toBe(0)
    } finally {
      rmSync(file, { force: true })
    }
  })

  it('encrypts plain Aadhaar/PAN restored from an older backup', async () => {
    const customer = await createCustomer()
    getDatabase().prepare('UPDATE customers SET aadhaar = ? WHERE id = ?').run(AADHAAR, customer.id)
    const plainBackup = join(tmpdir(), `pd-kyc-old-${Date.now()}.db`)
    await getDatabase().backup(plainBackup)
    try {
      expect(existsSync(plainBackup)).toBe(true)
      const restored = await getTestAgent().post('/api/backup/restore').attach('file', plainBackup)
      expect(restored.status).toBe(200)
      expect(isSealedValue(rawCustomer(customer.id).aadhaar)).toBe(true)
    } finally {
      rmSync(plainBackup, { force: true })
    }
  })
})
