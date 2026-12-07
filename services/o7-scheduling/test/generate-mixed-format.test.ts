import { describe, it, expect, vi } from 'vitest';
import { generateSchedule } from '../src/application/generate-schedule.js';
import { categoryFormat, defaultConfig, type CategorySchedule, type ScheduleConfig, type ScheduledMatch } from '../src/domain.js';
import { scheduleConfigBody } from '../src/handler.js';
import type { EventView } from '../src/ports.js';
import { teamFinishes } from '../src/resources.js';

// Issue #156 — format per category: one event mixing a non-competitive Festival category (e.g. U6)
// with competitive group+finals categories (U8…), on SHARED fields, without double-booking.

const event = (over: Partial<EventView> = {}): EventView =>
  ({ sportEventId: 'e1', dates: { from: '2026-04-19', to: '2026-04-19' }, categorie: ['U6', 'U8'], format: 'groups+bracket', ...over });

function deps(ev: EventView, teams: Map<string, string[]>) {
  const replace = vi.fn(async (_id: string, _ms: ScheduledMatch[]) => {});
  return {
    replace,
    d: {
      schedules: { get: async () => undefined, save: async () => {} },
      matches: { list: async () => [], replace },
      events: { get: async () => ev },
      teams: { confirmedByCategory: async () => teams },
      formats: { listByOrg: async () => [], get: async () => undefined, save: async () => {}, delete: async () => {} },
    },
  };
}

const cat = (over: Partial<CategorySchedule> = {}): CategorySchedule =>
  ({ fields: ['Campo 1', 'Campo 2'], periods: 1, periodMinutes: 15, breakMinutes: 5, legs: 'SINGLE', ...over });

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h! * 60 + m!; };

/** No field hosts two overlapping matches on the same day (interval check, per-category slot length). */
function assertNoFieldOverlap(ms: ScheduledMatch[], slotOf: (m: ScheduledMatch) => number) {
  const byField = new Map<string, Array<[number, number]>>();
  for (const m of ms) {
    const k = `${m.day}#${m.field}`;
    const s = toMin(m.time), e = s + slotOf(m);
    for (const [a, b] of byField.get(k) ?? []) expect(a < e && s < b, `overlap on ${k} at ${m.time}`).toBe(false);
    byField.set(k, [...(byField.get(k) ?? []), [s, e]]);
  }
}

describe('categoryFormat — per-category override, else the event format', () => {
  it('byCategory.format wins; categories without it inherit the event format', () => {
    const config: ScheduleConfig = { ...defaultConfig(), byCategory: { U6: cat({ format: 'festival' }), U8: cat() } };
    expect(categoryFormat(config, 'U6', 'groups+bracket')).toBe('festival');
    expect(categoryFormat(config, 'U8', 'groups+bracket')).toBe('groups+bracket');
    expect(categoryFormat(config, 'U10', 'groups+bracket')).toBe('groups+bracket'); // no byCategory entry
  });
  it('absent event format ⇒ legacy groups+bracket', () => {
    expect(categoryFormat(defaultConfig(), 'U8', undefined)).toBe('groups+bracket');
  });
});

