# TWC Work Search

Local React/Vite application and Express API for the TWC work-search activity
project.

## Requirements

- Node.js 22.18 or newer
- pnpm

## Start the development servers

```sh
pnpm install
cp .env.example .env.local
# Set DB_PASSWORD in .env.local.
# In Terminal, from the project directory and an interactive Bash shell:
read -r -p "MySQL admin username: " DB_ADMIN_USER
read -r -s -p "MySQL admin password: " DB_ADMIN_PASSWORD
printf '\n'
export DB_ADMIN_USER DB_ADMIN_PASSWORD
pnpm db:setup && pnpm db:bootstrap-owner
unset DB_ADMIN_USER DB_ADMIN_PASSWORD
```

The admin password is entered without echo and is not placed in shell history.
Back up an existing database before setup. `pnpm db:bootstrap-owner` prompts
for the initial owner's email and a hidden password, assigns unowned activities
to that account, and finalizes the ownership constraint. Run the app only after
both commands succeed. Start it with `pnpm dev`.

Vite serves the frontend at <https://127.0.0.1:5174> using the locally trusted
certificate `~/.certs/twc.pem` and private key `~/.certs/twc-key.pem`. Create
and trust a certificate for this address (for example with `mkcert`) before
starting Vite. Keep the private key out of source control.
Set `APP_BASE_URL=https://127.0.0.1:5174` in `.env.local` so authentication
origin checks and email links use HTTPS.

The API listens on `127.0.0.1:3002`; Vite
proxies `/api` requests to Express. `GET /api/health` checks API availability.
All `/api/activities` endpoints require an authenticated session and operate
only on the signed-in account's records. `GET /api/activities?page=1&pageSize=5`
lists activities and returns pagination metadata. Page sizes of 5, 10, 25, 50,
and 100 are supported; the default is 5. `GET /api/activities` defaults to page
1 and page size 5. `POST /api/activities` creates an activity;
`PUT /api/activities/:id` updates an existing activity, and
`DELETE /api/activities/:id` deletes an owned activity. Existing
local database installations need the updated activity-table `DELETE` grant;
after a backup, rerun `pnpm db:setup` with admin credentials, or apply that
grant separately. Grant the equivalent privilege to the production runtime
database user before deploying this feature.
Database setup creates
the `twc` schema and a `twc_app` account with narrowly scoped access to
activity and account tables.
The owner bootstrap does not overwrite an existing account's password or
reassign already-owned activities. Keep the admin credentials out of
`.env.local` and source control.

Authentication uses `APP_BASE_URL` for email links and origin checks. Set
`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and
`SMTP_FROM` in the local ignored environment file before testing email
delivery. SMTP configuration is loaded only when an email is sent.
Public registration is disabled by default; enable it only after the owner
bootstrap and authenticated, owner-scoped activity API are ready.
The UI provides sign-in, session-expiration reauthentication, account creation,
email verification, and password recovery/reset flows.
Each account permits one active browser session. A sign-in from another
browser is rejected until the existing session signs out or expires after
15 minutes of inactivity. Tabs sharing a session cookie share that session;
separate browsers on the same computer count as separate sessions. If older
data contains multiple active sessions, only the oldest remains valid when
that account next signs in or makes an authenticated request.

The local Apache configuration serves <https://twc.local.com> without a port
and proxies to Vite over HTTPS. To use it, set
`APP_BASE_URL=https://twc.local.com` in `.env.local`; the corresponding Vite
origin can be retained in `APP_ALLOWED_ORIGINS` for direct access. Apache is
started manually in this environment; if it is stopped, run
`sudo /opt/local/sbin/apachectl start`.

## Production Node.js startup

