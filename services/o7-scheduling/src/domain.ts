/** O7 scheduling domain: the Schedule status machine and its config.
 *
 *  A Schedule advances NONE → GENERATED → APPROVED → PUBLISHED. Generating is allowed
 *  (and re-allowed) while the schedule is not yet approved; once APPROVED the config
 *  locks, so a later generate is a no-op. Approve only from GENERATED; publish only
 *  from APPROVED. */
export type ScheduleStatus = 'NONE' | 'GENERATED' | 'APPROVED' | 'PUBLISHED';

/** Number of legs in a group's round-robin. HOME_AWAY doubles every pairing (return
 *  fixtures with home/away swapped). */
export type Legs = 'SINGLE' | 'HOME_AWAY';

/** Per-category playing config (S22): a category's own fields + match-format params +
 *  leg count. Different categories can play on different fields with different durations
 *  (e.g. U10 short pitches/times vs U14 full pitch/long times). */
export interface CategorySchedule {
  fields: string[];
  periods: number;
  periodMinutes: number;
  breakMinutes: number;
  legs: Legs;
  // Finals format (moved from the o3 event so categories of one tournament can differ). Resolved
  // per category from `byCategory` else the top-level default (see categoryConfig). `finalsType`
  // absent (or `finalsEnabled === false`) ⇒ no bracket for that category. `finalsTeamsToBracket`
  // sizes the SPLIT_GROUP_FINALS bracket.
  finalsType?: FinalsType;
  finalsEnabled?: boolean;
  finalsTeamsToBracket?: number;
  /** SP1: a custom finals format id (from the global catalog). When set, it OVERRIDES `finalsType`
   *  for this category — generate compiles the format's bracket instead of a built-in. */
  finalsFormatId?: string;
  /** finali-formule SP-A2: add a 3rd/4th-place final between the two semifinal losers. Applies to
   *  knockout brackets (solo tabellone + GROUP_KNOCKOUT). Default off. */
  finalsThirdPlace?: boolean;
  /** finali-formule SP-A3: how many top teams of each group qualify to the GROUP_KNOCKOUT. Default 1. */
  finalsQualifiersPerGroup?: number;
  /** Festival: matches each team plays (default 3). Per-category override of the top-level default. */
  festivalMatchesPerTeam?: number;
  /** #156: this category's competition format, overriding the o3 event format (the default). Lets one
   *  event mix e.g. a non-competitive Festival U6 with gironi+finali U8–U12. Absent ⇒ event format. */
  format?: EventFormat;
}

/** The event formats (Epic #143). Mirrors o3's `SportEvent.format` structurally (ADR-002: no import). */
export type EventFormat = 'groups' | 'groups+bracket' | 'bracket' | 'festival';

/** Fields + match-format params live on the Schedule (O7), never on the Event/Category.
 *  The top-level fields/periods/…/legs are the DEFAULTS applied to every category; S22
 *  adds an optional `byCategory` override so each category can have its own fields +
 *  timing + legs. `dailyStart`/`slotsPerDay` (facility window) and `groupsCount` (the
 *  auto-split fallback) stay global. */
export interface ScheduleConfig {
  fields: string[];
  periods: number;
  periodMinutes: number;
  breakMinutes: number;
  dailyStart: string; // 'HH:mm'
  groupsCount: number;
  legs: Legs;
  byCategory?: Record<string, CategorySchedule>;
  /** S12: the day the finals bracket is played on (global for the event). Absent ⇒ the event's last day. */
  finalsDate?: string;
  /** Default finals format applied to every category (the "same for all" mode). A `byCategory`
   *  entry overrides it per category. */
  finalsType?: FinalsType;
  finalsEnabled?: boolean;
  finalsTeamsToBracket?: number;
  /** SP1: default custom finals format id (overrides finalsType). Per-category via byCategory. */
  finalsFormatId?: string;
  /** finali-formule SP-A2: default 3rd/4th-place final toggle. Per-category via byCategory. */
  finalsThirdPlace?: boolean;
  /** finali-formule SP-A3: default GROUP_KNOCKOUT qualifiers-per-group. Per-category via byCategory. */
  finalsQualifiersPerGroup?: number;
  /** Festival: default matches each team plays (default 3). Per-category via byCategory. */
  festivalMatchesPerTeam?: number;
  /** Slice B — festival split into POOLS (round-robin within each o3-composed pool) instead of the
   *  global rotation. Event-level. Default false. */
  festivalUsePools?: boolean;
  /** Slice C — one field (shared across categories) for the 1º/2º final; those finals are serialized
   *  on it. Event-level. Absent ⇒ finals stay on their category fields. */
  finalissimaField?: string;
}

