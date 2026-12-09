export type ViewId =
  | 'command'
  | 'timeline'
  | 'weekly'
  | 'tasks'
  | 'decisions'
  | 'risks'
  | 'workstreams'

export type TaskStatus = 'Not verified' | 'Not started' | 'In progress' | 'Blocked' | 'Done' | 'Deferred'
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
  followUpDate: string
  waitingOn: string
  evidenceLink: string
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
  status: 'Not verified' | 'Planning risk' | 'Monitoring' | 'Resolved'
  linkedIds: string[]
  archived: boolean
}

export interface Preferences {
  selectedWeek: number
  workstreamFilter: string
}

export interface AppData {
  version: 3
  tasks: Task[]
  milestones: Milestone[]
  workstreams: Workstream[]
  decisions: Decision[]
  risks: Risk[]
  preferences: Preferences
}
