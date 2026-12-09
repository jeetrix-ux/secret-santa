import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { call, type ChatMsg, type MeResponse, type WishItem } from '../api'
import {
  daysUntil,
  ErrorNote,
  isNotFound,
  Loading,
  NotFound,
  prettyDate,
  safeHref,
  Shell,
  Stars,
  useAction,
  useLoad,
  useToast,
} from '../ui'

type Tab = 'theirs' | 'ask' | 'mine' | 'santa'

const seenKey = (token: string, which: string) => `santa-seen-${which}-${token.slice(0, 10)}`

export default function Participant() {
  const { token = '' } = useParams()
  const { data, setData, error, loading, reload } = useLoad(() => call<MeResponse>('me', { token }), [token])
  const [tab, setTab] = useState<Tab | null>(null)
  const { toast, toastNode } = useToast()
  useEffect(() => setTab(null), [token])

  // Refresh quietly while a chat is open.
  useEffect(() => {
    if (tab !== 'ask' && tab !== 'santa') return
    const t = setInterval(() => reload(true), 20000)
    return () => clearInterval(t)
  }, [tab, reload])

  if (loading && !data) return <Shell><Loading /></Shell>
  if (isNotFound(error)) return <Shell><NotFound /></Shell>
  if (!data) return <Shell><ErrorNote error={error} /></Shell>

  const ev = data.event
  const drawn = ev.status !== 'draft' && !!data.giftee
  const current: Tab = tab ?? (drawn ? 'theirs' : 'mine')
  const days = daysUntil(ev.exchangeDate)
  const unreadSanta = (data.fromSanta ?? []).filter((m) => !m.mine).length > Number(localStorage.getItem(seenKey(token, 'santa')) ?? 0)
  const unreadAsk = (data.toGiftee ?? []).filter((m) => !m.mine).length > Number(localStorage.getItem(seenKey(token, 'ask')) ?? 0)

  return (
    <Shell>
      <section style={{ margin: '26px 0 6px' }}>
        <p className="muted" style={{ margin: 0 }}>Hi {data.me.name}, welcome to</p>
        <h1>{ev.name}</h1>
        <ul className="facts">
          <li>
            <b>{prettyDate(ev.exchangeDate)}</b>
            {days > 0 && <> · <span className="countdown">{days}</span> day{days > 1 ? 's' : ''} to go</>}
            {days === 0 && <> · <b>today!</b></>}
          </li>
          {ev.budget && <li>Budget <b>{ev.budget}</b></li>}
          {ev.location && <li>At <b>{ev.location}</b></li>}
        </ul>
        {ev.message && <p className="lede" style={{ fontStyle: 'italic' }}>"{ev.message}"</p>}
      </section>

      {data.reveal && <RevealBanner data={data} />}

      {!drawn && (
        <div className="sheet" style={{ marginTop: 22 }}>
          <h2>Names haven't been drawn yet</h2>
          <p>
            You'll get an email when they are, and your match shows up right here. Meanwhile, start your wishlist so your Santa
            has ideas.
          </p>
        </div>
      )}

      {drawn && !data.reveal && (
        <GiftTag
          token={token}
          giftee={data.giftee!.name}
          bought={data.me.bought}
          onBought={async (v) => {
            setData({ ...data, me: { ...data.me, bought: v } })
            try {
              await call('bought', { token, value: v })
              toast(v ? 'Marked as bought' : 'Marked as not bought yet')
            } catch (e) {
              setData({ ...data, me: { ...data.me, bought: !v } })
              toast((e as Error).message)
            }
          }}
        />
      )}

      {drawn && (
        <div className="tabs" role="tablist" aria-label="Sections">
          {(
            [
              ['theirs', `${data.giftee!.name}'s list`],
              ['ask', `Ask ${data.giftee!.name}`, unreadAsk],
              ['mine', 'My wishlist'],
              ['santa', 'My Santa', unreadSanta],
            ] as [Tab, string, boolean?][]
          ).map(([t, label, dot]) => (
            <button key={t} role="tab" aria-selected={current === t} onClick={() => setTab(t)}>
              {label}
              {dot && current !== t && <span className="dot" aria-label="new" />}
            </button>
          ))}
        </div>
      )}

      <div style={{ marginTop: drawn ? 0 : 22 }}>
        {current === 'theirs' && drawn && (
          <section className="sheet">
            <h2>{data.giftee!.name}'s wishlist</h2>
            <WishList items={data.giftee!.wishlist} empty={`${data.giftee!.name} hasn't added anything yet. Ask them a question, anonymously.`} />
            {data.giftee!.wishlist.length === 0 && (
              <button className="btn small paper" onClick={() => setTab('ask')}>Ask {data.giftee!.name}</button>
            )}
          </section>
        )}
        {current === 'ask' && drawn && (
          <Chat
            token={token}
            to="giftee"
            seen={seenKey(token, 'ask')}
            title={`Ask ${data.giftee!.name}`}
            intro={`${data.giftee!.name} sees these as from "your Secret Santa". They can reply without knowing it's you.`}
            messages={data.toGiftee ?? []}
            theirLabel={data.giftee!.name}
            onSent={(thread) => setData({ ...data, toGiftee: thread })}
          />
        )}
        {current === 'mine' && (
          <MyWishlist token={token} items={data.myWishlist} drawn={drawn} onChange={(w) => setData({ ...data, myWishlist: w })} />
        )}
        {current === 'santa' && drawn && (
          <Chat
            token={token}
            to="santa"
            seen={seenKey(token, 'santa')}
            title="Messages from your Santa"
            intro="Whoever is buying for you can ask questions here. You don't know who they are, and they know it's you."
            messages={data.fromSanta ?? []}
            theirLabel="Your Santa"
            onSent={(thread) => setData({ ...data, fromSanta: thread })}
          />
        )}
      </div>

      <p className="muted small center" style={{ marginTop: 40 }}>
        {data.boughtCount} of {data.groupSize} Santas have bought their gift. This page is private; don't share its link.
      </p>
      {toastNode}
    </Shell>
  )
}

