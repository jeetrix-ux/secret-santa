// Local mode: the real API handler running in the browser against PGlite
// (persisted in IndexedDB). Emails land in a fake inbox at #/mailbox.
// Only loaded when VITE_API_URL=local; never part of the deployed site's path.

import { PGlite } from '@electric-sql/pglite'
import migration from '../../supabase/migrations/20261209000000_init.sql?raw'
import { ApiError, createApi } from '../../supabase/functions/_shared/handler.ts'
import { generateKeyB64, importKeys } from '../../supabase/functions/_shared/crypto.ts'
import type { Db, Mail } from '../../supabase/functions/_shared/db.ts'
import { ApiErr } from './api'

export const LOCAL_PASSCODE = 'hohoho'
const MAIL_KEY = 'santa-dev-mailbox'

export interface StoredMail extends Mail {
  at: string
}

export function readMailbox(): StoredMail[] {
  try {
    return JSON.parse(localStorage.getItem(MAIL_KEY) ?? '[]')
  } catch {
    return []
  }
}

export function clearMailbox() {
  localStorage.removeItem(MAIL_KEY)
}

type Q = { query: (t: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }
const adapt = (q: Q): Db => ({
  query: async <T,>(t: string, p?: unknown[]) => (await q.query(t, p)).rows as T[],
  tx: () => {
    throw new Error('nested tx')
  },
})

let apiPromise: Promise<ReturnType<typeof createApi>> | null = null

function getLocalApi() {
  apiPromise ??= (async () => {
    const pg = new PGlite('idb://secret-santa-dev')
    const [{ exists }] = (
      await pg.query<{ exists: boolean }>(`select to_regclass('public.events') is not null as exists`)
    ).rows
    if (!exists) await pg.exec(migration)
    let key = localStorage.getItem('santa-dev-key')
    if (!key) {
      key = generateKeyB64()
      localStorage.setItem('santa-dev-key', key)
    }
    const db: Db = { ...adapt(pg), tx: (fn) => pg.transaction((t) => fn(adapt(t))) }
    return createApi({
      db,
      keys: await importKeys(key),
      siteUrl: location.origin + location.pathname,
      createPasscode: LOCAL_PASSCODE,
      mailer: {
        async send(m) {
          const box = readMailbox()
          box.unshift({ ...m, at: new Date().toISOString() })
          localStorage.setItem(MAIL_KEY, JSON.stringify(box.slice(0, 200)))
          window.dispatchEvent(new Event('santa-mail'))
        },
      },
    })
  })()
  return apiPromise
}

export async function localCall(action: string, params: Record<string, unknown>) {
  const api = await getLocalApi()
  try {
    if (action === '__cron') return await api.cron()
    return await api.handle(action, params)
  } catch (e) {
    if (e instanceof ApiError) throw new ApiErr(e.status, e.message)
    console.error(e)
    throw new ApiErr(500, String((e as Error).message ?? e))
  }
}
