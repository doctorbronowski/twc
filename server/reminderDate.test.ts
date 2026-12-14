import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  getEarliestReminderDate,
  isAllowedReminderDate,
  isReminderDate,
} from './reminderDate.ts'

test('validates real calendar dates within the MySQL DATETIME range', () => {
  for (const valid of ['2024-02-29', '1000-01-01', '9999-12-31']) {
    assert.equal(isReminderDate(valid), true, valid)
  }
  for (const invalid of ['2025-02-29', '2026-02-30', '0999-12-31', '', null]) {
    assert.equal(isReminderDate(invalid), false, String(invalid))
  }
})

test('enforces the 13-day limit using the Central calendar date', () => {
  const beforeMidnight = new Date('2026-03-08T05:59:00Z')
  const afterMidnight = new Date('2026-03-08T06:00:00Z')
  assert.equal(getEarliestReminderDate(beforeMidnight), '2026-02-22')
  assert.equal(getEarliestReminderDate(afterMidnight), '2026-02-23')
  assert.equal(
    getEarliestReminderDate(new Date('2025-01-01T06:00:00Z')),
    '2024-12-19',
  )
  assert.equal(isAllowedReminderDate('2026-02-22', beforeMidnight), true)
  assert.equal(isAllowedReminderDate('2026-02-22', afterMidnight), false)
  assert.equal(isAllowedReminderDate('2026-02-23', afterMidnight), true)
  assert.equal(isAllowedReminderDate('2099-12-31', afterMidnight), true)
})
