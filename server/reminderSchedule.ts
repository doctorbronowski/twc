import { isReminderDate } from './reminderDate.ts'

const centralFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function centralCalendarTime(instant: Date): {
  date: string
  hour: number
  minute: number
} {
  const parts = centralFormatter.formatToParts(instant)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value
  const year = part('year')
  const month = part('month')
  const day = part('day')
  const hour = part('hour')
  const minute = part('minute')
  if (!year || !month || !day || !hour || !minute) {
    throw new Error('Unable to determine the Central Time calendar time.')
  }
  return {
    date: `${year}-${month}-${day}`,
    hour: Number(hour),
    minute: Number(minute),
  }
}

export function addCalendarDays(date: string, days: number): string {
  if (!isReminderDate(date) || !Number.isInteger(days)) {
    throw new Error('Invalid reminder calendar date or offset.')
  }
  const instant = new Date(`${date}T00:00:00.000Z`)
  instant.setUTCDate(instant.getUTCDate() + days)
  const result = instant.toISOString().slice(0, 10)
  if (!isReminderDate(result)) {
    throw new Error('Reminder calendar date is outside the supported range.')
  }
  return result
}

export interface DueReminder {
  reminderDate: string
  paymentDate: string
}

export function dueReminders(
  anchor: string,
  activatedAt: Date,
  now: Date,
): DueReminder[] {
  if (!isReminderDate(anchor)) {
    throw new Error('The saved reminder date is invalid.')
  }
  const today = centralCalendarTime(now)
  const activation = centralCalendarTime(activatedAt)
  const result: DueReminder[] = []
  for (const reminderDate of [addCalendarDays(today.date, -1), today.date]) {
    if (reminderDate === today.date && today.hour === 0 && today.minute < 1) {
      continue
    }
    if (
      activation.date > reminderDate ||
      (activation.date === reminderDate &&
        (activation.hour > 0 || activation.minute >= 1))
    ) {
      continue
    }
    const paymentDate = addCalendarDays(reminderDate, 1)
    const days =
      (Date.parse(`${paymentDate}T00:00:00.000Z`) -
        Date.parse(`${anchor}T00:00:00.000Z`)) /
      86_400_000
    if (days >= 0 && days % 14 === 0) {
      result.push({ reminderDate, paymentDate })
    }
  }
  return result
}