The production server serves the Vite build and API from one origin, including
direct loads of `/search`, `/export`, and `/export/print`. Build with
`pnpm build`, then start with `pnpm start` or use `app.js` as the cPanel
startup file. The entry point dynamically imports the ESM server for
compatibility with Passenger's loader. Production requires
`NODE_ENV=production` and uses the hosting platform's `PORT` when available,
falling back to port `3000`; configure
`DB_HOST`, `DB_PORT`, `DB_NAME`,
`DB_USER`, `DB_PASSWORD`, `APP_BASE_URL`, `APP_ALLOWED_ORIGINS`, and SMTP
settings in cPanel's application environment. Keep
`PUBLIC_REGISTRATION_ENABLED=false` until the owner bootstrap and authenticated,
owner-scoped activity API are ready. Keep SMTP credentials in the hosting
provider's secret environment settings. Do not upload `.env.local` or use the
local database setup script on the hosting account.
The optional demo schema foundation has a one-time production migration in
`migrations/20261119_demo_schema.sql`; follow its preconditions and
apply database grants separately. The migration alone does not enable a demo.
The migrations directory is Git-ignored.
The shared demo-start limiter has a separate one-time production migration in
`migrations/20261120_demo_start_rate_limit.sql`. The application database
user needs `SELECT`, `INSERT`, and `DELETE` on `demo_start_attempts`, granted
separately by an administrator. The local setup command creates this table
and grants those permissions.
The demo creation backend copies from `DEMO_TEMPLATE_EMAIL` (initially
`twc@hitsdev.com`) and caps all demo accounts, including those awaiting
cleanup, with `DEMO_ACCOUNT_LIMIT` (initially `10`). Demo activity writes are
capped by `DEMO_ACTIVITY_LIMIT` (initially `20`); the cap includes copied
activities. Configure these values in the private local environment and
later in the production application environment before demo mode is enabled.
An invalid activity limit prevents startup; demo writes fail closed if it is
absent. The shared limiter allows at most 10 attempts per IP in a rolling
15-minute window across workers. It stores HMAC-SHA256 hashes rather than
raw IP addresses; set `DEMO_IP_HASH_SECRET` to the same private, randomly
generated 32-byte base64url value for every worker before enabling demo
starts. Changing that secret resets the effective IP limits. Expired limiter
records are removed in batches when starts are attempted; if there is no
traffic, expired hashes remain until subsequent attempts or future scheduled
maintenance.

Demo mode is disabled by default (`DEMO_ENABLED=false`). When enabled, the
sign-in page offers a temporary demo, with a five-minute inactivity timeout
and a persistent demo banner. Demo users cannot manage an account; sign-out
and expiration clear the tab's export selections and preview. Browser tabs
coordinate demo activity and sign-out when browser storage or broadcast
channels are available; the server remains authoritative. The client
uses the database-reported remaining lifetime, conservatively measured from
the start of the last successful authenticated request. Network delays can
therefore end a demo slightly early without relying on the browser and
database clocks matching.

The demo-start API requires a trusted origin and an `Idempotency-Key`
containing 32 random bytes encoded as unpadded base64url. A successful request
sets a five-minute demo session cookie; reusing a successful key returns a
conflict rather than creating another account. An existing valid session is not
replaced. The key is retained only until the demo account is cleaned up.

The separate one-time production migration
`migrations/20261120_demo_start_idempotency.sql` creates the request
table; an administrator must separately grant the application database user
`SELECT` and `INSERT` on `demo_start_requests`. The local setup command creates
the table and grants those permissions. Test the migration against the actual
production MariaDB version before deployment.

Before enabling demos, verify exactly how Passenger and any proxies provide
client addresses. Set `DEMO_CLIENT_IP_SOURCE=direct` only if the Node socket
address is the real client. For `forwarded`, set `DEMO_TRUSTED_PROXY_IP` to the
exact immediate proxy address and verify that it overwrites or appends the
real client address as the rightmost `X-Forwarded-For` value. Set
`DEMO_CLIENT_IP_VERIFIED=true` in production only after verification. Spoofable
headers or a shared proxy address undermine the limit. Production proxy
behavior has not yet been verified; keep demo mode disabled until that and the
remaining deployment and cleanup work are complete.
The demo cleanup command is implemented but should not be scheduled until
demo creation and the remaining demo phases are complete. On production, use a
separate maintenance database identity, not the web application's database
user. Give that identity `SELECT` and `DELETE` on `account` and
`work_search_activities`, and `SELECT` and `UPDATE` on `demo_instances`.
These are table-wide privileges, so protect the credentials; the command
itself checks both the account kind and demo marker before deleting.

The wrappers in `scripts/cleanup-demo-local.sh` and
`scripts/cleanup-demo-production.sh` call the same guarded cleanup command. Both
require Node 22.18 or newer and an installed application dependency tree.
The local wrapper reads `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`,
`DB_ADMIN_USER`, and `DB_ADMIN_PASSWORD` from `.env.local`. It requires host
`127.0.0.1`, database `twc`, and an administrator distinct from the application
user. Administrator access is intended only for local testing; keep `.env.local`
private and never upload it to production.

