import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Download,
  FileText,
  Gem,
  IdCard,
  MapPin,
  MoreVertical,
  Phone,
  Printer,
  RotateCcw,
  User,
  Zap,
} from 'lucide-react'
import type { AdaguDueSummary, DueEntry, Pledge, PledgeItem, PledgePayment, PledgeStatus } from '@shared/types'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { Drawer } from '../../components/Drawer'
import { LoadingState } from '../../components/LoadingState'
import {
  formatCurrency,
  formatDisplayDate,
  formatDisplayDateTime,
  formatWeight,
} from '../../lib/format'
import { api } from '../../lib/api'
import { useAuth } from '../auth/authContext'
import { AuctionSurplusPanel } from './AuctionSurplusPanel'
import { AdaguQuickActions } from './AdaguQuickActions'
import { pledgePaymentModeLabel } from './pledgePaymentModes'
import { PledgePhotosStrip } from '../pledges/PledgePhotosStrip'
import { ReleaseItemModal } from '../pledges/ReleaseItemModal'
import { PrintPreviewModal } from '../print/PrintPreviewModal'
import { printPreviewPaths } from '../print/printPreviewPaths'

function paymentKindLabel(kind: PledgePayment['kind']) {
  if (kind === 'redeem') return 'Loan settled'
  if (kind === 'renewal') return 'Renewal interest'
  if (kind === 'transfer') return 'Principal transfer'
  if (kind === 'auction') return 'Auction settlement'
  return 'Payment received'
}

function paymentSplitNote(payment: PledgePayment) {
  const parts: string[] = []
  if (payment.interestPart) parts.push(`Interest ${formatCurrency(payment.interestPart)}`)
  if (payment.principalPart) parts.push(`Principal ${formatCurrency(payment.principalPart)}`)
  if (payment.discount) parts.push(`Discount ${formatCurrency(payment.discount)}`)
  parts.push(pledgePaymentModeLabel(payment.mode))
  return parts.join(' · ')
}

function statusLabel(status: PledgeStatus) {
  if (status === 'redeemed') return 'Released'
  if (status === 'forfeited') return 'Forfeited'
  if (status === 'renewed') return 'Renewed'
  if (status === 'draft') return 'Draft'
  return 'Active'
}

function statusHint(status: PledgeStatus, remaining: number) {
  if (status === 'renewed') return 'Loan carried into a new ticket'
  if (status === 'redeemed' || remaining <= 0) return 'Loan has been settled'
  if (status === 'forfeited') return 'Pledge closed without gold release'
  return remaining > 0 ? 'Loan is outstanding' : 'No remaining due'
}

function historyTime(iso: string | null | undefined) {
  const formatted = formatDisplayDateTime(iso)
  if (formatted === '—') return ''
  const parts = formatted.trim().split(' ')
  return parts.length >= 2 ? `${parts[parts.length - 2]} ${parts[parts.length - 1]}` : ''
}

type HistoryRow = {
  id: string
  date: string
  time: string
  title: string
  note: string
}

const NO_PAYMENTS: PledgePayment[] = []

