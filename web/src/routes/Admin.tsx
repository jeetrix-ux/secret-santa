import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { call, type AdminParticipant, type AdminResponse } from '../api'
import { CopyField, ErrorNote, isNotFound, Loading, prettyDate, Shell, useAction, useLoad, useToast } from '../ui'
import { saveEvent } from './Home'

function Modal({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose}>
      {open && children}
    </dialog>
  )
}

function seen(iso: string | null) {
  if (!iso) return null
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (mins < 2) return 'just now'
  if (mins < 60) return `${mins} min ago`
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

export default function Admin() {
  const { token = '' } = useParams()
  const loc = useLocation()
  const justCreated = (loc.state as { justCreated?: boolean } | null)?.justCreated
  const { data, error, loading, reload } = useLoad(() => call<AdminResponse>('admin.get', { adminToken: token }), [token])
  const act = useAction()
  const { toast, toastNode } = useToast()
  const [confirm, setConfirm] = useState<null | 'draw' | 'reveal'>(null)
  const [renaming, setRenaming] = useState<AdminParticipant | null>(null)
  const [resetting, setResetting] = useState<AdminParticipant | null>(null)
  const [removing, setRemoving] = useState<AdminParticipant | null>(null)

  useEffect(() => {
    if (data) saveEvent({ name: data.event.name, adminToken: token, createdAt: new Date().toISOString() })
  }, [data, token])

  if (loading && !data) return <Shell wide><Loading /></Shell>
  if (isNotFound(error)) {
    return (
      <Shell>
        <div className="sheet" style={{ marginTop: 30 }}>
          <h2>This organiser link doesn't work</h2>
          <p>Check you copied all of it. Your organiser link is also in your own inbox on the event's page.</p>
        </div>
      </Shell>
    )
  }
  if (!data) return <Shell><ErrorNote error={error} /></Shell>

  const { event: ev, participants: ps } = data
  const drawn = ev.status !== 'draft'
  const notJoined = ps.filter((p) => !p.joined)
  const shareText = `🎅 ${ev.name}: tap your name and set a PIN to join the Secret Santa: ${data.joinUrl}`

  async function doAction<T>(fn: () => Promise<T>, okMsg: (r: T) => string) {
    const r = await act.run(fn)
    if (r !== undefined) {
      toast(okMsg(r))
      await reload(true)
    }
    return r
  }

  return (
    <Shell wide>
      <section style={{ margin: '26px 0 26px' }}>
        <p className="muted" style={{ margin: 0 }}>Organiser page</p>
        <h1>{ev.name}</h1>
        <ul className="facts">
          <li><b>{prettyDate(ev.exchangeDate)}</b></li>
          {ev.budget && <li>Budget <b>{ev.budget}</b></li>}
          {ev.location && <li>At <b>{ev.location}</b></li>}
          <li><b>{data.joinedCount}</b> of {ps.length} joined</li>
        </ul>
        <ol className="steps" aria-label="Progress">
          <li className={data.joinedCount === ps.length || drawn ? 'done' : 'now'}>Everyone joins</li>
          <li className={drawn ? 'done' : data.joinedCount === ps.length ? 'now' : ''}>Draw names</li>
          <li className={ev.revealed ? 'done' : drawn ? 'now' : ''}>Reveal</li>
        </ol>
      </section>

      {justCreated && (
        <div className="notice good" role="status">
          <b>Created.</b> This is your organiser page. Bookmark it: anyone with this link can run the event (it's also in your inbox on your Santa page).
          <div style={{ marginTop: 10 }}><CopyField value={location.href} label="Organiser link" /></div>
        </div>
      )}
      <ErrorNote error={act.error} />

      <div className="stack">
        <section className="sheet">
          <h2>Group link</h2>
          <p>Share this with everyone. Each person taps their own name and sets a PIN. Nobody can open someone else's page without their PIN.</p>
          <CopyField value={data.joinUrl} label="Group link" />
          <div className="row" style={{ marginTop: 12 }}>
            <a className="btn blue small" href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer">
              Share on WhatsApp
            </a>
            <Link className="btn gold small" to={`/join/${data.joinCode}`}>Open my Santa page</Link>
          </div>
        </section>

        {!drawn && (
          <section className="sheet">
            <h2>Draw the names</h2>
            <p>
              Everyone gets their match in their inbox on the site. Nobody, including you, sees the full list until you press Reveal.
              {notJoined.length > 0 && ` ${notJoined.length} haven't joined yet; you can still draw, and they'll find their match waiting when they join.`}
            </p>
            <button className="btn" onClick={() => setConfirm('draw')} disabled={act.busy || ps.length < 3}>Draw names</button>
          </section>
        )}

        {drawn && (
          <section className="sheet">
            <div className="sheet-head">
              <h2>Gift shopping</h2>
              <span className="muted">{data.boughtCount} of {ps.length} bought</span>
            </div>
            <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={ps.length} aria-valuenow={data.boughtCount}>
              <i style={{ width: `${(100 * data.boughtCount) / ps.length}%` }} />
            </div>
            {!ev.revealed && ev.reminderDays > 0 && (
              <p style={{ marginTop: 14 }}>
                Anyone who hasn't ticked "bought" gets an inbox reminder {ev.reminderDays} day{ev.reminderDays > 1 ? 's' : ''} before the exchange.
              </p>
            )}
          </section>
        )}

        {drawn && !ev.revealed && (
          <section className="sheet">
            <h2>Reveal</h2>
            <p>
              Nothing is revealed until you press this, and the chain only ever shows here on your organiser page. Do it when
              everyone's together and put your screen up, one Santa at a time.
            </p>
            <button className="btn blue" onClick={() => setConfirm('reveal')} disabled={act.busy}>Reveal who had whom</button>
          </section>
        )}

        {ev.revealed && data.reveal && <RevealChain chain={data.reveal} bought={data.boughtCount} total={ps.length} />}

        <section className="sheet">
          <h2 style={{ marginBottom: 12 }}>People</h2>
          <div className="table-wrap">
            <table className="people-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Joined</th>
                  <th>Wishlist</th>
                  {drawn && <th>Bought</th>}
                  <th><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {ps.map((p) => (
                  <tr key={p.id}>
                    <td><b>{p.name}</b> {p.isOrganizer && <span className="pill org">you</span>}</td>
                    <td>
                      {p.joined ? <span className="pill sent">joined</span> : <span className="pill pending">not yet</span>}
                      {p.lastSeenAt && <div className="email">seen {seen(p.lastSeenAt)}</div>}
                    </td>
                    <td>{p.wishlistCount ? `${p.wishlistCount} item${p.wishlistCount > 1 ? 's' : ''}` : <span className="muted">empty</span>}</td>
                    {drawn && <td aria-label={p.bought ? 'bought' : 'not yet'}>{p.bought ? '✅' : '·'}</td>}
                    <td>
                      <div className="row end" style={{ gap: 6, flexWrap: 'nowrap' }}>
                        {!ev.revealed && <button className="btn small paper" onClick={() => setRenaming(p)}>Rename</button>}
                        {p.joined && !p.isOrganizer && <button className="btn small paper" onClick={() => setResetting(p)}>Reset PIN</button>}
                        {!p.isOrganizer && !ev.revealed && (
                          <button className="btn small danger" onClick={() => setRemoving(p)} disabled={drawn && ps.length <= 3}>Remove</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!ev.revealed && <AddPerson token={token} drawn={drawn} onDone={(n) => { toast(`${n} added`); reload(true) }} />}
        </section>

        <EventSettings token={token} data={data} onSaved={() => { toast('Saved'); reload(true) }} />
      </div>

      <Modal open={confirm === 'draw'} onClose={() => setConfirm(null)}>
        <h2>Draw names now?</h2>
        <p>
          {ps.length} people get their match. After this you can still add or remove people (only one person's match changes
          each time), but you can't redo the whole draw.
        </p>
        <div className="row end">
          <button className="btn paper" onClick={() => setConfirm(null)}>Not yet</button>
          <button
            className="btn"
            disabled={act.busy}
            onClick={async () => {
              await doAction(() => call<{ drawn: number }>('admin.draw', { adminToken: token }), (r) => `Drawn. ${r.drawn} matches are in people's inboxes`)
              setConfirm(null)
            }}
          >
            {act.busy ? 'Drawing…' : 'Draw names'}
          </button>
        </div>
      </Modal>

      <Modal open={confirm === 'reveal'} onClose={() => setConfirm(null)}>
        <h2>Reveal who had whom?</h2>
        <p>The whole Santa chain appears on this page, including who had you. Nobody else sees it on their own page. There's no undo.</p>
        <div className="row end">
          <button className="btn paper" onClick={() => setConfirm(null)}>Wait</button>
          <button
            className="btn blue"
            disabled={act.busy}
            onClick={async () => {
              await doAction(() => call('admin.reveal', { adminToken: token }), () => 'Revealed')
              setConfirm(null)
            }}
          >
            Reveal
          </button>
        </div>
      </Modal>

      <Modal open={!!renaming} onClose={() => setRenaming(null)}>
        {renaming && (
          <RenameForm
            p={renaming}
            busy={act.busy}
            onCancel={() => setRenaming(null)}
            onSave={async (name) => {
              const r = await doAction(() => call('admin.rename', { adminToken: token, participantId: renaming.id, name }), () => 'Renamed')
              if (r) setRenaming(null)
            }}
          />
        )}
      </Modal>

      <Modal open={!!resetting} onClose={() => setResetting(null)}>
        {resetting && (
          <>
            <h2>Reset {resetting.name}'s PIN?</h2>
            <p>
              They're signed out everywhere, and their name becomes free to join again with a new PIN. Their wishlist and match stay.
              When they come back, their inbox tells them the organiser reset it.
            </p>
            <div className="row end">
              <button className="btn paper" onClick={() => setResetting(null)}>Cancel</button>
              <button
                className="btn"
                disabled={act.busy}
                onClick={async () => {
                  await doAction(() => call('admin.resetPin', { adminToken: token, participantId: resetting.id }), () => `${resetting.name} can join again`)
                  setResetting(null)
                }}
              >
                Reset PIN
              </button>
            </div>
          </>
        )}
      </Modal>

      <Modal open={!!removing} onClose={() => setRemoving(null)}>
        {removing && (
          <>
            <h2>Remove {removing.name}?</h2>
            <p>
              {drawn
                ? `Whoever was buying for ${removing.name} gets ${removing.name}'s person instead, with a note in their inbox. ${removing.name}'s wishlist is deleted.`
                : `${removing.name} won't be in the draw.`}
            </p>
            <div className="row end">
              <button className="btn paper" onClick={() => setRemoving(null)}>Keep</button>
              <button
                className="btn danger"
                disabled={act.busy}
                onClick={async () => {
                  await doAction(() => call('admin.remove', { adminToken: token, participantId: removing.id }), () => `${removing.name} removed`)
                  setRemoving(null)
                }}
              >
                Remove {removing.name}
              </button>
            </div>
          </>
        )}
      </Modal>
      {toastNode}
    </Shell>
  )
}

function RenameForm(props: { p: AdminParticipant; busy: boolean; onCancel: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(props.p.name)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        props.onSave(name)
      }}
    >
      <h2>Rename {props.p.name}</h2>
      <label className="field">
        <span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} autoFocus />
      </label>
      <div className="row end">
        <button type="button" className="btn paper" onClick={props.onCancel}>Cancel</button>
        <button className="btn" disabled={props.busy}>Save</button>
      </div>
    </form>
  )
}

function AddPerson({ token, drawn, onDone }: { token: string; drawn: boolean; onDone: (name: string) => void }) {
  const [name, setName] = useState('')
  const { busy, error, run } = useAction()
  return (
    <form
      style={{ marginTop: 18, paddingTop: 16, borderTop: '2px solid var(--ink)' }}
      onSubmit={async (e) => {
        e.preventDefault()
        const r = await run(() => call('admin.add', { adminToken: token, name }))
        if (r) {
          onDone(name)
          setName('')
        }
      }}
    >
      <h3 style={{ marginBottom: 8 }}>Add someone</h3>
      {drawn && (
        <p className="muted small">
          Names are already drawn, so they'll be slotted into the loop. One random person's match changes to the newcomer, and that person gets a note in their inbox.
        </p>
      )}
      <ErrorNote error={error} />
      <div className="copy">
        <input aria-label="New person's name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} />
        <button className="btn small" disabled={busy}>Add</button>
      </div>
    </form>
  )
}

function EventSettings({ token, data, onSaved }: { token: string; data: AdminResponse; onSaved: () => void }) {
  const ev = data.event
  const [form, setForm] = useState({
    name: ev.name,
    exchangeDate: ev.exchangeDate,
    budget: ev.budget ?? '',
    location: ev.location ?? '',
    message: ev.message ?? '',
    reminderDays: ev.reminderDays,
  })
  const [confirmName, setConfirmName] = useState('')
  const save = useAction()
  const del = useAction()
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm({ ...form, [k]: k === 'reminderDays' ? Number(e.target.value) : e.target.value })

  return (
    <section className="sheet">
      <details>
        <summary style={{ cursor: 'pointer' }}><h2 style={{ display: 'inline' }}>Event settings</h2></summary>
        <form
          style={{ marginTop: 16 }}
          onSubmit={async (e) => {
            e.preventDefault()
            const r = await save.run(() => call('admin.update', { adminToken: token, event: form }))
            if (r) onSaved()
          }}
        >
          <ErrorNote error={save.error} />
          <label className="field"><span>Name</span><input value={form.name} onChange={set('name')} required maxLength={80} /></label>
          <div className="grid2">
            <label className="field"><span>Gift exchange date</span><input type="date" value={form.exchangeDate} onChange={set('exchangeDate')} required /></label>
            <label className="field"><span>Budget</span><input value={form.budget} onChange={set('budget')} maxLength={40} /></label>
            <label className="field">
              <span>Reminder</span>
              <select value={form.reminderDays} onChange={set('reminderDays')}>
                <option value={0}>Don't send one</option>
                {[1, 2, 3, 5, 7].map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''} before</option>)}
              </select>
            </label>
          </div>
          <label className="field"><span>Where</span><input value={form.location} onChange={set('location')} maxLength={120} /></label>
          <label className="field"><span>Note for everyone</span><textarea value={form.message} onChange={set('message')} maxLength={1000} /></label>
          <button className="btn" disabled={save.busy}>Save changes</button>
        </form>

        <div style={{ marginTop: 26, paddingTop: 16, borderTop: '2px dashed var(--red-deep)' }}>
          <h3>Delete this event</h3>
          <p className="muted small">Deletes everyone's wishlists and matches for good. Type the event name to confirm.</p>
          <ErrorNote error={del.error} />
          <div className="copy">
            <input aria-label="Event name to confirm delete" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder={ev.name} />
            <button
              className="btn small danger"
              disabled={confirmName !== ev.name || del.busy}
              onClick={async () => {
                const r = await del.run(() => call('admin.delete', { adminToken: token, confirm: confirmName }))
                if (r) {
                  localStorage.setItem(
                    'santa-my-events',
                    JSON.stringify(JSON.parse(localStorage.getItem('santa-my-events') ?? '[]').filter((x: { adminToken: string }) => x.adminToken !== token)),
                  )
                  location.hash = '#/'
                }
              }}
            >
              Delete
            </button>
          </div>
        </div>
      </details>
    </section>
  )
}

function RevealChain({ chain, bought, total }: { chain: { santa: string; giftee: string }[]; bought: number; total: number }) {
  const [shown, setShown] = useState(0)
  const all = shown >= chain.length
  return (
    <section className="sheet">
      <h2>The reveal</h2>
      <p>{bought} of {total} Santas came through. Read it out one at a time, or show the lot.</p>
      <div className="row" style={{ margin: '14px 0 18px' }}>
        <button className="btn" onClick={() => setShown((s) => s + 1)} disabled={all}>
          {shown === 0 ? 'Reveal the first Santa' : all ? 'Everyone is revealed' : 'Reveal the next Santa'}
        </button>
        {!all && <button className="btn paper" onClick={() => setShown(chain.length)}>Show everyone</button>}
      </div>
      <ol className="chain">
        {chain.map((c, i) => {
          const visible = i < shown
          return (
            <li key={i} className={`chain-card ${visible ? (i === shown - 1 ? 'flip' : '') : 'hidden'}`}>
              <span className="who santa" aria-hidden={!visible}>{visible ? c.santa : 'Santa?'}</span>
              <span className="gives">{visible ? 'got a gift for' : 'who had'}</span>
              <span className="who giftee">{c.giftee}</span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
