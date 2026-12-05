// Schedule candidates: what each design does to the visit schedule, and the protocol change behind it.
// Everything here is read from snap.schedule_options, which the server works out by fixed rules.
import { useState } from 'react'
import { decide, set, useStore } from '../store'
import { PH, PageLink, fmtWin } from './Shared'

/** One line for a candidate: how the visit count moves. */
export const schedLine = (c: any) =>
  c.visits_added ? `+${c.visits_added} visit${c.visits_added !== 1 ? 's' : ''} · ${c.events_after} in all` : `No new visits · ${c.events_before} as now`

const open = (s: any) => s?.page && set({ pdf: { page: s.page, quote: s.quote } })

/** Visits along the study-day axis. Every candidate uses the same axis, so the strips compare. */
function Strip({ cand, span }: { cand: any; span: [number, number] }) {
  const dated = cand.events.filter((e: any) => e.day != null)
  const fresh = new Set(cand.new_events)
  const at = (d: number) => `${((d - span[0]) / Math.max(1, span[1] - span[0])) * 100}%`
  return (
    <div className="strip2" role="img" aria-label={`${dated.length} dated visits, ${fresh.size} new`}>
      <div className="axis">
        {dated.map((e: any) => <i key={e.id} className={fresh.has(e.id) ? 'new' : ''} style={{ left: at(e.day) }} title={`${e.label} · Day ${e.day}`} />)}
      </div>
      <div className="ends"><span>Day {span[0]}</span><span>Day {span[1]}</span></div>
    </div>
  )
}

/** Read-only schedule grid for one candidate. New columns and cells link to the protocol page that causes them. */
export function CandidateGrid({ cand, v1 }: { cand: any; v1: any }) {
  const fresh = new Set(cand.new_events)
  const groups = cand.event_groups.map((g: any) => ({ ...g, n: cand.events.filter((e: any) => e.group === g.id).length })).filter((g: any) => g.n)
  const ordered = groups.flatMap((g: any) => cand.events.filter((e: any) => e.group === g.id))
  const src = cand.event_source
  return (
    <div className="schedwrap"><table className="sched">
      <thead>
        <tr><th className="l">Event group</th>{groups.map((g: any) => <th key={g.id} className="l" colSpan={g.n} style={{ textAlign: 'center' }}>{g.label}</th>)}</tr>
        <tr><th className="l">Form</th>{ordered.map((e: any) => <th key={e.id} className={`rot ${fresh.has(e.id) ? 'new' : ''}`}><div><span>{e.label}{e.dynamic && ' ⚡'}</span></div></th>)}</tr>
      </thead>
      <tbody>
        <tr className="meta"><td style={{ textAlign: 'left' }}>Study day</td>{ordered.map((e: any) => <td key={e.id} className={fresh.has(e.id) ? 'new' : ''}>{e.day ?? ''}</td>)}</tr>
        <tr className="meta"><td style={{ textAlign: 'left' }}>Window (days)</td>{ordered.map((e: any) => <td key={e.id} className={src[e.id] ? 'new' : ''}>{fmtWin(e)}</td>)}</tr>
        {Object.keys(src).length > 0 && <tr className="meta"><td style={{ textAlign: 'left' }}>Protocol page</td>{ordered.map((e: any) => <td key={e.id} className={src[e.id] ? 'new' : ''}>{src[e.id]?.page && <a title={src[e.id].change_id ?? ''} onClick={() => open(src[e.id])}>{src[e.id].page}</a>}</td>)}</tr>}
        {cand.forms.map((f: any) => (
          <tr key={f.id}><td className="name nw"><b>{f.id}</b> <span className="muted">{f.label}</span>{f.new && <span className="pill high" style={{ marginLeft: 6 }}>New</span>}</td>
            {ordered.map((e: any) => {
              const on = (cand.schedule[f.id] ?? []).includes(e.id)
              const s = cand.cell_source[`${f.id}@${e.id}`]
              const added = on && !(v1.schedule[f.id] ?? []).includes(e.id)
              return <td key={e.id} className={`c ${added ? 'new' : ''}`}>{on && (s?.page
                ? <button title={`${s.change_id ?? 'Protocol'} · p. ${s.page}`} aria-label={`${f.id} at ${e.id}, new, source page ${s.page}`} onClick={() => open(s)}>✓</button>
                : <button disabled aria-label={`${f.id} at ${e.id}`}>✓</button>)}</td>
            })}</tr>))}
      </tbody></table></div>
  )
}

