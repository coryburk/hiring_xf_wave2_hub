import { coveragePercentage, wouldCreateDependencyCycle } from './logic'
import { APPLICATION_ID } from './persistence'
import type { AppData, ChangeHistoryEntry, TaskStatus } from './types'

export type IntegrityLevel = 'Passed' | 'Warning' | 'Error'
export interface IntegrityIssue {
  level: IntegrityLevel
  code: string
  description: string
  recordId?: string
}

const taskStatuses: TaskStatus[] = ['Not verified', 'Not started', 'In progress', 'Waiting on others', 'Blocked', 'Done', 'Deferred']
const decisionStatuses = ['Not verified', 'Open', 'In review', 'Resolved', 'Deferred']
const riskStatuses = ['Not verified', 'Planning risk', 'Active issue', 'Monitoring', 'Resolved']
const dateFields = ['startDate', 'dueDate', 'completionDate', 'followUpDate', 'confirmedCommitmentDate', 'deferredAt', 'deferralReviewDate', 'revisedDueDate'] as const
const isValidDate = (value: unknown) => !value || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T12:00:00`).getTime()))

function duplicateIds(ids: string[]) {
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))]
}

export function validateData(data: AppData): IntegrityIssue[] {
  const issues: IntegrityIssue[] = []
  const validateUnique = (type: string, ids: string[]) => {
    const duplicates = duplicateIds(ids)
    issues.push(duplicates.length
      ? { level: 'Error', code: `duplicate-${type}`, description: `Duplicate ${type} IDs: ${duplicates.join(', ')}. Rename or remove duplicates manually.` }
      : { level: 'Passed', code: `unique-${type}`, description: `All ${type} IDs are unique.` })
  }
  validateUnique('task', data.tasks.map(record => record.id))
  validateUnique('milestone', data.milestones.map(record => record.id))
  validateUnique('decision', data.decisions.map(record => record.id))
  validateUnique('risk', data.risks.map(record => record.id))

  const workstreamIds = new Set(data.workstreams.map(record => record.id))
  const invalidWorkstreams = data.tasks.filter(task => !workstreamIds.has(task.workstreamId))
  issues.push(invalidWorkstreams.length
    ? { level: 'Error', code: 'workstream-reference', description: `Tasks with invalid workstreams: ${invalidWorkstreams.map(task => task.id).join(', ')}.` }
    : { level: 'Passed', code: 'workstream-reference', description: 'All task workstream references resolve.' })

  const taskIds = new Set(data.tasks.map(record => record.id))
  const invalidDependencies = data.tasks.flatMap(task => task.dependencyIds.filter(id => !taskIds.has(id)).map(id => `${task.id} → ${id}`))
  issues.push(invalidDependencies.length
    ? { level: 'Error', code: 'task-dependency-reference', description: `Invalid task dependencies: ${invalidDependencies.join(', ')}.` }
    : { level: 'Passed', code: 'task-dependency-reference', description: 'All task dependency references resolve.' })

  const milestoneIds = new Set(data.milestones.map(record => record.id))
  const invalidMilestones = data.milestones.flatMap(milestone => milestone.dependencyIds.filter(id => !milestoneIds.has(id)).map(id => `${milestone.id} → ${id}`))
  issues.push(invalidMilestones.length
    ? { level: 'Error', code: 'milestone-dependency-reference', description: `Invalid milestone dependencies: ${invalidMilestones.join(', ')}.` }
    : { level: 'Passed', code: 'milestone-dependency-reference', description: 'All milestone dependency references resolve.' })

  const circular = data.tasks.filter(task => wouldCreateDependencyCycle(task.id, task.dependencyIds, data.tasks)).map(task => task.id)
  issues.push(circular.length
    ? { level: 'Error', code: 'circular-dependencies', description: `Circular or self-dependencies involve: ${circular.join(', ')}.` }
    : { level: 'Passed', code: 'circular-dependencies', description: 'No circular or self-dependencies were detected.' })

  const invalidStatuses = [
    ...data.tasks.filter(task => !taskStatuses.includes(task.status)).map(task => task.id),
    ...data.decisions.filter(decision => !decisionStatuses.includes(decision.status)).map(decision => decision.id),
    ...data.risks.filter(risk => !riskStatuses.includes(risk.status)).map(risk => risk.id),
  ]
  issues.push(invalidStatuses.length
    ? { level: 'Error', code: 'status-values', description: `Invalid status values on: ${invalidStatuses.join(', ')}.` }
    : { level: 'Passed', code: 'status-values', description: 'Task, decision and risk statuses are valid.' })

  const invalidDates = data.tasks.flatMap(task => dateFields.filter(field => !isValidDate(task[field])).map(field => `${task.id}.${field}`))
  issues.push(invalidDates.length
    ? { level: 'Error', code: 'date-values', description: `Invalid ISO dates: ${invalidDates.join(', ')}.` }
    : { level: 'Passed', code: 'date-values', description: 'Task dates are valid ISO dates or blank.' })

  const completionMismatch = data.tasks.filter(task => (task.status === 'Done' && !task.completionDate) || (task.status !== 'Done' && Boolean(task.completionDate)))
  issues.push(completionMismatch.length
    ? { level: 'Warning', code: 'completion-consistency', description: `Review completion date consistency for: ${completionMismatch.map(task => task.id).join(', ')}.` }
    : { level: 'Passed', code: 'completion-consistency', description: 'Completion dates are consistent with task statuses.' })

  const coverage = coveragePercentage(data)
  issues.push(coverage.error
    ? { level: 'Error', code: 'coverage-values', description: coverage.error }
    : { level: 'Passed', code: 'coverage-values', description: coverage.value == null ? 'Coverage is unknown and contains no invalid values.' : `Coverage values are valid (${coverage.value}%).` })

  const productionIds = Array.from({ length: 24 }, (_, index) => `T${String(index + 1).padStart(2, '0')}`)
  const missingProduction = productionIds.filter(id => !data.tasks.some(task => task.id === id))
  issues.push(missingProduction.length
    ? { level: 'Error', code: 'production-records', description: `Missing production tasks: ${missingProduction.join(', ')}.` }
    : { level: 'Passed', code: 'production-records', description: 'All 24 original production task IDs are present exactly once.' })
  return issues
}

export function appendHistory(data: AppData, entries: Omit<ChangeHistoryEntry, 'id' | 'timestamp'>[], limit = 200): AppData {
  if (!entries.length) return data
  const timestamp = new Date().toISOString()
  const additions = entries.map((entry, index) => ({ ...entry, id: `history-${Date.now()}-${index}`, timestamp }))
  return { ...data, history: [...additions, ...(data.history ?? [])].slice(0, limit) }
}

export function meaningfulChanges(previous: AppData, next: AppData): Omit<ChangeHistoryEntry, 'id' | 'timestamp'>[] {
  const entries: Omit<ChangeHistoryEntry, 'id' | 'timestamp'>[] = []
  const compare = (recordType: ChangeHistoryEntry['recordType'], recordId: string, field: string, previousValue: unknown, newValue: unknown) => {
    if (JSON.stringify(previousValue) !== JSON.stringify(newValue)) entries.push({ recordType, recordId, field, previousValue, newValue })
  }
  for (const task of next.tasks) {
    const before = previous.tasks.find(item => item.id === task.id)
    if (!before) continue
    for (const field of ['status', 'dueDate', 'priority', 'owner'] as const) compare('Task', task.id, field, before[field], task[field])
  }
  for (const decision of next.decisions) {
    const before = previous.decisions.find(item => item.id === decision.id)
    if (before) compare('Decision', decision.id, 'outcome', before.outcome, decision.outcome)
  }
  for (const risk of next.risks) {
    const before = previous.risks.find(item => item.id === risk.id)
    if (before) compare('Risk', risk.id, 'status', before.status, risk.status)
  }
  for (const dimension of next.readiness.dimensions) {
    const before = previous.readiness.dimensions.find(item => item.id === dimension.id)
    if (before) compare('Readiness', dimension.id, 'status', before.status, dimension.status)
  }
  compare('Readiness', 'M03', 'decision', previous.readiness.decision, next.readiness.decision)
  for (const field of ['eligibleRequisitions', 'coveredRequisitions', 'verificationStatus'] as const) compare('Coverage', 'M05', field, previous.coverage[field], next.coverage[field])
  return entries
}

export interface BackupValidation {
  data: Record<string, unknown> | null
  exportedAt: string
  schemaVersion: number | null
  issues: IntegrityIssue[]
  legacy: boolean
}

export function validateBackup(input: unknown): BackupValidation {
  const issues: IntegrityIssue[] = []
  if (!input || typeof input !== 'object') return { data: null, exportedAt: '', schemaVersion: null, legacy: false, issues: [{ level: 'Error', code: 'backup-format', description: 'The selected file is not a JSON object.' }] }
  const raw = input as Record<string, unknown>
  const isEnvelope = 'applicationId' in raw || 'data' in raw
  if (isEnvelope && raw.applicationId !== APPLICATION_ID) issues.push({ level: 'Error', code: 'application-id', description: 'Application identifier does not match this PM Command Center.' })
  const data = (isEnvelope ? raw.data : raw) as Record<string, unknown>
  const schemaVersion = Number((isEnvelope ? raw.schemaVersion : data?.version) ?? 0)
  if (!isEnvelope) issues.push({ level: 'Warning', code: 'legacy-backup', description: 'Legacy backup has no application identifier or export metadata. Review compatibility before restoring.' })
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1 || schemaVersion > 6) issues.push({ level: 'Error', code: 'schema-version', description: `Unsupported schema version: ${schemaVersion || 'missing'}.` })
  for (const key of ['tasks', 'milestones', 'workstreams', 'decisions', 'risks']) {
    if (!Array.isArray(data?.[key])) issues.push({ level: 'Error', code: `structure-${key}`, description: `Required record array "${key}" is missing or invalid.` })
  }
  if (Array.isArray(data?.tasks)) {
    const ids = (data.tasks as { id?: string }[]).map(task => task.id ?? '')
    const duplicates = duplicateIds(ids)
    if (duplicates.length) issues.push({ level: 'Error', code: 'import-duplicate-tasks', description: `Duplicate task IDs in backup: ${duplicates.join(', ')}.` })
    const idSet = new Set(ids)
    const invalidRefs = (data.tasks as { id?: string; dependencyIds?: string[] }[]).flatMap(task => (task.dependencyIds ?? []).filter(id => !idSet.has(id)).map(id => `${task.id} → ${id}`))
    if (invalidRefs.length) issues.push({ level: 'Error', code: 'import-dependencies', description: `Invalid dependency references: ${invalidRefs.join(', ')}.` })
  }
  if (!issues.some(issue => issue.level === 'Error')) issues.push({ level: 'Passed', code: 'backup-structure', description: 'Backup structure and compatibility checks passed.' })
  return { data: data ?? null, exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '', schemaVersion, issues, legacy: !isEnvelope }
}
