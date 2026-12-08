import type { RegistrationWindow } from '../domain/registration-window.js';
export interface WindowRepository {
  get(sportEventId: string): Promise<RegistrationWindow | undefined>;
  save(w: RegistrationWindow): Promise<void>;
  /** Atomically create `w` only if the event has no window yet; never overwrites. True if created. */
  createIfAbsent(w: RegistrationWindow): Promise<boolean>;
}
