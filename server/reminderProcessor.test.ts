import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  type ClaimedReminder,
  isConfirmedMailFailure,
  processReminderQueue,
  type ReminderCandidate,
  type ReminderQueue,
  type ReminderQueueStats,
  reminderRunHasAlert,
  shouldReportReminderRun,
} from './reminderProcessor.ts'

class FakeQueue implements ReminderQueue {
  readonly completed: { id: string; status: string }[] = []
  claims = 0
  recovered = false
  quotaAfter = Number.POSITIVE_INFINITY
  candidates: ReminderCandidate[] = []
  statuses = new Map<string, 'sent' | 'failed' | 'uncertain'>()

  async recoverAndExpire() {
    this.recovered = true
  }

  async listCandidates() {
    return this.candidates.filter((candidate) => {
      const status = this.statuses.get(candidate.id)
      return status === undefined || status === 'failed'
    })
  }

  async claim(candidate: ReminderCandidate) {
    if (this.claims >= this.quotaAfter) return 'quota' as const
    this.claims += 1
    return {
      id: candidate.id,
      token: Buffer.alloc(32),
      email: 'test@example.invalid',
      paymentDate: '2026-01-15',
    }
  }

  async complete(
    claim: ClaimedReminder,
    status: 'sent' | 'failed' | 'uncertain',
  ) {
    this.completed.push({ id: claim.id, status })
    this.statuses.set(claim.id, status)
  }

  async stats(): Promise<ReminderQueueStats> {
    return {
      pending: 0,
      failed: this.completed.filter((item) => item.status === 'failed').length,
      claimed: 0,
      uncertain: this.completed.filter((item) => item.status === 'uncertain')
        .length,
      expired: 0,
      overdue: 0,
      expiredClaims: 0,
      attemptsLastHour: this.claims,
    }
  }
}

function candidates(count: number): ReminderCandidate[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String(index + 1),
    accountId: index + 1,
  }))
}

test('limits each run to 50 attempts and stops at the shared quota', async () => {
  const queue = new FakeQueue()
  queue.candidates = candidates(60)
  let sent = 0
  const mailer = {
    async sendReminderEmail() {
      sent += 1
    },
  }
  const result = await processReminderQueue(queue, mailer, 200)
  assert.equal(result.attempts, 50)
  assert.equal(result.sent, 50)
  assert.equal(shouldReportReminderRun(result, true), true)
  assert.equal(sent, 50)
  assert.equal(queue.recovered, true)

  const limited = new FakeQueue()
  limited.candidates = candidates(10)
  limited.quotaAfter = 3
  const capped = await processReminderQueue(limited, mailer, 200)
  assert.equal(capped.attempts, 3)
  assert.equal(capped.quotaReached, true)
  assert.equal(reminderRunHasAlert(capped), true)
  await assert.rejects(processReminderQueue(limited, mailer, 201), /limit/)
})

test('distinguishes confirmed SMTP rejection from uncertain outcomes', async () => {
  assert.equal(
    isConfirmedMailFailure({ responseCode: 451, command: 'DATA' }),
    true,
  )
  assert.equal(
    isConfirmedMailFailure({ responseCode: 550, command: 'RCPT TO' }),
    true,
  )
  assert.equal(
    isConfirmedMailFailure({ responseCode: 550, command: 'QUIT' }),
    false,
  )
  assert.equal(isConfirmedMailFailure(new Error('connection lost')), false)

  const queue = new FakeQueue()
  queue.candidates = candidates(2)
  let sends = 0
  const firstRun = await processReminderQueue(
    queue,
    {
      async sendReminderEmail() {
        sends += 1
        if (sends === 1) throw { responseCode: 451, command: 'DATA' }
        throw new Error('connection lost')
      },
    },
    200,
  )
  assert.equal(firstRun.sent, 0)
  assert.equal(firstRun.failed, 1)
  assert.equal(firstRun.uncertain, 1)
  assert.equal(shouldReportReminderRun(firstRun, true), true)
  assert.deepEqual(queue.completed, [
    { id: '1', status: 'failed' },
    { id: '2', status: 'uncertain' },
  ])
  const secondRun = await processReminderQueue(
    queue,
    {
      async sendReminderEmail() {},
    },
    200,
  )
  assert.equal(secondRun.attempts, 1)
  assert.deepEqual(queue.completed[2], { id: '1', status: 'sent' })
  assert.equal(queue.statuses.get('2'), 'uncertain')
})

test('quiet runs suppress idle output but retain alerts and normal output', async () => {
  const queue = new FakeQueue()
  const result = await processReminderQueue(
    queue,
    {
      async sendReminderEmail() {
        throw new Error('No email should be sent.')
      },
    },
    200,
  )
  assert.equal(result.sent, 0)
  assert.equal(shouldReportReminderRun(result, true), false)
  assert.equal(shouldReportReminderRun(result, false), true)
  assert.equal(
    shouldReportReminderRun({ ...result, quotaReached: true }, true),
    true,
  )
  assert.equal(
    shouldReportReminderRun(
      { ...result, stats: { ...result.stats, uncertain: 1 } },
      true,
    ),
    true,
  )
})
