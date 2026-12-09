import { useEffect, useMemo, useRef, useState } from 'react'
import { initialData, weeks } from './data'
import { formatDate, hasOutstandingDependency, isOverdue, metrics, milestoneHealth, tasksToCsv, todayIso } from './logic'
import type { AppData, Decision, Health, Risk, Task, TaskStatus, ViewId } from './types'

const STORAGE_KEY = 'hiring-transformation-pm-command-center-v1'
const PHASE_1_STARTER_IDS = new Set(['T-001', 'T-002', 'T-003', 'T-004', 'T-005', 'T-006', 'T-007', 'T-008', 'T-009'])
const views: { id: ViewId; label: string }[] = [
  { id: 'command', label: 'Command Center' },
  { id: 'timeline', label: 'Master Timeline' },
  { id: 'weekly', label: 'Weekly Execution' },
  { id: 'tasks', label: 'Task Register' },
  { id: 'decisions', label: 'Decisions & Dependencies' },
  { id: 'risks', label: 'Risks & Mitigations' },
  { id: 'workstreams', label: 'Workstreams' },
]
const statuses: TaskStatus[] = ['Not verified', 'Not started', 'In progress', 'Blocked', 'Done', 'Deferred']

function cloneInitial(): AppData {
  return JSON.parse(JSON.stringify(initialData)) as AppData
}

function migratePhase1(raw: Record<string, unknown>): AppData {
  const previousTasks = Array.isArray(raw.tasks) ? raw.tasks as Task[] : []
  const userTasks = previousTasks.filter(task => !PHASE_1_STARTER_IDS.has(task.id))
  const previousPreferences = raw.preferences as AppData['preferences'] | undefined
  const previousMilestones = Array.isArray(raw.milestones) ? raw.milestones as AppData['milestones'] : []
  const previousRisks = Array.isArray(raw.risks) ? raw.risks as Risk[] : []
  const next = cloneInitial()
  const priorCoverage = previousMilestones.find(milestone => milestone.id === 'M05')?.actualValue
  return {
    ...next,
    tasks: [...next.tasks, ...userTasks],
    milestones: next.milestones.map(milestone => milestone.id === 'M05' && priorCoverage != null ? { ...milestone, actualValue: priorCoverage } : milestone),
    risks: next.risks.map(risk => {
      const previous = previousRisks.find(item => item.id === risk.id)
      return previous ? { ...risk, mitigation: previous.mitigation, owner: previous.owner, status: previous.status, archived: previous.archived } : risk
    }),
    preferences: previousPreferences ? {
      ...next.preferences,
      selectedWeek: Number.isInteger(previousPreferences.selectedWeek) && previousPreferences.selectedWeek >= 0 && previousPreferences.selectedWeek < weeks.length ? previousPreferences.selectedWeek : next.preferences.selectedWeek,
      workstreamFilter: next.workstreams.some(workstream => workstream.id === previousPreferences.workstreamFilter) ? previousPreferences.workstreamFilter : 'all',
    } : next.preferences,
  }
}

function loadData(): { data: AppData; persistent: boolean; message?: string } {
  try {
    const probe = '__pm_storage_probe__'
    localStorage.setItem(probe, '1')
    localStorage.removeItem(probe)
    const saved = localStorage.getItem(STORAGE_KEY)
    if (!saved) return { data: cloneInitial(), persistent: true }
    const parsed = JSON.parse(saved) as Record<string, unknown>
    if (!Array.isArray(parsed.tasks)) throw new Error('Unsupported backup')
    if (parsed.version === 1) {
      const backupKey = `${STORAGE_KEY}-phase1-backup`
      if (!localStorage.getItem(backupKey)) localStorage.setItem(backupKey, saved)
      return { data: migratePhase1(parsed), persistent: true, message: 'Phase 1 data was backed up locally. Production records are ready; user-created tasks and preferences were preserved.' }
    }
    if (parsed.version !== 2) throw new Error('Unsupported backup')
    return { data: parsed as unknown as AppData, persistent: true }
  } catch {
    return { data: cloneInitial(), persistent: false, message: 'Browser storage is unavailable. Changes are session-only.' }
  }
}

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}

function StatusPill({ value }: { value: string }) {
  return <span className={`pill pill-${value.toLowerCase().replaceAll(' ', '-')}`}><span className="pill-dot" />{value}</span>
}

function Confidence({ value }: { value: string }) {
  return <span className={`confidence ${value === 'Proposed' ? 'proposed' : ''}`}>{value}</span>
}

