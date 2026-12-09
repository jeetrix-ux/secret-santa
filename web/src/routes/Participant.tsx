import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiErr, call, type ChatMsg, type InboxItem, type MeResponse, type WishItem } from '../api'
import { rememberEvent } from '../session'
import { CopyField, daysUntil, ErrorNote, Loading, prettyDate, safeHref, Shell, Stars, useAction, useLoad, useToast } from '../ui'

type Tab = 'inbox' | 'theirs' | 'ask' | 'mine' | 'santa'

export function ParticipantView({ code, session, onSignedOut }: { code: string; session: string; onSignedOut: () => void }) {
  const { data, setData, error, loading, reload } = useLoad(() => call<MeResponse>('me', { session }), [session])
  const [tab, setTab] = useState<Tab | null>(null)
  const { toast, toastNode } = useToast()
  const nav = useNavigate()

  useEffect(() => {
    if (error instanceof ApiErr && error.status === 401) onSignedOut()
  }, [error, onSignedOut])
  useEffect(() => {
    if (data) rememberEvent({ code, eventName: data.event.name, name: data.me.name })
  }, [data, code])
  // Quietly refresh every 20 s so new messages and inbox items show up.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') reload(true)
    }, 20000)
    return () => clearInterval(t)
  }, [reload])

  if (loading && !data) return <Shell><Loading /></Shell>
  if (!data) return <Shell><ErrorNote error={error} /></Shell>

  const ev = data.event
  const drawn = ev.status !== 'draft' && !!data.giftee
  const unread = data.inbox.filter((m) => !m.read).length
  const current: Tab = tab ?? (unread > 0 ? 'inbox' : drawn ? 'theirs' : 'mine')
  const days = daysUntil(ev.exchangeDate)
  const unreadKind = (k: string) => data.inbox.some((m) => !m.read && m.kind === k)

  async function openItem(m: InboxItem) {
    if (!m.read) {
      setData((d) => (d ? { ...d, inbox: d.inbox.map((x) => (x.id === m.id ? { ...x, read: true } : x)) } : d))
      call('inbox.read', { session, id: m.id }).catch(() => {})
    }
  }

  async function markAll() {
    setData((d) => (d ? { ...d, inbox: d.inbox.map((x) => ({ ...x, read: true })) } : d))
    await call('inbox.read', { session, all: true }).catch(() => {})
  }

  const tabs: [Tab, string, boolean][] = drawn
    ? [
        ['inbox', unread ? `Inbox (${unread})` : 'Inbox', false],
        ['theirs', `${data.giftee!.name}'s list`, unreadKind('wishlist')],
        ['ask', `Ask ${data.giftee!.name}`, unreadKind('chat-giftee')],
        ['mine', 'My wishlist', false],
        ['santa', 'My Santa', unreadKind('chat-santa')],
      ]
    : [
        ['inbox', unread ? `Inbox (${unread})` : 'Inbox', false],
        ['mine', 'My wishlist', false],
      ]

  return (
    <Shell>
      <section style={{ margin: '26px 0 6px' }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <p className="muted" style={{ margin: 0 }}>Hi {data.me.name}, welcome to</p>
          <button
            className="linkish muted small"
            onClick={async () => {
              await call('logout', { session }).catch(() => {})
              onSignedOut()
            }}
          >
            Not {data.me.name}? Sign out
          </button>
        </div>
        <h1>{ev.name}</h1>
        <ul className="facts">
          <li><b>{prettyDate(ev.exchangeDate)}</b></li>
          {days > 0 && <li><span className="countdown">{days}</span> day{days > 1 ? 's' : ''} to go</li>}
          {days === 0 && <li><b>Today!</b></li>}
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
            {data.joinedCount} of {data.groupSize} people have joined. When the organiser draws, your match shows up here and in
            your inbox. Meanwhile, start your wishlist.
          </p>
        </div>
      )}

      {drawn && !data.reveal && (
        <GiftTag
          code={code}
          giftee={data.giftee!.name}
          bought={data.me.bought}
          onBought={async (v) => {
            setData({ ...data, me: { ...data.me, bought: v } })
            try {
              await call('bought', { session, value: v })
              toast(v ? 'Marked as bought' : 'Marked as not bought yet')
            } catch (e) {
              setData({ ...data, me: { ...data.me, bought: !v } })
              toast((e as Error).message)
            }
          }}
        />
      )}

      <div className={`tabs ${tabs.length > 2 ? 'five' : ''}`} role="tablist" aria-label="Sections">
        {tabs.map(([t, label, dot]) => (
          <button key={t} role="tab" aria-selected={current === t} onClick={() => setTab(t)}>
            {label}
            {dot && current !== t && <span className="dot" aria-label="new" />}
          </button>
        ))}
      </div>

      {current === 'inbox' && (
        <section className="sheet">
          <div className="sheet-head">
            <h2>Inbox</h2>
            {unread > 0 && <button className="btn small paper" onClick={markAll}>Mark all read</button>}
          </div>
          {data.inbox.length === 0 && <p className="empty">Nothing yet.</p>}
          <ul className="inbox">
            {data.inbox.map((m) => (
              <li key={m.id} className={m.read ? 'read' : 'unread'}>
                <details onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && openItem(m)}>
                  <summary>
                    <span className="inbox-title">{m.title}</span>
                    <time dateTime={m.at}>{new Date(m.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</time>
                  </summary>
                  <div className="inbox-body">{m.body}</div>
                  {m.tab && m.tab !== 'inbox' && (m.tab === 'reveal' ? !!data.reveal : m.tab === 'mine' || drawn) && (
                    <button
                      className="btn small"
                      onClick={() => {
                        if (m.tab === 'reveal') nav(`/reveal/${ev.id}`)
                        else setTab(m.tab as Tab)
                      }}
                    >
                      {m.tab === 'reveal' ? 'See the reveal' : m.tab === 'mine' ? 'Write my wishlist' : m.tab === 'santa' ? 'Read it' : m.tab === 'ask' ? 'Read it' : `See ${data.giftee?.name}'s list`}
                    </button>
                  )}
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}
      {current === 'theirs' && drawn && (
        <section className="sheet">
          <h2>{data.giftee!.name}'s wishlist</h2>
          <WishList items={data.giftee!.wishlist} empty={`${data.giftee!.name} hasn't added anything yet. Ask them something, anonymously.`} />
          {data.giftee!.wishlist.length === 0 && <button className="btn small paper" onClick={() => setTab('ask')}>Ask {data.giftee!.name}</button>}
        </section>
      )}
      {current === 'ask' && drawn && (
        <Chat
          session={session}
          to="giftee"
          title={`Ask ${data.giftee!.name}`}
          intro={`${data.giftee!.name} sees these as from "your Secret Santa" and can reply without knowing it's you.`}
          messages={data.toGiftee ?? []}
          theirLabel={data.giftee!.name}
          onSent={(thread) => setData({ ...data, toGiftee: thread })}
        />
      )}
      {current === 'mine' && <MyWishlist session={session} items={data.myWishlist} drawn={drawn} onChange={(w) => setData({ ...data, myWishlist: w })} />}
      {current === 'santa' && drawn && (
        <Chat
          session={session}
          to="santa"
          title="Messages from your Santa"
          intro="Whoever is buying for you can ask questions here. You don't know who they are; they know it's you."
          messages={data.fromSanta ?? []}
          theirLabel="Your Santa"
          onSent={(thread) => setData({ ...data, fromSanta: thread })}
        />
      )}

      <section className="sheet" style={{ marginTop: 28 }}>
        <h3 style={{ marginBottom: 8 }}>Group link</h3>
        <p className="muted small">Anyone in the group joins here. It's safe to share; everyone's page is behind their own PIN.</p>
        <CopyField value={location.href} label="Group link" />
      </section>

      <p className="muted small center" style={{ marginTop: 30 }}>
        {drawn ? `${data.boughtCount} of ${data.groupSize} Santas have bought their gift.` : ''}
      </p>
      {toastNode}
    </Shell>
  )
}

function GiftTag({ code, giftee, bought, onBought }: { code: string; giftee: string; bought: boolean; onBought: (v: boolean) => void }) {
  const key = `santa-opened-${code}`
  const [open, setOpen] = useState(() => localStorage.getItem(key) === giftee)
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
              localStorage.setItem(key, giftee)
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
                {href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow">{it.title}</a> : it.title}
                {it.price && <span className="wish-price"> ({it.price})</span>}
              </div>
              {it.note && <div className="wish-meta">{it.note}</div>}
              {href && <div className="wish-meta">{new URL(href).hostname.replace(/^www\./, '')}</div>}
            </div>
            {actions && <div className="wish-actions">{actions(it, i)}</div>}
          </li>
        )
      })}
    </ul>
  )
}

