import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { currentWeekIndex, initialData, weeks } from './data'
import { glossary, type GlossaryKey } from './glossary'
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
const statuses: TaskStatus[] = ['Not verified', 'Not started', 'In progress', 'Waiting on others', 'Blocked', 'Done', 'Deferred']
const statusLabel = (value: string) => value === 'Done' ? 'Completed' : value

function cloneInitial(): AppData {
  return JSON.parse(JSON.stringify(initialData)) as AppData
}

function normalizePhase3Task(task: Task): Task {
  return {
    ...task,
    notes: task.id === 'T01' && task.notes === 'Phase 2 synchronization validation.' ? '' : task.notes,
    nextAction: task.nextAction ?? '',
    blockerReason: task.blockerReason ?? '',
    followUpDate: task.followUpDate ?? '',
    waitingOn: task.waitingOn ?? '',
    evidenceLink: task.evidenceLink ?? '',
    acceptedOwner: task.acceptedOwner ?? '',
    confirmedCommitmentDate: task.confirmedCommitmentDate ?? '',
    deferredAt: task.deferredAt ?? '',
    deferralReason: task.deferralReason ?? '',
    deferralReviewDate: task.deferralReviewDate ?? '',
    revisedDueDate: task.revisedDueDate ?? '',
  }
}

function migratePhase3(raw: Record<string, unknown>): Record<string, unknown> {
  const tasks = Array.isArray(raw.tasks) ? raw.tasks as Task[] : []
  return { ...raw, version: 3, tasks: tasks.map(normalizePhase3Task) }
}

export function migratePhase4(raw: Record<string, unknown>): AppData {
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
    version: 6,
    tasks,
    milestones,
    decisions,
    risks,
    readiness: (raw.readiness as AppData['readiness'] | undefined) ?? seed.readiness,
    coverage: (raw.coverage as AppData['coverage'] | undefined) ?? seed.coverage,
    preferences: {
      ...seed.preferences,
      ...((raw.preferences as Partial<AppData['preferences']> | undefined) ?? {}),
    },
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
    if (!saved) return {
      data: cloneInitial(),
      persistent: true,
      message: 'No saved workspace was found for this browser origin. Default production records were initialized locally. If the preview origin changed, return to the prior origin to export a JSON backup, or restore an existing JSON backup from Data Management.',
    }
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
      try { createRecoverySnapshot('Before schema version 6 migration', parsed as unknown as AppData) }
      catch { return { data: migratePhase4(parsed), persistent: true, message: 'Schema upgraded, but browser storage could not create the migration recovery snapshot. Export a JSON backup now.' } }
      return { data: migratePhase4(parsed), persistent: true, message: 'A local recovery snapshot was created before upgrading to schema version 6.' }
    }
    if (parsed.version === 5) {
      try { createRecoverySnapshot('Before schema version 6 migration', parsed as unknown as AppData) }
      catch { return { data: migratePhase4(parsed), persistent: true, message: 'Schema upgraded, but browser storage could not create the migration recovery snapshot. Export a JSON backup now.' } }
      return { data: migratePhase4(parsed), persistent: true, message: 'A local recovery snapshot was created before upgrading to schema version 6. Existing records and statuses were preserved.' }
    }
    if (parsed.version !== 6) throw new Error('Unsupported backup')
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
  const descriptions: Record<string, string> = {
    'Not verified': glossary.notVerified.definition,
    Blocked: glossary.blocked.definition,
    'Planning risk': glossary.planningRisk.definition,
    Deferred: glossary.deferred.definition,
    Proposed: glossary.proposed.definition,
    'Ready to act': glossary.readyToAct.definition,
    'Waiting on prerequisite': glossary.waitingPrerequisite.definition,
    'Waiting on others': glossary.waitingOthers.definition,
  }
  return <span className={`pill pill-${value.toLowerCase().replace(/ /g, '-')}`} title={descriptions[value]}><span className="pill-dot" />{statusLabel(value)}</span>
}

function StatusSelect({ value, onChange, label }: { value: TaskStatus; onChange: (status: TaskStatus) => void; label: string }) {
  return <select className={`status-pill-select status-${value.toLowerCase().replace(/ /g, '-')}`} aria-label={label} value={value} onChange={event => onChange(event.target.value as TaskStatus)}>
    {statuses.map(status => <option value={status} key={status}>{statusLabel(status)}</option>)}
  </select>
}

function Confidence({ value }: { value: string }) {
  return <span className={`confidence ${value === 'Proposed' ? 'proposed' : ''}`}>{value}</span>
}

function Section({ title, eyebrow, action, children, className = '', helpKey }: { title: string; eyebrow?: string; action?: React.ReactNode; children: React.ReactNode; className?: string; helpKey?: GlossaryKey }) {
  return <section className={`panel ${className}`}>
    <header className="section-head"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}{helpKey && <HelpInfo glossaryKey={helpKey}/>}</h2></div>{action}</header>
    {children}
  </section>
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>
}

function FloatingOverlay({ anchorRef, open, id, className, children }: { anchorRef: React.RefObject<HTMLElement | null>; open: boolean; id: string; className: string; children: React.ReactNode }) {
  const overlayRef = useRef<HTMLSpanElement>(null)
  const [position, setPosition] = useState({ left: -1000, top: -1000, width: 320, placement: 'bottom' })
  useLayoutEffect(() => {
    if (!open) return
    let frame = 0
    const update = () => {
      const anchor = anchorRef.current
      if (!anchor) return
      const edge = 12
      const gap = 8
      const width = Math.min(340, Math.max(0, window.innerWidth - edge * 2))
      const rect = anchor.getBoundingClientRect()
      const height = overlayRef.current?.offsetHeight ?? 120
      const below = window.innerHeight - rect.bottom - edge
      const above = rect.top - edge
      const placement = below >= height + gap || below >= above ? 'bottom' : 'top'
      const desiredTop = placement === 'bottom' ? rect.bottom + gap : rect.top - height - gap
      const top = Math.max(edge, Math.min(desiredTop, window.innerHeight - height - edge))
      const desiredLeft = rect.left + rect.width / 2 - width / 2
      const left = Math.max(edge, Math.min(desiredLeft, window.innerWidth - width - edge))
      setPosition({ left, top, width, placement })
    }
    update()
    frame = window.requestAnimationFrame(update)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchorRef, open])
  if (!open) return null
  return createPortal(<span ref={overlayRef} className={`floating-overlay ${className}`} id={id} role="tooltip" data-placement={position.placement} style={{ left: position.left, top: position.top, width: position.width }}>{children}</span>, document.body)
}

function HelpInfo({ glossaryKey, label }: { glossaryKey: GlossaryKey; label?: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const anchorRef = useRef<HTMLButtonElement>(null)
  const item = glossary[glossaryKey]
  useEffect(() => {
    if (!open) return
    const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [open])
  return <span className="help-info" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
    <button ref={anchorRef} type="button" aria-label={label ?? `About ${item.term}`} aria-expanded={open} aria-describedby={open ? id : undefined} onClick={() => setOpen(true)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>i</button>
    <FloatingOverlay anchorRef={anchorRef} open={open} id={id} className="help-popover"><b>{item.term}</b>{item.definition}</FloatingOverlay>
  </span>
}

function PageHeader({ eyebrow, title, purpose, action }: { eyebrow: string; title: string; purpose: string; action?: React.ReactNode }) {
  return <div className="page-intro"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{purpose}</p></div>{action}</div>
}

function DependencyLink({ task, openTask, state }: { task: Task; openTask: (task: Task) => void; state?: 'outstanding' | 'satisfied' }) {
  const [previewOpen, setPreviewOpen] = useState(false)
  const previewId = useId()
  const anchorRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!previewOpen) return
    const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape') setPreviewOpen(false) }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [previewOpen])
  return <span className="dependency-link-wrap" onMouseEnter={() => setPreviewOpen(true)} onMouseLeave={() => setPreviewOpen(false)}>
    <button ref={anchorRef} className={`dependency-link ${state ?? ''}`} onClick={() => openTask(task)} onFocus={() => setPreviewOpen(true)} onBlur={() => setPreviewOpen(false)} aria-label={`Open prerequisite ${task.title}`} aria-describedby={previewOpen ? previewId : undefined}>
      <span>{task.title}</span><small>{task.id}{state ? ` · ${state}` : ''}</small>
    </button>
    <FloatingOverlay anchorRef={anchorRef} open={previewOpen} id={previewId} className="dependency-preview"><b>{task.title}</b><small>{task.id} · {task.owner}</small><small>{task.pmRole} · Due {formatDate(task.dueDate)}</small><small>{statusLabel(task.status)} · {task.dateConfidence}</small>{task.nextAction && <small>Next: {task.nextAction}</small>}</FloatingOverlay>
  </span>
}

function DependencySummary({ task, tasks, openTask }: { task: Task; tasks: Task[]; openTask: (task: Task) => void }) {
  const outstanding = task.dependencyIds.map(id => tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item && item.status !== 'Done'))
  const missing = task.dependencyIds.filter(id => !tasks.some(item => item.id === id))
  const recorded = task.dependencyIds.map(id => tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item))
  if (!outstanding.length && !missing.length) {
    if (recorded.length) return <span className="dependency-state satisfied">Dependency satisfied</span>
    if (task.status === 'Deferred') return <span className="dependency-state inactive">No recorded prerequisites · deferred</span>
    if (task.status === 'Done') return <span className="dependency-state satisfied">No outstanding prerequisite</span>
    return <span className="dependency-state ready">Ready to act</span>
  }
  if (outstanding.length <= 2 && !missing.length) return <span className="dependency-links">{outstanding.map(item => <DependencyLink task={item} openTask={openTask} state="outstanding" key={item.id}/>)}</span>
  return <details className="dependency-expander"><summary>{outstanding.length + missing.length} outstanding prerequisites</summary><div>{outstanding.map(item => <DependencyLink task={item} openTask={openTask} state="outstanding" key={item.id}/>)}{missing.map(id => <span className="missing-link" key={id}>Missing reference: {id}</span>)}</div></details>
}

function ExecutionContext({ task, tasks, openTask }: { task: Task; tasks: Task[]; openTask: (task: Task) => void }) {
  const lines: { label: string; value: string }[] = []
  if (task.status === 'In progress') {
    if (task.nextAction) lines.push({ label: 'Next action', value: task.nextAction })
    else if (task.notes) lines.push({ label: 'Notes', value: task.notes })
  } else if (task.status === 'Waiting on others') {
    if (task.waitingOn) lines.push({ label: 'Waiting on', value: task.waitingOn })
    if (task.nextAction) lines.push({ label: 'Required action or information', value: task.nextAction })
    if (task.followUpDate) lines.push({ label: 'Follow-up date', value: formatDate(task.followUpDate) })
    if (!task.waitingOn && !task.nextAction && task.notes) lines.push({ label: 'Notes', value: task.notes })
  } else if (task.status === 'Blocked') {
    if (task.blockerReason) lines.push({ label: 'Blocker', value: task.blockerReason })
    if (task.waitingOn) lines.push({ label: 'Waiting on', value: task.waitingOn })
    if (task.nextAction) lines.push({ label: 'Required resolution', value: task.nextAction })
    else if (!task.blockerReason && task.notes) lines.push({ label: 'Notes', value: task.notes })
  } else if (task.status === 'Deferred') {
    if (task.deferralReason) lines.push({ label: 'Deferral reason', value: task.deferralReason })
    if (task.deferralReviewDate) lines.push({ label: 'Review date', value: formatDate(task.deferralReviewDate) })
  } else if (task.status === 'Done') {
    if (task.notes) lines.push({ label: 'Completion summary', value: task.notes })
    if (task.evidenceLink) lines.push({ label: 'Evidence', value: task.evidenceLink })
  } else if (task.status === 'Not started' && task.nextAction) {
    lines.push({ label: 'Next action', value: task.nextAction })
  } else if (task.status === 'Not verified') {
    lines.push({ label: 'Status', value: 'Status confirmation required' })
  }
  const outstanding = task.dependencyIds.map(id => tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item && item.status !== 'Done'))
  return <div className="execution-context-cell">
    {lines.slice(0, 1).map(line => <span className={line.label === 'Blocker' ? 'context-line blocker' : 'context-line'} key={line.label}><b>{line.label}</b>{line.value}</span>)}
    {(lines.length > 1 || outstanding.length > 0) && <details><summary>More context</summary><div>{lines.slice(1).map(line => <span className="context-line" key={line.label}><b>{line.label}</b>{line.value}</span>)}{outstanding.length > 0 && <span className="context-prerequisites"><b>Outstanding prerequisites</b>{outstanding.map(item => <DependencyLink task={item} openTask={openTask} state="outstanding" key={item.id}/>)}</span>}</div></details>}
    {!lines.length && !outstanding.length && <span className="context-empty">No execution context recorded.</span>}
    <button className="context-open" onClick={() => openTask(task)}>Open details</button>
  </div>
}

