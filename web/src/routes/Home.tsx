import { Link } from 'react-router-dom'
import { Shell } from '../ui'
import { myEvents } from '../session'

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
  const joined = myEvents()
  return (
    <Shell>
      <section className="hero">
        <h1>Secret Santa for the 54 Bikinis</h1>
        <p className="lede">
          Two group chats, one gift exchange. List everyone, post one link in the chat, and each person taps their name
          and sets a PIN. The site draws the names and puts each match in that person's own inbox. Nobody sees the full
          list, not even whoever set it up.
        </p>
        <div className="row">
          <Link className="btn" to="/new">Start a Secret Santa</Link>
        </div>
      </section>

      {joined.length > 0 && (
        <>
          <h2 className="section-title">Your Secret Santas</h2>
          <div className="sheet">
            <ul className="wishes">
              {joined.map((e) => (
                <li key={e.code} className="wish" style={{ gridTemplateColumns: '1fr auto' }}>
                  <div>
                    <div className="wish-title">{e.eventName}</div>
                    <div className="wish-meta">Signed in as {e.name} on this device</div>
                  </div>
                  <Link className="btn small gold" to={`/join/${e.code}`}>Open</Link>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}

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
              <b>List the group.</b> Names, plus the date, budget and place. The 54 Bikinis roster is already filled in.
            </div>
          </li>
          <li>
            <div>
              <b>Everyone joins.</b> Post the group link. Each person taps their own name and picks a PIN, so nobody else can
              open their page.
            </div>
          </li>
          <li>
            <div>
              <b>Draw the names.</b> Each match lands in that person's inbox on the site. The draw makes one big loop, so
              nobody gets themselves and no two people just swap.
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
              <b>Reveal.</b> Anyone who hasn't bought yet gets an inbox reminder a few days before. On the night, the reveal page shows the whole chain of
              who got whom.
            </div>
          </li>
        </ol>
      </div>
    </Shell>
  )
}
