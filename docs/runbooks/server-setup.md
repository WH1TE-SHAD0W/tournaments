# Runbook: set up the servers, Cloudflare and secrets

For the owner. Serves #54, #71, #82, #83, #84, #72, #94 and #204. Requirements: PLT-004 item 3 and
PLT-008 items 2, 4, 5 and 6 (`docs/specs/platform.md`). Nothing is marked delivered by this page.

**State of this page:** written from the repository on 17 December 2026. Nobody has run these steps
yet. Every step is **not tried yet** unless it says otherwise. Cloudflare changes its menus often, so
settings are named by their label. If a label is different, look for the closest one and tell us.

Placeholders used below. Replace them with your own values. Never write real values into this
repository, into an issue or into a pull request.

| Placeholder | Meaning |
|---|---|
| `<domain>` | The domain you own, for example the one now at Websupport. |
| `<staging-host>` | The public host name of staging, for example `staging.<domain>`. You choose it (PLT-008 item 6). |
| `<production-host>` | The public host name of production. Chosen once staging runs. |
| `<deploy-user>` | The Linux user that runs Docker on a VM. |
| `<old-nameserver>` | A name server of the old DNS provider. |

## Needed before

| You want | Needs |
|---|---|
| The first start of a stack | #673, #690, #691 |
| An admin can sign in | #697 (its emails also need #698) |
| Real registrations | #699 |
| Web error reports | PR #672 and #699 |
| Does not block the first start | #692 (before the event), #700 (until then use a full commit SHA and a longer secret), #256 |

## Known problems that block a first start

These are in the code on `main` today. Until they are fixed, a stack will not run end to end. The
steps below are still correct, but you will see the errors listed here. Do not fix them by editing
files on the VM.

| What you will see | Cause | Issue |
|---|---|---|
| `migrate` fails: `Cannot find module .../apps/server/dist/db/migrate.js`. `app` never starts. | The file does not exist. All three Compose files call it (`compose/compose.yml` line 30, `compose/staging.yml` line 33, `compose/production.yml` line 33). | #690 |
| `app` stops at start and prints an invalid variable name such as `TURNSTILE_SITE_KEY (too_small)`. | Compose passes unset optional values as empty text, and the server rejects empty text (`apps/server/src/lib/env.ts` lines 79, 80, 86; Compose lines 47 to 49 in `compose/compose.yml`, lines 51 to 53 in the other two). | #691 |
| You set `REFEREE_COOKIE_SECRET` and nothing changes. | The referee sign-in signs its cookie with `BETTER_AUTH_SECRET` (`apps/server/src/modules/scoring/auth.ts` line 20). | #692 |
| The image crashes when it starts. | A startup fault in the image. The fix is waiting for your decision. | #673 |
| The web app has no Sentry reports, and the Turnstile box on the registration page uses a test key. | The `Dockerfile` has no build arguments and `.github/workflows/image.yml` passes none. See "Build values for the web app". | #699 (#672 adds the Sentry code). |
| Verification and reset emails are never sent. | Compose does not pass the `SMTP_*` values, so the mailer uses a dummy transport that sends nothing (`apps/server/src/lib/mailer.ts` lines 16 to 30). See "Step 4". | #698 |
| `IMAGE_TAG=latest` fails: manifest unknown. | The image workflow tags only with the full commit SHA (`.github/workflows/image.yml` lines 30 to 31). There is no `latest` tag. | #700 |

## Order of the steps

```
Step 0  Decide and collect            (before anything)
Step 1  DNS to Cloudflare             #54    first, mail must keep working
Step 2  Prepare the two VMs           #71    can run at the same time as step 1
Step 3  Tunnels and DNS records       #82    needs step 1; gives the tunnel token
Step 4  SMTP mailbox                  #83    needs step 1
Step 5  Turnstile keys                #84    needs step 1
Step 6  Sentry projects               #72    needed before the first start until #691 is merged
Step 7  Write the .env files          #204   needs steps 2 to 6
Step 8  Start the stack and check it  #204
Step 9  Edge rate limits              #94    needs step 3
Step 10 Final checks                  before the 28 December rehearsal
```

Do staging first. Do production only after staging works (`context.md` section 8, item 10).

---

## Step 0. Decide and collect

You need to know these before you start. They are facts only you have.

1. The domain and who runs its DNS now. The issues say Websupport.
2. The staging host name (`<staging-host>`). The repository must not name it.
3. Which Cloudflare plan you use. The free plan is enough for the DNS and the tunnels. It limits the
   rate limiting rules to one rule (see step 9).
4. Which operating system the two VMs run. This page does not choose one.
5. How you reach a VM (the way in is not through the internet; see step 2).
6. Whether DkIT allows this data on its cluster. `context.md` section 8, item 9 is still open. If the
   answer is no, stop and tell us.

---

## Step 1. Move the DNS to Cloudflare without breaking mail (#54)

Goal: Cloudflare answers DNS for `<domain>`, and mail for `<domain>` keeps working the whole time.

Mail records are MX (where mail is delivered), SPF (who may send mail, a TXT record that starts with
`v=spf1`), DKIM (the signing key, a TXT or CNAME record under `<selector>._domainkey`) and DMARC (the
policy, a TXT record at `_dmarc`). If one of them is missing after the move, mail is lost or goes to
spam.

### 1.1 Save the old records

1. Open the DNS page of the old provider. Write down or export every record: type, name, value,
   priority, TTL. Take a screenshot too. Keep these files outside the repository.
   *Not tried yet. The menus of the old provider are not described here.*
