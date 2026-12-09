import { useEffect, useState } from 'react'
import { IS_LOCAL } from '../api'
import { Shell, useToast } from '../ui'
import type { StoredMail } from '../devBackend'

/** Local test mode only: every email the bot "sent", newest first. */
export default function Mailbox() {
  const [mails, setMails] = useState<StoredMail[]>([])
  const [mod, setMod] = useState<typeof import('../devBackend') | null>(null)
  const { toast, toastNode } = useToast()

  useEffect(() => {
    if (!IS_LOCAL) return
    import('../devBackend').then((m) => {
      setMod(m)
      setMails(m.readMailbox())
      const on = () => setMails(m.readMailbox())
      window.addEventListener('santa-mail', on)
      window.addEventListener('storage', on)
    })
  }, [])

  if (!IS_LOCAL) {
    return (
      <Shell>
        <div className="sheet">
          <h2>No test inbox here</h2>
          <p>This site sends real email. Check your inbox (and spam).</p>
        </div>
      </Shell>
    )
  }

  return (
    <Shell wide>
      <div className="row" style={{ margin: '30px 0 18px' }}>
        <h1>Test inbox</h1>
        <span className="spacer" />
        <button className="btn small paper" onClick={() => setMails(mod?.readMailbox() ?? [])}>Refresh</button>
        <button
          className="btn small danger"
          onClick={() => {
            mod?.clearMailbox()
            setMails([])
          }}
        >
          Empty inbox
        </button>
        {mod && (
          <button
            className="btn small gold"
            title="Runs the daily job now: reminders and automatic reveal"
            onClick={async () => {
              const { localCall } = mod
              const r = (await localCall('__cron', {})) as { reminders: number; reveals: number }
              toast(`Daily job ran: ${r.reminders} reminders, ${r.reveals} reveals`)
              setMails(mod.readMailbox())
            }}
          >
            Run daily job
          </button>
        )}
      </div>
      <div className="sheet">
        {mails.length === 0 && <p className="empty">No mail yet. Create an event and the organiser email lands here.</p>}
        {mails.map((m, i) => (
          <details key={i} className="mail">
            <summary>
              {m.subject} <span className="muted small">to {m.to} at {new Date(m.at).toLocaleTimeString()}</span>
            </summary>
            <iframe title={m.subject} sandbox="allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation" srcDoc={m.html.replace('<head>', '<head><base target="_top">').replace('<html>', '<html><head><base target="_top"></head>')} />
          </details>
        ))}
      </div>
      {toastNode}
    </Shell>
  )
}
