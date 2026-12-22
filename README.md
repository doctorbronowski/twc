# TWC Work Search Activity

TWC Work Search Activity helps individuals keep an organized record of their job-search activities, including the information needed for Texas Workforce Commission (TWC) work-search reporting. Users can record applications and employer contacts, track outcomes, review and update records, and prepare selected activities for printing or saving as a PDF.

The full-stack application uses React, TypeScript, Express, and MySQL. It supports account-specific records and an optional, time-limited demonstration environment with sample data.

**[Try the live demo](https://hitsdev.com/)** — select **Try Demo** on the sign-in page. No account is required. The demo uses temporary sample data and ends after five minutes of inactivity; do not enter sensitive information.

[![Search screen showing five sample work-search activities, employer names, job titles, dates, rejection status, and View and Edit actions](documentation/images/twc-demo-activities.jpg)](documentation/images/twc-demo-activities.jpg)

*Search and manage work-search activities in the live demo.*

## Documentation

| Document | Purpose |
| --- | --- |
| [API reference and integration guide](documentation/api-reference.md) | Authentication, request and response contracts, status codes, and integration examples. |
| [Installation and deployment guide](documentation/installation-and-deployment.md) | Local development, environment configuration, database preparation, production deployment, and troubleshooting. |

## Contents

- [Features](#features)
- [Application walkthrough](#application-walkthrough)
- [Technology and architecture](#technology-and-architecture)
- [Repository map](#repository-map)
- [Quick start](#quick-start)
- [Developer workflows](#developer-workflows)
- [Operational considerations](#operational-considerations)

## Features

- Record activity date, job source and title, employer or agency details, application status, rejection status, results, and notes.
- Browse paginated records; view, edit, and delete activities or update rejection status.
- Select up to 10 records across pages and print or save them as a PDF through the browser.
- Register and verify an email address, sign in, reset or change a password, change an email address, and deactivate an account.
- Optionally schedule email reminders one day before each payment-request date, recurring every 14 calendar days in Central Time.
- Optionally enable a temporary demo populated from a designated sample account.

Activity records are scoped to their owning account. Demo records are separate and temporary. Deactivation blocks sign-in but preserves the account and its activity records; an administrator must restore access.

## Application walkthrough

Use the [live demo](https://hitsdev.com/) to explore the application without creating an account.

1. Select **Try Demo** to open the home screen.

   <details open>
   <summary>Home screen</summary>

   ![Demo home screen with navigation links to enter, search, and export work-search activities](documentation/images/twc-demo-home.jpg)

   </details>

2. Select **Enter Activity** to record an employer contact or job application. The form groups activity details, employer or agency information, and application results.

   <details open>
   <summary>Activity entry form</summary>

   ![Activity form with fields for date, job source, position, employer contact information, application status, and notes](documentation/images/twc-demo-entry-form.jpg)

   </details>

3. Select **View/Edit Activities** to browse the sample records, inspect or modify individual activities, and update rejection status. Choose 10, 25, 50, or 100 rows per page. The [API](documentation/api-reference.md#list-activities) also supports a page size of 5.

4. Select **Export/Print Activities**, choose up to 10 records, and select **Export checked records**. Review the selected activities, then use **Print / Save as PDF** to open the browser's print dialog.

   <details open>
   <summary>Print preview</summary>

   ![Print preview showing two sample activity records and the Print or Save as PDF button](documentation/images/twc-demo-print-preview.jpg)

   </details>

All screenshots show the public demonstration environment and its temporary sample data.

## Technology and architecture

| Component | Technology | Responsibility |
| --- | --- | --- |
| Browser application | React, TypeScript, Vite | User interface, client-side interactions, and API integration. |
| Application server | Node.js, Express 5, TypeScript | API routes, validation, sessions, account-scoped operations, and production static files. |
| Database | MySQL, mysql2 | Stores accounts, sessions, activity records, and scheduled-job state. |
| Email | Nodemailer, SMTP | Account verification, password recovery, email changes, and optional reminders. |
| Deployment | GitHub Actions, SSH, Passenger | Builds, transfers, installs, and verifies releases in the configured InMotion environment. |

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

In development, Vite serves the client and proxies `/api` requests to the local Express server. In production, Express serves the compiled files in `dist/` and the API on the same origin.

Authentication uses an HTTP-only session cookie rather than bearer tokens. The API validates and scopes activity requests to the authenticated account before reading or writing MySQL records. Optional command-line jobs use separate database connections for reminder delivery and expired demo cleanup.

## Repository map

| Path | Purpose |
| --- | --- |
| [`src/`](src/) | React application, API client helpers, pages, and styles. |
| [`server/`](server/) | Express API, authentication, MySQL repositories, email adapter, and job commands. |
| [`documentation/`](documentation/) | Developer documentation and application screenshots. |
| `migrations/` | Local manual SQL migrations; Git-ignored. |
| `scripts/` | Local reminder, demo-cleanup, and production-install wrappers; Git-ignored. |
| [`.github/workflows/`](.github/workflows/) | Manually triggered InMotion deployment workflow. |
| [`.github/deploy/`](.github/deploy/) | Release archive builder, remote deployment helper, and tests. |
| [`index.html`](index.html), [`vite.config.ts`](vite.config.ts) | Browser entry point and Vite configuration. |
| [`package.json`](package.json), [`pnpm-lock.yaml`](pnpm-lock.yaml) | Commands and locked dependencies. |
| [`.env.example`](.env.example) | Environment-variable names and development examples, not deployable secrets. |

The Git-ignored migrations and operator wrappers must be supplied separately when needed. See the [database preparation and setup limitations](documentation/installation-and-deployment.md#database-preparation-and-setup-limitations).

## Quick start

### Prerequisites

- Node.js 22 and Corepack; CI and deployment use pnpm 12.16.1.
- A compatible MySQL database with the application schema and runtime credentials already provisioned.
- A local hostname, `twc.local.com`, resolving to the development machine and trusted HTTPS certificate files at `~/.certs/twc.pem` and `~/.certs/twc-key.pem`.

**New database?** The repository does not include a complete, verified fresh-database bootstrap sequence. Review the [database preparation and setup limitations](documentation/installation-and-deployment.md#database-preparation-and-setup-limitations) before running setup or migrations.

### Run locally

1. Clone the repository, enter its root, and install dependencies.

   ```sh
   git clone https://github.com/doctorbronowski/twc.git
   cd twc
   corepack pnpm@12.16.1 install --frozen-lockfile
   ```

2. Create `.env.local` using [`.env.example`](.env.example) as a reference. Set the database credentials and configure both `APP_BASE_URL` and `APP_ALLOWED_ORIGINS` to `https://twc.local.com:5174`. Keep credentials out of Git.

3. Start the client and API:

   ```sh
   corepack pnpm@12.16.1 dev
   ```

4. Open `https://twc.local.com:5174`. Vite proxies API calls to `http://127.0.0.1:3002` by default. A usable, email-verified account or configured demo is needed to exercise authenticated activity features.

For complete setup, account provisioning, verification steps, and production deployment, see the [installation and deployment guide](documentation/installation-and-deployment.md).

## Developer workflows

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Run Express and Vite concurrently. |
| `pnpm dev:server` | Run the API only; loads `.env.local` when present. |
| `pnpm dev:client` | Run Vite only. |
| `pnpm test` | Run the Node.js tests; database-backed tests may require separate configuration. |
| `pnpm run lint` | Run Biome checks. |
| `pnpm run build` | Type-check and create the production client bundle in `dist/`. |
| `pnpm start` | Start the production entry point (`app.js`); set `NODE_ENV=production` in the runtime. |

## Operational considerations

- Public registration and demo access are disabled unless explicitly enabled.
- Email-dependent features require SMTP configuration; the health endpoint does not test database or SMTP readiness.
- Reminder delivery and demo cleanup require separately configured command-line jobs and a host scheduler. See [scheduled jobs](documentation/installation-and-deployment.md#reminder-and-demo-cleanup-jobs).
- Database changes are manual. The deployment workflow does not apply migrations.
- Production deployment targets a specific InMotion/Passenger environment. The demo feature also requires a verified production proxy/client-IP configuration.

See the [API reference](documentation/api-reference.md) for integration contracts and the [installation and deployment guide](documentation/installation-and-deployment.md) for operational requirements.
