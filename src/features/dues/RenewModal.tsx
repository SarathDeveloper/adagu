import { useEffect, useRef, useState } from 'react'
import { maxLoanForValue } from '@shared/billing/pledgeValuation'
import { localTodayIso } from '@shared/localDate'
import type { PledgeCollectionMode, PledgePaymentMode, PledgePayoff } from '@shared/types'
import { DateInput } from '../../components/DateInput'
import { Modal } from '../../components/Modal'
import { api } from '../../lib/api'
import { formatCurrency, formatDisplayDate } from '../../lib/format'
import { PLEDGE_COLLECTION_MODES } from './pledgePaymentModes'
import { MoneyAccountField } from '../dayBook/MoneyAccountField'
import { useAccountChoice } from '../dayBook/moneyAccountChoice'

export type RenewModalSummary = {
  /**
   * When given, the modal asks the server for the payoff on the chosen
   * renewal date. The figures passed in can be stale or only approximate (the
   * base loan without top-ups or part payments), and the new loan is pre-filled
   * from the outstanding principal, so it has to be the server's number.
   */
  pledgeId?: number
  receiptNo: string
  interestDue: number
  principalOutstanding: number
  interestPaidUpto: string
  remaining: number
  /** Old ticket's rate, shown so the shop rate change is visible. */
  interestPct: number
  /** Gold value the new loan is measured against. */
  assessedValue: number
}