function HelpDrawer({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('')
  const entries = Object.entries(glossary).filter(([, item]) => `${item.term} ${item.definition}`.toLowerCase().includes(query.toLowerCase()))
  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [onClose])
  return <div className="data-panel-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <aside className="help-drawer" role="dialog" aria-modal="true" aria-labelledby="quick-start-title">
      <header><div><span className="eyebrow">Personal execution guidance</span><h2 id="quick-start-title">Quick Start & Help</h2></div><button onClick={onClose} aria-label="Close help">×</button></header>
      <div className="help-drawer-body">
        <section><h3>What this workspace is for</h3><p>Use the PM Command Center to prioritize personal execution, coordinate stakeholders and maintain governance context. Monday.com remains shared program governance. The Activation Dashboard remains the source for activation and adoption reporting; no automated integrations are implied.</p></section>
        <section><h3>Navigate with intent</h3><p><b>Command Center</b> identifies immediate attention. <b>Weekly Execution</b> is the daily working view. <b>Task Register</b> manages complete responsibility records. Timeline, Decisions, Risks and Workstreams provide planning context without duplicating records.</p></section>
        <section><h3>Recommended daily workflow</h3><ol><li>Review Focus Today.</li><li>Open Weekly Execution.</li><li>Update next actions and statuses.</li><li>Review stakeholder dependencies.</li><li>Coordinate or escalate unresolved issues.</li></ol></section>
        <section><h3>Recommended weekly workflow</h3><ol><li>Review upcoming milestones.</li><li>Confirm stakeholder commitments.</li><li>Prepare decisions for weekly alignment.</li><li>Update shared governance in Monday.com.</li><li>Export a fresh JSON backup.</li></ol></section>
        <section><h3>PM roles</h3><div className="help-role-grid">{(['own', 'facilitate', 'monitor'] as GlossaryKey[]).map(key => <div key={key}><b>{glossary[key].term}</b><p>{glossary[key].definition}</p></div>)}</div></section>
        <section><h3>Data safety</h3><p>{glossary.browserStorage.definition} {glossary.jsonBackup.definition} Open <b>Data</b> in the header to export, restore, inspect snapshots or run integrity checks.</p></section>
        <section><label className="glossary-search">Search glossary<input value={query} onChange={event => setQuery(event.target.value)} placeholder="Status, role, dependency…"/></label><div className="glossary-list">{entries.map(([key, item]) => <article key={key}><b>{item.term}</b><p>{item.definition}</p></article>)}</div></section>
      </div>
    </aside>
  </div>
}

function Kpi({ tone, label, helpKey, value, detail, onClick, children }: { tone: string; label: string; helpKey: GlossaryKey; value?: React.ReactNode; detail?: React.ReactNode; onClick: () => void; children?: React.ReactNode }) {
  return <article className={`kpi ${tone}`}><div className="kpi-heading"><span className="kpi-label">{label}</span><HelpInfo glossaryKey={helpKey}/></div><button className="kpi-action" onClick={onClick} aria-label={`${label}: open related records`}>{value != null && <strong>{value}</strong>}{detail && <small>{detail}</small>}{children}</button></article>
}

function taskWithRequestedStatus(task: Task, status: TaskStatus): Task | null {
  if (status === 'Blocked' && task.status !== 'Blocked') {
    const reason = window.prompt('Blocker reason (required)')
    return reason?.trim() ? { ...withTaskStatus(task, status), blockerReason: reason.trim() } : null
  }
  if (status === 'Deferred' && task.status !== 'Deferred') {
    const reason = window.prompt('Deferral reason (required)')
    if (!reason?.trim()) return null
    const reviewDate = window.prompt('Optional deferral review date (YYYY-MM-DD)', task.deferralReviewDate)
    return { ...withTaskStatus(task, status), deferralReason: reason.trim(), deferralReviewDate: reviewDate?.trim() ?? '' }
  }
  return withTaskStatus(task, status)
}

function calendarWeek(date = todayIso()) {
  const start = new Date(`${date}T12:00:00`)
  const day = start.getDay()
  start.setDate(start.getDate() - (day === 0 ? 6 : day - 1))
  const end = new Date(start)
  end.setDate(end.getDate() + 6)
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) }
}

