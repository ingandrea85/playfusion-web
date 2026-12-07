// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import type { EventDetail, ScheduleView, ScheduledMatchView } from '@playfusion/rest-client'
import { renderPublicCalendar } from '../src/views/calendar'

const event: EventDetail = {
  sportEventId: 'e1', sport: 'Calcio', categorie: ['U10'],
  dates: { from: '2026-08-29', to: '2026-08-30' }, status: 'Published', playbook: 'PB-1', name: 'Torneo Estivo',
}
const cfg: ScheduleView['config'] = { fields: ['Campo A'], periods: 2, periodMinutes: 20, breakMinutes: 10, dailyStart: '09:00', groupsCount: 1, legs: 'SINGLE' }
const sched = (status: ScheduleView['status']): ScheduleView => ({ sportEventId: 'e1', organizationId: 'org', status, config: cfg })
const match: ScheduledMatchView = { id: 'sm-1', sportEventId: 'e1', categoryId: 'U10', groupLabel: 'Girone A', day: '2026-08-29', time: '09:00', field: 'Campo A', home: 'A', away: 'B' }

describe('public calendar — format per category (#156)', () => {
  it('gironi/finali filter hidden only while the Festival category is selected', async () => {
    const { wirePublicCalendar } = await import('../src/views/calendar')
    const ev = { ...event, categorie: ['U6', 'U10'] }
    const ms: ScheduledMatchView[] = [
      { ...match, id: 'f1', categoryId: 'U6', groupLabel: '', phase: 'FESTIVAL' },
      { ...match, id: 'g1', categoryId: 'U10', groupLabel: 'Girone A' },
    ]
    const root = document.createElement('div'); root.innerHTML = renderPublicCalendar(ev, sched('PUBLISHED'), ms)
    wirePublicCalendar(root, ms)
    expect(root.querySelector('#cal-girtabs')!.innerHTML).toBe('')
    root.querySelector<HTMLButtonElement>('#cal-cattabs [data-key="U10"]')!.click()
    expect(root.querySelector('#cal-girtabs')!.innerHTML).toContain('Girone A')
  })
})
