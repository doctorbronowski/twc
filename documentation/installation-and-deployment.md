# Installation and deployment

This guide documents the workflows present in the repository. It distinguishes local development from the configured production deployment and identifies database and account-provisioning steps that the codebase does not establish safely.

## Requirements

| Requirement             | Version or detail                                                                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js                 | 22, as configured by the deployment workflow. The package manifest does not declare an engine range.                                                                          |
| pnpm                    | 12.16.1, the version used by deployment.                                                                                                                                      |
| MySQL                   | Required for the application. The repository does not declare a supported server/version range; verify the target version against the schema and SQL before applying changes. |
| SMTP                    | Required for email verification, password reset, email change, and reminder delivery; it is not needed to build the client.                                                   |
| Python 3                | Needed for deployment-helper tests and scripts; not required for normal application development.                                                                              |
| Local HTTPS certificate | Vite reads `~/.certs/twc.pem` and `~/.certs/twc-key.pem` whenever it starts its development server.                                                                           |

## Local development

### 1. Get the code and install dependencies

Clone the repository, enter its root, and install the lockfile-pinned packages:

```sh
corepack pnpm@12.16.1 install --frozen-lockfile
```

The deployment workflow uses Node.js 22 and this pnpm version. The package manifest also exposes `pnpm dev`, `pnpm test`, `pnpm run lint`, and `pnpm run build`.

### 2. Configure local environment

Create `.env.local` using [`.env.example`](../.env.example) as a reference. `.env.local` is ignored by Git. Fill in the required database settings and configure the local origin exactly, including Vite's port: `APP_BASE_URL=https://twc.local.com:5174` and `APP_ALLOWED_ORIGINS=https://twc.local.com:5174`. The sample origin in `.env.example` does not include Vite's development port, so it must be adjusted for local mutation requests. Never commit passwords, tokens, private keys, or other credentials.

The local Vite server is fixed to `127.0.0.1:5174`, accepts the host `twc.local.com`, serves HTTPS using the two certificate files above, and proxies `/api` to `http://127.0.0.1:3002`. Ensure `twc.local.com` resolves to the local machine and the certificate is trusted. The repository does not include instructions or tooling to generate or install that certificate.

### 3. Provision and verify MySQL

The API needs a database schema and runtime account. `pnpm db:setup` is intended to create or update the `twc` database, create the runtime user `twc_app@127.0.0.1`, and apply grants. It requires `DB_ADMIN_USER`, `DB_ADMIN_PASSWORD`, `DB_PASSWORD`, and database connection settings.

**Stop before using this command on a new or production database. The repository does not currently define a complete, verified fresh-schema sequence:**

- `server/setupDatabase.ts` creates the core activity/account tables, including `account.reminder_date`, then requires the `reminder_schedules`, `reminder_occurrences`, `reminder_send_attempts`, and `reminder_quota_lock` tables to exist.
- The local, Git-ignored file `migrations/20261214_reminder_schema.sql` creates those tables but assumes an existing `account` table without `reminder_date` (it adds that column itself). This file is not present in a normal clone or deployment archive; obtain and review the intended migration separately.
- Consequently, running the setup script first fails its reminder-schema check, while blindly applying the reminder migration first assumes a base table exists and may duplicate the reminder column after setup.

Do not run either operation repeatedly or improvise a database repair. A database administrator must establish and review the correct sequence for the target schema before setup can be considered reproducible. DDL may implicitly commit; take a verified backup and check the reviewed migration's preconditions before applying it.

Once the required schema is prepared, run:

```sh
pnpm db:setup
```

For existing unassigned activity rows, `pnpm db:bootstrap-owner` can associate them with an initial owner account. It prompts interactively for the owner email and, when creating a new account, a hidden password. It does not itself generate or send an email-verification token. Since normal sign-in requires a verified email, the owner-account verification procedure also requires administrator confirmation. Do not expose or manually share the account password.

### 4. Start and verify the application

After the schema, credentials, local hostname, and certificate are ready:

```sh
pnpm dev
```

