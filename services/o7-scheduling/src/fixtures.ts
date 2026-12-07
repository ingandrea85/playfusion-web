import type { FixtureCategory, MatchPhase, ScheduledMatch } from './domain.js';

/** Every unordered pair (i<j) of a group's teams — a single round-robin. */
function pairs(teams: string[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let i = 0; i < teams.length; i++)
    for (let j = i + 1; j < teams.length; j++) out.push([teams[i]!, teams[j]!]);
  return out;
}

/** Festival pairing (circle method): `n` rounds where each team meets distinct opponents. Even team
 *  counts give each team exactly min(n, teams-1) matches; odd counts add a rotating bye, so a team
 *  plays at most that many. Returns unordered pairs; ordering (home/away) is arbitrary (no legs). */
export function rotationPairs(teams: string[], n: number): Array<[string, string]> {
  if (teams.length < 2 || n < 1) return [];
  const t = [...teams];
  if (t.length % 2 === 1) t.push('__BYE__');
  const m = t.length; // even
  const rounds = Math.min(Math.floor(n), m - 1);
  const out: Array<[string, string]> = [];
  let arr = [...t];
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < m / 2; i++) {
      const a = arr[i]!, b = arr[m - 1 - i]!;
      if (a !== '__BYE__' && b !== '__BYE__') out.push([a, b]);
    }
    arr = [arr[0]!, arr[m - 1]!, ...arr.slice(1, m - 1)]; // fix first, rotate the rest
  }
  return out;
}

/** Inclusive list of ISO days from start to end (UTC, no time zone drift). */
function dateRange(start: string, end: string): string[] {
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (d <= last) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out.length ? out : [start];
}

function addMinutes(hhmm: string, mins: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = (h ?? 0) * 60 + (m ?? 0) + mins;
  const hh = Math.floor(total / 60) % 24;
  return `${String(hh).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function hhmmToMins(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

interface Placement { fields: string[]; slotMinutes: number }

/** Deterministic "plausible" fixture generator (S22 per-category placement). For each
 *  category's resolved groups (the gironi composition — S8), build each group's round-robin
 *  (doubled for HOME_AWAY), tagging every match with that category's own fields + slot length.
 *
 *  Placement is greedy first-fit over (time-slot → day → field). Occupancy is tracked GLOBALLY by
 *  physical (field, day, start-time) and by (team, day, start-time) — NOT per fields-signature — so
 *  a pinned group (fields = [X]) and a rotating group (fields = [X, Y]) sharing field X are placed
 *  on the SAME grid and can never double-book X at the same time.
 *
 *  HARD constraints: a team plays at most ONE match per (day, start-time), and a field hosts at
 *  most ONE match per (day, start-time). A match whose team or whose every candidate field is busy
 *  at (day, time) is pushed to the next free, conflict-free (slot, day). Scanning slot-major (then
 *  day) spreads matches across the event's days at the earliest time first; slots grow as needed,
 *  so nothing overflows the day range. Deterministic (no random); ids `sm-${n}` in category → group
 *  → pair order. Occupancy is interval-based, so matches of DIFFERENT slot lengths sharing a field
 *  are checked for real overlap, not just an identical start-time. */
/** A match to place: teams + its category's placement (fields + slot length), plus an optional phase
 *  (group fixtures leave it absent; festival matches set 'FESTIVAL'). */
export interface RawMatch { categoryId: string; groupLabel: string; home: string; away: string; place: Placement; phase?: MatchPhase }

/** Greedy first-fit placement over (time-slot → day → field). Occupancy is tracked as busy
 *  INTERVALS [start, start+duration) per (day, field) and per (day, team), so a field hosts one
 *  match at a time and a team plays one match at a time even when categories have DIFFERENT slot
 *  lengths that overlap on a shared field. Shared by the round-robin (buildFixtures) and festival
 *  (buildFestivalFixtures) paths; `phase` is carried through. Deterministic; ids `sm-${n}` in input
 *  order (each match takes the earliest slot-major, then day, then lowest-index free field). */
export function placeMatches(
  raw: RawMatch[], startDate: string, endDate: string, dailyStart: string, eventId: string,
): ScheduledMatch[] {
  const days = dateRange(startDate, endDate);
  const D = days.length;
  const base = hhmmToMins(dailyStart);
  const fieldIv = new Map<string, [number, number][]>(); // `${day}#${field}` → busy [start,end) intervals
  const teamIv = new Map<string, [number, number][]>();  // `${day}#${team}`  → busy [start,end) intervals
  const overlaps = (m: Map<string, [number, number][]>, key: string, s: number, e: number): boolean =>
    (m.get(key) ?? []).some(([a, b]) => a < e && s < b);
  const mark = (m: Map<string, [number, number][]>, key: string, s: number, e: number): void => {
    const l = m.get(key); if (l) l.push([s, e]); else m.set(key, [[s, e]]);
  };
  return raw.map((r, idx) => {
    let day = 0, slot = 0, field = r.place.fields[0]!;
    // First conflict-free position: slot-major (spread across days at the earliest time first).
    for (let s = 0; ; s++) {
      const st = base + s * r.place.slotMinutes;
      const en = st + r.place.slotMinutes;
      let done = false;
      for (let d = 0; d < D; d++) {
        if (overlaps(teamIv, `${d}#${r.home}`, st, en) || overlaps(teamIv, `${d}#${r.away}`, st, en)) continue;
        // First of this category's fields free for the whole interval — deterministic, lowest index.
        const free = r.place.fields.find((f) => !overlaps(fieldIv, `${d}#${f}`, st, en));
        if (free === undefined) continue;
        day = d; slot = s; field = free;
        mark(teamIv, `${d}#${r.home}`, st, en); mark(teamIv, `${d}#${r.away}`, st, en);
        mark(fieldIv, `${d}#${free}`, st, en);
        done = true; break;
      }
      if (done) break;
    }
    return {
      id: `sm-${idx + 1}`, sportEventId: eventId, categoryId: r.categoryId, groupLabel: r.groupLabel,
      day: days[day]!, time: addMinutes(dailyStart, slot * r.place.slotMinutes), field, home: r.home, away: r.away,
      ...(r.phase ? { phase: r.phase } : {}),
    };
  });
}

