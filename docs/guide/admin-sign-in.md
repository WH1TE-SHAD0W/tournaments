# Admin: signing in, resetting the password, verifying the email

For the two admin accounts of the event (ADM-001). There is no sign-up: the accounts and their first
passwords are set in the server's `.env`, and the server creates them when it
starts.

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
