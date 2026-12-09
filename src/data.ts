import type { AppData, Decision, Milestone, Risk, Task, Workstream } from './types'

export const weeks = [
  { label: 'Dec 7–13', start: '2026-12-07', end: '2026-12-13', objective: 'Validate scope and establish execution readiness.' },
  { label: 'Dec 14–20', start: '2026-12-14', end: '2026-12-20', objective: 'Mobilize communications, training and population handoff.' },
  { label: 'Dec 21–27', start: '2026-12-21', end: '2026-12-27', objective: 'Maintain critical-path continuity through holiday constraints.' },
  { label: 'Dec 28–Jan 3', start: '2026-12-28', end: '2027-01-03', objective: 'Prepare readiness evidence and resolve open dependencies.' },
  { label: 'Jan 4–10', start: '2027-01-04', end: '2027-01-10', objective: 'Assess proposed readiness criteria and close go-live gaps.' },
  { label: 'Jan 11–17', start: '2027-01-11', end: '2027-01-17', objective: 'Orchestrate target go-live and monitor activation.' },
  { label: 'Jan 18–24', start: '2027-01-18', end: '2027-01-24', objective: 'Stabilize execution and monitor adoption dependencies.' },
  { label: 'Jan 25–31', start: '2027-01-25', end: '2027-01-31', objective: 'Validate coverage outcome and document next actions.' },
]

export const workstreams: Workstream[] = [
  { id: 'wave2-ken', name: 'Wave 2: Ken Schow', shortName: 'Wave 2', owner: 'Ken Schow / TA', objective: 'Coordinate TA-led Wave 2 activation and business engagement.', color: '#0064D2', stakeholders: 'TA leaders, Recruiters, OTA' },
  { id: 'wave2-julie', name: 'Wave 2: Julie Cheng', shortName: 'Population', owner: 'Julie Cheng / TA', objective: 'Validate the in-scope requisition and interviewer population.', color: '#00A8AD', stakeholders: 'TA operations, Analytics, OTA' },
  { id: 'bxe', name: 'BXE', shortName: 'BXE', owner: 'BXE leadership', objective: 'Define a responsible expansion direction without assuming commitment.', color: '#7C3AED', stakeholders: 'BXE, TA, OTA' },
  { id: 'design', name: 'Design', shortName: 'Design', owner: 'Design leadership', objective: 'Align interview guide taxonomy and reusable standards.', color: '#E45A9E', stakeholders: 'Design, TA, Enablement' },
  { id: 'enablement', name: 'Enablement Hub', shortName: 'Enablement', owner: 'Enablement / TA', objective: 'Mobilize scalable training and centralized enablement infrastructure.', color: '#F5AF02', stakeholders: 'Enablement, Recruiters, OTA' },
  { id: 'governance', name: 'Program Governance', shortName: 'Governance', owner: 'CJ / OTA', objective: 'Orchestrate milestones, decisions, dependencies and cross-functional visibility.', color: '#23856D', stakeholders: 'TA, OTA, workstream leads' },
]

const task = (input: Partial<Task> & Pick<Task, 'id' | 'title' | 'workstreamId' | 'priority' | 'pmRole' | 'owner' | 'startDate' | 'dueDate'>): Task => ({
  description: '', partners: '', dateConfidence: 'To be confirmed', status: 'Not verified',
  definitionOfDone: '', dependencyIds: [], notes: 'Starter task — validate details before execution.',
  lastUpdated: '2026-12-06', completionDate: null, archived: false, ...input,
})

