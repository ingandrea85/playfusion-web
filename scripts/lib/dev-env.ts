import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

// Local dev environment (`npm run dev`): one place that decides every env var the local API,
// provisioning, seed and Vite servers see. Non-secret Auth0 config is read from the SAME
// committed file stg deploys from (infra/cdk/env/stg.json), so local login hits the dev tenant
// exactly like stg. Optional secrets (Auth0 M2M for membership) go in the git-ignored
// `.env.dev.local` at the repo root.

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const DEV_PORTS = { api: 3000, e1: 5173, e3: 5174, e4: 5175, site: 5176 } as const;
export const API_BASE_URL = `http://localhost:${DEV_PORTS.api}`;

interface StgConfig {
  auth0: { issuer: string; audience: string; clientId: string; rolesClaim?: string; orgClaim?: string };
  auth0mgmt?: { domain: string; clientId: string; ownerRoleId: string; organizerRoleId: string; connectionId: string; inviteClientId: string };
}

export function stgConfig(): StgConfig {
  return JSON.parse(readFileSync(resolve(ROOT, 'infra/cdk/env/stg.json'), 'utf8'));
}

/** Set a var only when the shell didn't already (so you can always override from the CLI). */
const def = (k: string, v: string | undefined) => { if (v !== undefined && process.env[k] === undefined) process.env[k] = v; };

/** Backend env (LocalStack + Auth0 + cross-BC URLs). Must run BEFORE any service module is imported:
 *  several read env at import time (PF_ENV in naming.ts, PF_API_BASE_URL in o7's HTTP sources). */
export function applyBackendEnv(): void {
  const local = resolve(ROOT, '.env.dev.local');
  if (existsSync(local)) process.loadEnvFile(local);

  def('AWS_ENDPOINT_URL', 'http://localhost:4566');
  def('AWS_REGION', 'us-east-1');
  def('AWS_ACCESS_KEY_ID', 'test');
  def('AWS_SECRET_ACCESS_KEY', 'test');
  // `dev` keeps your local data apart from the integration tests' `local` tables on the same LocalStack.
  def('PF_ENV', 'dev');

  // What CDK injects in stg (api-stack.ts): base URL for o7→o3/o5 and o5→o2 HTTP calls.
  def('PF_API_BASE_URL', API_BASE_URL);
  def('O2_BASE_URL', `${API_BASE_URL}/o2`);

  const { auth0, auth0mgmt } = stgConfig();
  def('AUTH0_ISSUER', auth0.issuer);
  def('AUTH0_AUDIENCE', auth0.audience);
  def('AUTH0_ROLES_CLAIM', auth0.rolesClaim);
  def('AUTH0_ORG_CLAIM', auth0.orgClaim);
  // Membership (o2 → Auth0 Management API) only when the M2M secret is provided locally;
  // otherwise those endpoints answer 503, exactly like a stg deploy without the secret.
  if (auth0mgmt && process.env.AUTH0_MGMT_CLIENT_SECRET) {
    def('AUTH0_MGMT_DOMAIN', auth0mgmt.domain);
    def('AUTH0_MGMT_CLIENT_ID', auth0mgmt.clientId);
    def('AUTH0_ROLE_OWNER', auth0mgmt.ownerRoleId);
    def('AUTH0_ROLE_ORGANIZER', auth0mgmt.organizerRoleId);
    def('AUTH0_ORG_CONNECTION_ID', auth0mgmt.connectionId);
    def('AUTH0_INVITE_CLIENT_ID', auth0mgmt.inviteClientId);
  }
}

/** VITE_* for the front-ends. Passed via process env (Vite reads VITE_* from it), so no
 *  .env.development files to keep in sync and .env.production stays untouched. */
export function viteEnv(): Record<string, string> {
  const { auth0 } = stgConfig();
  const domain = new URL(auth0.issuer).host;
  return {
    VITE_API_BASE_URL: API_BASE_URL,
    VITE_E3_BASE_URL: `http://localhost:${DEV_PORTS.e3}`,
    VITE_AUTH0_DOMAIN: domain,
    VITE_AUTH0_CLIENT_ID: auth0.clientId,
    VITE_AUTH0_AUDIENCE: auth0.audience,
  };
}
