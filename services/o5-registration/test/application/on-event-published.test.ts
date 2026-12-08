import { test, expect } from 'vitest';
import { RecordingEventPublisher } from '@playfusion/platform-lib';
import { onEventPublished } from '../../src/application/on-event-published.js';
import { openWindow } from '../../src/application/open-window.js';
import { InMemoryWindowRepository } from '../fakes.js';

test('test_onEventPublished_createsAClosedWindowWhenNoneExists', async () => {
  const windows = new InMemoryWindowRepository();
  await onEventPublished({ windows })({ sportEventId: 'evt-1' });
  expect(await windows.get('evt-1')).toEqual({ sportEventId: 'evt-1', state: 'Closed' });
});

test('test_onEventPublished_neverOverwritesAWindowTheOrganizerAlreadyOpened', async () => {
  const windows = new InMemoryWindowRepository();
  await openWindow({ windows, publisher: new RecordingEventPublisher() })({ sportEventId: 'evt-1', organizationId: 'org-1' });
  await onEventPublished({ windows })({ sportEventId: 'evt-1' });
  expect((await windows.get('evt-1'))?.state).toBe('Open');
});

// The race: the consumer decides to write, the organizer opens the window, THEN the consumer's write
// lands. A read-then-write clobbered Open → Closed; the create must be atomic (create-if-absent).
test('test_onEventPublished_organizerOpensJustBeforeConsumerWrite_staysOpen', async () => {
  const windows = new InMemoryWindowRepository();
  const open = () => openWindow({ windows, publisher: new RecordingEventPublisher() })({ sportEventId: 'evt-1', organizationId: 'org-1' });
  const racing = {
    get: (id: string) => windows.get(id),
    save: async (w: any) => { await open(); return windows.save(w); },
    createIfAbsent: async (w: any) => { await open(); return windows.createIfAbsent(w); },
  };
  await onEventPublished({ windows: racing })({ sportEventId: 'evt-1' });
  expect((await windows.get('evt-1'))?.state).toBe('Open');
});