/** Resolve a category's playing config: its `byCategory` override if present, else the
 *  top-level defaults — including the finals format ("same for all" default vs per-category). */
export function categoryConfig(config: ScheduleConfig, categoria: string): CategorySchedule {
  return config.byCategory?.[categoria] ?? {
    fields: config.fields, periods: config.periods, periodMinutes: config.periodMinutes,
    breakMinutes: config.breakMinutes, legs: config.legs,
    finalsType: config.finalsType, finalsEnabled: config.finalsEnabled, finalsTeamsToBracket: config.finalsTeamsToBracket,
    finalsFormatId: config.finalsFormatId, finalsThirdPlace: config.finalsThirdPlace,
    finalsQualifiersPerGroup: config.finalsQualifiersPerGroup,
    festivalMatchesPerTeam: config.festivalMatchesPerTeam,
  };
}

/** #156: a category's effective format — its `byCategory[c].format` override, else the event's format,
 *  else the legacy default `groups+bracket`. NOT part of `categoryConfig`'s top-level fallback on
 *  purpose: the "same config for all" defaults never carry a format, the event does. */
export function categoryFormat(config: ScheduleConfig, categoria: string, eventFormat: EventFormat | undefined): EventFormat {
  return config.byCategory?.[categoria]?.format ?? eventFormat ?? 'groups+bracket';
}

export interface Schedule {
  sportEventId: string;
  organizationId: string;
  status: ScheduleStatus;
  config: ScheduleConfig;
}

/** S26: a match's lifecycle. SCHEDULED → LIVE (kickoff, `startedAt` set) → FINISHED
 *  (result frozen). CANCELLED is an organizer-only override reachable from any live state.
 *  Only FINISHED matches count in the standings. Legacy fixtures (pre-S26) carry no
 *  `status`; they are treated as SCHEDULED, but a legacy match that already has both scores
 *  is counted in the standings as if FINISHED (see `countsForStandings`). */
export type MatchStatus = 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'CANCELLED';

/** S12: a match belongs to the group stage or the finals bracket. Absent ⇒ GROUP (legacy). Only
 *  GROUP matches feed the standings; FINAL matches carry bracket metadata + placeholder home/away
 *  (`1ª Girone A`, `Vincente SF1`) resolved to real teams on read. */
export type MatchPhase = 'GROUP' | 'FINAL' | 'FINAL_GROUP' | 'FESTIVAL';

/** S12: how the finals bracket is drawn. Single source of truth = the shared @playfusion/finals-format
 *  lib (where the pure generators live); re-exported here so o7 code keeps importing it from domain. */
import type { FinalsType } from '@playfusion/finals-format';
export type { FinalsType };

/** A placed group-stage fixture. `categoryId` is the categoria string (categories are
 *  plain strings on the o3 event today); `home`/`away` are the confirmed teams' labels
 *  (participantRef until a real team name exists — S14). */
