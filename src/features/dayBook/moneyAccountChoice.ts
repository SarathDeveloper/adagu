import { useEffect, useState } from 'react'
import {
  accountKindForMode,
  type MoneyAccountOption,
  type MoneyAccountOptions,
} from '@shared/dayBook'
import { api } from '../../lib/api'

/**
 * The account picker every money window shows next to its payment mode.
 * Options are loaded once and shared; the Daily Ledger refreshes them when an
 * admin adds or changes an account.
 */

let cached: MoneyAccountOptions | null = null
let pending: Promise<MoneyAccountOptions> | null = null
const listeners = new Set<(options: MoneyAccountOptions) => void>()

function load(force = false): Promise<MoneyAccountOptions> {
  if (!force && cached) return Promise.resolve(cached)
  if (!force && pending) return pending
  pending = api
    .getMoneyAccountOptions()
    .then((options) => {
      cached = options
      for (const listener of listeners) listener(options)
      return options
    })
    .finally(() => {
      pending = null
    })
  return pending
}

/** Call after accounts change so open pickers pick up the new list. */
export function refreshMoneyAccountOptions(): void {
  void load(true).catch(() => undefined)
}

export function useMoneyAccountOptions(): MoneyAccountOptions | null {
  const [options, setOptions] = useState<MoneyAccountOptions | null>(cached)
  useEffect(() => {
    listeners.add(setOptions)
    load()
      .then(setOptions)
      .catch(() => undefined)
    return () => {
      listeners.delete(setOptions)
    }
  }, [])
  return options
}

/** Accounts that can take money paid in this mode. */
export function accountsForMode(
  options: MoneyAccountOptions | null,
  mode: string,
): MoneyAccountOption[] {
  if (!options) return []
  const kind = accountKindForMode(mode)
  return kind ? options.accounts.filter((account) => account.kind === kind) : options.accounts
}

function defaultFor(candidates: MoneyAccountOption[], mode: string): number | undefined {
  if (candidates.length === 0) return undefined
  if (mode === 'cash') return (candidates.find((account) => account.isDefault) ?? candidates[0]).id
  // "Pick every time": a bank is only pre-filled when there is just one.
  return candidates.length === 1 ? candidates[0].id : undefined
}

export interface AccountChoice {
  mode: string
  accountId: number | undefined
  setAccountId: (id: number | undefined) => void
  candidates: MoneyAccountOption[]
  setupDone: boolean
  /** True when the person still has to pick an account before saving. */
  missing: boolean
  /** Shown under the picker when no account of the right kind exists. */
  problem: string | null
}

export function useAccountChoice(mode: string): AccountChoice {
  const options = useMoneyAccountOptions()
  const candidates = accountsForMode(options, mode)
  // What the person picked. It only counts while it suits the current mode;
  // otherwise the default for the mode applies.
  const [picked, setPicked] = useState<number | undefined>(undefined)
  const pickedValid = picked !== undefined && candidates.some((account) => account.id === picked)
  const accountId = pickedValid ? picked : defaultFor(candidates, mode)

  const setupDone = options?.setupDone ?? false
  const kind = accountKindForMode(mode)
  let problem: string | null = null
  if (options && setupDone && candidates.length === 0) {
    problem =
      kind === 'cash'
        ? 'Add a cash wallet in Daily Ledger → Accounts first.'
        : 'Add a bank account in Daily Ledger → Accounts first.'
  }
  return {
    mode,
    accountId,
    setAccountId: setPicked,
    candidates,
    setupDone,
    // Before setup an unchosen bank payment is simply not posted.
    missing: setupDone && accountId === undefined,
    problem,
  }
}
