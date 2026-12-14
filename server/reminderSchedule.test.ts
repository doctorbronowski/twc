import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addCalendarDays,
  centralCalendarTime,
  dueReminders,
} from './reminderSchedule.ts'

test('calculates biweekly reminders and bounded catch-up by Central calendar day', () => {
  const active = new Date('2026-01-01T12:00:00Z')
  const due = (instant: string) =>
    dueReminders('2026-01-15', active, new Date(instant))
  assert.deepEqual(due('2026-01-14T06:01:00Z'), [
    { reminderDate: '2026-01-14', paymentDate: '2026-01-15' },
  ])
  assert.deepEqual(due('2026-01-29T18:00:00Z'), [
    { reminderDate: '2026-01-28', paymentDate: '2026-01-29' },
  ])
  assert.deepEqual(due('2026-02-11T18:00:00Z'), [
    { reminderDate: '2026-02-11', paymentDate: '2026-02-12' },
  ])
  assert.deepEqual(due('2026-01-30T18:00:00Z'), [])
  assert.deepEqual(due('2026-01-14T05:59:00Z'), [])
  assert.deepEqual(due('2026-01-14T06:00:59Z'), [])
})

test('honors the exact activation cutoff, including catch-up', () => {
  const now = new Date('2026-01-15T12:00:00Z')
  assert.equal(
    dueReminders('2026-01-15', new Date('2026-01-14T06:00:59Z'), now).length,
    1,
  )
  assert.deepEqual(
    dueReminders('2026-01-15', new Date('2026-01-14T06:01:00Z'), now),
    [],
  )
})

test('handles leap days, year boundaries, and Central daylight-saving changes', () => {
  assert.equal(addCalendarDays('2024-02-28', 1), '2024-02-29')
  assert.equal(addCalendarDays('2025-12-31', 1), '2026-01-01')
  assert.deepEqual(centralCalendarTime(new Date('2026-03-08T05:59:00Z')), {
    date: '2026-03-07',
    hour: 23,
    minute: 59,
  })
  assert.deepEqual(centralCalendarTime(new Date('2026-11-01T06:30:00Z')), {
    date: '2026-11-01',
    hour: 1,
    minute: 30,
  })
  assert.deepEqual(centralCalendarTime(new Date('2026-11-01T07:30:00Z')), {
    date: '2026-11-01',
    hour: 1,
    minute: 30,
  })
  assert.deepEqual(
    dueReminders(
      '2026-03-09',
      new Date('2026-03-01T12:00:00Z'),
      new Date('2026-03-08T06:01:00Z'),
    ),
    [{ reminderDate: '2026-03-08', paymentDate: '2026-03-09' }],
  )
  assert.deepEqual(
    dueReminders(
      '2026-11-02',
      new Date('2026-10-25T12:00:00Z'),
      new Date('2026-11-01T05:01:00Z'),
    ),
    [{ reminderDate: '2026-11-01', paymentDate: '2026-11-02' }],
  )
})
