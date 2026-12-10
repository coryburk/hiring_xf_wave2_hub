import type { AppData } from './types'

export const APPLICATION_ID = 'hiring-transformation-pm-command-center'
export const STORAGE_KEY = 'hiring-transformation-pm-command-center-v1'
export const STORAGE_META_KEY = `${STORAGE_KEY}-storage-meta`
export const SNAPSHOT_KEY = `${STORAGE_KEY}-recovery-snapshots`
export const MAX_SNAPSHOTS = 5
export const MAX_HISTORY = 200

export interface StorageMetadata {
  lastSuccessfulSave: string
  lastBackupExport: string
}

export interface RecoverySnapshot {
  id: string
  createdAt: string
  reason: string
  counts: ReturnType<typeof recordCounts>
  data: AppData
}

export interface BackupEnvelope {
  applicationId: typeof APPLICATION_ID
  schemaVersion: number
  exportedAt: string
  data: AppData
}

export function recordCounts(data: AppData) {
  return {
    tasks: data.tasks.filter(task => !task.archived).length,
    milestones: data.milestones.length,
    workstreams: data.workstreams.length,
    decisions: data.decisions.length,
    risks: data.risks.filter(risk => !risk.archived).length,
    readinessAssessments: data.readiness.dimensions.length,
    coverageRecords: 1,
    archivedRecords: data.tasks.filter(task => task.archived).length + data.risks.filter(risk => risk.archived).length,
  }
}

export function readStorageMetadata(): StorageMetadata {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_META_KEY) ?? '{}') as Partial<StorageMetadata>
    return { lastSuccessfulSave: parsed.lastSuccessfulSave ?? '', lastBackupExport: parsed.lastBackupExport ?? '' }
  } catch {
    return { lastSuccessfulSave: '', lastBackupExport: '' }
  }
}

export function writeStorageMetadata(metadata: StorageMetadata) {
  localStorage.setItem(STORAGE_META_KEY, JSON.stringify(metadata))
}

export function saveAppData(data: AppData) {
  const serialized = JSON.stringify(data)
  localStorage.setItem(STORAGE_KEY, serialized)
  if (localStorage.getItem(STORAGE_KEY) !== serialized) throw new Error('Saved workspace verification failed')
  const metadata = { ...readStorageMetadata(), lastSuccessfulSave: new Date().toISOString() }
  writeStorageMetadata(metadata)
  return metadata
}

export function buildBackup(data: AppData, exportedAt = new Date().toISOString()): BackupEnvelope {
  return { applicationId: APPLICATION_ID, schemaVersion: data.version, exportedAt, data }
}

export function backupFilename(date = new Date()) {
  const stamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}-${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}`
  return `Hiring-Transformation-PM-Backup-${stamp}.json`
}

export function readSnapshots(): RecoverySnapshot[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function createRecoverySnapshot(reason: string, data: AppData) {
  const snapshot: RecoverySnapshot = {
    id: `snapshot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    reason,
    counts: recordCounts(data),
    data: JSON.parse(JSON.stringify(data)) as AppData,
  }
  const snapshots = [snapshot, ...readSnapshots()].slice(0, MAX_SNAPSHOTS)
  localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshots))
  return snapshots
}

export function deleteRecoverySnapshot(id: string) {
  const snapshots = readSnapshots().filter(snapshot => snapshot.id !== id)
  localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshots))
  return snapshots
}
