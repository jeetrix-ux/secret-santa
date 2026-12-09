import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ApiErr, IS_LOCAL } from './api'

export function Shell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <>
      <div className="ribbon" aria-hidden="true" />
      {IS_LOCAL && (
        <div className="devbar">
          Local test mode: nothing is really emailed. Read the "sent" mail in the <Link to="/mailbox">test inbox</Link>.
        </div>
      )}
      <header className="topbar">
        <Link to="/" className="brand">
          <span className="brand-dot" aria-hidden="true"><i /><i /></span>
          Secret Santa
        </Link>
        <nav>
          <Link to="/lost">Lost your link?</Link>
        </nav>
      </header>
      <main className={wide ? 'page wide' : 'page'}>{children}</main>
    </>
  )
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null
  const msg = error instanceof Error ? error.message : String(error)
  return (
    <div className="notice error" role="alert">
      {msg}
    </div>
  )
}

export function Loading({ label = 'Checking the list twice…' }: { label?: string }) {
  return <div className="loading" role="status">{label}</div>
}

export function NotFound({ what = 'link' }: { what?: string }) {
  return (
    <div className="sheet">
      <h2>This {what} doesn't work</h2>
      <p>It may be mistyped, or the organiser changed your email (that makes a new link).</p>
      <Link className="btn" to="/lost">Email me my links</Link>
    </div>
  )
}

/** Load once, with reload + optimistic set. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      setData(await fnRef.current())
      setError(null)
    } catch (e) {
      setError(e)
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return { data, setData, error, loading, reload }
}

export const isNotFound = (e: unknown) => e instanceof ApiErr && e.status === 404

/** Wrap an async action: busy flag + error capture. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true)
    setError(null)
    try {
      return await fn()
    } catch (e) {
      setError(e)
      return undefined
    } finally {
      setBusy(false)
    }
  }, [])
  return { busy, error, setError, run }
}

export function useToast() {
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    if (!msg) return
    const t = setTimeout(() => setMsg(null), 2600)
    return () => clearTimeout(t)
  }, [msg])
  const node = msg ? (
    <div className="toast" role="status">
      {msg}
    </div>
  ) : null
  return { toast: setMsg, toastNode: node }
}

export function prettyDate(iso: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'long' }) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' })
}

export function prettyDateTime(iso: string) {
  return new Date(iso).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function daysUntil(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number)
  const target = new Date(y, m - 1, d).getTime()
  const today = new Date()
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  return Math.round((target - t0) / 86400000)
}

export function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="copy">
      <input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
      <button
        type="button"
        className="btn small paper"
        onClick={async () => {
          await navigator.clipboard?.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 1800)
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

/** Only http(s) links ever become anchors (the server also enforces this). */
export function safeHref(url: string | null): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}

export function Stars({ n }: { n: number }) {
  const label = n === 1 ? 'Really want' : n === 2 ? 'Would like' : 'Nice to have'
  return (
    <span className="wish-stars" title={label} aria-label={label}>
      {'★'.repeat(4 - n)}
    </span>
  )
}
