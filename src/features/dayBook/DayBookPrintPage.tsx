import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import type { DayBookDay } from '@shared/dayBook'
import { api } from '../../lib/api'
import { shopSettingsToDisplay, type ShopDisplayInfo } from '../print/mapShopDisplay'
import { applyPaperDataset } from '../print/paperSize'
import { signalPrintReady, waitForPrintLayout } from '../print/printPageUtils'
import { DayBookPrint } from './DayBookPrint'

export function DayBookPrintPage() {
  const { date = '' } = useParams()
  const [day, setDay] = useState<DayBookDay | null>(null)
  const [shop, setShop] = useState<ShopDisplayInfo | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const [next, settings] = await Promise.all([api.getDayBookDay(date), api.getShopSettings()])
        if (!active) return
        setDay(next)
        setShop(shopSettingsToDisplay(settings))
        applyPaperDataset('a4')
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load the Daily Ledger')
      }
    })()
    return () => {
      active = false
    }
  }, [date])

  useEffect(() => {
    if (error) {
      signalPrintReady(error)
      return
    }
    if (!day || !shop) return
    let cancelled = false
    void (async () => {
      await waitForPrintLayout()
      if (!cancelled) signalPrintReady(null)
    })()
    return () => {
      cancelled = true
    }
  }, [day, shop, error])

  if (error) return <p className="day-book-print-status">{error}</p>
  if (!day || !shop) return <p className="day-book-print-status">Preparing Daily Ledger…</p>
  return <DayBookPrint day={day} shop={shop} />
}
