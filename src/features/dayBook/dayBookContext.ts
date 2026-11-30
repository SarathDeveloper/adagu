import { useOutletContext } from 'react-router-dom'
import type { DayBookSetupState } from '@shared/dayBook'

export interface DayBookOutletContext {
  setup: DayBookSetupState
  reloadSetup: () => Promise<void>
}

export function useDayBookContext(): DayBookOutletContext {
  return useOutletContext<DayBookOutletContext>()
}
