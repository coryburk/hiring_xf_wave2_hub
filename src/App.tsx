import { useEffect, useMemo, useRef, useState } from 'react'
import { currentWeekIndex, initialData, weeks } from './data'
import { coveragePercentage, downstreamTasks, formatDate, hasOutstandingDependency, isOverdue, isWaitingOnOthers, metrics, milestoneHealth, milestoneHealthDetails, tasksToCsv, todayIso, toggleTaskCompletion, withTaskStatus, wouldCreateDependencyCycle } from './logic'
import { appendHistory, meaningfulChanges, validateBackup, validateData, type BackupValidation, type IntegrityIssue } from './integrity'
import { STORAGE_KEY, backupFilename, buildBackup, createRecoverySnapshot, deleteRecoverySnapshot, readSnapshots, readStorageMetadata, recordCounts, saveAppData, writeStorageMetadata, type RecoverySnapshot, type StorageMetadata } from './persistence'
import type { AppData, Decision, Risk, Task, TaskStatus, ViewId } from './types'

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

function normalizePhase3Task(task: Task): Task {
  return {
    ...task,
    notes: task.id === 'T01' && task.notes === 'Phase 2 synchronization validation.' ? '' : task.notes,
    nextAction: task.nextAction ?? '',
    followUpDate: task.followUpDate ?? '',
    waitingOn: task.waitingOn ?? '',
    evidenceLink: task.evidenceLink ?? '',
    acceptedOwner: task.acceptedOwner ?? '',
    confirmedCommitmentDate: task.confirmedCommitmentDate ?? '',
  }
}

function migratePhase3(raw: Record<string, unknown>): Record<string, unknown> {
  const tasks = Array.isArray(raw.tasks) ? raw.tasks as Task[] : []
  return { ...raw, version: 3, tasks: tasks.map(normalizePhase3Task) }
}

function migratePhase4(raw: Record<string, unknown>): AppData {
  const seed = cloneInitial()
  const tasks = Array.isArray(raw.tasks) ? (raw.tasks as Task[]).map(normalizePhase3Task) : seed.tasks
  const milestones = Array.isArray(raw.milestones) ? (raw.milestones as AppData['milestones']).map(milestone => ({
    ...milestone,
    manualHealth: milestone.manualHealth ?? '',
    manualHealthExplanation: milestone.manualHealthExplanation ?? '',
  })) : seed.milestones
  const decisions = Array.isArray(raw.decisions) ? (raw.decisions as Decision[]).map(decision => ({
    ...decision,
    options: decision.options ?? '',
    decisionDate: decision.decisionDate ?? '',
    rationale: decision.rationale ?? '',
    nextAction: decision.nextAction ?? '',
  })) : seed.decisions
  const risks = Array.isArray(raw.risks) ? (raw.risks as Risk[]).map(risk => {
    const proposed = seed.risks.find(item => item.id === risk.id)
    return {
      ...risk,
      linkedTaskIds: risk.linkedTaskIds ?? proposed?.linkedTaskIds ?? [],
      linkedMilestoneIds: risk.linkedMilestoneIds ?? proposed?.linkedMilestoneIds ?? [],
      linkageStatus: risk.linkageStatus ?? 'Proposed planning links',
      mitigationActions: risk.mitigationActions ?? '',
      mitigationStatus: risk.mitigationStatus ?? 'Not verified',
      followUpDate: risk.followUpDate ?? '',
      escalationRequired: risk.escalationRequired ?? '',
    }
  }) : seed.risks
  return {
    ...seed,
    ...(raw as Partial<AppData>),
    version: 5,
    tasks,
    milestones,
    decisions,
    risks,
    readiness: (raw.readiness as AppData['readiness'] | undefined) ?? seed.readiness,
    coverage: (raw.coverage as AppData['coverage'] | undefined) ?? seed.coverage,
    history: Array.isArray(raw.history) ? raw.history as AppData['history'] : [],
  }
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
    tasks: [...next.tasks, ...userTasks.map(normalizePhase3Task)],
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
    if (parsed.version === 2) {
      const backupKey = `${STORAGE_KEY}-phase2-backup`
      if (!localStorage.getItem(backupKey)) localStorage.setItem(backupKey, saved)
      return { data: migratePhase4(migratePhase3(parsed)), persistent: true, message: 'A Phase 2 backup was created locally. Daily execution and governance fields were added without changing task statuses or user data.' }
    }
    if (parsed.version === 3) {
      const backupKey = `${STORAGE_KEY}-phase3-backup`
      if (!localStorage.getItem(backupKey)) localStorage.setItem(backupKey, saved)
      return { data: migratePhase4(parsed), persistent: true, message: 'A Phase 3 backup was created locally. Strategic governance fields were added without replacing production records.' }
    }
    if (parsed.version === 4) {
      try { createRecoverySnapshot('Before schema version 5 migration', parsed as unknown as AppData) }
      catch { return { data: migratePhase4(parsed), persistent: true, message: 'Schema upgraded, but browser storage could not create the migration recovery snapshot. Export a JSON backup now.' } }
      return { data: migratePhase4(parsed), persistent: true, message: 'A local recovery snapshot was created before upgrading to schema version 5.' }
    }
    if (parsed.version !== 5) throw new Error('Unsupported backup')
    return { data: migratePhase4(parsed), persistent: true }
  } catch (error) {
    return { data: cloneInitial(), persistent: false, message: error instanceof Error ? `Stored data could not be loaded: ${error.message}. Changes are session-only until resolved.` : 'Browser storage is unavailable. Changes are session-only.' }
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

function CommandCenter({ data, setData, openTask, setView, openTaskView }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; openTask: (task: Task) => void; setView: (v: ViewId) => void; openTaskView: (view: string) => void }) {
  const m = metrics(data)
  const today = todayIso()
  const nearTerm = new Date(`${today}T12:00:00`)
  nearTerm.setDate(nearTerm.getDate() + 7)
  const nearTermEnd = nearTerm.toISOString().slice(0, 10)
  const nextMilestone = [...data.milestones].filter(item => item.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0]
  const focusRank = (task: Task) => {
    if (task.priority === 'P0' && isOverdue(task, today)) return 0
    if (task.priority === 'P0' && task.status === 'Blocked') return 1
    if (task.dueDate === today) return 2
    if (task.priority === 'P0' && task.dueDate > today) return 3
    return 4
  }
  const focusCandidates = data.tasks.filter(task => !task.archived && !['Done', 'Deferred'].includes(task.status) && (
    isOverdue(task, today) || task.status === 'Blocked' || task.dueDate === today || task.priority === 'P0' ||
    Boolean(task.followUpDate && task.followUpDate <= today)
  ))
  const ready = focusCandidates.filter(task => task.status === 'Blocked' || !isWaitingOnOthers(task, data.tasks)).filter(task =>
    isOverdue(task, today) || task.status === 'Blocked' || task.dueDate === today ||
    (task.priority === 'P0' && task.dueDate <= nearTermEnd) || task.followUpDate === today
  ).sort((a, b) => focusRank(a) - focusRank(b) || a.dueDate.localeCompare(b.dueDate))
  const waiting = data.tasks.filter(task => !task.archived && !['Done', 'Deferred', 'Blocked'].includes(task.status) &&
    isWaitingOnOthers(task, data.tasks) && (
      task.dueDate <= nearTermEnd || Boolean(task.followUpDate && task.followUpDate <= nearTermEnd)
    )).sort((a, b) => (a.followUpDate || a.dueDate).localeCompare(b.followUpDate || b.dueDate))
  const upcomingCriticalTasks = data.tasks.filter(task => !task.archived && !['Done', 'Deferred'].includes(task.status) && task.priority === 'P0' && task.dueDate > nearTermEnd).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const upcomingCriticalMilestones = data.milestones.filter(milestone => milestone.date > nearTermEnd).sort((a, b) => a.date.localeCompare(b.date))
  const openDecisions = data.decisions.filter(decision => !['Resolved', 'Deferred'].includes(decision.status)).slice(0, 4)
  const unresolvedRisks = data.risks.filter(risk => !risk.archived && risk.status !== 'Resolved' && ['High', 'Critical'].includes(risk.severity))
  const readiness = data.milestones.find(milestone => milestone.id === 'M03')
  const updateStatus = (id: string, status: TaskStatus) => setData(current => ({ ...current, tasks: current.tasks.map(task => task.id === id ? withTaskStatus(task, status) : task) }))
  const toggle = (id: string) => setData(current => ({ ...current, tasks: current.tasks.map(task => task.id === id ? toggleTaskCompletion(task) : task) }))
  const focusRows = (tasks: Task[], state: 'ready' | 'waiting') => tasks.length ? tasks.map(task => <div className="focus-row" key={task.id}>
    <input aria-label={`Mark ${task.title} complete`} type="checkbox" checked={task.status === 'Done'} onChange={() => toggle(task.id)}/>
    <span className={`priority ${task.priority}`}>{task.priority}</span>
    <button className="focus-title" onClick={() => openTask(task)}><b>{task.title}</b><small>{task.id} · Due {formatDate(task.dueDate)} · {task.pmRole} · {task.owner}{task.nextAction ? ` · Next: ${task.nextAction}` : ''}{task.waitingOn ? ` · Waiting on: ${task.waitingOn}` : ''}</small></button>
    <span className={`action-state ${task.status === 'Blocked' ? 'blocked' : state}`}>{task.status === 'Blocked' ? 'PM intervention' : state === 'waiting' ? 'Waiting on prerequisite' : 'Ready to act'}</span>
    <select aria-label={`Status for ${task.id}`} value={task.status} onChange={event => updateStatus(task.id, event.target.value as TaskStatus)}>{statuses.map(status => <option key={status}>{status}</option>)}</select>
  </div>) : <Empty>No responsibilities in this category.</Empty>
  return <div className="page-stack">
    <div className="page-intro"><div><span className="eyebrow">Personal execution workspace</span><h1>Command Center</h1><p>TA-led execution with OTA program orchestration. Complements Monday.com and the Activation Dashboard.</p></div><div className="as-of">Planning horizon<br/><strong>Dec 7, 2026 – Jan 31, 2027</strong></div></div>
    <div className="kpi-grid">
      <button className="kpi blue" onClick={() => openTaskView('all')}><span className="kpi-label">Responsibilities</span><strong>{m.total}</strong><small>{m.unverified} not verified</small></button>
      <button className="kpi teal" onClick={() => openTaskView('completed')}><span className="kpi-label">Completion</span><strong>{m.done} / {m.total}</strong><small>{m.completion}% overall · {m.reviewedCompletion == null ? 'Unverified' : `${m.reviewedCompletion}% reviewed`}</small></button>
      <button className="kpi amber" onClick={() => openTaskView('critical')}><span className="kpi-label">Critical Path</span><strong>{m.critical}</strong><small>Outstanding P0 responsibilities</small></button>
      <button className="kpi red" onClick={() => openTaskView('overdueBlocked')}><span className="kpi-label">Overdue and Blocked</span><div className="split-kpi"><span><b>{m.overdue}</b><small>Overdue</small></span><span><b>{m.blocked}</b><small>Blocked</small></span></div></button>
      <button className="kpi blue" onClick={() => setView('timeline')}><span className="kpi-label">Next Critical Milestone</span><strong>{nextMilestone ? formatDate(nextMilestone.date).replace(', 2026', '').replace(', 2027', '') : 'None'}</strong><small>{nextMilestone?.title ?? 'No upcoming milestone'} · {nextMilestone ? milestoneHealth(nextMilestone, data) : ''}</small></button>
      <button className="kpi green" onClick={() => setView('timeline')}><span className="kpi-label">Target Go-live</span><strong>Jan 11</strong><small>2027 · readiness dependent · {readiness ? milestoneHealth(readiness, data) : 'Not verified'}</small></button>
    </div>
    <Section title="Master Timeline" eyebrow="Major milestones" action={<button className="link-button" onClick={() => setView('timeline')}>View roadmap →</button>}>
      <div className="milestone-strip">{data.milestones.map((item, i) => <button className="milestone-item" key={item.id} onClick={() => setView('timeline')}><span className="milestone-node">{i + 1}</span><span><b>{formatDate(item.date).replace(', 2026', '').replace(', 2027', '')}</b><small>{item.title}</small><Confidence value={item.confidence} /></span></button>)}</div>
    </Section>
    <div className="dashboard-grid">
      <Section title="Focus Today" eyebrow={`${ready.length + waiting.length} immediate priorities · ${formatDate(today)}`} className="span-2">
        <div className="focus-section"><h3>Ready to Act <span>{ready.length}</span></h3><div className="focus-list">{focusRows(ready, 'ready')}</div></div>
        <div className="focus-section"><h3>Waiting on Dependencies <span>{waiting.length}</span></h3><div className="focus-list">{focusRows(waiting, 'waiting')}</div></div>
        <div className="focus-section"><h3>Upcoming Critical Path <span>{upcomingCriticalTasks.length + upcomingCriticalMilestones.length}</span></h3><div className="upcoming-critical">{upcomingCriticalTasks.map(task => <button key={task.id} onClick={() => openTask(task)}><span className={`priority ${task.priority}`}>{task.priority}</span><span><b>{task.id} · {task.title}</b><small>{formatDate(task.dueDate)} · {task.pmRole} · {task.owner}</small></span><StatusPill value={task.status}/></button>)}{upcomingCriticalMilestones.map(milestone => <button key={milestone.id} onClick={() => setView('timeline')}><span className="id-badge">{milestone.id}</span><span><b>{milestone.title}</b><small>{formatDate(milestone.date)} · {milestone.confidence}</small></span><StatusPill value={milestoneHealth(milestone, data)}/></button>)}</div></div>
      </Section>
      <Section title="Decisions Requiring Alignment" eyebrow="Open register" action={<button className="link-button" onClick={() => setView('decisions')}>View all</button>}>
        <div className="compact-list">{openDecisions.map(decision => <div key={decision.id}><span className="id-badge">{decision.id}</span><b>{decision.title}</b><small>{decision.owner} · {formatDate(decision.targetDate)}</small></div>)}</div>
      </Section>
      <Section title="Weekly Progress" eyebrow="Reviewed completion by week" className="span-2">
        <div className="week-bars">{weeks.map(week => {
          const due = data.tasks.filter(task => task.dueDate >= week.start && task.dueDate <= week.end && !task.archived)
          const reviewed = due.filter(task => task.status !== 'Not verified')
          const done = due.filter(task => task.status === 'Done')
          const pct = reviewed.length ? Math.round(done.length / reviewed.length * 100) : 0
          return <div key={week.label}><span>{week.label}</span><div className="bar"><i style={{ width: `${pct}%` }} /></div><small>{reviewed.length ? `${pct}%` : 'Unverified'}</small></div>
        })}</div>
      </Section>
      <Section title="Risks & Blockers" eyebrow="High priority">
        {unresolvedRisks.length ? <div className="compact-list">{unresolvedRisks.map(risk => <div key={risk.id}><span className="id-badge risk">{risk.id}</span><b>{risk.description}</b><small>{risk.owner} · {risk.status}</small></div>)}</div> : <Empty>No unresolved high-priority risks.</Empty>}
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
      <div className="cards-row milestone-health-cards">{data.milestones.map(milestone => {
        const details = milestoneHealthDetails(milestone, data)
        return <article className="milestone-card" key={milestone.id}><div><span className="id-badge">{milestone.id}</span><Confidence value={milestone.confidence} /></div><h3>{milestone.title}</h3><p>{formatDate(milestone.date)}{milestone.endDate ? ` – ${formatDate(milestone.endDate)}` : ''}</p><div className="health-line"><StatusPill value={details.health}/><small>{details.source}</small></div><p className="health-reason">{details.reason}</p><label className="manual-health">Manual assessment<select value={milestone.manualHealth ?? ''} onChange={event => setData(current => ({ ...current, milestones: current.milestones.map(item => item.id === milestone.id ? { ...item, manualHealth: event.target.value as typeof milestone.manualHealth } : item) }))}><option value="">Use system-derived</option><option>Not verified</option><option>On track</option><option>At risk</option><option>Blocked</option></select></label><label className="manual-health">Required explanation<textarea value={milestone.manualHealthExplanation ?? ''} onChange={event => setData(current => ({ ...current, milestones: current.milestones.map(item => item.id === milestone.id ? { ...item, manualHealthExplanation: event.target.value } : item) }))} placeholder="Required when manual assessment is selected"/></label></article>
      })}</div>
    </Section>
  </div>
}

