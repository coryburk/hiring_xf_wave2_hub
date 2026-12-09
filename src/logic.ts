import type { AppData, Health, Milestone, Task } from './types'

export const todayIso = () => new Date().toISOString().slice(0, 10)
export const formatDate = (date: string) => date ? new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'To be confirmed'
export const isOverdue = (task: Task, now = todayIso()) => Boolean(task.dueDate && task.dueDate < now && !['Done', 'Deferred'].includes(task.status))
export const hasOutstandingDependency = (task: Task, tasks: Task[]) =>
  task.dependencyIds.some(id => tasks.find(t => t.id === id)?.status !== 'Done')
export const isWaitingOnOthers = (task: Task, tasks: Task[]) =>
  hasOutstandingDependency(task, tasks) || Boolean(task.waitingOn?.trim()) || Boolean(task.followUpDate && task.partners.trim())

export function withTaskStatus(task: Task, status: Task['status'], now = todayIso()): Task {
  if (status === 'Done' && task.status !== 'Done') {
    return { ...task, status, previousStatus: task.status, completionDate: now, lastUpdated: now }
  }
  return { ...task, status, completionDate: status === 'Done' ? (task.completionDate ?? now) : null, lastUpdated: now }
}

export function toggleTaskCompletion(task: Task, now = todayIso()): Task {
  return task.status === 'Done'
    ? { ...task, status: task.previousStatus ?? 'In progress', completionDate: null, lastUpdated: now }
    : withTaskStatus(task, 'Done', now)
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

export function milestoneHealth(milestone: Milestone, data: AppData, now = todayIso()): Health {
  const linked = milestone.linkedTaskIds.map(id => data.tasks.find(t => t.id === id)).filter(Boolean) as Task[]
  if (milestone.businessOutcome) {
    if (milestone.actualValue != null) return milestone.actualValue >= 80 ? 'Complete' : 'At risk'
    if (linked.some(t => t.status === 'Blocked')) return 'Blocked'
    return 'Not verified'
  }
  if (!linked.length || linked.some(t => t.status === 'Not verified')) return 'Not verified'
  if (linked.some(t => t.status === 'Blocked')) return 'Blocked'
  if (linked.every(t => t.status === 'Done')) return 'Complete'
  const highRisk = data.risks.some(r => !r.archived && r.status !== 'Resolved' && r.severity === 'High' && (r.linkedIds.includes(milestone.id) || milestone.workstreamIds.includes(r.workstreamId)))
  if (highRisk || milestone.date < now || linked.some(t => isOverdue(t, now))) return 'At risk'
  return 'On track'
}

export function escapeCsv(value: unknown) {
  const text = String(value ?? '')
  return `"${text.replaceAll('"', '""')}"`
}

export function tasksToCsv(tasks: Task[]) {
  const keys: (keyof Task)[] = ['id', 'title', 'description', 'workstreamId', 'priority', 'pmRole', 'owner', 'partners', 'startDate', 'dueDate', 'dateConfidence', 'status', 'definitionOfDone', 'dependencyIds', 'notes', 'nextAction', 'followUpDate', 'waitingOn', 'evidenceLink', 'lastUpdated', 'completionDate']
  return [keys.join(','), ...tasks.map(t => keys.map(k => escapeCsv(Array.isArray(t[k]) ? (t[k] as string[]).join('; ') : t[k])).join(','))].join('\n')
}