export function RenewModal({
  summary,
  isAdmin,
  busy,
  onClose,
  onSubmit,
}: {
  summary: RenewModalSummary
  isAdmin: boolean
  busy?: boolean
  onClose: () => void
  onSubmit: (input: {
    renewDate: string
    mode: PledgePaymentMode
    accountId?: number
    payoutMode: PledgeCollectionMode
    payoutAccountId?: number
    newLoanAmount: number
    note: string
    allowAboveLtv: boolean
  }) => void
}) {
  const [renewDate, setRenewDate] = useState(localTodayIso())
  const [newLoanAmount, setNewLoanAmount] = useState(summary.principalOutstanding)
  const [mode, setMode] = useState<PledgePaymentMode>('cash')
  const [payoutMode, setPayoutMode] = useState<PledgeCollectionMode>('cash')
  const account = useAccountChoice(mode)
  const payoutAccount = useAccountChoice(payoutMode)
  const [note, setNote] = useState('')
  const [allowAboveLtv, setAllowAboveLtv] = useState(false)
  const [shopRate, setShopRate] = useState(summary.interestPct)
  const [ltvPct, setLtvPct] = useState(0)
  const [live, setLive] = useState<PledgePayoff | null>(null)
  // Once the person types an amount, a later payoff refresh must not replace it.
  const amountTouchedRef = useRef(false)

  useEffect(() => {
    if (!summary.pledgeId) return
    let active = true
    void api
      .getPledgePayoff(summary.pledgeId, renewDate)
      .then((payoff) => {
        if (!active) return
        setLive(payoff)
        if (!amountTouchedRef.current) setNewLoanAmount(payoff.principalOutstanding)
      })
      .catch(() => {
        // Keep the figures passed in; the server recomputes them on renew.
      })
    return () => {
      active = false
    }
  }, [summary.pledgeId, renewDate])

  const interestDue = live?.interestDue ?? summary.interestDue
  const principalOutstanding = live?.principalOutstanding ?? summary.principalOutstanding
  const interestPaidUpto = live?.interestPaidUpto ?? summary.interestPaidUpto
  const remaining = live?.payoff ?? summary.remaining

  useEffect(() => {
    let active = true
    void api
      .getShopSettings()
      .then((settings) => {
        if (!active) return
        setShopRate(settings.adaguInterestPct)
        setLtvPct(settings.pledgeLtvPct)
      })
      .catch(() => {
        // Falls back to the old ticket's rate; the server still applies LTV.
      })
    return () => {
      active = false
    }
  }, [])

  const difference = newLoanAmount - principalOutstanding
  const maxPrincipal = ltvPct > 0 ? maxLoanForValue(summary.assessedValue, ltvPct) : 0
  const aboveLtv = ltvPct > 0 && newLoanAmount > maxPrincipal + 0.01
  const blocked = aboveLtv && !(isAdmin && allowAboveLtv)
  const rateChanged = Math.abs(shopRate - summary.interestPct) >= 0.01
  // Money comes in for the interest (and principal when the loan shrinks);
  // money goes out only when the new loan is bigger.
  const collects = interestDue > 0.01 || difference < -0.01
  const paysOut = difference > 0.01
  const accountMissing = (collects && account.missing) || (paysOut && payoutAccount.missing)

  return (
    <Modal
      title={`Renew loan · ${summary.receiptNo}`}
      onClose={onClose}
      busy={busy}
      entry
      footer={
        <div className="modal-actions">
          <button type="button" className="btn secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn"
            data-entry-save=""
            title="Ctrl+S"
            disabled={busy || newLoanAmount <= 0 || blocked || accountMissing}
            onClick={() =>
              onSubmit({
                renewDate,
                mode,
                accountId: account.accountId,
                payoutMode,
                payoutAccountId: payoutAccount.accountId,
                newLoanAmount,
                note,
                allowAboveLtv: isAdmin && allowAboveLtv,
              })
            }
          >
            {busy ? 'Renewing…' : 'Renew loan'}
          </button>
        </div>
      }
    >
      <p className="muted">
        The interest due is collected now and the balance moves to a new Adagu ticket. A new ADG
        receipt is generated.
      </p>
      <dl className="dues-detail-totals">
        <div>
          <dt>Interest due</dt>
          <dd className="num">{formatCurrency(interestDue)}</dd>
        </div>
        <div>
          <dt>Outstanding principal</dt>
          <dd className="num">{formatCurrency(principalOutstanding)}</dd>
        </div>
        <div>
          <dt>Interest paid up to</dt>
          <dd>{formatDisplayDate(interestPaidUpto)}</dd>
        </div>
        <div>
          <dt>Total payoff</dt>
          <dd className="num">{formatCurrency(remaining)}</dd>
        </div>
        <div>
          <dt>New ticket rate</dt>
          <dd className="num">{shopRate}% / month (shop rate)</dd>
        </div>
        {rateChanged ? (
          <div>
            <dt>Old ticket rate</dt>
            <dd className="num">{summary.interestPct}% / month</dd>
          </div>
        ) : null}
        {ltvPct > 0 ? (
          <div>
            <dt>LTV limit ({ltvPct}%)</dt>
            <dd className="num">{formatCurrency(maxPrincipal)}</dd>
          </div>
        ) : null}
      </dl>
      {aboveLtv ? (
        <p className="muted" style={{ color: 'var(--danger, #b42318)' }}>
          The new loan is above the {ltvPct}% LTV limit for gold valued at{' '}
          {formatCurrency(summary.assessedValue)}.
        </p>
      ) : null}
      {isAdmin && aboveLtv ? (
        <label className="adagu-banner-check">
          <input
            type="checkbox"
            checked={allowAboveLtv}
            onChange={(event) => setAllowAboveLtv(event.target.checked)}
          />
          Allow above LTV (admin override)
        </label>
      ) : null}
      <div className="form-grid">
        <label>
          Renewal date
          <DateInput
            className="input"
            value={renewDate}
            onChange={(value) => setRenewDate(value || localTodayIso())}
          />
        </label>
        <label>
          New loan amount
          <input
            className="input"
            type="number"
            min={0}
            step="0.01"
            value={newLoanAmount || ''}
            onChange={(event) => {
              amountTouchedRef.current = true
              setNewLoanAmount(Number(event.target.value) || 0)
            }}
          />
        </label>
        <label>
          Interest mode
          <select
            className="input"
            value={mode}
            onChange={(event) => setMode(event.target.value as PledgePaymentMode)}
          >
            {PLEDGE_COLLECTION_MODES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {collects ? <MoneyAccountField choice={account} label="Paid into" /> : null}
        {paysOut ? (
          <label>
            Extra paid by
            <select
              className="input"
              value={payoutMode}
              onChange={(event) => setPayoutMode(event.target.value as PledgeCollectionMode)}
            >
              {PLEDGE_COLLECTION_MODES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {paysOut ? <MoneyAccountField choice={payoutAccount} label="Paid from" /> : null}
        <label>
          Note
          <input
            className="input"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Optional note"
          />
        </label>
      </div>
      <p className="muted">
        {Math.abs(difference) < 0.01
          ? 'The new ticket carries the same principal.'
          : difference > 0
            ? `Extra ${formatCurrency(difference)} will be paid out on the new ticket.`
            : `${formatCurrency(-difference)} will be collected now as principal.`}
      </p>
      <button
        type="button"
        className="btn ghost"
        style={{ marginTop: '0.5rem' }}
        onClick={() => setNewLoanAmount(principalOutstanding)}
      >
        Use outstanding principal
      </button>
    </Modal>
  )
}
