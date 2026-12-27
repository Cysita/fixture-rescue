/** Fixture Rescue v1. Plain structured-cloneable values. Times are integer local
 * minutes from the given date's midnight. Intervals [start,end), never UTC.
 *
 * Named exports at src/<module>/index.ts (ui/index.tsx), no default exports:
 * engine: solve: Solve                       verify: validate: Validate, verify: Verify
 * decisions: prepareDecisions: PrepareDecisions, questions: Questions, decide: Decide
 * data: examples: Example[]
 * io: importSchedule: ImportSchedule, drafts: Drafts, exportFile: ExportFile
 * ui: Workbench(props: WorkbenchProps)
 *
 * Match occupies [start,start+duration) on court and every listed resource.
 * Must fit a single availability window each and intersect no closure. For
 * consecutive games of each resource: gap >= rest + (different venue ? travel : 0).
 * Unknown applicable rest/travel: use lower bound 0 and report a gap, never
 * verify as executable. Same resource id means same identity in all groups.
 * Import project JSON losslessly, accept schedule CSV on re-import. Only a
 * verified full plan can unlock schedule, changes and drafts. Never send.
 */
export type Id = string
export interface Window { start: number; end: number }
export interface Court {
  id: Id
  name: string
  venue: string
  windows: Window[] // absolute availability, including any authorized overtime
}
export interface Resource {
  id: Id
  name: string
  kind: 'team' | 'player' | 'official'
  rest: number | null // min gap after playing, null = unknown, not a commitment of 0
  windows?: Window[] // if supplied, entire match must fit inside one window
}
export interface Placement { matchId: Id; start: number; courtId: Id }
export interface Match {
  id: Id
  event: string
  group: string
  label: string // original pairing or title
  start: number
  duration: number
  courtId: Id
  resourceIds: Id[] // flat union of teams, their players, and assigned officials
  locked?: boolean
  started?: boolean
  /** Explicitly confirmed unplayed. Incompatible with started or locked.
   * A past original start may then move, never before now or its original
   * start, still on original start + k * step. Absent/false keeps the freeze. */
  unplayed?: boolean
  allowedCourtIds?: Id[] // omitted = all
  after?: Id[] // listed matches must finish before or at this start
}
export interface Closure extends Window { courtId: Id; reason?: string }
export type Preference = 'people' | 'games' | 'time'
export interface Rules {
  now: number // freeze original start < now unless unplayed === true
  step: number // allowed delay per match = k * step, k >= 0, no common grid
  deadline: number // original finish target
  extension: number // maximum extra minutes, never expands windows
  maxDelay?: number
  travel: number | null // extra minutes on venue change, null if unknown
  keepPlayerOrder: boolean // teams always retain original order, officials free
  preference: Preference
}
export interface Issue {
  code: string
  message: string
  severity: 'error' | 'gap' | 'note' // invalid, provisional only, informational
  matchIds?: Id[]
  resourceIds?: Id[]
  courtId?: Id
  row?: number
}
/** Keep scope exclusions (e.g. team-level only) explicit in summaries and exports. */
export interface Answer { questionId: Id; optionId: Id; summary: string }
export interface Scenario {
  version: 1
  title: string
  date: string // YYYY-MM-DD or '' if only local times known
  timezone: string // IANA name, numeric offset, or 'local'
  courts: Court[]
  resources: Resource[]
  matches: Match[]
  closures: Closure[]
  rules: Rules
  issues: Issue[] // preserve unresolved source gaps, ambiguous IDs and assumptions
  answers: Answer[]
}

export interface Example {
  id: Id
  title: string
  description: string
  kind: 'real' | 'synthetic'
  expected: 'feasible' | 'infeasible' | 'unknown'
  source?: { title: string; url: string }
  assumptions: string[]
  scenario: Scenario
}
export interface Question {
  id: Id
  prompt: string
  witness: string // shortest concrete example in this timetable
  matchIds: Id[]
  options: { id: Id; label: string; effect: string }[]
}
/** Pure, idempotent. Add actionable issues after import/edit, never assume consent. */
export type PrepareDecisions = (s: Scenario) => Scenario
export type Questions = (s: Scenario) => Question[]
export type Decide = (s: Scenario, questionId: Id, optionId: Id) => Scenario

export interface Metrics {
  moved: number // start OR court changed
  people: number // unique known players + officials affected, never team count
  teams: number // unique affected teams
  finish: number
  overtime: number // max(0, finish - deadline)
  maxDelay: number
  totalDelay: number
}
export interface Plan {
  preference: Preference
  placements: Placement[] // exactly once per match, including unchanged matches
}
export interface SolveOptions { budgetMs: number; maxNodes?: number }
export interface SolveResult {
  status: 'found' | 'infeasible' | 'limit' | 'invalid'
  plans: Plan[] // compare all three priorities, deduplicate same dispositions
  reasons: Issue[] // include a concrete proof/explanation for infeasible
  elapsedMs: number
  nodes?: number
}
export type Solve = (s: Scenario, options: SolveOptions) => SolveResult | Promise<SolveResult>
export interface Verification {
  status: 'verified' | 'provisional' | 'invalid'
  issues: Issue[]
  metrics?: Metrics // required when not invalid, recomputed from scratch
}
export type Validate = (s: Scenario) => Issue[] // input structure + gaps, not post-outage feasibility
export type Verify = (s: Scenario, placements: Placement[]) => Verification
export interface CheckedPlan extends Plan { verification: Verification }
export type CheckedResult = Omit<SolveResult, 'plans'> & { plans: CheckedPlan[] }

export interface ImportOptions {
  mapping?: Record<string, string> // canonical field -> supplied header
  date?: string
  timezone?: string
  duration?: number
  step?: number
  sheet?: string
}
export interface ImportResult {
  scenario?: Scenario
  issues: Issue[]
  headers?: string[]
  fields?: { key: string; label: string; required: boolean }[]
  sheets?: string[]
}
export type ImportSchedule = (content: string | Uint8Array, filename: string, options?: ImportOptions) =>
  Promise<ImportResult>
export interface Draft { resourceId: Id; matchIds: Id[]; text: string }
export interface Download { filename: string; mime: string; content: string | Uint8Array }
export type Drafts = (s: Scenario, plan: CheckedPlan) => Draft[]
export type ExportKind = 'schedule' | 'changes' | 'drafts' | 'project' | 'template'
export type ExportFile = (kind: ExportKind, s?: Scenario, plan?: CheckedPlan) => Download

/** src/ui/index.tsx exports Workbench accepting these props. UI owns transient view state. */
export interface WorkbenchProps {
  examples: Example[]
  scenario: Scenario | null
  exampleId: Id | null
  issues: Issue[]
  questions: Question[]
  busy: 'import' | 'solve' | null
  error: string | null
  imported: ImportResult | null
  result: CheckedResult | null
  selected: number
  drafts: Draft[]
  canUndo?: boolean
  actions: {
    loadExample(id: Id, run?: boolean): void
    importFile(file: File | string, options?: ImportOptions): void // string = pasted text
    update(s: Scenario): void // replace immutably, invalidate results
    decide(questionId: Id, optionId: Id): void
    undo?(): void // undo a rule, answer or edit in the same project
    solve(): void
    cancel(): void
    select(index: number): void
    download(kind: ExportKind): void
    reset(): void
  }
}
