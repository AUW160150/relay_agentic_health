import type React from 'react'
import { DragEvent, FormEvent, useEffect, useRef, useState } from 'react'
import { api, connect, decide, get, login, logout, on, send, set, toast, useStore } from './store'
import { halt, perform } from './agentActions'
import { ENV_WIDTH, performEnv } from './envActions'
import { startVoice, stopVoice } from './voice'
import { AiRecord, Audit, Brand, Chrome, Compare } from './edc/Shared'
import { Amendment, Codelists, Events, Forms, Review, Rules, Schedule, Tests } from './edc/Studio'
import { Changes, Deployment, Rollout, Transition, Versions } from './edc/CroSite'
import { Candidates } from './edc/Candidates'
import { AgentBar, Cursor, Dot, GatePanel, Heard, NextSteps, PdfDialog, ProofRail, ProtocolPage, SayBox, SignDialog } from './overlay/Overlay'

// The orchestrator asks this browser to act; the action layer does it and reports back.
on('act', async m => {
  if (m.action.target === 'env') {                      // the embedded environment on the voice page
    if (!get().env) { set({ env: true }); await new Promise(r => setTimeout(r, 300)) }
    send({ type: 'act_result', id: m.id, ...(await performEnv(m.action)) })
    return
  }
  if (!get().canvas) { set({ canvas: true }); await new Promise(r => setTimeout(r, 80)) }
  const res = await perform(m.action, { shot: !(get().snap?.fixture || get().snap?.demo) })
  send({ type: 'act_result', id: m.id, ...res })
})
on('halt', () => halt())

const PAGES: Record<string, () => React.JSX.Element> = {
  amendment: Amendment, schedule: Schedule, events: Events, forms: Forms, codelists: Codelists, rules: Rules, review: Review, tests: Tests,
  compare: Compare, protocol: ProtocolPage, record: AiRecord, audit: Audit, versions: Versions, deployment: Deployment, rollout: Rollout,
  changes: Changes, transition: Transition, candidates: Candidates,
}

const ROLES = [
  { role: 'sponsor', label: 'Sponsor', sub: 'Data manager' },
  { role: 'cro', label: 'CRO', sub: 'Study manager' },
  { role: 'site', label: 'Site', sub: 'Coordinator' },
] as const
type Role = (typeof ROLES)[number]['role']

// The click-through platform, for anyone who wants to drive each step by hand. Opens at the signed-in role's own page.
const MANUAL = 'https://audit-amendment-demo.onrender.com/'
const manualUrl = (u: { role: Role; site_id?: string }) =>
  MANUAL + '#' + (u.role === 'sponsor' ? 'sponsor/protocol/approve' : u.role === 'cro' ? 'cro/rollout' : `site/changes/${u.site_id ?? ''}`)
const initials = (name: string) => name.split(' ').map(x => x[0]).join('').slice(0, 2)

const CARDS: { role: Role; tag: string; h: string; p: string }[] = [
  { role: 'sponsor', tag: 'Sponsor', h: 'Decide and sign', p: 'The agent reads the amendment and shows what each design costs. You choose, then approve and sign the verified build.' },
  { role: 'cro', tag: 'CRO', h: 'Build and roll out', p: 'The agent enters the chosen design in the casebook, tests it, and after sign-off deploys it to every approved site.' },
  { role: 'site', tag: 'Site', h: 'Run the visits', p: 'See what changes for participants already enrolled at your site, then sign off.' },
]

