import { test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';

// Acceptance E2E (S19 · O2 membership). Since T3/T4 membership lives on Auth0 Organizations and the
// whole surface is OWNER-only on an Auth0 JWT. The invite/role round-trip would create real users and
// send real invitation emails on the shared Auth0 tenant, so it is covered by the o2 unit tests (membership.test.ts, auth0-membership.test.ts)
// (Auth0MembershipDirectory with a stubbed Management API). Here we assert the surface is GUARDED:
// no token and a magic-link organizer (the pre-T3 bridge) are both rejected. Skip-gated on API_BASE_URL.
const API = process.env.API_BASE_URL;
const run = test.skipIf(!API);

const org = `e2e-mbr-${randomUUID().slice(0, 8)}`;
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

run('test_e2e_membership_isOwnerOnly', async () => {
  const organizer = { authorization: await token(['RegistrationManager']) };
  const base = `/o2/organizations/${org}`;
  const calls: Array<[string, () => Promise<Response>]> = [
    ['list members', () => get(`${base}/members`, organizer)],
    ['list invitations', () => get(`${base}/invitations`, organizer)],
    ['invite', () => post(`${base}/invitations`, { name: 'Marco', email: 'm@x.io', role: 'ORGANIZER' }, organizer)],
    ['change role', () => put(`${base}/members/m-1/role`, { role: 'OWNER' }, organizer)],
    ['remove member', () => del(`${base}/members/m-1`, organizer)],
    ['revoke invitation', () => del(`${base}/invitations/i-1`, organizer)],
  ];
  for (const [what, call] of calls) expect((await call()).status, what).toBe(401);
  expect((await get(`${base}/members`)).status).toBe(401); // no token at all
}, 120_000);
