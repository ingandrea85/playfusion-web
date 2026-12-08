// Demo data for the local dev environment (`npm run dev:seed`). Idempotent-ish: sports are only
// created when missing; each run adds ONE new demo event (so re-running never breaks anything).
//
//   npm run dev:seed                    → demo event under org `org-pilot`
//   npm run dev:seed -- --org <org_id>  → demo event under YOUR Auth0 org, visible in E1
//
// Your org_id: log in to E1 once, the dev-api log prints "org <org_id>: local Club subscription ensured".
//
// Sports go straight into o3's table through o3's own repository (the catalog API is
// platform-admin/Auth0-only). The event goes through the REAL REST API with an O2 magic-link
// organizer token — the same path the e2e suite uses — so it exercises o3 → o5 → o7 end to end.
import { applyBackendEnv, API_BASE_URL } from './lib/dev-env.js';

applyBackendEnv(); // before service imports (PF_ENV picks the table names)

const { makeDocClient } = await import('@playfusion/platform-lib');
const { DynamoDbSportRepository } = await import('../services/o3-sport-events/src/adapters/dynamodb-sport-repository.js');
const { saveSport } = await import('../services/o3-sport-events/src/application/sports.js');

const orgArg = process.argv.indexOf('--org');
const org = orgArg > -1 ? process.argv[orgArg + 1] : 'org-pilot';
if (!org) throw new Error('usage: npm run dev:seed -- --org <org_id>');

// --- 1. Sport catalog -------------------------------------------------------------------------
const sports = new DynamoDbSportRepository(makeDocClient());
const catalog = [
  { id: 'calcio', name: 'Calcio', participants: 'team', scoreLabel: 'Reti', points: { win: 3, draw: 1, loss: 0 }, tieBreak: ['HEAD_TO_HEAD', 'SCORE_DIFFERENCE', 'SCORE_FOR'] },
  { id: 'rugby', name: 'Rugby', participants: 'team', scoreLabel: 'Mete', points: { win: 4, draw: 2, loss: 0 }, tieBreak: ['HEAD_TO_HEAD', 'SCORE_DIFFERENCE', 'SCORE_FOR'] },
  { id: 'pallavolo', name: 'Pallavolo', participants: 'team', scoreLabel: 'Set', points: { win: 3, draw: null, loss: 0 }, tieBreak: ['WINS', 'SCORE_DIFFERENCE'] },
] as const;
for (const s of catalog) {
  if (await sports.get(s.id)) continue;
  await saveSport({ repo: sports })({ ...s, tieBreak: [...s.tieBreak] } as any);
  console.log(`seed: sport ${s.name} created`);
}

// --- 2. Demo event via the API ----------------------------------------------------------------
async function call(method: string, path: string, body?: unknown, token?: string): Promise<any> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-organization-id': org, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}

try { await fetch(`${API_BASE_URL}/o3/sports`); }
catch { throw new Error(`local API not reachable on ${API_BASE_URL} — start it first (npm run dev)`); }

const { token } = await call('POST', '/o2/identities/magic-link', { contact: 'dev-seed@example.com', roles: ['RegistrationManager'] });

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const categorie = ['U10', 'U12'];
const name = `Torneo demo ${new Date().toLocaleString('it-IT')}`;
const event = await call('POST', '/o3/events', {
  name, location: 'Centro sportivo (dev)',
  sportId: 'calcio', format: 'groups+bracket', playbook: 'PB-2',
  categorie, dates: { from: day(30), to: day(31) },
}, token);
const id = event.sportEventId as string;

// PB-2 roster: teams added by name, confirmed straight away (no enrollment window → no race).
const teams = ['Aquile', 'Leoni', 'Tigri', 'Lupi', 'Falchi', 'Orsi', 'Squali', 'Volpi'];
for (const categoria of categorie) {
  for (const t of teams) await call('POST', `/o5/events/${id}/teams`, { categoria, teamName: `${t} ${categoria}` }, token);
}

// o7 reads the confirmed roster from o5 over HTTP; generate until every category is placed.
const config = { fields: ['Campo A', 'Campo B', 'Campo C'], periods: 2, periodMinutes: 15, breakMinutes: 5, dailyStart: '09:00', groupsCount: 2, legs: 'SINGLE' };
let matches: any[] = [];
for (let i = 0; i < 20 && matches.length === 0; i++) {
  await call('POST', `/o7/events/${id}/schedule:generate`, config, token);
  matches = await call('GET', `/o7/events/${id}/matches`);
  if (!matches.length) await new Promise((r) => setTimeout(r, 500));
}

console.log(`seed: event "${name}" — ${categorie.length} categories × ${teams.length} teams, ${matches.length} matches (org ${org})`);
console.log(`      E1: http://localhost:5173/e1/   E3: http://localhost:5174/e3/#/events/${id}`);
