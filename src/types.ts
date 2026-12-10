export type ViewId =
  | 'command'
  | 'timeline'
  | 'weekly'
  | 'tasks'
  | 'decisions'
  | 'risks'
  | 'workstreams'

export type TaskStatus = 'Not verified' | 'Not started' | 'In progress' | 'Waiting on others' | 'Blocked' | 'Done' | 'Deferred'
export type Priority = 'P0' | 'P1' | 'P2' | 'P3'
export type PMRole = 'Own' | 'Facilitate' | 'Monitor'
export type DateConfidence = 'Agreed target' | 'Proposed' | 'To be confirmed'
export type Health = 'Not verified' | 'On track' | 'At risk' | 'Blocked' | 'Complete'

export interface Task {
  id: string
  title: string
  description: string
  workstreamId: string
  priority: Priority
  pmRole: PMRole
  owner: string
  partners: string
  startDate: string
  dueDate: string
  dateConfidence: DateConfidence
  status: TaskStatus
  previousStatus?: TaskStatus
  definitionOfDone: string
  dependencyIds: string[]
  notes: string
  nextAction: string
  blockerReason: string
  followUpDate: string
  waitingOn: string
  evidenceLink: string
  acceptedOwner: string
  confirmedCommitmentDate: string
  deferredAt: string
  deferralReason: string
  deferralReviewDate: string
  revisedDueDate: string
  lastUpdated: string
  completionDate: string | null
  archived: boolean
}

export interface Milestone {
  id: string
  title: string
  date: string
  endDate?: string
  confidence: DateConfidence
  workstreamIds: string[]
  linkedTaskIds: string[]
  dependencyIds: string[]
  businessOutcome?: boolean
  actualValue?: number | null
  manualHealth?: Exclude<Health, 'Complete'> | ''
  manualHealthExplanation?: string
}

export interface Workstream {
  id: string
  name: string
  shortName: string
  owner: string
  objective: string
  color: string
  stakeholders: string
}

export interface Decision {
  id: string
  title: string
  context: string
  owner: string
  stakeholders: string
  targetDate: string
  dateConfidence: DateConfidence
  status: 'Not verified' | 'Open' | 'In review' | 'Resolved' | 'Deferred'
  outcome: string
  linkedTaskIds: string[]
  downstreamImpact: string
  options: string
  decisionDate: string
  rationale: string
  nextAction: string
}

export interface Risk {
  id: string
  description: string
  workstreamId: string
  probability: 'Low' | 'Medium' | 'High'
  impact: 'Low' | 'Medium' | 'High'
  severity: 'Low' | 'Medium' | 'High' | 'Critical'
  mitigation: string
  owner: string
  targetDate: string
  status: 'Not verified' | 'Planning risk' | 'Active issue' | 'Monitoring' | 'Resolved'
  linkedIds: string[]
  linkedTaskIds: string[]
  linkedMilestoneIds: string[]
  linkageStatus: 'Proposed planning links' | 'Accepted'
  mitigationActions: string
  mitigationStatus: 'Not verified' | 'Not started' | 'In progress' | 'Complete'
  followUpDate: string
  escalationRequired: string
  archived: boolean
}

export interface ReadinessDimension {
  id: string
  name: string
  criterion: string
  owner: string
  evidence: string
  status: 'Not verified' | 'Ready' | 'At risk' | 'Blocked' | 'Not applicable'
  outstandingAction: string
}

export interface ReadinessAssessment {
  dimensions: ReadinessDimension[]
  decision: 'Not assessed' | 'Proceed' | 'Proceed with conditions' | 'Defer'
  rationale: string
  decisionDate: string
}

export interface CoverageOutcome {
  definition: string
  eligibleRequisitions: number | null
  coveredRequisitions: number | null
  targetPercentage: number
  reportingDate: string
  dataSource: string
  verificationStatus: 'Not verified' | 'Verified'
  notes: string
}

export interface Preferences {
  selectedWeek: number
  workstreamFilter: string
  upcomingCriticalExpanded: boolean
  priorCompletedExpanded: boolean
  welcomeDismissed: boolean
  timelineMode: 'strategic' | 'detailed'
  timelineExpandedWorkstreams: string[]
}

export interface ChangeHistoryEntry {
  id: string
  timestamp: string
  recordId: string
  recordType: 'Task' | 'Decision' | 'Risk' | 'Readiness' | 'Coverage'
  field: string
  previousValue: unknown
  newValue: unknown
}

export interface AppData {
  version: 6
  tasks: Task[]
  milestones: Milestone[]
  workstreams: Workstream[]
  decisions: Decision[]
  risks: Risk[]
  readiness: ReadinessAssessment
  coverage: CoverageOutcome
  preferences: Preferences
  history: ChangeHistoryEntry[]
}
