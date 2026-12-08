// Local API for `npm run dev`: every Bounded Context's Hono app behind ONE Node server, on the
// same /o1…/o13 base paths API Gateway uses in stg — so the front-ends, o7's HTTP sources and the
// e2e suite (`API_BASE_URL=http://localhost:3000 npm run test:e2e`) work unchanged.
//
// Deployed:  API Gateway /oN/{proxy+} → Lambda (hono/aws-lambda) → DynamoDB/EventBridge
// Local:     this server /oN/*        → app.fetch()               → LocalStack
//
// Domain events: in AWS, EventBridge rules invoke the consumer Lambdas. Locally a bus rule fans
// every event into an SQS queue that this process long-polls and hands to the same consumer
// entrypoints (o5, o12, o11) — the SQS-harness pattern the integration tests already use.
import { applyBackendEnv, DEV_PORTS } from './lib/dev-env.js';

applyBackendEnv(); // before ANY service import (they read env at module load)

const { serve } = await import('@hono/node-server');
const { randomUUID } = await import('node:crypto');
const { EventBridgeClient, PutRuleCommand, PutTargetsCommand } = await import('@aws-sdk/client-eventbridge');
const { SQSClient, CreateQueueCommand, GetQueueAttributesCommand, ReceiveMessageCommand, DeleteMessageCommand } = await import('@aws-sdk/client-sqs');
const pl = await import('@playfusion/platform-lib');
const { devStripeGateway, DEV_CLUB_PRICE } = await import('./lib/dev-stripe.js');
const o11 = await import('../services/o11-subscriptions/src/handler.js');
const o11consumer = await import('../services/o11-subscriptions/src/consumer.js');
const { provision } = await import('../services/o11-subscriptions/src/application/subscription.js');
const { DynamoDbSubscriptionRepository } = await import('../services/o11-subscriptions/src/adapters/dynamodb-subscription-repository.js');
const o13 = await import('../services/o13-assistant/src/handler.js');

type FetchApp = { fetch: (req: Request) => Response | Promise<Response> };

// o11 with the local Stripe stand-in (everyone is on an active Club plan).
const o11deps = { repo: new DynamoDbSubscriptionRepository(pl.makeDocClient()), stripe: devStripeGateway(), priceToPlan: { [DEV_CLUB_PRICE]: 'CLUB' as const } };

const apps: Record<string, FetchApp> = {
  o1: (await import('../services/o1-organization/src/handler.js')).app,
  o2: (await import('../services/o2-identity-access/src/handler.js')).app,
  o3: (await import('../services/o3-sport-events/src/handler.js')).app,
  o4: (await import('../services/o4-participant-management/src/handler.js')).app,
  o5: (await import('../services/o5-registration/src/handler.js')).app,
  o7: (await import('../services/o7-scheduling/src/handler.js')).app,
  o9: (await import('../services/o9-communications/src/handler.js')).app,
  o11: o11.makeApp(o11deps),
  o12: (await import('../services/o12-payments/src/handler.js')).app,
  o13: o13.makeApp(o13.defaultDeps()), // Bedrock: off in the FE (AI_ASSISTANT_ENABLED=false)
};

// ---------------------------------------------------------------------------------------------
// Local auto-provisioning: the first time an Auth0 org shows up, give it a (fake) Club
// subscription — locally there is no sign-up flow / Stripe to do it. Idempotent (provision()).
const orgClaim = process.env.AUTH0_ORG_CLAIM ?? 'org_id';
const provisioned = new Set<string>();
async function ensureSubscription(req: Request): Promise<void> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  const parts = token.split('.');
  if (parts.length !== 3) return; // not a JWT (anonymous or magic-link)
  let org: string | undefined;
  try { org = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString())[orgClaim]; } catch { return; }
  if (!org || provisioned.has(org)) return;
  provisioned.add(org);
  try { await provision(o11deps)(org); console.log(`[dev-api] org ${org}: local Club subscription ensured`); }
  catch (e) { provisioned.delete(org); console.warn(`[dev-api] org ${org}: subscription provisioning failed`, e); }
}

