import { useEffect, useState, Suspense } from 'react'
import { NavLink, Outlet, Navigate, useLocation } from 'react-router-dom'
import { ArrowUpDown, LogOut, Menu, X } from 'lucide-react'
import type { FeatureKey } from '@shared/types'
import { useAuth } from '../../features/auth/authContext'
import { useShopBranding } from '../../features/settings/shopBrandingContext'
import { shopInitials } from '../../features/settings/shopInitials'
import { BackupHealthBanner } from '../../features/settings/BackupHealthBanner'
import { UpdateBanner } from '../../features/settings/UpdateBanner'
import { localImageSrc } from '../../features/print/mapShopDisplay'
import { LoadingState } from '../../components/LoadingState'
import { GOLD_SAVINGS_VISIBLE } from '../../features/goldSavings/visibility'
import { warmPrintPreview } from '../../print/warmPrint'
import { ArrangeMenuModal } from './ArrangeMenuModal'
import { NAV_ITEMS, orderNavItems } from './navItems'

const APP_VERSION = '1.0.0'

function featureForPath(pathname: string): FeatureKey | 'users' | null {
  if (pathname.startsWith('/users')) return 'users'
  if (pathname.startsWith('/dashboard')) return 'dashboard'
  if (
    pathname.startsWith('/adagu') ||
    pathname.startsWith('/billing') ||
    pathname.startsWith('/invoices')
  ) {
    return 'adagu'
  }
  if (pathname.startsWith('/gold-savings')) return 'gold_savings'
  if (pathname.startsWith('/customers')) return 'customers'
  if (pathname.startsWith('/dues')) return 'dues'
  if (pathname.startsWith('/day-book')) return 'daybook'
  if (pathname.startsWith('/reports')) return 'reports'
  if (pathname.startsWith('/settings')) return 'settings'
  return null
}

export function AppLayout() {
  const { shopName, appSubtitle, logoImagePath } = useShopBranding()
  const { user, can, isAdmin, logout, refresh } = useAuth()
  const location = useLocation()
  const logoSrc = logoImagePath ? localImageSrc(logoImagePath, '') : ''
  const allowedLinks = NAV_ITEMS.filter((link) => {
    if (!GOLD_SAVINGS_VISIBLE && link.feature === 'gold_savings') return false
    if (link.adminOnly || link.feature === 'users') return isAdmin
    return can(link.feature)
  })
  // Each person's own order, saved with their login.
  const visibleLinks = orderNavItems(allowedLinks, user?.navOrder ?? [])
  const required = featureForPath(location.pathname)
  const denied =
    (required === 'users' && !isAdmin) || (required !== null && required !== 'users' && !can(required))

  const [navOpen, setNavOpen] = useState(false)
  const [arranging, setArranging] = useState(false)

  useEffect(() => {
    if (!navOpen) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setNavOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [navOpen])

  // Print previews load a separate document. Fetch and preload its modules once
  // the app is idle, so opening the first preview does not wait on the network.
  useEffect(() => {
    const idle = window.requestIdleCallback
    if (typeof idle === 'function') {
      const handle = idle(() => warmPrintPreview())
      return () => window.cancelIdleCallback?.(handle)
    }
    const timer = window.setTimeout(() => warmPrintPreview(), 2000)
    return () => window.clearTimeout(timer)
  }, [])

  if (denied) {
    return <Navigate to={visibleLinks[0]?.to ?? '/login'} replace />
  }

  const brandIcon = logoSrc ? (
    <img src={logoSrc} alt="" />
  ) : (
    <span className="brand-icon-initials">{shopInitials(shopName)}</span>
  )

  return (
    <div className="app-shell">
      <header className="mobile-topbar">
        <div className="mobile-topbar-start">
          <button
            type="button"
            className="mobile-topbar-toggle"
            aria-label={navOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={navOpen}
            aria-controls="app-sidebar"
            onClick={() => setNavOpen((open) => !open)}
          >
            {navOpen ? <X size={20} strokeWidth={1.75} /> : <Menu size={20} strokeWidth={1.75} />}
          </button>
          <div className="mobile-topbar-brand">
            <span className={`mobile-topbar-brand-icon${logoSrc ? ' has-logo' : ''}`} aria-hidden="true">
              {brandIcon}
            </span>
            <span className="mobile-topbar-brand-text">
              <strong>{shopName}</strong>
              <span>{appSubtitle}</span>
            </span>
          </div>
        </div>
        <span className="mobile-topbar-user">{user?.username}</span>
      </header>
      <div
        className={`sidebar-backdrop${navOpen ? ' open' : ''}`}
        role="presentation"
        onClick={() => setNavOpen(false)}
      />
      <aside id="app-sidebar" className={`sidebar${navOpen ? ' open' : ''}`}>
        <div className="brand">
          <span className={`brand-icon${logoSrc ? ' has-logo' : ''}`} aria-hidden="true">
            {brandIcon}
          </span>
          <div className="brand-text">
            {shopName}
            <span>{appSubtitle}</span>
          </div>
        </div>
        <nav className="sidebar-nav">
          <ul className="nav-list">
            {visibleLinks.map((link) => (
              <li key={link.to}>
                <NavLink
                  to={link.to}
                  className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                  onClick={() => setNavOpen(false)}
                >
                  <link.icon className="nav-link-icon" size={20} strokeWidth={1.75} aria-hidden />
                  {link.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="sidebar-footer">
          <span className="sidebar-user">{user?.username}</span>
          <button
            type="button"
            className="btn secondary sidebar-logout sidebar-arrange"
            title="Arrange menu"
            onClick={() => {
              setNavOpen(false)
              setArranging(true)
            }}
          >
            <ArrowUpDown size={20} strokeWidth={1.75} aria-hidden />
            <span className="sidebar-logout-label">Arrange menu</span>
          </button>
          <button
            type="button"
            className="btn secondary sidebar-logout"
            onClick={() => void logout()}
          >
            <LogOut size={20} strokeWidth={1.75} aria-hidden />
            <span className="sidebar-logout-label">Sign out</span>
          </button>
          <span className="sidebar-version">v{APP_VERSION}</span>
        </div>
      </aside>
      <main className="content">
        <UpdateBanner />
        <BackupHealthBanner />
        {/* Pages load on demand, so keep the sidebar and the module tabs in
            place while a page chunk arrives instead of blanking the shell. */}
        <Suspense fallback={<LoadingState />}>
          <Outlet />
        </Suspense>
      </main>
      {arranging ? (
        <ArrangeMenuModal
          items={visibleLinks}
          onClose={() => setArranging(false)}
          onSaved={async () => {
            await refresh()
            setArranging(false)
          }}
        />
      ) : null}
    </div>
  )
}
