import { createConnection } from 'mysql2/promise'
import { MailConfigurationError, SmtpEmailAdapter } from './email.ts'
import {
  MysqlReminderQueue,
  ReminderJobError,
  scheduleReminders,
} from './reminderJobs.ts'
import {
  processReminderQueue,
  reminderRunHasAlert,
  shouldReportReminderRun,
} from './reminderProcessor.ts'

class ConfigurationError extends Error {}

function requiredValue(name: string): string {
  const value = process.env[name]
  if (!value) {
    throw new ConfigurationError(
      `${name} must be configured for reminder jobs.`,
    )
  }
  return value
}

function positiveInteger(name: string, maximum: number): number {
  const value = requiredValue(name)
  if (!/^[1-9]\d*$/.test(value) || Number(value) > maximum) {
    throw new ConfigurationError(
      `${name} must be an integer between 1 and ${maximum}.`,
    )
  }
  return Number(value)
}

async function main(): Promise<void> {
  const [mode, ...options] = process.argv.slice(2)
  if (
    (mode !== 'schedule' && mode !== 'process') ||
    options.some((option) => option !== '--dry-run' && option !== '--quiet') ||
    new Set(options).size !== options.length
  ) {
    throw new ConfigurationError(
      'Usage: reminderCommand.ts schedule|process [--dry-run] [--quiet]',
    )
  }
  const dryRun = options.includes('--dry-run')
  const quiet = options.includes('--quiet')
  const hourlyLimit = positiveInteger('REMINDER_HOURLY_LIMIT', 200)
  const user = requiredValue('REMINDER_DB_USER')
  if (process.env.DB_USER && process.env.DB_USER === user) {
    throw new ConfigurationError(
      'Reminder jobs must use a separate database user.',
    )
  }
  const mailer = new SmtpEmailAdapter()
  if (mode === 'process' && !dryRun) mailer.prepareReminderDelivery()
  const connection = await createConnection({
    host: requiredValue('REMINDER_DB_HOST'),
    port: positiveInteger('REMINDER_DB_PORT', 65_535),
    database: requiredValue('REMINDER_DB_NAME'),
    user,
    password: requiredValue('REMINDER_DB_PASSWORD'),
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
  })
  try {
    if (mode === 'schedule') {
      const result = await scheduleReminders(connection, dryRun)
      if (!quiet || dryRun) {
        console.log(
          JSON.stringify({
            job: mode,
            dryRun,
            completedAtUtc: new Date().toISOString(),
            ...result,
          }),
        )
      }
      return
    }
    const queue = new MysqlReminderQueue(connection)
    if (dryRun) {
      const stats = await queue.stats()
      console.log(
        JSON.stringify({
          job: mode,
          dryRun,
          completedAtUtc: new Date().toISOString(),
          hourlyLimit,
          ...stats,
        }),
      )
      if (stats.failed || stats.uncertain) process.exitCode = 1
      return
    }
    const result = await processReminderQueue(queue, mailer, hourlyLimit)
    if (shouldReportReminderRun(result, quiet)) {
      console.log(
        JSON.stringify({
          job: mode,
          dryRun,
          completedAtUtc: new Date().toISOString(),
          hourlyLimit,
          ...result,
        }),
      )
    }
    if (reminderRunHasAlert(result)) process.exitCode = 1
  } finally {
    await connection.end()
  }
}

main().catch((error: unknown) => {
  if (
    error instanceof ConfigurationError ||
    error instanceof MailConfigurationError
  ) {
    console.error(`Reminder job configuration error: ${error.message}`)
    process.exitCode = 1
    return
  }
  if (error instanceof ReminderJobError) {
    console.error(`Reminder job failed: ${error.message}`)
    process.exitCode = 1
    return
  }
  const code =
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[A-Z][A-Z0-9_]{2,63}$/.test(error.code)
      ? error.code
      : error instanceof Error
        ? error.name
        : 'unknown error'
  console.error(
    `Reminder job failed (${code}); check configuration and database availability.`,
  )
  process.exitCode = 1
})
