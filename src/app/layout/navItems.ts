import {
  BarChart3,
  BookOpen,
  Handshake,
  House,
  PiggyBank,
  Settings,
  UserCog,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import type { FeatureKey } from '@shared/types'

export interface NavItem {
  /** Stable key saved in a person's own menu order. */
  key: string
  to: string
  label: string
  icon: LucideIcon
  feature: FeatureKey | 'users'
  adminOnly?: boolean
}

/** The sidebar in its default order. */
export const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', to: '/dashboard', label: 'Dashboard', icon: House, feature: 'dashboard' },
  { key: 'adagu', to: '/adagu', label: 'Adagu', icon: Handshake, feature: 'adagu' },
  { key: 'gold_savings', to: '/gold-savings', label: 'Gold Savings', icon: PiggyBank, feature: 'gold_savings' },
  { key: 'dues', to: '/dues', label: 'Dues', icon: Wallet, feature: 'dues' },
  { key: 'daybook', to: '/day-book', label: 'Daily Ledger', icon: BookOpen, feature: 'daybook' },
  { key: 'customers', to: '/customers', label: 'Customers', icon: Users, feature: 'customers' },
  { key: 'reports', to: '/reports', label: 'Reports', icon: BarChart3, feature: 'reports' },
  { key: 'users', to: '/users', label: 'Users', icon: UserCog, feature: 'users', adminOnly: true },
  { key: 'settings', to: '/settings', label: 'Settings', icon: Settings, feature: 'settings' },
]

/**
 * Items in the person's saved order. Anything they have not placed yet (a
 * module added later, or one they were just given) keeps its default spot
 * relative to its neighbours by going to the end in default order.
 */
export function orderNavItems<T extends { key: string }>(items: T[], order: string[]): T[] {
  const rank = new Map(order.map((key, index) => [key, index]))
  const placed = items.filter((item) => rank.has(item.key))
  const rest = items.filter((item) => !rank.has(item.key))
  placed.sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0))
  return [...placed, ...rest]
}

/** True when the order is the same as the default for these items. */
export function isDefaultOrder(items: { key: string }[]): boolean {
  const defaults = NAV_ITEMS.map((item) => item.key).filter((key) => items.some((item) => item.key === key))
  return defaults.every((key, index) => items[index]?.key === key)
}
