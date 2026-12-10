export const glossary = {
  responsibilities: {
    term: 'Responsibilities',
    definition: 'All active PM responsibilities across the program, including activities the PM owns, facilitates or monitors.',
  },
  overallCompletion: {
    term: 'Overall completion',
    definition: 'Completed responsibilities divided by active responsibilities, excluding archived and deferred records. This measures PM execution, not business adoption.',
  },
  reviewedCompletion: {
    term: 'Reviewed completion',
    definition: 'Completed responsibilities divided by active responsibilities with reviewed statuses. The reviewed population and unverified count remain visible.',
  },
  notVerified: {
    term: 'Not verified',
    definition: 'The current status has not yet been confirmed. This is not equivalent to Not started.',
  },
  criticalPath: {
    term: 'Critical path',
    definition: 'Management-designated P0 responsibilities requiring prioritized oversight. This is not a mathematically calculated critical path.',
  },
  overdue: {
    term: 'Overdue',
    definition: 'An active incomplete responsibility whose due date has passed.',
  },
  blocked: {
    term: 'Blocked',
    definition: 'An explicitly recorded impediment requiring resolution. An incomplete prerequisite alone does not establish a blocker.',
  },
  readyToAct: {
    term: 'Ready to act',
    definition: 'No recorded prerequisite prevents the next action. This does not imply the task has started.',
  },
  waitingPrerequisite: {
    term: 'Waiting on prerequisite',
    definition: 'One or more required upstream responsibilities remain incomplete.',
  },
  waitingOthers: {
    term: 'Waiting on others',
    definition: 'The responsibility is awaiting stakeholder action, input, information or approval. This is separate from an explicit blocker or task prerequisite.',
  },
  own: { term: 'Own', definition: 'The PM is directly responsible for delivering the specified outcome.' },
  facilitate: { term: 'Facilitate', definition: 'The PM enables stakeholder decisions, alignment and execution without automatically assuming operational ownership.' },
  monitor: { term: 'Monitor', definition: 'The PM maintains visibility, tracks progress and escalates when necessary.' },
  accountableOwner: { term: 'Accountable owner', definition: 'The person or team expected to deliver the underlying outcome.' },
  acceptedOwner: { term: 'Accepted owner', definition: 'The individual who has explicitly confirmed ownership of the responsibility.' },
  agreedTarget: { term: 'Agreed target', definition: 'A target established through stakeholder alignment. It is not necessarily an unconditional commitment.' },
  proposed: { term: 'Proposed', definition: 'A planning date or approach requiring stakeholder confirmation.' },
  confirmedCommitment: { term: 'Confirmed commitment', definition: 'A deliverable and date explicitly accepted by the accountable stakeholder.' },
  carryover: { term: 'Carryover', definition: 'An incomplete responsibility from an earlier week that remains relevant to current execution.' },
  ongoing: { term: 'Ongoing', definition: 'A responsibility with an explicit date range spanning the selected week.' },
  definitionOfDone: { term: 'Definition of completion', definition: 'The observable outcome or evidence required to consider a responsibility completed.' },
  milestoneHealth: { term: 'Milestone health', definition: 'An assessment derived from linked tasks, dependencies, dates, risks and verification, or an explicitly recorded manual assessment.' },
  planningRisk: { term: 'Planning risk', definition: 'A potential future issue requiring assessment. It is not necessarily an active incident.' },
  goLive: { term: 'Go-live', definition: 'Establish structured interviewing as the new operating process for in-scope requisitions. It does not require every interview guide to be completed in advance.' },
  readiness: { term: 'Go-live readiness', definition: 'An evidence-based assessment of whether the agreed launch conditions have been met.' },
  coverage: { term: 'Requisition coverage', definition: 'A business outcome using the agreed definition and eligible in-scope population. The target is 80% by January 31, 2027; actual coverage remains unknown until verified.' },
  browserStorage: { term: 'Browser-local storage', definition: 'Data is retained in this browser, browser profile and application origin. It is not synchronized across devices or users.' },
  jsonBackup: { term: 'JSON backup', definition: 'A portable backup of application records and supported settings.' },
  csvExport: { term: 'CSV export', definition: 'A tabular export for reporting and analysis. It is not a complete application backup.' },
  recoverySnapshot: { term: 'Recovery snapshot', definition: 'A locally retained copy created before significant data operations. It does not replace an external JSON backup.' },
  executionProgress: { term: 'Execution Progress', definition: 'Recent accomplishments and intentionally postponed responsibilities, kept separate from active execution priorities.' },
  completedThisWeek: { term: 'Completed This Week', definition: 'Responsibilities marked Completed during the current calendar week, based on the actual completion date.' },
  deferred: { term: 'Deferred', definition: 'A responsibility intentionally postponed. It is not completed or cancelled.' },
  deferralReview: { term: 'Deferral Review Date', definition: 'The date to reassess whether a deferred responsibility should resume, remain deferred or be archived.' },
  priorCompleted: { term: 'Completed in Prior Weeks', definition: 'Historical completed responsibilities retained for reporting and reference.' },
} as const

export type GlossaryKey = keyof typeof glossary
