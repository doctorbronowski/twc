export interface ReminderCandidate {
  id: string
  accountId: number
}

export interface ClaimedReminder {
  id: string
  token: Buffer
  email: string
  paymentDate: string
}

export interface ReminderQueueStats {
  pending: number
  failed: number
  claimed: number
  uncertain: number
  expired: number
  overdue: number
  expiredClaims: number
  attemptsLastHour: number
}

export interface ReminderQueue {
  recoverAndExpire(): Promise<void>
  listCandidates(): Promise<ReminderCandidate[]>
  claim(
    candidate: ReminderCandidate,
    hourlyLimit: number,
  ): Promise<ClaimedReminder | 'skip' | 'quota'>
  complete(
    claim: ClaimedReminder,
    status: 'sent' | 'failed' | 'uncertain',
  ): Promise<void>
  stats(): Promise<ReminderQueueStats>
}

export interface ReminderMailer {
  sendReminderEmail(email: string, paymentDate: string): Promise<void>
}

export interface ReminderRunResult {
  attempts: number
  sent: number
  failed: number
  uncertain: number
  quotaReached: boolean
  stats: ReminderQueueStats
}

export function reminderRunHasAlert(result: ReminderRunResult): boolean {
  return Boolean(
    result.failed ||
      result.uncertain ||
      result.stats.failed ||
      result.stats.uncertain ||
      result.quotaReached,
  )
}

export function shouldReportReminderRun(
  result: ReminderRunResult,
  quiet: boolean,
): boolean {
  return !quiet || result.sent > 0 || reminderRunHasAlert(result)
}

export function isConfirmedMailFailure(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  const details = error as { responseCode?: unknown; command?: unknown }
  return (
    typeof details.responseCode === 'number' &&
    details.responseCode >= 400 &&
    details.responseCode <= 599 &&
    typeof details.command === 'string' &&
    /^(CONN|EHLO|HELO|AUTH|MAIL FROM|RCPT TO|DATA)(?:\s|$)/i.test(
      details.command,
    )
  )
}

export async function processReminderQueue(
  queue: ReminderQueue,
  mailer: ReminderMailer,
  hourlyLimit: number,
): Promise<ReminderRunResult> {
  if (!Number.isInteger(hourlyLimit) || hourlyLimit < 1 || hourlyLimit > 200) {
    throw new Error('The reminder hourly limit must be between 1 and 200.')
  }
  await queue.recoverAndExpire()
  const candidates = await queue.listCandidates()
  let attempts = 0
  let sent = 0
  let failed = 0
  let uncertain = 0
  let quotaReached = false
  for (const candidate of candidates) {
    if (attempts >= 50) break
    const claim = await queue.claim(candidate, hourlyLimit)
    if (claim === 'skip') continue
    if (claim === 'quota') {
      quotaReached = true
      break
    }
    attempts += 1
    let status: 'sent' | 'failed' | 'uncertain'
    try {
      await mailer.sendReminderEmail(claim.email, claim.paymentDate)
      status = 'sent'
    } catch (error) {
      status = isConfirmedMailFailure(error) ? 'failed' : 'uncertain'
    }
    await queue.complete(claim, status)
    if (status === 'sent') sent += 1
    else if (status === 'failed') failed += 1
    else uncertain += 1
  }
  return {
    attempts,
    sent,
    failed,
    uncertain,
    quotaReached,
    stats: await queue.stats(),
  }
}
