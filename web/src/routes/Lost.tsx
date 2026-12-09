import { useState } from 'react'
import { call } from '../api'
import { ErrorNote, Shell, useAction } from '../ui'

export default function Lost() {
  const [email, setEmail] = useState('')
  const [done, setDone] = useState(false)
  const { busy, error, run } = useAction()
  return (
    <Shell>
      <h1 style={{ margin: '30px 0 18px' }}>Lost your link?</h1>
      <div className="sheet">
        {done ? (
          <div className="notice good" role="status">
            If <b>{email}</b> is in a Secret Santa, its links are on their way. Check spam too. If nothing arrives, ask the
            organiser to check your email address.
          </div>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              const r = await run(() => call('lost', { email }))
              if (r) setDone(true)
            }}
          >
            <p>Enter the email the organiser used for you and the bot will send your links again. Organisers get their organiser link too.</p>
            <ErrorNote error={error} />
            <label className="field">
              <span>Your email</span>
              <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Email me my links'}</button>
          </form>
        )}
      </div>
    </Shell>
  )
}