function Section({ title, eyebrow, action, children, className = '' }: { title: string; eyebrow?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={`panel ${className}`}>
    <header className="section-head"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2></div>{action}</header>
    {children}
  </section>
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>
}

function CommandCenter({ data, openTask, setView }: { data: AppData; openTask: (task: Task) => void; setView: (v: ViewId) => void }) {
  const m = metrics(data)
  const nextMilestone = [...data.milestones].filter(x => x.date >= todayIso()).sort((a, b) => a.date.localeCompare(b.date))[0]
  const focus = data.tasks.filter(t => !t.archived && t.status !== 'Done' && t.status !== 'Deferred' && (
    isOverdue(t) || (t.priority === 'P0' && (new Date(t.dueDate).getTime() - new Date(todayIso()).getTime()) / 86400000 <= 7) ||
    (t.status === 'Blocked' && t.priority === 'P0') || t.dueDate === todayIso()
  )).slice(0, 5)
  const openDecisions = data.decisions.filter(d => !['Resolved', 'Deferred'].includes(d.status)).slice(0, 4)
  const unresolvedRisks = data.risks.filter(r => !r.archived && r.status !== 'Resolved' && ['High', 'Critical'].includes(r.severity))
  const kpis = [
    ['Total responsibilities', String(m.total), `${m.unverified} not verified`, 'blue'],
    ['Completed responsibilities', String(m.done), m.unverified ? 'Review required' : 'Statuses reviewed', 'teal'],
    ['Overall completion', `${m.completion}%`, `${m.done} of ${m.total} active · includes unverified`, 'purple'],
    ['Reviewed completion', m.reviewedCompletion == null ? 'Unverified' : `${m.reviewedCompletion}%`, `${m.reviewed} reviewed · ${m.unverified} unverified`, 'teal'],
    ['Critical-path outstanding', String(m.critical), 'P0 responsibilities', 'amber'],
    ['Overdue actions', String(m.overdue), 'Incomplete past due', 'red'],
    ['Blocked actions', String(m.blocked), 'Explicitly blocked', 'red'],
    ['Next critical milestone', nextMilestone ? formatDate(nextMilestone.date).replace(', 2026', '').replace(', 2027', '') : 'None', nextMilestone?.title ?? 'No upcoming milestone', 'blue'],
    ['Target go-live', 'Jan 11', 'Agreed target · 2027', 'green'],
  ]
  return <div className="page-stack">
    <div className="page-intro"><div><span className="eyebrow">Personal execution workspace</span><h1>Command Center</h1><p>TA-led execution with OTA program orchestration. Complements Monday.com and the Activation Dashboard.</p></div><div className="as-of">Planning horizon<br/><strong>Dec 7, 2026 – Jan 31, 2027</strong></div></div>
    <div className="kpi-grid">{kpis.map(([label, value, note, color]) => <div className={`kpi ${color}`} key={label}><span className="kpi-label">{label}</span><strong>{value}</strong><small>{note}</small></div>)}</div>
    <Section title="Master Timeline" eyebrow="Major milestones" action={<button className="link-button" onClick={() => setView('timeline')}>View roadmap →</button>}>
      <div className="milestone-strip">{data.milestones.map((item, i) => <button className="milestone-item" key={item.id} onClick={() => setView('timeline')}><span className="milestone-node">{i + 1}</span><span><b>{formatDate(item.date).replace(', 2026', '').replace(', 2027', '')}</b><small>{item.title}</small><Confidence value={item.confidence} /></span></button>)}</div>
    </Section>
    <div className="dashboard-grid">
      <Section title="Focus Today" eyebrow={`${focus.length} priority items`} className="span-2">
        <div className="list">{focus.length ? focus.map(t => <button className="task-row" key={t.id} onClick={() => openTask(t)}><span className={`priority ${t.priority}`}>{t.priority}</span><span className="task-main"><b>{t.title}</b><small>{t.id} · {data.workstreams.find(w => w.id === t.workstreamId)?.name}</small></span><span className="task-flags">{isOverdue(t) && <em className="flag danger">Overdue</em>}{hasOutstandingDependency(t, data.tasks) && <em className="flag warning">Dependency</em>}<StatusPill value={t.status} /></span></button>) : <Empty>No items meet the immediate-focus rules.</Empty>}</div>
      </Section>
      <Section title="Decisions Requiring Alignment" eyebrow="Open register" action={<button className="link-button" onClick={() => setView('decisions')}>View all</button>}>
        <div className="compact-list">{openDecisions.map(d => <div key={d.id}><span className="id-badge">{d.id}</span><b>{d.title}</b><small>{d.owner} · {formatDate(d.targetDate)}</small></div>)}</div>
      </Section>
      <Section title="Weekly Progress" eyebrow="Reviewed completion by week" className="span-2">
        <div className="week-bars">{weeks.map((week, i) => {
          const due = data.tasks.filter(t => t.dueDate >= week.start && t.dueDate <= week.end && !t.archived)
          const reviewed = due.filter(t => t.status !== 'Not verified')
          const done = due.filter(t => t.status === 'Done')
          const pct = reviewed.length ? Math.round(done.length / reviewed.length * 100) : 0
          return <div key={week.label}><span>{week.label}</span><div className="bar"><i style={{ width: `${pct}%` }} /></div><small>{reviewed.length ? `${pct}%` : 'Unverified'}</small></div>
        })}</div>
      </Section>
      <Section title="Risks & Blockers" eyebrow="High priority">
        {unresolvedRisks.length ? <div className="compact-list">{unresolvedRisks.map(r => <div key={r.id}><span className="id-badge risk">{r.id}</span><b>{r.description}</b><small>{r.owner} · {r.status}</small></div>)}</div> : <Empty>No unresolved high-priority risks.</Empty>}
      </Section>
      <Section title="Upcoming Milestones" eyebrow="Health is derived" className="full">
        <div className="milestone-table">{data.milestones.map(item => <div key={item.id}><div className="date-box"><b>{new Date(`${item.date}T12:00:00`).toLocaleDateString('en-US', { month: 'short' })}</b><strong>{new Date(`${item.date}T12:00:00`).getDate()}</strong></div><span className="task-main"><b>{item.title}</b><small>{item.dependencyIds.length ? `Depends on ${item.dependencyIds.join(', ')}` : 'No milestone dependency'}</small></span><Confidence value={item.confidence} /><StatusPill value={milestoneHealth(item, data)} /></div>)}</div>
      </Section>
    </div>
  </div>
}

function Timeline({ data, setData, openTask }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; openTask: (t: Task) => void }) {
  const lanes = data.workstreams.map(ws => ({ ...ws, tasks: data.tasks.filter(t => t.workstreamId === ws.id && !t.archived) }))
  const left = (date: string) => Math.max(0, Math.min(100, ((new Date(date).getTime() - new Date('2026-12-07').getTime()) / (55 * 86400000)) * 100))
  return <div className="page-stack">
    <div className="page-intro"><div><span className="eyebrow">Dec 7, 2026 – Jan 31, 2027</span><h1>Master Timeline</h1><p>Interactive execution roadmap. Dashed markers indicate proposed dates.</p></div><div className="legend"><span><i className="dot agreed"/>Agreed target</span><span><i className="dot proposed"/>Proposed</span><span><i className="dot dependency"/>Dependency</span></div></div>
    <Section title="Workstream roadmap" eyebrow="8 weekly periods">
      <div className="roadmap-wrap"><div className="roadmap">
        <div className="roadmap-head"><div>Workstream</div>{weeks.map(w => <div key={w.label}>{w.label}</div>)}</div>
        {lanes.map(lane => <div className="roadmap-row" style={{ minHeight: `${Math.max(70, lane.tasks.length * 18 + 24)}px` }} key={lane.id}><div className="lane-label"><i style={{ background: lane.color }}/><span><b>{lane.name}</b><small>{lane.owner}</small></span></div><div className="lane-track">
          <div className="week-grid">{weeks.map(w => <span key={w.label}/>)}</div>
          {lane.tasks.map((t, index) => <button key={t.id} onClick={() => openTask(t)} className={`gantt-bar ${t.dateConfidence === 'Proposed' ? 'dashed' : ''}`} style={{ left: `${left(t.startDate || t.dueDate)}%`, width: `${Math.max(3, left(t.dueDate) - left(t.startDate || t.dueDate) + 1.8)}%`, top: `${10 + index * 18}px`, backgroundColor: lane.color }} title={`${t.id}: ${t.title}`}><span>{t.id} · {t.title}</span></button>)}
          {data.milestones.filter(m => m.workstreamIds.includes(lane.id)).map(m => <span key={m.id} className={`milestone-marker ${m.confidence === 'Proposed' ? 'dashed' : ''}`} style={{ left: `${left(m.date)}%` }} title={`${m.id}: ${m.title}`} />)}
        </div></div>)}
      </div></div>
    </Section>
    <Section title="Milestone register" eyebrow="Dates and derived health">
      <div className="cards-row">{data.milestones.map(m => <article className="milestone-card" key={m.id}><div><span className="id-badge">{m.id}</span><Confidence value={m.confidence} /></div><h3>{m.title}</h3><p>{formatDate(m.date)}{m.endDate ? ` – ${formatDate(m.endDate)}` : ''}</p><StatusPill value={milestoneHealth(m, data)} />{m.businessOutcome && <label className="coverage-input">Verified actual coverage<input aria-label="Verified actual requisition coverage percentage" type="number" min="0" max="100" placeholder="Unknown" value={m.actualValue ?? ''} onChange={event => setData(current => ({ ...current, milestones: current.milestones.map(item => item.id === m.id ? { ...item, actualValue: event.target.value === '' ? null : Number(event.target.value) } : item) }))}/><span>%</span></label>}</article>)}</div>
    </Section>
  </div>
}