function ExecutionProgress({ data, setData, openTask, openTaskView }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; openTask: (task: Task) => void; openTaskView: (view: string) => void }) {
  const bounds = calendarWeek()
  const [priorWorkstream, setPriorWorkstream] = useState('all')
  const [priorWeek, setPriorWeek] = useState('all')
  const completedThisWeek = data.tasks.filter(task => !task.archived && task.status === 'Done' && task.completionDate && task.completionDate >= bounds.start && task.completionDate <= bounds.end).sort((a, b) => (b.completionDate ?? '').localeCompare(a.completionDate ?? ''))
  const deferred = data.tasks.filter(task => !task.archived && task.status === 'Deferred')
  const prior = data.tasks.filter(task => !task.archived && task.status === 'Done' && task.completionDate && task.completionDate < bounds.start)
  const weeksAvailable = [...new Set(prior.map(task => task.completionDate!.slice(0, 7)))].sort().reverse()
  const filteredPrior = prior.filter(task => (priorWorkstream === 'all' || task.workstreamId === priorWorkstream) && (priorWeek === 'all' || task.completionDate?.startsWith(priorWeek)))
  const row = (task: Task, detail: React.ReactNode, action?: React.ReactNode) => <div className="progress-task" key={task.id}><button onClick={() => openTask(task)}><span className="task-main"><b>{task.title}</b><small>{task.id} · {data.workstreams.find(item => item.id === task.workstreamId)?.name} · {task.pmRole}</small></span></button><StatusPill value={task.status}/><span className="progress-detail">{detail}</span>{action}</div>
  return <Section title="Execution Progress" eyebrow={`${completedThisWeek.length} completed this week · ${deferred.length} deferred`} helpKey="executionProgress">
    <div className="progress-sections">
      <details open><summary>Completed This Week <span>{completedThisWeek.length}</span><HelpInfo glossaryKey="completedThisWeek"/></summary><div>{completedThisWeek.length ? completedThisWeek.slice(0, 5).map(task => row(task, `Completed ${formatDate(task.completionDate!)}`, <button className="link-button" onClick={() => setData(current => ({ ...current, tasks: current.tasks.map(item => item.id === task.id ? toggleTaskCompletion(item) : item) }))}>Undo completion</button>)) : <Empty>No responsibilities have been completed during the current week.</Empty>}</div></details>
      <details open><summary>Deferred Responsibilities <span>{deferred.length}</span><HelpInfo glossaryKey="deferred"/></summary><div>{deferred.length ? deferred.slice(0, 5).map(task => row(task, <span className="deferral-context"><span><b>Reason</b>{task.deferralReason || 'Not recorded for this existing deferral'}</span><span><b>Original due date</b>{formatDate(task.dueDate)}</span><span><b>Review date</b>{task.deferralReviewDate ? formatDate(task.deferralReviewDate) : 'Not established'}</span>{task.revisedDueDate && <span><b>Revised due date</b>{formatDate(task.revisedDueDate)}</span>}</span>, <button className="link-button" onClick={() => setData(current => ({ ...current, tasks: current.tasks.map(item => item.id === task.id ? withTaskStatus(item, item.previousStatus && !['Done', 'Deferred'].includes(item.previousStatus) ? item.previousStatus : 'In progress') : item) }))}>Resume</button>)) : <Empty>No deferred responsibilities recorded.</Empty>}</div></details>
      <details open={data.preferences.priorCompletedExpanded} onToggle={event => { const open = event.currentTarget.open; setData(current => ({ ...current, preferences: { ...current.preferences, priorCompletedExpanded: open } })) }}><summary>Completed in Prior Weeks <span>{prior.length}</span><HelpInfo glossaryKey="priorCompleted"/></summary><div className="prior-completed-tools"><select aria-label="Filter completed by month" value={priorWeek} onChange={event => setPriorWeek(event.target.value)}><option value="all">All completion months</option>{weeksAvailable.map(value => <option value={value} key={value}>{value}</option>)}</select><select aria-label="Filter completed by workstream" value={priorWorkstream} onChange={event => setPriorWorkstream(event.target.value)}><option value="all">All workstreams</option>{data.workstreams.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select><button className="secondary" onClick={() => openTaskView('completed')}>View All Completed</button></div><div>{filteredPrior.slice(0, 5).map(task => row(task, `Completed ${formatDate(task.completionDate!)}`))}{!filteredPrior.length && <Empty>No completed responsibilities match these historical filters.</Empty>}</div></details>
    </div>
  </Section>
}

function CommandCenter({ data, setData, openTask, setView, openTaskView, focusTimeline }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; openTask: (task: Task) => void; setView: (v: ViewId) => void; openTaskView: (view: string) => void; focusTimeline: (milestoneId: string | null) => void }) {
  const m = metrics(data)
  const nonArchivedCount = data.tasks.filter(task => !task.archived).length
  const deferredCount = data.tasks.filter(task => !task.archived && task.status === 'Deferred').length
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
  const upcomingFollowUps = data.tasks.filter(task => !task.archived && !['Done', 'Deferred'].includes(task.status) && task.followUpDate && task.followUpDate >= today).sort((a, b) => a.followUpDate.localeCompare(b.followUpDate)).slice(0, 5)
  const dueDeferralReviews = data.tasks.filter(task => !task.archived && task.status === 'Deferred' && task.deferralReviewDate && task.deferralReviewDate <= today)
  const openDecisions = data.decisions.filter(decision => !['Resolved', 'Deferred'].includes(decision.status)).slice(0, 4)
  const unresolvedRisks = data.risks.filter(risk => !risk.archived && risk.status !== 'Resolved' && ['High', 'Critical'].includes(risk.severity))
  const readiness = data.milestones.find(milestone => milestone.id === 'M03')
  const updateStatus = (id: string, status: TaskStatus) => setData(current => {
    const selected = current.tasks.find(task => task.id === id)
    if (!selected) return current
    const updated = taskWithRequestedStatus(selected, status)
    return updated ? { ...current, tasks: current.tasks.map(task => task.id === id ? updated : task) } : current
  })
  const toggle = (id: string) => setData(current => ({ ...current, tasks: current.tasks.map(task => task.id === id ? toggleTaskCompletion(task) : task) }))
  const focusRows = (tasks: Task[], state: 'ready' | 'waiting') => tasks.length ? tasks.map(task => { const prerequisiteTitles = task.dependencyIds.map(id => data.tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item && item.status !== 'Done')).map(item => item.title); return <div className="focus-row" key={task.id}>
    <input aria-label={`Mark ${task.title} complete`} type="checkbox" checked={task.status === 'Done'} onChange={() => toggle(task.id)}/>
    <span className={`priority ${task.priority}`}>{task.priority}</span>
    <button className="focus-title" onClick={() => openTask(task)}><b>{task.title}</b><small>{task.id} · Due {formatDate(task.dueDate)} · {task.pmRole} · {task.owner}{prerequisiteTitles.length ? ` · Waiting on: ${prerequisiteTitles.join(', ')}` : task.waitingOn ? ` · Waiting on: ${task.waitingOn}` : ''}{task.followUpDate ? ` · Follow-up ${formatDate(task.followUpDate)}` : ''}</small>{task.status === 'Blocked' && <span className="blocker-context">Blocker: {task.blockerReason || task.waitingOn || task.notes || 'Reason not recorded'}</span>}{task.nextAction && <span className="next-action-context">Next action: {task.nextAction}</span>}{task.status === 'Waiting on others' && !task.nextAction && task.notes && <span className="next-action-context">Context: {task.notes}</span>}</button>
    <span className={`action-state ${task.status === 'Blocked' ? 'blocked' : state}`}>{task.status === 'Blocked' ? 'PM intervention' : task.status === 'Waiting on others' ? 'Waiting on others' : state === 'waiting' ? 'Waiting on prerequisite' : 'Ready to act'}</span>
    <StatusSelect value={task.status} label={`Status for ${task.id}`} onChange={status => updateStatus(task.id, status)}/>
  </div> }) : <Empty>{state === 'ready' ? 'No responsibilities match the immediate focus rules. Review upcoming milestones.' : 'No stakeholder follow-ups or outstanding prerequisites require near-term attention.'}</Empty>
  return <div className="page-stack">
    <PageHeader eyebrow="Personal execution workspace" title="Command Center" purpose="Identify what requires your attention, what is at risk and what comes next." action={<div className="as-of">Planning horizon<br/><strong>Dec 7, 2026 – Jan 31, 2027</strong></div>}/>
    <div className="kpi-grid">
      <Kpi tone="blue" label="Active Responsibilities" helpKey="responsibilities" value={m.total} detail={`${nonArchivedCount} total non-archived · ${deferredCount} deferred · ${m.unverified} not verified`} onClick={() => openTaskView('all')}/>
      <Kpi tone="teal" label="Completion" helpKey="overallCompletion" value={`${m.done} / ${m.total}`} detail={`${m.completion}% overall · ${m.reviewedCompletion == null ? 'Unverified' : `${m.reviewedCompletion}% reviewed (${m.reviewed})`}`} onClick={() => openTaskView('completed')}/>
      <Kpi tone="amber" label="Critical Path" helpKey="criticalPath" value={m.critical} detail="Outstanding P0 responsibilities" onClick={() => openTaskView('critical')}/>
      <Kpi tone="red" label="Overdue and Blocked" helpKey="overdue" onClick={() => openTaskView('overdueBlocked')}><div className="split-kpi"><span><b>{m.overdue}</b><small>Overdue</small></span><span><b>{m.blocked}</b><small>Blocked</small></span></div></Kpi>
      <Kpi tone="blue" label="Next Critical Milestone" helpKey="milestoneHealth" value={nextMilestone ? formatDate(nextMilestone.date).replace(', 2026', '').replace(', 2027', '') : 'None'} detail={`${nextMilestone?.title ?? 'No upcoming milestone'} · ${nextMilestone ? milestoneHealth(nextMilestone, data) : ''}`} onClick={() => focusTimeline(nextMilestone?.id ?? null)}/>
      <Kpi tone="green" label="Target Go-live" helpKey="goLive" value="Jan 11" detail={`2027 · readiness dependent · ${readiness ? milestoneHealth(readiness, data) : 'Not verified'}`} onClick={() => focusTimeline('M04')}/>
    </div>
    <Section title="Master Timeline" eyebrow="Milestone sequence · not a proportional date scale" action={<button className="link-button" onClick={() => setView('timeline')}>View proportional roadmap →</button>}>
      <div className="milestone-sequence-wrap"><div className="milestone-sequence">{data.milestones.map((item, index) => <button className="milestone-step" key={item.id} onClick={() => focusTimeline(item.id)}><span className="milestone-date">{formatDate(item.date)}{item.endDate ? <><i>to</i>{formatDate(item.endDate)}</> : null}</span><span className="milestone-track"><span className="milestone-node">{index + 1}</span></span><span className="milestone-copy"><b>{item.title}</b><Confidence value={item.confidence}/></span></button>)}</div></div>
    </Section>
    <div className="command-layout">
      <div className="command-primary">
        <Section title="Focus Today" eyebrow={`${ready.length + waiting.length} immediate priorities · ${formatDate(today)}`}>
          <div className="focus-section"><h3>Ready to Act <span>{ready.length}</span><HelpInfo glossaryKey="readyToAct"/></h3><div className="focus-list">{focusRows(ready, 'ready')}</div></div>
          <div className="focus-section"><h3>Waiting on Others or Dependencies <span>{waiting.length}</span><HelpInfo glossaryKey="waitingOthers"/></h3><div className="focus-list">{focusRows(waiting, 'waiting')}</div></div>
          {dueDeferralReviews.length > 0 && <div className="focus-section"><h3>Deferral Reviews Due <span>{dueDeferralReviews.length}</span><HelpInfo glossaryKey="deferralReview"/></h3><div className="focus-list">{dueDeferralReviews.map(task => <div className="focus-row deferral-review" key={task.id}><span className="priority P2">D</span><button className="focus-title" onClick={() => openTask(task)}><b>{task.title}</b><small>{task.id} · Review was due {formatDate(task.deferralReviewDate)} · {task.deferralReason || 'No retrospective reason recorded'}</small></button><StatusPill value="Deferred"/><button className="secondary" onClick={() => openTask(task)}>Review deferral</button></div>)}</div></div>}
        </Section>
        <ExecutionProgress data={data} setData={setData} openTask={openTask} openTaskView={openTaskView}/>
      </div>
      <aside className="command-secondary">
        <Section title="Decisions Requiring Alignment" eyebrow="Open register" action={<button className="link-button" onClick={() => setView('decisions')}>View all</button>}>
          {openDecisions.length ? <div className="compact-list">{openDecisions.map(decision => <div key={decision.id}><span className="id-badge">{decision.id}</span><b>{decision.title}</b><small>{decision.owner} · {formatDate(decision.targetDate)}</small></div>)}</div> : <Empty>No open decisions require alignment.</Empty>}
        </Section>
        <Section title="Risks & Blockers" eyebrow="High priority" action={<button className="link-button" onClick={() => setView('risks')}>View all</button>}>
          {unresolvedRisks.length ? <div className="compact-list">{unresolvedRisks.map(risk => <div key={risk.id}><span className="id-badge risk">{risk.id}</span><b>{risk.description}</b><small>{risk.owner} · {risk.status}</small></div>)}</div> : <Empty>No explicit high-priority blockers recorded. Outstanding prerequisites may still exist.</Empty>}
        </Section>
        <Section title="Upcoming Critical Path" eyebrow={`${upcomingCriticalTasks.length + upcomingCriticalMilestones.length} future priorities`} helpKey="criticalPath">
          <details open={data.preferences.upcomingCriticalExpanded} onToggle={event => { const open = event.currentTarget.open; setData(current => ({ ...current, preferences: { ...current.preferences, upcomingCriticalExpanded: open } })) }}><summary className="compact-summary">{data.preferences.upcomingCriticalExpanded ? 'Hide future P0 work' : 'Show future P0 work'}</summary><div className="upcoming-critical">{upcomingCriticalTasks.map(task => <button key={task.id} onClick={() => openTask(task)}><span className={`priority ${task.priority}`}>{task.priority}</span><span><b>{task.title}</b><small>{task.id} · {formatDate(task.dueDate)} · {task.pmRole}</small></span><StatusPill value={task.status}/></button>)}{upcomingCriticalMilestones.map(milestone => <button key={milestone.id} onClick={() => focusTimeline(milestone.id)}><span className="id-badge">{milestone.id}</span><span><b>{milestone.title}</b><small>{formatDate(milestone.date)} · {milestone.confidence}</small></span><StatusPill value={milestoneHealth(milestone, data)}/></button>)}</div></details>
        </Section>
        {upcomingFollowUps.length > 0 && <Section title="Upcoming Stakeholder Follow-ups" eyebrow={`${upcomingFollowUps.length} scheduled`} helpKey="waitingOthers"><div className="compact-list">{upcomingFollowUps.map(task => <div key={task.id}><span className="id-badge">{task.id}</span><button className="title-link" onClick={() => openTask(task)}>{task.title}</button><small>{formatDate(task.followUpDate)} · {task.waitingOn || task.owner}</small></div>)}</div></Section>}
      </aside>
    </div>
    <div className="dashboard-grid command-lower">
      <Section title="Weekly Progress" eyebrow="Reviewed completion by week" className="full">
        <div className="week-bars">{weeks.map(week => {
          const due = data.tasks.filter(task => task.dueDate >= week.start && task.dueDate <= week.end && !task.archived)
          const reviewed = due.filter(task => task.status !== 'Not verified')
          const done = due.filter(task => task.status === 'Done')
          const pct = reviewed.length ? Math.round(done.length / reviewed.length * 100) : 0
          return <div key={week.label}><span>{week.label}</span><div className="bar"><i style={{ width: `${pct}%` }} /></div><small>{reviewed.length ? `${pct}%` : 'Unverified'}</small></div>
        })}</div>
      </Section>
      <Section title="Upcoming Milestones" eyebrow="Health is derived" className="full">
        <div className="milestone-table">{data.milestones.map(item => <div key={item.id}><div className="date-box"><b>{new Date(`${item.date}T12:00:00`).toLocaleDateString('en-US', { month: 'short' })}</b><strong>{new Date(`${item.date}T12:00:00`).getDate()}</strong></div><span className="task-main"><b>{item.title}</b><small>{item.dependencyIds.length ? `Depends on ${item.dependencyIds.map(id => data.milestones.find(milestone => milestone.id === id)?.title ?? id).join(', ')}` : 'No milestone dependency'}</small></span><Confidence value={item.confidence} /><StatusPill value={milestoneHealth(item, data)} /></div>)}</div>
      </Section>
    </div>
  </div>
}

function TimelineTaskMark({ task, tasks, color, position, width, openTask, strategic = false }: { task: Task; tasks: Task[]; color: string; position: number; width: number; openTask: (task: Task) => void; strategic?: boolean }) {
  const [previewOpen, setPreviewOpen] = useState(false)
  const previewId = useId()
  const anchorRef = useRef<HTMLButtonElement>(null)
  const dependencies = task.dependencyIds.map(id => tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item))
  return <span className="timeline-mark-wrap" style={{ left: `${position}%`, width: task.startDate ? `${width}%` : undefined }}>
    <button
      ref={anchorRef}
      className={`${task.startDate ? 'timeline-activity' : 'timeline-deadline'} ${task.dateConfidence === 'Proposed' ? 'proposed' : ''} ${dependencies.length ? 'has-dependency' : ''} ${strategic ? 'strategic' : ''}`}
      style={{ borderColor: color, backgroundColor: task.startDate ? color : undefined }}
      onClick={() => openTask(task)}
      onMouseEnter={() => setPreviewOpen(true)}
      onMouseLeave={() => setPreviewOpen(false)}
      onFocus={() => setPreviewOpen(true)}
      onBlur={() => setPreviewOpen(false)}
      aria-label={`${task.title}, ${task.id}, due ${formatDate(task.dueDate)}`}
      aria-describedby={previewOpen ? previewId : undefined}
    ><span>{task.title}</span><small>{task.id}</small></button>
    <FloatingOverlay anchorRef={anchorRef} open={previewOpen} id={previewId} className="timeline-preview">
      <b>{task.title}</b>
      <small>{task.id} · Accountable owner: {task.owner}</small>
      <small>Due {formatDate(task.dueDate)}</small>
      <StatusPill value={task.status}/>
      <small>Date confidence: {task.dateConfidence}</small>
      <small>{dependencies.length ? `Depends on: ${dependencies.map(item => `${item.title} (${statusLabel(item.status)})`).join(', ')}` : 'No recorded task dependencies'}</small>
    </FloatingOverlay>
  </span>
}

