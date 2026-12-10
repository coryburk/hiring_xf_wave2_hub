import type { AppData, Decision, Milestone, Risk, Task, Workstream } from './types'

export const weeks = [
  { label: 'Dec 7–13', start: '2026-12-07', end: '2026-12-13', objective: 'Mobilize data extraction and governance.' },
  { label: 'Dec 14–20', start: '2026-12-14', end: '2026-12-20', objective: 'Leadership alignment, participant handoff, training launch and enablement.' },
  { label: 'Dec 21–27', start: '2026-12-21', end: '2026-12-27', objective: 'Monitor training and activation progress, accounting for holiday availability.' },
  { label: 'Dec 28–Jan 3', start: '2026-12-28', end: '2027-01-03', objective: 'Monitor readiness and outstanding dependencies.' },
  { label: 'Jan 4–10', start: '2027-01-04', end: '2027-01-10', objective: 'Validate readiness and resolve launch blockers.' },
  { label: 'Jan 11–17', start: '2027-01-11', end: '2027-01-17', objective: 'Launch and stabilize Wave 2.' },
  { label: 'Jan 18–24', start: '2027-01-18', end: '2027-01-24', objective: 'Monitor adoption and progressive coverage.' },
  { label: 'Jan 25–31', start: '2027-01-25', end: '2027-01-31', objective: 'Assess coverage target and capture learnings.' },
]

export function currentWeekIndex(date = new Date().toISOString().slice(0, 10)) {
  const index = weeks.findIndex(week => date >= week.start && date <= week.end)
  if (index >= 0) return index
  return date < weeks[0].start ? 0 : weeks.length - 1
}

export const workstreams: Workstream[] = [
  { id: 'data-population', name: 'Data and Population', shortName: 'Data', owner: 'TA with CJ orchestration', objective: 'Validate participant and requisition populations before handoff.', color: '#0064D2', stakeholders: 'CJ, Dale, Alec, Annalena, Melodie, TA' },
  { id: 'leadership', name: 'Leadership Alignment', shortName: 'Leadership', owner: 'TA', objective: 'Establish sponsorship and TA-owned business communications.', color: '#7C3AED', stakeholders: 'TA, CJ, OTA, leadership sponsors' },
  { id: 'training', name: 'Training and Activation', shortName: 'Activation', owner: 'TA and OTA', objective: 'Launch and monitor training and account activation for validated participants.', color: '#00A8AD', stakeholders: 'Melodie, TA, OTA, CJ' },
  { id: 'guide-standardization', name: 'Interview Guide Standardization', shortName: 'Guides', owner: 'TA and OTA', objective: 'Align scalable taxonomy and guide reuse principles.', color: '#E45A9E', stakeholders: 'TA, OTA, CJ' },
  { id: 'enablement', name: 'Enablement Hub', shortName: 'Enablement', owner: 'CJ / OTA', objective: 'Advance guide inventory and discoverability infrastructure.', color: '#F5AF02', stakeholders: 'CJ, Melodie, OTA' },
  { id: 'governance', name: 'Program Governance', shortName: 'Governance', owner: 'CJ / OTA', objective: 'Orchestrate milestones, ownership, dependencies, measurement and visibility.', color: '#23856D', stakeholders: 'TA, OTA, Shae, workstream leads' },
  { id: 'bxe', name: 'BXE', shortName: 'BXE', owner: 'Alec / TA', objective: 'Clarify leadership endorsement and expansion direction.', color: '#7C3AED', stakeholders: 'Alec, TA, CJ, OTA' },
  { id: 'design', name: 'Design', shortName: 'Design', owner: 'TA, individual owner to confirm', objective: 'Close the pilot and align the next-phase execution approach.', color: '#D9468F', stakeholders: 'Design, TA, CJ, OTA' },
  { id: 'readiness', name: 'Go-live Readiness', shortName: 'Readiness', owner: 'TA and OTA', objective: 'Define evidence-based readiness and coordinate the target launch.', color: '#EA580C', stakeholders: 'TA, OTA, CJ, workstream leads' },
  { id: 'coverage', name: 'Adoption and Coverage', shortName: 'Coverage', owner: 'TA', objective: 'Monitor verified progressive requisition coverage without inferring results.', color: '#16A34A', stakeholders: 'TA, CJ, OTA, Visier' },
]