const few = (xs: string[], n = 3) => (xs.length > n + 1 ? [...xs.slice(0, n), `and ${xs.length - n} more`] : xs)

export function Candidates() {
  const snap = useStore(s => s.snap)
  const so = snap.schedule_options
  const a = snap.amendment
  const opts = (a.options as any[]).filter(o => so?.options[o.id])
  const [sel, setSel] = useState<string | null>(null)
  const canChoose = snap.user.role === 'sponsor' && snap.flow.owner === 'sponsor' && snap.flow.allowed.includes('choose_option')
  if (!so || opts.length === 0) return (
    <>
      <PH title="Schedule Options" sub="What each design candidate does to the visit schedule, and the protocol change behind it." />
      <div className="note">There are no candidates yet. They appear once the amendment has been read and planned.</div>
    </>
  )
  const cur = sel && so.options[sel] ? sel : a.chosen ?? opts.find(o => o.recommended)?.id ?? opts[0].id
  const days = [...snap.v1.events, ...opts.flatMap(o => so.options[o.id].events)].map((e: any) => e.day).filter((d: any) => d != null)
  const span: [number, number] = [Math.min(...days), Math.max(...days)]
  return (
    <>
      <PH title="Schedule Options" sub="What each design candidate does to the visit schedule, and the protocol change behind it. Worked out by fixed rules from each candidate's operations." >
        {a.chosen && <span className="pill solid">Option {a.chosen} chosen</span>}
      </PH>

      <div className="card"><h2>Protocol changes that move the schedule</h2>
        {so.drivers.length === 0 ? <div className="bd muted">None of the protocol changes moves the visit schedule in any candidate.</div> : (
          <table className="v drivers"><thead><tr><th>Protocol change</th><th>Source</th>{opts.map(o => <th key={o.id} className={o.id === cur ? 'cur' : ''}>Option {o.id}</th>)}</tr></thead>
            <tbody>{so.drivers.map((d: any) => (
              <tr key={d.id}>
                <td><b>{d.id}</b> {d.summary}<div className="muted">{d.section}</div></td>
                <td className="nw"><PageLink page={d.page} quote={d.quote} />{d.cited && <div className="ok-t">✓ quote found</div>}</td>
                {opts.map(o => {
                  const x = d.by_option[o.id]
                  return <td key={o.id} className={o.id === cur ? 'cur' : ''}>
                    {x.schedule.length ? <ul>{few(x.schedule).map((t: string) => <li key={t}>{t}</li>)}</ul> : <span className="pill gray">Schedule unchanged</span>}
                    {x.other.length > 0 && <div className="muted">{few(x.other, 2).join(' · ')}</div>}
                    {!x.schedule.length && !x.other.length && <div className="muted">Not built in this option</div>}
                  </td>
                })}
              </tr>))}</tbody></table>
        )}
      </div>

      <div className="card"><h2>Candidates <span className="muted">same study-day axis · filled marks are new visits</span></h2><div className="bd">
        <div className="opts cands">{opts.map(o => {
          const c = so.options[o.id]
          return (
            <div key={o.id} className={`opt ${o.id === cur ? 'rec' : ''}`}>
              <b>Option {o.id}: {o.name}</b> {o.recommended && <span className="pill blue">Recommended</span>} {a.chosen === o.id && <span className="pill solid">Chosen</span>}
              <p>{o.summary}</p>
              <Strip cand={c} span={span} />
              <div className="facts">
                <span><b>{c.counts.visits_added ? `+${c.counts.visits_added}` : '0'}</b> new visits</span>
                <span><b>{c.counts.events_after}</b> visits in all</span>
                <span><b>{c.counts.cells_added ? `+${c.counts.cells_added}` : '0'}</b> form collections</span>
                <span><b>{c.counts.forms_added ? `+${c.counts.forms_added}` : '0'}</b> new forms</span>
              </div>
              <div className="bar" style={{ margin: '10px 0 0' }}>
                <button className="btn sm" aria-pressed={o.id === cur} onClick={() => setSel(o.id)}>{o.id === cur ? 'Showing below' : 'Preview schedule'}</button>
                {canChoose && <button className="btn sm pri" onClick={() => decide('choose_option', o.id)}>Choose option {o.id}</button>}
              </div>
            </div>)
        })}</div>
      </div></div>

      <div className="card"><h2>Schedule under option {cur} <span className="muted">green is new · click a green tick or page number to open the protocol source</span></h2>
        <CandidateGrid cand={so.options[cur]} v1={snap.v1} />
      </div>
    </>
  )
}