function Timeline({ data, setData, openTask, targetId }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; openTask: (t: Task) => void; targetId: string | null }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const planStart = '2026-12-07'
  const planEnd = '2027-01-31'
  const totalDays = 55
  const mode = data.preferences.timelineMode
  const expanded = data.preferences.timelineExpandedWorkstreams
  const workstreamFilter = data.preferences.workstreamFilter
  const position = (date: string) => Math.max(0, Math.min(100, ((new Date(`${date}T12:00:00`).getTime() - new Date(`${planStart}T12:00:00`).getTime()) / (totalDays * 86400000)) * 100))
  const targetWorkstreams = data.milestones.find(milestone => milestone.id === targetId)?.workstreamIds ?? []
  const visibleWorkstreams = data.workstreams.filter(workstream => workstreamFilter === 'all' || workstream.id === workstreamFilter || targetWorkstreams.includes(workstream.id))
  const today = todayIso()
  const todayInRange = today >= planStart && today <= planEnd
  const todayPosition = position(today)
  const setPreference = (changes: Partial<AppData['preferences']>) => setData(current => ({ ...current, preferences: { ...current.preferences, ...changes } }))
  const toggleWorkstream = (id: string) => setPreference({ timelineExpandedWorkstreams: expanded.includes(id) ? expanded.filter(item => item !== id) : [...expanded, id] })
  const focusMilestone = (id: string) => {
    const marker = scrollRef.current?.querySelector<HTMLElement>(`[data-milestone-id="${id}"]`)
    if (marker) {
      marker.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' })
      marker.focus({ preventScroll: true })
      return
    }
    document.getElementById(`milestone-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  useEffect(() => {
    if (!targetId) return
    const frame = window.requestAnimationFrame(() => focusMilestone(targetId))
    return () => window.cancelAnimationFrame(frame)
  }, [targetId, mode, workstreamFilter])
  const scrollToToday = () => {
    if (!todayInRange || !scrollRef.current) return
    const viewport = scrollRef.current
    const trackWidth = viewport.scrollWidth - 300
    viewport.scrollTo({ left: Math.max(0, 300 + trackWidth * todayPosition / 100 - viewport.clientWidth / 2), behavior: 'smooth' })
  }
  const weekGrid = <div className="timeline-week-grid" aria-hidden="true">{weeks.map(week => <span key={week.label}/>)}</div>
  const milestoneMarks = (workstreamId: string) => data.milestones.filter(milestone => milestone.workstreamIds.includes(workstreamId)).map(milestone => {
    const width = milestone.endDate ? Math.max(1.4, position(milestone.endDate) - position(milestone.date)) : 0
    return <button
      key={milestone.id}
      data-milestone-id={milestone.id}
      className={`timeline-milestone ${milestone.endDate ? 'range' : ''} ${milestone.confidence === 'Proposed' ? 'proposed' : ''} ${targetId === milestone.id ? 'timeline-target-highlight' : ''}`}
      style={{ left: `${position(milestone.date)}%`, width: milestone.endDate ? `${width}%` : undefined }}
      onClick={() => document.getElementById(`milestone-${milestone.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
      title={`${milestone.title} · ${formatDate(milestone.date)}${milestone.endDate ? ` to ${formatDate(milestone.endDate)}` : ''} · ${milestone.confidence}`}
      aria-label={`${milestone.title}, ${milestone.id}, ${formatDate(milestone.date)}${milestone.endDate ? ` to ${formatDate(milestone.endDate)}` : ''}`}
    ><span>{milestone.title}</span><small>{milestone.id}</small></button>
  })
  return <div className="page-stack">
    <PageHeader eyebrow="Dec 7, 2026 – Jan 31, 2027" title="Master Timeline" purpose="Switch between delivery health and task-level execution without changing any recorded dates."/>
    <Section title="Proportional date-scale roadmap" eyebrow="Recorded dates are authoritative · 8 weekly periods">
      <div className="timeline-toolbar">
        <div className="timeline-mode" role="group" aria-label="Timeline view mode">
          <button className={mode === 'strategic' ? 'active' : ''} onClick={() => setPreference({ timelineMode: 'strategic' })}>Strategic Overview</button>
          <button className={mode === 'detailed' ? 'active' : ''} onClick={() => setPreference({ timelineMode: 'detailed' })}>Detailed Execution</button>
        </div>
        <label className="inline-filter">Workstream<select value={workstreamFilter} onChange={event => setPreference({ workstreamFilter: event.target.value })}><option value="all">All workstreams</option>{data.workstreams.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
        {mode === 'detailed' && <div className="timeline-expand-controls"><button className="secondary" onClick={() => setPreference({ timelineExpandedWorkstreams: visibleWorkstreams.map(item => item.id) })}>Expand all</button><button className="secondary" onClick={() => setPreference({ timelineExpandedWorkstreams: [] })}>Collapse all</button></div>}
        <button className="secondary timeline-today-button" disabled={!todayInRange} onClick={scrollToToday}>{todayInRange ? `Today · ${formatDate(today)}` : `Today (${formatDate(today)}) is outside plan`}</button>
      </div>
      <div className="timeline-legend" aria-label="Timeline legend">
        <span><i className="legend-activity"/>Recorded activity range</span>
        <span><i className="legend-deadline"/>Deadline only</span>
        <span><i className="legend-agreed"/>Agreed target</span>
        <span><i className="legend-proposed"/>Proposed</span>
        <span><i className="legend-dependency"/>Dependency</span>
        <span><i className="legend-today"/>Today</span>
      </div>
      <div className="timeline-scroll" ref={scrollRef}>
        <div className="timeline-grid">
          <div className="timeline-header">
            <div className="timeline-corner">{mode === 'strategic' ? 'Workstream and delivery health' : 'Workstream / responsibility'}</div>
            <div className="timeline-date-header">{weeks.map(week => <div key={week.label}><b>{week.label}</b><small>{formatDate(week.start)} – {formatDate(week.end)}</small></div>)}</div>
          </div>
          {visibleWorkstreams.map(workstream => {
            const tasks = data.tasks.filter(task => task.workstreamId === workstream.id && !task.archived)
            const p0Tasks = tasks.filter(task => task.priority === 'P0')
            const openP0 = p0Tasks.filter(task => !['Done', 'Deferred'].includes(task.status)).length
            const isExpanded = expanded.includes(workstream.id)
            if (mode === 'strategic') return <div className="timeline-row timeline-strategic-row" key={workstream.id}>
              <div className="timeline-label workstream-label"><i style={{ background: workstream.color }}/><span><b>{workstream.name}</b><small>{workstream.objective}</small><em>{openP0} open P0 · {tasks.length} responsibilities</em></span></div>
              <div className="timeline-track strategic-track">{weekGrid}{todayInRange && <i className="timeline-today-line" style={{ left: `${todayPosition}%` }}/>}
                {milestoneMarks(workstream.id)}
                {p0Tasks.map(task => <TimelineTaskMark key={task.id} task={task} tasks={data.tasks} color={workstream.color} position={position(task.startDate || task.dueDate)} width={Math.max(1.8, position(task.dueDate) - position(task.startDate || task.dueDate))} openTask={openTask} strategic/>)}
              </div>
            </div>
            return <div className="timeline-workstream-group" key={workstream.id}>
              <div className="timeline-row timeline-group-row">
                <button className="timeline-label workstream-label" onClick={() => toggleWorkstream(workstream.id)} aria-expanded={isExpanded}><span className="timeline-chevron">{isExpanded ? '−' : '+'}</span><i style={{ background: workstream.color }}/><span><b>{workstream.name}</b><small>{tasks.length} responsibilities · {workstream.owner}</small></span></button>
                <div className="timeline-track group-track">{weekGrid}{todayInRange && <i className="timeline-today-line" style={{ left: `${todayPosition}%` }}/>} {milestoneMarks(workstream.id)}</div>
              </div>
              {isExpanded && tasks.map(task => {
                const dependencies = task.dependencyIds.map(id => data.tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item))
                return <div className="timeline-row timeline-task-row" key={task.id}>
                  <button className="timeline-label task-label" onClick={() => openTask(task)}><span><b>{task.title}</b><small>{task.id} · {task.owner}</small><StatusPill value={task.status}/>{dependencies.length > 0 && <em>Depends on {dependencies.map(item => item.title).join(', ')}</em>}</span></button>
                  <div className="timeline-track">{weekGrid}{todayInRange && <i className="timeline-today-line" style={{ left: `${todayPosition}%` }}/>}<TimelineTaskMark task={task} tasks={data.tasks} color={workstream.color} position={position(task.startDate || task.dueDate)} width={Math.max(1.8, position(task.dueDate) - position(task.startDate || task.dueDate))} openTask={openTask}/></div>
                </div>
              })}
            </div>
          })}
        </div>
      </div>
      {!todayInRange && <p className="timeline-date-note">The current date is outside this recorded planning horizon, so no in-grid Today line is shown.</p>}
    </Section>
    <Section title="Milestone register" eyebrow="Dates and derived health">
      <div className="cards-row milestone-health-cards">{data.milestones.map(milestone => {
        const details = milestoneHealthDetails(milestone, data)
        return <article className={`milestone-card ${targetId === milestone.id ? 'timeline-target-highlight' : ''}`} id={`milestone-${milestone.id}`} key={milestone.id}><div><span className="id-badge">{milestone.id}</span><Confidence value={milestone.confidence} /></div><h3>{milestone.title}</h3><p>{formatDate(milestone.date)}{milestone.endDate ? ` – ${formatDate(milestone.endDate)}` : ''}</p><div className="health-line"><StatusPill value={details.health}/><small>{details.source}</small><HelpInfo glossaryKey="milestoneHealth"/></div><p className="health-reason">{details.reason}</p><label className="manual-health">Manual assessment<select value={milestone.manualHealth ?? ''} onChange={event => setData(current => ({ ...current, milestones: current.milestones.map(item => item.id === milestone.id ? { ...item, manualHealth: event.target.value as typeof milestone.manualHealth } : item) }))}><option value="">Use system-derived</option><option>Not verified</option><option>On track</option><option>At risk</option><option>Blocked</option></select></label><label className="manual-health">Required explanation<textarea value={milestone.manualHealthExplanation ?? ''} onChange={event => setData(current => ({ ...current, milestones: current.milestones.map(item => item.id === milestone.id ? { ...item, manualHealthExplanation: event.target.value } : item) }))} placeholder="Required when manual assessment is selected"/></label></article>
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
  const setStatus = (id: string, status: TaskStatus) => setData(current => {
    const selected = current.tasks.find(task => task.id === id)
    if (!selected) return current
    const updated = taskWithRequestedStatus(selected, status)
    return updated ? { ...current, tasks: current.tasks.map(task => task.id === id ? updated : task) } : current
  })
  const group = (title: string, source: Task[], context: string) => {
    const filtered = source.filter(matchesFilter)
    return <div className="weekly-group"><div className="group-title"><h3>{title}</h3><span>{filtered.length}</span></div>{filtered.length ? filtered.map(task => { const outstanding = task.dependencyIds.map(id => data.tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item && item.status !== 'Done')); return <div className="weekly-task" key={task.id}><input aria-label={`Mark ${task.title} completed`} type="checkbox" checked={task.status === 'Done'} onChange={() => toggle(task)} /><button onClick={() => openTask(task)}><span className={`priority ${task.priority}`}>{task.priority}</span><span className="task-main"><b>{task.title}</b><small>{task.id} · {context} · Due {formatDate(task.dueDate)} · {task.pmRole}{outstanding.length ? ` · Waiting on ${outstanding.map(item => item.title).join(', ')}` : ''}</small></span></button><StatusSelect value={task.status} label={`Status for ${task.id}`} onChange={status => setStatus(task.id, status)}/></div> }) : <Empty>No responsibilities match this section and filter.</Empty>}</div>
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
    `Critical dependencies: ${criticalDependencies.map(task => `${task.id} waiting on ${task.dependencyIds.filter(id => data.tasks.find(item => item.id === id)?.status !== 'Done').map(id => data.tasks.find(item => item.id === id)?.title ?? `[Missing: ${id}]`).join(', ')}`).join('; ') || 'None'}`,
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
    <PageHeader eyebrow={`Primary daily workspace · ${formatDate(week.start)} – ${formatDate(week.end)}`} title={`${week.label}, ${week.start.startsWith('2026') ? '2026' : '2027'}`} purpose={`Prioritize and execute responsibilities for the selected week. ${week.objective}`} action={<div className="week-nav"><button disabled={index === 0} onClick={() => setData(current => ({ ...current, preferences: { ...current.preferences, selectedWeek: index - 1 } }))}>← Previous</button><button onClick={() => setData(current => ({ ...current, preferences: { ...current.preferences, selectedWeek: currentWeekIndex() } }))}>Current Week</button><select aria-label="Selected week" value={index} onChange={event => setData(current => ({ ...current, preferences: { ...current.preferences, selectedWeek: Number(event.target.value) } }))}>{weeks.map((item, weekIndex) => <option value={weekIndex} key={item.label}>{item.label}</option>)}</select><button disabled={index === 7} onClick={() => setData(current => ({ ...current, preferences: { ...current.preferences, selectedWeek: index + 1 } }))}>Next →</button></div>}/>
    <div className="weekly-summary"><div><span>Total tasks due</span><b>{due.length}</b></div><div><span>P0 tasks due</span><b>{due.filter(task => task.priority === 'P0').length}</b></div><div><span>Direct PM deliverables</span><b>{due.filter(task => task.pmRole === 'Own').length}</b></div><div><span>Facilitated</span><b>{due.filter(task => task.pmRole === 'Facilitate').length}</b></div><div><span>Monitored</span><b>{due.filter(task => task.pmRole === 'Monitor').length}</b></div><div><span>Carryover</span><b>{carryover.length}</b></div></div>
    <Section title="Deadline distribution" eyebrow="Task count indicates concentration, not effort or capacity">
      <div className="deadline-chart">{deadlineDays.map(day => <div key={day.iso}><span>{day.label}</span><div className="deadline-bar"><i style={{ height: `${Math.max(day.count ? 12 : 2, day.count / maxDeadline * 100)}%` }}/><b>{day.count || ''}</b></div></div>)}</div>
      {due.length >= 10 && <div className="concentration-note">Concentrated deadline week: {due.length} responsibilities are due, including {peakDeadline.count} on {formatDate(peakDeadline.iso)}. Review proposed dates; no tasks were rescheduled.</div>}
    </Section>
    <div className="quick-filters" aria-label="Weekly quick filters">{[['all','All responsibilities'],['own','My direct deliverables'],['facilitate','Facilitate'],['monitor','Monitor'],['waiting','Waiting on others'],['completed','Completed']].map(([value, label]) => <button className={quickFilter === value ? 'active' : ''} key={value} onClick={() => setQuickFilter(value)}>{label}</button>)}<button className="review-trigger" onClick={() => setReviewMode(value => !value)}>Status Review · {reviewedCount}/{initialTasks.length}</button></div>
    {reviewMode && <Section title="Guided Status Review" eyebrow={`${reviewedCount} reviewed · ${initialTasks.length - reviewedCount} remaining`} action={<button className="link-button" onClick={() => setReviewMode(false)}>Close review</button>}>
      <div className="review-progress"><div className="bar"><i style={{ width: `${initialTasks.length ? reviewedCount / initialTasks.length * 100 : 0}%` }}/></div><span>No status is changed automatically.</span></div>
      <div className="status-review-list">{initialTasks.map(task => <div key={task.id}><span className={`priority ${task.priority}`}>{task.priority}</span><button onClick={() => openTask(task)}><b>{task.id} · {task.title}</b><small>{task.owner}</small></button><StatusSelect value={task.status} label={`Review status for ${task.id}`} onChange={status => setStatus(task.id, status)}/></div>)}</div>
    </Section>}
    <div className="weekly-layout">
      <Section title="Overdue and carried over" eyebrow="Incomplete prior-week records">{group('Carried-over responsibilities', carryover, 'Original record')}</Section>
      <Section title="Due this week" eyebrow={`${due.length} unique responsibilities`}>{group('Due in selected week', due.filter(task => task.status !== 'Done'), 'Due this week')}</Section>
      <Section title="Ongoing activities" eyebrow="Confirmed date ranges spanning this week">{group('In progress across weeks', ongoing, 'Ongoing')}</Section>
      <Section title="Upcoming dependencies" eyebrow="Outstanding prerequisites for next-week work">{group('Upcoming dependent work', upcomingDependencies, 'Upcoming')}</Section>
      <Section title="Decisions requiring alignment" eyebrow={`${decisions.length} open for this period`}><div className="compact-list">{decisions.length ? decisions.map(decision => <div key={decision.id}><span className="id-badge">{decision.id}</span><b>{decision.title}</b><small>{decision.owner} · {formatDate(decision.targetDate)}</small></div>) : <Empty>No decisions target this week.</Empty>}</div></Section>
      <Section title="Completed this week" eyebrow="Based on completion date" helpKey="completedThisWeek"><details open><summary>Completed records <span>{completed.length}</span></summary>{group('Completed responsibilities', completed, 'Completed')}</details></Section>
    </div>
    <Section title="Meeting Prep" eyebrow="Actual records · confirmed commitments distinguished from proposed dates" action={<div className="meeting-actions"><select aria-label="Meeting prep workstream" value={meetingWorkstream} onChange={event => setMeetingWorkstream(event.target.value)}><option value="all">All workstreams</option>{data.workstreams.map(workstream => <option key={workstream.id} value={workstream.id}>{workstream.name}</option>)}</select><button className="secondary" onClick={async () => { if (navigator.clipboard) await navigator.clipboard.writeText(meetingSummary); setCopied(true); window.setTimeout(() => setCopied(false), 1800) }}>{copied ? 'Copied' : 'Copy summary'}</button></div>}>
      <div className="meeting-grid"><div><span>Progress recorded</span><b>{progressSinceReview.length}</b></div><div><span>Decisions required</span><b>{meetingDecisions.length}</b></div><div><span>Critical dependencies</span><b>{criticalDependencies.length}</b></div><div><span>Unconfirmed owners</span><b>{unconfirmedOwners.length}</b></div><div><span>Risks and blockers</span><b>{meetingRisks.length + blockers.length}</b></div><div><span>Follow-ups</span><b>{followUps.length}</b></div></div>
      <pre className="meeting-preview">{meetingSummary}</pre>
    </Section>
  </div>
}

function TaskRegister({ data, setData, openTask, addTask, quickView, setQuickView }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; openTask: (t: Task) => void; addTask: () => void; quickView: string; setQuickView: (value: string) => void }) {
  const [showContext, setShowContext] = useState(true)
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
  const updateTaskStatus = (id: string, status: TaskStatus) => setData(current => {
    const task = current.tasks.find(item => item.id === id)
    if (!task) return current
    const updated = taskWithRequestedStatus(task, status)
    return updated ? { ...current, tasks: current.tasks.map(item => item.id === id ? updated : item) } : current
  })
  const clearFilters = () => { setSearch(''); setStatus('all'); setRole('all'); setWorkstream('all'); setPriority('all'); setDueFilter('all'); setSort('priority'); setQuickView('all') }
  const activeFilterCount = [search, status, role, workstream, priority, dueFilter].filter((value, index) => index === 0 ? Boolean(value) : value !== 'all').length + (sort !== 'priority' ? 1 : 0) + (quickView !== 'all' ? 1 : 0)
  return <div className="page-stack">
    <PageHeader eyebrow="Single source of personal execution data" title="Master Task Register" purpose="Manage responsibilities, ownership, deadlines and execution details." action={<div className="register-actions"><button className="secondary" aria-pressed={showContext} onClick={() => setShowContext(value => !value)}>{showContext ? 'Hide' : 'Show'} Execution Context</button><button className="primary" onClick={addTask}>+ Add task</button></div>}/>
    <div className="quick-filters register-views" aria-label="Saved task views">{[['all','All responsibilities'],['own','My deliverables'],['critical','Critical path'],['week','Due this week'],['waiting','Waiting on others'],['unverified','Unverified responsibilities'],['completed','Completed']].map(([value, label]) => <button className={quickView === value ? 'active' : ''} key={value} onClick={() => setQuickView(value)}>{label}</button>)}</div>
    <div className="filterbar"><label className="search"><span>Search</span><input aria-label="Search task register" value={search} onChange={event => setSearch(event.target.value)} placeholder="ID, title, owner..." /></label><label>Priority<select value={priority} onChange={event => setPriority(event.target.value)}><option value="all">All priorities</option><option>P0</option><option>P1</option><option>P2</option><option>P3</option></select></label><label>Workstream<select value={workstream} onChange={event => setWorkstream(event.target.value)}><option value="all">All workstreams</option>{data.workstreams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>PM role<select value={role} onChange={event => setRole(event.target.value)}><option value="all">All roles</option><option>Own</option><option>Facilitate</option><option>Monitor</option></select></label><label>Status<select value={status} onChange={event => setStatus(event.target.value)}><option value="all">All statuses</option>{statuses.map(item => <option value={item} key={item}>{statusLabel(item)}</option>)}</select></label><label>Due date<select value={dueFilter} onChange={event => setDueFilter(event.target.value)}><option value="all">Any due date</option><option value="overdue">Overdue</option><option value="today">Due today</option><option value="week">Selected week</option><option value="future">Future</option></select></label><label>Sort<select value={sort} onChange={event => setSort(event.target.value)}><option value="priority">Priority</option><option value="due">Due date</option></select></label><button className="secondary" onClick={clearFilters}>Clear filters{activeFilterCount ? ` (${activeFilterCount})` : ''}</button><button className="secondary export-filtered" onClick={() => download('pm-task-register-filtered.csv', tasksToCsv(filtered, data.tasks), 'text/csv')}>Export filtered CSV</button></div>
    <div className="filter-summary"><b>{filtered.length}</b> responsibilities shown · <b>{activeFilterCount}</b> active filters · {data.tasks.filter(t => t.archived).length} archived</div>
    <div className="table-panel compact-register"><div className="table-scroll"><table className={showContext ? 'with-context' : ''}><thead><tr><th>Completed</th><th>Priority</th><th>Task</th><th>Workstream</th><th>PM role</th><th>Accountable owner</th><th>Due date</th><th>Status</th><th>Dependencies <HelpInfo glossaryKey="waitingPrerequisite"/></th>{showContext && <th>Execution Context</th>}</tr></thead><tbody>{filtered.map(task => <tr key={task.id}><td><input aria-label={`Mark ${task.title} complete`} type="checkbox" checked={task.status === 'Done'} onChange={() => toggle(task.id)}/></td><td><span className={`priority ${task.priority}`}>{task.priority}</span></td><td><button className="title-link" onClick={() => openTask(task)}>{task.title}</button><small>{task.id} · {task.dateConfidence}</small></td><td>{data.workstreams.find(item => item.id === task.workstreamId)?.name}</td><td>{task.pmRole}</td><td>{task.owner}</td><td><span className={isOverdue(task) ? 'overdue' : ''}>{formatDate(task.dueDate)}</span></td><td><StatusSelect value={task.status} label={`Status for ${task.id}`} onChange={status => updateTaskStatus(task.id, status)}/></td><td><DependencySummary task={task} tasks={data.tasks} openTask={openTask}/></td>{showContext && <td className="execution-context-column"><ExecutionContext task={task} tasks={data.tasks} openTask={openTask}/></td>}</tr>)}</tbody></table></div>{!filtered.length && <div className="table-empty">No tasks match the selected filters. <button className="link-button" onClick={clearFilters}>Clear Filters</button></div>}</div>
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
      return <article className="decision-editor" key={decision.id}><div className="card-top"><span className="id-badge">{decision.id}</span><div className="decision-alerts">{dueThisWeek && <span>Due this week</span>}{overdue && <span className="danger">Overdue</span>}{unconfirmed && <span>Owner unconfirmed</span>}{milestoneImpact && <span>Milestone impact</span>}</div></div><label>Decision required<input value={decision.title} onChange={event => updateDecision(decision.id, { title: event.target.value })}/></label><label>Context<textarea value={decision.context} onChange={event => updateDecision(decision.id, { context: event.target.value })}/></label><div className="form-grid"><label>Accountable decision owner<input value={decision.owner} onChange={event => updateDecision(decision.id, { owner: event.target.value })}/></label><label>Supporting stakeholders<input value={decision.stakeholders} onChange={event => updateDecision(decision.id, { stakeholders: event.target.value })}/></label><label>Target date<input type="date" value={decision.targetDate} onChange={event => updateDecision(decision.id, { targetDate: event.target.value })}/></label><label>Date confidence<select value={decision.dateConfidence} onChange={event => updateDecision(decision.id, { dateConfidence: event.target.value as Decision['dateConfidence'] })}><option>Agreed target</option><option>Proposed</option><option>To be confirmed</option></select></label><label>Status<select value={decision.status} onChange={event => updateDecision(decision.id, { status: event.target.value as Decision['status'] })}>{['Not verified','Open','In review','Resolved','Deferred'].map(status => <option key={status}>{status}</option>)}</select></label><label>Decision date<input type="date" value={decision.decisionDate} onChange={event => updateDecision(decision.id, { decisionDate: event.target.value })}/></label></div><label>Available options<textarea value={decision.options} onChange={event => updateDecision(decision.id, { options: event.target.value })}/></label><label>Decision outcome<textarea value={decision.outcome} onChange={event => updateDecision(decision.id, { outcome: event.target.value })} placeholder="Do not record until decided"/></label><label>Rationale<textarea value={decision.rationale} onChange={event => updateDecision(decision.id, { rationale: event.target.value })}/></label><label>Linked task IDs<input value={decision.linkedTaskIds.join(', ')} onChange={event => updateDecision(decision.id, { linkedTaskIds: event.target.value.split(',').map(value => value.trim()).filter(Boolean) })}/></label><div className="decision-linked-records">{decision.linkedTaskIds.map(id => data.tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item)).map(item => <DependencyLink task={item} openTask={openTask} key={item.id}/>)}</div><label>Downstream impact<textarea value={decision.downstreamImpact} onChange={event => updateDecision(decision.id, { downstreamImpact: event.target.value })}/></label><label>Next action<textarea value={decision.nextAction} onChange={event => updateDecision(decision.id, { nextAction: event.target.value })}/></label></article>
    })}</div>
  </Section> : activeTab === 'dependencies' ? <Section title="Dependency Intelligence" eyebrow="Stable task relationships · incomplete does not mean blocked">
    <div className="dependency-cards">{data.tasks.filter(task => !task.archived).map(task => {
      const predecessors = task.dependencyIds.map(id => data.tasks.find(item => item.id === id)).filter(Boolean) as Task[]
      const outstanding = predecessors.filter(item => item.status !== 'Done')
      const downstream = downstreamTasks(task.id, data.tasks)
      const milestones = data.milestones.filter(milestone => milestone.linkedTaskIds.includes(task.id))
      const state = task.status === 'Blocked'
        ? 'Explicitly blocked'
        : outstanding.length
          ? 'Waiting on prerequisite'
          : predecessors.length || task.status === 'Done'
            ? 'Dependency satisfied'
            : task.status === 'Deferred'
              ? 'Deferred'
              : 'Ready to act'
      const impact = [...downstream.map(item => item.id), ...milestones.map(item => item.id)]
      return <article key={task.id}><div className="card-top"><button className="table-link" onClick={() => openTask(task)}>{task.id}</button><StatusPill value={state}/></div><h3>{task.title}</h3><dl><div><dt>Required predecessors</dt><dd>{predecessors.length ? predecessors.map(item => <DependencyLink task={item} openTask={openTask} state={item.status === 'Done' ? 'satisfied' : 'outstanding'} key={item.id}/>) : 'None'}</dd></div><div><dt>Outstanding prerequisites</dt><dd>{outstanding.length ? outstanding.map(item => <DependencyLink task={item} openTask={openTask} state="outstanding" key={item.id}/>) : 'None'}</dd></div><div><dt>Downstream tasks</dt><dd>{downstream.length ? downstream.map(item => <DependencyLink task={item} openTask={openTask} key={item.id}/>) : 'None'}</dd></div><div><dt>Linked milestones</dt><dd>{milestones.length ? milestones.map(item => <span className="linked-milestone" key={item.id}>{item.title}<small>{item.id}</small></span>) : 'None'}</dd></div><div className="wide"><dt>Potential impact of delay</dt><dd>{impact.length ? `May affect ${[...downstream.map(item => item.title), ...milestones.map(item => item.title)].join(', ')}; dates are not automatically changed.` : 'No linked downstream task or milestone.'}</dd></div></dl></article>
    })}</div>
  </Section> : activeTab === 'critical' ? <Section title="Management-Designated Critical Path" eyebrow="P0 designation · not a mathematically calculated path">
    <div className="critical-chain">{criticalIds.map((id, index) => { const task = data.tasks.find(item => item.id === id)!; return <div key={id}><span className="chain-index">{index + 1}</span><button onClick={() => openTask(task)}><b>{task.id} · {task.title}</b><small>Due {formatDate(task.dueDate)} · Depends on {task.dependencyIds.join(', ') || 'no recorded predecessor'} · {statusLabel(task.status)}</small></button>{index < criticalIds.length - 1 && <i/>}</div> })}</div><h3 className="subsection-title">Parallel prerequisites</h3><div className="parallel-prereqs">{parallelIds.map(id => { const task = data.tasks.find(item => item.id === id)!; return <button key={id} onClick={() => openTask(task)}><span className={`priority ${task.priority}`}>{task.priority}</span><span><b>{task.id} · {task.title}</b><small>Existing dependencies: {task.dependencyIds.join(', ') || 'None'} · {statusLabel(task.status)}</small></span></button> })}</div>
  </Section> : activeTab === 'waiting' ? <Section title="Waiting on Others" eyebrow={`${followUpTasks.length} stakeholder follow-ups · TA-led execution`}>
    <div className="stakeholder-groups">{Object.entries(groups).map(([stakeholder, tasks]) => <article key={stakeholder}><header><h3>{stakeholder}</h3><span>{tasks.length}</span></header>{tasks.map(task => <div className="stakeholder-task" key={task.id}><button onClick={() => openTask(task)}><b>{task.id} · {task.title}</b><small>Accountable: {task.owner} · Partners: {task.partners || 'None recorded'} · {hasOutstandingDependency(task, data.tasks) ? `Outstanding: ${task.dependencyIds.filter(id => data.tasks.find(item => item.id === id)?.status !== 'Done').join(', ')}` : 'No outstanding prerequisite'}</small><small>Next: {task.nextAction || 'Not recorded'} · Follow-up: {formatDate(task.followUpDate)}</small></button><div><label>Accepted ownership<input value={task.acceptedOwner} onChange={event => setData(current => ({ ...current, tasks: current.tasks.map(item => item.id === task.id ? { ...item, acceptedOwner: event.target.value, lastUpdated: todayIso() } : item) }))}/></label><label>Confirmed commitment<input type="date" value={task.confirmedCommitmentDate} onChange={event => setData(current => ({ ...current, tasks: current.tasks.map(item => item.id === task.id ? { ...item, confirmedCommitmentDate: event.target.value, lastUpdated: todayIso() } : item) }))}/></label></div></div>)}</article>)}</div>
  </Section> : activeTab === 'readiness' ? <Section title="Go-live Readiness Assessment" eyebrow="Linked to T14, T21 and M03 · proposed dimensions">
    <div className="readiness-grid">{data.readiness.dimensions.map(dimension => <article key={dimension.id}><div className="card-top"><span className="id-badge">{dimension.id}</span><select value={dimension.status} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, dimensions: current.readiness.dimensions.map(item => item.id === dimension.id ? { ...item, status: event.target.value as typeof dimension.status } : item) } }))}>{['Not verified','Ready','At risk','Blocked','Not applicable'].map(status => <option key={status}>{status}</option>)}</select></div><h3>{dimension.name}</h3><label>Readiness criterion<textarea value={dimension.criterion} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, dimensions: current.readiness.dimensions.map(item => item.id === dimension.id ? { ...item, criterion: event.target.value } : item) } }))}/></label><label>Accountable owner<input value={dimension.owner} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, dimensions: current.readiness.dimensions.map(item => item.id === dimension.id ? { ...item, owner: event.target.value } : item) } }))}/></label><label>Evidence<textarea value={dimension.evidence} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, dimensions: current.readiness.dimensions.map(item => item.id === dimension.id ? { ...item, evidence: event.target.value } : item) } }))}/></label><label>Outstanding action<textarea value={dimension.outstandingAction} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, dimensions: current.readiness.dimensions.map(item => item.id === dimension.id ? { ...item, outstandingAction: event.target.value } : item) } }))}/></label></article>)}</div><div className="readiness-decision"><h3>Readiness decision</h3><label>Decision<select value={data.readiness.decision} onChange={event => { const decision = event.target.value as typeof data.readiness.decision; if (decision !== 'Not assessed' && (!data.readiness.rationale.trim() || !data.readiness.decisionDate)) { alert('Enter a rationale and decision date before recording a readiness decision.'); return } setData(current => ({ ...current, readiness: { ...current.readiness, decision } })) }}><option>Not assessed</option><option>Proceed</option><option>Proceed with conditions</option><option>Defer</option></select></label><label>Required rationale<textarea value={data.readiness.rationale} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, rationale: event.target.value } }))}/></label><label>Required date<input type="date" value={data.readiness.decisionDate} onChange={event => setData(current => ({ ...current, readiness: { ...current.readiness, decisionDate: event.target.value } }))}/></label><p>Go-live is not automatically approved and does not require all interview guides to be completed in advance.</p></div>
  </Section> : <Section title="Requisition Coverage Outcome" eyebrow="Separate business outcome · January 31 target: 80%">
    <div className="coverage-panel"><label>Agreed coverage definition<textarea value={data.coverage.definition} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, definition: event.target.value } }))}/></label><div className="form-grid"><label>Eligible in-scope requisitions<input type="number" min="1" value={data.coverage.eligibleRequisitions ?? ''} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, eligibleRequisitions: event.target.value === '' ? null : Number(event.target.value), verificationStatus: 'Not verified' } }))}/></label><label>Covered requisitions<input type="number" min="0" value={data.coverage.coveredRequisitions ?? ''} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, coveredRequisitions: event.target.value === '' ? null : Number(event.target.value), verificationStatus: 'Not verified' } }))}/></label><label>Reporting date<input type="date" value={data.coverage.reportingDate} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, reportingDate: event.target.value, verificationStatus: 'Not verified' } }))}/></label><label>Data source<input value={data.coverage.dataSource} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, dataSource: event.target.value, verificationStatus: 'Not verified' } }))}/></label></div><div className={`coverage-result ${coverage.error ? 'invalid' : ''}`}><span>Actual coverage</span><strong>{coverage.value == null ? 'Unknown' : `${coverage.value}%`}</strong><small>{coverage.error || `Target ${data.coverage.targetPercentage}% · ${data.coverage.verificationStatus}`}</small></div><label>Verification status<select value={data.coverage.verificationStatus} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, verificationStatus: event.target.value as typeof data.coverage.verificationStatus } }))}><option>Not verified</option><option disabled={coverage.value == null || Boolean(coverage.error)}>Verified</option></select></label><label>Notes<textarea value={data.coverage.notes} onChange={event => setData(current => ({ ...current, coverage: { ...current.coverage, notes: event.target.value } }))}/></label><p>M05 completes only when valid, verified coverage meets the target. PM task completion does not determine this outcome.</p></div>
  </Section>
  return <div className="page-stack"><PageHeader eyebrow="Strategic governance workspace" title="Decisions & Dependencies" purpose="Facilitate decisions, confirm commitments and resolve dependencies."/><div className="governance-tabs">{tabs.map(([value, label]) => <button className={activeTab === value ? 'active' : ''} key={value} onClick={() => setActiveTab(value)}>{label}</button>)}</div>{content}</div>
}

