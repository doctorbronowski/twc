import { randomBytes } from 'node:crypto'
import type { ResultSetHeader, RowDataPacket } from 'mysql2'
import type { Connection } from 'mysql2/promise'
import type {
  ClaimedReminder,
  ReminderCandidate,
  ReminderQueue,
  ReminderQueueStats,
} from './reminderProcessor.ts'
import {
  addCalendarDays,
  centralCalendarTime,
  dueReminders,
} from './reminderSchedule.ts'

export class ReminderJobError extends Error {}

interface AccountRow extends RowDataPacket {
  id: number
  username: string
  kind: string
  email_verified_at: string | null
  disabled_at: string | null
  anchor: string | null
}

interface ScheduleRow extends RowDataPacket {
  revision: string
  activated: string
}

interface OccurrenceRow extends RowDataPacket {
  id: string
  schedule_revision: string
  payment_date: string
  reminder_date: string
  status: string
}

interface ClockRow extends RowDataPacket {
  now_utc: string
}

async function databaseNow(connection: Connection): Promise<Date> {
  const [rows] = await connection.query<ClockRow[]>(
    `SELECT DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%fZ') AS now_utc`,
  )
  const now = new Date(rows[0]?.now_utc)
  if (Number.isNaN(now.getTime())) {
    throw new Error('Unable to read the database clock.')
  }
  return now
}

async function readAccount(
  connection: Connection,
  accountId: number,
  lock: boolean,
): Promise<AccountRow | undefined> {
  const [rows] = await connection.execute<AccountRow[]>(
    `SELECT id, username, kind, email_verified_at, disabled_at,
      DATE_FORMAT(reminder_date, '%Y-%m-%d') AS anchor
      FROM \`account\` WHERE id = ? ${lock ? 'FOR UPDATE' : ''}`,
    [accountId],
  )
  return rows[0]
}

async function readSchedule(
  connection: Connection,
  accountId: number,
  lock: boolean,
): Promise<ScheduleRow | undefined> {
  const [rows] = await connection.execute<ScheduleRow[]>(
    `SELECT revision,
      DATE_FORMAT(activated_at_utc, '%Y-%m-%dT%H:%i:%s.%fZ') AS activated
      FROM reminder_schedules WHERE account_id = ? ${lock ? 'FOR UPDATE' : ''}`,
    [accountId],
  )
  return rows[0]
}

function eligible(account: AccountRow | undefined): account is AccountRow & {
  anchor: string
} {
  return (
    account !== undefined &&
    account.kind === 'regular' &&
    account.email_verified_at !== null &&
    account.disabled_at === null &&
    account.anchor !== null
  )
}