2. Lower the TTL of the MX, SPF, DKIM and DMARC records to the smallest value the provider allows.
   Do this at least one day before the move. A low TTL makes a correction fast.
   Keep the old DNS zone and the account at the old provider active until the move is proven (end
   of step 1.5). Do not cancel them earlier.
3. If DNSSEC is on for `<domain>`, turn it off at the registrar now, at least one day before the
   move. Resolvers remember the DS record (the DNSSEC link at the registry) for its TTL. Wait that
   long. Then check:

```
dig +short DS <domain>
```

   You should see no output. Do not go to step 1.4 while a DS record is shown. A zone that moves
   with DNSSEC still on can become unreachable for validating resolvers. *Not tried yet.*
4. From any computer with `dig` (a DNS lookup tool), save what the world sees now. Replace
   `<selector>` with the DKIM selector in your records. If you do not know it, look at the DKIM record
   name in the old DNS page.

```
dig +short MX <domain>                          > before-mx.txt
dig +short TXT <domain>                         > before-spf.txt
dig +short TXT <selector>._domainkey.<domain>   > before-dkim.txt
dig +short CNAME <selector>._domainkey.<domain> >> before-dkim.txt
dig +short TXT _dmarc.<domain>                  > before-dmarc.txt
```

You should see: MX lines with a priority and a mail host, one TXT line starting with `"v=spf1`, a DKIM
TXT or CNAME value, and a TXT line starting with `"v=DMARC1`. If a file is empty, that record does not
exist today. Write that down, so you do not look for it later.

If it fails: `dig` is not installed. On Windows use `nslookup -type=MX <domain>` and
`nslookup -type=TXT <domain>`.

5. Send a test mail from an outside address to every mailbox on `<domain>`, and from each mailbox to
   an outside address. Open the received message and look at "show original" or "view headers".
   Write down `spf=pass` and `dkim=pass` if they are there.

### 1.2 Add the domain to Cloudflare

Official guide: <https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/>

1. Log in to the Cloudflare dashboard. Go to **Domains** and select **Onboard a domain**.
2. Enter `<domain>` and choose the option that scans for existing DNS records. Choose the **Free**
   plan. Select **Continue**.
3. Open the **DNS Records** page of the new domain.

You should see: a list of records that Cloudflare found. *Not tried yet.*

### 1.3 Compare every record

1. Put the saved old records next to the list in Cloudflare. Every old record must be there. Add the
   missing ones by hand.
2. Set the **Proxy status** of every MX, SPF, DKIM and DMARC record, and every record that points to
   a mail server, to **DNS only** (gray cloud). Mail does not work through the Cloudflare proxy.
3. Check the other records too (`www`, web mail, verification TXT records). A record you forget can
   break a service you do not remember.
4. Do not add the tunnel records yet. They come in step 3, after you have checked mail.

You should see: the same number of MX, TXT and CNAME records as before, all gray for mail.

If it fails: a record is missing and you notice it later. Add it in Cloudflare. The old provider
still holds the original until you change the name servers, so you can copy from there.

### 1.4 Switch the name servers

1. In the Cloudflare **DNS Records** or **Overview** page, read the two name servers Cloudflare gave
   you.
2. Check that DNSSEC is off and that `dig +short DS <domain>` prints nothing (step 1.1, point 3).
3. Replace the name servers with the two from Cloudflare. Type them exactly.
4. Wait. Cloudflare says it can take up to 24 hours. The domain shows **Active** on the **Domains**
   page, and Cloudflare sends an email.

You should see: **Active**. From any computer:

```
dig +short NS <domain>
```

The answer lists the two Cloudflare name servers.

If it fails: the zone stays in "Pending Nameserver Update". Check that the registrar saved the new
name servers and that no old ones remain.

### 1.5 Check mail after the move

Repeat the five `dig` commands of step 1.1, but write to `after-*.txt`, then compare:

```
diff before-mx.txt after-mx.txt
diff before-spf.txt after-spf.txt
diff before-dkim.txt after-dkim.txt
diff before-dmarc.txt after-dmarc.txt
```

You should see no output. The order of MX lines can differ, and so can the order of several TXT
values. That is fine. A different value is not.

Also ask the old name server directly, to be sure the old and the new answers agree:

```
dig +short MX <domain> @<old-nameserver>
```

Then send the test mails of step 1.1 again, in both directions. Look for `spf=pass` and
`dkim=pass` again. Only continue to step 3 when all mail arrives.

### 1.6 Go back

If mail breaks:

1. First try the quick repair. Correct or add the wrong record in Cloudflare. This takes effect as
   fast as the record's TTL.
2. Only if that is not possible, put the old name servers back at the registrar and remove the
   Cloudflare ones. This is slower. It depends on the TTL of the name server records at the registry,
   and you cannot lower that TTL. It can take up to a day. Mail is back when
   `dig +short NS <domain>` shows the old name servers. This is why the old zone and account must
   stay active until the move is proven.
3. Turn DNSSEC on again only if it was on before, and only after the name servers are stable.

Mail sent while a record is wrong can be delayed, but it can also bounce for good. Sending servers
retry for some days, but one wrong MX record can make some of them give up at once. Do the move
outside busy hours and check mail at once.

When mail works and the domain is stable, set the TTLs back to a normal value.

---

## Step 2. Prepare the two VMs (#71)

Goal: two VMs, `<staging-host>` and `<production-host>` each on its own VM, with Docker and Compose,
a place for the `.env` file, and no inbound ports (PLT-008 items 2 and 5).