function RisksView({ data, setData, archiveRisk, openTask }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>>; archiveRisk: (risk: Risk) => void; openTask: (task: Task) => void }) {
  const update = (id: string, patch: Partial<Risk>) => setData(d => ({ ...d, risks: d.risks.map(r => r.id === id ? { ...r, ...patch } : r) }))
  return <div className="page-stack"><PageHeader eyebrow="Planning risk and issue intelligence" title="Risks & Mitigations" purpose="Anticipate delivery risks and coordinate mitigation or escalation."/><div className="risk-grid governance-risks">{data.risks.filter(risk => !risk.archived).map(risk => <article className={`risk-card severity-${risk.severity.toLowerCase()}`} key={risk.id}><div className="card-top"><span className="id-badge risk">{risk.id}</span><div><StatusPill value={risk.severity}/><StatusPill value={risk.status}/></div></div><h3>{risk.description}</h3><span className="workstream-name">{data.workstreams.find(workstream => workstream.id === risk.workstreamId)?.name}</span><div className="risk-factors"><span>Probability <b>{risk.probability}</b></span><span>Impact <b>{risk.impact}</b></span></div><div className="form-grid"><label>Risk / issue status<select value={risk.status} onChange={event => update(risk.id, { status: event.target.value as Risk['status'] })}><option>Not verified</option><option>Planning risk</option><option>Active issue</option><option>Monitoring</option><option>Resolved</option></select></label><label>Mitigation status<select value={risk.mitigationStatus} onChange={event => update(risk.id, { mitigationStatus: event.target.value as Risk['mitigationStatus'] })}><option>Not verified</option><option>Not started</option><option>In progress</option><option>Complete</option></select></label><label>Linkage status<select value={risk.linkageStatus} onChange={event => update(risk.id, { linkageStatus: event.target.value as Risk['linkageStatus'] })}><option>Proposed planning links</option><option>Accepted</option></select></label></div><label>Linked task IDs<input value={risk.linkedTaskIds.join(', ')} onChange={event => update(risk.id, { linkedTaskIds: event.target.value.split(',').map(value => value.trim()).filter(Boolean) })}/></label><label>Linked milestone IDs<input value={risk.linkedMilestoneIds.join(', ')} onChange={event => update(risk.id, { linkedMilestoneIds: event.target.value.split(',').map(value => value.trim()).filter(Boolean) })}/></label><div className="risk-linked-records">{risk.linkedTaskIds.map(id => data.tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item)).map(item => <DependencyLink task={item} openTask={openTask} key={item.id}/>)}{risk.linkedMilestoneIds.map(id => data.milestones.find(item => item.id === id)).filter(Boolean).map(item => <span className="linked-milestone" key={item!.id}>{item!.title}<small>{item!.id}</small></span>)}</div><label>Mitigation strategy<textarea value={risk.mitigation} onChange={event => update(risk.id, { mitigation: event.target.value })}/></label><label>Mitigation actions<textarea value={risk.mitigationActions} onChange={event => update(risk.id, { mitigationActions: event.target.value })}/></label><div className="form-grid"><label>Follow-up date<input type="date" value={risk.followUpDate} onChange={event => update(risk.id, { followUpDate: event.target.value })}/></label><label>Escalation requirement<input value={risk.escalationRequired} onChange={event => update(risk.id, { escalationRequired: event.target.value })}/></label></div><div className="risk-bottom"><span><small>Owner</small>{risk.owner}</span><span><small>Target</small>{formatDate(risk.targetDate)}</span></div><button className="text-danger" onClick={() => { if (confirm(`Archive ${risk.id}?`)) archiveRisk(risk) }}>Archive risk</button></article>)}</div></div>
}

