import { useCallback, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { BookOpen, History, Landmark } from 'lucide-react'
import type { DayBookSetupState } from '@shared/dayBook'
import { EmptyState } from '../../components/EmptyState'
import { LoadingState } from '../../components/LoadingState'
import { api } from '../../lib/api'
import { useAuth } from '../auth/authContext'
import { DayBookSetupPanel } from './DayBookSetupPanel'
import type { DayBookOutletContext } from './dayBookContext'

const DAY_BOOK_TABS = [
  { to: '/day-book', label: 'Day', icon: BookOpen, end: true },
  { to: '/day-book/accounts', label: 'Accounts', icon: Landmark, end: false },
  { to: '/day-book/history', label: 'History', icon: History, end: false },
]

/**
 * Daily Ledger module: the daily cash book, the money accounts (cash wallets and
 * banks) and closed-day history. Until an admin sets it up, the module shows
 * the one-time setup instead of its tabs.
 */
export function DayBookLayout() {
  const location = useLocation()
  const { isAdmin } = useAuth()
  const [setup, setSetup] = useState<DayBookSetupState | null>(null)
  const [error, setError] = useState<string | null>(null)

  const reloadSetup = useCallback(async () => {
    try {
      setError(null)
      setSetup(await api.getDayBookSetup())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load the Daily Ledger')
    }
  }, [])

  useEffect(() => {
    let active = true
    api
      .getDayBookSetup()
      .then((state) => {
        if (active) setSetup(state)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load the Daily Ledger')
      })
    return () => {
      active = false
    }
  }, [])

  if (error) {
    return (
      <div className="app-page">
        <p className="error-banner" role="alert">
          {error}
        </p>
      </div>
    )
  }
  if (!setup) {
    return (
      <div className="app-page">
        <LoadingState rows={4} />
      </div>
    )
  }
  if (!setup.setupDone) {
    return isAdmin ? (
      <DayBookSetupPanel setup={setup} onDone={reloadSetup} />
    ) : (
      <div className="app-page">
        <EmptyState
          title="The Daily Ledger is not set up yet"
          description="An admin needs to add the shop's cash wallets and bank accounts and choose the start date first."
        />
      </div>
    )
  }

  const context: DayBookOutletContext = { setup, reloadSetup }
  return (
    <div className="inventory-shell">
      <div className="billing-chrome">
        <div className="billing-chrome-tabs" role="tablist" aria-label="Daily Ledger">
          {DAY_BOOK_TABS.map((tab) => {
            const selected = tab.end
              ? location.pathname === tab.to
              : location.pathname === tab.to || location.pathname.startsWith(`${tab.to}/`)
            return (
              <NavLink
                key={tab.to}
                to={tab.to}
                end={tab.end}
                role="tab"
                aria-selected={selected}
                className={() => `billing-chrome-tab${selected ? ' active' : ''}`}
              >
                <span className="billing-chrome-tab-icon" aria-hidden>
                  <tab.icon size={18} strokeWidth={1.75} />
                </span>
                <span className="billing-chrome-tab-label">{tab.label}</span>
              </NavLink>
            )
          })}
        </div>
      </div>
      <Outlet context={context} />
    </div>
  )
}