The command runs the API and client concurrently. Open `https://twc.local.com:5174`; API requests pass through Vite's `/api` proxy. To check that the API process responds:

```sh
curl --fail https://twc.local.com:5174/api/health
```

Expected response:

```json
{ "status": "ok" }
```

This endpoint confirms that the API responds; it does not verify database queries, SMTP, or a successful user login.

### 5. Run checks

```sh
pnpm run lint
pnpm test
pnpm run build
```

The test script runs Node's built-in test runner over `server/*.test.ts`. Some database-backed integration tests depend on separately configured local socket variables and may not run in a default environment. The build runs TypeScript project checks and `vite build`, producing `dist/`.

## Environment configuration reference

Values below are sourced from `.env.example` and the server/job configuration. Required values depend on which operation is enabled. `.env.example` contains development examples; replace all placeholders before use.

### Application and database

| Variable                      | Required                         | Default / accepted values                                                          | Purpose                                                                                                       |
| ----------------------------- | -------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                    | For production behavior          | Set to `production` in production.                                                 | Enables production port behavior and `Secure` session cookies; production also requires HTTPS `APP_BASE_URL`. |
| `PORT`                        | Production runtime               | `3000` if unset.                                                                   | Production Express listener port.                                                                             |
| `API_HOST`                    | Local development                | `127.0.0.1` if unset; ignored in production.                                       | Local API bind address.                                                                                       |
| `API_PORT`                    | Local development                | `3002` if unset.                                                                   | Local API listener port.                                                                                      |
| `APP_BASE_URL`                | Always                           | HTTP(S) origin with no path, query, credentials, or fragment; HTTPS in production. | Required application origin and base for email links.                                                         |
| `APP_ALLOWED_ORIGINS`         | Optional                         | Comma-separated HTTP(S) origins; defaults to `APP_BASE_URL` only.                  | Additional exact origins accepted for mutation requests.                                                      |
| `DB_HOST`                     | Database connection              | `127.0.0.1`                                                                        | MySQL hostname.                                                                                               |
| `DB_PORT`                     | Database connection              | `3306`; integer 1–65535.                                                           | MySQL port.                                                                                                   |
| `DB_NAME`                     | Database connection              | `twc`                                                                              | Database name. The setup and owner-bootstrap scripts only manage `twc`.                                       |
| `DB_USER`                     | API runtime                      | No default.                                                                        | Application database user.                                                                                    |
| `DB_PASSWORD`                 | API runtime                      | No default.                                                                        | Application database password.                                                                                |
| `DB_ADMIN_USER`               | `db:setup`, `db:bootstrap-owner` | No default.                                                                        | Administrative MySQL user used by setup/bootstrap commands. Do not use as the web runtime user.               |
| `DB_ADMIN_PASSWORD`           | `db:setup`, `db:bootstrap-owner` | No default.                                                                        | Administrative MySQL password.                                                                                |
| `PUBLIC_REGISTRATION_ENABLED` | Optional                         | `false`; only the literal `true` enables registration.                             | Controls the public registration endpoint.                                                                    |

### SMTP and email

| Variable        | Required                 | Accepted values                             | Purpose                       |
| --------------- | ------------------------ | ------------------------------------------- | ----------------------------- |
| `SMTP_HOST`     | When email is first sent | SMTP server hostname.                       | SMTP transport host.          |
| `SMTP_PORT`     | When email is first sent | Integer 1–65535; `.env.example` uses `587`. | SMTP transport port.          |
| `SMTP_SECURE`   | When email is first sent | Literal `true` or `false`.                  | Nodemailer TLS mode.          |
| `SMTP_USER`     | When email is first sent | No default.                                 | SMTP authentication username. |
| `SMTP_PASSWORD` | When email is first sent | No default.                                 | SMTP authentication password. |
| `SMTP_FROM`     | When email is first sent | No default.                                 | Sender address.               |

Mail configuration is loaded lazily when the mail adapter is first used. A successful process start therefore does not prove that SMTP is configured or reachable.

### Optional demo configuration