Do the same on both VMs. Do staging first. *All of step 2 is not tried yet.*

### 2.1 What must be installed

| Needed | Why | How to check |
|---|---|---|
| Docker Engine | Runs the containers. | `docker --version` |
| Docker Compose plugin (v2) | The files in `compose/` use `depends_on` with `condition` and `${VAR:?message}`. | `docker compose version` |
| `git` | To get the Compose files. The repository is public, so no login is needed. | `git --version` |
| `openssl` | To generate secrets (step 7). | `openssl version` |
| `dig` and `curl` | For the checks. | `curl --version` |

Install Docker Engine and the Compose plugin from Docker's official guide for your operating system:
<https://docs.docker.com/engine/install/>. Docker lists the supported systems on that page (for
example Ubuntu LTS). Use their apt repository steps, not a copied script.

Check that it works:

```
sudo docker run hello-world
```

You should see a message that starts with "Hello from Docker!". If it fails, read the error. The most
common causes are no internet access from the VM, or a proxy.

Docker commands need `sudo`, or `<deploy-user>` must be in the `docker` group. Docker explains the
group here: <https://docs.docker.com/engine/install/linux-postinstall/>. Only `<deploy-user>` should
be in that group, because the group gives root rights over the VM.

### 2.2 The image from GHCR

The image is `ghcr.io/wh1te-shad0w/tournaments:<tag>` (`compose/.env.example` line 2). GitHub
Actions pushes it, and the tag is the full 40-character commit SHA (`.github/workflows/image.yml`).

Only you know whether the package is public. Check on GitHub: the repository page, **Packages**, the
package, **Package settings**. Choose one:

- Make the package **Public**. Then the VM needs no login. This is the simplest way, and we
  recommend it.
- Or keep it private and log in on each VM with a GitHub token that has only the `read:packages`
  scope: `docker login ghcr.io -u <github-user>`. Docker asks for the token. Do not put the token on
  the command line, and do not store it in the repository. Docker normally stores the token on the
  VM without encryption, in `~/.docker/config.json`. That is why a public package is better.

Check: `docker pull ghcr.io/wh1te-shad0w/tournaments:<tag>`. You should see "Status: Downloaded
newer image" or "Image is up to date". If you see "denied" or "unauthorized", the package is private
and you are not logged in. If you see "manifest unknown", the tag does not exist. Find a real tag
under **Packages** on GitHub.

### 2.3 Folders and the place for `.env`

```
sudo mkdir -p /srv/tournaments
sudo chown <deploy-user>: /srv/tournaments
cd /srv/tournaments
git clone https://github.com/WH1TE-SHAD0W/tournaments.git repo
```

You should see a folder `/srv/tournaments/repo/compose` with `staging.yml`, `production.yml`,
`init.sql` and `.env.example`. The `.env` file goes in `/srv/tournaments/.env`, next to `repo`, not
inside it. This keeps it outside the repository (PLT-008 item 4), and `git pull` never touches it.

To deploy a newer version of the Compose files later: `git -C /srv/tournaments/repo pull`.

### 2.4 Who may read the `.env`

Only `<deploy-user>` may read it. Log in as `<deploy-user>` first. Create the empty file with the
right rights *before* you put any secret in it. This command refuses to touch a file that already
exists, because `install` would empty it:

```
cd /srv/tournaments
[ -e .env ] && echo "already exists, stop" || install -m 600 /dev/null .env
ls -l .env
```

You should see `-rw-------` and `<deploy-user>` as the owner. Nobody else can read it. Check later
with `stat -c '%a %U' /srv/tournaments/.env`. The answer must be `600 <deploy-user>`.

Keep a copy of the secrets in a password manager, because nothing else holds them. Do not copy the
file to a chat, an email or an issue. Do not print it with `cat` in a shared
terminal.

### 2.5 No inbound ports

The Compose files publish no ports. They use `expose`, which opens a port only inside Docker's own
network. The cloudflared containers connect outward to Cloudflare, so nothing needs to reach the VM
from the internet.

Check the files (no output means no published ports):

```
grep -n "ports:" /srv/tournaments/repo/compose/staging.yml /srv/tournaments/repo/compose/production.yml
```

You should see no output. Do not use `compose/dev.yml` on a server. It publishes port 5432.

Check what the VM listens on, after the stack runs (step 8):

```
sudo ss -tlnp
```

You should see no Docker-published port (nothing for `3000` or `5432` on `0.0.0.0` or `[::]`). The
only port you may see is the one for your own way in to the VM (for example SSH). That port must not
be reachable from the internet. Ask whoever runs the DkIT network to confirm this. It is outside the
repository and this page cannot check it.

Check from outside: from a computer that is not on the DkIT network, look at the VM's address with a
port scanner such as `nmap -Pn <vm-address>`. You should see no open port. *Not tried yet. Only you
know the VM address, and DkIT may have rules about scanning. Ask first.*

If a firewall runs on the VM, it should block inbound traffic by default. Check with
`sudo ufw status` if `ufw` is installed. *Not tried yet.*

---

## Step 3. Create the tunnels and DNS records (#82)

Goal: one tunnel per stack (staging, production). Each tunnel has two replicas, which are the two
`cloudflared` containers in the Compose file. Both containers use the same token.

Needs step 1 done and mail checked. Official guide:
<https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/>.
*All of step 3 is not tried yet.*

1. In the Cloudflare dashboard go to **Networking**, then **Tunnels** (it may also be under
   **Zero Trust**, **Networks**). Select **Create a tunnel**.
