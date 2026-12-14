const centralDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function isReminderDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false
  }
  const year = Number(value.slice(0, 4))
  if (year < 1000) {
    return false
  }
  const date = new Date(`${value}T00:00:00.000Z`)
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  )
}

export function getEarliestReminderDate(now: Date): string {
  const parts = centralDateFormatter.formatToParts(now)
  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value
  if (!year || !month || !day) {
    throw new Error('Unable to determine the Central Time calendar date.')
  }
  const today = Date.parse(`${year}-${month}-${day}T00:00:00.000Z`)
  return new Date(today - 13 * 86_400_000).toISOString().slice(0, 10)
}

export function isAllowedReminderDate(value: string, now: Date): boolean {
  return isReminderDate(value) && value >= getEarliestReminderDate(now)
}