function Weekly({ data, setData, openTask }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; openTask: (t: Task) => void }) {
  const index = data.preferences.selectedWeek
  const week = weeks[index]
  const [quickFilter, setQuickFilter] = useState('all')
  const [reviewMode, setReviewMode] = useState(false)
  const [copied, setCopied] = useState(false)
  const [meetingWorkstream, setMeetingWorkstream] = useState('all')
  const active = data.tasks.filter(task => !task.archived)
  const due = active.filter(task => task.dueDate >= week.start && task.dueDate <= week.end)
  const carryover = active.filter(task => task.dueDate < week.start && !['Done', 'Deferred'].includes(task.status))
  const ongoing = active.filter(task => task.startDate && task.startDate <= week.end && task.dueDate > week.end && !['Done', 'Deferred'].includes(task.status))
  const nextWeekEnd = weeks[Math.min(index + 1, weeks.length - 1)].end
  const upcomingDependencies = active.filter(task => task.dueDate > week.end && task.dueDate <= nextWeekEnd && hasOutstandingDependency(task, data.tasks) && !['Done', 'Deferred'].includes(task.status))
  const completed = active.filter(task => task.status === 'Done' && Boolean(task.completionDate && task.completionDate >= week.start && task.completionDate <= week.end))
  const decisions = data.decisions.filter(decision => decision.status !== 'Resolved' && (!decision.targetDate || (decision.targetDate >= week.start && decision.targetDate <= week.end)))
  const matchesFilter = (task: Task) => quickFilter === 'all' ||
    (quickFilter === 'own' && task.pmRole === 'Own') ||
    (quickFilter === 'facilitate' && task.pmRole === 'Facilitate') ||
    (quickFilter === 'monitor' && task.pmRole === 'Monitor') ||
    (quickFilter === 'waiting' && isWaitingOnOthers(task, data.tasks)) ||
    (quickFilter === 'completed' && task.status === 'Done')
  const toggle = (task: Task) => setData(current => ({ ...current, tasks: current.tasks.map(item => item.id === task.id ? toggleTaskCompletion(item) : item) }))
  const setStatus = (id: string, status: TaskStatus) => setData(current => ({ ...current, tasks: current.tasks.map(task => task.id === id ? withTaskStatus(task, status) : task) }))
  const group = (title: string, source: Task[], context: string) => {
    const filtered = source.filter(matchesFilter)
    return <div className="weekly-group"><div className="group-title"><h3>{title}</h3><span>{filtered.length}</span></div>{filtered.length ? filtered.map(task => <div className="weekly-task" key={task.id}><input aria-label={`Mark ${task.title} complete`} type="checkbox" checked={task.status === 'Done'} onChange={() => toggle(task)} /><button onClick={() => openTask(task)}><span className={`priority ${task.priority}`}>{task.priority}</span><span className="task-main"><b>{task.title}</b><small>{task.id} · {context} · Due {formatDate(task.dueDate)} · {task.pmRole}</small></span><StatusPill value={task.status} /></button></div>) : <Empty>No responsibilities match this section and filter.</Empty>}</div>
  }
  const initialTasks = data.tasks.filter(task => /^T(0[1-9]|1\d|2[0-4])$/.test(task.id))
  const reviewedCount = initialTasks.filter(task => task.status !== 'Not verified').length
  const meetingTasks = active.filter(task => meetingWorkstream === 'all' || task.workstreamId === meetingWorkstream)
  const meetingTaskIds = new Set(meetingTasks.map(task => task.id))
  const meetingDecisions = data.decisions.filter(decision => !['Resolved', 'Deferred'].includes(decision.status) && decision.linkedTaskIds.some(id => meetingTaskIds.has(id)))
  const unconfirmedOwners = meetingTasks.filter(task => /confirm|to be confirmed/i.test(task.owner) && !['Done', 'Deferred'].includes(task.status))
  const stakeholderCommitments = meetingTasks.filter(task => task.pmRole !== 'Own' && isOverdue(task))
  const upcomingMilestones = data.milestones.filter(milestone => milestone.date >= week.start && (meetingWorkstream === 'all' || milestone.workstreamIds.includes(meetingWorkstream))).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3)
  const blockers = meetingTasks.filter(task => task.status === 'Blocked')
  const followUps = meetingTasks.filter(task => task.followUpDate && task.followUpDate <= week.end && task.status !== 'Done')
  const progressSinceReview = meetingTasks.filter(task => task.completionDate && task.completionDate >= week.start && task.completionDate <= week.end)
  const criticalDependencies = meetingTasks.filter(task => hasOutstandingDependency(task, data.tasks) && (task.priority === 'P0' || task.dueDate <= week.end))
  const meetingRisks = data.risks.filter(risk => !risk.archived && risk.status !== 'Resolved' && (meetingWorkstream === 'all' || risk.workstreamId === meetingWorkstream))
  const confirmedCommitments = meetingTasks.filter(task => task.acceptedOwner && task.confirmedCommitmentDate)
  const meetingSummary = [
    `Hiring Transformation meeting prep — ${week.label}`,
    `Workstream: ${meetingWorkstream === 'all' ? 'All workstreams' : data.workstreams.find(item => item.id === meetingWorkstream)?.name}`,
    `Progress since previous review: ${progressSinceReview.map(task => `${task.id} completed ${formatDate(task.completionDate!)}`).join('; ') || 'No completed tasks recorded in this period'}`,
    `Upcoming milestones: ${upcomingMilestones.map(milestone => `${milestone.id} ${formatDate(milestone.date)} ${milestone.title} (${milestone.confidence})`).join('; ') || 'None'}`,
    `Decisions required: ${meetingDecisions.map(decision => `${decision.id} ${decision.title}`).join('; ') || 'None'}`,
    `Critical dependencies: ${criticalDependencies.map(task => `${task.id} waiting on ${task.dependencyIds.filter(id => data.tasks.find(item => item.id === id)?.status !== 'Done').join(', ')}`).join('; ') || 'None'}`,
    `Stakeholder follow-ups: ${followUps.map(task => `${task.id} ${formatDate(task.followUpDate)} ${task.waitingOn || task.owner}`).join('; ') || 'None'}`,
    `Unconfirmed accountable owners: ${unconfirmedOwners.map(task => `${task.id} ${task.owner}`).join('; ') || 'None'}`,
    `Overdue stakeholder commitments: ${stakeholderCommitments.map(task => `${task.id} ${task.title}`).join('; ') || 'None'}`,
    `Risks and blockers: ${[...meetingRisks.map(risk => `${risk.id} ${risk.description} (${risk.status})`), ...blockers.map(task => `${task.id} explicitly blocked`)].join('; ') || 'None'}`,
    `Confirmed commitments: ${confirmedCommitments.map(task => `${task.id} ${task.acceptedOwner} by ${formatDate(task.confirmedCommitmentDate)}`).join('; ') || 'None recorded'}`,
    `Proposed discussion priorities: ${[meetingDecisions.length && 'decision alignment', criticalDependencies.length && 'critical dependencies', unconfirmedOwners.length && 'ownership confirmation', meetingRisks.length && 'risk mitigation'].filter(Boolean).join(', ') || 'No priority inferred from current records'}`,
  ].join('\n')
  const deadlineDays = Array.from({ length: 7 }, (_, offset) => {
    const date = new Date(`${week.start}T12:00:00`)
    date.setDate(date.getDate() + offset)
    const iso = date.toISOString().slice(0, 10)
    return { iso, label: date.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' }), count: due.filter(task => task.dueDate === iso).length }
  })
  const maxDeadline = Math.max(1, ...deadlineDays.map(day => day.count))
  const peakDeadline = [...deadlineDays].sort((a, b) => b.count - a.count)[0]
  return <div className="page-stack">
    <div className="page-intro weekly-intro"><div><span className="eyebrow">Primary daily workspace</span><h1>{week.label}, {week.start.startsWith('2026') ? '2026' : '2027'}</h1><p><b>{formatDate(week.start)} – {formatDate(week.end)}</b> · {week.objective}</p></div><div className="week-nav"><button disabled={index === 0} onClick={() => setData(current => ({ ...current, preferences: { ...current.preferences, selectedWeek: index - 1 } }))}>← Previous</button><button onClick={() => setData(current => ({ ...current, preferences: { ...current.preferences, selectedWeek: currentWeekIndex() } }))}>Current Week</button><select aria-label="Selected week" value={index} onChange={event => setData(current => ({ ...current, preferences: { ...current.preferences, selectedWeek: Number(event.target.value) } }))}>{weeks.map((item, weekIndex) => <option value={weekIndex} key={item.label}>{item.label}</option>)}</select><button disabled={index === 7} onClick={() => setData(current => ({ ...current, preferences: { ...current.preferences, selectedWeek: index + 1 } }))}>Next →</button></div></div>
    <div className="weekly-summary"><div><span>Total tasks due</span><b>{due.length}</b></div><div><span>P0 tasks due</span><b>{due.filter(task => task.priority === 'P0').length}</b></div><div><span>Direct PM deliverables</span><b>{due.filter(task => task.pmRole === 'Own').length}</b></div><div><span>Facilitated</span><b>{due.filter(task => task.pmRole === 'Facilitate').length}</b></div><div><span>Monitored</span><b>{due.filter(task => task.pmRole === 'Monitor').length}</b></div><div><span>Carryover</span><b>{carryover.length}</b></div></div>
    <Section title="Deadline distribution" eyebrow="Task count indicates concentration, not effort or capacity">
      <div className="deadline-chart">{deadlineDays.map(day => <div key={day.iso}><span>{day.label}</span><div className="deadline-bar"><i style={{ height: `${Math.max(day.count ? 12 : 2, day.count / maxDeadline * 100)}%` }}/><b>{day.count || ''}</b></div></div>)}</div>
      {due.length >= 10 && <div className="concentration-note">Concentrated deadline week: {due.length} responsibilities are due, including {peakDeadline.count} on {formatDate(peakDeadline.iso)}. Review proposed dates; no tasks were rescheduled.</div>}
    </Section>
    <div className="quick-filters" aria-label="Weekly quick filters">{[['all','All responsibilities'],['own','My direct deliverables'],['facilitate','Facilitate'],['monitor','Monitor'],['waiting','Waiting on others'],['completed','Completed']].map(([value, label]) => <button className={quickFilter === value ? 'active' : ''} key={value} onClick={() => setQuickFilter(value)}>{label}</button>)}<button className="review-trigger" onClick={() => setReviewMode(value => !value)}>Status Review · {reviewedCount}/{initialTasks.length}</button></div>
    {reviewMode && <Section title="Guided Status Review" eyebrow={`${reviewedCount} reviewed · ${initialTasks.length - reviewedCount} remaining`} action={<button className="link-button" onClick={() => setReviewMode(false)}>Close review</button>}>
      <div className="review-progress"><div className="bar"><i style={{ width: `${initialTasks.length ? reviewedCount / initialTasks.length * 100 : 0}%` }}/></div><span>No status is changed automatically.</span></div>
      <div className="status-review-list">{initialTasks.map(task => <div key={task.id}><span className={`priority ${task.priority}`}>{task.priority}</span><button onClick={() => openTask(task)}><b>{task.id} · {task.title}</b><small>{task.owner}</small></button><select aria-label={`Review status for ${task.id}`} value={task.status} onChange={event => setStatus(task.id, event.target.value as TaskStatus)}>{statuses.map(status => <option value={status} key={status}>{status === 'Not verified' ? 'Leave unverified' : status}</option>)}</select></div>)}</div>
    </Section>}
    <div className="weekly-layout">
      <Section title="Overdue and carried over" eyebrow="Incomplete prior-week records">{group('Carried-over responsibilities', carryover, 'Original record')}</Section>
      <Section title="Due this week" eyebrow={`${due.length} unique responsibilities`}>{group('Due in selected week', due.filter(task => task.status !== 'Done'), 'Due this week')}</Section>
      <Section title="Ongoing activities" eyebrow="Confirmed date ranges spanning this week">{group('In progress across weeks', ongoing, 'Ongoing')}</Section>
      <Section title="Upcoming dependencies" eyebrow="Outstanding prerequisites for next-week work">{group('Upcoming dependent work', upcomingDependencies, 'Upcoming')}</Section>
      <Section title="Decisions requiring alignment" eyebrow={`${decisions.length} open for this period`}><div className="compact-list">{decisions.length ? decisions.map(decision => <div key={decision.id}><span className="id-badge">{decision.id}</span><b>{decision.title}</b><small>{decision.owner} · {formatDate(decision.targetDate)}</small></div>) : <Empty>No decisions target this week.</Empty>}</div></Section>
      <Section title="Completed this week" eyebrow="Based on completion date">{group('Completed records', completed, 'Completed')}</Section>
    </div>
    <Section title="Meeting Prep" eyebrow="Actual records · confirmed commitments distinguished from proposed dates" action={<div className="meeting-actions"><select aria-label="Meeting prep workstream" value={meetingWorkstream} onChange={event => setMeetingWorkstream(event.target.value)}><option value="all">All workstreams</option>{data.workstreams.map(workstream => <option key={workstream.id} value={workstream.id}>{workstream.name}</option>)}</select><button className="secondary" onClick={async () => { if (navigator.clipboard) await navigator.clipboard.writeText(meetingSummary); setCopied(true); window.setTimeout(() => setCopied(false), 1800) }}>{copied ? 'Copied' : 'Copy summary'}</button></div>}>
      <div className="meeting-grid"><div><span>Progress recorded</span><b>{progressSinceReview.length}</b></div><div><span>Decisions required</span><b>{meetingDecisions.length}</b></div><div><span>Critical dependencies</span><b>{criticalDependencies.length}</b></div><div><span>Unconfirmed owners</span><b>{unconfirmedOwners.length}</b></div><div><span>Risks and blockers</span><b>{meetingRisks.length + blockers.length}</b></div><div><span>Follow-ups</span><b>{followUps.length}</b></div></div>
      <pre className="meeting-preview">{meetingSummary}</pre>
    </Section>
  </div>
}