export interface ScheduledMatch {
  id: string;
  sportEventId: string;
  categoryId: string;
  groupLabel: string;
  day: string;  // 'YYYY-MM-DD'
  time: string; // 'HH:mm'
  field: string;
  home: string;
  away: string;
  // S10: result. null/undefined = not played; both set = played.
  homeScore?: number | null;
  awayScore?: number | null;
  // S26: lifecycle. Absent on legacy fixtures → treated as SCHEDULED.
  status?: MatchStatus;
  startedAt?: string | null; // ISO instant of kickoff (set on start), else null/undefined.
  // S12: finals. `phase` absent ⇒ GROUP. FINAL matches carry bracket metadata; `home`/`away` hold
  // placeholders (`1ª Girone A`, `Vincente SF1`) and `homeResolved`/`awayResolved` are filled on read
  // once the qualifier is known (S12) — winner propagation for `Vincente …` is S13.
  phase?: MatchPhase;
  bracketLabel?: string;
  round?: string;
  order?: number;
  // S13: finals bracket wiring. `slot` labels a knockout match (e.g. 'SF1', 'F1', 'T2-SF1', 'FG1')
  // so a later round's `Vincente <slot>` placeholder can be resolved to its winner (propagation).
  // `placementFrom`/`placementTo` are the two ranks a placement/final match decides.
  slot?: string;
  placementFrom?: number;
  placementTo?: number;
  // Which side advances when a knockout (FINAL) match ends level: the organizer/director decrees it
  // (rules applied offline — no shootout modelled). Used by winner propagation on a draw.
  decidedWinner?: 'HOME' | 'AWAY';
  homeResolved?: string; // read-only (derived); never persisted
  awayResolved?: string;
}

/** The winning side of a FINISHED match: by score, or (on a draw) the decreed winner. Undefined if
 *  not finished, unplayed, or a draw with no decree. */
export function winningSide(m: ScheduledMatch): 'HOME' | 'AWAY' | undefined {
  if (m.status !== 'FINISHED' || m.homeScore == null || m.awayScore == null) return undefined;
  if (m.homeScore !== m.awayScore) return m.homeScore > m.awayScore ? 'HOME' : 'AWAY';
  return m.decidedWinner;
}

/** S13: a computed final-ranking row for one category. `team` set = position decided; `pending` set
 *  = still to define (a finals result missing / a KO draw undecided / a final-group tie unresolved). */
export interface FinalStandingRow { position: number; team?: string; pending?: 'result' | 'tie' }
export interface CategoryFinalStanding { categoryId: string; rows: FinalStandingRow[] }

/** A match with a result recorded (both scores set). */
export function isPlayed(m: ScheduledMatch): boolean {
  return m.homeScore !== null && m.homeScore !== undefined && m.awayScore !== null && m.awayScore !== undefined;
}

/** The lifecycle status a match effectively has, defaulting legacy (statusless) fixtures to
 *  SCHEDULED. */
export function effectiveStatus(m: ScheduledMatch): MatchStatus {
  return m.status ?? 'SCHEDULED';
}

/** Whether a match contributes to the standings: only FINISHED (S26), with a legacy fallback
 *  so pre-S26 played fixtures (no status) still count. CANCELLED / LIVE / SCHEDULED never do. */
export function countsForStandings(m: ScheduledMatch): boolean {
  if (m.status === 'FINISHED') return true;
  if (m.status == null) return isPlayed(m); // legacy fixtures predate the lifecycle
  return false;
}

/** S10: a computed standings row for one team within a group. */
export interface StandingRow {
  team: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
}

/** S11: the ordered tie-break criteria (points is always the implicit primary criterion, never
 *  in the list). Defined locally — o7 must not import o3's identical type (ADR-002). Mirrors the
 *  o3 event's `tieBreak` config (S6), which o7 reads over HTTP. */
export type TieBreakCriterion = 'HEAD_TO_HEAD' | 'GOAL_DIFFERENCE' | 'GOALS_FOR';

/** S11: an organizer's manual resolution of a residual perfect tie, keyed by (event, category,
 *  group). `order` is the tied teams in the decided order. `resolvedBy`/`resolvedAt` are the audit
 *  trail (#44: "registrato e auditabile"). Self-invalidating: the override only applies while it
 *  still covers exactly the tied set (see ranking). */
export interface TieOverride {
  sportEventId: string;
  categoryId: string;
  groupLabel: string;
  order: string[];
  resolvedBy: string;
  resolvedAt: string;
}

