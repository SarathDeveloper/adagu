import { describe, expect, it } from 'vitest'
import { isDefaultOrder, NAV_ITEMS, orderNavItems } from '../../src/app/layout/navItems'

const keys = (items: { key: string }[]) => items.map((item) => item.key)

describe('orderNavItems', () => {
  it('keeps the default order when nothing is saved', () => {
    expect(keys(orderNavItems(NAV_ITEMS, []))).toEqual(keys(NAV_ITEMS))
  })

  it('puts saved items first in the saved order and the rest after in default order', () => {
    const ordered = orderNavItems(NAV_ITEMS, ['daybook', 'dues', 'dashboard'])
    expect(keys(ordered).slice(0, 3)).toEqual(['daybook', 'dues', 'dashboard'])
    expect(keys(ordered).slice(3)).toEqual(
      keys(NAV_ITEMS).filter((key) => !['daybook', 'dues', 'dashboard'].includes(key)),
    )
  })

  it('ignores saved keys the person cannot see', () => {
    const visible = NAV_ITEMS.filter((item) => item.key !== 'users')
    expect(keys(orderNavItems(visible, ['users', 'reports']))[0]).toBe('reports')
  })

  it('recognises the default order', () => {
    expect(isDefaultOrder(NAV_ITEMS)).toBe(true)
    expect(isDefaultOrder(orderNavItems(NAV_ITEMS, ['settings']))).toBe(false)
  })
})
