# Admin: signing in, resetting the password, verifying the email

For organisers and the platform admins (ADM-001, ADM-009, ADM-010). The platform admins' accounts and their
first passwords are set in the server's `.env`, and the server creates them when it starts (an existing account
with such an email becomes a platform admin). Organisers sign up themselves.

## Sign up as an organiser
1. On `/admin/sign-in` press **Nemáte účet? Zaregistrujte sa ako organizátor** (or open `/admin/sign-up`).
2. Enter your name, email and a password (12 to 128 characters) twice, and press **Vytvoriť účet**. The page
   then always says to check your email, whether or not the email already has an account.
3. Open the link in the email (valid for 24 hours). It ends on `/admin/email-verified`, which says the email is
   verified (or that the link is bad, with a form for a new one). Only then can the account sign in.
4. The account is **pending**: after signing in it sees **Účet čaká na schválenie** instead of the console, with
   **Skontrolovať znova** and **Odhlásiť sa**. The page checks by itself every minute and opens the console once a
   platform admin approves the account. A rejected account sees **Účet nebol schválený**, never creates a
   tournament, and its email cannot sign up again.
5. One address can try 10 sign-ups per hour (`SIGNUP_RATE_LIMIT`), failed tries included; then the page says how
   long to wait.

The server side is `POST /api/auth/sign-up/email` (email, password, name, `callbackURL`).

## Approve organisers (platform admins)
Platform admins see the section **Účty** (title **Schvaľovanie účtov**) in the console; organisers do not, and
the address `/admin/accounts` tells them it is for platform admins only. It lists the verified accounts that
wait, oldest first, with name, email and sign-up date. **Schváliť** or **Zamietnuť** asks for a confirmation
first; a rejection cannot be undone. After the decision the line above the list says what happened, and the
account leaves the list. If another platform admin decided first, the screen says so and reads the list again.
No email goes out about a new sign-up: check the list. Each decision is written to the audit log with your email.

The server side is `GET /api/admin/accounts/pending` and `POST /api/admin/accounts/<id>/approve` or `/reject`
(with an `x-request-id`).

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
   back to the page you asked for after you sign in). **Pre organizátorov** in the header of `/`, `/turnaje` and `/navod`
   opens the same screen (DSH-014). **Admin** in a tournament's header (`/t/<id>/admin`)
   signs you in straight to that tournament's console. With exactly one active tournament, a signed-out
   `/admin` does the same; signed in, `/admin` stays the tournament list (PLT-014).
2. Enter your email and password and press **Prihlásiť sa**.
3. A wrong email and a wrong password give the same message on purpose. After too many wrong tries the screen
   shows how long to wait.
4. If you are already signed in, the screen offers to continue to the console or to sign out.

**Sign out** with **Odhlásiť sa** at the top of the console (under 1200 px it is the last entry of **Menu**), with **Odhlásiť sa** in the header of `/`, `/turnaje` or `/navod`,
or with **Odhlásiť sa (admin)** in a tournament's header (DSH-015). If your session ends while a page is open (for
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