function TaskRegister({ data, setData, openTask, addTask, quickView, setQuickView }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; openTask: (t: Task) => void; addTask: () => void; quickView: string; setQuickView: (value: string) => void }) {
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [role, setRole] = useState('all')
  const [workstream, setWorkstream] = useState('all')
  const [priority, setPriority] = useState('all')
  const [dueFilter, setDueFilter] = useState('all')
  const [sort, setSort] = useState('priority')
  const priorityOrder = { P0: 0, P1: 1, P2: 2, P3: 3 }
  const selectedWeek = weeks[data.preferences.selectedWeek]
  const today = todayIso()
  const matchesQuickView = (task: Task) => quickView === 'all' ||
    (quickView === 'own' && task.pmRole === 'Own') ||
    (quickView === 'critical' && task.priority === 'P0' && task.status !== 'Done') ||
    (quickView === 'week' && task.dueDate >= selectedWeek.start && task.dueDate <= selectedWeek.end) ||
    (quickView === 'waiting' && isWaitingOnOthers(task, data.tasks)) ||
    (quickView === 'unverified' && task.status === 'Not verified') ||
    (quickView === 'completed' && task.status === 'Done') ||
    (quickView === 'overdueBlocked' && (isOverdue(task, today) || task.status === 'Blocked'))
  const matchesDue = (task: Task) => dueFilter === 'all' ||
    (dueFilter === 'overdue' && isOverdue(task, today)) ||
    (dueFilter === 'today' && task.dueDate === today) ||
    (dueFilter === 'week' && task.dueDate >= selectedWeek.start && task.dueDate <= selectedWeek.end) ||
    (dueFilter === 'future' && task.dueDate > today)
  const filtered = data.tasks.filter(task => !task.archived && matchesQuickView(task) && matchesDue(task) &&
    (workstream === 'all' || task.workstreamId === workstream) && (status === 'all' || task.status === status) &&
    (role === 'all' || task.pmRole === role) && (priority === 'all' || task.priority === priority) &&
    `${task.id} ${task.title} ${task.description} ${task.owner}`.toLowerCase().includes(search.toLowerCase())
  ).sort((a, b) => sort === 'priority' ? priorityOrder[a.priority] - priorityOrder[b.priority] || a.dueDate.localeCompare(b.dueDate) : a.dueDate.localeCompare(b.dueDate))
  const toggle = (id: string) => setData(current => ({ ...current, tasks: current.tasks.map(task => task.id === id ? toggleTaskCompletion(task) : task) }))
  const clearFilters = () => { setSearch(''); setStatus('all'); setRole('all'); setWorkstream('all'); setPriority('all'); setDueFilter('all'); setSort('priority'); setQuickView('all') }
  return <div className="page-stack">
    <div className="page-intro"><div><span className="eyebrow">Single source of personal execution data</span><h1>Master Task Register</h1><p>{filtered.length} active responsibilities shown · {data.tasks.filter(t => t.archived).length} archived</p></div><button className="primary" onClick={addTask}>+ Add task</button></div>
    <div className="quick-filters register-views" aria-label="Saved task views">{[['all','All responsibilities'],['own','My deliverables'],['critical','Critical path'],['week','Due this week'],['waiting','Waiting on others'],['unverified','Unverified responsibilities'],['completed','Completed']].map(([value, label]) => <button className={quickView === value ? 'active' : ''} key={value} onClick={() => setQuickView(value)}>{label}</button>)}</div>
    <div className="filterbar"><label className="search"><span>Search</span><input aria-label="Search task register" value={search} onChange={event => setSearch(event.target.value)} placeholder="ID, title, owner..." /></label><label>Priority<select value={priority} onChange={event => setPriority(event.target.value)}><option value="all">All priorities</option><option>P0</option><option>P1</option><option>P2</option><option>P3</option></select></label><label>Workstream<select value={workstream} onChange={event => setWorkstream(event.target.value)}><option value="all">All workstreams</option>{data.workstreams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>PM role<select value={role} onChange={event => setRole(event.target.value)}><option value="all">All roles</option><option>Own</option><option>Facilitate</option><option>Monitor</option></select></label><label>Status<select value={status} onChange={event => setStatus(event.target.value)}><option value="all">All statuses</option>{statuses.map(item => <option key={item}>{item}</option>)}</select></label><label>Due date<select value={dueFilter} onChange={event => setDueFilter(event.target.value)}><option value="all">Any due date</option><option value="overdue">Overdue</option><option value="today">Due today</option><option value="week">Selected week</option><option value="future">Future</option></select></label><label>Sort<select value={sort} onChange={event => setSort(event.target.value)}><option value="priority">Priority</option><option value="due">Due date</option></select></label><button className="secondary" onClick={clearFilters}>Clear filters</button><button className="secondary export-filtered" onClick={() => download('pm-task-register-filtered.csv', tasksToCsv(filtered), 'text/csv')}>Export filtered CSV</button></div>
    <div className="table-panel compact-register"><div className="table-scroll"><table><thead><tr><th>Done</th><th>Priority</th><th>Task</th><th>Workstream</th><th>PM role</th><th>Accountable owner</th><th>Due date</th><th>Status</th><th>Dependency</th></tr></thead><tbody>{filtered.map(task => <tr key={task.id}><td><input aria-label={`Mark ${task.title} complete`} type="checkbox" checked={task.status === 'Done'} onChange={() => toggle(task.id)}/></td><td><span className={`priority ${task.priority}`}>{task.priority}</span></td><td><button className="title-link" onClick={() => openTask(task)}>{task.title}</button><small>{task.id} · {task.dateConfidence}</small></td><td>{data.workstreams.find(item => item.id === task.workstreamId)?.name}</td><td>{task.pmRole}</td><td>{task.owner}</td><td><span className={isOverdue(task) ? 'overdue' : ''}>{formatDate(task.dueDate)}</span></td><td><StatusPill value={task.status}/></td><td>{hasOutstandingDependency(task, data.tasks) ? <span className="dependency-note">Waiting on {task.dependencyIds.filter(id => data.tasks.find(item => item.id === id)?.status !== 'Done').join(', ')}</span> : <span className="ready-note">Ready</span>}</td></tr>)}</tbody></table></div></div>
  </div>
}

function DecisionsView({ data, setData, openTask, activeTab, setActiveTab }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; openTask: (task: Task) => void; activeTab: string; setActiveTab: (tab: string) => void }) {
  const today = todayIso()
  const currentWeek = weeks[currentWeekIndex()]
  const updateDecision = (id: string, patch: Partial<Decision>) => setData(current => ({ ...current, decisions: current.decisions.map(decision => decision.id === id ? { ...decision, ...patch } : decision) }))
  const addDecision = () => {
    const next = Math.max(0, ...data.decisions.map(decision => Number(decision.id.replace(/\D/g, '')) || 0)) + 1
    setData(current => ({ ...current, decisions: [...current.decisions, { id: `D${String(next).padStart(2, '0')}`, title: '', context: '', owner: 'To be confirmed', stakeholders: '', targetDate: '', dateConfidence: 'To be confirmed', status: 'Not verified', options: '', outcome: '', decisionDate: '', rationale: '', linkedTaskIds: [], downstreamImpact: '', nextAction: '' }] }))
  }
  const tabs = [['decisions', 'Decision Register'], ['dependencies', 'Dependency Intelligence'], ['critical', 'Critical Path'], ['waiting', 'Waiting on Others'], ['readiness', 'Readiness Assessment'], ['coverage', 'Coverage Outcome']]
  const criticalIds = ['T01', 'T02', 'T03', 'T04', 'T08', 'T09', 'T10', 'T21', 'T22', 'T23']
  const parallelIds = ['T05', 'T07', 'T14', 'T13']
  const followUpTasks = data.tasks.filter(task => !task.archived && !['Done', 'Deferred'].includes(task.status) && (isWaitingOnOthers(task, data.tasks) || /confirm|to be confirmed/i.test(task.owner)))
  const groups = followUpTasks.reduce<Record<string, Task[]>>((result, task) => {
    const key = task.waitingOn || task.acceptedOwner || task.owner || 'Unassigned'
    result[key] = [...(result[key] ?? []), task]
    return result
  }, {})
  const coverage = coveragePercentage(data)
  const content = activeTab === 'decisions' ? <Section title="Decision register" eyebrow={`${data.decisions.filter(decision => decision.status !== 'Resolved').length} unresolved`} action={<button className="primary" onClick={addDecision}>+ Add decision</button>}>
    <div className="decision-editor-grid">{data.decisions.map(decision => {
      const dueThisWeek = decision.targetDate >= currentWeek.start && decision.targetDate <= currentWeek.end
      const overdue = Boolean(decision.targetDate && decision.targetDate < today && !['Resolved', 'Deferred'].includes(decision.status))
      const unconfirmed = /confirm/i.test(decision.owner)
      const milestoneImpact = data.milestones.some(milestone => milestone.linkedTaskIds.some(id => decision.linkedTaskIds.includes(id)) && milestone.date >= today)
      return <article className="decision-editor" key={decision.id}><div className="card-top"><span className="id-badge">{decision.id}</span><div className="decision-alerts">{dueThisWeek && <span>Due this week</span>}{overdue && <span className="danger">Overdue</span>}{unconfirmed && <span>Owner unconfirmed</span>}{milestoneImpact && <span>Milestone impact</span>}</div></div><label>Decision required<input value={decision.title} onChange={event => updateDecision(decision.id, { title: event.target.value })}/></label><label>Context<textarea value={decision.context} onChange={event => updateDecision(decision.id, { context: event.target.value })}/></label><div className="form-grid"><label>Accountable decision owner<input value={decision.owner} onChange={event => updateDecision(decision.id, { owner: event.target.value })}/></label><label>Supporting stakeholders<input value={decision.stakeholders} onChange={event => updateDecision(decision.id, { stakeholders: event.target.value })}/></label><label>Target date<input type="date" value={decision.targetDate} onChange={event => updateDecision(decision.id, { targetDate: event.target.value })}/></label><label>Date confidence<select value={decision.dateConfidence} onChange={event => updateDecision(decision.id, { dateConfidence: event.target.value as Decision['dateConfidence'] })}><option>Agreed target</option><option>Proposed</option><option>To be confirmed</option></select></label><label>Status<select value={decision.status} onChange={event => updateDecision(decision.id, { status: event.target.value as Decision['status'] })}>{['Not verified','Open','In review','Resolved','Deferred'].map(status => <option key={status}>{status}</option>)}</select></label><label>Decision date<input type="date" value={decision.decisionDate} onChange={event => updateDecision(decision.id, { decisionDate: event.target.value })}/></label></div><label>Available options<textarea value={decision.options} onChange={event => updateDecision(decision.id, { options: event.target.value })}/></label><label>Decision outcome<textarea value={decision.outcome} onChange={event => updateDecision(decision.id, { outcome: event.target.value })} placeholder="Do not record until decided"/></label><label>Rationale<textarea value={decision.rationale} onChange={event => updateDecision(decision.id, { rationale: event.target.value })}/></label><label>Linked task IDs<input value={decision.linkedTaskIds.join(', ')} onChange={event => updateDecision(decision.id, { linkedTaskIds: event.target.value.split(',').map(value => value.trim()).filter(Boolean) })}/></label><label>Downstream impact<textarea value={decision.downstreamImpact} onChange={event => updateDecision(decision.id, { downstreamImpact: event.target.value })}/></label><label>Next action<textarea value={decision.nextAction} onChange={event => updateDecision(decision.id, { nextAction: event.target.value })}/></label></article>
    })}</div>
  </Section> : activeTab === 'dependencies' ? <Section title="Dependency Intelligence" eyebrow="Stable task relationships · incomplete does not mean blocked">
    <div className="dependency-cards">{data.tasks.filter(task => !task.archived).map(task => {
      const predecessors = task.dependencyIds.map(id => data.tasks.find(item => item.id === id)).filter(Boolean) as Task[]
      const outstanding = predecessors.filter(item => item.status !== 'Done')
      const downstream = downstreamTasks(task.id, data.tasks)
      const milestones = data.milestones.filter(milestone => milestone.linkedTaskIds.includes(task.id))
      const state = task.status === 'Blocked' ? 'Explicitly blocked' : predecessors.length && !outstanding.length ? 'Dependency satisfied' : outstanding.length ? 'Waiting on prerequisite' : 'Ready to act'
      const impact = [...downstream.map(item => item.id), ...milestones.map(item => item.id)]
      return <article key={task.id}><div className="card-top"><button className="table-link" onClick={() => openTask(task)}>{task.id}</button><StatusPill value={state}/></div><h3>{task.title}</h3><dl><div><dt>Required predecessors</dt><dd>{predecessors.length ? predecessors.map(item => <button key={item.id} onClick={() => openTask(item)}>{item.id}</button>) : 'None'}</dd></div><div><dt>Outstanding prerequisites</dt><dd>{outstanding.length ? outstanding.map(item => `${item.id} (${item.status})`).join(', ') : 'None'}</dd></div><div><dt>Downstream tasks</dt><dd>{downstream.length ? downstream.map(item => <button key={item.id} onClick={() => openTask(item)}>{item.id}</button>) : 'None'}</dd></div><div><dt>Linked milestones</dt><dd>{milestones.map(item => item.id).join(', ') || 'None'}</dd></div><div className="wide"><dt>Potential impact of delay</dt><dd>{impact.length ? `May affect ${impact.join(', ')}; dates are not automatically changed.` : 'No linked downstream task or milestone.'}</dd></div></dl></article>
    })}</div>
  </Section> : activeTab === 'critical' ? <Section title="Management-Designated Critical Path" eyebrow="P0 designation · not a mathematically calculated path">
    <div className="critical-chain">{criticalIds.map((id, index) => { const task = data.tasks.find(item => item.id === id)!; return <div key={id}><span className="chain-index">{index + 1}</span><button onClick={() => openTask(task)}><b>{task.id} · {task.title}</b><small>Due {formatDate(task.dueDate)} · Depends on {task.dependencyIds.join(', ') || 'no recorded predecessor'} · {task.status}</small></button>{index < criticalIds.length - 1 && <i/>}</div> })}</div><h3 className="subsection-title">Parallel prerequisites</h3><div className="parallel-prereqs">{parallelIds.map(id => { const task = data.tasks.find(item => item.id === id)!; return <button key={id} onClick={() => openTask(task)}><span className={`priority ${task.priority}`}>{task.priority}</span><span><b>{task.id} · {task.title}</b><small>Existing dependencies: {task.dependencyIds.join(', ') || 'None'} · {task.status}</small></span></button> })}</div>
  </Section> : activeTab === 'waiting' ? <Section title="Waiting on Others" eyebrow={`${followUpTasks.length} stakeholder follow-ups · TA-led execution`}>
    <div className="stakeholder-groups">{Object.entries(groups).map(([stakeholder, tasks]) => <article key={stakeholder}><header><h3>{stakeholder}</h3><span>{tasks.length}</span></header>{tasks.map(task => <div className="stakeholder-task" key={task.id}><button onClick={() => openTask(task)}><b>{task.id} · {task.title}</b><small>Accountable: {task.owner} · Partners: {task.partners || 'None recorded'} · {hasOutstandingDependency(task, data.tasks) ? `Outstanding: ${task.dependencyIds.filter(id => data.tasks.find(item => item.id === id)?.status !== 'Done').join(', ')}` : 'No outstanding prerequisite'}</small><small>Next: {task.nextAction || 'Not recorded'} · Follow-up: {formatDate(task.followUpDate)}</small></button><div><label>Accepted ownership<input value={task.acceptedOwner} onChange={event => setData(current => ({ ...current, tasks: current.tasks.map(item => item.id === task.id ? { ...item, acceptedOwner: event.target.value, lastUpdated: todayIso() } : item) }))}/></label><label>Confirmed commitment<input type="date" value={task.confirmedCommitmentDate} onChange={event => setData(current => ({ ...current, tasks: current.tasks.map(item => item.id === task.id ? { ...item, confirmedCommitmentDate: event.target.value, lastUpdated: todayIso() } : item) }))}/></label></div></div>)}</article>)}</div>
  </Section> : activeTab === 'readiness' ? <Section title="Go-live Readiness Assessment" eyebrow="Linked to T14, T21 and M03 · proposed dimensions">
    <div className="readiness-grid">{data.readiness.dimensions.map(dimension => <article key={dimension.id}><div className="card-top"><span className="id-badge">{dimension.id}</span><select value={dimension.status} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, dimensions: current.readiness.dimensions.map(item => item.id === dimension.id ? { ...item, status: event.target.value as typeof dimension.status } : item) } }))}>{['Not verified','Ready','At risk','Blocked','Not applicable'].map(status => <option key={status}>{status}</option>)}</select></div><h3>{dimension.name}</h3><label>Readiness criterion<textarea value={dimension.criterion} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, dimensions: current.readiness.dimensions.map(item => item.id === dimension.id ? { ...item, criterion: event.target.value } : item) } }))}/></label><label>Accountable owner<input value={dimension.owner} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, dimensions: current.readiness.dimensions.map(item => item.id === dimension.id ? { ...item, owner: event.target.value } : item) } }))}/></label><label>Evidence<textarea value={dimension.evidence} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, dimensions: current.readiness.dimensions.map(item => item.id === dimension.id ? { ...item, evidence: event.target.value } : item) } }))}/></label><label>Outstanding action<textarea value={dimension.outstandingAction} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, dimensions: current.readiness.dimensions.map(item => item.id === dimension.id ? { ...item, outstandingAction: event.target.value } : item) } }))}/></label></article>)}</div><div className="readiness-decision"><h3>Readiness decision</h3><label>Decision<select value={data.readiness.decision} onChange={event => { const decision = event.target.value as typeof data.readiness.decision; if (decision !== 'Not assessed' && (!data.readiness.rationale.trim() || !data.readiness.decisionDate)) { alert('Enter a rationale and decision date before recording a readiness decision.'); return } setData(current => ({ ...current, readiness: { ...current.readiness, decision } })) }}><option>Not assessed</option><option>Proceed</option><option>Proceed with conditions</option><option>Defer</option></select></label><label>Required rationale<textarea value={data.readiness.rationale} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, rationale: event.target.value } }))}/></label><label>Required date<input type="date" value={data.readiness.decisionDate} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, decisionDate: event.target.value } }))}/></label><p>Go-live is not automatically approved and does not require all interview guides to be completed in advance.</p></div>
  </Section> : <Section title="Requisition Coverage Outcome" eyebrow="Separate business outcome · January 31 target: 80%">
    <div className="coverage-panel"><label>Agreed coverage definition<textarea value={data.coverage.definition} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, definition: event.target.value } }))}/></label><div className="form-grid"><label>Eligible in-scope requisitions<input type="number" min="1" value={data.coverage.eligibleRequisitions ?? ''} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, eligibleRequisitions: event.target.value === '' ? null : Number(event.target.value), verificationStatus: 'Not verified' } }))}/></label><label>Covered requisitions<input type="number" min="0" value={data.coverage.coveredRequisitions ?? ''} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, coveredRequisitions: event.target.value === '' ? null : Number(event.target.value), verificationStatus: 'Not verified' } }))}/></label><label>Reporting date<input type="date" value={data.coverage.reportingDate} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, reportingDate: event.target.value, verificationStatus: 'Not verified' } }))}/></label><label>Data source<input value={data.coverage.dataSource} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, dataSource: event.target.value, verificationStatus: 'Not verified' } }))}/></label></div><div className={`coverage-result ${coverage.error ? 'invalid' : ''}`}><span>Actual coverage</span><strong>{coverage.value == null ? 'Unknown' : `${coverage.value}%`}</strong><small>{coverage.error || `Target ${data.coverage.targetPercentage}% · ${data.coverage.verificationStatus}`}</small></div><label>Verification status<select value={data.coverage.verificationStatus} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, verificationStatus: event.target.value as typeof data.coverage.verificationStatus } }))}><option>Not verified</option><option disabled={coverage.value == null || Boolean(coverage.error)}>Verified</option></select></label><label>Notes<textarea value={data.coverage.notes} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, notes: event.target.value } }))}/></label><p>M05 completes only when valid, verified coverage meets the target. PM task completion does not determine this outcome.</p></div>
  </Section>
  return <div className="page-stack"><div className="page-intro"><div><span className="eyebrow">Strategic governance workspace</span><h1>Decisions & Dependencies</h1><p>Manage alignment, dependency intelligence, follow-ups, readiness and business outcomes without transferring TA ownership.</p></div></div><div className="governance-tabs">{tabs.map(([value, label]) => <button className={activeTab === value ? 'active' : ''} key={value} onClick={() => setActiveTab(value)}>{label}</button>)}</div>{content}</div>
}