2. Name it, for example `tournaments-staging`. Select **Create Tunnel**.
3. The page shows an install command for your operating system. **Do not run it.** The Compose file
   runs `cloudflared` for you. Copy only the token, which is the long text after `--token` (or after
   `service install`). It starts with `eyJ`. This is a secret. Paste it directly into the `.env` file
   in step 7. Do not put it in a chat or an issue.
4. Select **Continue** or go to the tunnel's **Routes** tab. Select **Add route**, then **Published
   application**.
5. Enter the subdomain and **Domain** that make `<staging-host>`.
6. In **Service URL** enter `http://app:3000`. `app` is the service name in the Compose file, and
   `3000` is `PORT` (default 3000, `compose/compose.yml` line 42). If you change `PORT`, change this
   URL too.
7. Select **Add route**. Cloudflare creates the DNS record for `<staging-host>` for you. Check it on
   the **DNS Records** page: it is a CNAME to the tunnel and it is **Proxied** (orange cloud). This
   is the only proxied record you need. Leave all mail records gray.
8. Repeat for production with its own tunnel, its own token and `<production-host>`.

You should see: the tunnel with the status **Inactive** until the stack runs. After step 8 it shows
**Healthy** and two connectors.

If it fails: after step 8 the status stays **Down** or **Inactive**. Run
`docker compose ... logs cloudflared-1` (see step 8 for the full command) and look for the reason.
The common causes are a wrong token (copied with a missing character) or a VM that cannot reach the
internet on outbound port 7844.

---

## Step 4. The SMTP mailbox for admin emails (#83)

Goal: a mailbox on `<domain>` that the app uses to send verification and reset emails
(ADM-001 item 1). Needs step 1 done.

*Not tried yet. Which mail service hosts the mailbox is your decision, so this page does not describe
its menus.*

1. Create a mailbox, for example `noreply@<domain>`, at your mail provider. Use a long password.
2. Find the provider's outgoing mail (SMTP) settings: the host name, the port, and whether it uses
   user name and password. Use the **submission port 587**, which starts without encryption and
   upgrades with STARTTLS. The code gives Nodemailer only host, port and login
   (`apps/server/src/lib/mailer.ts` lines 17 to 24) and does not set `secure`. Port 465 (encryption
   from the first byte) is not set up in the code, so use 587. We did not test 465.
3. Check that the VM can reach the server (after step 2):

```
openssl s_client -starttls smtp -connect <smtp-host>:587 -crlf
```

You should see a certificate and a line starting with `250`. Type `QUIT` to leave. If it hangs, the
VM cannot reach that port. Some networks block outbound SMTP. Ask whoever runs the DkIT network.

