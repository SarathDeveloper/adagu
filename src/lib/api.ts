import type {
  AppInfo,
  AuthUser,
  BackupFile,
  BackupInspection,
  BackupEncryptionStatus,
  BackupStatus,
  ChangePasswordInput,
  CreateUserInput,
  Customer,
  CustomerDocument,
  CustomerDocumentKind,
  CustomerNote,
  CustomerInput,
  DashboardSearchResult,
  MainDashboard,
  DueEntry,
  DueEntryInput,
  DueEntryUpdateInput,
  DuePaymentInput,
  DuesLedger,
  LoginInput,
  MetalRates,
  MetalRatesInput,
  PagedList,
  Pledge,
  PledgeAuction,
  PledgeAuctionInput,
  PledgeAuctionNoticeInput,
  PledgeAuctionSurplusInput,
  PledgeCollectInput,
  PledgeForfeitInput,
  PledgeInput,
  PledgeListQuery,
  PledgePayment,
  PledgePayoff,
  PledgePhoto,
  PledgePhotoKind,
  PledgeRedeemInput,
  PledgeReleaseItemInput,
  PledgeReminderEntry,
  PledgeRenewInput,
  PledgeSanctionInput,
  PledgeShortfallInput,
  PledgeTopup,
  PledgeTopupInput,
  PledgeUpdateInput,
  PledgeWhatsAppOpenInput,
  PledgeReminderSkipInput,
  PledgePaymentReceipt,
  WhatsAppReceiptResult,
  ResetPasswordInput,
  RecordCounts,
  ShopSettings,
  UpdatePermissionsInput,
  User,
  GoldSavingAccount,
  GoldSavingAccountDetail,
  GoldSavingAccountInput,
  GoldSavingAuditLog,
  GoldSavingCancelInput,
  GoldSavingDashboard,
  GoldSavingLedgerEntry,
  GoldSavingPassbook,
  GoldSavingPayment,
  GoldSavingPaymentInput,
  GoldSavingRate,
  GoldSavingRedemption,
  GoldSavingRedemptionInput,
  GoldSavingRefund,
  GoldSavingReportId,
  GoldSavingReportResult,
  GoldSavingScheme,
  GoldSavingSchemeInput,
} from '@shared/types'
import type { ReportDefinition, ReportId, ReportLookups, ReportResult } from '@shared/reportsCatalog'
import type {
  BankStatementBalance,
  DayBookDay,
  DayBookExpenseSummary,
  DayBookHistoryRow,
  DayBookSetupState,
  ManualMoneyKind,
  MoneyAccount,
  MoneyAccountBalance,
  MoneyAccountKind,
  MoneyAccountLedger,
  MoneyAccountOptions,
  MoneyEntry,
} from '@shared/dayBook'
import { localTodayIso } from '@shared/localDate'
import { downscaleImageFile } from './downscaleImage'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: {
        ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...init?.headers,
      },
    })
  } catch {
    throw new Error(
      'Cannot reach the API. Run `npm run dev` and confirm the server is listening on port 3000.',
    )
  }

  if (response.status === 204) {
    return undefined as T
  }

  const contentType = response.headers.get('content-type') ?? ''
  const isJson = contentType.includes('application/json')
  const payload = isJson ? await response.json() : await response.text()

  if (!response.ok) {
    const message =
      typeof payload === 'object' && payload && 'error' in payload
        ? String((payload as { error: string }).error)
        : typeof payload === 'string' && payload
          ? payload
          : `Request failed (${response.status})`
    throw new Error(message)
  }

  return payload as T
}

/** File name the server chose (exports gain `.pdenc` when encryption is on). */
function downloadName(response: Response, fallback: string): string {
  const header = response.headers.get('content-disposition') ?? ''
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header)
  return match?.[1] ? decodeURIComponent(match[1]) : fallback
}

function asPaged<T>(payload: unknown): PagedList<T> {
  if (Array.isArray(payload)) {
    return { items: payload, total: payload.length, page: 1, pageSize: payload.length }
  }
  const page = payload && typeof payload === 'object' ? (payload as Partial<PagedList<T>>) : {}
  const items = Array.isArray(page.items) ? page.items : []
  return {
    items,
    total: typeof page.total === 'number' ? page.total : items.length,
    page: typeof page.page === 'number' ? page.page : 1,
    pageSize: typeof page.pageSize === 'number' ? page.pageSize : items.length,
  }
}

function qs(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, String(value))
  }
  const encoded = search.toString()
  return encoded ? `?${encoded}` : ''
}

