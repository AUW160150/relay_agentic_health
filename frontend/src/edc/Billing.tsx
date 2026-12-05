// Invoice impact: what a casebook change does to what gets billed, and who has to check each line.
// The numbers come from fixed rules on the server (backend/relay/billing.py); the rate card is synthetic.
import { Fragment, useState } from 'react'
import { api, refresh, toast, useStore } from '../store'
import { PH, PageLink } from './Shared'

export const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
const ROLE = { site: 'Site', cro: 'CRO', sponsor: 'Sponsor' } as const
type RoleKey = keyof typeof ROLE

async function confirmLines(ids: string[]) {
  try { await api('/api/billing/check', { body: { line_ids: ids } }); await refresh() } catch (e: any) { toast(e.message) }
}

function Checks({ line, open }: { line: any; open: boolean }) {
  return (
    <div className="checks">
      {line.checks.map((c: any) => c.done
        ? <span key={c.role} className="ck done" title={`${c.duty}: ${c.done.by}, ledger #${c.done.seq}`}>✓ {ROLE[c.role as RoleKey]}</span>
        : c.mine && open
          ? <button key={c.role} className="ck mine" data-agent-id={`billing-confirm-${line.id}`} title={c.duty} onClick={() => confirmLines([line.id])}>Confirm</button>
          : <span key={c.role} className={`ck ${c.mine ? 'you' : ''}`} title={`${c.duty}: ${c.who}`}>{ROLE[c.role as RoleKey]}</span>)}
    </div>
  )
}

function Drivers({ line }: { line: any }) {
  const d = line.drivers as any[]
  if (!d.length) return <span className="muted">Rollout scope</span>
  const src = d.find(x => x.page)
  const names = [...new Set(d.map(x => x.target))]
  return <>{names.slice(0, 3).join(', ')}{names.length > 3 && ` +${names.length - 3}`}{src && <> · <PageLink page={src.page} quote={src.quote} /></>}</>
}

export function Billing() {
  const snap = useStore(s => s.snap)
  const b = snap.billing
  const role = snap.user.role as RoleKey
  const [openRow, setOpenRow] = useState<string | null>(null)
  if (!b) return (
    <>
      <PH title="Invoice Impact" sub="What the amendment changes in what gets billed, and who checks each line." />
      <div className="note">Nothing yet. This fills in once the amendment has been read and planned.</div>
    </>
  )
  const opts = Object.entries(b.by_option) as [string, any][]
  const max = Math.max(...opts.map(([, v]) => v.total))
  const state = b.final ? `Casebook version 2, signed` : b.open ? `Option ${b.basis}, chosen` : `Option ${b.basis}, projected`
  return (
    <>
      <PH title="Invoice Impact" sub={role === 'site' ? `What the amendment adds to the budget for ${snap.site.id}.` : 'A change to the casebook is a change to what gets billed. Each line goes to the people who have to check it.'}>
        {b.todo.length > 0 && b.open && <button className="btn pri" data-agent-id="billing-confirm-all" onClick={() => confirmLines(b.todo)}>Confirm my {b.todo.length} line{b.todo.length !== 1 && 's'}</button>}
      </PH>

      <div className="tiles">
        <div className="tile big"><small>{state}</small><b>{usd(b.total)}</b><span>added cost</span></div>
        {b.docs.map((d: any) => <div className="tile" key={d.id}><small>{d.title}</small><b>{usd(d.total)}</b><span>{d.flow}</span></div>)}
        <div className={`tile ${b.todo.length && b.open ? 'todo' : ''}`}><small>Yours to check</small><b>{b.open ? b.todo.length : '—'}</b><span>{b.open ? `as ${ROLE[role]}` : 'opens when a design is chosen'}</span></div>
      </div>

      {b.causes.length > 0 && (
        <div className="card"><h2>What drives it<span className="muted">each protocol change and what it adds</span></h2>
          <div className="bd optbars causes">{b.causes.map((c: any) => (
            <div key={c.label}>
              <span><b>{c.label}</b><small>{c.detail}{c.page && <> · <PageLink page={c.page} quote={c.quote} /></>}</small></span>
              <div className="bar2"><i style={{ width: `${(c.amount / b.causes[0].amount) * 100}%` }} /></div><b>{usd(c.amount)}</b>
            </div>))}</div>
        </div>
      )}

      {role !== 'site' && opts.length > 1 && (
        <div className="card"><h2>By design option</h2>
          <div className="bd optbars">{opts.map(([id, v]) => (
            <div key={id} className={id === b.basis ? 'on' : ''}>
              <span>Option {id}</span><div className="bar2"><i style={{ width: `${(v.total / max) * 100}%` }} /></div><b>{usd(v.total)}</b>
            </div>))}</div>
        </div>
      )}

      <div className="card"><h2>Who checks what</h2>
        <table className="v duty">
          <thead><tr><th>Document</th>{(['site', 'cro', 'sponsor'] as RoleKey[]).map(r => <th key={r} className={r === role ? 'mine' : ''}>{ROLE[r]}{r === role && ' · you'}</th>)}</tr></thead>
          <tbody>{b.docs.map((d: any) => (
            <tr key={d.id}><td><b>{d.title}</b><div className="muted">{d.sub}</div></td>
              {(['site', 'cro', 'sponsor'] as RoleKey[]).map(r => { const x = d.duties.find((k: any) => k.role === r); return <td key={r} className={r === role ? 'mine' : ''}>{x ? x.duty : <span className="muted">—</span>}</td> })}
            </tr>))}</tbody>
        </table>
      </div>

      {b.docs.map((d: any) => {
        const lines = b.lines.filter((x: any) => x.doc === d.id)
        return (
          <div className="card" key={d.id}><h2>{d.title}<span className="muted">{d.flow}</span><b className="amt">{usd(d.total)}</b></h2>
            <table className="v lines">
              <thead><tr><th>Line</th><th style={{ width: 210 }}>Driven by</th><th className="r" style={{ width: 110 }}>Amount</th><th style={{ width: 250 }}>Checked by</th></tr></thead>
              <tbody>{lines.map((x: any) => (
                <Fragment key={x.id}>
                  <tr className={x.status === 'checked' ? 'new' : ''}>
                    <td><button className="rowbtn" aria-expanded={openRow === x.id} onClick={() => setOpenRow(openRow === x.id ? null : x.id)}><b>{x.label}</b><div className="muted">{x.note}</div></button></td>
                    <td><Drivers line={x} /></td>
                    <td className="r mono">{usd(x.amount)}</td>
                    <td><Checks line={x} open={b.open} /></td>
                  </tr>
                  {openRow === x.id && <tr className="parts"><td colSpan={4}>
                    {x.parts.map((p: any) => <div key={p.label}><span>{p.label}</span><span className="mono muted">{p.qty} × {usd(p.rate)} per {p.unit}</span><span className="mono">{usd(p.amount)}</span></div>)}
                  </td></tr>}
                </Fragment>))}</tbody>
            </table>
          </div>)
      })}
      <p className="muted">Quantities are calculated from the casebook change and the participants enrolled on {b.today}. Rates are synthetic.</p>
    </>
  )
}