const task = (input: Pick<Task, 'id' | 'title' | 'workstreamId' | 'priority' | 'pmRole' | 'owner' | 'dueDate' | 'dateConfidence' | 'definitionOfDone'> & Partial<Task>): Task => ({
  description: '',
  partners: '',
  startDate: '',
  status: 'Not verified',
  dependencyIds: [],
  notes: '',
  nextAction: '',
  blockerReason: '',
  followUpDate: '',
  waitingOn: '',
  evidenceLink: '',
  acceptedOwner: '',
  confirmedCommitmentDate: '',
  deferredAt: '',
  deferralReason: '',
  deferralReviewDate: '',
  revisedDueDate: '',
  lastUpdated: '2026-12-09',
  completionDate: null,
  archived: false,
  ...input,
})

export const tasks: Task[] = [
  task({ id: 'T01', title: 'Coordinate Paradox interviewer data pull', workstreamId: 'data-population', priority: 'P0', pmRole: 'Own', owner: 'CJ', partners: 'Dale', dueDate: '2026-12-11', dateConfidence: 'Proposed', definitionOfDone: 'Six months of historical interviewer activity extracted from Paradox for Ken Schow, Julie Cheng, BXE and Design across applicable regions. Dale performs the technical data extraction.' }),
  task({ id: 'T02', title: 'Validate in-scope requisition populations', workstreamId: 'data-population', priority: 'P0', pmRole: 'Facilitate', owner: 'TA, individual owner to confirm', partners: 'Alec, Annalena, CJ', dueDate: '2026-12-14', dateConfidence: 'Proposed', definitionOfDone: "Ken and Julie's in-scope requisition populations and organizational exclusions validated by TA. Ken's initial population is 27 requisitions, subject to validation. Julie's population is TBD." }),
  task({ id: 'T03', title: 'Validate historical interviewer population', workstreamId: 'data-population', priority: 'P0', pmRole: 'Facilitate', owner: 'TA, individual owner to confirm', partners: 'CJ, Melodie', dueDate: '2026-12-14', dateConfidence: 'Proposed', dependencyIds: ['T01'], definitionOfDone: 'Historical interviewer records reviewed for scope, completeness, duplicates and exclusions.' }),
  task({ id: 'T04', title: 'Coordinate participant handoff to OTA', workstreamId: 'data-population', priority: 'P0', pmRole: 'Own', owner: 'CJ', partners: 'TA, Melodie', dueDate: '2026-12-14', dateConfidence: 'Agreed target', dependencyIds: ['T02', 'T03'], definitionOfDone: 'Validated initial interviewer population delivered to Melodie in an actionable format.' }),
  task({ id: 'T05', title: 'Confirm leadership communications approach', workstreamId: 'leadership', priority: 'P0', pmRole: 'Facilitate', owner: 'TA, individual owner to confirm', partners: 'Alec, Annalena, CJ, OTA', dueDate: '2026-12-18', dateConfidence: 'Proposed', definitionOfDone: 'Leadership communication approach, sponsorship requirements and delivery ownership established for Ken and Julie.' }),
  task({ id: 'T06', title: 'Coordinate shadow communications support', workstreamId: 'leadership', priority: 'P1', pmRole: 'Facilitate', owner: 'CJ', partners: 'TA, OTA', dueDate: '2026-12-18', dateConfidence: 'Proposed', definitionOfDone: 'TA confirms whether OTA messaging support is required. If required, support is coordinated without transferring business ownership to OTA.' }),
  task({ id: 'T07', title: 'Monitor leadership-sponsored communications', workstreamId: 'leadership', priority: 'P0', pmRole: 'Monitor', owner: 'TA, individual owner to confirm', partners: 'CJ, OTA', dueDate: '2026-12-18', dateConfidence: 'Proposed', dependencyIds: ['T05'], definitionOfDone: 'Leadership-sponsored communications are confirmed or outstanding barriers are documented.' }),
  task({ id: 'T08', title: 'Coordinate training campaign launch', workstreamId: 'training', priority: 'P0', pmRole: 'Facilitate', owner: 'Melodie', partners: 'CJ, TA', dueDate: '2026-12-18', dateConfidence: 'Proposed', dependencyIds: ['T04'], definitionOfDone: 'Initial training campaigns assigned to the validated participant population, coordinated with leadership communications.' }),
  task({ id: 'T09', title: 'Establish activation dashboard visibility', workstreamId: 'training', priority: 'P1', pmRole: 'Facilitate', owner: 'OTA', partners: 'Melodie, CJ', dueDate: '2026-12-18', dateConfidence: 'Proposed', dependencyIds: ['T04'], definitionOfDone: 'Ken and Julie activation tracking established, including training and account activation.' }),
  task({ id: 'T10', title: 'Monitor training and activation progress', workstreamId: 'training', priority: 'P1', pmRole: 'Monitor', owner: 'TA and OTA', partners: 'Melodie, CJ', startDate: '2026-12-18', dueDate: '2027-01-08', dateConfidence: 'Proposed', dependencyIds: ['T08', 'T09'], definitionOfDone: 'Readiness progress, outstanding requirements and escalation needs visible before go-live.' }),
  task({ id: 'T11', title: 'Facilitate interview guide taxonomy alignment', workstreamId: 'guide-standardization', priority: 'P1', pmRole: 'Own', owner: 'CJ', partners: 'TA, OTA', dueDate: '2026-12-18', dateConfidence: 'Proposed', definitionOfDone: 'TA and OTA align on scalable naming conventions, role families, levels and guide reuse principles.' }),
  task({ id: 'T12', title: 'Advance Enablement Hub guide inventory', workstreamId: 'enablement', priority: 'P1', pmRole: 'Own', owner: 'CJ', partners: 'Melodie', dueDate: '2026-12-18', dateConfidence: 'Proposed', definitionOfDone: 'Initial guide inventory and discoverability framework established, with remaining gaps documented.' }),
  task({ id: 'T13', title: 'Facilitate definition of 80% req coverage', workstreamId: 'governance', priority: 'P1', pmRole: 'Facilitate', owner: 'TA, individual owner to confirm', partners: 'CJ, OTA', dueDate: '2026-12-18', dateConfidence: 'Proposed', definitionOfDone: 'TA and OTA agree on the definition of a covered requisition, numerator, denominator, reporting methodology and measurement cadence. Visier is the primary operational source for the requisition population.' }),
  task({ id: 'T14', title: 'Establish go-live readiness criteria', workstreamId: 'readiness', priority: 'P1', pmRole: 'Facilitate', owner: 'TA and OTA', partners: 'CJ', dueDate: '2026-12-18', dateConfidence: 'Proposed', definitionOfDone: 'Measurable leadership, recruiter, interviewer, training, activation and enablement readiness criteria agreed.' }),
  task({ id: 'T15', title: 'Update Monday.com program governance', workstreamId: 'governance', priority: 'P0', pmRole: 'Own', owner: 'CJ', dueDate: '2026-12-11', dateConfidence: 'Proposed', definitionOfDone: 'Shared milestones, owners, dependencies and risks reflected in Monday.com.' }),
  task({ id: 'T16', title: 'Validate Wave 2 RASCI and decision rights', workstreamId: 'governance', priority: 'P1', pmRole: 'Own', owner: 'CJ', partners: 'Shae, TA, OTA', dueDate: '2026-12-18', dateConfidence: 'Proposed', definitionOfDone: 'Workstream ownership, decision rights and support responsibilities reviewed with appropriate stakeholders.' }),
  task({ id: 'T17', title: 'Coordinate BXE leadership readout visibility', workstreamId: 'bxe', priority: 'P1', pmRole: 'Monitor', owner: 'Alec', partners: 'CJ', dueDate: '2026-12-18', dateConfidence: 'Proposed', definitionOfDone: "Timing, approach and outcome of Alec's leadership readout documented, including outstanding expansion decisions." }),
  task({ id: 'T18', title: 'Confirm BXE expansion direction', workstreamId: 'bxe', priority: 'P1', pmRole: 'Facilitate', owner: 'Alec', partners: 'CJ, OTA', dueDate: '2026-12-18', dateConfidence: 'Proposed', definitionOfDone: 'Leadership endorsement status and next-phase expansion approach confirmed or documented as outstanding.' }),
  task({ id: 'T19', title: 'Coordinate Design pilot closure', workstreamId: 'design', priority: 'P1', pmRole: 'Facilitate', owner: 'To be confirmed', partners: 'CJ, TA, OTA', dueDate: '2026-12-18', dateConfidence: 'Proposed', definitionOfDone: 'Pilot outcomes, learnings, closure narrative and outstanding decisions documented.' }),
  task({ id: 'T20', title: 'Facilitate Design B-test alignment', workstreamId: 'design', priority: 'P1', pmRole: 'Facilitate', owner: 'TA, individual owner to confirm', partners: 'CJ, OTA', dueDate: '2026-12-18', dateConfidence: 'Proposed', definitionOfDone: 'Next-phase self-service enablement and recruiter-led execution approach aligned.' }),
  task({ id: 'T21', title: 'Facilitate go-live readiness checkpoint', workstreamId: 'readiness', priority: 'P0', pmRole: 'Own', owner: 'CJ', partners: 'TA, OTA', dueDate: '2027-01-08', dateConfidence: 'Proposed', dependencyIds: ['T07', 'T10', 'T14'], definitionOfDone: 'Readiness reviewed against agreed criteria, with outstanding risks and launch decisions documented.' }),
  task({ id: 'T22', title: 'Coordinate Wave 2 go-live', workstreamId: 'readiness', priority: 'P0', pmRole: 'Facilitate', owner: 'TA and OTA', partners: 'CJ', dueDate: '2027-01-11', dateConfidence: 'Agreed target', dependencyIds: ['T21'], definitionOfDone: 'New structured interviewing operating process launched for agreed in-scope requisitions, subject to readiness approval.' }),
  task({ id: 'T23', title: 'Monitor progressive requisition coverage', workstreamId: 'coverage', priority: 'P1', pmRole: 'Monitor', owner: 'TA', partners: 'CJ, OTA', startDate: '2027-01-11', dueDate: '2027-01-31', dateConfidence: 'Agreed target', dependencyIds: ['T13', 'T22'], definitionOfDone: 'Progress toward 80% in-scope requisition coverage tracked using the agreed definition. Actual coverage remains unknown until verified.' }),
  task({ id: 'T24', title: 'Capture operating model learnings', workstreamId: 'governance', priority: 'P2', pmRole: 'Own', owner: 'CJ', partners: 'TA, OTA', startDate: '2027-01-11', dueDate: '2027-01-31', dateConfidence: 'Proposed', definitionOfDone: 'Expansion learnings, operating model gaps and recommendations documented to inform future deployment.' }),
]