function Landing() {
  const [info, setInfo] = useState<any>(null)
  const [role, setRole] = useState<Role | null>(location.hash === '#signin' ? 'sponsor' : null)
  const [site, setSite] = useState('')
  const [uid, setUid] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api('/api/accounts').then(i => { setInfo(i); setPw(i.demo_password) }).catch(e => setErr(`The server is not reachable: ${e.message}`)) }, [])
  const accounts = (info?.accounts ?? []) as any[]
  const sites = accounts.filter(a => a.role === 'site')
  const account = role === 'site' ? sites.find(s => s.site_id === site) ?? sites[0] : accounts.find(x => x.role === role)
  useEffect(() => { if (account) { setUid(account.user_id); if (role === 'site' && !site) setSite(account.site_id) } }, [role, site, info])
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null)
    try { await login(uid.trim(), pw) } catch (x: any) { setErr(x.message) } finally { setBusy(false) }
  }
  const modeNote = info?.mode === 'fixture' ? 'Fixture mode: hand-written test data.' : info && !info.has_key ? 'No API key on the server: AI steps will fail.' : null

  if (role) return (
    <div className="land">
      <div className="head"><Brand dark /></div>
      <form className="signin" onSubmit={submit}>
        <button type="button" className="back" onClick={() => setRole(null)}>← Back</button>
        <h2>Sign in</h2>
        <div className="roles" role="radiogroup" aria-label="Role">
          {ROLES.map(r => <button type="button" key={r.role} role="radio" aria-checked={role === r.role} className={role === r.role ? 'on' : ''} onClick={() => setRole(r.role)}><b>{r.label}</b><small>{r.sub}</small></button>)}
        </div>
        {account && <div className="persona"><span className="avatar" aria-hidden>{initials(account.name)}</span><span><b>{account.name}</b><small>{account.title} · {account.org}</small></span></div>}
        {role === 'site' && <label className="sf">Site<select value={site} onChange={e => setSite(e.target.value)}>{sites.map(s => <option key={s.site_id} value={s.site_id}>{s.site_id} · {s.org}</option>)}</select></label>}
        {err && <div className="err" role="alert">{err}</div>}
        <label className="sf">User ID<input value={uid} onChange={e => setUid(e.target.value)} autoComplete="username" required /></label>
        <label className="sf">Password<input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password" required /></label>
        <button className="btn big" disabled={busy || !info}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <div className="w-disc">Demo account, password prefilled.{modeNote && <> <b style={{ color: 'var(--red)' }}>{modeNote}</b></>}</div>
      </form>
      <div className="foot2"><span>Independent concept. Not affiliated with Veeva Systems.</span></div>
    </div>
  )

  return (
    <div className="land">
      <div className="head"><Brand dark /><h1>A protocol amendment, carried from the PDF to a signed EDC build</h1><p>Choose who you are. The agent picks up where the last person left off.</p></div>
      <div className="cards">
        {CARDS.map(c => (
          <button key={c.role} className="rolecard" onClick={() => { setRole(c.role); window.scrollTo(0, 0) }}>
            <span className="tagp">{c.tag}</span>
            <h2>{c.h}</h2>
            <p>{c.p}</p>
            <span className="go">Sign in as {c.tag} →</span>
          </button>
        ))}
      </div>
      <div className="foot2"><span>{info ? `${info.study.nct} · ${info.study.num}` : ' '}</span><span>Independent concept, not affiliated with Veeva Systems</span>{modeNote && <span style={{ color: '#fca5a5' }}>{modeNote}</span>}</div>
    </div>
  )
}

/** One bar for the whole session: who is signed in, where the amendment is in the relay, and the view switch. */
function TopBar() {
  const snap = useStore(s => s.snap)
  const canvas = useStore(s => s.canvas)
  const voice = useStore(s => s.voice)
  const verr = useStore(s => s.voiceError)
  const [menu, setMenu] = useState(false)
  const u = snap.user
  const role = ROLES.find(r => r.role === u.role)!
  // demo accounts: hand the baton to the next person without going back through the sign-in page
  const switchTo = async (r: Role) => {
    const live = (snap.sites as any[]).find(s => s.id === 'CN-108' && s.deployed) ?? (snap.sites as any[]).find(s => s.deployed) ?? snap.sites[0]
    const id = r === 'sponsor' ? 'elena.marsh@sponsor.example' : r === 'cro' ? 'jordan.morgan@cro.example' : `coord.${live.id.toLowerCase()}@site.example`
    setMenu(false); stopVoice(); logout()
    try { await login(id, 'demo') } catch (e: any) { toast(e.message) }
  }
  // Reset clears the study for everyone and takes this person back to the landing page. Signing out first
  // closes the socket, so the server's "reset" broadcast cannot sign this browser back in.
  const reset = async () => {
    setMenu(false)
    if (!confirm('Reset the study to its starting state? This clears the build, the signatures and the audit trail for everyone, and signs you out.')) return
    stopVoice(); logout()
    try { await api('/api/reset', { method: 'POST' }) } catch (e: any) { toast(e.message) }
  }
  return (
    <header className="top" data-no-shot>
      <Brand />
      <ol className="track" aria-label="Where the amendment is">
        {snap.briefing.roles.map((r: any) => (
          <li key={r.role} className={`${r.state} ${r.role === u.role ? 'me' : ''}`} title={r.text}><i>{r.state === 'done' ? '✓' : ''}</i>{r.label}</li>
        ))}
      </ol>
      <span className="sp" />
      {snap.demo && <span className="tag" title="Reading, planning and audit are played back from a recorded live run. Data entry is scripted. No model calls.">Cached demo</span>}
      {snap.fixture && <span className="tag bad" title="Hand-written test data. Nothing here is model output.">Fixture</span>}
      {snap.replaying && <span className="tag" title="Model responses are played back from a recorded live session.">Replay · {snap.replaying}</span>}
      {voice === 'error' && <span className="tag bad" title={verr ?? ''}>Voice unavailable</span>}
      <a className="manual" href={manualUrl(u)} target="_blank" rel="noopener noreferrer" title="Open the full platform in a new tab and work through this step by hand, without the agent.">Manual platform <span aria-hidden>↗</span></a>
      <div className="seg" role="tablist" aria-label="View">
        <button role="tab" aria-selected={!canvas} className={canvas ? '' : 'on'} onClick={() => set({ canvas: false })}>Agent</button>
        <button role="tab" aria-selected={canvas} className={canvas ? 'on' : ''} onClick={() => set({ canvas: true })}>Workspace</button>
      </div>
      <div className="me">
        <button className="me-btn" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label={`Signed in as ${u.name}, ${role.label}`}>
          <span><b>{u.name}</b><small>{role.label} · {u.role === 'site' ? u.site_id : u.title}</small></span>
          <span className={`avatar ${u.role}`} aria-hidden>{initials(u.name)}</span>
        </button>
        {menu && <div className="me-menu" role="menu" onMouseLeave={() => setMenu(false)}>
          {ROLES.filter(r => r.role !== u.role).map(r => <button key={r.role} role="menuitem" onClick={() => switchTo(r.role)}>Switch to {r.label}</button>)}
          <hr />
          <button role="menuitem" onClick={reset}>Reset demo</button>
          <button role="menuitem" onClick={() => { stopVoice(); logout() }}>Sign out</button>
        </div>}
      </div>
    </header>
  )
}

