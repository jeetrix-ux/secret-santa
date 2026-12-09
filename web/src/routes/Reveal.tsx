import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { call, type RevealResponse } from '../api'
import { ErrorNote, Loading, prettyDateTime, Shell, useLoad } from '../ui'

export default function Reveal() {
  const { eventId = '' } = useParams()
  const { data, error, loading } = useLoad(() => call<RevealResponse>('reveal', { eventId }), [eventId])
  const [shown, setShown] = useState(0)

  if (loading && !data) return <Shell><Loading /></Shell>
  if (!data) return <Shell><ErrorNote error={error} /></Shell>

  if (data.locked) {
    return (
      <Shell>
        <section style={{ margin: '40px 0 20px' }}>
          <h1>{data.name}</h1>
          <p className="lede">
            {data.status === 'draft'
              ? "Names haven't even been drawn yet."
              : `The reveal opens ${prettyDateTime(data.revealAt!)}. No peeking.`}
          </p>
        </section>
      </Shell>
    )
  }

  const chain = data.chain ?? []
  const all = shown >= chain.length
  return (
    <Shell>
      <section style={{ margin: '30px 0 22px' }}>
        <h1>The reveal</h1>
        <p className="lede">
          {data.name}: {data.boughtCount} of {data.groupSize} Santas came through. Read it out one at a time, or show the lot.
        </p>
        <div className="row" style={{ marginTop: 18 }}>
          <button className="btn" onClick={() => setShown((s) => s + 1)} disabled={all}>
            {shown === 0 ? 'Reveal the first Santa' : all ? 'Everyone is revealed' : 'Reveal the next Santa'}
          </button>
          {!all && <button className="btn paper" onClick={() => setShown(chain.length)}>Show everyone</button>}
        </div>
      </section>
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
    </Shell>
  )
}
