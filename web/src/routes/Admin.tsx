import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { call, type AdminParticipant, type AdminResponse } from '../api'
import {
  CopyField,
  ErrorNote,
  isNotFound,
  Loading,
  NotFound,
  prettyDate,
  prettyDateTime,
  Shell,
  useAction,
  useLoad,
  useToast,
} from '../ui'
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

export default function Admin() {
  const { token = '' } = useParams()
  const loc = useLocation()
  const justCreated = (loc.state as { justCreated?: boolean } | null)?.justCreated
  const { data, error, loading, reload } = useLoad(() => call<AdminResponse>('admin.get', { adminToken: token }), [token])
  const act = useAction()
  const { toast, toastNode } = useToast()
  const [confirm, setConfirm] = useState<null | 'draw' | 'reveal' | 'invite'>(null)
  const [editing, setEditing] = useState<AdminParticipant | null>(null)
  const [removing, setRemoving] = useState<AdminParticipant | null>(null)

  useEffect(() => {
    if (data) saveEvent({ name: data.event.name, adminToken: token, createdAt: new Date().toISOString() })
  }, [data, token])

  if (loading && !data) return <Shell wide><Loading /></Shell>
  if (isNotFound(error)) return <Shell><NotFound what="organiser link" /></Shell>
  if (!data) return <Shell><ErrorNote error={error} /></Shell>

  const { event: ev, participants: ps } = data
  const drawn = ev.status !== 'draft'
  const pending = ps.filter((p) => !p.lastEmailedAt).length
  const failed = ps.filter((p) => p.emailStatus === 'failed')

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
        <h1>{ev.name}</h1>
        <ul className="facts">
          <li><b>{prettyDate(ev.exchangeDate)}</b></li>
          {ev.budget && <li>Budget <b>{ev.budget}</b></li>}
          {ev.location && <li>At <b>{ev.location}</b></li>}
          <li><b>{ps.length}</b> people</li>
        </ul>
        <ol className="steps" aria-label="Progress">
          <li className="done">Set up</li>
          <li className={drawn ? 'done' : 'now'}>Draw names</li>
          <li className={ev.status === 'revealed' || ev.revealed ? 'done' : drawn ? 'now' : ''}>Reveal</li>
        </ol>
      </section>

      {justCreated && (
        <div className="notice good" role="status">
          <b>Created.</b> This is your organiser page. Its link is in your inbox too. Bookmark it; anyone with it can run the event.
          <div style={{ marginTop: 10 }}><CopyField value={location.href} label="Organiser link" /></div>
        </div>
      )}
      <ErrorNote error={act.error} />

      <div className="stack">
        {!drawn && (
          <section className="sheet">
            <h2>Draw the names</h2>
            <p>
              When everyone's in, draw. Each person gets one email with who they're buying for and their private link.
              Nobody, including you, sees the full list until the reveal.
            </p>
            <div className="row">
              <button className="btn" onClick={() => setConfirm('draw')} disabled={act.busy || ps.length < 3}>
                Draw names and email everyone
              </button>
              <button className="btn paper" onClick={() => setConfirm('invite')} disabled={act.busy || pending === 0}>
                {pending === 0 ? 'Everyone has an invite' : `Send invites first (${pending})`}
              </button>
            </div>
            <p className="muted small" style={{ marginTop: 12 }}>
              Invites are optional: they let people start wishlists before the draw, and the same link keeps working after it.
            </p>
          </section>
        )}

        {drawn && (
          <section className="sheet">
            <div className="sheet-head">
              <h2>Gift shopping</h2>
              <span className="muted">
                {data.boughtCount} of {ps.length} bought
              </span>
            </div>
            <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={ps.length} aria-valuenow={data.boughtCount}>
              <i style={{ width: `${(100 * data.boughtCount) / ps.length}%` }} />
            </div>
            {ev.revealed ? (
              <p style={{ marginTop: 14 }}>
                The reveal is live. <Link to={`/reveal/${ev.id}`}>Open the reveal page</Link>
              </p>
            ) : (
              <>
                <p style={{ marginTop: 14 }}>
                  The reveal opens automatically at <b>{prettyDateTime(ev.revealAt)}</b>
                  {ev.reminderDays > 0 && (
                    <>, and anyone who hasn't ticked "bought" gets a reminder {ev.reminderDays} day{ev.reminderDays > 1 ? 's' : ''} before</>
                  )}
                  .
                </p>
                <button className="btn blue" onClick={() => setConfirm('reveal')} disabled={act.busy}>Reveal now</button>
              </>
            )}
          </section>
        )}

        {data.myPageUrl && (
          <section className="sheet">
            <h2>Your own Santa page</h2>
            <p>You're playing too. Your page has your giftee, your wishlist and your anonymous chats.</p>
            <a className="btn gold" href={data.myPageUrl}>Open my Santa page</a>
          </section>
        )}

        <section className="sheet">
          <div className="sheet-head">
            <h2>People</h2>
            {failed.length > 0 && <span className="pill failed">{failed.length} email{failed.length > 1 ? 's' : ''} failed</span>}
          </div>
          <div className="table-wrap">
            <table className="people-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Wishlist</th>
                  {drawn && <th>Bought</th>}
                  <th><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {ps.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <b>{p.name}</b> {p.isOrganizer && <span className="pill org">you</span>}
                    </td>
                    <td>
                      <div className="email">{p.email}</div>
                      <span className={`pill ${p.emailStatus}`} title={p.emailError ?? undefined}>
                        {p.emailStatus === 'sent' ? 'emailed' : p.emailStatus === 'failed' ? "didn't send" : 'not emailed yet'}
                      </span>
                    </td>
                    <td>{p.wishlistCount ? `${p.wishlistCount} item${p.wishlistCount > 1 ? 's' : ''}` : <span className="muted">empty</span>}</td>
                    {drawn && <td aria-label={p.bought ? 'bought' : 'not yet'}>{p.bought ? '✅' : '·'}</td>}
                    <td>
                      <div className="row end" style={{ gap: 6, flexWrap: 'nowrap' }}>
                        {(drawn || p.lastEmailedAt) && (
                          <button
                            className="btn small paper"
                            disabled={act.busy}
                            onClick={() =>
                              doAction(
                                () => call<{ ok: boolean }>('admin.resend', { adminToken: token, participantId: p.id }),
                                (r) => (r.ok ? `Resent to ${p.name}` : `Couldn't email ${p.name}`),
                              )
                            }
                          >
                            Resend
                          </button>
                        )}
                        {!ev.revealed && (
                          <button className="btn small paper" onClick={() => setEditing(p)}>Edit</button>
                        )}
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
          {ps.length} people get an email with their match. After this you can still add or remove people (only the one or two
          people affected get a new match), but you can't redo the whole draw.
        </p>
        <div className="row end">
          <button className="btn paper" onClick={() => setConfirm(null)}>Not yet</button>
          <button
            className="btn"
            disabled={act.busy}
            onClick={async () => {
              await doAction(() => call<{ sent: number; failed: number }>('admin.draw', { adminToken: token }), (r) =>
                r.failed ? `Drawn. ${r.sent} emailed, ${r.failed} failed` : `Drawn. All ${r.sent} emailed`,
              )
              setConfirm(null)
            }}
          >
            {act.busy ? 'Drawing…' : 'Draw and email'}
          </button>
        </div>
      </Modal>

      <Modal open={confirm === 'invite'} onClose={() => setConfirm(null)}>
        <h2>Send invites?</h2>
        <p>{pending} people get an email with their private link so they can start a wishlist. No names are drawn yet.</p>
        <div className="row end">
          <button className="btn paper" onClick={() => setConfirm(null)}>Cancel</button>
          <button
            className="btn"
            disabled={act.busy}
            onClick={async () => {
              await doAction(() => call<{ sent: number; failed: number }>('admin.invite', { adminToken: token }), (r) =>
                r.failed ? `${r.sent} invited, ${r.failed} failed` : `${r.sent} invited`,
              )
              setConfirm(null)
            }}
          >
            {act.busy ? 'Sending…' : 'Send invites'}
          </button>
        </div>
      </Modal>

      <Modal open={confirm === 'reveal'} onClose={() => setConfirm(null)}>
        <h2>Reveal everything now?</h2>
        <p>Everyone gets an email and can see the whole Santa chain, including who had you. There's no undo.</p>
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
            Reveal now
          </button>
        </div>
      </Modal>

      <Modal open={!!editing} onClose={() => setEditing(null)}>
        {editing && (
          <EditPerson
            p={editing}
            drawn={drawn}
            busy={act.busy}
            onCancel={() => setEditing(null)}
            onSave={async (name, email) => {
              const r = await doAction(
                () => call<{ emailed: boolean }>('admin.editParticipant', { adminToken: token, participantId: editing.id, name, email }),
                (r) => (r.emailed ? `Saved, new link sent to ${email}` : 'Saved'),
              )
              if (r) setEditing(null)
            }}
          />
        )}
      </Modal>

      <Modal open={!!removing} onClose={() => setRemoving(null)}>
        {removing && (
          <>
            <h2>Remove {removing.name}?</h2>
            <p>
              {drawn
                ? `Whoever was buying for ${removing.name} gets ${removing.name}'s person instead, and an email saying so. Their wishlist and chats are deleted.`
                : `${removing.name} won't be in the draw.`}
            </p>
            <div className="row end">
              <button className="btn paper" onClick={() => setRemoving(null)}>Keep</button>
              <button
                className="btn danger"
                disabled={act.busy}
                onClick={async () => {
                  await doAction(() => call('admin.removeParticipant', { adminToken: token, participantId: removing.id }), () => `${removing.name} removed`)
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

function EditPerson(props: { p: AdminParticipant; drawn: boolean; busy: boolean; onCancel: () => void; onSave: (name: string, email: string) => void }) {
  const [name, setName] = useState(props.p.name)
  const [email, setEmail] = useState(props.p.email)
  const changed = email.trim().toLowerCase() !== props.p.email
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        props.onSave(name, email)
      }}
    >
      <h2>Edit {props.p.name}</h2>
      <label className="field">
        <span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} />
      </label>
      <label className="field">
        <span>Email</span>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      {changed && (
        <div className="notice">
          Their old link stops working. The new address gets {props.drawn ? 'their match and a new link' : 'a new link'}, and the
          old address is told the email was changed.
        </div>
      )}
      <div className="row end">
        <button type="button" className="btn paper" onClick={props.onCancel}>Cancel</button>
        <button className="btn" disabled={props.busy}>Save</button>
      </div>
    </form>
  )
}

function AddPerson({ token, drawn, onDone }: { token: string; drawn: boolean; onDone: (name: string) => void }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const { busy, error, run } = useAction()
  return (
    <form
      style={{ marginTop: 18, paddingTop: 16, borderTop: '2px solid var(--ink)' }}
      onSubmit={async (e) => {
        e.preventDefault()
        const r = await run(() => call('admin.addParticipant', { adminToken: token, name, email }))
        if (r) {
          onDone(name)
          setName('')
          setEmail('')
        }
      }}
    >
      <h3 style={{ marginBottom: 8 }}>Add someone</h3>
      {drawn && (
        <p className="muted small">
          Names are already drawn. They'll be slotted into the loop: one random person's match changes to the newcomer, and both get an email.
        </p>
      )}
      <ErrorNote error={error} />
      <ul className="people">
        <li>
          <input aria-label="New person's name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} />
          <input aria-label="New person's email" type="email" placeholder="email@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <button className="btn small" disabled={busy} aria-label="Add" style={{ width: 40, height: 40, padding: 0 }}>+</button>
        </li>
      </ul>
    </form>
  )
}

function EventSettings({ token, data, onSaved }: { token: string; data: AdminResponse; onSaved: () => void }) {
  const ev = data.event
  const reveal = new Date(ev.revealAt)
  const [form, setForm] = useState({
    name: ev.name,
    exchangeDate: ev.exchangeDate,
    revealTime: `${String(reveal.getHours()).padStart(2, '0')}:${String(reveal.getMinutes()).padStart(2, '0')}`,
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
            const [y, m, d] = form.exchangeDate.split('-').map(Number)
            const [hh, mm] = form.revealTime.split(':').map(Number)
            const r = await save.run(() =>
              call('admin.update', {
                adminToken: token,
                event: { ...form, revealAt: new Date(y, m - 1, d, hh, mm).toISOString() },
              }),
            )
            if (r) onSaved()
          }}
        >
          <ErrorNote error={save.error} />
          <label className="field"><span>Name</span><input value={form.name} onChange={set('name')} required maxLength={80} /></label>
          <div className="grid2">
            <label className="field"><span>Gift exchange date</span><input type="date" value={form.exchangeDate} onChange={set('exchangeDate')} required /></label>
            <label className="field"><span>Reveal time on that date</span><input type="time" value={form.revealTime} onChange={set('revealTime')} required /></label>
            <label className="field"><span>Budget</span><input value={form.budget} onChange={set('budget')} maxLength={40} /></label>
            <label className="field">
              <span>Reminder email</span>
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
          <p className="muted small">Deletes everyone's wishlists, chats and matches for good. Type the event name to confirm.</p>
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
