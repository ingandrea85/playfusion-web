// `npm run dev` — the whole Playfusion stack on your machine:
//
//   LocalStack :4566 (DynamoDB + EventBridge + SQS)  ← docker compose
//   API        :3000 (all BCs, hot reload)           ← scripts/dev-api.ts via `tsx watch`
//   E1 :5173/e1/  E3 :5174/e3/  E4 :5175/e4/          ← Vite dev servers (HMR)
//
// Flags: --no-fe (backend only) · --site (also the marketing site on :5176)
// Ctrl-C stops API + Vite; LocalStack keeps running (`npm run stack:down` to stop it).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { ROOT, DEV_PORTS, viteEnv } from './lib/dev-env.js';

const args = new Set(process.argv.slice(2));
const children: ChildProcess[] = [];
const COLORS = ['\x1b[36m', '\x1b[35m', '\x1b[33m', '\x1b[32m', '\x1b[34m'];

function run(label: string, cmd: string, argv: string[], opts: { cwd?: string; env?: Record<string, string> } = {}): void {
  const color = COLORS[children.length % COLORS.length];
  const child = spawn(cmd, argv, { cwd: opts.cwd ?? ROOT, env: { ...process.env, ...opts.env, FORCE_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const prefix = `${color}[${label}]\x1b[0m `;
  const pipe = (stream: NodeJS.ReadableStream, out: NodeJS.WriteStream) => {
    let buf = '';
    stream.on('data', (d) => { buf += d; const lines = buf.split('\n'); buf = lines.pop()!; for (const l of lines) out.write(prefix + l + '\n'); });
  };
  pipe(child.stdout!, process.stdout);
  pipe(child.stderr!, process.stderr);
  child.on('exit', (code) => { if (code) console.error(`${prefix}exited with code ${code}`); });
  children.push(child);
}

function step(label: string, cmd: string, argv: string[], env: Record<string, string> = {}): void {
  console.log(`\n▶ ${label}`);
  const r = spawnSync(cmd, argv, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
  if (r.status !== 0) { console.error(`✗ ${label} failed`); process.exit(r.status ?? 1); }
}

async function waitForLocalStack(): Promise<void> {
  process.stdout.write('▶ waiting for LocalStack');
  for (let i = 0; i < 60; i++) {
    try {
      const h = await (await fetch('http://localhost:4566/_localstack/health')).json() as any;
      if (['dynamodb', 'events', 'sqs'].every((s) => ['available', 'running'].includes(h.services?.[s]))) { console.log(' ✓'); return; }
    } catch { /* not up yet */ }
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('LocalStack did not become healthy on :4566 — is Docker running?');
}

step('LocalStack (docker compose up -d)', 'docker', ['compose', 'up', '-d']);
await waitForLocalStack();
step('provision tables + bus (PF_ENV=dev)', 'npx', ['tsx', 'scripts/provision.ts'], { PF_ENV: 'dev' });

console.log('\n▶ starting API + front-ends (Ctrl-C to stop)\n');
run('api', 'npx', ['tsx', 'watch', '--clear-screen=false', '--tsconfig', 'tsconfig.base.json', 'scripts/dev-api.ts']);

if (!args.has('--no-fe')) {
  const env = viteEnv();
  const vite = (label: string, app: string, port: number) =>
    run(label, 'npx', ['vite', '--port', String(port), '--strictPort'], { cwd: resolve(ROOT, 'apps', app), env });
  vite('e1', 'e1-web', DEV_PORTS.e1);
  vite('e3', 'e3-web', DEV_PORTS.e3);
  vite('e4', 'e4-web', DEV_PORTS.e4);
  if (args.has('--site')) vite('site', 'site', DEV_PORTS.site);
}

setTimeout(() => console.log(`
  ┌──────────────────────────────────────────────────────────────┐
  │ Playfusion dev                                               │
  │   E1 organizzatore  http://localhost:${DEV_PORTS.e1}/e1/                   │
  │   E3 pubblico       http://localhost:${DEV_PORTS.e3}/e3/                   │
  │   E4 admin          http://localhost:${DEV_PORTS.e4}/e4/                   │
  │   API               http://localhost:${DEV_PORTS.api}/o3/sports              │
  │ Dati demo: npm run dev:seed [-- --org <org_id>]              │
  └──────────────────────────────────────────────────────────────┘
`), 4000);

const stop = () => { for (const c of children) c.kill('SIGTERM'); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
