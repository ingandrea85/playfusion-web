import type { CreateTableCommandInput } from '@aws-sdk/client-dynamodb';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { DataStack } from '../../infra/cdk/lib/data-stack.js';

/**
 * The DynamoDB tables the CDK DataStack declares for `env`, as CreateTable inputs.
 *
 * Single source of truth for LocalStack provisioning: we synth the real stack in-memory and
 * replay its tables (keys, sort keys, GSIs), so local can never drift from what stg/pr deploy
 * (the old hand-written list in provision.ts did: o3-sports, o7-resources, o7-checkoffs,
 * o13-usage … were missing).
 */
export function tableInputsFromDataStack(env: string): CreateTableCommandInput[] {
  const tpl = Template.fromStack(new DataStack(new App(), `data-${env}`, { appEnv: env }));
  return Object.values(tpl.findResources('AWS::DynamoDB::Table')).map(({ Properties: p }: any) => ({
    TableName: p.TableName,
    BillingMode: 'PAY_PER_REQUEST',
    KeySchema: p.KeySchema,
    AttributeDefinitions: p.AttributeDefinitions,
    ...(p.GlobalSecondaryIndexes?.length
      ? { GlobalSecondaryIndexes: p.GlobalSecondaryIndexes.map((g: any) => ({ IndexName: g.IndexName, KeySchema: g.KeySchema, Projection: g.Projection })) }
      : {}),
  }));
}