// ---------------------------------------------------------------------------------------------
// HTTP: strip the /oN prefix (like API Gateway's {proxy+}) and hand the request to that BC.
serve({
  port: DEV_PORTS.api,
  fetch: async (req) => {
    const url = new URL(req.url);
    const [, bc, ...rest] = url.pathname.split('/');
    const app = bc ? apps[bc] : undefined;
    if (!app) return new Response(JSON.stringify({ error: 'NOT_FOUND', message: `no BC mounted at /${bc ?? ''}` }), { status: 404, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });
    url.pathname = `/${rest.join('/')}`;
    const correlationId = req.headers.get('x-correlation-id') ?? randomUUID();
    if (req.method !== 'OPTIONS') await ensureSubscription(req);
    const started = Date.now();
    const res = await pl.withCorrelation(correlationId, async () => app.fetch(new Request(url, req)));
    if (req.method !== 'OPTIONS') console.log(`[dev-api] ${req.method} /${bc}${url.pathname} → ${res.status} (${Date.now() - started}ms)`);
    return res;
  },
}, ({ port }) => console.log(`[dev-api] listening on http://localhost:${port}  (BCs: ${Object.keys(apps).join(', ')}; PF_ENV=${process.env.PF_ENV})`));

// ---------------------------------------------------------------------------------------------
// Event pump: bus → (rule) → SQS → consumers.
const consumers: Record<string, Array<(event: any) => Promise<unknown>>> = {};
const on = (types: string[], fn: (event: any) => Promise<unknown>) => types.forEach((t) => (consumers[t] ??= []).push(fn));
on(['ParticipationFeePaid', 'ParticipantCreated', 'EventPublished'], (await import('../services/o5-registration/src/consumer.js')).handler);
on(['RegistrationApplied'], (await import('../services/o12-payments/src/consumer.js')).handler);
on(['OrganizationCreated'], o11consumer.consume(o11deps, new pl.DynamoIdempotencyStore(pl.makeDocClient(), pl.resourceName('o11-processed-events'))));

const endpoint = process.env.AWS_ENDPOINT_URL;
const sqs = new SQSClient({ endpoint });
const eb = new EventBridgeClient({ endpoint });
const queueName = pl.resourceName('dev-event-pump');

async function startEventPump(): Promise<void> {
  const { QueueUrl } = await sqs.send(new CreateQueueCommand({ QueueName: queueName })); // idempotent
  const { Attributes } = await sqs.send(new GetQueueAttributesCommand({ QueueUrl, AttributeNames: ['QueueArn'] }));
  await eb.send(new PutRuleCommand({ Name: 'dev-event-pump', EventBusName: pl.busName(), EventPattern: JSON.stringify({ source: [pl.EVENT_SOURCE] }) }));
  await eb.send(new PutTargetsCommand({ Rule: 'dev-event-pump', EventBusName: pl.busName(), Targets: [{ Id: 'sqs', Arn: Attributes!.QueueArn! }] }));
  console.log(`[dev-api] event pump: ${pl.busName()} → ${queueName} → consumers (${Object.keys(consumers).join(', ')})`);

  for (;;) {
    try {
      const { Messages = [] } = await sqs.send(new ReceiveMessageCommand({ QueueUrl, MaxNumberOfMessages: 10, WaitTimeSeconds: 2 }));
      for (const m of Messages) {
        const event = JSON.parse(m.Body ?? '{}');
        const type = event['detail-type'] as string;
        for (const fn of consumers[type] ?? []) {
          try { await fn(event); console.log(`[dev-api] event ${type} → consumed`); }
          catch (e) { console.error(`[dev-api] event ${type} → consumer failed`, e); }
        }
        await sqs.send(new DeleteMessageCommand({ QueueUrl, ReceiptHandle: m.ReceiptHandle }));
      }
    } catch (e) {
      console.error('[dev-api] event pump error (is LocalStack up?) — retrying in 3s', (e as Error).message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
void startEventPump();