For production, create a separate private environment file at
`/home/hoffma12/.config/twc/demo-cleanup.env`, outside public directories.
Restrict the file to the owning user (mode `0600`). Set
`DEMO_CLEANUP_DB_HOST`, `DEMO_CLEANUP_DB_PORT`, `DEMO_CLEANUP_DB_NAME`,
`DEMO_CLEANUP_DB_USER`, and `DEMO_CLEANUP_DB_PASSWORD`, as well as `DB_USER`
(the application database username, used to check that the cleanup user is
separate). These are Node environment files, not shell scripts. Verify the
production host and database before use. Do not put credentials in the
application archive, source control, or cron command.

Provision the production maintenance user and the grants above separately; the
wrappers do not create users or change privileges.

For manual local cleanup:

```sh
bash scripts/cleanup-demo-local.sh
```

For production, copy the production wrapper to a private location on the
hosting account. After deployment readiness and a manual non-production test,
invoke it with `/bin/bash` using its absolute installed path in cPanel cron.
The wrapper uses the production Node and project paths shown in the script;
verify them on the host. Configure cron output and failure monitoring rather
than discarding errors.

The command processes up to 50 ended or expired demos per run and reports the
remaining eligible count. Configure cPanel cron and monitor failures and
backlog before enabling demos; a successful cleanup does not erase backups.
The document-root `.htaccess` should hold only the Passenger directives for
this Node app; leave out any legacy PHP rewrite rules.

### GitHub Actions deployment

The manually dispatched **Deploy to InMotion** workflow deploys the selected
branch's exact commit after lint, tests, and build pass. It never runs database
migrations; apply and verify all required schema changes and grants separately
in phpMyAdmin before deploying code that needs them. MySQL integration tests
requiring an isolated test socket may be skipped on the runner.

The workflow must exist on the default branch and on the selected branch. Push
and merge workflow changes before trying to run it. In GitHub, create a
`production` environment and configure:

- Environment secret `DEPLOY_SSH_KEY`: the dedicated deployment private key.
- Environment variables `DEPLOY_HOST`, `DEPLOY_PORT`, `DEPLOY_USER`,
  `DEPLOY_KNOWN_HOSTS`, and `DEPLOY_INSTALLER_SHA256`. The known-hosts entry must
  contain the independently verified SSH host key, not just its fingerprint.

All branches are allowed by operator decision. Anyone who can push a branch and
run its workflow can potentially use the production SSH credentials. Restrict
repository and environment access accordingly. Rotate a compromised deployment
key by authorizing a replacement on the host, updating the GitHub secret, and
revoking the old key. Verify host-key changes through InMotion before updating
`DEPLOY_KNOWN_HOSTS`; never disable host-key checking.

The installer is Git-ignored and must be maintained separately. Upload the
reviewed `scripts/install-production.sh` to
`/home/hoffma12/twc/scripts/install-production.sh`; the hosting user must own
it and its parent directories, with no group or world write access. Verify its
SHA-256 on both systems and set the approved value in
`DEPLOY_INSTALLER_SHA256`. Update this value only after reviewing and uploading
a changed installer. The workflow invokes the verified installer with Bash;
it does not upload, replace, or run database scripts.

Run the workflow from GitHub's **Actions** tab, choose the source branch, and
review its log and summary. The first run also checks runner-to-host SSH
connectivity. Deployments update files in place and may briefly interrupt the
site or mix versions. Old hashed frontend assets are retained for open tabs
and require periodic, careful housekeeping. The workflow checks both site
origins and a startup-captured commit identifier after requesting a Passenger
restart. Also check sign-in in a browser. The restart mechanism has not yet
been verified by an actual workflow deployment.

The workflow saves private backups under `/home/hoffma12/.twc-deploy/backups`
and uses `/home/hoffma12/.twc-deploy/deployment.lock`; manual deployments must
take the same lock, for example with `flock -n` around the entire operation.
GitHub permits only limited pending runs, which can be replaced; the concurrency
group is not a FIFO queue. Backups are retained until an operator reviews and
removes specific old backup directories; monitor account disk quota.

On failure the workflow attempts to restore changed files and reinstall the
previous dependencies, then restart and verify the previous release. Recovery
is not guaranteed. If `.twc-deploy/in-progress.json` remains, further
deployments stop. Before recovery, ensure no interrupted installer is still
running and acquire the shared lock in a server terminal:

```sh
flock -n "$HOME/.twc-deploy/deployment.lock" bash
```

