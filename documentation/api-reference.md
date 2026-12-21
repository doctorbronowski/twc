# API reference and integration guide

## Overview

This document describes the application's JSON API under `/api`. In production, Express serves both the API and the compiled React application from the same origin. During development, Vite proxies `/api` to the Express server at `http://127.0.0.1:3002` by default.

This is a same-origin, cookie-authenticated API. It does not issue or accept OAuth bearer tokens, and the repository does not configure CORS for third-party browser clients. An external integration must be able to use the application origin and its session cookie; cross-origin access is not a supported interface.

All API responses set `Cache-Control: no-store`. JSON request bodies are limited to 64 KiB. API errors use the JSON shape `{ "error": "..." }`.

## Base URL, headers, and authentication

Use the application origin as the base URL:

| Environment       | Base URL                                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Local development | `https://twc.local.com:5174` for the Vite client; API calls through Vite use the same origin. The API itself listens on `http://127.0.0.1:3002`. |
| Production        | The configured HTTPS application origin (`APP_BASE_URL`).                                                                                        |

For JSON requests, send `Content-Type: application/json`. State-changing requests require an `Origin` header whose origin exactly matches `APP_BASE_URL` or one of the comma-separated origins in `APP_ALLOWED_ORIGINS`. The API does not fall back to `Referer`. This check applies to authentication mutations and activity writes, and prevents direct scripts from omitting or guessing the trusted origin.

After login or demo start, the server sets the `twc_session` cookie. It is `HttpOnly`, `SameSite=Lax`, path `/`, and uses `Secure` in production. Regular sessions expire after 60 minutes of inactivity; demo sessions expire after five minutes of inactivity. Browser clients should use same-origin credentials. Do not expose or log the cookie value.

Authenticated activity and account requests are scoped to the signed-in account. Demo users may use activity endpoints but cannot use account-management endpoints. Registration is disabled unless `PUBLIC_REGISTRATION_ENABLED=true`.

For demo activity requests, send the `demoSession` value returned by demo start or session lookup as `X-TWC-Demo-Session`. The server echoes the active tag in `X-TWC-Demo-Session` and the remaining session time in `X-TWC-Demo-Remaining-Ms`. If the supplied tag no longer matches the cookie session, the server returns `409` with `X-TWC-Demo-Session-Changed: true`.

## Endpoint conventions