export interface GroupStanding {
  categoryId: string;
  groupLabel: string;
  rows: StandingRow[];
  /** S11: sets of teams still perfectly tied after the policy was exhausted and no override
   *  applied. Their mutual order in `rows` is name-based (arbitrary, non-sporting). Empty when the
   *  group is fully resolved. */
  unresolved: string[][];
  /** S11: audit of the manual override applied to this group, if any. */
  override?: { order: string[]; resolvedBy: string; resolvedAt: string };
}

/** A resolved group: its label + the teams composing it. */
export interface ResolvedGroup { label: string; teams: string[]; field?: string }

/** One category fed to buildFixtures: its resolved groups (from the o3 gironi composition
 *  when present, else auto-split — S8), leg count, and its own placement config (fields +
 *  match timing — S22). buildFixtures places each category on its own `fields` with its own
 *  slot length. */
export interface FixtureCategory {
  id: string;
  name: string;
  legs: Legs;
  groups: ResolvedGroup[];
  fields: string[];
  periods: number;
  periodMinutes: number;
  breakMinutes: number;
}

/** Round-robin auto-seed used when a category has no explicit gironi composition (S7
 *  fallback): team i → group `i % groupsCount`. Mirrors o3's `autoDraw` (ADR-002: BCs
 *  cannot share code, and this trivial split is duplicated by design). */
export function autoSplit(teams: string[], groupsCount: number): ResolvedGroup[] {
  const n = Math.max(1, Math.floor(groupsCount));
  const groups: ResolvedGroup[] = Array.from({ length: n }, (_, i) => ({ label: `Girone ${String.fromCharCode(65 + i)}`, teams: [] }));
  teams.forEach((t, i) => groups[i % n]!.teams.push(t));
  return groups;
}

/** A single match's placement — the patch a reschedule applies. */
export interface SlotPatch { day: string; time: string; field: string }

/** True when some *other* match already occupies the target slot (same day+time+field).
 *  Two matches on the same field at the same day+time is the conflict S9 blocks. */
export function slotConflict(matches: ScheduledMatch[], matchId: string, patch: SlotPatch): boolean {
  return matches.some((m) => m.id !== matchId && m.day === patch.day && m.time === patch.time && m.field === patch.field);
}

export function defaultConfig(): ScheduleConfig {
  return { fields: ['Campo A', 'Campo B'], periods: 2, periodMinutes: 20, breakMinutes: 10, dailyStart: '09:00', groupsCount: 1, legs: 'SINGLE' };
}

/** Generate is allowed only while the config is still editable (not yet approved). */
export function canGenerate(status: ScheduleStatus): boolean {
  return status === 'NONE' || status === 'GENERATED';
}

/** Approve advances GENERATED → APPROVED; any other state is left untouched. */
export function nextOnApprove(status: ScheduleStatus): ScheduleStatus {
  return status === 'GENERATED' ? 'APPROVED' : status;
}

/** Publish advances APPROVED → PUBLISHED; any other state is left untouched. */
export function nextOnPublish(status: ScheduleStatus): ScheduleStatus {
  return status === 'APPROVED' ? 'PUBLISHED' : status;
}

/** S26 match-lifecycle transition guards. Each answers "is this transition allowed from
 *  `status`?"; idempotent re-entry (start a LIVE, finish a FINISHED) is allowed. CANCELLED is
 *  terminal — nothing transitions out of it. */
export function canStart(status: MatchStatus): boolean {
  return status === 'SCHEDULED' || status === 'LIVE';
}
export function canFinish(status: MatchStatus): boolean {
  return status === 'SCHEDULED' || status === 'LIVE' || status === 'FINISHED';
}
/** Cancel (organizer only) is allowed from any non-terminal state. */
export function canCancel(status: MatchStatus): boolean {
  return status !== 'CANCELLED';
}
/** A result may be recorded/corrected while not cancelled; recording auto-advances a
 *  SCHEDULED match to LIVE (see recordResult). CANCELLED rejects results. */
export function canRecord(status: MatchStatus): boolean {
  return status !== 'CANCELLED';
}
