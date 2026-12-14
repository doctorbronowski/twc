import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import type { ResultSetHeader, RowDataPacket } from 'mysql2'
import {
  type Connection,
  createConnection,
  createPool,
  type Pool,
} from 'mysql2/promise'
import { MySqlAuthRepository } from './authRepository.ts'
import { accountSchemaStatements } from './databaseSchema.ts'
import { MysqlReminderQueue, scheduleReminders } from './reminderJobs.ts'
import { addCalendarDays, centralCalendarTime } from './reminderSchedule.ts'

const socketPath = process.env.REMINDER_TEST_SOCKET
const database = 'twc_reminder_jobs_test'

describe('reminder jobs with MySQL', {
  skip: !socketPath && 'requires an isolated MySQL test socket',
}, () => {
  let connection: Connection
  let pool: Pool
  let anchor: string

  before(async () => {
    assert.ok(socketPath)
    const options = {
      socketPath,
      user: 'root',
      database,
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
    }
    connection = await createConnection(options)
    const [tables] = await connection.query('SHOW TABLES')
    assert.deepEqual(tables, [], 'test database must be empty')
    for (const statement of accountSchemaStatements) {
      await connection.query(statement)
    }
    await connection.query(`CREATE TABLE reminder_schedules (
        account_id INT UNSIGNED NOT NULL PRIMARY KEY,
        revision BIGINT UNSIGNED NOT NULL,
        activated_at_utc DATETIME(3) NOT NULL,
        FOREIGN KEY (account_id) REFERENCES \`account\` (id)
      ) ENGINE=InnoDB`)
    await connection.query(`CREATE TABLE reminder_occurrences (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        account_id INT UNSIGNED NOT NULL,
        schedule_revision BIGINT UNSIGNED NOT NULL,
        payment_date DATE NOT NULL,
        reminder_date DATE NOT NULL,
        status ENUM('pending','claimed','sent','failed','uncertain','cancelled','expired') NOT NULL,
        claim_token BINARY(32) NULL,
        lease_expires_at_utc DATETIME(3) NULL,
        created_at_utc DATETIME(3) NOT NULL,
        updated_at_utc DATETIME(3) NOT NULL,
        UNIQUE KEY (account_id, schedule_revision, payment_date),
        FOREIGN KEY (account_id) REFERENCES \`account\` (id)
      ) ENGINE=InnoDB`)
    await connection.query(`CREATE TABLE reminder_send_attempts (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        occurrence_id BIGINT UNSIGNED NULL,
        reserved_at_utc DATETIME(3) NOT NULL,
        KEY (reserved_at_utc),
        FOREIGN KEY (occurrence_id) REFERENCES reminder_occurrences (id)
      ) ENGINE=InnoDB`)
    await connection.query(
      'CREATE TABLE reminder_quota_lock (id TINYINT UNSIGNED PRIMARY KEY) ENGINE=InnoDB',
    )
    await connection.query('INSERT INTO reminder_quota_lock VALUES (1)')
    pool = createPool(options)
    const [clock] = await connection.query<
      (RowDataPacket & { now_utc: string })[]
    >(
      `SELECT DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%fZ') AS now_utc`,
    )
    anchor = centralCalendarTime(new Date(clock[0].now_utc)).date
    for (let index = 0; index < 3; index += 1) {
      const [account] = await connection.execute<ResultSetHeader>(
        `INSERT INTO \`account\`
            (username, password_hash, kind, email_verified_at, reminder_date)
            VALUES (?, 'test-hash', 'regular', UTC_TIMESTAMP(3), ?)`,
        [`reminder-${index}@example.invalid`, `${anchor} 00:00:00`],
      )
      await connection.execute(
        `INSERT INTO reminder_schedules VALUES
            (?, 1, UTC_TIMESTAMP(3) - INTERVAL 2 DAY)`,
        [account.insertId],
      )
    }
  })

  after(async () => {
    await pool?.end()
    await connection?.end()
  })

  async function addAccount(
    name: string,
    kind: 'regular' | 'demo',
    verified: boolean,
    disabled: boolean,
  ): Promise<number> {
    const [account] = await connection.execute<ResultSetHeader>(
      `INSERT INTO \`account\`
        (username, password_hash, kind, email_verified_at, disabled_at, reminder_date)
        VALUES (?, 'test-hash', ?, IF(?, UTC_TIMESTAMP(3), NULL),
          IF(?, UTC_TIMESTAMP(3), NULL), ?)`,
      [
        `${name}@example.invalid`,
        kind,
        verified,
        disabled,
        `${anchor} 00:00:00`,
      ],
    )
    await connection.execute(
      `INSERT INTO reminder_schedules VALUES
        (?, 1, UTC_TIMESTAMP(3) - INTERVAL 2 DAY)`,
      [account.insertId],
    )
    return account.insertId
  }

  it('schedules catch-up idempotently and keeps dry-run read-only', async () => {
    const preview = await scheduleReminders(connection, true)
    assert.equal(preview.newOccurrences, 3)
    const queue = new MysqlReminderQueue(connection)
    assert.equal((await queue.stats()).pending, 0)
    assert.equal((await scheduleReminders(connection, false)).newOccurrences, 3)
    assert.equal((await scheduleReminders(connection, false)).newOccurrences, 0)
    assert.equal((await queue.stats()).pending, 3)
  })

  it('enforces a shared rolling quota across concurrent connections', async () => {
    const candidates = await new MysqlReminderQueue(connection).listCandidates()
    assert.equal(candidates.length, 3)
    await connection.query(
      `INSERT INTO reminder_send_attempts (occurrence_id, reserved_at_utc) VALUES ${Array(
        198,
      )
        .fill('(NULL, UTC_TIMESTAMP(3))')
        .join(', ')}`,
    )
    const connections = await Promise.all(
      candidates.map(() => pool.getConnection()),
    )
    try {
      const results = await Promise.all(
        connections.map((item, index) =>
          new MysqlReminderQueue(item).claim(candidates[index], 200),
        ),
      )
      assert.equal(results.filter((result) => result === 'quota').length, 1)
      assert.equal(
        results.filter((result) => typeof result === 'object').length,
        2,
      )
      assert.equal(
        (await new MysqlReminderQueue(connection).stats()).attemptsLastHour,
        200,
      )
      await connection.query(
        `UPDATE reminder_send_attempts
          SET reserved_at_utc = UTC_TIMESTAMP(3) - INTERVAL 61 MINUTE
          WHERE occurrence_id IS NULL`,
      )
      assert.equal(
        (await new MysqlReminderQueue(connection).stats()).attemptsLastHour,
        2,
      )
    } finally {
      for (const item of connections) item.release()
    }
  })

  it('marks interrupted claims uncertain and prevents a stale reminder after deactivation', async () => {
    await connection.query(
      `UPDATE reminder_occurrences
          SET lease_expires_at_utc = UTC_TIMESTAMP(3) - INTERVAL 1 SECOND
          WHERE status = 'claimed'`,
    )
    const queue = new MysqlReminderQueue(connection)
    await queue.recoverAndExpire()
    assert.equal((await queue.stats()).uncertain, 2)
    assert.equal((await queue.listCandidates()).length, 1)
    const remaining = (await queue.listCandidates())[0]
    const repository = new MySqlAuthRepository(pool)
    assert.equal(
      await repository.deactivateAccount(remaining.accountId, 'test-hash'),
      true,
    )
    const [rows] = await connection.execute<
      (RowDataPacket & { anchor: string | null; status: string })[]
    >(
      `SELECT DATE_FORMAT(a.reminder_date, '%Y-%m-%d') AS anchor, o.status
          FROM \`account\` AS a JOIN reminder_occurrences AS o ON o.account_id = a.id
          WHERE a.id = ?`,
      [remaining.accountId],
    )
    assert.equal(rows[0].anchor, null)
    assert.equal(rows[0].status, 'cancelled')
    await connection.execute(
      'UPDATE `account` SET disabled_at = NULL WHERE id = ?',
      [remaining.accountId],
    )
    assert.equal((await scheduleReminders(connection, false)).newOccurrences, 0)
  })

  it('excludes ineligible accounts and claims the current verified address', async () => {
    const active = await addAccount('active', 'regular', true, false)
    const unverified = await addAccount('unverified', 'regular', false, false)
    const disabled = await addAccount('disabled', 'regular', true, true)
    const demo = await addAccount('demo', 'demo', true, false)
    assert.equal((await scheduleReminders(connection, false)).newOccurrences, 1)
    const [excluded] = await connection.execute<RowDataPacket[]>(
      `SELECT id FROM reminder_occurrences WHERE account_id IN (?, ?, ?)`,
      [unverified, disabled, demo],
    )
    assert.equal(excluded.length, 0)
    await connection.execute('UPDATE `account` SET username = ? WHERE id = ?', [
      'updated@example.invalid',
      active,
    ])
    const queue = new MysqlReminderQueue(connection)
    const candidate = (await queue.listCandidates()).find(
      (item) => item.accountId === active,
    )
    assert.ok(candidate)
    const claim = await queue.claim(candidate, 200)
    assert.equal(typeof claim, 'object')
    if (typeof claim !== 'object') throw new Error('Expected a reminder claim.')
    assert.equal(claim.email, 'updated@example.invalid')
    await queue.complete(claim, 'sent')
  })

  it('cancels the previous revision when a reminder date changes', async () => {
    const accountId = await addAccount('changed', 'regular', true, false)
    assert.equal((await scheduleReminders(connection, false)).newOccurrences, 1)
    const repository = new MySqlAuthRepository(pool)
    assert.equal(
      await repository.updateReminderDate(
        accountId,
        addCalendarDays(anchor, 7),
      ),
      'updated',
    )
    const [rows] = await connection.execute<
      (RowDataPacket & { status: string })[]
    >('SELECT status FROM reminder_occurrences WHERE account_id = ?', [
      accountId,
    ])
    assert.equal(rows[0].status, 'cancelled')
    assert.equal((await scheduleReminders(connection, false)).newOccurrences, 0)
  })

  it('expires overdue work and retries confirmed failures within the window', async () => {
    const accountId = await addAccount('retry', 'regular', true, false)
    assert.equal((await scheduleReminders(connection, false)).newOccurrences, 1)
    await connection.execute(
      `INSERT INTO reminder_occurrences
        (account_id, schedule_revision, payment_date, reminder_date, status,
         created_at_utc, updated_at_utc)
        VALUES (?, 1, ?, ?, 'pending', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [accountId, addCalendarDays(anchor, -2), addCalendarDays(anchor, -3)],
    )
    const queue = new MysqlReminderQueue(connection)
    await queue.recoverAndExpire()
    const [expired] = await connection.execute<
      (RowDataPacket & { status: string })[]
    >(
      'SELECT status FROM reminder_occurrences WHERE account_id = ? AND reminder_date = ?',
      [accountId, addCalendarDays(anchor, -3)],
    )
    assert.equal(expired[0].status, 'expired')
    const candidate = (await queue.listCandidates()).find(
      (item) => item.accountId === accountId,
    )
    assert.ok(candidate)
    const first = await queue.claim(candidate, 200)
    if (typeof first !== 'object') throw new Error('Expected a reminder claim.')
    await queue.complete(first, 'failed')
    const retry = await queue.claim(candidate, 200)
    if (typeof retry !== 'object') throw new Error('Expected a retry claim.')
    await queue.complete(retry, 'sent')
  })
})