export const milestones: Milestone[] = [
  { id: 'M01', title: 'Initial participant handoff to OTA', date: '2026-12-14', confidence: 'Agreed target', workstreamIds: ['data-population'], linkedTaskIds: ['T04'], dependencyIds: [] },
  { id: 'M02', title: 'Leadership communications & training mobilization', date: '2026-12-14', endDate: '2026-12-18', confidence: 'Proposed', workstreamIds: ['leadership', 'training'], linkedTaskIds: ['T07', 'T08', 'T09'], dependencyIds: ['M01'] },
  { id: 'M03', title: 'Go-live readiness checkpoint', date: '2027-01-08', confidence: 'Proposed', workstreamIds: ['readiness'], linkedTaskIds: ['T21'], dependencyIds: ['M02'] },
  { id: 'M04', title: 'Wave 2 go-live', date: '2027-01-11', confidence: 'Agreed target', workstreamIds: ['readiness'], linkedTaskIds: ['T22'], dependencyIds: ['M03'] },
  { id: 'M05', title: '80% in-scope requisition coverage', date: '2027-01-31', confidence: 'Agreed target', workstreamIds: ['coverage', 'governance'], linkedTaskIds: ['T23'], dependencyIds: ['M04'], businessOutcome: true, actualValue: null },
]

