import type { EventFormat, ScheduleConfig } from './types.js'

/** #156 — a category's effective format: its `byCategory[c].format` override, else the event's format,
 *  else the legacy default `groups+bracket`. Mirrors o7's `categoryFormat`. */
export function categoryFormat(config: ScheduleConfig | undefined, categoria: string, eventFormat: EventFormat | undefined): EventFormat {
  return config?.byCategory?.[categoria]?.format ?? eventFormat ?? 'groups+bracket'
}

/** #156 — the formats a single category may take inside an event of `eventFormat`. The event format
 *  stays the primary one and drives the workspace/public tabs (Gironi, Classifiche, Finali); a category
 *  may only move to a format that needs NO tab the event hides:
 *  - gironi events → the event format, Solo tabellone, Festival;
 *  - solo-tabellone events → Solo tabellone, Festival;
 *  - festival events → Festival only (no per-category choice). */
export function categoryFormatOptions(eventFormat: EventFormat | undefined): EventFormat[] {
  const ev = eventFormat ?? 'groups+bracket'
  if (ev === 'festival') return ['festival']
  if (ev === 'bracket') return ['bracket', 'festival']
  return [ev, 'bracket', 'festival']
}

/** True when a category plays a competitive format (has standings and/or a bracket). */
export const isCompetitiveFormat = (f: EventFormat): boolean => f !== 'festival'