export const api = {
  getVersion: () => request<AppInfo>('/api/version'),

  login: (input: LoginInput) =>
    request<AuthUser>('/api/auth/login', { method: 'POST', body: JSON.stringify(input) }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  me: () => request<AuthUser>('/api/auth/me'),
  changePassword: (input: ChangePasswordInput) =>
    request<AuthUser>('/api/auth/change-password', { method: 'POST', body: JSON.stringify(input) }),

  listUsers: () => request<User[]>('/api/users'),
  createUser: (input: CreateUserInput) =>
    request<User>('/api/users', { method: 'POST', body: JSON.stringify(input) }),
  updateUserPermissions: (id: number, input: UpdatePermissionsInput) =>
    request<User>(`/api/users/${id}/permissions`, { method: 'PUT', body: JSON.stringify(input) }),
  resetUserPassword: (id: number, input: ResetPasswordInput) =>
    request<User>(`/api/users/${id}/reset-password`, { method: 'POST', body: JSON.stringify(input) }),
  deleteUser: (id: number) => request<void>(`/api/users/${id}`, { method: 'DELETE' }),

  getDashboard: () => request<MainDashboard>('/api/dashboard'),
  searchDashboard: (q: string) =>
    request<DashboardSearchResult>(`/api/dashboard/search${qs({ q })}`),

  listCustomers: (search?: string) => request<Customer[]>(`/api/customers${qs({ q: search })}`),
  getCustomer: (id: number) => request<Customer>(`/api/customers/${id}`),
  createCustomer: (input: CustomerInput) =>
    request<Customer>('/api/customers', { method: 'POST', body: JSON.stringify(input) }),
  updateCustomer: (id: number, input: CustomerInput) =>
    request<Customer>(`/api/customers/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deleteCustomer: (id: number) => request<void>(`/api/customers/${id}`, { method: 'DELETE' }),
  listCustomerDocuments: (id: number) =>
    request<CustomerDocument[]>(`/api/customers/${id}/documents`),
  uploadCustomerDocument: async (id: number, kind: CustomerDocumentKind, file: File) => {
    const body = new FormData()
    body.append('kind', kind)
    // Phone photos of a card are several MB; PDFs pass through untouched.
    body.append('file', await downscaleImageFile(file, kind === 'photo' ? 512 : 1600))
    return request<CustomerDocument>(`/api/customers/${id}/documents`, { method: 'POST', body })
  },
  deleteCustomerDocument: (id: number, documentId: number) =>
    request<CustomerDocument>(`/api/customers/${id}/documents/${documentId}`, { method: 'DELETE' }),
  listCustomerNotes: (id: number) => request<CustomerNote[]>(`/api/customers/${id}/notes`),
  addCustomerNote: (id: number, body: string) =>
    request<CustomerNote>(`/api/customers/${id}/notes`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    }),
  deleteCustomerNote: (id: number, noteId: number) =>
    request<CustomerNote>(`/api/customers/${id}/notes/${noteId}`, { method: 'DELETE' }),

  listDues: (search?: string) => request<DuesLedger>(`/api/dues${qs({ q: search })}`),
  createDueEntry: (input: DueEntryInput) =>
    request<DueEntry>('/api/dues', { method: 'POST', body: JSON.stringify(input) }),
  updateDueEntry: (input: DueEntryUpdateInput) =>
    request<DueEntry>(`/api/dues/${input.id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deleteDueEntry: (id: number) => request<void>(`/api/dues/${id}`, { method: 'DELETE' }),
  recordDuePayment: (input: DuePaymentInput) =>
    request<DueEntry>(`/api/dues/${input.dueEntryId}/payment`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  markDuePaid: (id: number) => request<DueEntry>(`/api/dues/${id}/mark-paid`, { method: 'POST' }),

  listPledges: async (input?: PledgeListQuery) =>
    asPaged<Pledge>(
      await request<unknown>(
        `/api/pledges${qs({
          page: input?.page != null ? String(input.page) : undefined,
          pageSize: input?.pageSize != null ? String(input.pageSize) : undefined,
          from: input?.from ?? undefined,
          to: input?.to ?? undefined,
          q: input?.q,
          status: input?.status && input.status !== 'all' ? input.status : undefined,
          sort: input?.sort,
        })}`,
      ),
    ),
  getNextPledgeReceiptNo: () => request<{ receiptNo: string }>('/api/pledges/next-receipt-no'),
  getPledge: (id: number) => request<Pledge>(`/api/pledges/${id}`),
  createPledge: (input: PledgeInput) =>
    request<Pledge>('/api/pledges', { method: 'POST', body: JSON.stringify(input) }),
  updatePledge: (input: PledgeUpdateInput) =>
    request<Pledge>(`/api/pledges/${input.id}`, { method: 'PUT', body: JSON.stringify(input) }),
  sanctionPledge: (id: number, input: PledgeSanctionInput = {}) =>
    request<Pledge>(`/api/pledges/${id}/sanction`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  redeemPledge: (input: PledgeRedeemInput) =>
    request<Pledge>(`/api/pledges/${input.id}/redeem`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  collectPledge: (input: PledgeCollectInput) =>
    request<Pledge>(`/api/pledges/${input.id}/collect`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  releasePledgeItem: (id: number, itemId: number, input: PledgeReleaseItemInput) =>
    request<Pledge>(`/api/pledges/${id}/items/${itemId}/release`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  forfeitPledge: (input: PledgeForfeitInput) =>
    request<Pledge>(`/api/pledges/${input.id}/forfeit`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  renewPledge: (input: PledgeRenewInput) =>
    request<Pledge>(`/api/pledges/${input.id}/renew`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deletePledge: (id: number) =>
    request<{ id: number }>(`/api/pledges/${id}`, { method: 'DELETE' }),
  listPledgeTopups: (id: number) => request<PledgeTopup[]>(`/api/pledges/${id}/topups`),
  addPledgeTopup: (input: PledgeTopupInput) =>
    request<Pledge>(`/api/pledges/${input.pledgeId}/topup`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  collectPledgeShortfall: (input: PledgeShortfallInput) =>
    request<Pledge>(`/api/pledges/${input.id}/collect-shortfall`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  undoLatestPledgePayment: (id: number) =>
    request<Pledge>(`/api/pledges/${id}/payments/latest`, { method: 'DELETE' }),
  getPledgeAuction: (id: number) => request<PledgeAuction | null>(`/api/pledges/${id}/auction`),
  sendPledgeAuctionNotice: (input: PledgeAuctionNoticeInput) =>
    request<PledgeAuction>(`/api/pledges/${input.id}/auction-notice`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  recordPledgeAuction: (input: PledgeAuctionInput) =>
    request<Pledge>(`/api/pledges/${input.id}/auction`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  markPledgeAuctionSurplusPaid: (input: PledgeAuctionSurplusInput) =>
    request<PledgeAuction>(`/api/pledges/${input.id}/auction-surplus-paid`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  listPledgePayments: (id: number) => request<PledgePayment[]>(`/api/pledges/${id}/payments`),
  getPledgePayoff: (id: number, date?: string) =>
    request<PledgePayoff>(`/api/pledges/${id}/payoff${qs({ date })}`),
  listPledgeReminders: (date?: string) =>
    request<PledgeReminderEntry[]>(`/api/pledges/reminders${qs({ date })}`),
  listPledgePhotos: (id: number) => request<PledgePhoto[]>(`/api/pledges/${id}/photos`),
  uploadPledgePhoto: async (id: number, kind: PledgePhotoKind, file: File) => {
    const body = new FormData()
    body.append('kind', kind)
    // Photos print a few centimetres wide, so shrink before upload.
    body.append('file', await downscaleImageFile(file))
    return request<PledgePhoto>(`/api/pledges/${id}/photos`, { method: 'POST', body })
  },
  deletePledgePhoto: (id: number, photoId: number) =>
    request<PledgePhoto>(`/api/pledges/${id}/photos/${photoId}`, { method: 'DELETE' }),
  openWhatsAppReminder: (input: PledgeWhatsAppOpenInput) =>
    request<{ ok: boolean }>('/api/system/open-whatsapp', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  skipPledgeReminder: (input: PledgeReminderSkipInput) =>
    request<{ ok: boolean }>('/api/system/reminders/skip', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getPledgePaymentReceipt: (paymentId: number) =>
    request<PledgePaymentReceipt>(`/api/pledges/payments/${paymentId}/receipt`),
  sendWhatsAppReceipt: (paymentId: number, pdf: Uint8Array) => {
    const body = new FormData()
    body.append('file', new Blob([pdf as BlobPart], { type: 'application/pdf' }), 'receipt.pdf')
    return request<WhatsAppReceiptResult>(`/api/system/whatsapp-receipt/${paymentId}`, {
      method: 'POST',
      body,
    })
  },

  getShopSettings: () => request<ShopSettings>('/api/settings'),
  getRecordCounts: () => request<RecordCounts>('/api/settings/counts'),
  updateShopSettings: (input: ShopSettings) =>
    request<ShopSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(input) }),
  skipShopSetup: () => request<ShopSettings>('/api/settings/skip-setup', { method: 'POST' }),
  uploadShopImage: async (file: File) => {
    const body = new FormData()
    // Uploaded images are shrunk first: they print a few centimetres wide but
    // are decoded on every print preview.
    body.append('file', await downscaleImageFile(file))
    return request<{ path: string }>('/api/settings/image', { method: 'POST', body })
  },

  getLatestMetalRates: () => request<MetalRates | null>('/api/metal-rates/latest'),
  listMetalRates: (days?: number) =>
    request<MetalRates[]>(days ? `/api/metal-rates?days=${days}` : '/api/metal-rates'),
  upsertMetalRates: (input: MetalRatesInput) =>
    request<MetalRates>('/api/metal-rates', { method: 'POST', body: JSON.stringify(input) }),

  getReportCatalog: () => request<ReportDefinition[]>('/api/reports'),
  getReportLookups: () => request<ReportLookups>('/api/reports/lookups'),
  runReport: (id: ReportId, query: { from?: string; to?: string; customerId?: number }) =>
    request<ReportResult>(
      `/api/reports/${id}${qs({
        from: query.from,
        to: query.to,
        customerId: query.customerId ? String(query.customerId) : undefined,
      })}`,
    ),

  listGsSchemes: () => request<GoldSavingScheme[]>('/api/gold-savings/schemes'),
  getGsScheme: (id: number) => request<GoldSavingScheme>(`/api/gold-savings/schemes/${id}`),
  createGsScheme: (input: GoldSavingSchemeInput) =>
    request<GoldSavingScheme>('/api/gold-savings/schemes', { method: 'POST', body: JSON.stringify(input) }),
  updateGsScheme: (id: number, input: GoldSavingSchemeInput) =>
    request<GoldSavingScheme>(`/api/gold-savings/schemes/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  listGsAccounts: (search?: string) =>
    request<GoldSavingAccount[]>(`/api/gold-savings/accounts${qs({ q: search })}`),
  getGsRate: (date: string, purity: string) =>
    request<GoldSavingRate>(`/api/gold-savings/rate${qs({ date, purity })}`),
  getGsAccount: (id: number) => request<GoldSavingAccountDetail>(`/api/gold-savings/accounts/${id}`),
  createGsAccount: (input: GoldSavingAccountInput) =>
    request<GoldSavingAccountDetail>('/api/gold-savings/accounts', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  cancelGsAccount: (id: number, input: GoldSavingCancelInput) =>
    request<GoldSavingAccountDetail>(`/api/gold-savings/accounts/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getGsRefund: (id: number) => request<GoldSavingRefund>(`/api/gold-savings/refunds/${id}`),
  collectGsPayment: (input: GoldSavingPaymentInput) =>
    request<GoldSavingPayment>('/api/gold-savings/payments', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getGsPayment: (id: number) => request<GoldSavingPayment>(`/api/gold-savings/payments/${id}`),
  reverseGsPayment: (id: number, reason: string) =>
    request<GoldSavingPayment>(`/api/gold-savings/payments/${id}/reverse`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  waiveGsInstallment: (installmentId: number, reason: string) =>
    request<GoldSavingAccountDetail>(`/api/gold-savings/installments/${installmentId}/waive`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  getGsLedger: (accountId: number, query?: { from?: string; to?: string }) =>
    request<GoldSavingLedgerEntry[]>(
      `/api/gold-savings/accounts/${accountId}/ledger${qs({ from: query?.from, to: query?.to })}`,
    ),
  getGsPassbook: (accountId: number) =>
    request<GoldSavingPassbook>(`/api/gold-savings/accounts/${accountId}/passbook`),
  getGsAudit: (accountId: number) =>
    request<GoldSavingAuditLog[]>(`/api/gold-savings/accounts/${accountId}/audit`),
  processGsRedemption: (input: GoldSavingRedemptionInput) =>
    request<GoldSavingRedemption>('/api/gold-savings/redemptions', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  listGsRedemptions: (accountId?: number) =>
    request<GoldSavingRedemption[]>(
      `/api/gold-savings/redemptions${qs({ accountId: accountId ? String(accountId) : undefined })}`,
    ),
  getGsRedemption: (id: number) =>
    request<GoldSavingRedemption>(`/api/gold-savings/redemptions/${id}`),
  getGsDashboard: () => request<GoldSavingDashboard>('/api/gold-savings/dashboard'),
  runGsReport: (
    id: GoldSavingReportId,
    query?: { from?: string; to?: string; schemeId?: number; q?: string; customerId?: number },
  ) =>
    request<GoldSavingReportResult>(
      `/api/gold-savings/reports/${id}${qs({
        from: query?.from,
        to: query?.to,
        schemeId: query?.schemeId ? String(query.schemeId) : undefined,
        q: query?.q,
        customerId: query?.customerId ? String(query.customerId) : undefined,
      })}`,
    ),

  /** Save the signed-in person's sidebar order; an empty list resets it. */
  saveNavOrder: (order: string[]) =>
    request<User>('/api/auth/me/nav-order', { method: 'PUT', body: JSON.stringify({ order }) }),

  // ------------------------------------------------------------ Daily Ledger
  getMoneyAccountOptions: () => request<MoneyAccountOptions>('/api/money-accounts'),
  getDayBookSetup: () => request<DayBookSetupState>('/api/day-book/setup'),
  setupDayBook: (input: {
    startDate: string
    openingBalances: { accountId: number; openingBalance: number }[]
  }) =>
    request<DayBookSetupState>('/api/day-book/setup', { method: 'POST', body: JSON.stringify(input) }),
  listMoneyAccountBalances: (asOf?: string) =>
    request<MoneyAccountBalance[]>(`/api/day-book/accounts${qs({ asOf })}`),
  createMoneyAccount: (input: {
    name: string
    kind: MoneyAccountKind
    bankName?: string
    accountNumber?: string
    ifsc?: string
    openingBalance?: number
  }) =>
    request<MoneyAccount>('/api/day-book/accounts', { method: 'POST', body: JSON.stringify(input) }),
  updateMoneyAccount: (
    id: number,
    input: Partial<{
      name: string
      bankName: string
      accountNumber: string
      ifsc: string
      openingBalance: number
      isActive: boolean
      isDefault: boolean
    }>,
  ) =>
    request<MoneyAccount>(`/api/day-book/accounts/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deleteMoneyAccount: (id: number) =>
    request<void>(`/api/day-book/accounts/${id}`, { method: 'DELETE' }),
  getMoneyAccountLedger: (id: number, query: { from?: string; to?: string } = {}) =>
    request<MoneyAccountLedger>(`/api/day-book/accounts/${id}/ledger${qs(query)}`),
  addBankStatement: (accountId: number, input: { statementDate: string; balance: number; note?: string }) =>
    request<BankStatementBalance>(`/api/day-book/accounts/${accountId}/statements`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deleteBankStatement: (id: number) =>
    request<void>(`/api/day-book/statements/${id}`, { method: 'DELETE' }),
  getDayBookDay: (date?: string) => request<DayBookDay>(`/api/day-book/day${qs({ date })}`),
  addMoneyEntry: (input: {
    entryDate: string
    kind: ManualMoneyKind
    accountId: number
    toAccountId?: number
    amount: number
    head?: string
    reference?: string
    note?: string
  }) => request<MoneyEntry[]>('/api/day-book/entries', { method: 'POST', body: JSON.stringify(input) }),
  updateMoneyEntry: (
    id: number,
    input: {
      entryDate: string
      accountId: number
      toAccountId?: number
      amount: number
      head?: string
      reference?: string
      note?: string
    },
  ) => request<MoneyEntry[]>(`/api/day-book/entries/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deleteMoneyEntry: (id: number) =>
    request<void>(`/api/day-book/entries/${id}`, { method: 'DELETE' }),
  setMoneyEntryCleared: (id: number, clearedDate: string | null) =>
    request<MoneyEntry>(`/api/day-book/entries/${id}/cleared`, {
      method: 'PUT',
      body: JSON.stringify({ clearedDate }),
    }),
  closeDayBook: (input: { date: string; counts: { accountId: number; counted: number }[]; note?: string }) =>
    request<DayBookDay>('/api/day-book/close', { method: 'POST', body: JSON.stringify(input) }),
  reopenDayBook: (input: { date: string; reason: string }) =>
    request<DayBookDay>('/api/day-book/reopen', { method: 'POST', body: JSON.stringify(input) }),
  getDayBookHistory: (query: { from?: string; to?: string } = {}) =>
    request<DayBookHistoryRow[]>(`/api/day-book/history${qs(query)}`),
  getDayBookExpenses: (query: { from?: string; to?: string } = {}) =>
    request<DayBookExpenseSummary>(`/api/day-book/expenses${qs(query)}`),
  getExpenseHeads: () => request<string[]>('/api/day-book/expense-heads'),
  /** Returns where the file went: a path from the Save dialog, `null` if cancelled, or `'download'`. */
  downloadDayBookExcel: async (from: string, to: string): Promise<string | null> => {
    const response = await fetch(`/api/day-book/export${qs({ from, to })}`, { credentials: 'same-origin' })
    if (!response.ok) throw new Error('Daily Ledger export failed')
    const filename = downloadName(response, `daily-ledger-${from}-to-${to}.xlsx`)
    const blob = await response.blob()
    // The desktop window ignores browser downloads, so use its Save dialog.
    if (window.desktopAPI?.saveFile) {
      const result = await window.desktopAPI.saveFile(
        new Uint8Array(await blob.arrayBuffer()),
        filename,
        'Excel workbook',
        'xlsx',
      )
      return result.canceled ? null : (result.filePath ?? filename)
    }
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
    return 'download'
  },

  getBackupStatus: () => request<BackupStatus>('/api/backup/status'),
  updateBackupSettings: (input: {
    frequency: BackupStatus['frequency']
    time: string
    offsiteDir?: string
  }) => request<BackupStatus>('/api/backup/settings', { method: 'PUT', body: JSON.stringify(input) }),
  copyBackupOffsite: () => request<BackupStatus>('/api/backup/offsite-copy', { method: 'POST' }),
  listBackups: () => request<BackupFile[]>('/api/backup/list'),
  inspectBackup: (name: string) =>
    request<BackupInspection>('/api/backup/inspect', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  createBackup: () => request<BackupFile>('/api/backup/create', { method: 'POST' }),
  restoreBackupByName: (name: string) =>
    request<BackupStatus>('/api/backup/restore-local', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  deleteBackup: (name: string) =>
    request<void>(`/api/backup/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  exportDatabase: async () => {
    if (window.desktopAPI) {
      const result = await window.desktopAPI.exportDatabase()
      if (result.canceled) {
        throw new Error('Export cancelled')
      }
      return
    }
    const response = await fetch('/api/backup/export', { credentials: 'same-origin' })
    if (!response.ok) {
      throw new Error('Export failed')
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = downloadName(response, `pawndesk-backup-${localTodayIso()}.db`)
    link.click()
    URL.revokeObjectURL(url)
  },
  exportFullBackup: async () => {
    if (window.desktopAPI) {
      const result = await window.desktopAPI.exportFullBackup()
      if (result.canceled) {
        throw new Error('Export cancelled')
      }
      return
    }
    const response = await fetch('/api/backup/export-full', { credentials: 'same-origin' })
    if (!response.ok) {
      throw new Error('Full backup failed')
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = downloadName(response, `pawndesk-full-${localTodayIso()}.zip`)
    link.click()
    URL.revokeObjectURL(url)
  },
  exportExcel: async () => {
    if (window.desktopAPI) {
      const result = await window.desktopAPI.exportExcel()
      if (result.canceled) {
        throw new Error('Export cancelled')
      }
      return
    }
    const response = await fetch('/api/backup/export-excel', { credentials: 'same-origin' })
    if (!response.ok) {
      throw new Error('Excel export failed')
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `pawndesk-tables-${localTodayIso()}.xlsx`
    link.click()
    URL.revokeObjectURL(url)
  },
  restoreDatabase: async (file: File, secret?: { password?: string; recoveryKey?: string }) => {
    const body = new FormData()
    // Text fields first, so they are parsed before the (possibly large) file.
    if (secret?.password) body.append('password', secret.password)
    if (secret?.recoveryKey) body.append('recoveryKey', secret.recoveryKey)
    body.append('file', file)
    return request<BackupStatus>('/api/backup/restore', { method: 'POST', body })
  },
  getBackupEncryption: () => request<BackupEncryptionStatus>('/api/backup/encryption'),
  enableBackupEncryption: (password: string) =>
    request<{ recoveryKey: string }>('/api/backup/encryption', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  changeBackupPassword: (input: { currentPassword?: string; recoveryKey?: string; newPassword: string }) =>
    request<BackupEncryptionStatus>('/api/backup/encryption/password', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  unlockBackupEncryption: (input: { password?: string; recoveryKey?: string }) =>
    request<BackupEncryptionStatus>('/api/backup/encryption/unlock', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
}