function WorkstreamsView({ data, openTask }: { data: AppData; openTask: (t: Task) => void }) {
  const [selected, setSelected] = useState(data.workstreams[0].id)
  const ws = data.workstreams.find(w => w.id === selected)!
  const tasks = data.tasks.filter(t => t.workstreamId === ws.id && !t.archived)
  const reviewed = tasks.filter(t => t.status !== 'Not verified')
  const progress = reviewed.length ? Math.round(tasks.filter(t => t.status === 'Done').length / reviewed.length * 100) : null
  const decisions = data.decisions.filter(d => d.linkedTaskIds.some(id => tasks.some(t => t.id === id)) && d.status !== 'Resolved')
  const risks = data.risks.filter(r => r.workstreamId === ws.id && !r.archived && r.status !== 'Resolved')
  return <div className="page-stack"><PageHeader eyebrow="TA-led delivery · OTA orchestration" title="Workstreams" purpose="Understand progress, ownership and outcomes across the program."/><div className="workstream-tabs">{data.workstreams.map(w => <button key={w.id} className={selected === w.id ? 'active' : ''} onClick={() => setSelected(w.id)}><i style={{ background: w.color }}/>{w.name}</button>)}</div>
    <div className="workstream-hero" style={{ '--ws-color': ws.color } as React.CSSProperties}><div><span className="eyebrow">{ws.shortName}</span><h2>{ws.name}</h2><p>{ws.objective}</p></div><div className="owner-block"><small>Accountable lead</small><b>{ws.owner}</b><small>Supporting stakeholders</small><span>{ws.stakeholders}</span></div><div className="progress-block"><small>Reviewed task progress</small><strong>{progress === null ? 'Unverified' : `${progress}%`}</strong><div className="bar"><i style={{ width: `${progress ?? 0}%` }}/></div><span>{tasks.filter(t => t.status === 'Done').length} completed · {tasks.length} total</span></div></div>
    <div className="workstream-grid"><Section title="Responsibilities" eyebrow={`${tasks.length} shared records`} className="span-2"><div className="list">{tasks.map(t => <button className="task-row" key={t.id} onClick={() => openTask(t)}><span className={`priority ${t.priority}`}>{t.priority}</span><span className="task-main"><b>{t.title}</b><small>{t.owner} · PM role: {t.pmRole}</small></span><StatusPill value={t.status}/></button>)}</div></Section><Section title="Key milestones" eyebrow="Linked plan">{data.milestones.filter(m => m.workstreamIds.includes(ws.id)).map(m => <div className="mini-record" key={m.id}><span className="id-badge">{m.id}</span><b>{m.title}</b><small>{formatDate(m.date)} · {m.confidence}</small></div>)}</Section><Section title="Open decisions" eyebrow={`${decisions.length} linked`}>{decisions.map(d => <div className="mini-record" key={d.id}><span className="id-badge">{d.id}</span><b>{d.title}</b><small>{d.owner} · {d.status}</small></div>)}</Section><Section title="Risks & dependencies" eyebrow={`${risks.length} planning risks`}>{risks.map(r => <div className="mini-record" key={r.id}><span className="id-badge risk">{r.id}</span><b>{r.description}</b><small>{r.severity} · {r.status}</small></div>)}</Section></div>
  </div>
}

