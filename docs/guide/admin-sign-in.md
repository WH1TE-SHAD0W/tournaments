# Admin: signing in, resetting the password, verifying the email

For organisers and the platform admins (ADM-001, ADM-009, ADM-010). The platform admins' accounts and their
first passwords are set in the server's `.env`, and the server creates them when it starts (an existing account
with such an email becomes a platform admin). Organisers sign up themselves.

## Sign up as an organiser (server side; the screen comes with #1032)
1. Send email, password (12 to 128 characters) and name to `POST /api/auth/sign-up/email`. The answer is the
   same whether or not the email already has an account; a new account gets a verification email.
2. Open the link in the email; only then can the account sign in.
3. The account is **pending**: it can sign in, but creating a tournament is refused until a platform admin
   approves it. A rejected account can still sign in but never creates a tournament, and its email cannot sign
   up again.
4. One address can try 10 sign-ups per hour (`SIGNUP_RATE_LIMIT`), failed tries included; then it waits.

## Approve organisers (platform admins)
`GET /api/admin/accounts/pending` lists the verified accounts waiting, oldest first (email, name, sign-up date).
`POST /api/admin/accounts/<id>/approve` or `/reject` (with an `x-request-id`) decides one; it is written to the
audit log with your email. No email goes out about a new sign-up: check the list. The screen comes with #1032.

## Your tournaments (server side; the screens come with #1033)
- `GET /api/admin/tournaments` lists your tournaments (a platform admin sees all of them, with each owner's
  email), newest date first, then by name; archived ones stay in the list with the state `Archived`.
- `POST /api/admin/tournaments` with `name`, `date` (`YYYY-MM-DD`) and `venue` creates one in Draft, owned by
  your account, with the default divisions. A pending or rejected account is refused.
- `POST /api/admin/tournaments/<id>/archive` archives a Completed tournament: it leaves `/turnaje`, but its data
  and links keep working. Only a platform admin can undo it with `/unarchive`.
- `DELETE /api/admin/tournaments/<id>` deletes a Draft tournament that has no players at all; any other is refused.
- Every one of these writes (with an `x-request-id`) goes to the audit log with your email. Another organiser's
  tournament answers as if it did not exist.

## Sign in
1. Open `/admin/sign-in` (any address under `/admin` sends you there when you are signed out, and brings you
   back to the page you asked for after you sign in).
2. Enter your email and password and press **Prihlásiť sa**.
3. A wrong email and a wrong password give the same message on purpose. After too many wrong tries the screen
   shows how long to wait.
4. If you are already signed in, the screen offers to continue to the console or to sign out.

**Sign out** with the button at the top of the console. If your session ends while a page is open (for
example because it expired, or because the password was reset elsewhere), you are sent to the sign-in screen with a message and brought back to
the same page after signing in.

## Forgotten password
1. On the sign-in screen press **Zabudli ste heslo?** and enter your email.
2. The screen always answers the same way, whether or not the address belongs to an account: "if the email
   belongs to an account, we send a link". If no mail arrives, check the address and ask the person who runs the
   server whether email sending is set up.
3. Open the link from the email (valid for one hour), enter the new password twice (at least 12 characters)
   and press **Nastaviť heslo**. You are taken to the sign-in screen. A link that is expired or already used
   shows a message with a button to ask for a new one.

## Email verification
An account must have a verified email before it can sign in. The accounts the server creates from `.env` are
treated as verified. If the sign-in screen says the email is not verified, press **Poslať overovací odkaz
znova** and open the link in the new email (valid for 24 hours). The link ends on a page that says the email is
verified, with a link back to sign-in.