- Methods and paths below are relative to the application origin.
- Unless noted otherwise, successful JSON responses use `200 OK`.
- Endpoint-specific errors are shown below; request-body parse errors and shared statuses are summarized under [Errors and status codes](#errors-and-status-codes).
- Dates are ISO calendar dates (`YYYY-MM-DD`).
- No general API version prefix, pagination links, or public OpenAPI document is implemented.

## System endpoints

| Method and path    | Authentication | Description                                                                         | Success                                                |
| ------------------ | -------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `GET /api/health`  | None           | Process health check; does not test database or SMTP availability.                  | `200` `{ "status": "ok" }`                             |
| `GET /api/release` | None           | Current release identifier if `.twc-release` was supplied and validated at startup. | `200` `{ "release": "<40-character-commit-or-null>" }` |

## Authentication and account endpoints

All mutation requests in this section require a trusted `Origin` and JSON content type unless their request body is empty. Endpoints that need a session use the `twc_session` cookie.

| Method and path                         | Authentication           | Request                                                                                            | Success and notable errors                                                                                                                                                                                                                                                                                           |
| --------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/auth/capabilities`            | None                     | —                                                                                                  | `200` `{ "demo": boolean }`                                                                                                                                                                                                                                                                                          |
| `POST /api/auth/demo`                   | None                     | `Idempotency-Key` header: canonical base64url encoding of 32 random bytes. No JSON body is needed. | `201` `{ "user": { "id", "username", "kind", "demoSession", "demoRemainingMs" } }`; sets a demo cookie. `400`, `403`, `409`, `429`, or `503` on invalid key/origin, an existing session, a rate/availability limit, or unavailable demo setup. Starts are limited to 10 per client IP in a rolling 15-minute window. |
| `POST /api/auth/register`               | Registration enabled     | `{ "email": string, "password": string, "confirmPassword": string }`                               | `201` `{ "message": "Account created. Check your email to verify it." }`; `400`, `403`, `409`, `429`, or `503`. Email is normalized; passwords require 8–1024 characters, at least one uppercase letter, lowercase letter, and digit.                                                                                |
| `POST /api/auth/login`                  | None                     | `{ "email": string, "password": string }`                                                          | `200` `{ "user": { "id", "username", "kind" } }`; sets a session cookie. `401` for invalid credentials; `409` if the account already has an active session.                                                                                                                                                          |
| `POST /api/auth/logout`                 | Cookie optional          | No body required.                                                                                  | `204 No Content`; revokes the current session when present and clears the cookie. A changed demo session can return `409`.                                                                                                                                                                                           |
| `GET /api/auth/session`                 | Cookie optional          | —                                                                                                  | `200` `{ "authenticated": false }`, or `{ "authenticated": true, "user": { "id", "username", "kind" } }`. Demo users additionally receive `demoSession` and `demoRemainingMs`.                                                                                                                                       |
| `GET /api/auth/account`                 | Regular account          | —                                                                                                  | `200` `{ "account": { "email", "emailVerified", "pendingEmail", "reminderDate" } }`; `401`, `403` for demo accounts, or `404`.                                                                                                                                                                                       |
| `PUT /api/auth/account/reminder`        | Verified regular account | `{ "reminderDate": "YYYY-MM-DD" }` or `{ "reminderDate": null }` to clear it.                      | `200` `{ "reminderDate": string or null }`; `400` for invalid or out-of-range dates.                                                                                                                                                                                                                                 |
| `POST /api/auth/account/deactivate`     | Regular account          | `{ "confirmed": true, "currentPassword": string }`                                                 | `200` `{ "message": string }`; clears the session cookie. `400` if confirmation/input is invalid, `401` if the password is wrong, `403` in demo mode, or `429` when rate-limited. Deactivation preserves records, clears the reminder date, and cancels pending reminders.                                           |
| `POST /api/auth/email-change`           | Regular account          | `{ "currentPassword": string, "email": string }`                                                   | `200` `{ "message": string, "pendingEmail": string }`; sends a verification email. `400`, `401`, `403`, `409`, `429`, or `503`.                                                                                                                                                                                      |
| `POST /api/auth/email-change/resend`    | Regular account          | No body required.                                                                                  | `200` `{ "message": string, "pendingEmail": string }`; `400`, `403`, `429`, or `503`.                                                                                                                                                                                                                                |
| `POST /api/auth/email-change/cancel`    | Regular account          | No body required.                                                                                  | `200` `{ "message": string }`; `401` or `403` if unauthorized or in demo mode.                                                                                                                                                                                                                                       |
| `POST /api/auth/email-change/verify`    | Cookie optional          | `{ "token": string }`                                                                              | `200` `{ "message": string }`; `400` for an invalid/expired token, `409` if the address is no longer available, or `429`.                                                                                                                                                                                            |
| `POST /api/auth/verify-email`           | None                     | `{ "token": string }`                                                                              | `200` `{ "message": "Email verified. You can now sign in." }`; `400` for an invalid/expired token, or `429`.                                                                                                                                                                                                         |
| `POST /api/auth/verification/resend`    | None                     | `{ "email": string }`                                                                              | `202 Accepted` with a generic message that does not confirm account existence; `403` for an untrusted origin, or `429`. Invalid email values also receive the generic `202` response.                                                                                                                                |
| `POST /api/auth/password-reset/request` | None                     | `{ "email": string }`                                                                              | `202 Accepted` with a generic message; email is processed asynchronously. `403` for an untrusted origin, or `429`. Invalid email values also receive the generic `202` response.                                                                                                                                     |
| `POST /api/auth/password-reset`         | None                     | `{ "token": string, "password": string, "confirmPassword": string }`                               | `200` `{ "message": string }`; `400` for a mismatch, invalid password, or invalid/expired token; `429`.                                                                                                                                                                                                              |
| `POST /api/auth/password`               | Regular account          | `{ "currentPassword": string, "password": string, "confirmPassword": string }`                     | `200` `{ "message": "Password changed." }`; `400`, `401`, `403`, or `429`.                                                                                                                                                                                                                                           |

Email verification, email-change, and password-reset tokens are delivered by email as fragment values in the links generated by the server; clients submit the token in the request body as shown. Password-reset tokens expire after 30 minutes. Email verification and email-change tokens expire after 24 hours.

Reminder dates must be valid calendar dates. The allowed range begins 13 days before the current date in the `America/Chicago` time zone; dates in the future are accepted. The selected date is a payment-request date: the first reminder is due one calendar day before it, and later reminders are due one day before payment dates recurring every 14 calendar days. Calendar arithmetic uses Central Time rather than elapsed 24-hour intervals.

The `schedule` job creates occurrences for the current Central calendar date and, when still eligible, the preceding date. It does not create occurrences older than that one-day catch-up window. A schedule saved or changed at or after 12:01 a.m. Central on a reminder date skips that day's occurrence. Only active, verified regular accounts are eligible; changing or clearing the date cancels pending and confirmed-failed occurrences from the previous schedule. Deactivation clears the reminder date; after an administrator restores access, the user must choose a date again.

The queue processor makes at most 50 send attempts per run. `REMINDER_HOURLY_LIMIT` is required and must be an integer from 1 through 200; it limits reminder attempts over a rolling 60-minute window across workers and retries. This is a reminder-subsystem limit, not a cap on verification, password-reset, or other application email. Confirm the hosting provider's shared mail allowance separately.

Confirmed SMTP failures may be retried while the occurrence remains within its allowed window. An uncertain SMTP outcome is not automatically retried and requires operator review. SMTP acceptance does not prove inbox delivery. The reminder email subject is `TWC payment submission reminder`; it includes the scheduled payment date and a link to the TWC payment-request site. These jobs are command-line operations, not API endpoints, and the repository does not schedule them.

## Activity endpoints

All activity endpoints require an authenticated account. Mutations also require a trusted `Origin`. Each request and result is scoped to the current account; an ID belonging to another account is reported as not found.

### Activity object

`POST /api/activities` and `PUT /api/activities/{id}` accept the following fields. Except for `application_filed`, omitted, `null`, and empty-string values become `null`. `application_filed` defaults to `false`.

| Field                                    | Type             | Constraints                                                                                                   |
| ---------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------- |
| `activity_date`                          | `string or null` | Valid `YYYY-MM-DD` calendar date.                                                                             |
| `job_source`                             | `string or null` | Up to 255 characters.                                                                                         |
| `job_source_url`                         | `string or null` | Up to 2,048 characters.                                                                                       |
| `job_title`                              | `string or null` | Up to 255 characters.                                                                                         |
| `employer_name`                          | `string or null` | Up to 255 characters.                                                                                         |
| `employer_address1`, `employer_address2` | `string or null` | Up to 255 characters each.                                                                                    |
| `employer_city`                          | `string or null` | Up to 100 characters.                                                                                         |
| `employer_state`                         | `string or null` | Up to 2 characters.                                                                                           |
| `employer_zip`                           | `string or null` | Up to 10 characters.                                                                                          |
| `employer_phone`                         | `string or null` | Digits, spaces, `+`, `(`, `)`, `.`, and `-` accepted; no more than 10 digits. The API stores the digits only. |
| `employer_contact`, `employer_email`     | `string or null` | Up to 255 characters each.                                                                                    |
| `application_filed`                      | `boolean`        | Defaults to `false`.                                                                                          |
| `result_other`                           | `string or null` | Up to 255 characters.                                                                                         |
| `notes`                                  | `string or null` | Up to 65,535 characters.                                                                                      |

The API treats `job_source_url` and `employer_email` as bounded text; it does not validate them as a URL or email address. The 64 KiB JSON body limit also applies to the complete serialized request.

Activity responses include these fields plus:

| Field           | Type             | Description                                                                              |
| --------------- | ---------------- | ---------------------------------------------------------------------------------------- |
| `id`            | positive integer | Activity identifier.                                                                     |
| `hiring_result` | boolean          | Whether a rejection was received. Updated with the rejection endpoint below.             |
| `start_date`    | `string or null` | Stored start date; it is not writable through the activity create/update request schema. |

### Routes

| Method and path                        | Query/body                                                                                                                                 | Success                                                                                                                | Other responses                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/activities`                  | Optional `page` (positive integer; default `1`), `pageSize` (one of `5`, `10`, `25`, `50`, `100`; default `5`).                            | `200` `{ "activities": Activity[], "page": number, "pageSize": number, "totalRecords": number, "totalPages": number }` | `400` for invalid pagination; `401`; `500`. Out-of-range pages are clamped to the last page, or page 1 when there are no records. |
| `POST /api/activities`                 | Activity object.                                                                                                                           | `201` `{ "id": number }`                                                                                               | `400` invalid activity; `401`; `403` untrusted origin; `429` demo activity limit; `500`.                                          |
| `PUT /api/activities/{id}`             | Positive integer path ID; complete activity object (omitted optional fields clear to `null`, and `application_filed` defaults to `false`). | `200` `{ "id": number }`                                                                                               | `400`; `401` (including an expired demo session); `403`; `404`; `500`.                                                            |
| `PATCH /api/activities/{id}/rejection` | `{ "rejected": boolean }`                                                                                                                  | `200` `{ "id": number }`                                                                                               | `400`; `401` (including an expired demo session); `403`; `404`; `500`.                                                            |
| `DELETE /api/activities/{id}`          | Positive integer path ID; no body.                                                                                                         | `200` `{ "id": number }`                                                                                               | `400`; `401` (including an expired demo session); `403`; `404`; `500`.                                                            |
| `POST /api/activities/export`          | `{ "ids": [positive integer, ...] }`; one to 10 unique IDs.                                                                                | `200` `{ "activities": Activity[] }`                                                                                   | `400` invalid selection; `401`; `403`; `404` if any selected record is unavailable; `500`.                                        |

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

### cURL: sign in and list activities

Supply a real trusted application origin and use a private cookie-jar file. Replace placeholders locally; do not paste credentials into shared logs or commit cookie files.

```sh
APP_ORIGIN='https://twc.local.com:5174'

curl --fail-with-body \
  --cookie-jar ./twc-cookies.txt \
  --header "Origin: ${APP_ORIGIN}" \
  --header 'Content-Type: application/json' \
  --data '{"email":"<account-email>","password":"<account-password>"}' \
  "${APP_ORIGIN}/api/auth/login"

curl --fail-with-body \
  --cookie ./twc-cookies.txt \
  "${APP_ORIGIN}/api/activities?page=1&pageSize=10"
```

`curl --data` sends a `POST`, so the first request logs in. The second request is a `GET` and uses the saved cookie. Delete the cookie file securely after use.

### cURL: create an activity

```sh
curl --fail-with-body \
  --cookie ./twc-cookies.txt \
  --header "Origin: ${APP_ORIGIN}" \
  --header 'Content-Type: application/json' \
  --data @activity.json \
  "${APP_ORIGIN}/api/activities"
```

Put a valid activity object in `activity.json`; keep any real personal or account data out of source control.

### JavaScript: same-origin browser call

```js
const response = await fetch('/api/activities?page=1&pageSize=10', {
  credentials: 'same-origin',
})

if (response.status === 401) {
  // The session has expired or the user is signed out.
  throw new Error('Authentication is required.')
}

if (!response.ok) {
  const problem = await response.json()
  throw new Error(problem.error ?? 'Unable to load activities.')
}

const page = await response.json()
```

For state-changing requests, add the JSON content type and body. A browser-generated `Origin` header is supplied automatically:

```js
const response = await fetch('/api/activities', {
  method: 'POST',
  credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(activity),
})
```

## External services and operational dependencies

| Dependency               | Used for                                                                                                 | Configuration                                                                              |
| ------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| MySQL                    | Accounts, password/session tokens (stored as hashes), activity records, demos, and reminder queue state. | `DB_*` values for the API; separate least-privilege users for reminder and cleanup jobs.   |
| SMTP server              | Registration verification, password reset, email changes, and reminder delivery.                         | `SMTP_*` settings. They are read when mail is first needed, not as a startup health check. |
| TWC payment-request site | Linked from reminder email content.                                                                      | The destination URL is embedded in the reminder message; this is not an API integration.   |

The application does not call an external REST or GraphQL service. Demo requests use server-side MySQL records and a configured regular account as the data template.

## Errors and status codes

| Status | Meaning in this API                                                                                            |
| ------ | -------------------------------------------------------------------------------------------------------------- |
| `200`  | Request succeeded with a JSON response.                                                                        |
| `201`  | Resource created (registration, demo session, or activity).                                                    |
| `202`  | Verification-resend or password-reset request accepted; responses are deliberately generic.                    |
| `204`  | Logout succeeded; no response body.                                                                            |
| `400`  | Malformed JSON or invalid request field, path ID, pagination value, or token.                                  |
| `401`  | Authentication is missing/invalid/expired, or credentials are incorrect.                                       |
| `403`  | Mutation origin is absent/untrusted, registration is disabled, or a demo session attempted account management. |
| `404`  | Unknown API route or requested account/activity is unavailable to the current user.                            |
| `409`  | State conflict, such as a duplicate account, active session, reused demo request key, or changed demo session. |
| `413`  | JSON request body exceeds 64 KiB.                                                                              |
| `429`  | Rate limit or demo activity/account capacity reached. Rate-limited responses may include `Retry-After`.        |
| `500`  | An operation failed unexpectedly; the response contains a generic error message.                               |
| `503`  | A feature is unavailable or required email/demo service configuration failed.                                  |

Errors returned by API routes use `{ "error": string }`. A malformed JSON request receives `400` with `Request body must be valid JSON.` An oversized body receives `413` with `Request body is too large.` Unknown `/api` routes receive `404` with `API route was not found.` Some service failures are logged on the server while the client receives a generic message.

## Security and troubleshooting notes

- Use HTTPS in production; the application rejects an HTTP `APP_BASE_URL` when `NODE_ENV=production`.
- Preserve same-origin cookie handling and the `Origin` header for mutations. `403` generally indicates an absent or untrusted origin.
- `401` means authentication is missing, invalid, or expired. For demos, the client also watches demo-session response headers to detect a changed/ended session.
- `429` responses may include `Retry-After`; reduce request frequency and retry after the indicated interval.
- `413` means a JSON body exceeded the 64 KiB limit; reduce the request size.
- `400` on a JSON request can indicate malformed JSON or a failed field validation. The error body explains which case applies.
- The health route returns process status only; it is not a complete readiness check for MySQL or SMTP.
- There is no public API schema or compatibility/versioning policy in the repository. Treat these contracts as the current implementation rather than a promise of backward compatibility.