export const tasks: Task[] = [
  task({ id: 'T-001', title: 'Validate initial interviewer population handoff', description: 'Coordinate validation and handoff of the initial interviewer population to OTA.', workstreamId: 'wave2-julie', priority: 'P0', pmRole: 'Facilitate', owner: 'Julie Cheng / TA', partners: 'CJ / OTA, Analytics', startDate: '2026-12-07', dueDate: '2026-12-14', dateConfidence: 'Agreed target', definitionOfDone: 'Population is validated by the accountable TA owner and handed to OTA with exceptions documented.' }),
  task({ id: 'T-002', title: 'Mobilize leadership communications', description: 'Coordinate leadership communications planning for Wave 2 activation.', workstreamId: 'wave2-ken', priority: 'P0', pmRole: 'Facilitate', owner: 'TA leadership', partners: 'CJ / OTA, Communications', startDate: '2026-12-14', dueDate: '2026-12-18', dateConfidence: 'Agreed target', dependencyIds: ['T-001'], definitionOfDone: 'TA leadership confirms audience, message, channel and accountable sender.' }),
  task({ id: 'T-003', title: 'Mobilize training and activation plan', description: 'Prepare the TA-led training and activation execution plan.', workstreamId: 'enablement', priority: 'P0', pmRole: 'Facilitate', owner: 'Enablement / TA', partners: 'CJ / OTA, Recruiter leads', startDate: '2026-12-14', dueDate: '2026-12-18', dateConfidence: 'Agreed target', dependencyIds: ['T-001'], definitionOfDone: 'Training audience, format, facilitator, materials and timing are confirmed.' }),
  task({ id: 'T-004', title: 'Document measurable go-live readiness criteria', description: 'Convert readiness expectations into measurable evidence for alignment.', workstreamId: 'governance', priority: 'P0', pmRole: 'Own', owner: 'CJ / OTA', partners: 'TA, Enablement, workstream leads', startDate: '2026-12-14', dueDate: '2027-01-06', dateConfidence: 'Proposed', definitionOfDone: 'Criteria, evidence owners and review method are documented for D02.' }),
  task({ id: 'T-005', title: 'Prepare readiness checkpoint evidence', description: 'Aggregate evidence for the proposed January 8 checkpoint.', workstreamId: 'governance', priority: 'P0', pmRole: 'Own', owner: 'CJ / OTA', partners: 'TA and workstream leads', startDate: '2026-12-28', dueDate: '2027-01-08', dateConfidence: 'Proposed', dependencyIds: ['T-002', 'T-003', 'T-004'], definitionOfDone: 'Evidence and unresolved gaps are visible for an explicit readiness decision.' }),
  task({ id: 'T-006', title: 'Align interview guide taxonomy principles', description: 'Facilitate naming taxonomy and reusable template principles.', workstreamId: 'design', priority: 'P1', pmRole: 'Facilitate', owner: 'Design / TA', partners: 'Enablement, CJ / OTA', startDate: '2026-12-14', dueDate: '2027-01-08', dateConfidence: 'Proposed', definitionOfDone: 'Decision D03 has documented principles and accountable approval.' }),
  task({ id: 'T-007', title: 'Frame BXE expansion direction', description: 'Prepare options and dependencies for BXE expansion alignment.', workstreamId: 'bxe', priority: 'P2', pmRole: 'Monitor', owner: 'BXE leadership', partners: 'TA, CJ / OTA', startDate: '2027-01-04', dueDate: '2027-01-15', dateConfidence: 'To be confirmed', definitionOfDone: 'Options, implications and owner recommendation are documented for D05.' }),
  task({ id: 'T-008', title: 'Define requisition coverage measurement', description: 'Define covered requisition logic without inferring actual coverage.', workstreamId: 'governance', priority: 'P0', pmRole: 'Facilitate', owner: 'TA / Analytics', partners: 'CJ / OTA', startDate: '2026-12-14', dueDate: '2027-01-15', dateConfidence: 'Proposed', definitionOfDone: 'D01 is resolved with numerator, denominator, source and validation owner.' }),
  task({ id: 'T-009', title: 'Monitor post-launch requisition coverage', description: 'Monitor verified coverage data once the definition and source are approved.', workstreamId: 'wave2-ken', priority: 'P3', pmRole: 'Monitor', owner: 'TA / Analytics', partners: 'CJ / OTA', startDate: '2027-01-11', dueDate: '2027-01-31', dateConfidence: 'Agreed target', dependencyIds: ['T-008'], definitionOfDone: 'Verified coverage is entered separately from task completion and exceptions are documented.' }),
]