export function AdaguDueDetailDrawer({
  summary,
  payments = [],
  busy,
  onClose,
  onCollectInterest,
  onTopup,
  onRedeem,
  onRenew,
  onAuctionNotice,
  onRecordAuction,
  onPrintNotice,
  onViewBill,
  onReleaseReceipt,
  onCollectShortfall,
  onUndoPayment,
  onChanged,
}: {
  summary: AdaguDueSummary
  payments?: DueEntry[]
  busy?: boolean
  onClose: () => void
  onCollectInterest: () => void
  onTopup: () => void
  onRedeem: () => void
  onRenew?: () => void
  onAuctionNotice: () => void
  onRecordAuction: () => void
  onPrintNotice: () => void
  onViewBill: () => void
  onReleaseReceipt: () => void
  onCollectShortfall?: () => void
  onUndoPayment?: () => Promise<void>
  /** Called after the drawer itself changes the loan (a jewel release). */
  onChanged?: () => void
}) {
  // What was loaded, and for which request. Kept as one value so the effect
  // below only sets state from its async callback.
  const [loaded, setLoaded] = useState<{
    key: string
    pledgeId: number
    pledge: Pledge | null
    payments: PledgePayment[]
    error: string | null
  } | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [undoOpen, setUndoOpen] = useState(false)
  const [undoBusy, setUndoBusy] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [releaseItem, setReleaseItem] = useState<PledgeItem | null>(null)
  const [releaseSlipId, setReleaseSlipId] = useState<number | null>(null)
  const moreRef = useRef<HTMLDivElement | null>(null)
  const { isAdmin } = useAuth()

  // The parent replaces `summary` after every action it runs (collect, top-up,
  // redeem, renew). Reload whenever the loan's figures move, not only when a
  // different loan is opened, or the history and the Undo prompt go stale.
  const requestKey = [
    summary.pledgeId,
    reloadToken,
    summary.status,
    summary.remaining,
    summary.amountCollected,
    summary.principalOutstanding,
    summary.interestPaidUpto,
  ].join('|')

  useEffect(() => {
    let active = true
    const pledgeId = summary.pledgeId
    void (async () => {
      try {
        const [data, payments] = await Promise.all([
          api.getPledge(pledgeId),
          api.listPledgePayments(pledgeId).catch(() => [] as PledgePayment[]),
        ])
        if (active) setLoaded({ key: requestKey, pledgeId, pledge: data, payments, error: null })
      } catch (err) {
        if (active) {
          setLoaded({
            key: requestKey,
            pledgeId,
            pledge: null,
            payments: [],
            error: err instanceof Error ? err.message : 'Failed to load Adagu details',
          })
        }
      }
    })()
    return () => {
      active = false
    }
  }, [requestKey, summary.pledgeId])

  // Data for another loan is never shown, so switching rows cannot show stale
  // items or history; a reload of the same loan keeps the old data until the
  // new data arrives.
  const current = loaded && loaded.pledgeId === summary.pledgeId ? loaded : null
  const pledge = current?.pledge ?? null
  const pledgePayments = current?.payments ?? NO_PAYMENTS
  const loading = current?.key !== requestKey
  const error = actionError ?? current?.error ?? null
  const setError = setActionError

  useEffect(() => {
    if (!moreOpen) return
    function onPointerDown(event: PointerEvent) {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) {
        setMoreOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [moreOpen])

  // Referentially stable so the history memo below does not rebuild each render.
  const topups = useMemo(
    () => pledge?.topups ?? summary.topups ?? [],
    [pledge?.topups, summary.topups],
  )
  const items = pledge?.items ?? []
  const heldCount = items.filter((item) => !item.releasedAt).length
  const canReleaseItem = summary.status === 'active' && heldCount > 1
  const settled = summary.status === 'redeemed' || summary.remaining <= 0
  const activeLoan = summary.status === 'active' && summary.remaining > 0
  const statusTone =
    summary.status === 'redeemed' || settled
      ? 'success'
      : summary.status === 'forfeited'
        ? 'danger'
        : summary.isInterestOverdue
          ? 'danger'
          : 'active'

  const history = useMemo<HistoryRow[]>(() => {
    if (pledgePayments.length > 0) {
      return pledgePayments
        .map((payment) => ({
          id: `pledge-pay-${payment.id}`,
          date: payment.paymentDate,
          time: historyTime(payment.createdAt),
          title: `${paymentKindLabel(payment.kind)} · ${formatCurrency(payment.amount)}`,
          note: payment.note || paymentSplitNote(payment),
        }))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    }
    const rows: HistoryRow[] = payments.map((payment) => ({
      id: `pay-${payment.id}`,
      date: payment.entryDate,
      time: historyTime(payment.createdAt),
      title: `Paid ${formatCurrency(payment.amount)}`,
      note:
        payment.note ||
        (summary.status === 'redeemed' && payment.amount >= summary.principal
          ? 'Loan settled (Full payment)'
          : 'Payment received'),
    }))
    for (const topup of topups) {
      rows.push({
        id: `topup-${topup.id}`,
        date: topup.topupDate,
        time: historyTime(topup.createdAt),
        title: `Extra ${formatCurrency(topup.amount)}`,
        note: topup.note || 'Extra loan',
      })
    }
    if (rows.length === 0 && summary.amountCollected > 0) {
      rows.push({
        id: 'collected',
        date: pledge?.redeemedDate || summary.pledgeDate,
        time: historyTime(pledge?.createdAt),
        title: `Paid ${formatCurrency(summary.amountCollected)}`,
        note: summary.status === 'redeemed' ? 'Loan settled (Full payment)' : 'Amount collected',
      })
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
  }, [
    pledgePayments,
    payments,
    topups,
    summary.amountCollected,
    summary.pledgeDate,
    summary.principal,
    summary.status,
    pledge,
  ])

  function downloadReceipt() {
    onViewBill()
  }

  const lastPledgePayment = pledgePayments[pledgePayments.length - 1]
  const lastPaymentIsStructural =
    lastPledgePayment != null &&
    (lastPledgePayment.kind === 'transfer' ||
      lastPledgePayment.kind === 'renewal' ||
      lastPledgePayment.kind === 'auction')
  const canUndo =
    Boolean(isAdmin && onUndoPayment && lastPledgePayment) &&
    !lastPaymentIsStructural &&
    (summary.status === 'active' || summary.status === 'redeemed')

  async function undoLastPayment() {
    if (!onUndoPayment) return
    setUndoBusy(true)
    setError(null)
    try {
      await onUndoPayment()
      setReloadToken((token) => token + 1)
      setUndoOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to undo the payment')
    } finally {
      setUndoBusy(false)
    }
  }

  return (
    <Drawer title={summary.customerName} onClose={onClose} size="page" hideTitle>
      {loading && !pledge ? (
        <LoadingState />
      ) : (
        <div className="adagu-detail">
          <header className="adagu-detail-toolbar">
            <button type="button" className="btn ghost adagu-detail-back" onClick={onClose}>
              <ArrowLeft size={16} strokeWidth={1.75} aria-hidden />
              Back to Due List
            </button>
            <div className="adagu-detail-toolbar-actions">
              <button type="button" className="btn secondary" onClick={onViewBill}>
                <Printer size={16} strokeWidth={1.75} aria-hidden />
                Print Receipt
              </button>
              <button type="button" className="btn secondary" onClick={downloadReceipt}>
                <Download size={16} strokeWidth={1.75} aria-hidden />
                Download Receipt
              </button>
              <div className="adagu-detail-more" ref={moreRef}>
                <button
                  type="button"
                  className="btn secondary adagu-detail-more-btn"
                  aria-label="More"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen((open) => !open)}
                >
                  <MoreVertical size={16} strokeWidth={1.75} aria-hidden />
                  More
                </button>
                {moreOpen ? (
                  <div className="adagu-detail-more-menu" role="menu">
                    {activeLoan ? (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          className="adagu-detail-more-item"
                          disabled={busy}
                          onClick={() => {
                            setMoreOpen(false)
                            onCollectInterest()
                          }}
                        >
                          Collect interest
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="adagu-detail-more-item"
                          disabled={busy}
                          onClick={() => {
                            setMoreOpen(false)
                            onTopup()
                          }}
                        >
                          Extra loan
                        </button>
                        {onRenew ? (
                          <button
                            type="button"
                            role="menuitem"
                            className="adagu-detail-more-item"
                            disabled={busy}
                            onClick={() => {
                              setMoreOpen(false)
                              onRenew()
                            }}
                          >
                            Renew loan
                          </button>
                        ) : null}
                        <button
                          type="button"
                          role="menuitem"
                          className="adagu-detail-more-item"
                          disabled={busy}
                          onClick={() => {
                            setMoreOpen(false)
                            onAuctionNotice()
                          }}
                        >
                          Auction notice
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="adagu-detail-more-item"
                          disabled={busy}
                          onClick={() => {
                            setMoreOpen(false)
                            onRecordAuction()
                          }}
                        >
                          Record auction
                        </button>
                        {summary.auctionNoticeDate ? (
                          <button
                            type="button"
                            role="menuitem"
                            className="adagu-detail-more-item"
                            onClick={() => {
                              setMoreOpen(false)
                              onPrintNotice()
                            }}
                          >
                            Print notice
                          </button>
                        ) : null}
                      </>
                    ) : null}
                    {summary.status === 'redeemed' ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="adagu-detail-more-item"
                        onClick={() => {
                          setMoreOpen(false)
                          onReleaseReceipt()
                        }}
                      >
                        Release receipt
                      </button>
                    ) : null}
                    <Link
                      role="menuitem"
                      className="adagu-detail-more-item"
                      to={`/adagu/${summary.pledgeId}`}
                      onClick={() => setMoreOpen(false)}
                    >
                      Open loan editor
                    </Link>
                  </div>
                ) : null}
              </div>
            </div>
          </header>

          {error ? <p className="muted">{error}</p> : null}

          <section className="adagu-detail-customer">
            <div className="adagu-detail-customer-main">
              <div className="adagu-detail-avatar" aria-hidden>
                <User size={22} strokeWidth={1.75} />
              </div>
              <div className="adagu-detail-customer-copy">
                <h2>{summary.customerName}</h2>
                {pledge?.guardianName ? (
                  <p className="muted">Guardian: {pledge.guardianName}</p>
                ) : null}
                <div className="adagu-detail-customer-meta">
                  <span>
                    <IdCard size={14} strokeWidth={1.75} aria-hidden />
                    <span>
                      <small>Customer ID</small>
                      <strong>{summary.customerId}</strong>
                    </span>
                  </span>
                  <span>
                    <Phone size={14} strokeWidth={1.75} aria-hidden />
                    <span>
                      <small>Contact</small>
                      <strong>{summary.customerPhone || '—'}</strong>
                    </span>
                  </span>
                  <span>
                    <MapPin size={14} strokeWidth={1.75} aria-hidden />
                    <span>
                      <small>Address</small>
                      <strong>{pledge?.customerAddress || '—'}</strong>
                    </span>
                  </span>
                </div>
                {pledge?.renewedFromId ? (
                  <p className="muted">
                    Renewed from{' '}
                    <Link to={`/adagu/${pledge.renewedFromId}`}>
                      {pledge.renewedFromReceiptNo || `ADG #${pledge.renewedFromId}`}
                    </Link>
                  </p>
                ) : null}
                {pledge?.renewedToId ? (
                  <p className="muted">
                    Renewed to{' '}
                    <Link to={`/adagu/${pledge.renewedToId}`}>
                      {pledge.renewedToReceiptNo || `ADG #${pledge.renewedToId}`}
                    </Link>
                  </p>
                ) : null}
              </div>
            </div>
            <div className={`adagu-detail-status adagu-detail-status--${statusTone}`}>
              <strong>
                <CheckCircle2 size={16} strokeWidth={2} aria-hidden />
                {statusLabel(summary.status)}
              </strong>
              <span>{statusHint(summary.status, summary.remaining)}</span>
            </div>
          </section>

          <section className="adagu-detail-card">
            <div className="adagu-detail-card-head">
              <FileText size={16} strokeWidth={1.75} aria-hidden />
              <h3>Loan Summary</h3>
            </div>
            <dl className="adagu-detail-stats adagu-detail-stats--loan">
              <div>
                <dt>Loan ID</dt>
                <dd>{summary.receiptNo}</dd>
              </div>
              <div>
                <dt>Loan Date</dt>
                <dd>{formatDisplayDate(summary.pledgeDate)}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <span className={`adagu-detail-pill adagu-detail-pill--${statusTone}`}>
                    <CheckCircle2 size={12} strokeWidth={2} aria-hidden />
                    {statusLabel(summary.status)}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Principal</dt>
                <dd>{formatCurrency(summary.principal)}</dd>
              </div>
              <div>
                <dt>Interest</dt>
                <dd>{summary.interestPct}%</dd>
              </div>
            </dl>
          </section>

          <section className="adagu-detail-card">
            <div className="adagu-detail-card-head">
              <Gem size={16} strokeWidth={1.75} aria-hidden />
              <h3>Gold Pledged</h3>
            </div>
            {items.length === 0 ? (
              <p className="muted">No pledged items on this loan.</p>
            ) : (
              <table className="adagu-detail-table">
                <thead>
                  <tr>
                    <th>S.No</th>
                    <th>Item</th>
                    <th>Metal</th>
                    <th>Net Wt</th>
                    <th>Pcs</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, index) => (
                    <tr key={item.id}>
                      <td>{index + 1}</td>
                      <td>
                        {item.description || '—'}
                        {item.identification ? <span className="cell-hint">{item.identification}</span> : null}
                      </td>
                      <td>
                        {item.metal}
                        {item.purity ? ` ${item.purity}` : ''}
                      </td>
                      <td className="num">{formatWeight(item.netWeight)}</td>
                      <td className="num">{item.pieces}</td>
                      <td>
                        {item.releasedAt ? (
                          <span className="muted">Released</span>
                        ) : canReleaseItem ? (
                          <button
                            type="button"
                            className="adagu-release-btn"
                            disabled={busy}
                            onClick={() => setReleaseItem(item)}
                          >
                            Release
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="adagu-detail-card">
            <div className="adagu-detail-card-head">
              <Gem size={16} strokeWidth={1.75} aria-hidden />
              <h3>Photos</h3>
            </div>
            <div className="adagu-detail-photos">
              <PledgePhotosStrip
                pledgeId={summary.pledgeId}
                photos={pledge?.photos ?? []}
                kind="item"
                label="Pledged items"
              />
              {(pledge?.photos ?? []).some((photo) => photo.kind === 'customer') ? (
                <PledgePhotosStrip
                  pledgeId={summary.pledgeId}
                  photos={pledge?.photos ?? []}
                  kind="customer"
                  label="Borrower"
                />
              ) : null}
              {(pledge?.photos ?? []).some((photo) => photo.kind === 'id_proof') ? (
                <PledgePhotosStrip
                  pledgeId={summary.pledgeId}
                  photos={pledge?.photos ?? []}
                  kind="id_proof"
                  label="ID proof"
                />
              ) : null}
            </div>
          </section>

          <div className="adagu-detail-split">
            <section className="adagu-detail-card">
              <div className="adagu-detail-card-head">
                <CalendarDays size={16} strokeWidth={1.75} aria-hidden />
                <h3>Due Summary</h3>
              </div>
              {summary.isInterestOverdue ? (
                <p className="dues-overdue-copy">Interest period is overdue.</p>
              ) : null}
              <dl className="adagu-detail-stats adagu-detail-stats--due">
                <div>
                  <dt>Monthly interest</dt>
                  <dd>{formatCurrency(summary.monthlyInterest)}</dd>
                </div>
                <div>
                  <dt>Interest due</dt>
                  <dd>{formatCurrency(summary.interestDue)}</dd>
                </div>
                <div>
                  <dt>Interest paid up to</dt>
                  <dd>{formatDisplayDate(summary.interestPaidUpto)}</dd>
                </div>
                <div>
                  <dt>Principal outstanding</dt>
                  <dd>{formatCurrency(summary.principalOutstanding)}</dd>
                </div>
                <div>
                  <dt>Next due</dt>
                  <dd>{formatDisplayDate(summary.nextInterestDue)}</dd>
                </div>
                <div>
                  <dt>Days active</dt>
                  <dd>{summary.daysActive}</dd>
                </div>
                <div>
                  <dt>Total due</dt>
                  <dd>{formatCurrency(summary.totalDue)}</dd>
                </div>
                <div>
                  <dt>Collected</dt>
                  <dd>{formatCurrency(summary.amountCollected)}</dd>
                </div>
                <div>
                  <dt>Remaining</dt>
                  <dd className={summary.remaining > 0 ? 'due-amount' : 'paid-amount'}>
                    {formatCurrency(summary.remaining)}
                  </dd>
                </div>
              </dl>
            </section>

            <section
              className={`adagu-detail-card adagu-detail-settle${settled ? ' adagu-detail-settle--paid' : ''}`}
            >
              <div className="adagu-detail-card-head">
                <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden />
                <h3>Payment / Settlement</h3>
              </div>
              <div className="adagu-detail-settle-body">
                <div className={`adagu-detail-settle-banner adagu-detail-settle-banner--${statusTone}`}>
                  <CheckCircle2 size={28} strokeWidth={1.75} aria-hidden />
                  <div>
                    <strong>
                      {summary.status === 'forfeited'
                        ? 'Forfeited / Closed'
                        : settled
                          ? 'Fully Paid / Settled'
                          : 'Outstanding'}
                    </strong>
                    <p>
                      {summary.status === 'forfeited'
                        ? 'This pledge was closed without gold release.'
                        : settled
                          ? 'This loan has been completely paid.'
                          : 'Collect interest or release the gold to settle this loan.'}
                    </p>
                  </div>
                </div>
                <dl className="adagu-detail-settle-totals">
                  <div>
                    <dt>Total Paid</dt>
                    <dd>{formatCurrency(summary.amountCollected)}</dd>
                  </div>
                  <div>
                    <dt>Balance Due</dt>
                    <dd className={summary.remaining > 0 ? 'due-amount' : 'paid-amount'}>
                      {formatCurrency(summary.remaining)}
                    </dd>
                  </div>
                </dl>
                {activeLoan ? (
                  <button type="button" className="btn" disabled={busy} onClick={onRedeem}>
                    Collect / Release
                  </button>
                ) : null}
                {summary.status === 'forfeited' && summary.remaining > 0 && onCollectShortfall ? (
                  <button type="button" className="btn" disabled={busy} onClick={onCollectShortfall}>
                    Collect shortfall
                  </button>
                ) : null}
                {summary.status === 'forfeited' ? (
                  <AuctionSurplusPanel
                    pledgeId={summary.pledgeId}
                    receiptNo={summary.receiptNo}
                    onChanged={onChanged}
                  />
                ) : null}
              </div>
            </section>
          </div>

          <div className="adagu-detail-split">
            <section className="adagu-detail-card">
              <div className="adagu-detail-card-head">
                <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden />
                <h3>Payment History</h3>
                {canUndo ? (
                  <button
                    type="button"
                    className="btn ghost adagu-detail-undo"
                    disabled={busy || undoBusy}
                    onClick={() => setUndoOpen(true)}
                  >
                    <RotateCcw size={14} strokeWidth={1.75} aria-hidden />
                    Undo last payment
                  </button>
                ) : null}
              </div>
              {history.length === 0 ? (
                <p className="muted">No collections recorded yet.</p>
              ) : (
                <ul className="adagu-detail-history">
                  {history.map((row) => (
                    <li key={row.id}>
                      <span className="adagu-detail-history-dot" aria-hidden />
                      <div className="adagu-detail-history-copy">
                        <span className="adagu-detail-history-date">{formatDisplayDate(row.date)}</span>
                        <strong>{row.title}</strong>
                        {row.note ? <span className="muted">{row.note}</span> : null}
                      </div>
                      {row.time ? <time className="adagu-detail-history-time">{row.time}</time> : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="adagu-detail-card">
              <div className="adagu-detail-card-head">
                <Zap size={16} strokeWidth={1.75} aria-hidden />
                <h3>Actions</h3>
              </div>
              <AdaguQuickActions
                summary={summary}
                disabled={busy}
                stacked
                onCollectInterest={onCollectInterest}
                onTopup={onTopup}
                onRedeem={onRedeem}
                onRenew={onRenew}
                onAuctionNotice={onAuctionNotice}
                onRecordAuction={onRecordAuction}
                onPrintNotice={onPrintNotice}
                onViewBill={onViewBill}
                onReleaseReceipt={onReleaseReceipt}
                onCollectShortfall={onCollectShortfall}
              />
            </section>
          </div>
        </div>
      )}
      {undoOpen ? (
        <ConfirmDialog
          title="Undo last payment"
          message={
            lastPledgePayment
              ? `Remove the ${formatCurrency(lastPledgePayment.amount)} payment dated ${formatDisplayDate(lastPledgePayment.paymentDate)}? The loan and dues are rebuilt without it.`
              : 'Remove the most recent payment?'
          }
          confirmLabel={undoBusy ? 'Undoing…' : 'Undo payment'}
          danger
          busy={undoBusy}
          onCancel={() => setUndoOpen(false)}
          onConfirm={() => void undoLastPayment()}
        />
      ) : null}
      {releaseItem && pledge ? (
        <ReleaseItemModal
          pledgeId={pledge.id}
          item={releaseItem}
          assessedValue={pledge.assessedValue}
          items={pledge.items}
          onClose={() => setReleaseItem(null)}
          onReleased={() => {
            const itemId = releaseItem.id
            setReleaseItem(null)
            setReloadToken((token) => token + 1)
            setReleaseSlipId(itemId)
            // Interest due and the remaining balance live in the parent's list.
            onChanged?.()
          }}
        />
      ) : null}
      {releaseSlipId && pledge ? (
        <PrintPreviewModal
          title="Item release"
          path={printPreviewPaths.pledgeItemRelease(pledge.id, releaseSlipId)}
          pdfFilename={`${pledge.receiptNo}-item.pdf`}
          onClose={() => setReleaseSlipId(null)}
        />
      ) : null}
    </Drawer>
  )
}
