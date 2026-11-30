import { useEffect, useState } from 'react'
import { localTodayIso } from '@shared/localDate'
import type { PledgeAuction, PledgeCollectionMode } from '@shared/types'
import { DateInput } from '../../components/DateInput'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/toastContext'
import { api } from '../../lib/api'
import { formatCurrency, formatDisplayDate } from '../../lib/format'
import { MoneyAccountField } from '../dayBook/MoneyAccountField'
import { useAccountChoice } from '../dayBook/moneyAccountChoice'
import { pledgePaymentModeLabel, PLEDGE_COLLECTION_MODES } from './pledgePaymentModes'

/**
 * What an auctioned loan sold for and, when the sale beat the payoff, the
 * surplus the shop owes the customer: still owed (with a button to pay it)
 * or already handed back.
 */
export function AuctionSurplusPanel({
  pledgeId,
  receiptNo,
  onChanged,
}: {
  pledgeId: number
  receiptNo: string
  onChanged?: () => void
}) {
  const { showToast } = useToast()
  const [loaded, setLoaded] = useState<{ pledgeId: number; auction: PledgeAuction | null } | null>(null)
  const [reload, setReload] = useState(0)
  const [paying, setPaying] = useState(false)

  useEffect(() => {
    let active = true
    api
      .getPledgeAuction(pledgeId)
      .then((auction) => {
        if (active) setLoaded({ pledgeId, auction })
      })
      .catch(() => {
        if (active) setLoaded({ pledgeId, auction: null })
      })
    return () => {
      active = false
    }
  }, [pledgeId, reload])

  const auction = loaded?.pledgeId === pledgeId ? loaded.auction : null
  if (!auction?.auctionDate) return null
  const owed = auction.surplusAmount > 0.005 && !auction.surplusPaidDate

  return (
    <div className="auction-surplus-panel">
      <p>
        Auctioned on {formatDisplayDate(auction.auctionDate)}
        {auction.buyerType === 'shop' ? ' (the shop kept the gold)' : auction.buyerName ? ` to ${auction.buyerName}` : ''}{' '}
        for <strong>{formatCurrency(auction.saleAmount)}</strong>.
      </p>
      {auction.surplusAmount > 0.005 ? (
        owed ? (
          <p className="auction-surplus-owed">
            Surplus of <strong>{formatCurrency(auction.surplusAmount)}</strong> is owed to the customer.
          </p>
        ) : (
          <p className="muted">
            Surplus of {formatCurrency(auction.surplusAmount)} paid back on{' '}
            {formatDisplayDate(auction.surplusPaidDate ?? '')}
            {auction.surplusMode ? ` by ${pledgePaymentModeLabel(auction.surplusMode)}` : ''}.
          </p>
        )
      ) : null}
      {owed ? (
        <button type="button" className="btn" onClick={() => setPaying(true)}>
          Pay surplus
        </button>
      ) : null}
      {paying ? (
        <PaySurplusModal
          pledgeId={pledgeId}
          receiptNo={receiptNo}
          amount={auction.surplusAmount}
          minDate={auction.auctionDate}
          onClose={() => setPaying(false)}
          onPaid={() => {
            setPaying(false)
            showToast('Surplus paid to the customer', 'success')
            setReload((value) => value + 1)
            onChanged?.()
          }}
        />
      ) : null}
    </div>
  )
}

function PaySurplusModal({
  pledgeId,
  receiptNo,
  amount,
  minDate,
  onClose,
  onPaid,
}: {
  pledgeId: number
  receiptNo: string
  amount: number
  minDate: string
  onClose: () => void
  onPaid: () => void
}) {
  const [date, setDate] = useState(localTodayIso())
  const [mode, setMode] = useState<PledgeCollectionMode>('cash')
  const account = useAccountChoice(mode)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function pay() {
    try {
      setBusy(true)
      setError(null)
      await api.markPledgeAuctionSurplusPaid({
        id: pledgeId,
        surplusPaidDate: date,
        mode,
        accountId: account.accountId,
      })
      onPaid()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record the surplus payment')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`Pay auction surplus · ${receiptNo}`}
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
            disabled={busy || account.missing}
            onClick={() => void pay()}
          >
            {busy ? 'Paying…' : `Pay ${formatCurrency(amount)}`}
          </button>
        </div>
      }
    >
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      <p className="muted">
        The auction sold for more than the loan owed. Hand the difference back to the customer.
      </p>
      <div className="form-grid">
        <label>
          Date
          <DateInput className="input" value={date} min={minDate} onChange={(value) => setDate(value || localTodayIso())} />
        </label>
        <label>
          Paid by
          <select
            className="input"
            value={mode}
            onChange={(event) => setMode(event.target.value as PledgeCollectionMode)}
          >
            {PLEDGE_COLLECTION_MODES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <MoneyAccountField choice={account} label="Paid from" />
      </div>
    </Modal>
  )
}