function GiftTag({ token, giftee, bought, onBought }: { token: string; giftee: string; bought: boolean; onBought: (v: boolean) => void }) {
  const key = `santa-opened-${token.slice(0, 10)}`
  const [open, setOpen] = useState(() => localStorage.getItem(key) === '1')
  const [justOpened, setJustOpened] = useState(false)
  return (
    <div className="tag-wrap">
      <div className="tag-string" aria-hidden="true" />
      <div className={`tag ${justOpened ? 'tag-open' : ''}`}>
        {open ? (
          <>
            <p className="tag-label">You're the Secret Santa for</p>
            <div className="tag-name" aria-live="polite">{giftee}</div>
            <label className="check" style={{ marginTop: 14 }}>
              <input type="checkbox" checked={bought} onChange={(e) => onBought(e.target.checked)} />
              Gift bought
            </label>
            <p className="tag-foot">Shh. Don't tell anyone, including {giftee}.</p>
          </>
        ) : (
          <button
            className="tag-fold"
            onClick={() => {
              localStorage.setItem(key, '1')
              setOpen(true)
              setJustOpened(true)
            }}
          >
            <span className="tag-label">Your name has been drawn</span>
            <span className="fold-bar">Tap to unfold your slip</span>
          </button>
        )}
      </div>
    </div>
  )
}

function RevealBanner({ data }: { data: MeResponse }) {
  return (
    <div className="tag-wrap">
      <div className="tag-string" aria-hidden="true" />
      <div className="tag tag-open">
        <p className="tag-label">Your Secret Santa was</p>
        <div className="tag-name blue">{data.reveal!.mySanta ?? '?'}</div>
        <p className="tag-foot">
          And you had {data.giftee?.name}. <Link to={`/reveal/${data.event.id}`}>See the whole chain</Link>
        </p>
      </div>
    </div>
  )
}

function WishList({ items, empty, actions }: { items: WishItem[]; empty: string; actions?: (it: WishItem, i: number) => React.ReactNode }) {
  if (!items.length) return <p className="empty">{empty}</p>
  return (
    <ul className="wishes">
      {items.map((it, i) => {
        const href = safeHref(it.url)
        return (
          <li key={it.id} className="wish">
            <Stars n={it.priority} />
            <div>
              <div className="wish-title">
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer nofollow">{it.title}</a>
                ) : (
                  it.title
                )}
                {it.price && <span className="wish-price"> · {it.price}</span>}
              </div>
              {it.note && <div className="wish-meta">{it.note}</div>}
              {href && <div className="wish-meta">{new URL(href).hostname.replace(/^www\./, '')}</div>}
            </div>
            <div className="wish-actions">{actions?.(it, i)}</div>
          </li>
        )
      })}
    </ul>
  )
}

const blank = { id: '', title: '', url: '', note: '', price: '', priority: 2 }