function RisksView({ data, setData, archiveRisk }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; archiveRisk: (risk: Risk) => void }) {
  const update = (id: string, patch: Partial<Risk>) => setData(d => ({ ...d, risks: d.risks.map(r => r.id === id ? { ...r, ...patch } : r) }))
  return <div className="page-stack"><div className="page-intro"><div><span className="eyebrow">Planning risk and issue intelligence</span><h1>Risks & Mitigations</h1><p>Planning risks remain distinct from active issues. Proposed relationships can be accepted, modified or removed.</p></div></div><div className="risk-grid governance-risks">{data.risks.filter(risk => !risk.archived).map(risk => <article className={`risk-card severity-${risk.severity.toLowerCase()}`} key={risk.id}><div className="card-top"><span className="id-badge risk">{risk.id}</span><div><StatusPill value={risk.severity}/><StatusPill value={risk.status}/></div></div><h3>{risk.description}</h3><span className="workstream-name">{data.workstreams.find(workstream => workstream.id === risk.workstreamId)?.name}</span><div className="risk-factors"><span>Probability <b>{risk.probability}</b></span><span>Impact <b>{risk.impact}</b></span></div><div className="form-grid"><label>Risk / issue status<select value={risk.status} onChange={event => update(risk.id, { status: event.target.value as Risk['status'] })}><option>Not verified</option><option>Planning risk</option><option>Active issue</option><option>Monitoring</option><option>Resolved</option></select></label><label>Mitigation status<select value={risk.mitigationStatus} onChange={event => update(risk.id, { mitigationStatus: event.target.value as Risk['mitigationStatus'] })}><option>Not verified</option><option>Not started</option><option>In progress</option><option>Complete</option></select></label><label>Linkage status<select value={risk.linkageStatus} onChange={event => update(risk.id, { linkageStatus: event.target.value as Risk['linkageStatus'] })}><option>Proposed planning links</option><option>Accepted</option></select></label></div><label>Linked task IDs<input value={risk.linkedTaskIds.join(', ')} onChange={event => update(risk.id, { linkedTaskIds: event.target.value.split(',').map(value => value.trim()).filter(Boolean) })}/></label><label>Linked milestone IDs<input value={risk.linkedMilestoneIds.join(', ')} onChange={event => update(risk.id, { linkedMilestoneIds: event.target.value.split(',').map(value => value.trim()).filter(Boolean) })}/></label><label>Mitigation strategy<textarea value={risk.mitigation} onChange={event => update(risk.id, { mitigation: event.target.value })}/></label><label>Mitigation actions<textarea value={risk.mitigationActions} onChange={event => update(risk.id, { mitigationActions: event.target.value })}/></label><div className="form-grid"><label>Follow-up date<input type="date" value={risk.followUpDate} onChange={event => update(risk.id, { followUpDate: event.target.value })}/></label><label>Escalation requirement<input value={risk.escalationRequired} onChange={event => update(risk.id, { escalationRequired: event.target.value })}/></label></div><div className="risk-bottom"><span><small>Owner</small>{risk.owner}</span><span><small>Target</small>{formatDate(risk.targetDate)}</span></div><button className="text-danger" onClick={() => { if (confirm(`Archive ${risk.id}?`)) archiveRisk(risk) }}>Archive risk</button></article>)}</div></div>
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

function TaskDrawer({ task, workstreams, onSave, onClose, onArchive }: { task: Task; workstreams: AppData['workstreams']; onSave: (task: Task) => void; onClose: () => void; onArchive: (task: Task) => void }) {
  const normalized = normalizePhase3Task(task)
  const [draft, setDraft] = useState(normalized)
  const patch = (p: Partial<Task>) => setDraft(d => ({ ...d, ...p }))
  const dirty = JSON.stringify(draft) !== JSON.stringify(normalized)
  const requestClose = () => { if (!dirty || confirm('Discard unsaved task changes?')) onClose() }
  const fields: { key: keyof Task; label: string; type?: string }[] = [
    { key: 'title', label: 'Task title' }, { key: 'description', label: 'Description' }, { key: 'owner', label: 'Accountable owner' },
    { key: 'partners', label: 'Supporting partners' }, { key: 'startDate', label: 'Start date', type: 'date' }, { key: 'dueDate', label: 'Due date', type: 'date' },
  ]
  return <div className="drawer-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) requestClose() }}><aside className="drawer" aria-modal="true" role="dialog" aria-labelledby="task-drawer-title"><header><div><span className="eyebrow">Task ID · {draft.id}</span><h2 id="task-drawer-title">{task.id ? 'Task details' : 'Add responsibility'}</h2></div><button onClick={requestClose} aria-label="Close task editor">×</button></header><div className="drawer-body">
    {fields.map(field => <label key={field.key}>{field.label}{field.key === 'description' ? <textarea value={String(draft[field.key] ?? '')} onChange={event => patch({ [field.key]: event.target.value })}/> : <input required={field.key === 'title'} type={field.type ?? 'text'} value={String(draft[field.key] ?? '')} onChange={event => patch({ [field.key]: event.target.value })}/>}</label>)}
    <div className="form-grid"><label>Workstream<select value={draft.workstreamId} onChange={e => patch({ workstreamId: e.target.value })}>{workstreams.map(w => <option value={w.id} key={w.id}>{w.name}</option>)}</select></label><label>Priority<select value={draft.priority} onChange={e => patch({ priority: e.target.value as Task['priority'] })}><option>P0</option><option>P1</option><option>P2</option><option>P3</option></select></label><label>PM role<select value={draft.pmRole} onChange={e => patch({ pmRole: e.target.value as Task['pmRole'] })}><option>Own</option><option>Facilitate</option><option>Monitor</option></select></label><label>Status<select value={draft.status} onChange={e => patch({ status: e.target.value as TaskStatus })}>{statuses.map(s => <option key={s}>{s}</option>)}</select></label><label>Date confidence<select value={draft.dateConfidence} onChange={e => patch({ dateConfidence: e.target.value as Task['dateConfidence'] })}><option>Agreed target</option><option>Proposed</option><option>To be confirmed</option></select></label></div>
    <label>Definition of done<textarea value={draft.definitionOfDone} onChange={e => patch({ definitionOfDone: e.target.value })}/></label><label>Dependency task IDs <small>Comma-separated stable IDs</small><input value={draft.dependencyIds.join(', ')} onChange={e => patch({ dependencyIds: e.target.value.split(',').map(x => x.trim()).filter(Boolean) })}/></label><label>Notes<textarea value={draft.notes} onChange={e => patch({ notes: e.target.value })}/></label>
    <div className="drawer-section-title">PM orchestration</div>
    <label>Next action<textarea value={draft.nextAction} onChange={event => patch({ nextAction: event.target.value })} placeholder="Optional next action"/></label>
    <div className="form-grid"><label>Follow-up date<input type="date" value={draft.followUpDate} onChange={event => patch({ followUpDate: event.target.value })}/></label><label>Waiting on<input value={draft.waitingOn} onChange={event => patch({ waitingOn: event.target.value })} placeholder="Optional person, team or decision"/></label></div>
    <label>Evidence or reference link<input type="url" value={draft.evidenceLink} onChange={event => patch({ evidenceLink: event.target.value })} placeholder="https://"/></label>
    <div className="form-grid"><label>Accepted owner<input value={draft.acceptedOwner} onChange={event => patch({ acceptedOwner: event.target.value })} placeholder="Only after ownership is accepted"/></label><label>Confirmed commitment date<input type="date" value={draft.confirmedCommitmentDate} onChange={event => patch({ confirmedCommitmentDate: event.target.value })}/></label></div>
    <div className="task-audit"><span><small>Last updated</small><b>{formatDate(draft.lastUpdated)}</b></span><span><small>Completion date</small><b>{draft.completionDate ? formatDate(draft.completionDate) : 'Not completed'}</b></span></div>
  </div><footer><button className="text-danger drawer-archive" onClick={() => { if (confirm(`Archive ${draft.id}: ${draft.title}?`)) onArchive(draft) }}>Archive</button><button className="secondary" onClick={() => setDraft(current => current.status === 'Done' ? toggleTaskCompletion(current) : withTaskStatus(current, 'Done'))}>{draft.status === 'Done' ? 'Undo completion' : 'Mark complete'}</button><button className="secondary" onClick={requestClose}>Cancel</button><button className="primary" disabled={!draft.title.trim()} onClick={() => onSave({ ...draft, lastUpdated: todayIso(), completionDate: draft.status === 'Done' ? (draft.completionDate ?? todayIso()) : null })}>Save changes</button></footer></aside></div>
}

function quickViewTasks(data: AppData, quickView: string) {
  const selectedWeek = weeks[data.preferences.selectedWeek]
  return data.tasks.filter(task => !task.archived && (
    quickView === 'all' ||
    (quickView === 'own' && task.pmRole === 'Own') ||
    (quickView === 'critical' && task.priority === 'P0' && task.status !== 'Done') ||
    (quickView === 'week' && task.dueDate >= selectedWeek.start && task.dueDate <= selectedWeek.end) ||
    (quickView === 'waiting' && isWaitingOnOthers(task, data.tasks)) ||
    (quickView === 'unverified' && task.status === 'Not verified') ||
    (quickView === 'completed' && task.status === 'Done') ||
    (quickView === 'overdueBlocked' && (isOverdue(task) || task.status === 'Blocked'))
  ))
}

function DataManagement({ data, setData, metadata, setMetadata, snapshots, setSnapshots, quickView, setNotice, onClose }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; metadata: StorageMetadata; setMetadata: (value: StorageMetadata) => void; snapshots: RecoverySnapshot[]; setSnapshots: (value: RecoverySnapshot[]) => void; quickView: string; setNotice: (value: string) => void; onClose: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [integrity, setIntegrity] = useState<IntegrityIssue[]>([])
  const [preview, setPreview] = useState<(BackupValidation & { upgraded: AppData | null; fileName: string }) | null>(null)
  const counts = recordCounts(data)
  const formatTimestamp = (value: string) => value ? new Date(value).toLocaleString() : 'Not recorded'
  const exportBackup = () => {
    try {
      const now = new Date()
      const envelope = buildBackup(data, now.toISOString())
      download(backupFilename(now), JSON.stringify(envelope, null, 2), 'application/json')
      const next = { ...metadata, lastBackupExport: now.toISOString() }
      writeStorageMetadata(next)
      setMetadata(next)
      setNotice('Full JSON backup export started successfully.')
    } catch (error) {
      setNotice(`Backup export failed: ${error instanceof Error ? error.message : 'Unknown serialization error'}.`)
    }
  }
  const upgrade = (validation: BackupValidation) => {
    if (!validation.data || validation.issues.some(issue => issue.level === 'Error')) return null
    if (validation.schemaVersion === 1) return migratePhase1(validation.data)
    if (validation.schemaVersion === 2) return migratePhase4(migratePhase3(validation.data))
    return migratePhase4(validation.data)
  }
  const selectFile = async (file?: File) => {
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text()) as unknown
      const validation = validateBackup(parsed)
      const upgraded = upgrade(validation)
      const postMigration = upgraded ? validateData(upgraded).filter(issue => issue.level !== 'Passed') : []
      setPreview({ ...validation, upgraded, fileName: file.name, issues: [...validation.issues, ...postMigration] })
    } catch (error) {
      setPreview({ data: null, exportedAt: '', schemaVersion: null, legacy: false, upgraded: null, fileName: file.name, issues: [{ level: 'Error', code: 'json-parse', description: `JSON parsing failed: ${error instanceof Error ? error.message : 'Invalid file'}.` }] })
    }
    if (fileRef.current) fileRef.current.value = ''
  }
  const restoreImport = () => {
    if (!preview?.upgraded || preview.issues.some(issue => issue.level === 'Error')) return
    if (!confirm('Restore this backup? Current application records will be replaced after a local recovery snapshot is created.')) return
    try {
      const nextSnapshots = createRecoverySnapshot('Before JSON import', data)
      setSnapshots(nextSnapshots)
      setData(preview.upgraded)
      setPreview(null)
      setIntegrity(validateData(preview.upgraded))
      setNotice(`Backup restored successfully from ${preview.fileName}. All derived views were refreshed.`)
    } catch (error) {
      setNotice(`Import was not applied: ${error instanceof Error ? error.message : 'Recovery snapshot could not be created'}. Existing data is unchanged.`)
    }
  }
  const restoreSnapshot = (snapshot: RecoverySnapshot) => {
    if (!confirm(`Restore snapshot from ${formatTimestamp(snapshot.createdAt)}? Current data will first be saved as a recovery snapshot.`)) return
    try {
      const nextSnapshots = createRecoverySnapshot('Before recovery snapshot restore', data)
      setSnapshots(nextSnapshots)
      const restored = migratePhase4(snapshot.data as unknown as Record<string, unknown>)
      const results = validateData(restored)
      if (results.some(issue => issue.level === 'Error')) throw new Error('Snapshot failed current integrity validation')
      setData(restored)
      setIntegrity(results)
      setNotice('Local recovery snapshot restored successfully.')
    } catch (error) {
      setNotice(`Snapshot restore failed: ${error instanceof Error ? error.message : 'Unknown error'}. Current data is unchanged.`)
    }
  }
  return <div className="data-panel-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><aside className="data-panel" role="dialog" aria-modal="true" aria-labelledby="data-management-title"><header><div><span className="eyebrow">Reliability and recovery</span><h2 id="data-management-title">Data Management</h2></div><button onClick={onClose} aria-label="Close data management">×</button></header><div className="data-panel-body">
    <section><h3>Storage information</h3><div className="storage-details"><div><span>Storage mode</span><b>Browser-local</b></div><div><span>Last successful save</span><b>{formatTimestamp(metadata.lastSuccessfulSave)}</b></div><div><span>Last backup export</span><b>{formatTimestamp(metadata.lastBackupExport)}</b></div><div><span>Schema version</span><b>{data.version}</b></div></div><p>Records are specific to this browser, browser profile and application origin. They are not synchronized across devices or users.</p></section>
    <section><h3>Record counts</h3><div className="count-grid">{Object.entries(counts).map(([key, value]) => <div key={key}><span>{key.replace(/([A-Z])/g, ' $1')}</span><b>{value}</b></div>)}</div></section>
    <section><h3>Exports and import</h3><div className="data-actions"><button className="primary" onClick={exportBackup}>Export full JSON backup</button><button className="secondary" onClick={() => fileRef.current?.click()}>Import JSON backup</button><button className="secondary" onClick={() => download('Hiring-Transformation-Complete-Task-Register.csv', tasksToCsv(data.tasks), 'text/csv')}>Export complete task CSV</button><button className="secondary" onClick={() => download('Hiring-Transformation-Filtered-Task-Register.csv', tasksToCsv(quickViewTasks(data, quickView)), 'text/csv')}>Export filtered task CSV</button><input ref={fileRef} type="file" hidden accept=".json,application/json" onChange={event => selectFile(event.target.files?.[0])}/></div><small>Filtered CSV uses the active saved quick view: <b>{quickView}</b>.</small></section>
    {preview && <section className="import-preview"><h3>Import preview</h3><div className="storage-details"><div><span>File</span><b>{preview.fileName}</b></div><div><span>Backup date</span><b>{formatTimestamp(preview.exportedAt)}</b></div><div><span>Schema</span><b>{preview.schemaVersion ?? 'Unknown'}</b></div><div><span>Compatibility</span><b>{preview.legacy ? 'Legacy backup' : preview.data ? 'Compatible envelope' : 'Invalid'}</b></div></div>{preview.upgraded && <div className="count-grid">{Object.entries(recordCounts(preview.upgraded)).map(([key, value]) => <div key={key}><span>{key.replace(/([A-Z])/g, ' $1')}</span><b>{value}</b></div>)}</div>}<div className="integrity-results">{preview.issues.map((issue, index) => <div className={issue.level.toLowerCase()} key={`${issue.code}-${index}`}><b>{issue.level}</b><span>{issue.description}</span></div>)}</div><p>Restoring replaces applicable current records. A pre-import local recovery snapshot is required first.</p><button className="primary" disabled={!preview.upgraded || preview.issues.some(issue => issue.level === 'Error')} onClick={restoreImport}>Confirm restore</button></section>}
    <section><div className="section-inline"><h3>Data integrity check</h3><button className="secondary" onClick={() => setIntegrity(validateData(data))}>Run check</button></div>{integrity.length > 0 && <div className="integrity-results">{integrity.map(issue => <div className={issue.level.toLowerCase()} key={issue.code}><b>{issue.level}</b><span>{issue.description}</span></div>)}</div>}</section>
    <section><h3>Local recovery snapshots</h3><p>Up to five snapshots are retained locally before significant operations. They are not a substitute for externally saved JSON backups.</p><div className="snapshot-list">{snapshots.length ? snapshots.map(snapshot => <article key={snapshot.id}><div><b>{formatTimestamp(snapshot.createdAt)}</b><span>{snapshot.reason}</span><small>{snapshot.counts.tasks} tasks · {snapshot.counts.decisions} decisions · {snapshot.counts.risks} risks</small></div><button className="secondary" onClick={() => restoreSnapshot(snapshot)}>Restore</button><button className="text-danger" onClick={() => { if (confirm('Delete this local recovery snapshot?')) { try { setSnapshots(deleteRecoverySnapshot(snapshot.id)) } catch (error) { setNotice(`Snapshot deletion failed: ${error instanceof Error ? error.message : 'Unknown error'}.`) } } }}>Delete</button></article>) : <Empty>No local recovery snapshots are available.</Empty>}</div></section>
    <section><h3>Local activity history</h3><p>This is a bounded local history, not an enterprise-grade audit trail.</p><div className="history-list">{data.history.length ? data.history.slice(0, 25).map(entry => <div key={entry.id}><span>{new Date(entry.timestamp).toLocaleString()}</span><b>{entry.recordType} {entry.recordId} · {entry.field}</b><small>{JSON.stringify(entry.previousValue)} → {JSON.stringify(entry.newValue)}</small></div>) : <Empty>No meaningful changes have been recorded since history was enabled.</Empty>}</div></section>
  </div></aside></div>
}

