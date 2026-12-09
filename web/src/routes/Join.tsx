import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { ApiErr, call, type JoinPerson, type JoinResponse } from '../api'
import { clearSession, getSession, setSession } from '../session'
import { ErrorNote, isNotFound, Loading, prettyDate, Shell, useAction, useLoad } from '../ui'
import { ParticipantView } from './Participant'

/** The group link: pick your name + PIN, then your Santa page lives here. */
export default function Join() {
  const { code = '' } = useParams()
  const [session, setSess] = useState(() => getSession(code))
  if (session) {
    return (
      <ParticipantView
        key={session}
        code={code}
        session={session}
        onSignedOut={() => {
          clearSession(code)
          setSess(null)
        }}
      />
    )
  }
  return (
    <Picker
      code={code}
      onIn={(s) => {
        setSession(code, s)
        setSess(s)
      }}
    />
  )
}

function Picker({ code, onIn }: { code: string; onIn: (session: string) => void }) {
  const { data, error, loading, reload } = useLoad(() => call<JoinResponse>('join.get', { code }), [code])
  const [picked, setPicked] = useState<JoinPerson | null>(null)

  if (loading && !data) return <Shell><Loading /></Shell>
  if (isNotFound(error)) {
    return (
      <Shell>
        <div className="sheet" style={{ marginTop: 30 }}>
          <h2>This group link doesn't work</h2>
          <p>Check you copied the whole link from the group chat, or ask the organiser to send it again.</p>
        </div>
      </Shell>
    )
  }
  if (!data) return <Shell><ErrorNote error={error} /></Shell>
  const ev = data.event

  return (
    <Shell>
      <section style={{ margin: '30px 0 22px' }}>
        <h1>{ev.name}</h1>
        <ul className="facts">
          <li><b>{prettyDate(ev.exchangeDate)}</b></li>
          {ev.budget && <li>Budget <b>{ev.budget}</b></li>}
          {ev.location && <li>At <b>{ev.location}</b></li>}
        </ul>
      </section>

      {!picked ? (
        <section className="sheet">
          <h2>Who are you?</h2>
          <p className="muted">Tap your own name. The first time, you set a PIN so nobody else can open your page.</p>
          <div className="names">
            {data.people.map((p) => (
              <button key={p.id} className={`name-chip ${p.joined ? 'joined' : ''}`} onClick={() => setPicked(p)}>
                {p.name}
                <small>{p.joined ? 'joined' : 'tap to join'}</small>
              </button>
            ))}
          </div>
          <p className="muted small" style={{ marginTop: 14, marginBottom: 0 }}>
            Not on the list? Ask the organiser to add you.
          </p>
        </section>
      ) : picked.joined ? (
        <PinForm
          key={picked.id}
          title={`Welcome back, ${picked.name}`}
          intro="Enter your PIN."
          confirm={false}
          submitLabel="Open my page"
          onBack={() => setPicked(null)}
          onSubmit={(pin) => call<{ session: string }>('join.login', { code, participantId: picked.id, pin })}
          onIn={onIn}
          footer="Forgot it? Ask the organiser to reset your PIN, then join again."
        />
      ) : (
        <PinForm
          key={picked.id}
          title={`You're ${picked.name}?`}
          intro={`Pick a 4 to 8 digit PIN. You'll use it with your name to get back in on any phone. Only do this if you really are ${picked.name}.`}
          confirm
          submitLabel={`Join as ${picked.name}`}
          onBack={() => setPicked(null)}
          onSubmit={(pin) => call<{ session: string }>('join.claim', { code, participantId: picked.id, pin })}
          onIn={onIn}
          onConflict={() => {
            setPicked(null)
            reload(true)
          }}
        />
      )}
    </Shell>
  )
}

function PinForm(props: {
  title: string
  intro: string
  confirm: boolean
  submitLabel: string
  footer?: string
  onBack: () => void
  onSubmit: (pin: string) => Promise<{ session: string }>
  onIn: (session: string) => void
  onConflict?: () => void
}) {
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const { busy, error, setError, run } = useAction()
  return (
    <form
      className="sheet"
      onSubmit={async (e) => {
        e.preventDefault()
        if (props.confirm && pin !== pin2) {
          setError(new Error("The two PINs don't match."))
          return
        }
        try {
          const r = await run(async () => {
            try {
              return await props.onSubmit(pin)
            } catch (err) {
              if (err instanceof ApiErr && err.status === 409) props.onConflict?.()
              throw err
            }
          })
          if (r) props.onIn(r.session)
        } finally {
          setPin('')
          setPin2('')
        }
      }}
    >
      <h2>{props.title}</h2>
      <p className="muted">{props.intro}</p>
      <ErrorNote error={error} />
      <div className={props.confirm ? 'grid2' : undefined}>
        <label className="field">
          <span>{props.confirm ? 'New PIN' : 'PIN'}</span>
          <input
            className="pin"
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4,8}"
            minLength={4}
            maxLength={8}
            autoComplete={props.confirm ? 'new-password' : 'current-password'}
            required
            autoFocus
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        {props.confirm && (
          <label className="field">
            <span>Same PIN again</span>
            <input
              className="pin"
              type="password"
              inputMode="numeric"
              pattern="[0-9]{4,8}"
              minLength={4}
              maxLength={8}
              autoComplete="new-password"
              required
              value={pin2}
              onChange={(e) => setPin2(e.target.value.replace(/\D/g, ''))}
            />
          </label>
        )}
      </div>
      <div className="row">
        <button className="btn" disabled={busy}>{busy ? 'Checking…' : props.submitLabel}</button>
        <button type="button" className="btn paper" onClick={props.onBack}>That's not me</button>
      </div>
      {props.footer && <p className="muted small" style={{ marginTop: 14, marginBottom: 0 }}>{props.footer}</p>}
    </form>
  )
}