4. The values go into `.env` in step 7: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`,
   `SMTP_FROM`. `SMTP_FROM` is the sender address, for example `noreply@<domain>`. Make sure this
   address passes SPF and DKIM of `<domain>`. Your mail provider explains how.

**Known problem (#698):** `compose/*.yml` does not pass any `SMTP_*` value to the app. Until it does,
the app cannot see them, and it uses a dummy transport that writes the mail to nowhere. You will see
no error. The log shows "Email sent successfully" and no mail arrives. Also, admin sign-in does not
work until #697 is merged, so you cannot trigger a mail from the app yet.

---

## Step 5. The Turnstile keys (#84)

Goal: one Turnstile widget per host name. It keeps bots from the registration form (REG-002 item 3).
Official guide: <https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/>.
*Not tried yet.*

1. In the Cloudflare dashboard open the **Turnstile** page. Select **Add widget**.
2. **Widget name:** `tournaments-staging`.
3. **Hostname management:** add `<staging-host>` only. Do not add `localhost` to the real widget.
4. **Widget mode:** **Managed**.
5. **Region:** Cloudflare says you cannot change this later. Choose the region of your visitors
   (**Rest of World** unless you are told otherwise).
6. Select **Create**. Copy the **site key** (public) and the **secret key** (private).
7. Repeat for `<production-host>`.

There are two widgets but one image, so one site key cannot serve both hosts. How the site key per
host reaches the build is part of #699.

Where the values go:

| Key | Variable | Where it is used |
|---|---|---|
| Site key | `VITE_TURNSTILE_SITE_KEY` | When the web app is **built** (`apps/web/src/features/registration/PlayerRegistration.tsx` line 41). The server does not read `TURNSTILE_SITE_KEY`. |
| Secret key | `TURNSTILE_SECRET_KEY` | In the `.env` on the VM. The server uses it to check each token (`apps/server/src/modules/registration/turnstile.ts`). |

The site key is public by design. The secret key is not. Never put it in the repository.

**Known problem (#699):** the `Dockerfile` has no build argument for `VITE_TURNSTILE_SITE_KEY`, and
the image workflow passes none. The registration page therefore always uses Cloudflare's public
test key `1x00000000000000000000AA` (the fallback on that line). A real secret key rejects tokens made
with the test key. You will see the registration form answer with the error code `TURNSTILE_FAILED`
(HTTP 403).

Until that is fixed, on **staging only**, you can use Cloudflare's public test pair from `.env.example`
(lines 10 and 11 of the `.env.example` in the repository root). **These test keys accept everybody,
including bots.** Never use them in production. They must be gone from staging before real
registrations start. With an empty
`TURNSTILE_SECRET_KEY` the server rejects every registration
(`turnstile.ts` lines 9 to 14).

---

## Step 6. The Sentry projects and DSNs (#72)

Goal: two free Sentry projects, one for the server and one for the web app (PLT-006). A DSN is the
address that errors are sent to. *Not tried yet.* Until #691 is merged, the server stops when `SENTRY_DSN` is
empty or absent, so the DSN must be filled in before the first start. After #691 it can wait, but do
it before the freeze on 27 December.

1. Log in to Sentry. Create a project for the server (platform **Node.js**), and a second project
   for the web app (platform **React**). Use separate projects for staging and production, or use
   Sentry's environment name; this is your choice.
2. Open each project's settings and find **Client Keys (DSN)**. Copy the DSN. It looks like
   `https://<public-key>@<ingest-host>/<project-id>`. Official explanation:
   <https://docs.sentry.io/concepts/key-terms/dsn-explainer/>.
3. The server DSN goes into `SENTRY_DSN` in the VM `.env`. The web DSN goes into `VITE_SENTRY_DSN`
   when the web app is built. A DSN is not a password, but keep it out of the repository anyway.
   Both DSNs must have the **same ingest host** (pull request #672 states this rule).

The server accepts only an `http` or `https` URL that has a path (`apps/server/src/lib/env.ts`
lines 38 to 48). A DSN in the usual form passes.

**Known problems:**

- Nothing in the server code uses `SENTRY_DSN` yet. It is only checked at start. Nothing is sent.
  (PLT-006 waits for its issue.)
- The web build does not read `VITE_SENTRY_DSN` yet on `main`. Pull request #672 adds it. The
  `Dockerfile` and `.github/workflows/image.yml` pass no build argument for it (#699).
- The Content Security Policy allows only the app's own origin and Turnstile
  (`apps/server/src/lib/security-headers.ts` lines 12 to 14). A browser would block reports to Sentry.
  Pull request #672 adds the Sentry address to the policy, so this needs #672 and is not a fault.

---

## Step 7. Write the `.env` file on each VM (#204)

Needs steps 2 to 6. Do the file on each VM separately. Never use the same secrets on staging and
production. Never write a secret on the command line of a shared machine: use an editor.

1. Start from the example. Only for a **new** empty file (step 2.4), fill it from the example and
   keep mode 600. Do not run this on a file that already holds secrets, because it overwrites them:

```
cd /srv/tournaments
if [ -s .env ]; then echo "not empty, stop"; else cat repo/compose/.env.example > .env; fi
stat -c '%a %U' .env
```

   The `>` writes into the existing file, so the mode 600 stays. The example holds placeholders such
   as `changeme`. Replace every one of them. The example lacks these variables that the code reads:
   `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `ADMIN_1_EMAIL`,
   `ADMIN_1_PASSWORD`, `ADMIN_1_NAME`, `ADMIN_2_EMAIL`, `ADMIN_2_PASSWORD`, `ADMIN_2_NAME` and (at
   build time) `VITE_TURNSTILE_SITE_KEY`. Add the ones you need as new lines. Compose passes the
   SMTP and ADMIN values to the app only after #698 and #697.
   A value that contains `$`, `#` or a quote must be in single quotes, for example
   `SMTP_PASS='ab#cd$ef'`. Otherwise Compose changes it.

2. Generate each secret with the command in the table below. Run the command, copy the output into
   the editor, and close the terminal when you finish. The commands print to the screen and are not
   saved in any file.
3. Open the file in an editor and fill in the values:

```
nano /srv/tournaments/.env
```

4. Check the rights again: `stat -c '%a %U' /srv/tournaments/.env` shows `600 <deploy-user>`.
5. Check that Compose accepts the file:

```
cd /srv/tournaments
docker compose --env-file .env -f repo/compose/staging.yml config --quiet && echo OK
```

You should see `OK`. `--quiet` prints nothing else, so no secret appears on the screen. If a
required value is missing, Compose stops and says which one, for example
`POSTGRES_PASSWORD must be set in .env` (the messages are in the Compose files). Never run the same
command without `--quiet`: it prints every secret.

6. The `.env` must **not** contain `VITE_` values. Those are used when the image is built, on GitHub,
   not on the VM (see below).

### Every variable

"Server" means the value is read by the running app or by Compose on the VM (the `.env` file).
"Build" means the value is read when the web app is built into the image. The image is built by
GitHub Actions, so a build value is not set on the VM.

"In Compose?" tells you whether the Compose files pass it to the app. A value the app reads but
Compose does not pass has no effect on the VM.

| Variable | What it is | How to get it | Required? | Where | In Compose? |
|---|---|---|---|---|---|
| `APP_IMAGE` | Image name. | Leave `ghcr.io/wh1te-shad0w/tournaments`. | Optional, has a default. | Server (Compose) | Used by Compose |
| `IMAGE_TAG` | Which image to run. This is also how you roll back (PLT-008 item 3). | The full commit SHA of a build, from GitHub **Packages** or `git rev-parse` of the commit. | Required. `latest` does not exist (#700). | Server (Compose) | Used by Compose |
| `NODE_ENV` | `production` on both VMs. | Type `production`. | Optional, default `production` in Compose. | Server | Yes |
| `PORT` | Port inside the container. | Leave `3000`. If you change it, change the tunnel's Service URL. | Optional, default 3000. | Server | Yes |
| `APP_ORIGIN` | The public address, with `https://` and no path. | `https://<staging-host>`. Must be an origin: no path, no `/` at the end. | Required by Compose. The server checks the form, nothing else reads it yet. | Server | Yes |
| `POSTGRES_USER` | Database user. | Leave `tournaments`. | Optional, default `tournaments`. | Server (Compose, Postgres) | Yes |
| `POSTGRES_PASSWORD` | Database password. | `openssl rand -hex 24`. Hex has no characters that break the URL below. | Required. | Server | Yes |
| `POSTGRES_DB` | Database name. | Leave `tournaments`. | Optional, default `tournaments`. | Server | Yes |
| `DATABASE_URL` | How the app and `migrate` reach Postgres. | `postgresql://<POSTGRES_USER>:<POSTGRES_PASSWORD>@postgres:5432/<POSTGRES_DB>`. The host is `postgres`, the Compose service name. The user, password and database must equal the three values above. | Required. | Server | Yes (app and migrate) |
| `BETTER_AUTH_SECRET` | Signs admin sessions and, today, also the referee cookie. | `openssl rand -hex 32` (64 characters). The server needs at least 32 (`env.ts` line 77). | Required by Compose. | Server | Yes |
| `REFEREE_COOKIE_SECRET` | Meant to sign the referee cookie. | `openssl rand -hex 32`. At least 32 characters (`env.ts` line 78). | Required by Compose, but the code ignores it (#692). | Server | Yes |
| `TURNSTILE_SECRET_KEY` | Turnstile secret, step 5. | From the Turnstile widget. | Required for real registration. Until #691 is merged, neither empty nor absent works: fill it in. | Server | Yes |
| `TURNSTILE_SITE_KEY` | Turnstile site key. | From the widget. | The server only checks it; nothing reads it. Keep it equal to the build value. Until #691 is merged, neither empty nor absent works: fill it in. | Server | Yes |
| `SENTRY_DSN` | Where the server sends errors, step 6. | From the server Sentry project. | Optional after #691. Until #691 is merged, neither empty nor absent works: fill in a valid DSN. | Server | Yes |
| `CLOUDFLARE_TUNNEL_TOKEN` | The tunnel token, step 3. | From the tunnel page. A secret. | Required. | Server (Compose) | Yes (both `cloudflared`) |
| `SMTP_HOST` | Outgoing mail server. | From your mail provider, step 4. | Optional. Without it, no mail is sent. | Server | **No** (#698) |
| `SMTP_PORT` | Its port. | `587`, step 4. | Optional, needs `SMTP_HOST`. | Server | **No** |
| `SMTP_USER` | Mailbox login. | Mail provider. | Optional. | Server | **No** |
| `SMTP_PASS` | Mailbox password. | Mail provider. A secret. | Optional. | Server | **No** |
| `SMTP_FROM` | Sender address. | `noreply@<domain>`. | Optional. Default is `noreply@tournaments.local` (`mailer.ts` line 47), which no provider accepts. | Server | **No** |
| `ADMIN_1_EMAIL`, `ADMIN_1_PASSWORD`, `ADMIN_1_NAME`, `ADMIN_2_EMAIL`, `ADMIN_2_PASSWORD`, `ADMIN_2_NAME` | The two admin accounts (ADM-001 item 3, `context.md` section 2). | You choose them. Use long passwords. | The code reads them (`apps/server/src/modules/auth/seed.ts` lines 27 to 33) but nothing calls that function at start, and Compose does not pass them (#697). | Server | **No** |
| `BETTER_AUTH_URL` | The address Better Auth puts in its email links. | Not set anywhere in the repository. The Better Auth library may read it. Check its documentation before the first mail test. | Unknown. | Server | **No**. *Not verified.* |
| `SESSION_SECRET` | Old fallback for the referee cookie secret (`scoring/auth.ts` line 20). | Do not set it. | No. | Server | No |
| `VITE_TURNSTILE_SITE_KEY` | Turnstile site key inside the web app. | From the widget, step 5. | Optional. Without it the app uses a Cloudflare test key. | **Build** | Not applicable. The `Dockerfile` has no `ARG` for it (#699). |
| `VITE_SENTRY_DSN` | Sentry DSN inside the web app. | From the web Sentry project, step 6. Same ingest host as `SENTRY_DSN`. | Optional. | **Build** | Not applicable. Not read on `main`. PR #672. |

Variables that the repository reads only for development, tests and tooling are not for the VMs:
`BASE_URL` and `CI` (`e2e/playwright.config.ts`), and `GITHUB_*`, `GH_TOKEN` (the `factory/scripts`
tools). The root `.env.example` is for development on a laptop. On a VM use `compose/.env.example`.

### Build values for the web app

`VITE_*` values are put into the web app when it is built. They are public: every visitor can read
them in the page. The image is built on GitHub, so these values are not in the VM `.env`. Setting
them needs a build argument in the `Dockerfile` and a line in `.github/workflows/image.yml`. Neither
exists yet (see "Known problems"). This page cannot tell you where to set them until that is done.

### Make the secrets

Run each command once per secret and per VM. A different value for each one.

| Secret | Command | Length |
|---|---|---|
| `BETTER_AUTH_SECRET` | `openssl rand -hex 32` | 64 characters (server minimum is 32) |
| `REFEREE_COOKIE_SECRET` | `openssl rand -hex 32` | 64 characters (server minimum is 32) |
| `POSTGRES_PASSWORD` | `openssl rand -hex 24` | 48 characters |
| Admin passwords | `openssl rand -base64 18` | 24 characters; the first admin may change it later |

Do not use the values in `.env.example`. `compose/.env.example` has `BETTER_AUTH_SECRET=changeme_better_auth_secret`,
which is 27 characters. The server needs at least 32, so the server would refuse it.

### Change a secret later, and what breaks

After any change in `.env`, run the `up -d` command of step 8. It recreates only the containers whose
values changed.

| Secret | How to change | What breaks |
|---|---|---|
| `BETTER_AUTH_SECRET` | New `openssl rand -hex 32`, edit `.env`, `up -d`. | Every admin is signed out and every referee must enter the PIN again (the referee cookie uses this secret until #692 is merged). Do it outside event hours. Passwords and data are not affected. |
| `REFEREE_COOKIE_SECRET` | Same. | Nothing today (#692). After that issue is fixed: every referee must enter the PIN again. |
| `POSTGRES_PASSWORD` | Changing `.env` alone does **not** change the database. Postgres reads this value only when it creates the data volume the first time. Change the password inside the database: run `docker compose --env-file .env -f repo/compose/staging.yml exec postgres psql -U <POSTGRES_USER> -d <POSTGRES_DB>`, then type `\password <POSTGRES_USER>` and enter the new password. Then edit `POSTGRES_PASSWORD` and `DATABASE_URL` in `.env`, and run `up -d`. | The site is interrupted for a moment while `app` restarts. If you edit `.env` first, the app cannot log in to the database. Do both, in this order. Way back: run `\password` again with the old password, put the old values back in `.env` and run `up -d`. Keep the old password until the site works. *Not tried yet.* |
| `CLOUDFLARE_TUNNEL_TOKEN` | In Cloudflare open the tunnel and refresh the token (look for **Refresh token** or similar). Put the new token in `.env`, `up -d`. | Until the new token is in place, the site is down. Do it outside event hours. *Not tried yet.* |
| `TURNSTILE_SECRET_KEY` | In the widget, rotate the secret (look for **Rotate secret key**). Edit `.env`, `up -d`. | Registration is refused until both match. Do it outside event hours. |
| SMTP password | Change at the mail provider, edit `.env`, `up -d`. | No mail until both match. |
| Referee PIN | Not in `.env`. Stored as a hash in the database and set by an admin (SCO-001). | Not part of this runbook. |

---

## Step 8. Start the stack and check it

Define a short name for the long command. Put it in your shell for this session (use `production.yml`
on the production VM):

```
cd /srv/tournaments
dc() { docker compose --env-file /srv/tournaments/.env -f /srv/tournaments/repo/compose/staging.yml "$@"; }
```

1. Start:

```
dc up -d
```

You should see containers being created for `postgres`, `migrate`, `app`, `cloudflared-1` and
`cloudflared-2`.

2. Look at the state:

```
dc ps -a
```

You should see `postgres` and `app` as `healthy` (or `running`), `cloudflared-1` and `cloudflared-2`
as `running`, and `migrate` as `exited (0)`.

If it fails:

| You see | What to do |
|---|---|
| `migrate` is `exited (1)` and `dc logs migrate` says `Cannot find module` | Known problem #690. Stop here. Tell us. |
| `app` restarts and `dc logs app` shows `Invalid server environment configuration: ... (variable name)` | The log names the variable and the check that failed, never the value. Fix that value in `.env`. For `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` or `SENTRY_DSN` with an empty value, see #691. |
| `app` stays `unhealthy` | `dc logs --tail 50 app`. The health check requests `/` on port 3000 inside the container. |
| `cloudflared-*` restarts | `dc logs --tail 50 cloudflared-1`. Look for token or network errors. |
| Compose says a variable "must be set" | Add it to `.env` (the message names it). |
| `pull access denied` or `manifest unknown` | See step 2.2. |

3. Check the database has the Slovak sort order and the accent-insensitive search:

```
dc exec postgres psql -U <POSTGRES_USER> -d <POSTGRES_DB> -c "select extname from pg_extension where extname = 'unaccent'; select collname from pg_collation where collname = 'sk_sk_icu';"
```

You should see one row `unaccent` and one row `sk_sk_icu`. The stacks use the `postgres:16-alpine`
image. CI runs the migrations on that image, and the Slovak sort order was tried on it and is right.
If `sk_sk_icu` is missing, tell us. This exact command on a VM is not tried yet.

4. Check the app from inside the VM (the same test as the container health check):

```
dc exec app node -e "fetch('http://127.0.0.1:3000/').then(r=>console.log(r.status))"
```

You should see a number below 500, for example `200`.

5. Check the tunnel in Cloudflare: **Networking**, **Tunnels**. You should see **Healthy** and two
   connectors.

6. Check from outside the VM:

```
curl -sI https://<staging-host>/
```

You should see `HTTP/2 200` and the header `referrer-policy: no-referrer` (PLT-002 item 1 and `context.md`
section 6). If you see `502` or `1033`, the tunnel is not connected or the Service URL is wrong.

7. There is no `/health` route yet (#256). Do not use that path for a check.
8. Check that public sign-up is refused. Admin sign-in does not work until #697 is merged. After
   that, creating an account through the public sign-up address must be refused. The exact check
   (the address and the command) follows here when #697 settles the path. *Not tried yet.*

Roll back or deploy a new version: change `IMAGE_TAG` in `.env`, then run `dc up -d`. See
`docs/development.md`, "Deployment and Rollback".

---

## Step 9. Edge rate limits (#94)

Goal: Cloudflare limits requests in front of `/register` and `/api` (PLT-004 item 3), but not so
low that the venue is blocked. Needs step 3 done. Official guide:
<https://developers.cloudflare.com/waf/rate-limiting-rules/create-zone-dashboard/>.
*Not tried yet.*

### The paths in the code

| Path | What it is | Source |
|---|---|---|
| `/register`, `/register/confirmation/...` | Pages of the web app. The QR code opens `/register`. | `apps/web/src/routes/register*.tsx` |
| `/api/register` | Public registration. `GET` checks the key, `POST` registers. | `apps/server/src/app.ts` line 69, `modules/registration/routes.ts` |
| `/api/referee/signin`, `/api/referee/signout`, `/api/referee/session` | Referee PIN sign-in. | `app.ts` line 68, `modules/scoring/auth.ts` |
| `/api/admin/...` | Admin API. | `app.ts` line 67 |

The live and polling routes that the public screens will use (LIV-006) do not exist in the code yet.
They will also be under `/api`.

### How the limits were calculated

Cloudflare counts requests per IP address. At the venue, up to 250 viewers, 10 referees and the
admins can share one public IP address. All of them count against one limit. So the limit must be
higher than all of them together.

- Viewers: the public screens poll every 3 seconds when the WebSocket is down (LIV-006 item 1).
  250 viewers is about 83 requests per second, or **833 per 10 seconds**. Assume each poll may make
  two requests: **1,667 per 10 seconds**.
- Referees: the spec plans 1 to 3 events per second in total. At 3 per second, that is
  **30 per 10 seconds**.
- Admins: two people, at most about **50 per 10 seconds**.
- Registration burst: 70 players at once, each making about 4 requests (key check, form,
  confirmation) is **280 per 10 seconds**.

Worst case together: about 2,030 per 10 seconds. A 50 percent margin gives about 3,000.

### What to set

On the Free plan you get **one** rule, a counting period of **10 seconds** and a block of **10
seconds**, counted by IP (Cloudflare's limits page:
<https://developers.cloudflare.com/waf/rate-limiting-rules/>). So one rule must cover both paths:

1. In the dashboard of `<domain>` go to **Security rules**, then **Create rule**, then **Rate
   limiting rules**.
2. **Rule name:** `tournaments-edge`.
3. **Expression** (use **Edit expression**):
   `(starts_with(http.request.uri.path, "/api/")) or (starts_with(http.request.uri.path, "/register"))`
   The Free plan allows only the fields Path and Verified Bot in the expression. So do not add a
   host filter. One rule covers staging and production on the same domain. It is not specific to
   one host.
4. **With the same characteristics:** **IP**.
5. **When rate exceeds:** **3000** requests per **10 seconds**.
6. **Then take action:** **Block**. **Duration:** **10 seconds** (the only value on Free).
7. Select **Deploy**.

If you have a Pro plan (two rules), you can split them:

| Rule | Expression | Limit |
|---|---|---|
| Registration | `(http.request.uri.path eq "/api/register" or starts_with(http.request.uri.path, "/register")) and http.host eq "<staging-host>"` | 300 per 10 seconds per IP (the 280 above, rounded up) |
| Everything else | `starts_with(http.request.uri.path, "/api/") and http.host eq "<staging-host>"` | 3000 per 10 seconds per IP |

Use `((A) or (B)) and http.host eq "<host>"` when one rule must cover two paths. Make one set of
rules for each host. The rule for `/api/` also matches `/api/register`, so a request counts against
both rules.

This rule is a safety net against floods from one address. It is not a fine control. The fine
controls are in the server:

- Registration: 10 attempts per 10 minutes per IP address (PLT-004 item 1). Every `POST
  /api/register` counts, failed ones too, because the limit runs before the form is checked
  (`apps/server/src/modules/registration/routes.ts` lines 113 and 125).
- Referee PIN: 5 wrong PINs per 10 minutes per **IP address**. The code counts by IP address, not by
  device (`apps/server/src/modules/scoring/auth.ts` lines 138 to 144 and 162 on `origin/main`: the key
  is `pin-fail:` plus the client IP). SCO-001 item 3 says per device. This is a difference between
  the spec and the code. At the venue, all referees on one Wi-Fi address share one count of 5.

**Open point for the owner:** about 70 players on the venue Wi-Fi share one IP address, but the
server allows only 10 registration attempts per 10 minutes from one address. The rest are refused.
The edge rule does not change that. Players who register from home or on mobile data are not
affected. The spec sets this limit, so this page does not change it. It needs your decision before
the event.

### Check the rule

1. After deploying, the rule shows as active. Look for the event log of your security rules
   (it may be called **Security Events** or **Analytics**). *Not tried yet.*
2. Before the event, run the load test (LIV-010) from **one** address, ideally the venue Wi-Fi at
   the 28 December rehearsal, and check that the event log shows no blocks from the rule.
3. If blocks appear, raise the number. Blocking lasts only 10 seconds, so a wrong limit is
   recoverable but the venue would see errors in that time.

---

## Step 10. Final checks

Tick each one for each stack. Everything listed here is **not tried yet**.

- [ ] Mail: send and receive test mails for every mailbox on `<domain>`. `spf=pass`, `dkim=pass`.
- [ ] `dig +short NS <domain>` shows the Cloudflare name servers.
- [ ] `stat -c '%a %U' /srv/tournaments/.env` shows `600 <deploy-user>`.
- [ ] `grep -n "ports:" repo/compose/<stack>.yml` shows nothing, and `sudo ss -tlnp` shows no
      published port.
- [ ] The tunnel is **Healthy** with two connectors.
- [ ] `curl -sI https://<host>/` answers 200 and has `referrer-policy: no-referrer`.
- [ ] `dc ps -a`: `migrate` exited with 0; `app` and `postgres` healthy.
- [ ] The `.env` of staging and production share no secret.
- [ ] No secret, host name or token was written in the repository, an issue or a chat.
- [ ] The edge rule is deployed and the load test from one address shows no blocks.