export async function scheduleReminders(
  connection: Connection,
  dryRun: boolean,
): Promise<{ accounts: number; due: number; newOccurrences: number }> {
  const [accounts] = await connection.query<(RowDataPacket & { id: number })[]>(
    `SELECT id FROM \`account\` WHERE kind = 'regular'
      AND email_verified_at IS NOT NULL AND disabled_at IS NULL
      AND reminder_date IS NOT NULL ORDER BY id`,
  )
  let due = 0
  let newOccurrences = 0
  for (const { id } of accounts) {
    if (!dryRun) await connection.beginTransaction()
    try {
      const account = await readAccount(connection, id, !dryRun)
      if (!eligible(account)) {
        if (!dryRun) await connection.commit()
        continue
      }
      const schedule = await readSchedule(connection, id, !dryRun)
      if (!schedule) {
        throw new ReminderJobError('Reminder schedule metadata is missing.')
      }
      const now = await databaseNow(connection)
      const reminders = dueReminders(
        account.anchor,
        new Date(schedule.activated),
        now,
      )
      for (const reminder of reminders) {
        due += 1
        const [existing] = await connection.execute<RowDataPacket[]>(
          `SELECT id FROM reminder_occurrences
            WHERE account_id = ? AND schedule_revision = ? AND payment_date = ?`,
          [id, schedule.revision, reminder.paymentDate],
        )
        if (existing.length === 0) {
          if (!dryRun) {
            await connection.execute(
              `INSERT INTO reminder_occurrences
                (account_id, schedule_revision, payment_date, reminder_date,
                 status, created_at_utc, updated_at_utc)
                VALUES (?, ?, ?, ?, 'pending', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
              [
                id,
                schedule.revision,
                reminder.paymentDate,
                reminder.reminderDate,
              ],
            )
          }
          newOccurrences += 1
        }
      }
      if (!dryRun) await connection.commit()
    } catch (error) {
      if (!dryRun) await connection.rollback()
      throw error
    }
  }
  return { accounts: accounts.length, due, newOccurrences }
}

export class MysqlReminderQueue implements ReminderQueue {
  private readonly connection: Connection

  constructor(connection: Connection) {
    this.connection = connection
  }

  async recoverAndExpire(): Promise<void> {
    const now = await databaseNow(this.connection)
    const oldest = addCalendarDays(centralCalendarTime(now).date, -1)
    await this.connection.query(
      `UPDATE reminder_occurrences SET status = 'uncertain',
        claim_token = NULL, lease_expires_at_utc = NULL,
        updated_at_utc = UTC_TIMESTAMP(3)
        WHERE status = 'claimed' AND lease_expires_at_utc <= UTC_TIMESTAMP(3)`,
    )
    await this.connection.execute(
      `UPDATE reminder_occurrences SET status = 'expired',
        updated_at_utc = UTC_TIMESTAMP(3)
        WHERE status IN ('pending', 'failed') AND reminder_date < ?`,
      [oldest],
    )
  }

  async listCandidates(): Promise<ReminderCandidate[]> {
    const [rows] = await this.connection.query<
      (RowDataPacket & { id: string; account_id: number })[]
    >(
      `SELECT id, account_id FROM reminder_occurrences
        WHERE status IN ('pending', 'failed')
        ORDER BY reminder_date, id LIMIT 500`,
    )
    return rows.map((row) => ({ id: row.id, accountId: row.account_id }))
  }

  async claim(
    candidate: ReminderCandidate,
    hourlyLimit: number,
  ): Promise<ClaimedReminder | 'skip' | 'quota'> {
    await this.connection.beginTransaction()
    try {
      const [locks] = await this.connection.query<RowDataPacket[]>(
        'SELECT id FROM reminder_quota_lock WHERE id = 1 FOR UPDATE',
      )
      if (locks.length !== 1) {
        throw new ReminderJobError('Reminder quota lock is missing.')
      }
      const account = await readAccount(
        this.connection,
        candidate.accountId,
        true,
      )
      const schedule = await readSchedule(
        this.connection,
        candidate.accountId,
        true,
      )
      const [occurrences] = await this.connection.execute<OccurrenceRow[]>(
        `SELECT id, schedule_revision, status,
          DATE_FORMAT(payment_date, '%Y-%m-%d') AS payment_date,
          DATE_FORMAT(reminder_date, '%Y-%m-%d') AS reminder_date
          FROM reminder_occurrences WHERE id = ? AND account_id = ? FOR UPDATE`,
        [candidate.id, candidate.accountId],
      )
      const occurrence = occurrences[0]
      if (!occurrence || !['pending', 'failed'].includes(occurrence.status)) {
        await this.connection.commit()
        return 'skip'
      }
      const now = await databaseNow(this.connection)
      const today = centralCalendarTime(now).date
      const expired = occurrence.reminder_date < addCalendarDays(today, -1)
      if (occurrence.reminder_date > today) {
        await this.connection.commit()
        return 'skip'
      }
      if (eligible(account) && !schedule) {
        throw new ReminderJobError('Reminder schedule metadata is missing.')
      }
      const current =
        eligible(account) &&
        schedule &&
        String(occurrence.schedule_revision) === String(schedule.revision) &&
        dueReminders(account.anchor, new Date(schedule.activated), now).some(
          (reminder) =>
            reminder.paymentDate === occurrence.payment_date &&
            reminder.reminderDate === occurrence.reminder_date,
        )
      if (expired || !current || !eligible(account)) {
        await this.connection.execute(
          `UPDATE reminder_occurrences SET status = ?,
            updated_at_utc = UTC_TIMESTAMP(3) WHERE id = ?`,
          [expired ? 'expired' : 'cancelled', candidate.id],
        )
        await this.connection.commit()
        return 'skip'
      }
      const [counts] = await this.connection.query<
        (RowDataPacket & { count: number })[]
      >(
        `SELECT COUNT(*) AS count FROM reminder_send_attempts
          WHERE reserved_at_utc > UTC_TIMESTAMP(3) - INTERVAL 60 MINUTE`,
      )
      if (Number(counts[0].count) >= hourlyLimit) {
        await this.connection.commit()
        return 'quota'
      }
      const token = randomBytes(32)
      await this.connection.execute(
        `INSERT INTO reminder_send_attempts (occurrence_id, reserved_at_utc)
          VALUES (?, UTC_TIMESTAMP(3))`,
        [candidate.id],
      )
      await this.connection.execute(
        `UPDATE reminder_occurrences SET status = 'claimed', claim_token = ?,
          lease_expires_at_utc = UTC_TIMESTAMP(3) + INTERVAL 10 MINUTE,
          updated_at_utc = UTC_TIMESTAMP(3) WHERE id = ?`,
        [token, candidate.id],
      )
      await this.connection.commit()
      return {
        id: candidate.id,
        token,
        email: account.username,
        paymentDate: occurrence.payment_date,
      }
    } catch (error) {
      await this.connection.rollback()
      throw error
    }
  }

  async complete(
    claim: ClaimedReminder,
    status: 'sent' | 'failed' | 'uncertain',
  ): Promise<void> {
    const [result] = await this.connection.execute<ResultSetHeader>(
      `UPDATE reminder_occurrences SET status = ?, claim_token = NULL,
        lease_expires_at_utc = NULL, updated_at_utc = UTC_TIMESTAMP(3)
        WHERE id = ? AND status = 'claimed' AND claim_token = ?`,
      [status, claim.id, claim.token],
    )
    if (result.affectedRows !== 1) {
      throw new ReminderJobError(
        'The reminder claim could not be finalized; investigate.',
      )
    }
  }

  async stats(): Promise<ReminderQueueStats> {
    const now = await databaseNow(this.connection)
    const oldest = addCalendarDays(centralCalendarTime(now).date, -1)
    const [rows] = await this.connection.execute<
      (RowDataPacket & {
        pending: number | string
        failed: number | string
        claimed: number | string
        uncertain: number | string
        expired: number | string
        overdue: number | string
        expired_claims: number | string
        attempts_last_hour: number | string
      })[]
    >(
      `SELECT
        (SELECT COUNT(*) FROM reminder_occurrences WHERE status = 'pending') AS pending,
        (SELECT COUNT(*) FROM reminder_occurrences WHERE status = 'failed') AS failed,
        (SELECT COUNT(*) FROM reminder_occurrences WHERE status = 'claimed') AS claimed,
        (SELECT COUNT(*) FROM reminder_occurrences WHERE status = 'uncertain') AS uncertain,
        (SELECT COUNT(*) FROM reminder_occurrences WHERE status = 'expired') AS expired,
        (SELECT COUNT(*) FROM reminder_occurrences
          WHERE status IN ('pending', 'failed') AND reminder_date < ?) AS overdue,
        (SELECT COUNT(*) FROM reminder_occurrences
          WHERE status = 'claimed' AND lease_expires_at_utc <= UTC_TIMESTAMP(3)) AS expired_claims,
        (SELECT COUNT(*) FROM reminder_send_attempts
          WHERE reserved_at_utc > UTC_TIMESTAMP(3) - INTERVAL 60 MINUTE) AS attempts_last_hour`,
      [oldest],
    )
    const row = rows[0]
    return {
      pending: Number(row.pending),
      failed: Number(row.failed),
      claimed: Number(row.claimed),
      uncertain: Number(row.uncertain),
      expired: Number(row.expired),
      overdue: Number(row.overdue),
      expiredClaims: Number(row.expired_claims),
      attemptsLastHour: Number(row.attempts_last_hour),
    }
  }
}
