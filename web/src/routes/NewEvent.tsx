import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { call, IS_LOCAL } from '../api'
import { ORGANIZER_NAME, ROSTER } from '../roster'
import { ErrorNote, Shell, useAction } from '../ui'
import { saveEvent } from './Home'

interface Row {
  key: number
  name: string
  email: string
}

let nextKey = 1
const row = (name = '', email = ''): Row => ({ key: nextKey++, name, email })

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
  const [passcode, setPasscode] = useState(IS_LOCAL ? 'hohoho' : '')
  const [name, setName] = useState(`54 Bikinis Secret Santa ${defaultDate().slice(0, 4)}`)
  const [date, setDate] = useState(defaultDate())
  const [revealTime, setRevealTime] = useState('20:00')
  const [budget, setBudget] = useState('₹500')
  const [location, setLocation] = useState('')
  const [message, setMessage] = useState('')
  const [reminderDays, setReminderDays] = useState(3)
  const [me, setMe] = useState({ name: ORGANIZER_NAME, email: '' })
  const [rows, setRows] = useState<Row[]>(() => [...ROSTER.map((n) => row(n)), row()])

  const filled = rows.filter((r) => r.name.trim() || r.email.trim())
  const missingEmail = filled.filter((r) => r.name.trim() && !r.email.trim())
  const total = filled.length + 1

  const update = (key: number, patch: Partial<Row>) =>
    setRows((rs) => {
      const next = rs.map((r) => (r.key === key ? { ...r, ...patch } : r))
      const last = next[next.length - 1]
      return last.name || last.email ? [...next, row()] : next
    })

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (missingEmail.length) {
      setError(new Error(`Add an email for ${missingEmail.map((r) => r.name).join(', ')}, or remove them.`))
      return
    }
    const res = await run(() =>
      call<{ eventId: string; adminToken: string }>('create', {
        passcode,
        event: { name, exchangeDate: date, revealAt: toIso(date, revealTime), budget, location, message, reminderDays },
        organizer: me,
        participants: filled.map(({ name, email }) => ({ name, email })),
      }),
    )
    if (res) {
      saveEvent({ name, adminToken: res.adminToken, createdAt: new Date().toISOString() })
      nav(`/admin/${res.adminToken}`, { state: { justCreated: true } })
    }
  }

  return (
    <Shell>
      <h1 style={{ margin: '30px 0 8px' }}>New Secret Santa</h1>
      <p className="lede" style={{ marginBottom: 26 }}>
        Nothing is sent yet. After this you get an organiser page where you send invites and draw the names.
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
              <span>Reminder email</span>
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
            <small>Goes in every email.</small>
          </label>
        </section>

        <section className="sheet">
          <h2>You</h2>
          <p className="muted small">You're in the draw too. Your organiser link goes to this email.</p>
          <div className="grid2">
            <label className="field">
              <span>Your name</span>
              <input value={me.name} onChange={(e) => setMe({ ...me, name: e.target.value })} required maxLength={40} />
            </label>
            <label className="field">
              <span>Your email</span>
              <input type="email" value={me.email} onChange={(e) => setMe({ ...me, email: e.target.value })} required autoComplete="email" />
            </label>
          </div>
        </section>

        <section className="sheet">
          <div className="sheet-head">
            <h2>Everyone else</h2>
            <span className="muted small">{total} people including you</span>
          </div>
          <p className="muted small">The group is filled in. Add each person's email, and remove anyone who isn't playing.</p>
          <ul className="people">
            {rows.map((r, i) => (
              <li key={r.key}>
                <input
                  aria-label={`Name ${i + 1}`}
                  placeholder="Name"
                  value={r.name}
                  maxLength={40}
                  onChange={(e) => update(r.key, { name: e.target.value })}
                />
                <input
                  type="email"
                  aria-label={`Email for ${r.name || `person ${i + 1}`}`}
                  placeholder="email@example.com"
                  value={r.email}
                  onChange={(e) => update(r.key, { email: e.target.value })}
                  style={missingEmail.includes(r) && error ? { borderColor: 'var(--red)' } : undefined}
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
          {!IS_LOCAL && (
            <label className="field">
              <span>Organiser passcode</span>
              <input type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required autoComplete="off" />
              <small>Stops strangers using the bot to send email. Ask Jeet.</small>
            </label>
          )}
          <ErrorNote error={error} />
          <button className="btn block" disabled={busy}>
            {busy ? 'Setting up…' : `Create event for ${total} people`}
          </button>
        </section>
      </form>
    </Shell>
  )
}
