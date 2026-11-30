import { AsyncLocalStorage } from 'node:async_hooks'
import type { RequestHandler } from 'express'

interface RequestContext {
  userId: number | null
  userName: string
}

const storage = new AsyncLocalStorage<RequestContext>()

/**
 * Remembers who made the current request so deep services (the Daily Ledger
 * postings) can stamp it without every caller passing the user down.
 * Must run after the session is attached.
 */
export const bindRequestContext: RequestHandler = (req, _res, next) => {
  const user = req.user
  storage.run(
    {
      userId: user?.id ?? null,
      userName: user?.username ?? '',
    },
    next,
  )
}

export function currentActor(): RequestContext {
  return storage.getStore() ?? { userId: null, userName: '' }
}
