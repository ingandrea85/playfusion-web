import { test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';

// Acceptance E2E (S18 · O1 brand): the public GET serves the tenant brand (null = default); getEvent
// exposes organizationId so the portal can resolve it. Writing the brand is OWNER-only on an Auth0
// JWT (no magic-link bridge): the set/reset round-trip needs a real owner token and would mutate a
// real tenant, so it is covered by the o1 unit tests (services/o1-organization/test/brand.test.ts) — here we assert the write is GUARDED.
// Skip-gated on API_BASE_URL. Uses a throwaway org id so it never collides with real tenant data.
const API = process.env.API_BASE_URL;
const run = test.skipIf(!API);

const org = `e2e-brand-${randomUUID().slice(0, 8)}`;
const j = (r: Response) => r.json() as Promise<any>;
const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', 'x-organization-id': org, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (p: string, b?: unknown, h: Record<string, string> = {}) => req('POST', p, b, h);
const get = (p: string, h: Record<string, string> = {}) => req('GET', p, undefined, h);
const put = (p: string, b?: unknown, h: Record<string, string> = {}) => req('PUT', p, b, h);
const del = (p: string, h: Record<string, string> = {}) => req('DELETE', p, undefined, h);
async function token(roles: string[]): Promise<string> {
  return (await j(await post('/o2/identities/magic-link', { contact: `${randomUUID()}@example.com`, roles }))).token as string;
}

run('test_e2e_brand_publicReadAndOwnerOnlyWrite', async () => {
  const organizer = await token(['RegistrationManager']);

  // no brand yet → null (public, no token)
  expect(await j(await get(`/o1/organizations/${org}/brand`))).toBeNull();

  // writes are owner-only (Auth0): no token → 401, magic-link organizer → 401 (not an Auth0 owner)
  const brand = { logoText: 'Acme Cup', primaryColor: '#0b5fff', accentColor: '#ff6b00' };
  expect((await put(`/o1/organizations/${org}/brand`, brand)).status).toBe(401);
  expect((await put(`/o1/organizations/${org}/brand`, brand, { authorization: organizer })).status).toBe(401);
  expect((await del(`/o1/organizations/${org}/brand`, { authorization: organizer })).status).toBe(401);
  expect(await j(await get(`/o1/organizations/${org}/brand`))).toBeNull(); // untouched

  // an event created under this org exposes organizationId (so the portal can resolve the brand)
  const eventId = (await j(await post('/o3/events', { sport: 'Calcio', categorie: ['U10'], dates: { from: '2026-09-01', to: '2026-09-02' } }, { authorization: organizer }))).sportEventId as string;
  const ev = await j(await get(`/o3/events/${eventId}`));
  expect(ev.organizationId).toBe(org);
}, 120_000);
