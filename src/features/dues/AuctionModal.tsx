import { useEffect, useMemo, useState } from 'react'
import type {
  PledgeAuction,
  PledgeAuctionBuyerType,
  PledgeAuctionInput,
  PledgeCollectionMode,
} from '@shared/types'
import { addDaysIso } from '@shared/billing/pledgeMath'
import { localTodayIso } from '@shared/localDate'
import { DateInput } from '../../components/DateInput'
import { Modal } from '../../components/Modal'
import { api } from '../../lib/api'
import { formatCurrency, formatDisplayDate } from '../../lib/format'
import { useAuth } from '../auth/authContext'
import { MoneyAccountField } from '../dayBook/MoneyAccountField'
import { useAccountChoice } from '../dayBook/moneyAccountChoice'
import { PLEDGE_COLLECTION_MODES } from './pledgePaymentModes'

type AuctionMode = 'notice' | 'auction'

export type AuctionModalSubject = {
  pledgeId: number
  receiptNo: string
  customerName: string
  remaining: number
}

export function AuctionModal({
  summary,
  mode,
  busy,
  onClose,
  onNotice,
  onAuction,
}: {
  summary: AuctionModalSubject
  mode: AuctionMode
  busy: boolean
  onClose: () => void
  onNotice: (input: { noticeDate: string }) => void
  onAuction: (input: Omit<PledgeAuctionInput, 'id'>) => void
}) {
  const [notice, setNotice] = useState<PledgeAuction | null>(null)
  const [noticeDate, setNoticeDate] = useState(localTodayIso())
  const [auctionDate, setAuctionDate] = useState(localTodayIso())
  const [saleAmount, setSaleAmount] = useState(0)
  const [buyerType, setBuyerType] = useState<PledgeAuctionBuyerType>('outside')
  const [buyerName, setBuyerName] = useState('')
  const [writeOffShortfall, setWriteOffShortfall] = useState(false)
  // How an outside buyer paid, and where the sale money went.
  const [saleMode, setSaleMode] = useState<PledgeCollectionMode>('cash')
  const saleAccount = useAccountChoice(saleMode)
  const [payoff, setPayoff] = useState(summary.remaining)
  const [formPledgeId, setFormPledgeId] = useState(summary.pledgeId)
  // The shop's notice period. A sent notice carries its own; before that the
  // eligible date shown has to use the setting, not a fixed 14 days.
  const [shopNoticeDays, setShopNoticeDays] = useState<number | null>(null)
  const { isAdmin } = useAuth()

  // A reused modal must not carry the previous loan's buyer over.
  if (formPledgeId !== summary.pledgeId) {
    setFormPledgeId(summary.pledgeId)
    setBuyerName('')
    setBuyerType('outside')
    setWriteOffShortfall(false)
    setSaleMode('cash')
    setNotice(null)
    setNoticeDate(localTodayIso())
    setAuctionDate(localTodayIso())
    setSaleAmount(summary.remaining)
  }

  useEffect(() => {
    if (mode !== 'notice') return
    let active = true
    void api
      .getShopSettings()
      .then((settings) => {
        if (active) setShopNoticeDays(settings.adaguAuctionNoticeDays)
      })
      .catch(() => {
        // Falls back to 14 days; the server applies the real setting.
      })
    return () => {
      active = false
    }
  }, [mode])

  useEffect(() => {
    if (mode !== 'auction') return
    let active = true
    void (async () => {
      try {
        const [, noticeRow] = await Promise.all([
          api.getPledge(summary.pledgeId),
          api.getPledgeAuction(summary.pledgeId),
        ])
        if (!active) return
        setNotice(noticeRow)
        // Default to today: the sale money reaches the drawer today, and the Day
        // Book files it on this date. Only a notice period that has not ended
        // yet moves it forward to the first day the auction is allowed.
        setAuctionDate((current) => {
          const today = localTodayIso()
          if (current && current !== today) return current
          const eligible = noticeRow?.auctionEligibleDate
          return eligible && eligible > today ? eligible : today
        })
        setSaleAmount((current) => current || summary.remaining)
      } catch {
        // The modal still works with the summary numbers if these fail.
      }
    })()
    return () => {
      active = false
    }
  }, [mode, summary.pledgeId, summary.remaining])

  useEffect(() => {
    if (mode !== 'auction') return
    let active = true
    void (async () => {
      try {
        const result = await api.getPledgePayoff(summary.pledgeId, auctionDate)
        if (active && result) setPayoff(result.payoff)
      } catch {
        // Keep the current payoff estimate.
      }
    })()
    return () => {
      active = false
    }
  }, [mode, summary.pledgeId, auctionDate])

  const shortfall = useMemo(
    () => Math.max(0, Math.round((payoff - saleAmount) * 100) / 100),
    [payoff, saleAmount],
  )
  const surplus = useMemo(
    () => Math.max(0, Math.round((saleAmount - payoff) * 100) / 100),
    [payoff, saleAmount],
  )

  const saleTakesMoney = buyerType === 'outside' && saleAmount > 0

  if (mode === 'notice') {
    const noticeDays = notice?.noticeDays ?? shopNoticeDays ?? 14
    // Same day arithmetic as the server, so the date shown here is the date
    // the server will accept.
    const eligible = addDaysIso(noticeDate, noticeDays)
    return (
      <Modal
        title={`Auction notice · ${summary.receiptNo}`}
        onClose={onClose}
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
              disabled={busy}
              onClick={() => onNotice({ noticeDate })}
            >
              Send notice
            </button>
          </div>
        }
      >
        <dl className="dues-detail-totals">
          <div>
            <dt>Customer</dt>
            <dd>{summary.customerName}</dd>
          </div>
          <div>
            <dt>Payoff today</dt>
            <dd className="num">{formatCurrency(summary.remaining)}</dd>
          </div>
          <div>
            <dt>Notice period</dt>
            <dd>{notice?.noticeDays ?? 14} days</dd>
          </div>
        </dl>
        <div className="form-grid">
          <label>
            Notice date
            <DateInput
              className="input"
              value={noticeDate}
              onChange={(value) => setNoticeDate(value || localTodayIso())}
            />
          </label>
        </div>
        <p className="muted">
          After the notice, the auction can be recorded on or after {formatDisplayDate(eligible)}.
        </p>
      </Modal>
    )
  }

  return (
    <Modal
      title={`Record auction · ${summary.receiptNo}`}
      onClose={onClose}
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
            disabled={busy || (saleTakesMoney && saleAccount.missing)}
            onClick={() =>
              onAuction({
                auctionDate,
                buyerType,
                buyerName: buyerName.trim(),
                saleAmount,
                ...(buyerType === 'outside'
                  ? { mode: saleMode, accountId: saleAccount.accountId }
                  : {}),
                writeOffShortfall: isAdmin && writeOffShortfall,
                note: '',
              })
            }
          >
            Record auction
          </button>
        </div>
      }
    >
      <dl className="dues-detail-totals">
        <div>
          <dt>Notice sent</dt>
          <dd>{notice ? formatDisplayDate(notice.noticeDate) : '—'}</dd>
        </div>
        <div>
          <dt>Payoff on auction date</dt>
          <dd className="num">{formatCurrency(payoff)}</dd>
        </div>
        <div>
          <dt>{surplus > 0 ? 'Surplus to refund' : 'Shortfall'}</dt>
          <dd className="num">
            <strong>{formatCurrency(surplus > 0 ? surplus : shortfall)}</strong>
          </dd>
        </div>
      </dl>
      <div className="form-grid">
        <label>
          Auction date
          <DateInput
            className="input"
            value={auctionDate}
            onChange={(value) => setAuctionDate(value || localTodayIso())}
          />
        </label>
        <label>
          Sale amount
          <input
            className="input"
            type="number"
            min={0}
            step="0.01"
            value={saleAmount || ''}
            onChange={(event) => setSaleAmount(Number(event.target.value) || 0)}
          />
        </label>
        <label>
          Buyer
          <select
            className="input"
            value={buyerType}
            onChange={(event) => setBuyerType(event.target.value as PledgeAuctionBuyerType)}
          >
            <option value="outside">Outside buyer</option>
            <option value="shop">Shop takes the gold</option>
          </select>
        </label>
        {buyerType === 'outside' ? (
          <label>
            Buyer name
            <input
              className="input"
              value={buyerName}
              onChange={(event) => setBuyerName(event.target.value)}
            />
          </label>
        ) : null}
        {saleTakesMoney ? (
          <label>
            Sale paid by
            <select
              className="input"
              value={saleMode}
              onChange={(event) => setSaleMode(event.target.value as PledgeCollectionMode)}
            >
              {PLEDGE_COLLECTION_MODES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {saleTakesMoney ? <MoneyAccountField choice={saleAccount} label="Paid into" /> : null}
      </div>

      {shortfall > 0 && isAdmin ? (
        <label className="adagu-banner-check">
          <input
            type="checkbox"
            checked={writeOffShortfall}
            onChange={(event) => setWriteOffShortfall(event.target.checked)}
          />
          Write off the {formatCurrency(shortfall)} shortfall
        </label>
      ) : null}
      {shortfall > 0 && !isAdmin ? (
        <p className="muted">
          The {formatCurrency(shortfall)} shortfall stays on the customer&apos;s account. Only an
          admin can write it off.
        </p>
      ) : null}
    </Modal>
  )
}
