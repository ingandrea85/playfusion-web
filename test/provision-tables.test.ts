import { describe, it, expect } from 'vitest';
import { tableInputsFromDataStack } from '../scripts/lib/cdk-tables.js';

// LocalStack provisioning replays the CDK DataStack's tables, so local == stg/pr by construction.
// Guards the replay itself: names carry the env token, composite keys and GSIs survive.
describe('provision: tables derived from the CDK DataStack', () => {
  const tables = tableInputsFromDataStack('dev');
  const byName = (base: string) => tables.find((t) => t.TableName === `playfusion2-${base}-dev`);

  it('provisions every DataStack table under the env token', () => {
    expect(tables.length).toBeGreaterThan(15);
    expect(tables.every((t) => /^playfusion2-.+-dev$/.test(t.TableName!))).toBe(true);
    // The ones the old hand-written list in provision.ts had drifted on.
    for (const base of ['o3-sports', 'o7-tie-overrides', 'o7-resources', 'o7-checkoffs', 'o11-processed-events', 'o13-usage']) {
      expect(byName(base), base).toBeDefined();
    }
  });

  it('keeps composite keys (partition + sort)', () => {
    expect(byName('o7-checkoffs')!.KeySchema).toEqual([
      { AttributeName: 'sportEventId', KeyType: 'HASH' },
      { AttributeName: 'sk', KeyType: 'RANGE' },
    ]);
    expect(byName('o13-usage')!.KeySchema).toEqual([
      { AttributeName: 'organizationId', KeyType: 'HASH' },
      { AttributeName: 'month', KeyType: 'RANGE' },
    ]);
  });

  it('keeps GSIs with their key attributes declared', () => {
    const reg = byName('o5-registrations')!;
    expect(reg.GlobalSecondaryIndexes!.map((g) => g.IndexName).sort()).toEqual(['event-index', 'pe-index']);
    expect(reg.AttributeDefinitions!.map((a) => a.AttributeName).sort()).toEqual(['pe', 'registrationId', 'sportEventId']);
  });
});