const decision = (input: Pick<Decision, 'id' | 'title' | 'targetDate' | 'linkedTaskIds' | 'owner' | 'downstreamImpact'> & Partial<Decision>): Decision => ({
  context: 'Decision remains open pending accountable stakeholder alignment.',
  stakeholders: 'TA, OTA, CJ',
  status: 'Not verified',
  dateConfidence: input.targetDate ? 'Proposed' : 'To be confirmed',
  outcome: '',
  options: '',
  decisionDate: '',
  rationale: '',
  nextAction: '',
  ...input,
})

export const decisions: Decision[] = [
  decision({ id: 'D01', title: 'Define covered requisition', targetDate: '2026-12-18', linkedTaskIds: ['T13'], owner: 'To be confirmed', downstreamImpact: 'January 31 coverage methodology and measurement.' }),
  decision({ id: 'D02', title: 'Establish go-live readiness criteria', targetDate: '2026-12-18', linkedTaskIds: ['T14'], owner: 'To be confirmed', downstreamImpact: 'Proposed readiness checkpoint and launch decision.' }),
  decision({ id: 'D03', title: 'Align interview guide taxonomy', targetDate: '2026-12-18', linkedTaskIds: ['T11'], owner: 'To be confirmed', downstreamImpact: 'Scalable guide naming and reuse.' }),
  decision({ id: 'D04', title: "Validate Julie's requisition population", targetDate: '2026-12-14', linkedTaskIds: ['T02'], owner: 'To be confirmed', downstreamImpact: 'Participant population and training scope.' }),
  decision({ id: 'D05', title: 'Confirm BXE expansion direction', targetDate: '', linkedTaskIds: ['T18'], owner: 'To be confirmed', downstreamImpact: 'BXE next-phase expansion planning.' }),
  decision({ id: 'D06', title: 'Confirm Design next-phase approach', targetDate: '', linkedTaskIds: ['T20'], owner: 'To be confirmed', downstreamImpact: 'Design self-service enablement and recruiter-led execution.' }),
  decision({ id: 'D07', title: 'Confirm individual TA ownership', targetDate: '', linkedTaskIds: ['T02', 'T03', 'T05', 'T13', 'T14'], owner: 'To be confirmed', downstreamImpact: 'Clear accountability across population, communications, measurement and readiness.' }),
]