export const milestones: Milestone[] = [
  { id: 'M01', title: 'Initial interviewer population handoff to OTA', date: '2026-12-14', confidence: 'Agreed target', workstreamIds: ['wave2-julie'], linkedTaskIds: ['T-001'], dependencyIds: [] },
  { id: 'M02', title: 'Leadership communications & training mobilization', date: '2026-12-14', endDate: '2026-12-18', confidence: 'Agreed target', workstreamIds: ['wave2-ken', 'enablement'], linkedTaskIds: ['T-002', 'T-003'], dependencyIds: ['M01'] },
  { id: 'M03', title: 'Go-live readiness checkpoint', date: '2027-01-08', confidence: 'Proposed', workstreamIds: ['governance'], linkedTaskIds: ['T-004', 'T-005'], dependencyIds: ['M02'] },
  { id: 'M04', title: 'Wave 2 go-live', date: '2027-01-11', confidence: 'Agreed target', workstreamIds: ['wave2-ken', 'enablement', 'governance'], linkedTaskIds: ['T-005'], dependencyIds: ['M03'] },
  { id: 'M05', title: '80% in-scope requisition coverage', date: '2027-01-31', confidence: 'Agreed target', workstreamIds: ['wave2-ken', 'governance'], linkedTaskIds: ['T-008', 'T-009'], dependencyIds: ['M04'], businessOutcome: true, actualValue: null },
]

export const decisions: Decision[] = [
  { id: 'D01', title: 'Define what constitutes a covered requisition for the January 31 coverage target.', context: 'Coverage must be measured independently from PM task completion.', owner: 'TA / Analytics', stakeholders: 'CJ / OTA, Recruiter leadership', targetDate: '2027-01-15', status: 'Open', outcome: '', linkedTaskIds: ['T-008', 'T-009'], downstreamImpact: 'January 31 business outcome measurement.' },
  { id: 'D02', title: 'Establish measurable January go-live readiness criteria.', context: 'Readiness requires agreed evidence and thresholds.', owner: 'TA leadership', stakeholders: 'CJ / OTA, Enablement, workstream leads', targetDate: '2027-01-06', status: 'Open', outcome: '', linkedTaskIds: ['T-004', 'T-005'], downstreamImpact: 'Proposed readiness checkpoint and target go-live.' },
  { id: 'D03', title: 'Align on interview guide naming taxonomy and template reuse principles.', context: 'A shared approach is needed before standardization.', owner: 'Design / TA', stakeholders: 'Enablement, CJ / OTA', targetDate: '2027-01-08', status: 'Not verified', outcome: '', linkedTaskIds: ['T-006'], downstreamImpact: 'Interview guide standardization.' },
  { id: 'D04', title: "Validate Julie Cheng's in-scope requisition population.", context: 'The source population requires accountable validation.', owner: 'Julie Cheng / TA', stakeholders: 'Analytics, CJ / OTA', targetDate: '2026-12-14', status: 'Open', outcome: '', linkedTaskIds: ['T-001'], downstreamImpact: 'Population handoff and training scope.' },
  { id: 'D05', title: 'Confirm BXE and Design expansion direction.', context: 'Expansion direction remains to be aligned.', owner: 'BXE and Design leadership', stakeholders: 'TA, CJ / OTA', targetDate: '2027-01-15', status: 'Not verified', outcome: '', linkedTaskIds: ['T-006', 'T-007'], downstreamImpact: 'Sustainable expansion planning.' },
]

const riskDescriptions = [
  ['R01', 'Holiday availability may delay training.', 'enablement'],
  ['R02', 'Interviewer data may require additional validation.', 'wave2-julie'],
  ['R03', 'Leadership communications may be delayed.', 'wave2-ken'],
  ['R04', 'Requisition coverage is not yet formally defined.', 'governance'],
  ['R05', 'Go-live readiness thresholds remain unresolved.', 'governance'],
  ['R06', 'Interview guide taxonomy alignment may be delayed.', 'design'],
  ['R07', 'Current activation infrastructure requires centralized OTA support.', 'enablement'],
] as const
export const risks: Risk[] = riskDescriptions.map(([id, description, workstreamId], index) => ({
  id, description, workstreamId, probability: 'Medium', impact: index === 4 ? 'High' : 'Medium',
  severity: index === 4 ? 'High' : 'Medium', mitigation: 'Planning risk — mitigation owner to validate and update.',
  owner: 'To be confirmed', targetDate: index < 3 ? '2026-12-18' : '2027-01-08',
  status: 'Planning risk', linkedIds: [], archived: false,
}))

export const initialData: AppData = {
  version: 1, tasks, milestones, workstreams, decisions, risks,
  preferences: { selectedWeek: 0, workstreamFilter: 'all' },
}
