# Budget Planner cloud (Supabase)

The app works fully offline without this. Connecting a Supabase project adds:

- **Sign-in with email (or username) and password.** New accounts confirm their email once with a 6-digit code. "Forgot password?" and "Email me a sign-in code" also use 6-digit codes, because codes work inside the installed app and links don't.
- **Sync across devices.** Each device keeps a full offline copy, and changes upload a moment later.
- **Shared budgets.** A partner joins with an invite code, sees changes live, and entries show who added them.
- **Long-term trends** (Insights → Long-term trends). These cover every month, from every device and partner.
- **Change history.** Settings → Account & sync → Recent activity. The cloud keeps the last 30 copies of each month, and you can put an earlier one back.
- **Feedback.** Messages are stored in the `feedback` table, with spam limits.
- **Usage numbers for the owner.** In the SQL editor, run `select * from app_stats;`.

## What is stored

| Table | What | Who can see it |
| --- | --- | --- |
| `households` / `household_members` | One budget, and the people in it | Its members |
| `budget_docs` | `settings` and one row per month (`m-YYYY-MM`), the same format as on the device | Its members |
| `budget_doc_versions` | The last 30 earlier copies of each month | Its members |
| `month_summaries` | Totals per month, used for Trends | Its members |
| `profiles` | Name, language and colors (these follow the person) | Only that person |
| `usernames` | Optional usernames for sign-in | Nobody directly. `login_email()` returns the account's email only when the password is right; failed tries are limited per username and per network address |
| `feedback` | Messages sent from the app | Nobody through the app; the owner reads it in the dashboard |

Every table has Row Level Security. The publishable (anon) key in `js/constants.js` is public by design. It cannot read anything without a signed-in member, and even then only that member's own budget. Receipt photos and device settings (PIN lock, etc.) never leave the device.

## Setting up a project

1. **Create the database.** Run the migrations in `supabase/migrations`, in order:
   - With the CLI: `supabase link --project-ref <ref>`, then `supabase db push`.
   - Without the CLI: paste each file into **Dashboard → SQL Editor → New query** and click **Run**.
2. **Configure sign-in.** Apply `supabase/config.jsonc` with `supabase config push`, or set the same values by hand:
   - **Authentication → URL Configuration:**
     - Site URL: `https://richardalonso.github.io/BudgetApp/`.
     - Add the same address under Redirect URLs.
   - **Authentication → Emails → Templates:** in *Confirm signup* and *Magic link*, include `{{ .Token }}` (copy `supabase/templates/code.html`); in *Reset password*, copy `supabase/templates/recovery.html`. On the free plan this is only possible after step 3 (your own email sender). Until then, the email contains a sign-in link, which also works.
   - **Authentication → Providers → Email:** turn on, with *Confirm email* on, an email code length of 6 and a minimum password length of 8.
3. **Send real emails (needed before inviting other people).** Supabase's built-in sender is for testing only. It sends a few emails an hour, and only to your Supabase team's addresses.
   - Set up a free SMTP sender, for example Resend, Brevo or Amazon SES.
   - Add it under **Authentication → Emails → SMTP Settings**.
   - Then raise **Authentication → Rate Limits → emails per hour**.
4. **Connect the app.** In `js/constants.js`, set `SUPABASE_URL` and `SUPABASE_ANON_KEY` (the publishable key).
   - Leave both empty to keep the app 100% local.
   - Never put the secret or service_role key in the app.

## Files

- `migrations/20261217000000_init.sql`: tables, security rules, household actions, and versioned saves (`push_docs`).
- `migrations/20261217010000_reports_history.sql`: month summaries, `budget_report()`, change history, `recent_activity()`, and `app_stats`.
- `migrations/20261217020000_hardening.sql`: tighter function permissions and indexes.
- `migrations/20261217030000_usernames.sql`: optional usernames, username sign-in (`login_email()`) with a limit on failed tries.
- `config.jsonc`: auth settings (site URL, 6-digit codes, password length, email templates).
- `templates/code.html`: the sign-up and sign-in code email.
- `templates/recovery.html`: the password reset code email.