const riskDescriptions = [
  ['R01', 'Holiday availability may delay training.', 'training'],
  ['R02', 'Interviewer data may require additional validation.', 'data-population'],
  ['R03', 'Leadership communications may be delayed.', 'leadership'],
  ['R04', 'Requisition coverage is not yet formally defined.', 'governance'],
  ['R05', 'Go-live readiness thresholds remain unresolved.', 'readiness'],
  ['R06', 'Interview guide taxonomy alignment may be delayed.', 'guide-standardization'],
  ['R07', 'Current activation infrastructure requires centralized OTA support.', 'enablement'],
] as const

const proposedRiskLinks: Record<string, { tasks: string[]; milestones: string[] }> = {
  R01: { tasks: ['T08', 'T10', 'T21'], milestones: ['M03', 'M04'] },
  R02: { tasks: ['T01', 'T03', 'T04'], milestones: ['M01'] },
  R03: { tasks: ['T05', 'T07', 'T21'], milestones: ['M02', 'M03'] },
  R04: { tasks: ['T13', 'T23'], milestones: ['M05'] },
  R05: { tasks: ['T14', 'T21'], milestones: ['M03', 'M04'] },
  R06: { tasks: ['T11', 'T12'], milestones: [] },
  R07: { tasks: ['T08', 'T09', 'T10'], milestones: ['M02', 'M03'] },
}

export const risks: Risk[] = riskDescriptions.map(([id, description, workstreamId], index) => ({
  id,
  description,
  workstreamId,
  probability: 'Medium',
  impact: index === 4 ? 'High' : 'Medium',
  severity: index === 4 ? 'High' : 'Medium',
  mitigation: 'Planning risk — mitigation owner to validate and update.',
  owner: 'To be confirmed',
  targetDate: index < 3 ? '2026-12-18' : '2027-01-08',
  status: 'Planning risk',
  linkedIds: [],
  linkedTaskIds: proposedRiskLinks[id].tasks,
  linkedMilestoneIds: proposedRiskLinks[id].milestones,
  linkageStatus: 'Proposed planning links',
  mitigationActions: '',
  mitigationStatus: 'Not verified',
  followUpDate: '',
  escalationRequired: '',
  archived: false,
}))

export const readiness = {
  dimensions: [
    'Leadership alignment',
    'Recruiter readiness',
    'Interviewer population validation',
    'Training completion',
    'BrightHire activation',
    'Interview planning resources',
    'Governance and measurement',
    'Outstanding critical blockers',
  ].map((name, index) => ({
    id: `RD${String(index + 1).padStart(2, '0')}`,
    name,
    criterion: '',
    owner: '',
    evidence: '',
    status: 'Not verified' as const,
    outstandingAction: '',
  })),
  decision: 'Not assessed' as const,
  rationale: '',
  decisionDate: '',
}

export const coverage = {
  definition: '',
  eligibleRequisitions: null,
  coveredRequisitions: null,
  targetPercentage: 80,
  reportingDate: '',
  dataSource: 'Visier',
  verificationStatus: 'Not verified' as const,
  notes: '',
}

export const initialData: AppData = {
  version: 6,
  tasks,
  milestones,
  workstreams,
  decisions,
  risks,
  readiness,
  coverage,
  preferences: {
    selectedWeek: currentWeekIndex(),
    workstreamFilter: 'all',
    upcomingCriticalExpanded: true,
    priorCompletedExpanded: false,
    welcomeDismissed: false,
    timelineMode: 'strategic',
    timelineExpandedWorkstreams: workstreams.map(workstream => workstream.id),
  },
  history: [],
}