function Weekly({ data, setData, openTask }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; openTask: (t: Task) => void }) {
  const index = data.preferences.selectedWeek
  const week = weeks[index]
  const due = data.tasks.filter(t => !t.archived && t.dueDate >= week.start && t.dueDate <= week.end)
  const carryover = data.tasks.filter(t => !t.archived && t.dueDate < week.start && !['Done', 'Deferred'].includes(t.status))
  const completed = due.filter(t => t.status === 'Done')
  const decisions = data.decisions.filter(d => d.targetDate >= week.start && d.targetDate <= week.end && d.status !== 'Resolved')
  const toggle = (task: Task) => setData(prev => ({ ...prev, tasks: prev.tasks.map(t => t.id === task.id ? {
    ...t, previousStatus: t.status === 'Done' ? t.previousStatus : t.status,
    status: t.status === 'Done' ? (t.previousStatus ?? 'In progress') : 'Done',
    completionDate: t.status === 'Done' ? null : todayIso(), lastUpdated: todayIso(),
  } : t) }))
  const group = (title: string, tasks: Task[], carry = false) => <div className="weekly-group"><div className="group-title"><h3>{title}</h3><span>{tasks.length}</span></div>{tasks.length ? tasks.map(t => <div className="weekly-task" key={t.id}><input aria-label={`Mark ${t.title} complete`} type="checkbox" checked={t.status === 'Done'} onChange={() => toggle(t)} /><button onClick={() => openTask(t)}><span className={`priority ${t.priority}`}>{t.priority}</span><span className="task-main"><b>{t.title}</b><small>{carry ? `Original due date ${formatDate(t.dueDate)} · ` : ''}{t.owner} · {t.pmRole}</small></span><StatusPill value={t.status} /></button></div>) : <Empty>No tasks in this section.</Empty>}</div>
  return <div className="page-stack">
    <div className="page-intro weekly-intro"><div><span className="eyebrow">Weekly execution</span><h1>{week.label}, {week.start.startsWith('2026') ? '2026' : '2027'}</h1><p>{week.objective}</p></div><div className="week-nav"><button disabled={index === 0} onClick={() => setData(d => ({ ...d, preferences: { ...d.preferences, selectedWeek: index - 1 } }))}>← Previous</button><select aria-label="Selected week" value={index} onChange={e => setData(d => ({ ...d, preferences: { ...d.preferences, selectedWeek: Number(e.target.value) } }))}>{weeks.map((w, i) => <option value={i} key={w.label}>{w.label}</option>)}</select><button disabled={index === 7} onClick={() => setData(d => ({ ...d, preferences: { ...d.preferences, selectedWeek: index + 1 } }))}>Next →</button></div></div>
    <div className="weekly-summary"><div><span>Critical priorities</span><b>{due.filter(t => t.priority === 'P0').length}</b></div><div><span>Due this week</span><b>{due.length}</b></div><div><span>Carryover</span><b>{carryover.length}</b></div><div><span>Decisions required</span><b>{decisions.length}</b></div><div><span>Completed</span><b>{completed.length}</b></div></div>
    <div className="weekly-layout"><Section title="Critical priorities" eyebrow="P0 · Critical path">{group('P0 responsibilities', due.filter(t => t.priority === 'P0'))}</Section><Section title="Carryover" eyebrow="Original records · no duplicates">{group('Incomplete from prior weeks', carryover, true)}</Section><Section title="This week" eyebrow="P1–P3 execution">{group('Due this week', due.filter(t => t.priority !== 'P0'))}</Section><Section title="Decisions required" eyebrow="Alignment needed"><div className="compact-list">{decisions.length ? decisions.map(d => <div key={d.id}><span className="id-badge">{d.id}</span><b>{d.title}</b><small>{d.owner} · {formatDate(d.targetDate)}</small></div>) : <Empty>No decisions target this week.</Empty>}</div></Section></div>
  </div>
}

