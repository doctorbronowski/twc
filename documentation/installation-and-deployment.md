# Installation and deployment

This guide explains how to install, configure, run, verify, and deploy the TWC Work Search Activity application. Local development and the configured InMotion/Passenger production workflow are distinct. A fresh clone does not include all the database and operator artifacts required for complete setup.

## Contents

- [Requirements](#requirements)
- [Local development](#local-development)
- [Database preparation and setup limitations](#database-preparation-and-setup-limitations)
- [Environment configuration reference](#environment-configuration-reference)
- [Production deployment](#production-deployment)
- [Reminder and demo cleanup jobs](#reminder-and-demo-cleanup-jobs)
- [Troubleshooting](#troubleshooting)
- [Production security checklist](#production-security-checklist)

## Requirements

| Requirement | Version or detail |
| --- | --- |
| Node.js | 22, as configured by the deployment workflow. The package manifest does not declare an engine range. |
| pnpm | 12.16.1, the version used by deployment. |
| MySQL | Required for the application. The repository does not declare a supported server/version range; verify the target version against the schema and SQL before applying changes. |
| SMTP | Required for email verification, password reset, email change, and reminder delivery; it is not needed to build the client. |
| Python 3 | Needed for deployment-helper tests and scripts; not required for normal application development. |
| Local HTTPS certificate | Vite reads `~/.certs/twc.pem` and `~/.certs/twc-key.pem` whenever it starts its development server. |

## Local development

### 1. Clone the repository and install dependencies

With Node.js 22 and Corepack installed, clone the project and install its lockfile-pinned dependencies:

```sh
git clone https://github.com/doctorbronowski/twc.git
cd twc
corepack pnpm@12.16.1 install --frozen-lockfile
```

Use the same pnpm version (12.16.1) as the deployment workflow.

### 2. Configure the local environment and HTTPS

Create `.env.local` from [`.env.example`](../.env.example) and supply your MySQL connection and runtime credentials. Set both local origin values to include the Vite development port:

```dotenv
APP_BASE_URL=https://twc.local.com:5174
APP_ALLOWED_ORIGINS=https://twc.local.com:5174
```

The origin in the example file omits the development port; mutation requests require an exact match. Consult the [environment configuration reference](#environment-configuration-reference) for additional values. The `.env.local` file is Git-ignored; do not commit credentials.

Vite binds to `127.0.0.1:5174`, accepts the host `twc.local.com`, and proxies `/api` to `http://127.0.0.1:3002`. Before starting the client:

- Ensure `twc.local.com` resolves to the local machine.
- Provide a certificate and key at `~/.certs/twc.pem` and `~/.certs/twc-key.pem`.
- Ensure the certificate is valid for that hostname and trusted on the development machine.

Certificate generation and installation tooling are not included in the repository.

### 3. Prepare MySQL and an account

The API needs an existing compatible schema, runtime user, and database credentials. Follow [Database preparation and setup limitations](#database-preparation-and-setup-limitations) before running database setup, migrations, or the owner-bootstrap command.

**A fresh clone cannot complete this step without separately supplied database artifacts and an administrator-reviewed setup sequence.** For an existing compatible environment, proceed only after verifying the schema and runtime credentials.

### 4. Start the client and API

```sh
pnpm dev
```

The command runs Express and Vite concurrently. Open `https://twc.local.com:5174`; the browser displays the application sign-in screen when there is no active session.

Check that the API responds through Vite:

```sh
curl --fail https://twc.local.com:5174/api/health
```

Expected response:

```json
{ "status": "ok" }
```

Then verify database-backed behavior using a usable, email-verified test account or a configured demo: sign in or start the demo, open the activity list, and confirm that the expected test records load. Process health alone does not establish database or SMTP readiness.

### 5. Run development checks

```sh
pnpm run lint
pnpm test
pnpm run build
```

The lint script runs Biome checks. The test script runs Node's built-in test runner over `server/*.test.ts`; some database-backed integration tests depend on separately configured local socket variables and may not run in a default environment. The build runs TypeScript project checks and `vite build`, producing the client bundle in `dist/`.

For additional developer commands, see [Developer workflows](../README.md#developer-workflows).

## Database preparation and setup limitations

### Fresh database bootstrap

> **Important:** The current repository does not define a complete, verified fresh-schema bootstrap sequence. Do not run `pnpm db:setup` or apply local migrations blindly to a new or production database.

The setup command is intended to create or update the `twc` database, establish the runtime user `twc_app@127.0.0.1`, and apply grants. It requires `DB_ADMIN_USER`, `DB_ADMIN_PASSWORD`, `DB_PASSWORD`, and database connection settings.

The schema currently has an ordering dependency:

1. `server/setupDatabase.ts` creates core account and activity tables, including `account.reminder_date`, then checks for `reminder_schedules`, `reminder_occurrences`, `reminder_send_attempts`, and `reminder_quota_lock`.
2. The Git-ignored manual migration `migrations/20261214_reminder_schema.sql` creates the reminder tables, but expects an existing `account` table without `reminder_date` because it adds that column itself.
3. Running setup first therefore fails the reminder-schema check; applying the reminder migration first assumes the base account table already exists and can create a duplicate-column conflict when the operations are combined without reviewing schema state.

The `migrations/` directory contains manual SQL for demo schema, rate limiting, idempotency, and reminder tables. It is not an automated migration framework. Because the directory is Git-ignored, these files are absent from a fresh clone and the deployment archive. Obtain the intended SQL from the project operator and review the target schema and operation order with a database administrator. Do not repeatedly rerun failed DDL or improvise a repair.

Once a compatible schema has been prepared and the administrator has approved setup for that database, the intended setup command is:

```sh
pnpm db:setup
```

Verify that the required tables, columns, indexes, constraints, runtime user, and grants are present after the reviewed operation.

### Provision an initial owner

For existing unassigned activity records, the owner-bootstrap command can associate them with an initial owner account:

```sh
pnpm db:bootstrap-owner
```

It prompts for the owner's email and, when creating a new account, a hidden password. It does not generate or send a verification token. Normal sign-in requires a verified email, so an administrator must establish the approved account-verification procedure before this account can be used. Do not expose or manually share the password.

### Apply a manual migration

Database changes are not performed by the deployment workflow. Before applying a manual migration:

1. Confirm the selected database and its actual schema state.
2. Take and verify a restorable backup. MySQL DDL may implicitly commit.
3. Read the intended migration's preconditions and confirm each one is satisfied.
4. Apply only the reviewed operation to the intended database.
5. Verify the resulting schema, indexes, constraints, and grants before enabling dependent features.

If DDL fails, stop and inspect the resulting schema. Do not rerun the operation or restore over later writes without a reviewed recovery plan.

## Environment configuration reference

Values below are sourced from `.env.example` and the server/job configuration. Required values depend on which operation is enabled. `.env.example` contains development examples; replace all placeholders before use.

### Application and database

| Variable | Required | Default / accepted values | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | For production behavior | Set to `production` in production. | Enables production port behavior and `Secure` session cookies; production also requires HTTPS `APP_BASE_URL`. |
| `PORT` | Production runtime | `3000` if unset. | Production Express listener port. |
| `API_HOST` | Local development | `127.0.0.1` if unset; ignored in production. | Local API bind address. |
| `API_PORT` | Local development | `3002` if unset. | Local API listener port. |
| `APP_BASE_URL` | Always | HTTP(S) origin with no path, query, credentials, or fragment; HTTPS in production. | Required application origin and base for email links. |
| `APP_ALLOWED_ORIGINS` | Optional | Comma-separated HTTP(S) origins; defaults to `APP_BASE_URL` only. | Additional exact origins accepted for mutation requests. |
| `DB_HOST` | Database connection | `127.0.0.1` | MySQL hostname. |
| `DB_PORT` | Database connection | `3306`; integer 1–65535. | MySQL port. |
| `DB_NAME` | Database connection | `twc` | Database name. The setup and owner-bootstrap scripts only manage `twc`. |
| `DB_USER` | API runtime | No default. | Application database user. |
| `DB_PASSWORD` | API runtime | No default. | Application database password. |
| `DB_ADMIN_USER` | `db:setup`, `db:bootstrap-owner` | No default. | Administrative MySQL user used by setup/bootstrap commands. Do not use as the web runtime user. |
| `DB_ADMIN_PASSWORD` | `db:setup`, `db:bootstrap-owner` | No default. | Administrative MySQL password. |
| `PUBLIC_REGISTRATION_ENABLED` | Optional | `false`; only the literal `true` enables registration. | Controls the public registration endpoint. |

### SMTP and email

| Variable | Required | Accepted values | Purpose |
| --- | --- | --- | --- |
| `SMTP_HOST` | When email is first sent | SMTP server hostname. | SMTP transport host. |
| `SMTP_PORT` | When email is first sent | Integer 1–65535; `.env.example` uses `587`. | SMTP transport port. |
| `SMTP_SECURE` | When email is first sent | Literal `true` or `false`. | Nodemailer TLS mode. |
| `SMTP_USER` | When email is first sent | No default. | SMTP authentication username. |
| `SMTP_PASSWORD` | When email is first sent | No default. | SMTP authentication password. |
| `SMTP_FROM` | When email is first sent | No default. | Sender address. |

Mail configuration is loaded lazily when the mail adapter is first used. A successful process start therefore does not prove that SMTP is configured or reachable.

### Optional demo configuration

Set `DEMO_ENABLED=true` only after confirming the database schema, sample data, proxy path, and rate-limiting requirements. Demo startup fails when its required settings are missing or invalid.

| Variable | Required when enabled | Purpose |
| --- | --- | --- |
| `DEMO_ENABLED` | Yes | Literal `true` enables demo endpoints; `false` or unset disables them. Other values are rejected. |
| `DEMO_TEMPLATE_EMAIL` | Yes | Email for a verified, active regular account whose activities are copied into each demo. The `.env.example` value is only an example and must be replaced with a suitable account. |
| `DEMO_ACCOUNT_LIMIT` | Yes | Positive maximum number of demo accounts. |
| `DEMO_ACTIVITY_LIMIT` | Yes | Positive maximum number of activities in one demo; also limits the template activity count. |
| `DEMO_IP_HASH_SECRET` | Yes | Canonical base64url value encoding 32 random bytes; used to hash client IPs for demo-start rate limiting. |
| `DEMO_CLIENT_IP_SOURCE` | Yes | `direct` or `forwarded`, selected only after verifying the actual network/proxy path. |
| `DEMO_CLIENT_IP_VERIFIED` | Production only | Must be `true` after verifying how the client IP is obtained. |
| `DEMO_TRUSTED_PROXY_IP` | If source is `forwarded` | Exact verified proxy IP. Forwarded headers are not trusted from other peers. |

Do not enable forwarded-IP handling based on an assumed proxy address. Demo-start behavior depends on the network edge forwarding headers as expected by `server/demoClientIp.ts`.

### Optional scheduled-job configuration

Reminder and demo-cleanup commands use separate database credentials. Local wrappers, when present in a working copy, read `.env.local` and map the administrator database credentials to their job connection. The production wrappers read separate files at `$HOME/.config/twc/reminder-jobs.env` and `$HOME/.config/twc/demo-cleanup.env`. Resolve `$HOME` to the deployment account’s home directory; these files are specific to the configured host. The wrapper files themselves are Git-ignored.

| Variable | Required for | Purpose |
| --- | --- | --- |
| `REMINDER_DB_HOST`, `REMINDER_DB_PORT`, `REMINDER_DB_NAME`, `REMINDER_DB_USER`, `REMINDER_DB_PASSWORD` | Reminder commands | Dedicated database connection. The job rejects the same username as `DB_USER`. |
| `REMINDER_HOURLY_LIMIT` | Reminder commands | Positive integer from 1 to 200 limiting reserved sends per hour. |
| `DEMO_CLEANUP_DB_HOST`, `DEMO_CLEANUP_DB_PORT`, `DEMO_CLEANUP_DB_NAME`, `DEMO_CLEANUP_DB_USER`, `DEMO_CLEANUP_DB_PASSWORD` | Demo cleanup | Dedicated database connection. The job rejects the same username as `DB_USER`. |

The `.env.example` does not provide all job-specific variables. Configure them in a protected environment-specific file; do not reuse the API user or expose credentials.

## Production deployment

### Deployment architecture

The checked-in deployment workflow is [`.github/workflows/deploy-inmotion.yml`](../.github/workflows/deploy-inmotion.yml). It targets the configured InMotion/Linux Node.js 22 virtual environment and Passenger application. This is a host-specific workflow, not a general hosting recipe.

The workflow is manually triggered (`workflow_dispatch`) for a selected branch; tags are rejected. It performs lint, tests, a build, and the remote-deployment helper test; builds a release archive; and transfers it over SSH with strict host-key checking.

```mermaid
flowchart LR
    A["Manual GitHub Actions run"] --> B["Lint, test, build"]
    B --> C["Create release archive"]
    C -->|Pinned-host-key SSH| D["Remote install"]
    D --> E["Restart Passenger"]
    E --> F["Check health and release"]
    F -->|Failure| G["Attempt rollback"]
```

The remote installer runs a production-only frozen pnpm install. The checked-in remote helper manages release files, records the commit identifier, restarts Passenger through the pre-existing `tmp/restart.txt` marker, verifies `/api/health` and `/api/release` at both configured production origins, and attempts rollback on failure.

The workflow does not apply database migrations or provision the hosting account, database, SMTP, environment file, or job scheduler.

### Required GitHub deployment configuration

The workflow binds to the GitHub `production` environment and expects:

| GitHub setting | Kind | How the workflow uses it |
| --- | --- | --- |
| `DEPLOY_SSH_KEY` | Secret | SSH private key. |
| `DEPLOY_KNOWN_HOSTS` | Variable | Pinned SSH host key; strict host-key checking is enabled. |
| `DEPLOY_HOST` | Variable | Remote hostname. |
| `DEPLOY_PORT` | Variable | SSH port from 1 to 65535. |
| `DEPLOY_USER` | Variable | Remote SSH account. |
| `DEPLOY_INSTALLER_SHA256` | Variable | Approved SHA-256 digest of the remote production installer. |

Set these only after verifying the target environment and installer. Never place secret values in documentation, source, workflow logs, or command-line examples.

### Deploy a release

Before starting a deployment:

- Verify that production has a restorable backup and a schema compatible with the release. Apply any reviewed migration separately.
- Confirm the production environment variables, database grants, SMTP, Passenger application configuration, and pre-existing `tmp/restart.txt`.
- Set `NODE_ENV=production` in the application runtime. Startup requires `DB_USER`, `DB_PASSWORD`, and an HTTPS `APP_BASE_URL`.
- Verify the GitHub `production` environment settings and remote installer digest.
- Confirm the operator responsible for database backups and migrations, production environment and SMTP configuration, and recurring jobs.

1. Open **Actions** in the GitHub repository.
2. Select **Deploy to InMotion** and manually run the workflow for the intended branch.
3. Review the run summary: commit, archive digest, manual-migration notice, and health-check results. The expected outcome is a successful workflow run and deployment of the intended commit.

### Verify the release

Use the configured HTTPS origin. For the public demo deployment, for example:

```sh
APP_ORIGIN='https://hitsdev.com'
curl --fail "${APP_ORIGIN}/api/health"
curl --fail "${APP_ORIGIN}/api/release"
```

The health endpoint should return `{"status":"ok"}`. The release endpoint should report the expected 40-character commit identifier for a release with a valid `.twc-release` file. Compare it with the workflow's intended commit; the workflow checks both configured production origins.

Finally, verify application behavior with an authorized test account or the demo: load the activity list, review a sample record, and open the print preview. Test email-dependent functionality separately in an appropriate test environment. Use the [troubleshooting section](#troubleshooting) if deployment verification fails.

## Reminder and demo cleanup jobs

These optional command-line jobs are separate from the web application. They require their own database credentials and host scheduling. See [job environment variables](#optional-scheduled-job-configuration).

### Reminder jobs

Reminder processing is implemented in `server/reminderCommand.ts`. Local wrappers are named `scripts/reminder-local.sh` and `scripts/reminder-production.sh`; demo cleanup wrappers are named `scripts/cleanup-demo-local.sh` and `scripts/cleanup-demo-production.sh`. The `scripts/` directory is Git-ignored, so these local files are not included in a fresh clone or the production release archive. Any wrapper used on a host must be separately reviewed, supplied, and verified there.

```sh
scripts/reminder-local.sh schedule --dry-run
scripts/reminder-local.sh process --dry-run
```

After the job credentials and wrappers have been supplied in the configured production environment, verify there with a dry run:

```sh
scripts/reminder-production.sh schedule --dry-run
scripts/reminder-production.sh process --dry-run
```

Both modes accept `--dry-run`; either can also accept `--quiet`. A scheduling dry run reports the due-account/occurrence counts without inserting occurrences. A processing dry run reports queue statistics without sending email. Processing uses Central calendar dates, allows a reminder on its due date or the following day, and expires older pending or confirmed-failed occurrences. See [Schedule and monitor reminders](#schedule-and-monitor-reminders) for retry and monitoring requirements.

The scheduling job creates occurrences for the current Central calendar date and, when still eligible, the preceding date. It does not create occurrences older than that one-day catch-up window. Only active, verified regular accounts are eligible. See [reminder date behavior](api-reference.md#reminder-date-behavior) for the user-facing schedule and cutoff semantics.

### Schedule and monitor reminders

The intended operating cadence is a scheduling run daily at 12:01 a.m. Central and a queue-processing run every 15 minutes. The repository does not install a cron entry or otherwise enforce those intervals, and it cannot establish whether a host already has jobs configured. Check the host before adding or changing schedules. For cPanel, `1 0 * * *` and `*/15 * * * *` express those intervals only if the cron scheduler's time zone is confirmed as Central and handles daylight-saving changes as expected. Verify the host behavior before enabling either job.

The processor makes at most 50 send attempts per run. Set `REMINDER_HOURLY_LIMIT` to an integer from 1 to 200 for the shared rolling 60-minute reminder quota across workers and retries; this counts retries and uncertain attempts as well. These are reminder-only limits and do not account for other mail sent by the domain. Verify the provider's actual shared sending allowance and other email traffic before choosing a value. `--quiet` can suppress idle-run output, so use an independent heartbeat or equivalent monitoring to detect missed runs. Configure database permissions, alert handling, and a way to stop the jobs before enabling delivery.

Confirmed SMTP failures may be retried within the allowed window. An uncertain SMTP outcome is not automatically retried; it requires operator review. SMTP acceptance does not prove inbox delivery. The subject is `TWC payment submission reminder`, and the message contains the scheduled payment date and a link to the TWC payment-request site.

### Demo cleanup

Demo cleanup is implemented in `server/demoCleanupCommand.ts`. Each invocation removes at most 50 eligible expired demo accounts, reports any remaining backlog, and uses a database lock to prevent concurrent cleanup runs. The wrappers run the cleanup but do not schedule it; arrange and monitor a scheduler separately. Production credentials must use a separate user from `DB_USER`.

## Troubleshooting

| Symptom | Checks |
| --- | --- |
| Vite fails before starting | Check that `~/.certs/twc.pem` and `~/.certs/twc-key.pem` are readable and that the certificate is valid for `twc.local.com`. |
| Browser cannot load the site | Confirm Vite is listening on `127.0.0.1:5174`, the host resolves locally, and the browser trusts the certificate. |
| API cannot start | Check database connectivity and `DB_USER`/`DB_PASSWORD`; confirm a valid `APP_BASE_URL`, `DB_PORT`, schema, and (in production) `PORT`. |
| `pnpm db:setup` reports missing reminder tables | The setup script requires those tables. Stop and follow [fresh database bootstrap](#fresh-database-bootstrap) before continuing. |
| Login fails for a newly bootstrapped account | Sign-in requires a verified email. The owner-bootstrap command does not create or send a verification token; follow [Provision an initial owner](#provision-an-initial-owner). |
| State-changing request returns `403` | Send an `Origin` matching `APP_BASE_URL` or an entry in `APP_ALLOWED_ORIGINS`. `Referer` alone is not accepted. |
| Email action fails | Check all `SMTP_*` values and `APP_BASE_URL`; verify outbound SMTP access and sender configuration. Check SMTP independently of API process health. |
| Reminder job fails configuration checks | Verify the separate `REMINDER_DB_*` credentials, required `REMINDER_HOURLY_LIMIT`, schema, and SMTP settings for processing. |
| Demo start returns unavailable | Check demo flags and required values, template account eligibility/activity count, schema, rate limits, and production client-IP/proxy verification. |
| Production deployment does not complete | Review workflow and remote helper output, pinned host configuration, installer digest, Passenger restart marker, available disk space, current release health, and recovery journal. Do not manually delete deployment recovery files without inspecting them. |

## Production security checklist

- Use HTTPS and set `NODE_ENV=production`.
- Store database and SMTP credentials in protected runtime configuration, not in the repository.
- Use a least-privilege API database user and separate users for reminder and cleanup jobs.
- Back up and review the database before manual DDL.
- Keep registration and demo access disabled unless they have been explicitly configured and reviewed.
- If enabling demos, verify the production proxy/client-IP path before setting `DEMO_CLIENT_IP_VERIFIED=true`.
- Restrict SSH deployment access and retain strict host-key checking.
- Set up monitoring and scheduling for reminder delivery and demo cleanup separately; neither scheduler is provisioned by this repository.
