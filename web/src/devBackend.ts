// Local mode: the real API handler running in the browser against PGlite
// (persisted in IndexedDB). Only loaded when VITE_API_URL=local.
// Everything lives in this one browser, so it's for trying the site out:
// open the join link in the same browser to "be" different people.

import { PGlite } from '@electric-sql/pglite'
const migrations = import.meta.glob('../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const migration = Object.keys(migrations).sort().map((k) => migrations[k]).join('\n')
import { ApiError, createApi } from '../../supabase/functions/_shared/handler.ts'
import { generateKeyB64, importKeys } from '../../supabase/functions/_shared/crypto.ts'
import type { Db } from '../../supabase/functions/_shared/db.ts'
import { ApiErr } from './api'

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
    const pg = new PGlite('idb://secret-santa-local-v3')
    const [{ exists }] = (await pg.query<{ exists: boolean }>(`select to_regclass('public.inbox') is not null as exists`)).rows
    if (!exists) await pg.exec(migration)
    let key = localStorage.getItem('santa-local-key')
    if (!key) {
      key = generateKeyB64()
      localStorage.setItem('santa-local-key', key)
    }
    const db: Db = { ...adapt(pg), tx: (fn) => pg.transaction((t) => fn(adapt(t))) }
    return createApi({ db, keys: await importKeys(key), siteUrl: location.origin + location.pathname })
  })()
  return apiPromise
}

export async function localCall(action: string, params: Record<string, unknown>) {
  const api = await getLocalApi()
  try {
    return await api.handle(action, params)
  } catch (e) {
    if (e instanceof ApiError) throw new ApiErr(e.status, e.message)
    console.error(e)
    throw new ApiErr(500, String((e as Error).message ?? e))
  }
}