If lock acquisition fails, do not proceed. In the locked shell, inspect
`"$HOME/.twc-deploy/in-progress.json"` and the
referenced private backup. For each recorded `affected` path, restore the file
from `backup/files/` if it is in `existed`; otherwise remove only that
specifically recorded newly created file after confirming it is safe to do so.
Restore `.twc-release` and the deployment manifest to the recorded
`previous_release` and `previous_manifest` states, respecting
`manifest_existed`: remove the release marker if `previous_release` is null,
and remove `.twc-deploy/manifest.json` if `manifest_existed` is false. Verify
the installer hash again, run it against the restored lockfile with
`/bin/bash /home/hoffma12/twc/scripts/install-production.sh`, restart Passenger,
and check both site origins and sign-in. If the
previous release identifier exists, verify `/api/release` matches it. The first
deployment's previous version has no identifier and cannot be identity-verified
automatically. Remove the journal only after recovery is complete, then exit
the locked shell; retain the backup until it is no longer needed.

Do not delete unknown files or restore database backups as part of this
procedure. A separate hosting environment was not used to test promotion,
restart, or rollback.

## Reminder job operations

Production cron jobs were enabled by the operator after dry runs and a
designated-recipient SMTP test. Database concurrency and production MariaDB
compatibility remain unverified. The Phase 1 migration remains manual; no
additional schema change is required by these jobs.

A local designated-recipient SMTP smoke test was accepted and its receipt
confirmed, as was a production SMTP smoke test. Database concurrency remains
unverified; the user declined isolated database testing for now.

For a manual local check, `scripts/reminder-local.sh` uses the existing
`.env.local` database and SMTP settings. It only permits host `127.0.0.1`
and database `twc`, and uses `DB_ADMIN_USER` and `DB_ADMIN_PASSWORD` for a
local administrator distinct from `DB_USER`. Set `REMINDER_HOURLY_LIMIT` in
`.env.local` to a safe value from 1 to 200, accounting for other domain email.
Do not put credentials in the script or commands.

Start with read-only checks:

```sh
/bin/bash scripts/reminder-local.sh schedule --dry-run
/bin/bash scripts/reminder-local.sh process --dry-run
```

To run the actual jobs manually, omit `--dry-run` and run `schedule` before
`process`. Scheduling creates due queue entries; processing changes queue and
attempt records and can send real emails to **any eligible account in the local
database**. Verify the intended recipients first. Both jobs honor the normal
dates and cutoff; a manual run does not force a reminder to be due. These
checks do not validate concurrent workers or production MariaDB.

The tracked runtime entry point is `server/reminderCommand.ts`. The release
builder includes tracked non-test TypeScript files in `server/`; ensure the
new job files are committed before building a release. The wrapper
`scripts/reminder-production.sh` and the migration and plan are Git-ignored:
review and transfer them separately to private locations. Check the wrapper's
project directory, private configuration path, and Node executable against the
actual server; verify Node supports `--experimental-strip-types` and the
installed production dependencies. Run wrappers with `/bin/bash`; they must
not be placed in a publicly served directory.