function MyWishlist({ token, items, drawn, onChange }: { token: string; items: WishItem[]; drawn: boolean; onChange: (w: WishItem[]) => void }) {
  const [form, setForm] = useState(blank)
  const { busy, error, run } = useAction()
  const titleRef = useRef<HTMLInputElement>(null)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    const r = await run(() =>
      call<{ wishlist: WishItem[] }>('wishlist.save', {
        token,
        item: { ...form, id: form.id || undefined },
      }),
    )
    if (r) {
      onChange(r.wishlist)
      setForm(blank)
    }
  }

  async function move(i: number, d: -1 | 1) {
    const ids = items.map((x) => x.id)
    ;[ids[i], ids[i + d]] = [ids[i + d], ids[i]]
    const r = await run(() => call<{ wishlist: WishItem[] }>('wishlist.reorder', { token, ids }))
    if (r) onChange(r.wishlist)
  }

  return (
    <section className="sheet">
      <h2>My wishlist</h2>
      <p className="muted small">{drawn ? 'Your Santa sees this list, and gets a nudge when you change it.' : 'Your Santa will see this once names are drawn.'}</p>
      <WishList
        items={items}
        empty="Nothing yet. Add a few ideas, even rough ones."
        actions={(it, i) => (
          <>
            <button className="icon-btn" aria-label={`Move ${it.title} up`} disabled={i === 0 || busy} onClick={() => move(i, -1)}>↑</button>
            <button className="icon-btn" aria-label={`Move ${it.title} down`} disabled={i === items.length - 1 || busy} onClick={() => move(i, 1)}>↓</button>
            <button
              className="icon-btn"
              aria-label={`Edit ${it.title}`}
              onClick={() => {
                setForm({ id: it.id, title: it.title, url: it.url ?? '', note: it.note ?? '', price: it.price ?? '', priority: it.priority })
                titleRef.current?.focus()
              }}
            >
              ✎
            </button>
            <button
              className="icon-btn"
              aria-label={`Delete ${it.title}`}
              disabled={busy}
              onClick={async () => {
                const r = await run(() => call<{ wishlist: WishItem[] }>('wishlist.delete', { token, id: it.id }))
                if (r) onChange(r.wishlist)
              }}
            >
              ×
            </button>
          </>
        )}
      />

      <form onSubmit={save} style={{ marginTop: 18, paddingTop: 16, borderTop: '2px solid var(--ink)' }}>
        <h3 style={{ marginBottom: 10 }}>{form.id ? 'Edit wish' : 'Add a wish'}</h3>
        <ErrorNote error={error} />
        <label className="field">
          <span>What</span>
          <input ref={titleRef} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required maxLength={120} placeholder="Black oversized hoodie, size L" />
        </label>
        <div className="grid2">
          <label className="field">
            <span>Link (optional)</span>
            <input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} maxLength={600} placeholder="amazon.in/…" inputMode="url" />
          </label>
          <label className="field">
            <span>Rough price (optional)</span>
            <input value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} maxLength={30} placeholder="₹800" />
          </label>
        </div>
        <label className="field">
          <span>Note (optional)</span>
          <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={300} placeholder="Any colour but white" />
        </label>
        <fieldset style={{ border: 0, padding: 0, margin: '0 0 16px' }}>
          <legend style={{ fontWeight: 700, fontSize: '0.92rem', marginBottom: 5 }}>How much do you want it?</legend>
          <div className="prio">
            {[
              [1, 'Really want'],
              [2, 'Would like'],
              [3, 'Nice to have'],
            ].map(([v, label]) => (
              <label key={v}>
                <input type="radio" name="prio" checked={form.priority === v} onChange={() => setForm({ ...form, priority: v as number })} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="row">
          <button className="btn" disabled={busy}>{form.id ? 'Save wish' : 'Add to my wishlist'}</button>
          {form.id && <button type="button" className="btn paper" onClick={() => setForm(blank)}>Cancel</button>}
        </div>
      </form>
    </section>
  )
}

function Chat(props: {
  token: string
  to: 'giftee' | 'santa'
  seen: string
  title: string
  intro: string
  messages: ChatMsg[]
  theirLabel: string
  onSent: (thread: ChatMsg[]) => void
}) {
  const [body, setBody] = useState('')
  const { busy, error, run } = useAction()
  const listRef = useRef<HTMLDivElement>(null)
  const theirs = props.messages.filter((m) => !m.mine).length

  useEffect(() => {
    localStorage.setItem(props.seen, String(theirs))
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [props.seen, theirs, props.messages.length])

  async function send(e?: React.FormEvent) {
    e?.preventDefault()
    if (!body.trim()) return
    const r = await run(() => call<{ thread: ChatMsg[] }>('chat.send', { token: props.token, to: props.to, body }))
    if (r) {
      props.onSent(r.thread)
      setBody('')
    }
  }

  return (
    <section className="sheet">
      <h2>{props.title}</h2>
      <p className="muted small">{props.intro}</p>
      <div className="chat" ref={listRef} aria-live="polite">
        {props.messages.length === 0 && <p className="empty">No messages yet.</p>}
        {props.messages.map((m, i) => (
          <div key={i} className={`bubble ${m.mine ? 'mine' : props.to === 'santa' ? 'santa' : ''}`}>
            <span className="visually-hidden">{m.mine ? 'You' : props.theirLabel}: </span>
            {m.body}
            <time dateTime={m.at}>
              {m.mine ? 'You' : props.theirLabel}, {new Date(m.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
            </time>
          </div>
        ))}
      </div>
      <ErrorNote error={error} />
      <form className="chat-form" onSubmit={send}>
        <textarea
          aria-label="Message"
          value={body}
          maxLength={1000}
          placeholder={props.to === 'giftee' ? 'What size are you?' : 'Reply to your Santa'}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
        />
        <button className="btn" disabled={busy || !body.trim()}>Send</button>
      </form>
    </section>
  )
}
