import { describe, it, expect } from 'vitest'
import { categoryFormat, categoryFormatOptions, isCompetitiveFormat } from '../src/formats.js'
import type { ScheduleConfig } from '../src/types.js'

const base = { fields: ['C1'], periods: 1, periodMinutes: 10, breakMinutes: 0, legs: 'SINGLE' as const }
const config = { ...base, dailyStart: '09:00', groupsCount: 1, byCategory: { U6: { ...base, format: 'festival' as const }, U8: base } } as ScheduleConfig

describe('categoryFormat (#156)', () => {
  it('per-category override, else event format, else groups+bracket', () => {
    expect(categoryFormat(config, 'U6', 'groups+bracket')).toBe('festival')
    expect(categoryFormat(config, 'U8', 'groups+bracket')).toBe('groups+bracket')
    expect(categoryFormat(undefined, 'U8', undefined)).toBe('groups+bracket')
  })
})

describe('categoryFormatOptions (#156) — never a format that needs a tab the event hides', () => {
  it('gironi events: own format + solo tabellone + festival', () => {
    expect(categoryFormatOptions('groups+bracket')).toEqual(['groups+bracket', 'bracket', 'festival'])
    expect(categoryFormatOptions('groups')).toEqual(['groups', 'bracket', 'festival'])
  })
  it('solo tabellone: bracket or festival; festival: festival only', () => {
    expect(categoryFormatOptions('bracket')).toEqual(['bracket', 'festival'])
    expect(categoryFormatOptions('festival')).toEqual(['festival'])
  })
  it('festival is the only non-competitive format', () => {
    expect(isCompetitiveFormat('festival')).toBe(false)
    expect(isCompetitiveFormat('bracket')).toBe(true)
  })
})
