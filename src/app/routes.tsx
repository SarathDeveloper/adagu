import { createBrowserRouter, Navigate } from 'react-router-dom'
import { AppLayout } from './layout/AppLayout'
import { RequireAuth } from '../features/auth/RequireAuth'
import { LoginPage } from '../features/auth/LoginPage'
import { AdaguLayout } from '../features/pledges/AdaguLayout'
import { PledgeEditorRoute } from './PledgeEditorRoute'
import { ReportsLayout } from '../features/reports/ReportsLayout'
import { DayBookLayout } from '../features/dayBook/DayBookLayout'
import {
  GoldSavingsIndexRedirect,
  GoldSavingsLayout,
} from '../features/goldSavings/GoldSavingsLayout'
import { GOLD_SAVINGS_VISIBLE } from '../features/goldSavings/visibility'
import { RouteErrorPage } from '../components/RouteErrorPage'
import { NotFoundPage } from '../components/NotFoundPage'
import {
  AccountDetailPage,
  AccountsListPage,
  AdaguListPage,
  ChangePasswordPage,
  ShopSetupPage,
  CollectionsPage,
  CustomerDetailPage,
  CustomersPage,
  DashboardPage,
  DayBookAccountsPage,
  DayBookDayPage,
  DayBookHistoryPage,
  DuesPage,
  EnrollmentPage,
  GoldSavingsDashboardPage,
  GoldSavingsReportsPage,
  MaturityPage,
  OverdueAgingPage,
  ReportViewPage,
  SchemeConfigPage,
  SchemeLedgerPage,
  SettingsPage,
  UsersPage,
} from './lazyPages'

/**
 * The application's routes.
 *
 * Layouts and the auth gate are static because they wrap everything. Pages come
 * from `lazyPages.ts`. The `/print/*` routes are not here: they are served by a
 * separate `print.html` document, see `src/print/printRoutes.tsx`.
 *
 * The app is Adagu and Gold Savings only. The old `/billing/*` and inventory
 * paths still redirect so bookmarks and stale links do not 404.
 */
export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorPage />,
    children: [
      {
        path: '/login',
        element: <LoginPage />,
      },
      {
        path: '/change-password',
        element: (
          <RequireAuth>
            <ChangePasswordPage />
          </RequireAuth>
        ),
      },
      {
        path: '/setup',
        element: (
          <RequireAuth>
            <ShopSetupPage />
          </RequireAuth>
        ),
      },
      {
        path: '/',
        element: (
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        ),
        children: [
          { index: true, element: <Navigate to="/dashboard" replace /> },
          { path: 'dashboard', element: <DashboardPage /> },
          {
            path: 'adagu',
            element: <AdaguLayout />,
            children: [
              { index: true, element: <AdaguListPage /> },
              { path: 'new', element: <PledgeEditorRoute /> },
              { path: ':id', element: <PledgeEditorRoute /> },
            ],
          },
          { path: 'customers', element: <CustomersPage /> },
          { path: 'customers/:id', element: <CustomerDetailPage /> },
          { path: 'dues', element: <DuesPage /> },
          {
            path: 'day-book',
            element: <DayBookLayout />,
            children: [
              { index: true, element: <DayBookDayPage /> },
              { path: 'accounts', element: <DayBookAccountsPage /> },
              { path: 'history', element: <DayBookHistoryPage /> },
            ],
          },
          {
            path: 'reports',
            element: <ReportsLayout />,
            children: [
              { index: true, element: <Navigate to="/reports/active-pledges" replace /> },
              { path: ':reportId', element: <ReportViewPage /> },
            ],
          },
          { path: 'rates', element: <Navigate to="/dashboard" replace /> },
          {
            path: 'gold-savings',
            element: GOLD_SAVINGS_VISIBLE ? (
              <GoldSavingsLayout />
            ) : (
              <Navigate to="/dashboard" replace />
            ),
            children: [
              { index: true, element: <GoldSavingsIndexRedirect /> },
              { path: 'dashboard', element: <GoldSavingsDashboardPage /> },
              { path: 'schemes', element: <SchemeConfigPage /> },
              { path: 'enroll', element: <EnrollmentPage /> },
              { path: 'accounts', element: <AccountsListPage /> },
              { path: 'accounts/:id', element: <AccountDetailPage /> },
              { path: 'collections', element: <CollectionsPage /> },
              { path: 'ledger', element: <SchemeLedgerPage /> },
              { path: 'maturity', element: <MaturityPage /> },
              { path: 'overdue', element: <OverdueAgingPage /> },
              { path: 'reports', element: <GoldSavingsReportsPage /> },
            ],
          },
          { path: 'settings', element: <SettingsPage /> },
          { path: 'users', element: <UsersPage /> },

          // Retired modules. Keep old links working.
          { path: 'billing', element: <Navigate to="/adagu" replace /> },
          { path: 'billing/*', element: <Navigate to="/adagu" replace /> },
          { path: 'invoices', element: <Navigate to="/adagu" replace /> },
          { path: 'invoices/*', element: <Navigate to="/adagu" replace /> },
          { path: 'inventory/*', element: <Navigate to="/dashboard" replace /> },
          { path: 'products', element: <Navigate to="/dashboard" replace /> },
          { path: 'stock', element: <Navigate to="/dashboard" replace /> },
          { path: 'suppliers', element: <Navigate to="/dashboard" replace /> },
          { path: 'inwards', element: <Navigate to="/dashboard" replace /> },
          { path: 'inwards/*', element: <Navigate to="/dashboard" replace /> },
        ],
      },
      {
        path: '*',
        element: <NotFoundPage />,
      },
    ],
  },
])