function TaskDrawer({ task, data, onSave, onClose, onArchive, openTask }: { task: Task; data: AppData; onSave: (task: Task) => void; onClose: () => void; onArchive: (task: Task) => void; openTask: (task: Task) => void }) {
  const normalized = normalizePhase3Task(task)
  const [draft, setDraft] = useState(normalized)
  const patch = (p: Partial<Task>) => setDraft(d => ({ ...d, ...p }))
  const dirty = JSON.stringify(draft) !== JSON.stringify(normalized)
  const requestClose = () => { if (!dirty || confirm('Discard unsaved task changes?')) onClose() }
  const prerequisites = draft.dependencyIds.map(id => data.tasks.find(item => item.id === id)).filter((item): item is Task => Boolean(item))
  const downstream = downstreamTasks(draft.id, data.tasks)
  const linkedMilestones = data.milestones.filter(item => item.linkedTaskIds.includes(draft.id))
  const history = data.history.filter(entry => entry.recordType === 'Task' && entry.recordId === draft.id).slice(0, 8)
  return <div className="drawer-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) requestClose() }}><aside className="drawer" aria-modal="true" role="dialog" aria-labelledby="task-drawer-title"><header><div><span className="eyebrow">Task ID · {draft.id}</span><h2 id="task-drawer-title">{task.id ? 'Task details' : 'Add responsibility'}</h2></div><button onClick={requestClose} aria-label="Close task editor">×</button></header><div className="drawer-body">
    <details className="drawer-section" open><summary>A. Overview</summary><div className="drawer-section-body"><label>Title<input required value={draft.title} onChange={event => patch({ title: event.target.value })}/></label><label>Description<textarea value={draft.description} onChange={event => patch({ description: event.target.value })}/></label><div className="form-grid"><label>Status<StatusSelect value={draft.status} label={`Status for ${draft.id}`} onChange={status => { const updated = taskWithRequestedStatus(draft, status); if (updated) setDraft(updated) }}/></label><label>Priority<select value={draft.priority} onChange={event => patch({ priority: event.target.value as Task['priority'] })}><option>P0</option><option>P1</option><option>P2</option><option>P3</option></select></label><label>Workstream<select value={draft.workstreamId} onChange={event => patch({ workstreamId: event.target.value })}>{data.workstreams.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label></div>{draft.status === 'Blocked' && <label className="blocker-field">Blocker reason <small>Required when newly marking a responsibility Blocked</small><textarea required value={draft.blockerReason} onChange={event => patch({ blockerReason: event.target.value })}/></label>}</div></details>
    <details className="drawer-section" open><summary>B. Ownership</summary><div className="drawer-section-body"><div className="form-grid"><label>PM role <HelpInfo glossaryKey="own"/><select value={draft.pmRole} onChange={event => patch({ pmRole: event.target.value as Task['pmRole'] })}><option>Own</option><option>Facilitate</option><option>Monitor</option></select></label><label>Accountable owner <HelpInfo glossaryKey="accountableOwner"/><input value={draft.owner} onChange={event => patch({ owner: event.target.value })}/></label><label>Accepted owner <HelpInfo glossaryKey="acceptedOwner"/><input value={draft.acceptedOwner} onChange={event => patch({ acceptedOwner: event.target.value })}/></label><label>Supporting partners<input value={draft.partners} onChange={event => patch({ partners: event.target.value })}/></label></div></div></details>
    <details className="drawer-section" open><summary>C. Schedule</summary><div className="drawer-section-body"><div className="form-grid"><label>Start date<input type="date" value={draft.startDate} onChange={event => patch({ startDate: event.target.value })}/></label><label>Original due date<input type="date" value={draft.dueDate} onChange={event => patch({ dueDate: event.target.value })}/></label><label>Revised due date<input type="date" value={draft.revisedDueDate} onChange={event => patch({ revisedDueDate: event.target.value })}/></label><label>Date confidence<select value={draft.dateConfidence} onChange={event => patch({ dateConfidence: event.target.value as Task['dateConfidence'] })}><option>Agreed target</option><option>Proposed</option><option>To be confirmed</option></select></label><label>Follow-up date<input type="date" value={draft.followUpDate} onChange={event => patch({ followUpDate: event.target.value })}/></label><label>Confirmed commitment <HelpInfo glossaryKey="confirmedCommitment"/><input type="date" value={draft.confirmedCommitmentDate} onChange={event => patch({ confirmedCommitmentDate: event.target.value })}/></label></div>{draft.status === 'Deferred' && <div className="deferral-fields"><label>Deferral reason <small>Required for new deferrals</small><textarea required value={draft.deferralReason} onChange={event => patch({ deferralReason: event.target.value })}/></label><div className="form-grid"><label>Deferred at<input type="date" value={draft.deferredAt} onChange={event => patch({ deferredAt: event.target.value })}/></label><label>Review date <HelpInfo glossaryKey="deferralReview"/><input type="date" value={draft.deferralReviewDate} onChange={event => patch({ deferralReviewDate: event.target.value })}/></label></div></div>}</div></details>
    <details className="drawer-section" open><summary>D. Execution</summary><div className="drawer-section-body"><label>Definition of completion <HelpInfo glossaryKey="definitionOfDone"/><textarea value={draft.definitionOfDone} onChange={event => patch({ definitionOfDone: event.target.value })}/></label><label>Next action<textarea value={draft.nextAction} onChange={event => patch({ nextAction: event.target.value })}/></label><label>Waiting on<input value={draft.waitingOn} onChange={event => patch({ waitingOn: event.target.value })}/></label><label>Notes<textarea value={draft.notes} onChange={event => patch({ notes: event.target.value })}/></label></div></details>
    <details className="drawer-section" open><summary>E. Dependencies and evidence</summary><div className="drawer-section-body"><label>Prerequisite task IDs <small>Stable IDs remain the source of relationship integrity</small><input value={draft.dependencyIds.join(', ')} onChange={event => patch({ dependencyIds: event.target.value.split(',').map(value => value.trim()).filter(Boolean) })}/></label><div className="linked-records"><b>Prerequisites</b>{prerequisites.length ? prerequisites.map(item => <DependencyLink task={item} openTask={openTask} state={item.status === 'Done' ? 'satisfied' : 'outstanding'} key={item.id}/>) : <span>None recorded</span>}<b>Downstream tasks</b>{downstream.length ? downstream.map(item => <DependencyLink task={item} openTask={openTask} key={item.id}/>) : <span>None recorded</span>}<b>Linked milestones</b>{linkedMilestones.length ? linkedMilestones.map(item => <span className="linked-milestone" key={item.id}>{item.title}<small>{item.id} · {formatDate(item.date)}</small></span>) : <span>None recorded</span>}</div><label>Evidence or reference link<input type="url" value={draft.evidenceLink} onChange={event => patch({ evidenceLink: event.target.value })} placeholder="https://"/></label></div></details>
    <details className="drawer-section"><summary>F. Record information</summary><div className="drawer-section-body"><div className="task-audit"><span><small>Last updated</small><b>{formatDate(draft.lastUpdated)}</b></span><span><small>Completion date</small><b>{draft.completionDate ? formatDate(draft.completionDate) : 'Not completed'}</b></span></div><div className="drawer-history">{history.length ? history.map(entry => <div key={entry.id}><small>{new Date(entry.timestamp).toLocaleString()}</small><b>{entry.field}</b><span>{statusLabel(String(entry.previousValue ?? ''))} → {statusLabel(String(entry.newValue ?? ''))}</span></div>) : <Empty>No local activity history for this responsibility.</Empty>}</div></div></details>
  </div><footer><button className="text-danger drawer-archive" onClick={() => { if (confirm(`Archive ${draft.id}: ${draft.title}?`)) onArchive(draft) }}>Archive</button><button className="secondary" onClick={() => setDraft(current => current.status === 'Done' ? toggleTaskCompletion(current) : withTaskStatus(current, 'Done'))}>{draft.status === 'Done' ? 'Undo completion' : 'Mark completed'}</button><button className="secondary" onClick={requestClose}>Cancel</button><button className="primary" disabled={!draft.title.trim()} onClick={() => onSave({ ...draft, lastUpdated: todayIso(), completionDate: draft.status === 'Done' ? (draft.completionDate ?? todayIso()) : null })}>Save changes</button></footer></aside></div>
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
    <section><h3>Exports and import</h3><p><HelpInfo glossaryKey="jsonBackup"/> JSON is the complete portable backup format. <HelpInfo glossaryKey="csvExport"/> CSV supports reporting and analysis but cannot restore the application.</p><div className="data-actions"><button className="primary" onClick={exportBackup}>Export full JSON backup</button><button className="secondary" onClick={() => fileRef.current?.click()}>Import JSON backup</button><button className="secondary" onClick={() => download('Hiring-Transformation-Complete-Task-Register.csv', tasksToCsv(data.tasks, data.tasks), 'text/csv')}>Export complete task CSV</button><button className="secondary" onClick={() => download('Hiring-Transformation-Filtered-Task-Register.csv', tasksToCsv(quickViewTasks(data, quickView), data.tasks), 'text/csv')}>Export filtered task CSV</button><input ref={fileRef} type="file" hidden accept=".json,application/json" onChange={event => selectFile(event.target.files?.[0])}/></div><small>Filtered CSV uses the active saved quick view: <b>{quickView}</b>.</small></section>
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
  const [timelineTarget, setTimelineTarget] = useState<string | null>(null)
  const [editing, setEditing] = useState<Task | null>(null)
  const [taskQuickView, setTaskQuickView] = useState('all')
  const [governanceTab, setGovernanceTab] = useState('decisions')
  const [notice, setNotice] = useState(loaded.message ?? '')
  const [metadata, setMetadata] = useState<StorageMetadata>(() => readStorageMetadata())
  const [snapshots, setSnapshots] = useState<RecoverySnapshot[]>(() => readSnapshots())
  const [dataPanelOpen, setDataPanelOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(!loaded.data.preferences.welcomeDismissed)
  const [saveError, setSaveError] = useState('')
  const historyBaseline = useRef<AppData>(loaded.data)
  useLayoutEffect(() => {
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
    status: 'Not verified', definitionOfDone: '', dependencyIds: [], notes: '', nextAction: '', blockerReason: '', followUpDate: '', waitingOn: '', evidenceLink: '', acceptedOwner: '', confirmedCommitmentDate: '', deferredAt: '', deferralReason: '', deferralReviewDate: '', revisedDueDate: '', lastUpdated: todayIso(), completionDate: null, archived: false,
  })
  const saveTask = (task: Task) => {
    if (task.status === 'Blocked' && !task.blockerReason.trim() && data.tasks.find(item => item.id === task.id)?.status !== 'Blocked') {
      setNotice('A blocker reason is required before a responsibility can be newly marked Blocked.')
      return
    }
    if (task.status === 'Deferred' && !task.deferralReason.trim() && data.tasks.find(item => item.id === task.id)?.status !== 'Deferred') {
      setNotice('A deferral reason is required before a responsibility can be newly deferred.')
      return
    }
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
      if (normalized.status === 'Deferred' && !normalized.deferredAt) normalized.deferredAt = todayIso()
      const updated = existing && existing.status !== 'Done' && normalized.status === 'Done'
        ? { ...normalized, previousStatus: existing.status }
        : normalized
      return { ...d, tasks: existing ? d.tasks.map(item => item.id === task.id ? updated : item) : [...d.tasks, updated] }
    })
    setEditing(null); setNotice(`${task.id} saved across all views.`)
  }
  const openTaskView = (quickView: string) => { setTaskQuickView(quickView); setView('tasks') }
  const focusTimeline = (milestoneId: string | null) => { setTimelineTarget(milestoneId); setView('timeline') }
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
  const page = view === 'command' ? <CommandCenter data={data} setData={setData} openTask={setEditing} setView={setView} openTaskView={openTaskView} focusTimeline={focusTimeline}/>
    : view === 'timeline' ? <Timeline data={data} setData={setData} openTask={setEditing} targetId={timelineTarget}/>
    : view === 'weekly' ? <Weekly data={data} setData={setData} openTask={setEditing}/>
    : view === 'tasks' ? <TaskRegister data={data} setData={setData} openTask={setEditing} addTask={openAdd} quickView={taskQuickView} setQuickView={setTaskQuickView}/>
    : view === 'decisions' ? <DecisionsView data={data} setData={setData} openTask={setEditing} activeTab={governanceTab} setActiveTab={setGovernanceTab}/>
    : view === 'risks' ? <RisksView data={data} setData={setData} archiveRisk={archiveRisk} openTask={setEditing}/>
    : <WorkstreamsView data={data} openTask={setEditing}/>
  return <div className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">HT</span><div><b>Hiring Transformation</b><span>PM Command Center</span></div></div><nav aria-label="Primary navigation">{views.map(v => <button key={v.id} className={view === v.id ? 'active' : ''} onClick={() => setView(v.id)}>{v.label}</button>)}</nav><div className="top-actions"><span className={`storage ${saveError ? 'error' : loaded.persistent ? 'saved' : 'session'}`} title={saveError || (metadata.lastSuccessfulSave ? `Last saved ${new Date(metadata.lastSuccessfulSave).toLocaleString()}` : 'Not saved yet')}><i/>{saveError ? 'Save failed' : loaded.persistent ? 'Browser-local' : 'Session only'}</span><button className="secondary" onClick={() => setHelpOpen(true)}>Help</button><button className="secondary" onClick={() => setDataPanelOpen(true)}>Data</button><button className="primary" onClick={openAdd}>+ Add task</button></div></header>
    <div className="contextbar"><div><span>Today</span><b>{new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</b></div><label><span>Workstream</span><select value={data.preferences.workstreamFilter} onChange={e => setData(d => ({ ...d, preferences: { ...d.preferences, workstreamFilter: e.target.value } }))}><option value="all">All workstreams</option>{data.workstreams.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label><label><span>Selected week</span><select value={data.preferences.selectedWeek} onChange={e => setData(d => ({ ...d, preferences: { ...d.preferences, selectedWeek: Number(e.target.value) } }))}>{weeks.map((w, i) => <option value={i} key={w.label}>{w.label}</option>)}</select></label><div className="context-note"><b>Personal PM workspace</b><span>Monday.com remains shared governance</span></div></div>
    {notice && <div className="notice" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss message">×</button></div>}
    <main>{page}</main>
    {editing && <TaskDrawer task={editing} data={data} onSave={saveTask} onClose={() => setEditing(null)} onArchive={archiveTask} openTask={setEditing}/>}
    {dataPanelOpen && <DataManagement data={data} setData={setData} metadata={metadata} setMetadata={setMetadata} snapshots={snapshots} setSnapshots={setSnapshots} quickView={taskQuickView} setNotice={setNotice} onClose={() => setDataPanelOpen(false)}/>}
    {helpOpen && <HelpDrawer onClose={() => { setHelpOpen(false); if (!data.preferences.welcomeDismissed) setData(current => ({ ...current, preferences: { ...current.preferences, welcomeDismissed: true } })) }}/>}
  </div>
}
