import type { AppData, Health, Milestone, Task } from './types'

export const todayIso = () => new Date().toISOString().slice(0, 10)
export const formatDate = (date: string) => date ? new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'To be confirmed'
export const isOverdue = (task: Task, now = todayIso()) => Boolean(task.dueDate && task.dueDate < now && !['Done', 'Deferred'].includes(task.status))
export const hasOutstandingDependency = (task: Task, tasks: Task[]) =>
  task.dependencyIds.some(id => tasks.find(t => t.id === id)?.status !== 'Done')
export const isWaitingOnOthers = (task: Task, tasks: Task[]) =>
  task.status === 'Waiting on others' || hasOutstandingDependency(task, tasks) || Boolean(task.waitingOn?.trim()) || Boolean(task.followUpDate && task.partners.trim())

export function withTaskStatus(task: Task, status: Task['status'], now = todayIso()): Task {
  if (status === 'Done' && task.status !== 'Done') {
    return { ...task, status, previousStatus: task.status, completionDate: now, lastUpdated: now }
  }
  return {
    ...task,
    status,
    deferredAt: status === 'Deferred' && task.status !== 'Deferred' ? now : task.deferredAt,
    completionDate: status === 'Done' ? (task.completionDate ?? now) : null,
    lastUpdated: now,
  }
}

export function toggleTaskCompletion(task: Task, now = todayIso()): Task {
  return task.status === 'Done'
    ? { ...task, status: task.previousStatus ?? 'In progress', completionDate: null, lastUpdated: now }
    : withTaskStatus(task, 'Done', now)
}

export function downstreamTasks(taskId: string, tasks: Task[]) {
  return tasks.filter(task => task.dependencyIds.includes(taskId))
}

export function wouldCreateDependencyCycle(taskId: string, dependencyIds: string[], tasks: Task[]) {
  if (dependencyIds.includes(taskId)) return true
  const graph = new Map(tasks.map(task => [task.id, task.id === taskId ? dependencyIds : task.dependencyIds]))
  const visits = new Set<string>()
  const reachesTask = (id: string): boolean => {
    if (id === taskId) return true
    if (visits.has(id)) return false
    visits.add(id)
    return (graph.get(id) ?? []).some(reachesTask)
  }
  return dependencyIds.some(id => {
    visits.clear()
    return reachesTask(id)
  })
}

export function coveragePercentage(data: AppData) {
  const { eligibleRequisitions: denominator, coveredRequisitions: numerator } = data.coverage
  if (denominator == null || numerator == null) return { value: null, error: '' }
  if (denominator <= 0) return { value: null, error: 'Eligible requisitions must be greater than zero.' }
  if (numerator < 0) return { value: null, error: 'Covered requisitions cannot be negative.' }
  if (numerator > denominator) return { value: null, error: 'Covered requisitions cannot exceed eligible requisitions.' }
  return { value: Math.round((numerator / denominator) * 1000) / 10, error: '' }
}

export function metrics(data: AppData, now = todayIso()) {
  const active = data.tasks.filter(t => !t.archived && t.status !== 'Deferred')
  const done = active.filter(t => t.status === 'Done')
  const unverified = active.filter(t => t.status === 'Not verified')
  const reviewed = active.filter(t => t.status !== 'Not verified')
  return {
    total: active.length,
    done: done.length,
    unverified: unverified.length,
    completion: active.length ? Math.round(done.length / active.length * 100) : 0,
    reviewedCompletion: reviewed.length ? Math.round(done.length / reviewed.length * 100) : null,
    reviewed: reviewed.length,
    critical: active.filter(t => t.priority === 'P0' && t.status !== 'Done').length,
    overdue: active.filter(t => isOverdue(t, now)).length,
    blocked: active.filter(t => t.status === 'Blocked').length,
  }
}

