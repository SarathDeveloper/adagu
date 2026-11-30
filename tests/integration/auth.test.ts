import { describe, expect, it } from 'vitest'
import type { AuthUser, User } from '@shared/types'
import { getTestAgent, loginAsAdmin, useIntegrationEnv } from './helpers/testEnv'
import { getDatabase } from '../../server/db'
import { hashPasswordToHex } from '../../server/auth/password'
import { replaceStaffPermissions } from '../../server/auth/users'

describe('auth and permissions', () => {
  useIntegrationEnv()

  it('logs in the default admin and returns me', async () => {
    const me = await getTestAgent().get('/api/auth/me')
    expect(me.status).toBe(200)
    expect(me.body.username).toBe('admin')
    expect(me.body.role).toBe('admin')
  })

  it('rejects bad credentials', async () => {
    const response = await getTestAgent().post('/api/auth/login').send({
      username: 'admin',
      password: 'wrong-password',
    })
    expect(response.status).toBe(401)
    expect(response.body.error).toMatch(/Invalid username or password/)
  })

  it('changes password and requires the new one', async () => {
    const changed = await getTestAgent().post('/api/auth/change-password').send({
      currentPassword: 'admin123',
      newPassword: 'admin456',
    })
    expect(changed.status).toBe(200)
    expect(changed.body.mustChangePassword).toBe(false)

    await getTestAgent().post('/api/auth/logout')
    const oldLogin = await getTestAgent().post('/api/auth/login').send({
      username: 'admin',
      password: 'admin123',
    })
    expect(oldLogin.status).toBe(401)

    const newLogin = await getTestAgent().post('/api/auth/login').send({
      username: 'admin',
      password: 'admin456',
    })
    expect(newLogin.status).toBe(200)
  })

  it('lets admin create staff and enforce feature permissions', async () => {
    const created = await getTestAgent().post('/api/users').send({
      username: 'cashier',
      password: 'staff123',
      role: 'staff',
      features: ['adagu'],
    })
    expect(created.status).toBe(201)
    expect(created.body.features).toEqual(['adagu'])

    await getTestAgent().post('/api/auth/logout')
    const staffLogin = await getTestAgent().post('/api/auth/login').send({
      username: 'cashier',
      password: 'staff123',
    })
    expect(staffLogin.status).toBe(200)
    const staff = staffLogin.body as AuthUser
    expect(staff.features).toEqual(['adagu'])
    expect(staff.mustChangePassword).toBe(true)

    // A new account can do nothing but change the password the admin chose.
    const beforeChange = await getTestAgent().get('/api/pledges')
    expect(beforeChange.status).toBe(403)
    expect(beforeChange.body.error).toMatch(/change your password/i)
    const changed = await getTestAgent()
      .post('/api/auth/change-password')
      .send({ currentPassword: 'staff123', newPassword: 'cashier-own-pass' })
    expect(changed.status).toBe(200)

    const customers = await getTestAgent().get('/api/customers')
    expect(customers.status).toBe(403)

    const pledges = await getTestAgent().get('/api/pledges')
    expect(pledges.status).toBe(200)
  })

  it('prevents deactivating the last admin', async () => {
    const users = await getTestAgent().get('/api/users')
    expect(users.status).toBe(200)
    const admin = (users.body as User[]).find((row) => row.role === 'admin')
    expect(admin).toBeTruthy()
    const response = await getTestAgent().delete(`/api/users/${admin!.id}`)
    expect(response.status).toBe(400)
  })

  it('updates staff permissions', async () => {
    const { hashHex, saltHex } = hashPasswordToHex('staff123')
    const result = getDatabase()
      .prepare(
        `INSERT INTO users (username, password_hash, password_salt, role, must_change_password, active)
         VALUES (?, ?, ?, 'staff', 0, 1)`,
      )
      .run('clerk', hashHex, saltHex)
    const userId = Number(result.lastInsertRowid)
    replaceStaffPermissions(getDatabase(), userId, ['customers'])

    await loginAsAdmin()
    const updated = await getTestAgent()
      .put(`/api/users/${userId}/permissions`)
      .send({ features: ['customers', 'dues'] })
    expect(updated.status).toBe(200)
    expect(updated.body.features).toEqual(['customers', 'dues'])
  })

  it('saves each sidebar order with the login that made it', async () => {
    const saved = await getTestAgent().put('/api/auth/me/nav-order').send({ order: ['daybook', 'dues', 'dashboard'] })
    expect(saved.status).toBe(200)
    expect(saved.body.navOrder).toEqual(['daybook', 'dues', 'dashboard'])
    expect((await getTestAgent().get('/api/auth/me')).body.navOrder).toEqual(['daybook', 'dues', 'dashboard'])

    const twice = await getTestAgent().put('/api/auth/me/nav-order').send({ order: ['dues', 'dues'] })
    expect(twice.status).toBe(400)
    const odd = await getTestAgent().put('/api/auth/me/nav-order').send({ order: ['Drop Table'] })
    expect(odd.status).toBe(400)

    const reset = await getTestAgent().put('/api/auth/me/nav-order').send({ order: [] })
    expect(reset.body.navOrder).toEqual([])
  })
})