export function buildFixtures(
  eventId: string, startDate: string, endDate: string, dailyStart: string, cats: FixtureCategory[], phase?: MatchPhase,
): ScheduledMatch[] {
  return placeMatches(groupRaw(cats, phase), startDate, endDate, dailyStart, eventId);
}

/** The unplaced round-robin matches of the given categories' groups (see buildFixtures). Exposed so the
 *  generator can merge several formats' matches into ONE placement grid (#156 format per category). */
export function groupRaw(cats: FixtureCategory[], phase?: MatchPhase): RawMatch[] {
  const raw: RawMatch[] = [];
  for (const cat of cats) {
    const slotMinutes = cat.periods * cat.periodMinutes + cat.breakMinutes;
    const catFields = cat.fields.length ? cat.fields : ['Campo 1'];
    for (const group of cat.groups) {
      // Field per group: a pinned group plays ALL its matches on its one field (serialized); an
      // unpinned group keeps sharing the category's fields (today's rotation). The pin is honoured
      // ONLY when it names one of the category's configured fields — a stale pin (a leftover default
      // like "Campo A", or a field later removed/renamed) falls back to rotation, never a phantom field.
      const pinnedField = group.field && catFields.includes(group.field) ? group.field : undefined;
      const place: Placement = { fields: pinnedField ? [pinnedField] : catFields, slotMinutes };
      for (const [home, away] of pairs(group.teams)) {
        raw.push({ categoryId: cat.id, groupLabel: group.label, home, away, place, ...(phase ? { phase } : {}) });
        if (cat.legs === 'HOME_AWAY') raw.push({ categoryId: cat.id, groupLabel: group.label, home: away, away: home, place, ...(phase ? { phase } : {}) });
      }
    }
  }
  return raw;
}

/** One festival category: its confirmed teams + how many matches each plays + its placement config. */
export interface FestivalCategory {
  id: string; teams: string[]; matchesPerTeam: number;
  fields: string[]; periods: number; periodMinutes: number; breakMinutes: number;
}

/** Festival (non-competitive): each category's teams play `matchesPerTeam` rotation matches, placed on
 *  the shared grid (same engine as buildFixtures). No groups, no finals; every match is phase FESTIVAL
 *  with an empty groupLabel, so it never feeds the standings. */
export function buildFestivalFixtures(
  eventId: string, startDate: string, endDate: string, dailyStart: string, cats: FestivalCategory[],
): ScheduledMatch[] {
  return placeMatches(festivalRaw(cats), startDate, endDate, dailyStart, eventId);
}

/** The unplaced festival rotation matches (phase FESTIVAL) of the given categories. */
export function festivalRaw(cats: FestivalCategory[]): RawMatch[] {
  const raw: RawMatch[] = [];
  for (const cat of cats) {
    const slotMinutes = cat.periods * cat.periodMinutes + cat.breakMinutes;
    const fields = cat.fields.length ? cat.fields : ['Campo 1'];
    const place: Placement = { fields, slotMinutes };
    for (const [home, away] of rotationPairs(cat.teams, cat.matchesPerTeam)) {
      raw.push({ categoryId: cat.id, groupLabel: '', home, away, place, phase: 'FESTIVAL' });
    }
  }
  return raw;
}
