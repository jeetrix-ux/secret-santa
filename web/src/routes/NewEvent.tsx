import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { call } from '../api'
import { ORGANIZER_NAME, ROSTER } from '../roster'
import { ErrorNote, Shell, useAction } from '../ui'
import { saveEvent } from './Home'
import { setSession } from '../session'

interface Row {
  key: number
  name: string
}

let nextKey = 1
const row = (name = ''): Row => ({ key: nextKey++, name })

function defaultDate() {
  const now = new Date()
  const year = now.getMonth() === 11 && now.getDate() > 24 ? now.getFullYear() + 1 : now.getFullYear()
  return `${year}-12-24`
}

/** "2026-12-24" + "20:00" in the viewer's zone -> ISO string. */
function toIso(date: string, time: string) {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = (time || '20:00').split(':').map(Number)
  return new Date(y, m - 1, d, hh, mm).toISOString()
}

export default function NewEvent() {
  const nav = useNavigate()
  const { busy, error, setError, run } = useAction()
  const [name, setName] = useState(`54 Bikinis Secret Santa ${defaultDate().slice(0, 4)}`)
  const [date, setDate] = useState(defaultDate())
  const [revealTime, setRevealTime] = useState('20:00')
  const [budget, setBudget] = useState('₹500')
  const [location, setLocation] = useState('')
  const [message, setMessage] = useState('')
  const [reminderDays, setReminderDays] = useState(3)
  const [me, setMe] = useState({ name: ORGANIZER_NAME, pin: '', pin2: '' })
  const [rows, setRows] = useState<Row[]>(() => [...ROSTER.map((n) => row(n)), row()])

  const filled = rows.filter((r) => r.name.trim())
  const total = filled.length + 1

  const update = (key: number, patch: Partial<Row>) =>
    setRows((rs) => {
      const next = rs.map((r) => (r.key === key ? { ...r, ...patch } : r))
      const last = next[next.length - 1]
      return last.name ? [...next, row()] : next
    })

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (me.pin !== me.pin2) {
      setError(new Error("Your two PINs don't match."))
      return
    }
    const res = await run(() =>
      call<{ eventId: string; adminToken: string; joinCode: string; session: string }>('create', {
        event: { name, exchangeDate: date, revealAt: toIso(date, revealTime), budget, location, message, reminderDays },
        organizer: { name: me.name, pin: me.pin },
        participants: filled.map((r) => r.name),
      }),
    )
    if (res) {
      setSession(res.joinCode, res.session)
      saveEvent({ name, adminToken: res.adminToken, createdAt: new Date().toISOString() })
      nav(`/admin/${res.adminToken}`, { state: { justCreated: true } })
    }
  }

  return (
    <Shell>
      <h1 style={{ margin: '30px 0 8px' }}>New Secret Santa</h1>
      <p className="lede" style={{ marginBottom: 26 }}>
        After this you get a group link to post in the chat. Everyone taps their name and sets a PIN, then you draw.
      </p>
      <form onSubmit={submit} className="stack">
        <section className="sheet">
          <h2>The event</h2>
          <label className="field">
            <span>Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
          </label>
          <div className="grid2">
            <label className="field">
              <span>Gift exchange date</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
            </label>
            <label className="field">
              <span>Reveal who was whose Santa at</span>
              <input type="time" value={revealTime} onChange={(e) => setRevealTime(e.target.value)} required />
              <small>On the exchange date. You can also reveal early from the organiser page.</small>
            </label>
            <label className="field">
              <span>Budget</span>
              <input value={budget} onChange={(e) => setBudget(e.target.value)} maxLength={40} placeholder="₹500" />
            </label>
            <label className="field">
              <span>Reminder</span>
              <select value={reminderDays} onChange={(e) => setReminderDays(Number(e.target.value))}>
                <option value={0}>Don't send one</option>
                {[1, 2, 3, 5, 7].map((d) => (
                  <option key={d} value={d}>
                    {d} day{d > 1 ? 's' : ''} before, to anyone who hasn't bought yet
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            <span>Where (optional)</span>
            <input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} placeholder="Room 3131" />
          </label>
          <label className="field">
            <span>Note for everyone (optional)</span>
            <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={1000} placeholder="No socks. No deodorant. Be creative." />
            <small>Everyone sees it on their page.</small>
          </label>
        </section>

        <section className="sheet">
          <h2>You</h2>
          <p className="muted small">You're in the draw too. Pick a PIN for your own Santa page; you'll use it with your name to get back in.</p>
          <label className="field">
            <span>Your name</span>
            <input value={me.name} onChange={(e) => setMe({ ...me, name: e.target.value })} required maxLength={40} />
          </label>
          <div className="grid2">
            <label className="field">
              <span>Your PIN (4 to 8 digits)</span>
              <input className="pin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" minLength={4} maxLength={8} autoComplete="new-password" required value={me.pin} onChange={(e) => setMe({ ...me, pin: e.target.value.replace(/\D/g, '') })} />
            </label>
            <label className="field">
              <span>Same PIN again</span>
              <input className="pin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" minLength={4} maxLength={8} autoComplete="new-password" required value={me.pin2} onChange={(e) => setMe({ ...me, pin2: e.target.value.replace(/\D/g, '') })} />
            </label>
          </div>
        </section>

        <section className="sheet">
          <div className="sheet-head">
            <h2>Everyone else</h2>
            <span className="muted small">{total} people including you</span>
          </div>
          <p className="muted small">The group is filled in. Remove anyone who isn't playing and add anyone missing. Names must be different from each other.</p>
          <ul className="people names-only">
            {rows.map((r, i) => (
              <li key={r.key}>
                <input
                  aria-label={`Name ${i + 1}`}
                  placeholder="Add a name"
                  value={r.name}
                  maxLength={40}
                  onChange={(e) => update(r.key, { name: e.target.value })}
                />
                {i < rows.length - 1 ? (
                  <button type="button" className="x" aria-label={`Remove ${r.name || 'row'}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                    ×
                  </button>
                ) : (
                  <span />
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className="sheet">
          <ErrorNote error={error} />
          <button className="btn block" disabled={busy}>
            {busy ? 'Setting up…' : `Create event for ${total} people`}
          </button>
        </section>
      </form>
    </Shell>
  )
}
