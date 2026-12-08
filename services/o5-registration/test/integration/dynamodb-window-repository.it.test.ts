import { test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { makeDocClient } from '@playfusion/platform-lib';
import { DynamoDbWindowRepository } from '../../src/adapters/dynamodb-window-repository.js';

// The conditional put is what makes onEventPublished race-free — prove it on a real DynamoDB.
const windows = new DynamoDbWindowRepository(makeDocClient());

test('test_createIfAbsent_createsWhenMissing', async () => {
  const sportEventId = 'evt-' + randomUUID();
  expect(await windows.createIfAbsent({ sportEventId, state: 'Closed' })).toBe(true);
  expect(await windows.get(sportEventId)).toEqual({ sportEventId, state: 'Closed' });
});

test('test_createIfAbsent_neverOverwritesAnOpenWindow', async () => {
  const sportEventId = 'evt-' + randomUUID();
  await windows.save({ sportEventId, state: 'Open', enrollToken: 'tok' });
  expect(await windows.createIfAbsent({ sportEventId, state: 'Closed' })).toBe(false);
  expect(await windows.get(sportEventId)).toEqual({ sportEventId, state: 'Open', enrollToken: 'tok' });
});