export default function App() {
  const loaded = useMemo(loadData, [])
  const [data, setData] = useState<AppData>(loaded.data)
  const [view, setView] = useState<ViewId>('command')
  const [editing, setEditing] = useState<Task | null>(null)
  const [taskQuickView, setTaskQuickView] = useState('all')
  const [governanceTab, setGovernanceTab] = useState('decisions')
  const [notice, setNotice] = useState(loaded.message ?? '')
  const [metadata, setMetadata] = useState<StorageMetadata>(() => readStorageMetadata())
  const [snapshots, setSnapshots] = useState<RecoverySnapshot[]>(() => readSnapshots())
  const [dataPanelOpen, setDataPanelOpen] = useState(false)
  const [saveError, setSaveError] = useState('')
  const historyBaseline = useRef<AppData>(loaded.data)
  useEffect(() => {
    if (!loaded.persistent) return
    try {
      setMetadata(saveAppData(data))
      setSaveError('')
    } catch (error) {
      const message = `Automatic save failed: ${error instanceof Error ? error.message : 'browser storage is unavailable'}. Changes remain available in this session; export a backup before closing.`
      setSaveError(message)
      setNotice(message)
    }
  }, [data, loaded.persistent])
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const changes = meaningfulChanges(historyBaseline.current, data)
      historyBaseline.current = data
      if (changes.length) setData(current => appendHistory(current, changes))
    }, 650)
    return () => window.clearTimeout(timer)
  }, [data])
  const openAdd = () => setEditing({
    id: `T${String(Math.max(0, ...data.tasks.map(t => Number(t.id.replace(/\D/g, '')) || 0)) + 1).padStart(2, '0')}`,
    title: '', description: '', workstreamId: data.workstreams[0].id, priority: 'P1', pmRole: 'Facilitate',
    owner: '', partners: '', startDate: '', dueDate: '', dateConfidence: 'To be confirmed',
    status: 'Not verified', definitionOfDone: '', dependencyIds: [], notes: '', nextAction: '', followUpDate: '', waitingOn: '', evidenceLink: '', acceptedOwner: '', confirmedCommitmentDate: '', lastUpdated: todayIso(), completionDate: null, archived: false,
  })
  const saveTask = (task: Task) => {
    const missingDependencies = task.dependencyIds.filter(id => !data.tasks.some(item => item.id === id))
    if (missingDependencies.length) {
      setNotice(`Cannot save ${task.id}. Unknown dependency IDs: ${missingDependencies.join(', ')}.`)
      return
    }
    if (wouldCreateDependencyCycle(task.id, task.dependencyIds, data.tasks)) {
      setNotice(`Cannot save ${task.id}. Self-links and circular dependencies are not allowed.`)
      return
    }
    setData(d => {
      const existing = d.tasks.find(item => item.id === task.id)
      const normalized = normalizePhase3Task(task)
      const updated = existing && existing.status !== 'Done' && normalized.status === 'Done'
        ? { ...normalized, previousStatus: existing.status }
        : normalized
      return { ...d, tasks: existing ? d.tasks.map(item => item.id === task.id ? updated : item) : [...d.tasks, updated] }
    })
    setEditing(null); setNotice(`${task.id} saved across all views.`)
  }
  const openTaskView = (quickView: string) => { setTaskQuickView(quickView); setView('tasks') }
  const archiveTask = (task: Task) => {
    try {
      setSnapshots(createRecoverySnapshot(`Before archiving task ${task.id}`, data))
      setData(current => ({ ...current, tasks: current.tasks.map(item => item.id === task.id ? { ...item, archived: true, lastUpdated: todayIso() } : item) }))
      setEditing(null)
      setNotice(`${task.id} archived after a local recovery snapshot was created.`)
    } catch (error) {
      setNotice(`${task.id} was not archived because a recovery snapshot could not be created: ${error instanceof Error ? error.message : 'browser storage is unavailable'}.`)
    }
  }
  const archiveRisk = (risk: Risk) => {
    try {
      setSnapshots(createRecoverySnapshot(`Before archiving risk ${risk.id}`, data))
      setData(current => ({ ...current, risks: current.risks.map(item => item.id === risk.id ? { ...item, archived: true } : item) }))
      setNotice(`${risk.id} archived after a local recovery snapshot was created.`)
    } catch (error) {
      setNotice(`${risk.id} was not archived because a recovery snapshot could not be created: ${error instanceof Error ? error.message : 'browser storage is unavailable'}.`)
    }
  }
  const page = view === 'command' ? <CommandCenter data={data} setData={setData} openTask={setEditing} setView={setView} openTaskView={openTaskView}/>
    : view === 'timeline' ? <Timeline data={data} setData={setData} openTask={setEditing}/>
    : view === 'weekly' ? <Weekly data={data} setData={setData} openTask={setEditing}/>
    : view === 'tasks' ? <TaskRegister data={data} setData={setData} openTask={setEditing} addTask={openAdd} quickView={taskQuickView} setQuickView={setTaskQuickView}/>
    : view === 'decisions' ? <DecisionsView data={data} setData={setData} openTask={setEditing} activeTab={governanceTab} setActiveTab={setGovernanceTab}/>
    : view === 'risks' ? <RisksView data={data} setData={setData} archiveRisk={archiveRisk}/>
    : <WorkstreamsView data={data} openTask={setEditing}/>
  return <div className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">HT</span><div><b>Hiring Transformation</b><span>PM Command Center</span></div></div><nav aria-label="Primary navigation">{views.map(v => <button key={v.id} className={view === v.id ? 'active' : ''} onClick={() => setView(v.id)}>{v.label}</button>)}</nav><div className="top-actions"><span className={`storage ${saveError ? 'error' : loaded.persistent ? 'saved' : 'session'}`} title={saveError || (metadata.lastSuccessfulSave ? `Last saved ${new Date(metadata.lastSuccessfulSave).toLocaleString()}` : 'Not saved yet')}><i/>{saveError ? 'Save failed' : loaded.persistent ? 'Browser-local' : 'Session only'}</span><button className="secondary" onClick={() => setDataPanelOpen(true)}>Data</button><button className="primary" onClick={openAdd}>+ Add task</button></div></header>
    <div className="contextbar"><div><span>Today</span><b>{new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</b></div><label><span>Workstream</span><select value={data.preferences.workstreamFilter} onChange={e => setData(d => ({ ...d, preferences: { ...d.preferences, workstreamFilter: e.target.value } }))}><option value="all">All workstreams</option>{data.workstreams.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label><label><span>Selected week</span><select value={data.preferences.selectedWeek} onChange={e => setData(d => ({ ...d, preferences: { ...d.preferences, selectedWeek: Number(e.target.value) } }))}>{weeks.map((w, i) => <option value={i} key={w.label}>{w.label}</option>)}</select></label><div className="context-note"><b>Personal PM workspace</b><span>Monday.com remains shared governance</span></div></div>
    {notice && <div className="notice" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss message">×</button></div>}
    <main>{page}</main>
    {editing && <TaskDrawer task={editing} workstreams={data.workstreams} onSave={saveTask} onClose={() => setEditing(null)} onArchive={archiveTask}/>}
    {dataPanelOpen && <DataManagement data={data} setData={setData} metadata={metadata} setMetadata={setMetadata} snapshots={snapshots} setSnapshots={setSnapshots} quickView={taskQuickView} setNotice={setNotice} onClose={() => setDataPanelOpen(false)}/>}
  </div>
}
