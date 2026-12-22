# API reference and integration guide

The TWC Work Search Activity JSON API provides account management and account-scoped activity operations. In production, Express serves the API and the compiled React application from the same origin. In development, Vite proxies requests under `/api` to the local Express server.

The API is designed for same-origin, cookie-authenticated clients. It does not issue or accept OAuth bearer tokens and does not configure CORS for third-party browser clients. An integration must send requests to the application origin and use its session cookie; cross-origin browser access is not supported.

## Contents

- [Connection and authentication](#connection-and-authentication)
- [System endpoints](#system-endpoints)
- [Authentication and account endpoints](#authentication-and-account-endpoints)
- [Activity endpoints](#activity-endpoints)
- [Integration examples](#integration-examples)
- [External dependencies](#external-dependencies)
- [Errors and status codes](#errors-and-status-codes)
- [Security and troubleshooting](#security-and-troubleshooting)

## Connection and authentication

### Base URLs

| Environment | Application origin | API routing |
| --- | --- | --- |
| Local development | `https://twc.local.com:5174` | Vite proxies `/api` to `http://127.0.0.1:3002` by default. |
| Production | Configured HTTPS `APP_BASE_URL` | Express serves the UI and API on the same origin. |

Use the application origin as the base for all paths in this reference.

### Headers and sessions

| Header | Use |
| --- | --- |
| `Content-Type: application/json` | Required when sending a JSON request body. |
| `Origin` | Required for state-changing requests, including authentication mutations. Must exactly match `APP_BASE_URL` or an origin in `APP_ALLOWED_ORIGINS`. `Referer` is not a fallback. |
| `Cookie` | Carries the `twc_session` cookie after sign-in or demo start. Browser clients use same-origin credentials. |
| `Idempotency-Key` | Required to start a demo. See [Start a demo](#start-a-demo). |
| `X-TWC-Demo-Session` | Required on demo activity requests; use the current `demoSession` value. |

The server sets the `twc_session` cookie after login or demo start. It is `HttpOnly`, `SameSite=Lax`, uses path `/`, and is `Secure` in production. Regular sessions expire after 60 minutes of inactivity; demo sessions expire after five minutes. Do not expose or log cookie values.

Responses set `Cache-Control: no-store`. Authenticated activity and account requests are scoped to the current account. Demo sessions can access activities but cannot use account-management endpoints.

### Demo session handling

The demo start and session lookup responses include a `demoSession` tag and remaining time. Send the tag as `X-TWC-Demo-Session` on activity requests. The server echoes the active tag in `X-TWC-Demo-Session` and the remaining session time in `X-TWC-Demo-Remaining-Ms`.

If the supplied tag no longer matches the cookie session, the server returns `409 Conflict` with `X-TWC-Demo-Session-Changed: true`. Refresh the session state rather than continuing to use a stale tag.

### Contract conventions

- All method and path pairs are relative to the application origin.
- Successful JSON responses use `200 OK` unless another status is specified.
- Dates use ISO calendar format (`YYYY-MM-DD`).
- JSON bodies are limited to 64 KiB; errors use an object with an `error` string.
- Response descriptions list field names and types where established; fenced `json` blocks are valid representative JSON, not schema notation.
- Endpoint error lists identify notable errors; applicable shared errors are documented in [Errors and status codes](#errors-and-status-codes).
- No general API version prefix, pagination links, public OpenAPI document, or compatibility/versioning policy is implemented.

## System endpoints

| Method and path | Access |
| --- | --- |
| [`GET /api/health`](#get-process-health) | Public |
| [`GET /api/release`](#get-release-identifier) | Public |

### Get process health

`GET /api/health`

Checks whether the API process is responding. It does not test database or SMTP availability.

**Access:** Public.

**Request:** None.

**Response:** `200 OK`

```json
{ "status": "ok" }
```

**Errors:** See [shared status codes](#errors-and-status-codes).

### Get release identifier

`GET /api/release`

Returns the current release identifier when the server received and validated a `.twc-release` file at startup.

**Access:** Public.

**Request:** None.

**Response:** `200 OK`. The `release` field contains a 40-character commit identifier or `null`.

Example response when no release identifier is available:

```json
{ "release": null }
```

**Errors:** See [shared status codes](#errors-and-status-codes).

## Authentication and account endpoints

Every mutation requires a trusted `Origin` and JSON content type when a body is present. For session-protected endpoints, send the current session cookie. Demo sessions cannot manage regular accounts.

| Method and path | Access |
| --- | --- |
| [`GET /api/auth/capabilities`](#get-authentication-capabilities) | Public |
| [`POST /api/auth/demo`](#start-a-demo) | Public; demo must be enabled |
| [`POST /api/auth/register`](#register-an-account) | Public; registration must be enabled |
| [`POST /api/auth/login`](#sign-in) | Public |
| [`POST /api/auth/logout`](#sign-out) | Cookie optional |
| [`GET /api/auth/session`](#get-session-state) | Cookie optional |
| [`GET /api/auth/account`](#get-account-details) | Regular account |
| [`PUT /api/auth/account/reminder`](#set-or-clear-a-reminder-date) | Verified regular account |
| [`POST /api/auth/account/deactivate`](#deactivate-an-account) | Regular account |
| [`POST /api/auth/email-change`](#request-an-email-change) | Regular account |
| [`POST /api/auth/email-change/resend`](#resend-email-change-verification) | Regular account |
| [`POST /api/auth/email-change/cancel`](#cancel-an-email-change) | Regular account |
| [`POST /api/auth/email-change/verify`](#verify-an-email-change) | Cookie optional |
| [`POST /api/auth/verify-email`](#verify-an-email-address) | Public |
| [`POST /api/auth/verification/resend`](#resend-account-verification) | Public |
| [`POST /api/auth/password-reset/request`](#request-a-password-reset) | Public |
| [`POST /api/auth/password-reset`](#complete-a-password-reset) | Public |
| [`POST /api/auth/password`](#change-a-password) | Regular account |

### Get authentication capabilities

`GET /api/auth/capabilities`

Reports whether the demo feature is enabled.

**Access:** Public.

**Request:** None.

**Response:** `200 OK`; object containing `demo` (boolean).

Example:

```json
{ "demo": true }
```

**Errors:** See [shared status codes](#errors-and-status-codes).

### Start a demo

`POST /api/auth/demo`

Starts a temporary session populated from the configured sample account.

**Access:** Public; demo must be enabled.

**Request:** No JSON body. Send an `Idempotency-Key` header containing the canonical base64url encoding of 32 random bytes.

**Response:** `201 Created`; object containing `user` with `id`, `username`, `kind`, `demoSession`, and `demoRemainingMs`. Sets the demo session cookie.

**Errors:** `400`, `403`, `409`, `429`, or `503` for invalid key or origin, an existing session, rate or capacity limits, or unavailable demo configuration. Starts are limited to 10 per client IP in a rolling 15-minute window.

### Register an account

`POST /api/auth/register`

Creates an account and sends an email-verification message.

**Access:** Public; registration must be enabled.

**Request:** JSON fields: `email` (string), `password` (string), and `confirmPassword` (string). Email is normalized. Passwords must contain 8–1024 characters, including at least one uppercase letter, lowercase letter, and digit.

**Response:** `201 Created`

```json
{ "message": "Account created. Check your email to verify it." }
```

**Errors:** `400`, `403`, `409`, `429`, or `503`. Public registration is disabled unless `PUBLIC_REGISTRATION_ENABLED=true`.

### Sign in

`POST /api/auth/login`

Authenticates a verified account and starts a session.

**Access:** Public.

**Request:** JSON fields: `email` (string) and `password` (string).

**Response:** `200 OK`; object containing `user` with `id`, `username`, and `kind`. Sets the session cookie.

**Errors:** `401` for invalid credentials; `409` if the account already has an active session. See the [cURL sign-in example](#curl-sign-in-and-list-activities).

### Sign out

`POST /api/auth/logout`

Revokes the current session when present and clears the session cookie.

**Access:** Cookie optional.

**Request:** No body.

**Response:** `204 No Content`; no response body.

**Errors:** `409` if the demo session has changed.

### Get session state

`GET /api/auth/session`

Reports whether the current session is authenticated.

**Access:** Cookie optional.

**Request:** None.

**Response:** `200 OK`. An unauthenticated response is:

```json
{ "authenticated": false }
```

When authenticated, the object has `authenticated: true` and a `user` object containing `id`, `username`, and `kind`. Demo users additionally receive `demoSession` and `demoRemainingMs`.

**Errors:** See [shared status codes](#errors-and-status-codes).

### Get account details

`GET /api/auth/account`

Returns the account settings for the signed-in user.

**Access:** Regular account.

**Request:** None.

**Response:** `200 OK`; object containing `account` with `email`, `emailVerified`, `pendingEmail`, and `reminderDate`.

**Errors:** `401` for a missing or invalid session, `403` for a demo account, or `404` if unavailable.

### Set or clear a reminder date

`PUT /api/auth/account/reminder`

Sets the recurring payment-request reminder schedule or clears the existing date.

**Access:** Verified regular account.

**Request:** JSON field `reminderDate`, a valid `YYYY-MM-DD` date or `null` to clear it. For example:

```json
{ "reminderDate": null }
```

**Response:** `200 OK`; object containing `reminderDate` (string or `null`).

**Errors:** `400` for invalid or out-of-range dates. See [Reminder date behavior](#reminder-date-behavior).

### Deactivate an account

`POST /api/auth/account/deactivate`

Deactivates the account, preserves its records, clears its reminder date, and cancels pending reminders. An administrator must restore access.

**Access:** Regular account.

**Request:** JSON fields: `confirmed` (must be `true`) and `currentPassword` (string).

**Response:** `200 OK`; object containing `message` (string). Clears the session cookie.

**Errors:** `400` for invalid confirmation or input; `401` for incorrect password; `403` in demo mode; `429` when rate-limited.

### Request an email change

`POST /api/auth/email-change`

Requests a new email address and sends a verification message.

**Access:** Regular account.

**Request:** JSON fields: `currentPassword` (string) and `email` (string).

**Response:** `200 OK`; object containing `message` and `pendingEmail` (strings).

**Errors:** `400`, `401`, `403`, `409`, `429`, or `503`.

### Resend email change verification

`POST /api/auth/email-change/resend`

Resends verification for the pending email address.

**Access:** Regular account.

**Request:** No body.

**Response:** `200 OK`; object containing `message` and `pendingEmail` (strings).

**Errors:** `400`, `403`, `429`, or `503`.

### Cancel an email change

`POST /api/auth/email-change/cancel`

Cancels a pending email-address change.

**Access:** Regular account.

**Request:** No body.

**Response:** `200 OK`; object containing `message` (string).

**Errors:** `401` or `403` if unauthorized or in demo mode.

### Verify an email change

`POST /api/auth/email-change/verify`

Verifies the token for a requested email-address change.

**Access:** Cookie optional.

**Request:** JSON field `token` (string).

**Response:** `200 OK`; object containing `message` (string).

**Errors:** `400` for an invalid or expired token; `409` if the address is no longer available; `429`.

### Verify an email address

`POST /api/auth/verify-email`

Verifies the email address of a newly registered account.

**Access:** Public.

**Request:** JSON field `token` (string).

**Response:** `200 OK`

```json
{ "message": "Email verified. You can now sign in." }
```

**Errors:** `400` for an invalid or expired token; `429`.

### Resend account verification

`POST /api/auth/verification/resend`

Requests another account-verification message.

**Access:** Public.

**Request:** JSON field `email` (string).

**Response:** `202 Accepted`; generic message that does not confirm whether the account exists. Invalid email values receive the same generic response.

**Errors:** `403` for an untrusted origin; `429`.

### Request a password reset

`POST /api/auth/password-reset/request`

Requests a password-reset email; email is processed asynchronously.

**Access:** Public.

**Request:** JSON field `email` (string).

**Response:** `202 Accepted`; generic message, including for invalid email values.

**Errors:** `403` for an untrusted origin; `429`.

### Complete a password reset

`POST /api/auth/password-reset`

Sets a new password using a password-reset token.

**Access:** Public.

**Request:** JSON fields: `token`, `password`, and `confirmPassword` (strings).

**Response:** `200 OK`; object containing `message` (string).

**Errors:** `400` for a password mismatch, invalid password, or invalid or expired token; `429`.

### Change a password

`POST /api/auth/password`

Changes the password for the authenticated account.

**Access:** Regular account.

**Request:** JSON fields: `currentPassword`, `password`, and `confirmPassword` (strings).

**Response:** `200 OK`

```json
{ "message": "Password changed." }
```

**Errors:** `400`, `401`, `403`, or `429`.

### Email token lifetimes

The server sends email-verification, email-change, and password-reset tokens in URL fragments in the generated email links. Clients submit the token in the request body.

| Token | Lifetime |
| --- | --- |
| Password reset | 30 minutes |
| Email verification | 24 hours |
| Email change | 24 hours |

### Reminder date behavior

A reminder date must be a valid calendar date from 13 days before the current date in the `America/Chicago` time zone onward. Future dates are accepted. The selected date represents a payment-request date: the first reminder is due one calendar day before it, and subsequent reminders precede payment-request dates recurring every 14 calendar days. The calculation uses Central calendar dates rather than elapsed 24-hour intervals.

Only active, verified regular accounts qualify. A schedule saved or changed at or after 12:01 a.m. Central on a reminder date skips that day's occurrence. Changing or clearing the date cancels pending and confirmed-failed occurrences from the prior schedule. After an administrator restores a deactivated account, the user must select a new reminder date.

Reminder delivery depends on the separately configured scheduling and processing jobs. See [Reminder and demo cleanup jobs](installation-and-deployment.md#reminder-and-demo-cleanup-jobs) for catch-up behavior, send limits, retry handling, and scheduling.

## Activity endpoints

All activity endpoints require an authenticated regular or demo account. Mutations require a trusted `Origin`; demo activity requests additionally require the current session tag. An ID belonging to another account is reported as not found.

| Method and path | Access |
| --- | --- |
| [`GET /api/activities`](#list-activities) | Authenticated account |
| [`POST /api/activities`](#create-an-activity) | Authenticated account |
| [`PUT /api/activities/{id}`](#update-an-activity) | Authenticated account |
| [`PATCH /api/activities/{id}/rejection`](#update-rejection-status) | Authenticated account |
| [`DELETE /api/activities/{id}`](#delete-an-activity) | Authenticated account |
| [`POST /api/activities/export`](#export-selected-activities) | Authenticated account |

### Activity request fields

`POST /api/activities` and `PUT /api/activities/{id}` accept the following fields. Except for `application_filed`, omitted, `null`, and empty-string values become `null`. `application_filed` defaults to `false`.

| Field | Type | Constraints |
| --- | --- | --- |
| `activity_date` | `string or null` | Valid `YYYY-MM-DD` calendar date. |
| `job_source` | `string or null` | Up to 255 characters. |
| `job_source_url` | `string or null` | Up to 2,048 characters. |
| `job_title` | `string or null` | Up to 255 characters. |
| `employer_name` | `string or null` | Up to 255 characters. |
| `employer_address1`, `employer_address2` | `string or null` | Up to 255 characters each. |
| `employer_city` | `string or null` | Up to 100 characters. |
| `employer_state` | `string or null` | Up to 2 characters. |
| `employer_zip` | `string or null` | Up to 10 characters. |
| `employer_phone` | `string or null` | Digits, spaces, `+`, `(`, `)`, `.`, and `-` accepted; no more than 10 digits. The API stores the digits only. |
| `employer_contact`, `employer_email` | `string or null` | Up to 255 characters each. |
| `application_filed` | `boolean` | Defaults to `false`. |
| `result_other` | `string or null` | Up to 255 characters. |
| `notes` | `string or null` | Up to 65,535 characters. |

The API treats `job_source_url` and `employer_email` as bounded text; it does not validate them as a URL or email address. The 64 KiB JSON body limit also applies to the complete serialized request.

### Activity response fields

Activity responses include the request fields plus:

| Field | Type | Description |
| --- | --- | --- |
| `id` | positive integer | Activity identifier. |
| `hiring_result` | boolean | Whether a rejection was received. Updated with the rejection endpoint below. |
| `start_date` | `string or null` | Stored start date; it is not writable through the activity create/update request schema. |

### List activities

`GET /api/activities`

Returns a paginated list of the current account’s activities. Out-of-range pages are clamped to the last page, or page 1 when the account has no records.

**Access:** Authenticated account.

**Request:** Optional query parameters:

| Parameter | Type and allowed values | Default |
| --- | --- | --- |
| `page` | Positive integer | `1` |
| `pageSize` | `5`, `10`, `25`, `50`, or `100` | `5` |

Example request: `GET /api/activities?page=1&pageSize=10`.

**Response:** `200 OK`. Response fields:

| Field | Type |
| --- | --- |
| `activities` | Array of [activity objects](#activity-response-fields) |
| `page` | Number |
| `pageSize` | Number |
| `totalRecords` | Number |
| `totalPages` | Number |

**Errors:** `400` for invalid pagination; `401` for missing or invalid authentication; `500` for an unexpected failure.

### Create an activity

`POST /api/activities`

Creates an activity for the current account.

**Access:** Authenticated account.

**Request:** JSON [activity object](#activity-request-fields). See [Example activity request](#example-activity-request).

**Response:** `201 Created`; object containing the new ID (number).

Example:

```json
{ "id": 123 }
```

**Errors:** `400` invalid activity; `401` authentication required; `403` untrusted origin; `429` demo activity limit; `500`.

### Update an activity

`PUT /api/activities/{id}`

Replaces the writable activity fields. This is a complete update, not a partial merge: omitted optional fields become `null` and omitted `application_filed` defaults to `false`.

**Access:** Authenticated account.

**Request:** Positive integer path `id`; complete JSON [activity object](#activity-request-fields).

**Response:** `200 OK`; object containing `id` (number).

**Errors:** `400`, `401` (including expired demo session), `403`, `404`, or `500`.

### Update rejection status

`PATCH /api/activities/{id}/rejection`

Updates only whether a rejection was received.

**Access:** Authenticated account.

**Request:** Positive integer path `id`; JSON field `rejected` (boolean).

Example:

```json
{ "rejected": true }
```

**Response:** `200 OK`; object containing `id` (number).

**Errors:** `400`, `401` (including expired demo session), `403`, `404`, or `500`.

### Delete an activity

`DELETE /api/activities/{id}`

Deletes the specified activity from the current account.

**Access:** Authenticated account.

**Request:** Positive integer path `id`; no body.

**Response:** `200 OK`; object containing `id` (number).

**Errors:** `400`, `401` (including expired demo session), `403`, `404`, or `500`.

### Export selected activities

`POST /api/activities/export`

Returns selected activity records for the application’s print preview.

**Access:** Authenticated account.

**Request:** JSON field `ids`, an array of one to 10 unique positive integer activity IDs.

Example (replace IDs with records belonging to the current account):

```json
{ "ids": [123, 124] }
```

**Response:** `200 OK`; object containing `activities`, an array of [activity objects](#activity-response-fields).

**Errors:** `400` invalid selection; `401`; `403`; `404` if any selected record is unavailable; `500`.

### Example activity request

```json
{
  "activity_date": "2026-03-16",
  "job_source": "Employer website",
  "job_source_url": "https://example.invalid/jobs/123",
  "job_title": "Operations Analyst",
  "employer_name": "Example Company",
  "employer_address1": null,
  "employer_address2": null,
  "employer_city": "Austin",
  "employer_state": "TX",
  "employer_zip": "78701",
  "employer_phone": "(512) 555-0100",
  "employer_contact": null,
  "employer_email": null,
  "application_filed": true,
  "result_other": null,
  "notes": "Submitted an application online."
}
```

The sample uses a reserved `.invalid` hostname and fictional details.

## Integration examples

Examples target the local application origin; use the configured HTTPS origin for another environment. The local database and a usable, verified account must already be provisioned. See the [installation guide](installation-and-deployment.md).

### cURL: sign in and list activities

Use a private directory **outside the repository** for the login request and cookie jar. Create it before writing any credentials:

```sh
umask 077
WORK_DIR=$(mktemp -d)
cd "$WORK_DIR"
```

In that directory, create `login.json` containing the verified test account's email and password. Replace the placeholders below locally:

```json
{
  "email": "<account-email>",
  "password": "<account-password>"
}
```

Run the following from the same private directory:

```sh
umask 077
APP_ORIGIN='https://twc.local.com:5174'
COOKIE_JAR='./twc-cookies.txt'

curl --fail-with-body \
  --cookie-jar "$COOKIE_JAR" \
  --header "Origin: ${APP_ORIGIN}" \
  --header 'Content-Type: application/json' \
  --data @login.json \
  "${APP_ORIGIN}/api/auth/login"

curl --fail-with-body \
  --cookie "$COOKIE_JAR" \
  "${APP_ORIGIN}/api/activities?page=1&pageSize=10"
```

The first call sends a `POST` and stores the session cookie. The second sends a `GET` and should return the activity-page object. Keep the login file and cookie jar outside source control and remove them when no longer needed.

### cURL: create an activity

After the preceding sign-in step, save the [example activity request](#example-activity-request) as `activity.json`, then run:

```sh
curl --fail-with-body \
  --cookie "$COOKIE_JAR" \
  --header "Origin: ${APP_ORIGIN}" \
  --header 'Content-Type: application/json' \
  --data @activity.json \
  "${APP_ORIGIN}/api/activities"
```

Expect `201 Created` and the new activity's numeric ID. Keep any real account or personal data out of source control.

### JavaScript: list activities in a browser

Run this code from the same application origin with an authenticated regular session. Relative URLs ensure the request uses the application's own origin.

```js
const response = await fetch('/api/activities?page=1&pageSize=10', {
  credentials: 'same-origin',
})

if (response.status === 401) {
  throw new Error('Authentication is required.')
}

if (!response.ok) {
  const problem = await response.json()
  throw new Error(problem.error ?? 'Unable to load activities.')
}

const page = await response.json()
console.log(page.totalRecords)
```

### JavaScript: create an activity in a browser

With an authenticated regular session, send an activity as JSON. The browser supplies the `Origin` header automatically for this mutation. Demo clients must also send the active `X-TWC-Demo-Session` header.

```js
const activity = {
  activity_date: '2026-03-16',
  job_title: 'Operations Analyst',
  employer_name: 'Example Company',
  application_filed: true,
}

const response = await fetch('/api/activities', {
  method: 'POST',
  credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(activity),
})

if (!response.ok) {
  const problem = await response.json()
  throw new Error(problem.error ?? 'Unable to create activity.')
}

const { id } = await response.json()
console.log(id)
```

Omitted optional activity fields are stored as `null`. The successful response contains the new ID.

## External dependencies

| Dependency | Used for | Configuration |
| --- | --- | --- |
| MySQL | Accounts, password/session tokens (stored as hashes), activity records, demos, and reminder queue state. | `DB_*` values for the API; separate least-privilege users for reminder and cleanup jobs. |
| SMTP server | Registration verification, password reset, email changes, and reminder delivery. | `SMTP_*` settings. They are read when mail is first needed, not as a startup health check. |
| TWC payment-request site | Linked from reminder email content. | The destination URL is embedded in the reminder message; this is not an API integration. |

The application does not call an external REST or GraphQL service. Demo requests use server-side MySQL records and a configured regular account as the data template.

## Errors and status codes

| Status | Meaning in this API |
| --- | --- |
| `200` | Request succeeded with a JSON response. |
| `201` | Resource created (registration, demo session, or activity). |
| `202` | Verification-resend or password-reset request accepted; responses are deliberately generic. |
| `204` | Logout succeeded; no response body. |
| `400` | Malformed JSON or invalid request field, path ID, pagination value, or token. |
| `401` | Authentication is missing/invalid/expired, or credentials are incorrect. |
| `403` | Mutation origin is absent/untrusted, registration is disabled, or a demo session attempted account management. |
| `404` | Unknown API route or requested account/activity is unavailable to the current user. |
| `409` | State conflict, such as a duplicate account, active session, reused demo request key, or changed demo session. |
| `413` | JSON request body exceeds 64 KiB. |
| `429` | Rate limit or demo activity/account capacity reached. Rate-limited responses may include `Retry-After`. |
| `500` | An operation failed unexpectedly; the response contains a generic error message. |
| `503` | A feature is unavailable or required email/demo service configuration failed. |

Errors returned by API routes use an object containing an `error` string. A malformed JSON request receives `400` with `Request body must be valid JSON.` An oversized body receives `413` with `Request body is too large.` Unknown `/api` routes receive `404` with `API route was not found.` Some service failures are logged on the server while the client receives a generic message.

Example malformed-JSON error response (`400 Bad Request`):

```json
{ "error": "Request body must be valid JSON." }
```

## Security and troubleshooting

| Symptom or status | Action |
| --- | --- |
| `403` on a mutation | Verify that `Origin` exactly matches an allowed origin, including scheme and port. |
| `401` | Verify the session; sign in again if it has expired. |
| `409` with `X-TWC-Demo-Session-Changed: true` | Refresh demo session state and use the current tag. |
| `429` | Reduce request frequency; when supplied, honor `Retry-After`. |
| `413` | Reduce the complete serialized JSON body to 64 KiB or less. |
| `400` | Inspect the error message for malformed JSON, failed field validation, or an invalid path/query value. |
| Health succeeds but a feature fails | Check MySQL, SMTP, or the feature-specific configuration; process health is not readiness. |

Use HTTPS in production; the application rejects HTTP `APP_BASE_URL` when `NODE_ENV=production`. Preserve same-origin cookie handling, keep sessions and credentials private, and avoid sending production authentication material in logs or example files.

See the [environment reference and troubleshooting guide](installation-and-deployment.md#environment-configuration-reference) for configuration and operator checks.
