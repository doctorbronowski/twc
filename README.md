# TWC Work Search Activity

TWC Work Search Activity helps people record and manage their work-search
activities in one place.

## Features

- **Account access:** When registration is enabled in production, create an
  account, verify an email address, sign in, and recover a forgotten password.
  Signed-in users can change their email or password, schedule reminders, and
  deactivate their account.
- **Activity entry:** Record the date, job source, job title, employer or agency
  details, whether an application was filed, whether a rejection was received,
  and additional results or notes. Records can be edited or deleted.
- **Browse and update:** View activity details and browse all records in
  paginated results ordered by activity date, employer or agency, and job
  title. Mark whether a rejection was received directly from the results list.
- **Export and print:** Select up to 10 activities across pages, review their
  details, and print them or save them as a PDF.
- **Email reminders:** Set a recurring payment-request date to receive an email
  reminder every 14 days, one day before each scheduled date. Reminders can be
  changed or cleared from Manage Account.
- **Optional demo:** When enabled in production, visitors can explore the app
  with temporary sample data. Demo sessions end after five minutes of
  inactivity; account management is unavailable in demo mode.

## Privacy and account data

Each signed-in account can access only its own work-search activities. Demo
activities are temporary and separate from regular account data. Do not enter
sensitive information while using a demo.

Deactivating an account blocks sign-in but does not delete its account or
activity records. Reactivation requires administrator assistance.

## Production behavior

The production application serves its web interface and API from the same site.
Optional demo access, email delivery, and scheduled reminders depend on the
production configuration and services being enabled.