const blank = { id: '', title: '', url: '', note: '', price: '', priority: 2 }

function MyWishlist({ session, items, drawn, onChange }: { session: string; items: WishItem[]; drawn: boolean; onChange: (w: WishItem[]) => void }) {
  const [form, setForm] = useState(blank)
  const { busy, error, run } = useAction()
  const titleRef = useRef<HTMLInputElement>(null)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    const r = await run(() => call<{ wishlist: WishItem[] }>('wishlist.save', { session, item: { ...form, id: form.id || undefined } }))
    if (r) {
      onChange(r.wishlist)
      setForm(blank)
    }
  }

  async function move(i: number, d: -1 | 1) {
    const ids = items.map((x) => x.id)
    ;[ids[i], ids[i + d]] = [ids[i + d], ids[i]]
    const r = await run(() => call<{ wishlist: WishItem[] }>('wishlist.reorder', { session, ids }))
    if (r) onChange(r.wishlist)
  }

  return (
    <section className="sheet">
      <h2>My wishlist</h2>
      <p className="muted small">{drawn ? 'Your Santa sees this list and gets a nudge when you change it.' : 'Your Santa will see this once names are drawn.'}</p>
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
                const r = await run(() => call<{ wishlist: WishItem[] }>('wishlist.delete', { session, id: it.id }))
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
            {([
              [1, 'Really want'],
              [2, 'Would like'],
              [3, 'Nice to have'],
            ] as [number, string][]).map(([v, label]) => (
              <label key={v}>
                <input type="radio" name="prio" checked={form.priority === v} onChange={() => setForm({ ...form, priority: v })} />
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
  session: string
  to: 'giftee' | 'santa'
  title: string
  intro: string
  messages: ChatMsg[]
  theirLabel: string
  onSent: (thread: ChatMsg[]) => void
}) {
  const [body, setBody] = useState('')
  const { busy, error, run } = useAction()
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [props.messages.length])

  async function send(e?: React.FormEvent) {
    e?.preventDefault()
    if (!body.trim()) return
    const r = await run(() => call<{ thread: ChatMsg[] }>('chat.send', { session: props.session, to: props.to, body }))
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
