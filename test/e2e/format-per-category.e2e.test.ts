import { test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';

// Acceptance E2E (#156): ONE event mixes a non-competitive Festival category (U6) with a competitive
// gironi + finali category (U8), on a SHARED field. Skip-gated on API_BASE_URL.
// U6 → only FESTIVAL matches, absent from the standings; U8 → GROUP + FINAL; no field double-booking.
const API = process.env.API_BASE_URL;
const run = test.skipIf(!API);

const j = (r: Response) => r.json() as Promise<any>;
const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', 'x-organization-id': 'org-pilot', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (p: string, b?: unknown, h: Record<string, string> = {}) => req('POST', p, b, h);
const get = (p: string, h: Record<string, string> = {}) => req('GET', p, undefined, h);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function postUntil(path: string, body: unknown, expected: number, headers: Record<string, string> = {}, timeoutMs = 25_000): Promise<Response> {
  const deadline = Date.now() + timeoutMs;
  let last = await post(path, body, headers);
  while (last.status !== expected && Date.now() < deadline) { await sleep(500); last = await post(path, body, headers); }
  return last;
}
async function token(roles: string[], purpose?: string): Promise<string> {
  return (await j(await post('/o2/identities/magic-link', { contact: `${randomUUID()}@example.com`, roles, purpose }))).token as string;
}
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h! * 60 + m!; };

run('test_e2e_formatPerCategory_festivalAndGroupsInOneEvent', async () => {
  const org = await token(['RegistrationManager']);
  const sportEventId = (await j(await post('/o3/events', { sport: 'Rugby', categorie: ['U6', 'U8'], dates: { from: '2027-04-18', to: '2027-04-18' }, format: 'groups+bracket' }, { authorization: org }))).sportEventId as string;
  await post(`/o5/events/${sportEventId}/registration-window:open`, { capacities: { U6: 8, U8: 8 } }, { authorization: org });
  for (const cat of ['U6', 'U8']) {
    for (let i = 0; i < 4; i++) {
      const coach = await token(['coach'], 'coach-enrollment');
      const applied = await j(await postUntil('/o5/registrations', { participantRef: `${cat}-${i}-${randomUUID().slice(0, 4)}`, sportEventId, categoria: cat }, 201, { authorization: `Bearer ${coach}` }));
      await post(`/o5/registrations/${applied.registrationId}/confirm`, undefined, { authorization: org });
    }
  }

  const cat = (over: Record<string, unknown>) => ({ fields: ['Campo A'], periods: 1, periodMinutes: 12, breakMinutes: 3, legs: 'SINGLE', ...over });
  let all: any[] = [];
  const deadline = Date.now() + 25_000;
  do {
    await j(await post(`/o7/events/${sportEventId}/schedule:generate`, {
      fields: ['Campo A'], periods: 1, periodMinutes: 12, breakMinutes: 3, dailyStart: '09:00', groupsCount: 1, legs: 'SINGLE', finalsDate: '2027-04-18',
      byCategory: { U6: cat({ format: 'festival', festivalMatchesPerTeam: 2 }), U8: cat({ finalsType: 'SINGLE_GROUP_CROSSOVER' }) },
    }, { authorization: org }));
    all = await j(await get(`/o7/events/${sportEventId}/matches`));
    if (all.some((m) => m.categoryId === 'U6') && all.some((m) => m.categoryId === 'U8' && m.phase === 'FINAL')) break;
    await sleep(750);
  } while (Date.now() < deadline);

  const u6 = all.filter((m) => m.categoryId === 'U6');
  const u8 = all.filter((m) => m.categoryId === 'U8');
  expect(u6.length).toBeGreaterThan(0);
  expect(u6.every((m) => m.phase === 'FESTIVAL')).toBe(true);           // U6: non-competitive only
  expect(u8.some((m) => m.phase === 'FESTIVAL')).toBe(false);
  expect(u8.filter((m) => m.phase === 'FINAL').length).toBeGreaterThan(0); // U8: has its finals

  // One shared field, same slot length (15') → no two matches may start at the same time on it.
  const starts = all.filter((m) => m.field === 'Campo A').map((m) => toMin(m.time));
  expect(new Set(starts).size).toBe(starts.length);

  // Standings: the festival category never appears.
  const standings = await j(await get(`/o7/events/${sportEventId}/standings`));
  const rows: any[] = Array.isArray(standings) ? standings : (standings.rows ?? standings.standings ?? []);
  expect(rows.some((r) => r.categoryId === 'U6')).toBe(false);
}, 180_000);
