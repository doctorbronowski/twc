# TWC Work Search Activity

TWC Work Search Activity is a web application for recording and reviewing work-search activities in one place. It keeps activity details available for later editing and lets users select a small set of records to print or save as a PDF.

The application is intended for individuals who need an organized record of job-search activity. It supports account-based records and, when configured, a temporary demo populated from a designated sample account.

## Features

- Record activity date, job source and title, employer or agency details, application status, rejection status, results, and notes.
- Browse all records in pages of 5, 10, 25, 50, or 100; inspect and edit individual records, update rejection status, and delete records.
- Select up to 10 records across pages, review them in a print-friendly preview, and print or save them as a PDF through the browser.
- Register, verify an email address, sign in, reset or change a password, change an email address, and deactivate an account.
- Optionally schedule email reminders one day before each payment-request date, recurring every 14 calendar days in Central Time. The reminder jobs must be configured and scheduled separately.
- Optionally provide a time-limited demo with temporary data copied from a configured template account.

Account activity records are scoped to their owning account. Demo records are separate and temporary. Deactivating an account blocks sign-in but does not delete the account or its activity records; an administrator must restore access.

## Technology and architecture

The browser application uses React and TypeScript, built and served by Vite. The API uses Express 5 and TypeScript, with `mysql2` for MySQL access and Nodemailer for SMTP email. Production serves the compiled browser application and API from the same Express process and site.

```mermaid
flowchart LR
    Browser["Browser<br/>React client"] -->|HTTPS / same-origin /api| App["Express API<br/>Node.js"]
    Browser -->|Production static files| App
    Browser -. "Development: Vite proxy" .-> App
    App --> DB[("MySQL")]
    App --> SMTP["SMTP server<br/>(account email)"]
    ReminderJob["Optional reminder job"] --> DB
    ReminderJob --> SMTP
    CleanupJob["Optional demo cleanup job"] --> DB
```

In development, Vite serves the client and proxies `/api` requests to the local Express server. In production, Express serves the files in `dist/` and handles the API on the same origin. The API stores accounts, sessions, and activity data in MySQL. Authentication uses an HTTP-only session cookie; the browser does not send bearer tokens.

## Repository map

| Path                                                               | Purpose                                                                                                          |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| [`src/`](src/)                                                     | React application, API client helpers, page components, and styles.                                              |
| [`server/`](server/)                                               | Express application, API routes, authentication, MySQL repositories, email adapter, and reminder/demo jobs.      |
| `migrations/`                                                      | Local manual SQL migrations with preconditions; Git-ignored and not applied by the deploy workflow.              |
| `scripts/`                                                         | Local reminder, demo-cleanup, and production-install wrappers; Git-ignored and not included in release archives. |
| [`.github/workflows/`](.github/workflows/)                         | Manually triggered InMotion deployment workflow.                                                                 |
| [`.github/deploy/`](.github/deploy/)                               | Release archive builder, remote deploy helper, and its tests.                                                    |
| [`index.html`](index.html), [`vite.config.ts`](vite.config.ts)     | Browser entry document and Vite development/build configuration.                                                 |
| [`package.json`](package.json), [`pnpm-lock.yaml`](pnpm-lock.yaml) | Scripts and locked JavaScript dependencies.                                                                      |
| [`.env.example`](.env.example)                                     | Names and development examples for environment configuration. It contains placeholders, not deployable secrets.  |

The local `migrations/` and `scripts/` directories are excluded by `.gitignore`. A normal clone or deployment archive does not contain these files; verify and transfer any required migration or operator wrapper separately through an approved process.

## Prerequisites

- Node.js 22 (the deployment workflow's configured version).
- pnpm 12.16.1 (the version used by CI/deployment).
- A MySQL database compatible with the SQL used by the application. The repository does not declare a supported MySQL/MariaDB version.
- For local browser development, the Vite configuration expects a local certificate and key at `~/.certs/twc.pem` and `~/.certs/twc-key.pem`, and permits the host `twc.local.com`.

## Quick start (local development)

1. Install Node.js 22 and enable Corepack, then clone this repository and enter its root directory.
2. Install the locked dependencies:

   ```sh
   corepack pnpm@12.16.1 install --frozen-lockfile
   ```

3. Create `.env.local` from [`.env.example`](.env.example), set database credentials, and use the exact local origin `https://twc.local.com:5174` for both `APP_BASE_URL` and `APP_ALLOWED_ORIGINS`. The example file omits Vite's port; mutation requests require an exact origin match. Keep the file private and do not commit credentials.
4. Provision a database with the schema required by this application before starting the API. **The current repository does not provide a complete, verified fresh-database bootstrap sequence**; see [Installation and deployment](documentation/installation-and-deployment.md#database-migrations-and-setup-caveats) before running database setup or migrations.
5. Ensure `twc.local.com` resolves to the local machine and that the configured local certificate is trusted. Then start the API and Vite client together:

   ```sh
   corepack pnpm@12.16.1 dev
   ```

6. Open `https://twc.local.com:5174`. The Vite server proxies `/api` to `http://127.0.0.1:3002` by default.

The quick start is not complete until the database schema and a usable, email-verified account have been provisioned. The repository's owner-bootstrap script creates an account but does not itself verify its email; confirm the account-provisioning procedure before relying on it.

## Developer workflows

| Command           | Purpose                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `pnpm dev`        | Run the Express API and Vite client concurrently.                                                   |
| `pnpm dev:server` | Run the API only; loads `.env.local` when present.                                                  |
| `pnpm dev:client` | Run Vite only.                                                                                      |
| `pnpm test`       | Run the Node.js test suite; database-socket-dependent integration tests may require separate setup. |
| `pnpm run lint`   | Run Biome checks.                                                                                   |
| `pnpm run build`  | Type-check and create the production client bundle in `dist/`.                                      |
| `pnpm start`      | Start the production entry point (`app.js`); `NODE_ENV=production` must be set by the runtime.      |

For detailed API contracts, examples, and integration constraints, see the [API reference](documentation/api-reference.md). For prerequisites, database and environment setup, verification, and the implemented production workflow, see the [installation and deployment guide](documentation/installation-and-deployment.md).

## Operational considerations

- Registration and demo access are disabled unless explicitly enabled by configuration.
- Email-dependent features require working SMTP settings.
- Reminder calculations use Central calendar dates, allow at most one calendar day of catch-up, and cap processing at 50 attempts per run. `REMINDER_HOURLY_LIMIT` is required and can be set from 1 to 200 attempts per rolling hour. These limits apply to reminder mail, not other email sent by the application.
- Reminder delivery and demo cleanup are command-line jobs; the repository does not configure a scheduler for them. Confirm the host scheduler's time zone before scheduling Central Time work.
- Database migrations are manual and are not run by the deployment workflow. The local migration files are Git-ignored; review the target migration's preconditions and verify a restorable backup before applying it.
- The production workflow targets a specific InMotion/Passenger environment and fixed deployment paths. It is not a generic hosting recipe.
- Demo access requires a configured template account and verified client-IP/proxy handling in production.

See the installation guide for the database-bootstrap and account-verification gaps that require operator confirmation.