Use a private, owner-readable environment file at the wrapper's configured path.
It must provide `REMINDER_DB_HOST`, `REMINDER_DB_PORT`, `REMINDER_DB_NAME`,
`REMINDER_DB_USER`, `REMINDER_DB_PASSWORD`, `REMINDER_HOURLY_LIMIT`, `SMTP_HOST`,
`SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, and
`APP_BASE_URL`. Set `DB_USER` to the web runtime user so the job can check that
the reminder user is different. Supply credentials through that private file,
not command lines, scripts, or logs. `REMINDER_HOURLY_LIMIT` is required and
must be 1–200; all workers must use the same safe value. Other account and
domain email shares the provider's limit, so determine and use a lower value
when necessary. This limit does not cap those other messages.

After confirming the database and exact job-user host, an administrator must
review and apply equivalent grants manually; replace both placeholders and
verify least privileges and `SELECT ... FOR UPDATE` compatibility with the
actual MySQL/MariaDB version:

```sql
GRANT SELECT, UPDATE ON `database_name`.`account` TO 'job_user'@'job_host';
GRANT SELECT, UPDATE ON `database_name`.`reminder_schedules` TO 'job_user'@'job_host';
GRANT SELECT, INSERT, UPDATE ON `database_name`.`reminder_occurrences` TO 'job_user'@'job_host';
GRANT SELECT, INSERT ON `database_name`.`reminder_send_attempts` TO 'job_user'@'job_host';
GRANT SELECT, UPDATE ON `database_name`.`reminder_quota_lock` TO 'job_user'@'job_host';
```

The account and schedule updates above allow row locking and are broader than
the operations the job performs; restrict them further only after verifying
column-level privileges on the target server. The web runtime also needs the
Phase 1 reminder-table grants to clear schedules when accounts are deactivated.
Deactivation clears the reminder date; after restoration a user must set it
again. Neither job changes an account's reminder date.

After the outstanding verification and approval, use the reviewed private
wrapper with `schedule --dry-run` and `process --dry-run` first. Dry runs only
read data and report aggregate counts; the scheduler reports prospective new
occurrences and the processor reports current queue and quota counts. For live
operation, use `schedule --quiet` daily at 12:01 a.m. Central and
`process --quiet` every 15 minutes. Quiet scheduler runs produce no routine
output; quiet processor runs output a summary when at least one reminder is
accepted by SMTP or an alert requires attention. Errors still produce output
and a nonzero exit. Unresolved failures or uncertain deliveries continue to
produce alerts on later runs. Manual commands without `--quiet` and all dry
runs continue to output summaries. Only use cron expressions
`1 0 * * *` and `*/15 * * * *` after
confirming the scheduler's time zone follows Central daylight-saving changes.
Do not assume `TZ` inside a command changes when cron schedules it. Otherwise
use a separately verified DST-aware scheduler.

Capture stdout and stderr in private, access-controlled, rotated logs and alert
on nonzero exits, missed runs, growing pending/overdue or expired counts,
quota saturation, confirmed failures, and uncertain outcomes. JSON output
includes completion time and aggregate counts, without recipient addresses;
monitor the most recent successful run of each job; quiet mode requires an
external heartbeat to detect missed or silently successful runs. Failure and uncertainty
produce nonzero exits; recovered expired claims become uncertain and are never
automatically retried. Investigate uncertain deliveries before any manual
resolution: SMTP acceptance is not proof of inbox delivery. Stop both cron
jobs and confirm workers have stopped before repairing a claim. Only a
confirmed failure may be retried, and only while its catch-up window remains
open. Once SMTP submission begins, a concurrent schedule change or
deactivation cannot guarantee cancellation.

Keep attempt records for at least 60 minutes and preserve unresolved
occurrences. Agree on a longer retention period and a reviewed, manual cleanup
procedure before removing older records. Stopping reminders requires disabling
both cron jobs, not deleting queue or attempt data.

An optional isolated integration suite uses `REMINDER_TEST_SOCKET` and requires
an already-created, **empty** `twc_reminder_jobs_test` database. It creates
test tables and fake accounts in that database and leaves them in place; do
not point it at an existing or production database. The regular test run skips
this suite when the socket is not configured.

## Pages

The reminder scheduling backend requires the manual migration in
`migrations/20261214_reminder_schema.sql` before this version is used.
The user must select and back up the intended database, review the SQL and
grants, and apply them manually; `pnpm db:setup` does not apply the reminder
migration. Without it, account details and reminder settings are unavailable.
Manage Account can save or clear a reminder date. Production reminder jobs are
enabled, but concurrency and MariaDB compatibility remain unverified.
The migrations directory is Git-ignored and must be transferred deliberately.

- `/` — welcome dashboard with links to Enter and Search.
- `/enter` — responsive work-search activity form with calendar date inputs,
  Job Source selection (LinkedIn, Indeed, or Other), a Job Source URL field
  for Other, state selection, phone mask, Clear, and Submit actions.
- `/search` — responsive, paginated list of all activities with selectable
  page sizes (10, 25, 50, or 100; default 10), a read-only details modal, and an edit
  modal for each record with the same Job Source controls, and a delete action
  with confirmation. Existing unrecognized Job Source values are shown as
  Other when editing; saving LinkedIn or Indeed clears the Job Source URL.
  The **Rejection received** checkbox saves immediately; new activities start
  unchecked. Existing Start Date values remain stored but are no longer shown
  or changed by the activity form.
- `/export` — paginated activity selection with the same page sizes and default,
  cross-page checkboxes, a 10-activity selection limit, selected-record removal,
  and a print preview.
- `/export/print` — full details for selected records with browser print and
  Save as PDF instructions; each activity starts on a separate printed page.

The form submits to the local API and retains its values after both successful
and unsuccessful saves. TWC uses Vite port `5174` and Express port `3002`;
Hypori uses separate ports `5173` and `3001` so both projects can run at once.

Existing databases must be migrated manually before running this version:
`work_search_activities.hiring_result` must be a non-null `TINYINT(1)` with
default `0` and a check constraint allowing only `0` and `1`. Back up first;
repurposing the old enum discards its Hired/Not Hired values. Stop old
application processes during the schema and application cutover. The local
setup command checks the column and does not perform this destructive
conversion automatically. Production migration and deployment require
separate approval.

## Checks

```sh
pnpm lint
pnpm test
pnpm build
```