Set `DEMO_ENABLED=true` only after confirming the database schema, sample data, proxy path, and rate-limiting requirements. Demo startup fails when its required settings are missing or invalid.

| Variable                  | Required when enabled    | Purpose                                                                                                                                                                            |
| ------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEMO_ENABLED`            | Yes                      | Literal `true` enables demo endpoints; `false` or unset disables them. Other values are rejected.                                                                                  |
| `DEMO_TEMPLATE_EMAIL`     | Yes                      | Email for a verified, active regular account whose activities are copied into each demo. The `.env.example` value is only an example and must be replaced with a suitable account. |
| `DEMO_ACCOUNT_LIMIT`      | Yes                      | Positive maximum number of demo accounts.                                                                                                                                          |
| `DEMO_ACTIVITY_LIMIT`     | Yes                      | Positive maximum number of activities in one demo; also limits the template activity count.                                                                                        |
| `DEMO_IP_HASH_SECRET`     | Yes                      | Canonical base64url value encoding 32 random bytes; used to hash client IPs for demo-start rate limiting.                                                                          |
| `DEMO_CLIENT_IP_SOURCE`   | Yes                      | `direct` or `forwarded`, selected only after verifying the actual network/proxy path.                                                                                              |
| `DEMO_CLIENT_IP_VERIFIED` | Production only          | Must be `true` after verifying how the client IP is obtained.                                                                                                                      |
| `DEMO_TRUSTED_PROXY_IP`   | If source is `forwarded` | Exact verified proxy IP. Forwarded headers are not trusted from other peers.                                                                                                       |

Do not enable forwarded-IP handling based on an assumed proxy address. Demo-start behavior depends on the network edge forwarding headers as expected by `server/demoClientIp.ts`.

### Optional scheduled-job configuration

Reminder and demo-cleanup commands use separate database credentials. Local wrappers, when present in a working copy, read `.env.local` and map the administrator database credentials to their job connection. The production wrappers read separate files at `/home/hoffma12/.config/twc/reminder-jobs.env` and `/home/hoffma12/.config/twc/demo-cleanup.env`. These paths are specific to this host setup; the wrapper files themselves are Git-ignored.

| Variable                                                                                                                   | Required for      | Purpose                                                                        |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------ |
| `REMINDER_DB_HOST`, `REMINDER_DB_PORT`, `REMINDER_DB_NAME`, `REMINDER_DB_USER`, `REMINDER_DB_PASSWORD`                     | Reminder commands | Dedicated database connection. The job rejects the same username as `DB_USER`. |
| `REMINDER_HOURLY_LIMIT`                                                                                                    | Reminder commands | Positive integer from 1 to 200 limiting reserved sends per hour.               |
| `DEMO_CLEANUP_DB_HOST`, `DEMO_CLEANUP_DB_PORT`, `DEMO_CLEANUP_DB_NAME`, `DEMO_CLEANUP_DB_USER`, `DEMO_CLEANUP_DB_PASSWORD` | Demo cleanup      | Dedicated database connection. The job rejects the same username as `DB_USER`. |

The `.env.example` does not provide all job-specific variables. Configure them in a protected environment-specific file; do not reuse the API user or expose credentials.

## Production deployment

### What the repository deploys

The only deployment workflow is [`.github/workflows/deploy-inmotion.yml`](../.github/workflows/deploy-inmotion.yml). It is manually triggered (`workflow_dispatch`) against a selected branch; it rejects tags. It runs lint, tests, build, and the remote deployment helper test, then creates a release archive and transfers it over pinned-host-key SSH.

The checked-in remote helper targets a specific Linux/InMotion-style Node 22 virtual environment and Passenger deployment. The installer runs a production-only frozen pnpm install. The helper manages release files, records a commit identifier, restarts Passenger using the pre-existing `tmp/restart.txt` marker, checks `/api/health` and `/api/release` at the two configured production origins, and attempts rollback if deployment fails. These paths and hosting details are hard-coded; they are not a general hosting abstraction.

The workflow does **not** apply database migrations or configure the production environment file, scheduler, SMTP server, database, or hosting account. Prepare and independently verify those resources before deploying.

### Required GitHub deployment configuration

The workflow binds to the GitHub `production` environment and expects:

| GitHub setting            | Kind     | How the workflow uses it                                    |
| ------------------------- | -------- | ----------------------------------------------------------- |
| `DEPLOY_SSH_KEY`          | Secret   | SSH private key.                                            |
| `DEPLOY_KNOWN_HOSTS`      | Variable | Pinned SSH host key; strict host-key checking is enabled.   |
| `DEPLOY_HOST`             | Variable | Remote hostname.                                            |
| `DEPLOY_PORT`             | Variable | SSH port from 1 to 65535.                                   |
| `DEPLOY_USER`             | Variable | Remote SSH account.                                         |
| `DEPLOY_INSTALLER_SHA256` | Variable | Approved SHA-256 digest of the remote production installer. |

Set these only after verifying the target environment and installer. Never place secret values in documentation, source, workflow logs, or command-line examples.

### Deployment procedure

1. Confirm the production environment is backed up and the schema is already migrated and compatible with the release. The deployment workflow does not run migrations.
2. Confirm production environment variables, SMTP, database grants, Passenger application configuration, and `tmp/restart.txt` are present and correct. Startup requires `DB_USER`, `DB_PASSWORD`, and `APP_BASE_URL`; production `APP_BASE_URL` must use HTTPS. Configure the production application process to set `NODE_ENV=production`.
3. Confirm required GitHub `production` environment settings and verify the remote installer digest against the intended installer.
4. In GitHub Actions, manually run **Deploy to InMotion** on the intended branch. Review the run summary for commit, archive digest, manual-migration notice, and health-check results.
5. Verify the app through its health route and confirm application behavior with a test account. `/api/health` alone does not check MySQL or email.

The exact owner of production migrations, SMTP/environment files, recurring jobs, and database backups is not declared by this repository and must be confirmed by the operator.

## Database migrations and setup caveats

The local `migrations/` directory contains manual SQL, not an automated migration framework, and is Git-ignored. Its files are not included in a fresh clone or release archive. The local migration files cover demo schema/rate limiting/idempotency and reminder tables; `server/setupDatabase.ts` also creates or reconciles core account and activity tables. The set of operations does not establish a safe, single-command fresh database bootstrap sequence. Treat any local SQL as an operator-supplied artifact: verify its provenance and preconditions before manually applying it.

Before any migration:

1. Confirm the selected database and schema state.
2. Take and verify a restorable backup.
3. Read the migration's preconditions and verify that each one holds.
4. Apply only the reviewed operation to the intended database.
5. Verify tables, columns, indexes, constraints, and grants before enabling dependent features.

The deployment workflow explicitly reports that database migrations are manual. If a DDL operation fails, stop and inspect the resulting schema; do not rerun or restore over later writes without a reviewed recovery plan.

## Reminder and demo cleanup jobs

Reminder processing is implemented in `server/reminderCommand.ts`. Local wrappers are named `scripts/reminder-local.sh` and `scripts/reminder-production.sh`; demo cleanup wrappers are named `scripts/cleanup-demo-local.sh` and `scripts/cleanup-demo-production.sh`. The `scripts/` directory is Git-ignored, so these local files are not included in a fresh clone or the production release archive. Any wrapper used on a host must be separately reviewed, supplied, and verified there.

```sh
scripts/reminder-local.sh schedule --dry-run
scripts/reminder-local.sh process --dry-run
```

Use the production wrapper from the configured deployment environment:

```sh
scripts/reminder-production.sh schedule --dry-run
scripts/reminder-production.sh process --dry-run
```

Both modes accept `--dry-run`; either can also accept `--quiet`. A scheduling dry run reports the due-account/occurrence counts without inserting occurrences. A processing dry run reports queue statistics without sending email. Processing uses Central calendar dates, allows a reminder on its due date or the following day, and expires older pending or confirmed-failed occurrences. It retries only confirmed SMTP failures within that window; uncertain delivery outcomes require operator review.

The implementation's intended operating cadence is a scheduling run daily at 12:01 a.m. Central and a queue-processing run every 15 minutes. The repository does not install a cron entry or otherwise enforce those intervals, and it cannot establish whether a host already has jobs configured. Check the host before adding or changing schedules. For cPanel, `1 0 * * *` and `*/15 * * * *` express those intervals only if the cron scheduler's time zone is confirmed as Central and handles daylight-saving changes as expected. Verify the host behavior before enabling either job.

The processor makes at most 50 attempts per run. Set `REMINDER_HOURLY_LIMIT` to an integer from 1 to 200 for the shared rolling 60-minute reminder quota; this counts retries and uncertain attempts as well. These are reminder-only limits and do not account for other mail sent by the domain. Verify the provider's actual shared sending allowance and other email traffic before choosing a value. `--quiet` can suppress idle-run output, so use an independent heartbeat or equivalent monitoring to detect missed runs. Configure database permissions, alert handling, and a way to stop the jobs before enabling delivery.

Demo cleanup is implemented in `server/demoCleanupCommand.ts`. Each invocation removes at most 50 eligible expired demo accounts, reports any remaining backlog, and uses a database lock to prevent concurrent cleanup runs. The wrappers run the cleanup but do not schedule it; arrange and monitor a scheduler separately. Production credentials must use a separate user from `DB_USER`.

## Troubleshooting

| Symptom                                         | Checks                                                                                                                                                                                                                                                         |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vite fails before starting                      | Check that `~/.certs/twc.pem` and `~/.certs/twc-key.pem` are readable and that the certificate is valid for `twc.local.com`.                                                                                                                                   |
| Browser cannot load the site                    | Confirm Vite is listening on `127.0.0.1:5174`, the host resolves locally, and the browser trusts the certificate.                                                                                                                                              |
| API cannot start                                | Check database connectivity and `DB_USER`/`DB_PASSWORD`; confirm a valid `APP_BASE_URL`, `DB_PORT`, schema, and (in production) `PORT`.                                                                                                                        |
| `pnpm db:setup` reports missing reminder tables | The setup script requires those tables. Stop; review the migration preconditions and resolve the documented fresh-schema sequence with a database administrator.                                                                                               |
| Login fails for a newly bootstrapped account    | Sign-in requires a verified email. The owner-bootstrap command does not create or send a verification token; confirm the approved account verification process.                                                                                                |
| State-changing request returns `403`            | Send an `Origin` matching `APP_BASE_URL` or an entry in `APP_ALLOWED_ORIGINS`. `Referer` alone is not accepted.                                                                                                                                                |
| Email action fails                              | Check all `SMTP_*` values and `APP_BASE_URL`; verify outbound SMTP access and sender configuration. A healthy API process does not establish SMTP health.                                                                                                      |
| Reminder job fails configuration checks         | Verify the separate `REMINDER_DB_*` credentials, required `REMINDER_HOURLY_LIMIT`, schema, and SMTP settings for processing.                                                                                                                                   |
| Demo start returns unavailable                  | Check demo flags and required values, template account eligibility/activity count, schema, rate limits, and production client-IP/proxy verification.                                                                                                           |
| Production deployment does not complete         | Review workflow and remote helper output, pinned host configuration, installer digest, Passenger restart marker, available disk space, current release health, and recovery journal. Do not manually delete deployment recovery files without inspecting them. |

## Production security checklist

- Use HTTPS and set `NODE_ENV=production`.
- Store database and SMTP credentials in protected runtime configuration, not in the repository.
- Use a least-privilege API database user and separate users for reminder and cleanup jobs.
- Back up and review the database before manual DDL.
- Keep registration and demo access disabled unless they have been explicitly configured and reviewed.
- If enabling demos, verify the production proxy/client-IP path before setting `DEMO_CLIENT_IP_VERIFIED=true`.
- Restrict SSH deployment access and retain strict host-key checking.
- Set up monitoring and scheduling for reminder delivery and demo cleanup separately; neither scheduler is provisioned by this repository.
