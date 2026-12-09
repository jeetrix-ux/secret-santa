import { Link } from 'react-router-dom'
import { Shell } from '../ui'

export interface SavedEvent {
  name: string
  adminToken: string
  createdAt: string
}

export function savedEvents(): SavedEvent[] {
  try {
    return JSON.parse(localStorage.getItem('santa-my-events') ?? '[]')
  } catch {
    return []
  }
}

export function saveEvent(e: SavedEvent) {
  const all = savedEvents()
  const prev = all.find((x) => x.adminToken === e.adminToken)
  const list = all.filter((x) => x.adminToken !== e.adminToken)
  localStorage.setItem('santa-my-events', JSON.stringify([{ ...e, createdAt: prev?.createdAt ?? e.createdAt }, ...list].slice(0, 10)))
}

export default function Home() {
  const mine = savedEvents()
  return (
    <Shell>
      <section className="hero">
        <h1>Secret Santa for the 54 Bikinis</h1>
        <p className="lede">
          Two group chats, one gift exchange. Put everyone's name in, the bot draws the names and emails each person who
          they're buying for. Nobody sees the full list, not even whoever set it up.
        </p>
        <div className="row">
          <Link className="btn" to="/new">Start a Secret Santa</Link>
          <Link className="btn paper" to="/lost">Find my Santa page</Link>
        </div>
      </section>

      {mine.length > 0 && (
        <>
          <h2 className="section-title">Events you organise</h2>
          <div className="sheet">
            <ul className="wishes">
              {mine.map((e) => (
                <li key={e.adminToken} className="wish" style={{ gridTemplateColumns: '1fr auto' }}>
                  <div>
                    <div className="wish-title">{e.name}</div>
                    <div className="wish-meta">Created {new Date(e.createdAt).toLocaleDateString('en-GB')} on this device</div>
                  </div>
                  <Link className="btn small paper" to={`/admin/${e.adminToken}`}>Open</Link>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}

      <h2 className="section-title">How it works</h2>
      <div className="sheet">
        <ol className="how">
          <li>
            <div>
              <b>List the group.</b> Names and emails, plus the date, budget and place. The 54 Bikinis roster is already
              filled in; you just add emails.
            </div>
          </li>
          <li>
            <div>
              <b>Draw the names.</b> Everyone gets an email with the person they're buying for and a private link. The
              draw makes one big loop, so nobody gets themselves and no two people just swap.
            </div>
          </li>
          <li>
            <div>
              <b>Wishlists and questions.</b> Add things you'd like. Your Santa sees them and can ask you questions
              anonymously ("what size?"), and you can answer without knowing who's asking.
            </div>
          </li>
          <li>
            <div>
              <b>Reveal.</b> A reminder goes out a few days before. On the night, the reveal page shows the whole chain of
              who got whom.
            </div>
          </li>
        </ol>
      </div>
    </Shell>
  )
}