/** The existing RELAY environment, shown beside the orb while the agent works in it. */
function EnvPanel() {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.5)
  useEffect(() => {
    const fit = () => box.current && setScale(box.current.clientWidth / ENV_WIDTH)
    fit()
    const ro = new ResizeObserver(fit)
    if (box.current) ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  return (
    <section className="v-env" aria-label="RELAY environment">
      <header><span className="dots"><i /><i /><i /></span><b>RELAY environment</b><span className="mono">audit-amendment-demo · served from the local clone</span>
        <button className="btn sm" onClick={() => set({ env: false })}>Hide</button></header>
      <div className="vp" ref={box}>
        <iframe id="env-frame" title="RELAY environment" src="/env/index.html" style={{ width: ENV_WIDTH, height: `${100 / scale}%`, transform: `scale(${scale})` }} />
      </div>
    </section>
  )
}

function Presence() {
  const d = useStore(s => s.dot)
  const snap = useStore(s => s.snap)
  const voice = useStore(s => s.voice)
  const question = useStore(s => s.question)
  const env = useStore(s => s.env)
  const [drop, setDrop] = useState(false)
  const canDrop = snap.user.role === 'sponsor' && snap.flow.state === 'intake'
  const onDrop = async (e: DragEvent) => {
    e.preventDefault(); setDrop(false)
    const f = e.dataTransfer.files[0]
    if (!f || !canDrop) return
    const form = new FormData(); form.append('file', f)
    try { await api('/api/amendment/upload', { form }) } catch (x: any) { toast(x.message) }
  }
  const b = snap.briefing
  return (
    <div className={`presence voice ${drop ? 'drop' : ''}`} onDragOver={e => { if (canDrop) { e.preventDefault(); setDrop(true) } }} onDragLeave={() => setDrop(false)} onDrop={onDrop}>
      <div className={`v-stage ${env ? 'with-env' : ''}`}>
      <div className="v-center">
        <Dot onClick={() => (voice === 'on' ? stopVoice() : startVoice())} />
        <div className="statelabel">{{ listening: 'Listening', thinking: 'Thinking', acting: 'Acting', waiting: 'Waiting for you' }[d.state]}</div>
        {!question && <div className="line" role="status" aria-live="polite">{d.caption}</div>}
        <GatePanel />
        {b.task && !question && snap.flow.allowed.length > 0 && d.state === 'waiting' && !['gate_option', 'gate_approve'].includes(snap.flow.state) &&
          <button className="v-do" onClick={() => decide('approve')}>{b.task}</button>}
        <SayBox />
        <NextSteps />
        {canDrop && <div className="hint2">Try “the new protocol came in, update the build”</div>}
      </div>
      {env && <EnvPanel />}
      </div>
      <Heard />
    </div>
  )
}

export default function App() {
  const token = useStore(s => s.token)
  const snap = useStore(s => s.snap)
  const canvas = useStore(s => s.canvas)
  const page = useStore(s => s.page)
  const toastMsg = useStore(s => s.toast)
  useEffect(() => { if (token && !snap) connect() }, [token])
  if (!token) return <Landing />
  if (!snap) return <div className="presence" style={{ height: '100%' }}><div className="hint2">Connecting…</div></div>
  const Page = PAGES[snap.pages.includes(page) ? page : snap.pages[0]]
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <TopBar />
      <div className="shell" style={{ flex: 1 }}>
        {canvas ? (
          <div style={{ flex: 1, minWidth: 0, position: 'relative', display: 'flex' }}>
            <div className="canvas" id="app-canvas"><Chrome><Page /></Chrome></div>
            <div className="dock"><Heard /><GatePanel /><NextSteps /><AgentBar /></div>
          </div>
        ) : <Presence />}
        <ProofRail />
      </div>
      <Cursor />
      <SignDialog />
      <PdfDialog />
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </div>
  )
}
