import { DomainError } from '@playfusion/platform-lib';
import { festivalRaw, groupRaw, placeMatches, type RawMatch } from '../fixtures.js';
import { buildFinals, bracketFromParticipants } from '../finals.js';
import { compileFormat, type CustomFinalsFormat } from '../finals-format.js';
import { autoSplit, canGenerate, categoryConfig, categoryFormat, defaultConfig, type FixtureCategory, type Schedule, type ScheduleConfig, type ScheduledMatch } from '../domain.js';
import { EventNotFoundError } from '../errors.js';
import type { EventSource, FinalsFormatRepository, MatchRepository, ScheduleRepository, TeamSource } from '../ports.js';

/** Add minutes to an 'HH:mm' clock (wraps at 24h; mirrors the fixtures placer). */
function addMinutes(hhmm: string, mins: number): string {
  const total = toMinutes(hhmm) + mins;
  const hh = Math.floor(total / 60) % 24;
  return `${String(hh).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
const toMinutes = (hhmm: string): number => { const [h, m] = hhmm.split(':').map(Number); return (h ?? 0) * 60 + (m ?? 0); };

/** A category's slot length (match + break) from its resolved playing config. */
const slotMinutesOf = (config: ScheduleConfig, categoria: string): number => {
  const cc = categoryConfig(config, categoria);
  return cc.periods * cc.periodMinutes + cc.breakMinutes;
};
const fromMinutes = (min: number): string => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** The clock time at which every already-placed match on `day` has ended (each with ITS category's slot
 *  length), or `dailyStart` when none is on that day. #156: with mixed formats the finals/brackets of one
 *  category must wait for the group AND festival matches of the others sharing the fields. */
function latestEnd(matches: ScheduledMatch[], day: string, config: ScheduleConfig, dailyStart: string): string {
  let end = toMinutes(dailyStart);
  for (const m of matches) {
    if (m.day !== day) continue;
    const e = toMinutes(m.time) + slotMinutesOf(config, m.categoryId);
    if (e > end) end = e;
  }
  return fromMinutes(end);
}

/** S12/S13: build the finals matches for every category and place them on `finalsDate`.
 *  Finals must start AFTER the group matches of that day finish, so the start time is the latest
 *  group-match end on `finalsDate` (else `dailyStart`); from there time/field are sequential per
 *  category. NO cross-finals conflict-check (finals are few; declared simplification). Returns [] when
 *  no category has a finals format. `home`/`away` are placeholders resolved to real teams on read. */
function buildFinalMatches(
  sportEventId: string, finalsDate: string, dailyStart: string,
  cats: FixtureCategory[], config: ScheduleConfig, fixtures: ScheduledMatch[],
  formatMap: Map<string, CustomFinalsFormat | undefined>,
): ScheduledMatch[] {
  // Latest end among the matches already placed on the finals day (any category, any format — #156)
  // → finals start there (or dailyStart).
  const finalsStart = latestEnd(fixtures, finalsDate, config, dailyStart);

  const out: ScheduledMatch[] = [];
  let n = 0;
  for (const cat of cats) {
    // Finals format is per category (moved from the o3 event): the byCategory override else the
    // top-level default ("same play-config for all categories" flag). No format ⇒ skip this category.
    const cc = categoryConfig(config, cat.id);
    // SP1: a custom finals format (finalsFormatId) OVERRIDES the built-in finalsType for this category.
    let draws;
    if (cc.finalsFormatId) {
      const format = formatMap.get(cc.finalsFormatId);
      if (!format) continue; // catalog entry removed → no bracket for this category
      const totalTeams = cat.groups.reduce((sum, g) => sum + g.teams.length, 0);
      if (format.seeds > totalTeams) throw new DomainError('FINALS_SEEDS_EXCEED_TEAMS', `format "${format.name}" needs ${format.seeds} qualifiers but ${cat.id} has ${totalTeams}`, 422);
      draws = compileFormat(format);
    } else if (cc.finalsType && cc.finalsEnabled !== false) {
      draws = buildFinals(cat.groups.map((g) => ({ label: g.label, size: g.teams.length })), cc.finalsType, { finalsTeamsToBracket: cc.finalsTeamsToBracket, qualifiersPerGroup: cc.finalsQualifiersPerGroup, thirdPlace: cc.finalsThirdPlace });
    } else {
      continue;
    }
    const fields = cat.fields.length ? cat.fields : ['Campo 1'];
    const slotMinutes = cat.periods * cat.periodMinutes + cat.breakMinutes;
    draws.forEach((d, i) => {
      // Omit undefined placement fields — DynamoDB's document marshaller rejects `undefined`
      // (FINAL_GROUP draws carry no placement range).
      out.push({
        id: `fm-${++n}`, sportEventId, categoryId: cat.id, groupLabel: d.bracketLabel,
        day: finalsDate, time: addMinutes(finalsStart, Math.floor(i / fields.length) * slotMinutes),
        field: fields[i % fields.length]!, home: d.home, away: d.away, status: 'SCHEDULED',
        phase: d.phase, bracketLabel: d.bracketLabel, round: d.round, order: d.order, slot: d.slot,
        ...(d.placementFrom !== undefined ? { placementFrom: d.placementFrom } : {}),
        ...(d.placementTo !== undefined ? { placementTo: d.placementTo } : {}),
      });
    });
  }
  return out;
}

/** Epic #143 (S4) — `bracket` (solo tabellone): build each category's single-elimination bracket
 *  directly from its confirmed participants (no gironi, no standings). Round 1 carries real names; the
 *  per-category custom finals format (finalsFormatId) still governs the shape when set — its `Seed k`
 *  entry refs are substituted with the k-th participant, later `Vincente <slot>` links resolve on read.
 *  Absent a custom format, a default single-elim over all participants. Matches are placed on
 *  `finalsDate` from `dailyStart`, sequential per category (few matches, no cross-category conflict
 *  check — same simplification as the finals). */
const SEED_ONLY = /^Seed (\d+)$/;
function buildBracketMatches(
  sportEventId: string, finalsDate: string, start: string,
  categorie: string[], config: ScheduleConfig,
  byCategory: Map<string, string[]>, formatMap: Map<string, CustomFinalsFormat | undefined>,
): ScheduledMatch[] {
  const out: ScheduledMatch[] = [];
  let n = 0;
  for (const categoria of categorie) {
    const participants = byCategory.get(categoria) ?? [];
    if (participants.length < 2) continue; // nothing to bracket
    const cc = categoryConfig(config, categoria);
    let draws;
    if (cc.finalsFormatId) {
      const format = formatMap.get(cc.finalsFormatId);
      if (!format) continue; // catalog entry removed → no bracket for this category
      if (format.seeds > participants.length) throw new DomainError('FINALS_SEEDS_EXCEED_TEAMS', `format "${format.name}" needs ${format.seeds} qualifiers but ${categoria} has ${participants.length}`, 422);
      const sub = (label: string): string => { const m = SEED_ONLY.exec(label); return m ? (participants[Number(m[1]) - 1] ?? label) : label; };
      draws = compileFormat(format).map((d) => ({ ...d, home: sub(d.home), away: sub(d.away) }));
    } else {
      draws = bracketFromParticipants(participants, { thirdPlace: cc.finalsThirdPlace });
    }
    const fields = cc.fields.length ? cc.fields : ['Campo 1'];
    const slotMinutes = cc.periods * cc.periodMinutes + cc.breakMinutes;
    draws.forEach((d, i) => {
      out.push({
        id: `bm-${++n}`, sportEventId, categoryId: categoria, groupLabel: d.bracketLabel,
        day: finalsDate, time: addMinutes(start, Math.floor(i / fields.length) * slotMinutes),
        field: fields[i % fields.length]!, home: d.home, away: d.away, status: 'SCHEDULED',
        phase: d.phase, bracketLabel: d.bracketLabel, round: d.round, order: d.order, slot: d.slot,
        ...(d.placementFrom !== undefined ? { placementFrom: d.placementFrom } : {}),
        ...(d.placementTo !== undefined ? { placementTo: d.placementTo } : {}),
      });
    });
  }
  return out;
}

export interface GenerateScheduleDeps {
  schedules: ScheduleRepository;
  matches: MatchRepository;
  events: EventSource;
  teams: TeamSource;
  formats: FinalsFormatRepository;
}
export interface GenerateScheduleInput {
  sportEventId: string;
  organizationId: string;
  config: ScheduleConfig;
}

/** Generate the fixtures for an event from its confirmed teams (o5) and categories (o3),
 *  applying the S7 group config uniformly to every category. Regenerable while not yet
 *  approved; a no-op (returns the current schedule) once APPROVED/PUBLISHED. */
export function generateSchedule(deps: GenerateScheduleDeps) {
  return async (input: GenerateScheduleInput): Promise<Schedule> => {
    const { schedules, matches, events, teams } = deps;
    const existing = await schedules.get(input.sportEventId);
    const current: Schedule = existing ?? {
      sportEventId: input.sportEventId, organizationId: input.organizationId,
      status: 'NONE', config: defaultConfig(),
    };
    if (!canGenerate(current.status)) return current;

    const event = await events.get(input.sportEventId);
    if (!event) throw new EventNotFoundError(input.sportEventId);
    const byCategory = await teams.confirmedByCategory(input.sportEventId);

    // SP1: load the custom finals formats referenced by any category (global catalog), so the
    // synchronous bracket builder can compile them. Distinct ids only. (Needed by both paths.)
    const formatIds = [...new Set(event.categorie.map((c) => categoryConfig(input.config, c).finalsFormatId).filter((x): x is string => !!x))];
    const formatMap = new Map<string, CustomFinalsFormat | undefined>();
    for (const id of formatIds) formatMap.set(id, await deps.formats.get(id));

    // #156: each category plays its OWN format (byCategory override, else the event format). The
    // group-based and festival categories' matches are merged into ONE placement grid (no field or team
    // double-booking across formats); then the finals of the competitive categories and the brackets of
    // the solo-tabellone categories are appended on finalsDate, after everything already on that day.
    // With a single format for every category this reduces exactly to the former per-format paths.
    const finalsDate = input.config.finalsDate ?? event.dates.to;
    const raw: RawMatch[] = [];
    const competitive: FixtureCategory[] = [];
    const bracketCats: string[] = [];
    // Resolve a category's groups: the explicit o3 gironi composition (S8) when it exists and is
    // non-empty, otherwise the S7 auto-split of confirmed teams by config.groupsCount.
    const groupsOf = (categoria: string) => {
      const composed = event.gironi?.[categoria]?.groups;
      return composed?.some((g) => g.teams.length) ? composed : autoSplit(byCategory.get(categoria) ?? [], input.config.groupsCount);
    };
    for (const categoria of event.categorie) {
      const format = categoryFormat(input.config, categoria, event.format);
      // S22: each category plays on its own fields/timing/legs (byCategory override, else defaults).
      const cc = categoryConfig(input.config, categoria);
      const timing = { fields: cc.fields, periods: cc.periods, periodMinutes: cc.periodMinutes, breakMinutes: cc.breakMinutes };
      if (format === 'bracket') {
        // Epic #143 (S4): solo tabellone — no gironi, no group fixtures, no standings; the category's
        // single-elimination bracket is seeded directly from its confirmed participants (below).
        bracketCats.push(categoria);
      } else if (format === 'festival' && input.config.festivalUsePools) {
        // Festival a POOL (non-competitive): round-robin WITHIN each (o3-composed) pool. Phase FESTIVAL
        // → no standings, no finals.
        raw.push(...groupRaw([{ id: categoria, name: categoria, legs: 'SINGLE', groups: groupsOf(categoria), ...timing }], 'FESTIVAL'));
      } else if (format === 'festival') {
        // Festival a rotazione (default, non-competitive): each team plays N rotation matches.
        raw.push(...festivalRaw([{ id: categoria, teams: byCategory.get(categoria) ?? [], matchesPerTeam: cc.festivalMatchesPerTeam ?? 3, ...timing }]));
      } else {
        const fc: FixtureCategory = { id: categoria, name: categoria, legs: cc.legs, groups: groupsOf(categoria), ...timing };
        competitive.push(fc);
        raw.push(...groupRaw([fc]));
      }
    }
    const placed = placeMatches(raw, event.dates.from, event.dates.to, input.config.dailyStart, input.sportEventId);
    // S12/S13: each competitive category's finals bracket (per-category finals format from the schedule
    // config; buildFinalMatches skips categories with no format).
    const finals = buildFinalMatches(input.sportEventId, finalsDate, input.config.dailyStart, competitive, input.config, placed, formatMap);
    const brackets = bracketCats.length
      ? buildBracketMatches(input.sportEventId, finalsDate, latestEnd([...placed, ...finals], finalsDate, input.config, input.config.dailyStart), bracketCats, input.config, byCategory, formatMap)
      : [];
    const allMatches: ScheduledMatch[] = [...placed, ...finals, ...brackets];
    await matches.replace(input.sportEventId, allMatches);

    const next: Schedule = { ...current, organizationId: current.organizationId, config: input.config, status: 'GENERATED' };
    await schedules.save(next);
    return next;
  };
}