export function milestoneHealthDetails(milestone: Milestone, data: AppData, now = todayIso()): { health: Health; reason: string; source: 'Manual' | 'System-derived' } {
  if (milestone.manualHealth && milestone.manualHealthExplanation?.trim()) {
    return { health: milestone.manualHealth, reason: milestone.manualHealthExplanation, source: 'Manual' }
  }
  const linked = milestone.linkedTaskIds.map(id => data.tasks.find(t => t.id === id)).filter(Boolean) as Task[]
  if (milestone.businessOutcome) {
    const coverage = coveragePercentage(data)
    if (linked.some(t => t.status === 'Blocked')) return { health: 'Blocked', reason: 'A linked coverage task is explicitly blocked.', source: 'System-derived' }
    if (data.coverage.verificationStatus !== 'Verified' || coverage.value == null) return { health: 'Not verified', reason: coverage.error || 'Verified numerator and denominator data have not been entered.', source: 'System-derived' }
    return coverage.value >= data.coverage.targetPercentage
      ? { health: 'Complete', reason: `Verified coverage is ${coverage.value}%, meeting the ${data.coverage.targetPercentage}% target.`, source: 'System-derived' }
      : { health: 'At risk', reason: `Verified coverage is ${coverage.value}%, below the ${data.coverage.targetPercentage}% target.`, source: 'System-derived' }
  }
  const outstandingPrerequisites = linked.flatMap(task => task.dependencyIds.filter(id => data.tasks.find(item => item.id === id)?.status !== 'Done'))
  const blocked = linked.find(task => task.status === 'Blocked') ?? linked.flatMap(task => task.dependencyIds.map(id => data.tasks.find(item => item.id === id))).find(task => task?.status === 'Blocked')
  if (blocked) return { health: 'Blocked', reason: `${blocked.title} (${blocked.id}) is explicitly blocked.`, source: 'System-derived' }
  if (milestone.id === 'M03') {
    const blockedDimension = data.readiness.dimensions.find(dimension => dimension.status === 'Blocked')
    if (blockedDimension) return { health: 'Blocked', reason: `${blockedDimension.name} is assessed as blocked.`, source: 'System-derived' }
    if (data.readiness.decision === 'Defer') return { health: 'Blocked', reason: 'The recorded readiness decision is Defer.', source: 'System-derived' }
    if (data.readiness.decision === 'Not assessed') return { health: 'Not verified', reason: 'The readiness assessment has not been decided.', source: 'System-derived' }
    if (data.readiness.decision === 'Proceed with conditions') return { health: 'At risk', reason: `Readiness is Proceed with conditions: ${data.readiness.rationale || 'conditions require documentation'}.`, source: 'System-derived' }
  }
  if (milestone.id === 'M04' && milestoneHealthDetails(data.milestones.find(item => item.id === 'M03')!, data, now).health !== 'Complete') {
    return { health: 'Not verified', reason: 'Go-live remains dependent on a completed readiness assessment at M03.', source: 'System-derived' }
  }
  if (!linked.length || linked.some(task => task.status === 'Not verified')) return { health: 'Not verified', reason: 'One or more linked task statuses have not been verified.', source: 'System-derived' }
  if (linked.every(task => task.status === 'Done')) return { health: 'Complete', reason: 'All linked milestone tasks are complete.', source: 'System-derived' }
  const linkedRisk = data.risks.find(risk => !risk.archived && risk.status !== 'Resolved' && risk.linkedMilestoneIds?.includes(milestone.id))
  const overdueDependency = outstandingPrerequisites.map(id => data.tasks.find(task => task.id === id)).find(task => task && isOverdue(task, now))
  if (overdueDependency) return { health: 'At risk', reason: `Outstanding prerequisite ${overdueDependency.title} (${overdueDependency.id}) is overdue.`, source: 'System-derived' }
  if (linkedRisk) return { health: 'At risk', reason: `${linkedRisk.description} (${linkedRisk.id}) is an unresolved linked ${linkedRisk.status.toLowerCase()}.`, source: 'System-derived' }
  if (milestone.date < now) return { health: 'At risk', reason: 'The target date has passed and linked work is not complete.', source: 'System-derived' }
  if (outstandingPrerequisites.length) return { health: 'At risk', reason: `Outstanding prerequisites: ${[...new Set(outstandingPrerequisites)].map(id => { const task = data.tasks.find(item => item.id === id); return task ? `${task.title} (${id})` : `[Missing: ${id}]` }).join(', ')}.`, source: 'System-derived' }
  return { health: 'On track', reason: 'Linked work is reviewed with no overdue prerequisites, blockers or linked unresolved risks.', source: 'System-derived' }
}

export function milestoneHealth(milestone: Milestone, data: AppData, now = todayIso()): Health {
  return milestoneHealthDetails(milestone, data, now).health
}

export function escapeCsv(value: unknown) {
  const text = String(value ?? '')
  return `"${text.replace(/"/g, '""')}"`
}

export function tasksToCsv(tasks: Task[], referenceTasks: Task[] = tasks) {
  const keys: (keyof Task)[] = ['id', 'title', 'description', 'workstreamId', 'priority', 'pmRole', 'owner', 'partners', 'startDate', 'dueDate', 'revisedDueDate', 'dateConfidence', 'status', 'blockerReason', 'deferredAt', 'deferralReason', 'deferralReviewDate', 'definitionOfDone', 'dependencyIds', 'notes', 'nextAction', 'followUpDate', 'waitingOn', 'evidenceLink', 'acceptedOwner', 'confirmedCommitmentDate', 'lastUpdated', 'completionDate']
  const headers = [...keys, 'dependencyTitles']
  return [headers.join(','), ...tasks.map(task => [
    ...keys.map(key => escapeCsv(Array.isArray(task[key]) ? (task[key] as string[]).join('; ') : task[key])),
    escapeCsv(task.dependencyIds.map(id => referenceTasks.find(item => item.id === id)?.title ?? `[Missing: ${id}]`).join('; ')),
  ].join(','))].join('\n')
}