function TaskRegister({ data, openTask, archiveTask, addTask }: { data: AppData; openTask: (t: Task) => void; archiveTask: (t: Task) => void; addTask: () => void }) {
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [role, setRole] = useState('all')
  const [workstream, setWorkstream] = useState('all')
  const [sort, setSort] = useState('priority')
  const priorityOrder = { P0: 0, P1: 1, P2: 2, P3: 3 }
  const filtered = data.tasks.filter(t => !t.archived && (workstream === 'all' || t.workstreamId === workstream) && (status === 'all' || t.status === status) && (role === 'all' || t.pmRole === role) && `${t.id} ${t.title} ${t.description} ${t.owner}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => sort === 'priority' ? priorityOrder[a.priority] - priorityOrder[b.priority] : a.dueDate.localeCompare(b.dueDate))
  return <div className="page-stack">
    <div className="page-intro"><div><span className="eyebrow">Single source of personal execution data</span><h1>Master Task Register</h1><p>{filtered.length} active responsibilities shown · {data.tasks.filter(t => t.archived).length} archived</p></div><button className="primary" onClick={addTask}>+ Add task</button></div>
    <div className="filterbar"><label className="search"><span>Search</span><input aria-label="Search task register" value={search} onChange={e => setSearch(e.target.value)} placeholder="ID, title, owner..." /></label><label>Workstream<select value={workstream} onChange={e => setWorkstream(e.target.value)}><option value="all">All workstreams</option>{data.workstreams.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label><label>Status<select value={status} onChange={e => setStatus(e.target.value)}><option value="all">All statuses</option>{statuses.map(s => <option key={s}>{s}</option>)}</select></label><label>PM role<select value={role} onChange={e => setRole(e.target.value)}><option value="all">All roles</option><option>Own</option><option>Facilitate</option><option>Monitor</option></select></label><label>Sort<select value={sort} onChange={e => setSort(e.target.value)}><option value="priority">Priority</option><option value="due">Due date</option></select></label><button className="secondary export-filtered" onClick={() => download('pm-task-register-filtered.csv', tasksToCsv(filtered), 'text/csv')}>Export filtered CSV</button></div>
    <div className="table-panel"><div className="table-scroll"><table><thead><tr><th>ID</th><th>Responsibility</th><th>Workstream</th><th>Priority</th><th>PM role</th><th>Owner</th><th>Due</th><th>Confidence</th><th>Status</th><th aria-label="Actions"/></tr></thead><tbody>{filtered.map(t => <tr key={t.id}><td><button className="table-link" onClick={() => openTask(t)}>{t.id}</button></td><td><button className="title-link" onClick={() => openTask(t)}>{t.title}</button><small>{t.description}</small></td><td>{data.workstreams.find(w => w.id === t.workstreamId)?.name}</td><td><span className={`priority ${t.priority}`}>{t.priority}</span></td><td>{t.pmRole}</td><td>{t.owner}</td><td><span className={isOverdue(t) ? 'overdue' : ''}>{formatDate(t.dueDate)}</span>{hasOutstandingDependency(t, data.tasks) && <small className="dependency-note">Outstanding dependency</small>}</td><td><Confidence value={t.dateConfidence}/></td><td><StatusPill value={t.status}/></td><td><button className="more" onClick={() => archiveTask(t)} aria-label={`Archive ${t.title}`}>Archive</button></td></tr>)}</tbody></table></div></div>
  </div>
}

function DecisionsView({ data, setData }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>> }) {
  const updateDecision = (id: string, status: Decision['status']) => setData(d => ({ ...d, decisions: d.decisions.map(x => x.id === id ? { ...x, status } : x) }))
  const deps = data.tasks.filter(t => t.dependencyIds.length)
  return <div className="page-stack"><div className="page-intro"><div><span className="eyebrow">Alignment register</span><h1>Decisions & Dependencies</h1><p>Separate outstanding prerequisites from explicitly blocked work.</p></div></div>
    <Section title="Decision register" eyebrow={`${data.decisions.filter(d => d.status !== 'Resolved').length} unresolved`}><div className="register-cards">{data.decisions.map(d => <article key={d.id}><div className="card-top"><span className="id-badge">{d.id}</span><select aria-label={`Status for ${d.id}`} value={d.status} onChange={e => updateDecision(d.id, e.target.value as Decision['status'])}><option>Not verified</option><option>Open</option><option>In review</option><option>Resolved</option><option>Deferred</option></select></div><h3>{d.title}</h3><p>{d.context}</p><dl><div><dt>Decision owner</dt><dd>{d.owner}</dd></div><div><dt>Target date</dt><dd>{formatDate(d.targetDate)}<br/><Confidence value={d.dateConfidence}/></dd></div><div><dt>Stakeholders</dt><dd>{d.stakeholders}</dd></div><div><dt>Linked tasks</dt><dd>{d.linkedTaskIds.join(', ')}</dd></div><div className="wide"><dt>Downstream impact</dt><dd>{d.downstreamImpact}</dd></div><div className="wide"><dt>Outcome</dt><dd>{d.outcome || 'Not recorded'}</dd></div></dl></article>)}</div></Section>
    <Section title="Dependency view" eyebrow="Task-to-task prerequisites"><div className="table-scroll"><table><thead><tr><th>Prerequisite task</th><th>Dependent task</th><th>Dependency status</th><th>Accountable owner</th><th>Potential impact</th></tr></thead><tbody>{deps.flatMap(t => t.dependencyIds.map(id => { const before = data.tasks.find(x => x.id === id); return <tr key={`${id}-${t.id}`}><td><b>{id}</b> · {before?.title ?? 'Task not found'}</td><td><b>{t.id}</b> · {t.title}</td><td><StatusPill value={before?.status === 'Done' ? 'Complete' : 'Outstanding'}/></td><td>{t.owner}</td><td>{t.priority === 'P0' ? 'Critical path / milestone timing' : 'Dependent execution timing'}</td></tr> }))}</tbody></table></div></Section>
  </div>
}

function RisksView({ data, setData }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>> }) {
  const update = (id: string, patch: Partial<Risk>) => setData(d => ({ ...d, risks: d.risks.map(r => r.id === id ? { ...r, ...patch } : r) }))
  return <div className="page-stack"><div className="page-intro"><div><span className="eyebrow">Planning risk register</span><h1>Risks & Mitigations</h1><p>These are planning risks, not confirmed incidents.</p></div></div><div className="risk-grid">{data.risks.filter(r => !r.archived).map(r => <article className={`risk-card severity-${r.severity.toLowerCase()}`} key={r.id}><div className="card-top"><span className="id-badge risk">{r.id}</span><StatusPill value={r.severity}/></div><h3>{r.description}</h3><span className="workstream-name">{data.workstreams.find(w => w.id === r.workstreamId)?.name}</span><div className="risk-factors"><span>Probability <b>{r.probability}</b></span><span>Impact <b>{r.impact}</b></span></div><label>Mitigation<textarea value={r.mitigation} onChange={e => update(r.id, { mitigation: e.target.value })}/></label><div className="risk-bottom"><label>Status<select value={r.status} onChange={e => update(r.id, { status: e.target.value as Risk['status'] })}><option>Not verified</option><option>Planning risk</option><option>Monitoring</option><option>Resolved</option></select></label><span><small>Owner</small>{r.owner}</span><span><small>Target</small>{formatDate(r.targetDate)}</span></div><button className="text-danger" onClick={() => { if (confirm(`Archive ${r.id}?`)) update(r.id, { archived: true }) }}>Archive risk</button></article>)}</div></div>
}

function WorkstreamsView({ data, openTask }: { data: AppData; openTask: (t: Task) => void }) {
  const [selected, setSelected] = useState(data.workstreams[0].id)
  const ws = data.workstreams.find(w => w.id === selected)!
  const tasks = data.tasks.filter(t => t.workstreamId === ws.id && !t.archived)
  const reviewed = tasks.filter(t => t.status !== 'Not verified')
  const progress = reviewed.length ? Math.round(tasks.filter(t => t.status === 'Done').length / reviewed.length * 100) : null
  const decisions = data.decisions.filter(d => d.linkedTaskIds.some(id => tasks.some(t => t.id === id)) && d.status !== 'Resolved')
  const risks = data.risks.filter(r => r.workstreamId === ws.id && !r.archived && r.status !== 'Resolved')
  return <div className="page-stack"><div className="page-intro"><div><span className="eyebrow">TA-led delivery · OTA orchestration</span><h1>Workstreams</h1><p>All workstream views derive from the shared task, decision, milestone and risk model.</p></div></div><div className="workstream-tabs">{data.workstreams.map(w => <button key={w.id} className={selected === w.id ? 'active' : ''} onClick={() => setSelected(w.id)}><i style={{ background: w.color }}/>{w.name}</button>)}</div>
    <div className="workstream-hero" style={{ '--ws-color': ws.color } as React.CSSProperties}><div><span className="eyebrow">{ws.shortName}</span><h2>{ws.name}</h2><p>{ws.objective}</p></div><div className="owner-block"><small>Accountable lead</small><b>{ws.owner}</b><small>Supporting stakeholders</small><span>{ws.stakeholders}</span></div><div className="progress-block"><small>Reviewed task progress</small><strong>{progress === null ? 'Unverified' : `${progress}%`}</strong><div className="bar"><i style={{ width: `${progress ?? 0}%` }}/></div><span>{tasks.filter(t => t.status === 'Done').length} done · {tasks.length} total</span></div></div>
    <div className="workstream-grid"><Section title="Responsibilities" eyebrow={`${tasks.length} shared records`} className="span-2"><div className="list">{tasks.map(t => <button className="task-row" key={t.id} onClick={() => openTask(t)}><span className={`priority ${t.priority}`}>{t.priority}</span><span className="task-main"><b>{t.title}</b><small>{t.owner} · PM role: {t.pmRole}</small></span><StatusPill value={t.status}/></button>)}</div></Section><Section title="Key milestones" eyebrow="Linked plan">{data.milestones.filter(m => m.workstreamIds.includes(ws.id)).map(m => <div className="mini-record" key={m.id}><span className="id-badge">{m.id}</span><b>{m.title}</b><small>{formatDate(m.date)} · {m.confidence}</small></div>)}</Section><Section title="Open decisions" eyebrow={`${decisions.length} linked`}>{decisions.map(d => <div className="mini-record" key={d.id}><span className="id-badge">{d.id}</span><b>{d.title}</b><small>{d.owner} · {d.status}</small></div>)}</Section><Section title="Risks & dependencies" eyebrow={`${risks.length} planning risks`}>{risks.map(r => <div className="mini-record" key={r.id}><span className="id-badge risk">{r.id}</span><b>{r.description}</b><small>{r.severity} · {r.status}</small></div>)}</Section></div>
  </div>
}

function TaskDrawer({ task, workstreams, onSave, onClose }: { task: Task; workstreams: AppData['workstreams']; onSave: (task: Task) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(task)
  const patch = (p: Partial<Task>) => setDraft(d => ({ ...d, ...p }))
  const fields: { key: keyof Task; label: string; type?: string }[] = [
    { key: 'title', label: 'Task title' }, { key: 'description', label: 'Description' }, { key: 'owner', label: 'Accountable owner' },
    { key: 'partners', label: 'Supporting partners' }, { key: 'startDate', label: 'Start date', type: 'date' }, { key: 'dueDate', label: 'Due date', type: 'date' },
  ]
  return <div className="drawer-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><aside className="drawer" aria-modal="true" role="dialog" aria-labelledby="task-drawer-title"><header><div><span className="eyebrow">{draft.id}</span><h2 id="task-drawer-title">{task.id ? 'Edit responsibility' : 'Add responsibility'}</h2></div><button onClick={onClose} aria-label="Close task editor">×</button></header><div className="drawer-body">
    {fields.map(f => <label key={f.key}>{f.label}{f.key === 'description' ? <textarea value={String(draft[f.key] ?? '')} onChange={e => patch({ [f.key]: e.target.value })}/> : <input required type={f.type ?? 'text'} value={String(draft[f.key] ?? '')} onChange={e => patch({ [f.key]: e.target.value })}/>}</label>)}
    <div className="form-grid"><label>Workstream<select value={draft.workstreamId} onChange={e => patch({ workstreamId: e.target.value })}>{workstreams.map(w => <option value={w.id} key={w.id}>{w.name}</option>)}</select></label><label>Priority<select value={draft.priority} onChange={e => patch({ priority: e.target.value as Task['priority'] })}><option>P0</option><option>P1</option><option>P2</option><option>P3</option></select></label><label>PM role<select value={draft.pmRole} onChange={e => patch({ pmRole: e.target.value as Task['pmRole'] })}><option>Own</option><option>Facilitate</option><option>Monitor</option></select></label><label>Status<select value={draft.status} onChange={e => patch({ status: e.target.value as TaskStatus })}>{statuses.map(s => <option key={s}>{s}</option>)}</select></label><label>Date confidence<select value={draft.dateConfidence} onChange={e => patch({ dateConfidence: e.target.value as Task['dateConfidence'] })}><option>Agreed target</option><option>Proposed</option><option>To be confirmed</option></select></label></div>
    <label>Definition of done<textarea value={draft.definitionOfDone} onChange={e => patch({ definitionOfDone: e.target.value })}/></label><label>Dependency task IDs <small>Comma-separated stable IDs</small><input value={draft.dependencyIds.join(', ')} onChange={e => patch({ dependencyIds: e.target.value.split(',').map(x => x.trim()).filter(Boolean) })}/></label><label>Notes<textarea value={draft.notes} onChange={e => patch({ notes: e.target.value })}/></label>
  </div><footer><button className="secondary" onClick={onClose}>Cancel</button><button className="primary" onClick={() => onSave({ ...draft, lastUpdated: todayIso(), completionDate: draft.status === 'Done' ? (draft.completionDate ?? todayIso()) : null })}>Save responsibility</button></footer></aside></div>
}

export default function App() {
  const loaded = useMemo(loadData, [])
  const [data, setData] = useState<AppData>(loaded.data)
  const [view, setView] = useState<ViewId>('command')
  const [editing, setEditing] = useState<Task | null>(null)
  const [notice, setNotice] = useState(loaded.message ?? '')
  const importRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!loaded.persistent) return
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)) }
    catch { setNotice('Automatic save failed. Changes remain available for this session only.') }
  }, [data, loaded.persistent])
  const openAdd = () => setEditing({
    id: `T${String(Math.max(0, ...data.tasks.map(t => Number(t.id.replace(/\D/g, '')) || 0)) + 1).padStart(2, '0')}`,
    title: '', description: '', workstreamId: data.workstreams[0].id, priority: 'P1', pmRole: 'Facilitate',
    owner: '', partners: '', startDate: todayIso(), dueDate: todayIso(), dateConfidence: 'To be confirmed',
    status: 'Not verified', definitionOfDone: '', dependencyIds: [], notes: '', lastUpdated: todayIso(), completionDate: null, archived: false,
  })
  const saveTask = (task: Task) => {
    setData(d => {
      const existing = d.tasks.find(item => item.id === task.id)
      const updated = existing && existing.status !== 'Done' && task.status === 'Done'
        ? { ...task, previousStatus: existing.status }
        : task
      return { ...d, tasks: existing ? d.tasks.map(item => item.id === task.id ? updated : item) : [...d.tasks, updated] }
    })
    setEditing(null); setNotice(`${task.id} saved across all views.`)
  }
  const importJson = async (file?: File) => {
    if (!file || !confirm('Importing a backup will replace current local data. Continue?')) return
    try {
      const parsed = JSON.parse(await file.text()) as unknown as Record<string, unknown>
      if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.milestones)) throw new Error()
      if (parsed.version === 1) {
        setData(migratePhase1(parsed))
        setNotice('Phase 1 backup imported and upgraded. Recognized starter records were replaced; user-created tasks were preserved.')
      } else if (parsed.version === 2) {
        setData(parsed as unknown as AppData)
        setNotice('Backup imported successfully.')
      } else throw new Error()
    } catch { setNotice('Import failed. Choose a valid PM Command Center JSON backup.') }
    if (importRef.current) importRef.current.value = ''
  }
  const page = view === 'command' ? <CommandCenter data={data} openTask={setEditing} setView={setView}/>
    : view === 'timeline' ? <Timeline data={data} setData={setData} openTask={setEditing}/>
    : view === 'weekly' ? <Weekly data={data} setData={setData} openTask={setEditing}/>
    : view === 'tasks' ? <TaskRegister data={data} openTask={setEditing} addTask={openAdd} archiveTask={t => { if (confirm(`Archive ${t.id}: ${t.title}?`)) setData(d => ({ ...d, tasks: d.tasks.map(x => x.id === t.id ? { ...x, archived: true, lastUpdated: todayIso() } : x) })) }}/>
    : view === 'decisions' ? <DecisionsView data={data} setData={setData}/>
    : view === 'risks' ? <RisksView data={data} setData={setData}/>
    : <WorkstreamsView data={data} openTask={setEditing}/>
  return <div className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">HT</span><div><b>Hiring Transformation</b><span>PM Command Center</span></div></div><nav aria-label="Primary navigation">{views.map(v => <button key={v.id} className={view === v.id ? 'active' : ''} onClick={() => setView(v.id)}>{v.label}</button>)}</nav><div className="top-actions"><span className={`storage ${loaded.persistent ? 'saved' : 'session'}`}><i/>{loaded.persistent ? 'Local auto-save' : 'Session only'}</span><button className="secondary" onClick={() => download('pm-command-center-backup.json', JSON.stringify(data, null, 2), 'application/json')}>Backup JSON</button><button className="secondary" onClick={() => importRef.current?.click()}>Import</button><input ref={importRef} type="file" accept=".json,application/json" hidden onChange={e => importJson(e.target.files?.[0])}/><button className="primary" onClick={openAdd}>+ Add task</button></div></header>
    <div className="contextbar"><div><span>Today</span><b>{new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</b></div><label><span>Workstream</span><select value={data.preferences.workstreamFilter} onChange={e => setData(d => ({ ...d, preferences: { ...d.preferences, workstreamFilter: e.target.value } }))}><option value="all">All workstreams</option>{data.workstreams.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label><label><span>Selected week</span><select value={data.preferences.selectedWeek} onChange={e => setData(d => ({ ...d, preferences: { ...d.preferences, selectedWeek: Number(e.target.value) } }))}>{weeks.map((w, i) => <option value={i} key={w.label}>{w.label}</option>)}</select></label><div className="context-note"><b>Personal PM workspace</b><span>Monday.com remains shared governance</span></div></div>
    {notice && <div className="notice" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss message">×</button></div>}
    <main>{page}</main>
    {editing && <TaskDrawer task={editing} workstreams={data.workstreams} onSave={saveTask} onClose={() => setEditing(null)}/>}
  </div>
}
