import { checkpoint } from '@playfusion/platform-lib';
import type { WindowRepository } from '../ports/window-repository.js';

// EventPublished → make sure the event has a (Closed) registration window. Atomic create-if-absent:
// a read-then-write here raced with the organizer opening the window (consumer reads "none", organizer
// opens, consumer writes Closed over Open → every apply 422 WINDOW_CLOSED).
export const onEventPublished = (d: { windows: Pick<WindowRepository, 'createIfAbsent'> }) => async (evt: { sportEventId: string }) => {
  checkpoint('onEventPublished', 'START', { sportEventId: evt.sportEventId });
  const created = await d.windows.createIfAbsent({ sportEventId: evt.sportEventId, state: 'Closed' });
  checkpoint('onEventPublished', 'STOP', { sportEventId: evt.sportEventId, created });
};