describe('generateSchedule — mixed formats in one event (#156)', () => {
  const teams = new Map([['U6', ['A', 'B', 'C', 'D']], ['U8', ['E', 'F', 'G', 'H']]]);
  const config: ScheduleConfig = {
    ...defaultConfig(), dailyStart: '09:00', groupsCount: 1,
    byCategory: {
      U6: cat({ format: 'festival', festivalMatchesPerTeam: 2, periodMinutes: 10 }),           // slot 15'
      U8: cat({ finalsType: 'SINGLE_GROUP_CROSSOVER', finalsEnabled: true }),                     // slot 20'
    },
  };

  it('U6 → FESTIVAL only (no standings/finals); U8 → GROUP + FINAL', async () => {
    const { replace, d } = deps(event(), teams);
    await generateSchedule(d as any)({ sportEventId: 'e1', organizationId: 'org-1', config });
    const ms: ScheduledMatch[] = replace.mock.calls[0]![1];
    const u6 = ms.filter((m) => m.categoryId === 'U6');
    const u8 = ms.filter((m) => m.categoryId === 'U8');
    expect(u6.length).toBeGreaterThan(0);
    expect(u6.every((m) => m.phase === 'FESTIVAL')).toBe(true);
    for (const t of ['A', 'B', 'C', 'D']) expect(u6.filter((m) => m.home === t || m.away === t).length).toBe(2);
    expect(u8.some((m) => m.phase === 'FESTIVAL')).toBe(false);
    expect(u8.filter((m) => !m.phase || m.phase === 'GROUP').length).toBe(6); // 4-team round-robin
    expect(u8.filter((m) => m.phase === 'FINAL').length).toBeGreaterThan(0);
  });

  it('festival and group matches share ONE placement grid: no field is double-booked', async () => {
    const { replace, d } = deps(event(), teams);
    await generateSchedule(d as any)({ sportEventId: 'e1', organizationId: 'org-1', config });
    const ms: ScheduledMatch[] = replace.mock.calls[0]![1];
    const slot = (m: ScheduledMatch) => (m.categoryId === 'U6' ? 15 : 20);
    // Group + festival matches (the placer's grid). Finals start after the last match of the day.
    assertNoFieldOverlap(ms.filter((m) => m.phase !== 'FINAL'), slot);
    const lastNonFinalEnd = Math.max(...ms.filter((m) => m.phase !== 'FINAL').map((m) => toMin(m.time) + slot(m)));
    for (const f of ms.filter((m) => m.phase === 'FINAL')) expect(toMin(f.time)).toBeGreaterThanOrEqual(lastNonFinalEnd);
    expect(new Set(ms.map((m) => m.id)).size).toBe(ms.length); // unique ids
  });

  it('a bracket category inside a groups event is seeded from participants and starts after the other matches', async () => {
    const cfg: ScheduleConfig = { ...config, byCategory: { ...config.byCategory, U6: cat({ format: 'bracket' }) } };
    const { replace, d } = deps(event(), teams);
    await generateSchedule(d as any)({ sportEventId: 'e1', organizationId: 'org-1', config: cfg });
    const ms: ScheduledMatch[] = replace.mock.calls[0]![1];
    const u6 = ms.filter((m) => m.categoryId === 'U6');
    expect(u6.length).toBe(3); // 4-team single elimination: 2 semis + final
    expect(u6.every((m) => m.phase === 'FINAL')).toBe(true);
    const groupEnd = Math.max(...ms.filter((m) => m.categoryId === 'U8' && m.phase !== 'FINAL').map((m) => toMin(m.time) + 20));
    for (const m of u6) expect(toMin(m.time)).toBeGreaterThanOrEqual(groupEnd);
  });

  it('festival override inside a solo-tabellone event: bracket for the others, FESTIVAL for the override', async () => {
    const cfg: ScheduleConfig = { ...defaultConfig(), byCategory: { U6: cat({ format: 'festival' }), U8: cat() } };
    const { replace, d } = deps(event({ format: 'bracket' }), teams);
    await generateSchedule(d as any)({ sportEventId: 'e1', organizationId: 'org-1', config: cfg });
    const ms: ScheduledMatch[] = replace.mock.calls[0]![1];
    expect(ms.filter((m) => m.categoryId === 'U6').every((m) => m.phase === 'FESTIVAL')).toBe(true);
    expect(ms.filter((m) => m.categoryId === 'U8').every((m) => m.phase === 'FINAL')).toBe(true);
  });

  it('post-match logistics (S17): festival teams get a finish time like the competitive ones', async () => {
    const { replace, d } = deps(event(), teams);
    await generateSchedule(d as any)({ sportEventId: 'e1', organizationId: 'org-1', config });
    const ms: ScheduledMatch[] = replace.mock.calls[0]![1];
    const fin = teamFinishes(ms, config, new Set(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']))['2026-04-19']!;
    const teamsWithFinish = new Set(fin.map((f: { team: string }) => f.team));
    for (const t of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) expect(teamsWithFinish.has(t)).toBe(true);
  });

  it('no per-category format ⇒ identical output to the single-format generator (backward compatible)', async () => {
    const plain: ScheduleConfig = { ...defaultConfig(), byCategory: { U6: cat(), U8: cat() } };
    const withEventDefault: ScheduleConfig = { ...defaultConfig(), byCategory: { U6: cat({ format: 'groups+bracket' }), U8: cat() } };
    const a = deps(event(), teams); const b = deps(event(), teams);
    await generateSchedule(a.d as any)({ sportEventId: 'e1', organizationId: 'org-1', config: plain });
    await generateSchedule(b.d as any)({ sportEventId: 'e1', organizationId: 'org-1', config: withEventDefault });
    expect(b.replace.mock.calls[0]![1]).toEqual(a.replace.mock.calls[0]![1]);
  });
});

describe('scheduleConfigBody — keeps the per-category format (zod must not strip it)', () => {
  it('parses byCategory.format', () => {
    const parsed = scheduleConfigBody.parse({ ...defaultConfig(), byCategory: { U6: cat({ format: 'festival' }) } });
    expect(parsed.byCategory?.U6?.format).toBe('festival');
  });
  it('rejects an unknown format', () => {
    expect(() => scheduleConfigBody.parse({ ...defaultConfig(), byCategory: { U6: { ...cat(), format: 'boh' } } })).toThrow();
  });
});
