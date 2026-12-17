# Runbook: set up the servers, Cloudflare and secrets

For the owner. Serves #54, #71, #82, #83, #84, #72, #94 and #204. Requirements: PLT-004 item 3 and
PLT-008 items 2, 4, 5 and 6 (`docs/specs/platform.md`). Nothing is marked delivered by this page.

**State of this page:** written from the repository on 17 December 2026, with the setup scripts of
#752 (`compose/init-env.sh`, `compose/deploy.sh`). Nobody has run these steps yet. Every step is
**not tried yet** unless it says otherwise. Cloudflare changes its menus often, so settings are
named by their label. If a label is different, look for the closest one and tell us.

Placeholders. Replace them with your own values. Never write real values into this repository, an
issue or a pull request.

| Placeholder | Meaning |
|---|---|
| `<domain>` | The domain you own, for example the one now at Websupport. |
| `<staging-host>` | The public host name of staging, for example `staging.<domain>`. You choose it (PLT-008 item 6). |
| `<production-host>` | The public host name of production. Chosen once staging runs. |
| `<deploy-user>` | The Linux user that runs Docker on a VM. |
| `<old-nameserver>` | A name server of the old DNS provider. |
| `<full-commit-sha>` | A full 40-character commit SHA whose image is in GHCR (step 8). |
| `<smtp-host>` | The outgoing mail host of your mail provider (step 4). |

## Needed before

| You want | Needs | State on 17 December |
|---|---|---|
| Real registrations | #699 (the web build gets the real Turnstile key) | Open |
| Web error reports | #699 | Open |
| The venue Wi-Fi to register 200 players | #707 (the server allows 10 attempts per 10 minutes per address) | Open |
| Referees on the venue Wi-Fi | #708 (five wrong PINs lock out every referee on one address) | Open |
| Admin sign-in and admin mail | #697 and #698 | Closed, in `main` |
| First start of a stack | #690, #691, #692, #673, #700 | Closed, in `main` |

## Known problems on `main` today

Check these before you start. Do not fix them by editing files on the VM.

| What you will see | Cause | Issue |
|---|---|---|
| Registration refused every time, or the form shows a Turnstile error. | The `Dockerfile` has no build argument for `VITE_TURNSTILE_SITE_KEY`, and `.github/workflows/image.yml` passes none. The web build therefore uses Cloudflare's public test key. A real secret key rejects tokens made with it. See step 5. | #699 |
| No web error reports reach Sentry. | The same missing build argument for `VITE_SENTRY_DSN`. | #699 |
| The 11th registration from one address in 10 minutes is refused. | The code limits registration to 10 per 10 minutes per IP address (`createPublicRegistrationRoutes` in `apps/server/src/modules/registration/routes.ts`). The spec PLT-004 sets 600 (owner's decision on 17 December, #706). The code has not caught up. | #707 |
| All referees on the venue Wi-Fi share one count of five wrong PINs. | The PIN limit counts by IP address (key `pin-fail:<ip>` in `apps/server/src/modules/scoring/auth.ts`). SCO-001 says per device. | #708 |
| Errors from the server never reach Sentry. | `SENTRY_DSN` is checked at start and used only in the Content Security Policy. No server code sends errors. No issue is linked on this page; ask the owner. | (none linked) |
| `IMAGE_TAG=latest` fails with "manifest unknown". | Images are tagged with the full commit SHA only. | Closed as #700 (use the full SHA) |

## Order of the steps

```
Step 0  Decide and collect            (before anything)
Step 1  DNS to Cloudflare             #54    first, mail must keep working
Step 2  Prepare the two VMs           #71    can run at the same time as step 1
Step 3  Tunnels and DNS records       #82    needs step 1; gives the tunnel token
Step 4  SMTP mailbox                  #83    needs step 1
Step 5  Turnstile keys                #84    needs step 1
Step 6  Sentry projects               #72    needs step 1
Step 7  Create the .env on each VM    #204   needs steps 2 to 6
Step 8  Deploy and check the stack    #204   needs step 7
Step 9  Edge rate limits              #94    needs step 3
Step 10 Final checks                  before the 28 December rehearsal
```

Do staging first. Do production only after staging works (`context.md` section 8, item 10).

---

## Step 0. Decide and collect

1. The domain and who runs its DNS now. The issues say Websupport.
2. The staging host name (`<staging-host>`). The repository must not name it.
3. Your Cloudflare plan. The Free plan is enough for DNS and tunnels. It allows one rate limiting
   rule (step 9). Cloudflare changes plan limits, so check the plan page on the day.
4. The operating system of the two VMs. This page does not choose one. Docker's guide lists the
   supported systems.
5. How you reach a VM. The way in is not through the internet (step 2.5).
6. Whether DkIT allows this personal data, minors' included, on its cluster. `context.md` section 8,
   item 9 is still open. If the answer is no, stop and tell us.

---

## Step 1. Move the DNS to Cloudflare without breaking mail (#54)

Goal: Cloudflare answers DNS for `<domain>`, and mail for `<domain>` keeps working the whole time.
Mail records: MX, SPF (TXT starting `v=spf1`), DKIM (TXT or CNAME at `<selector>._domainkey`) and
DMARC (TXT at `_dmarc`). If one is missing after the move, mail is lost or goes to spam.

*All of step 1 is not tried yet.*

### 1.1 Save the old records

1. In the DNS page of the old provider, export or write down every record (type, name, value,
   priority, TTL). Keep the file outside the repository.
2. Lower the TTL of the MX, SPF, DKIM and DMARC records to the smallest value allowed. Do this at
   least one day before the move.
3. Keep the old DNS zone and the old account active for **at least a week after the move**. Do not
   cancel them earlier.
4. If DNSSEC is on, turn it off at the registrar at least one day before the move. Then check:

```
dig +short DS <domain>
```

   You should see no output. If a DS line shows, do not go on to 1.4. A zone that moves with DNSSEC
   still on can become unreachable for validating resolvers.

5. Save what the world sees now (replace `<selector>` with your DKIM selector):

```
dig +short MX <domain>                          > before-mx.txt
dig +short TXT <domain>                         > before-spf.txt
dig +short TXT <selector>._domainkey.<domain>   > before-dkim.txt
dig +short CNAME <selector>._domainkey.<domain> >> before-dkim.txt
dig +short TXT _dmarc.<domain>                  > before-dmarc.txt
```

   You should see MX lines with a priority, one TXT line starting `"v=spf1`, a DKIM value and a TXT
   line starting `"v=DMARC1`. An empty file means that record does not exist today.
   If it fails: `dig` is missing. On Windows use `nslookup -type=MX <domain>`.

6. Send a test mail from an outside address to each mailbox on `<domain>`, and from each mailbox to
   an outside address. In "show original" write down `spf=pass` and `dkim=pass`.

### 1.2 Add the domain to Cloudflare

1. Cloudflare dashboard: **Domains**, **Onboard a domain**. Enter `<domain>`, choose the option that
   scans for existing DNS records, pick the Free plan and select **Continue**.
2. Open **DNS Records** of the new zone.

You should see the records Cloudflare found.

### 1.3 Compare every record

1. Every saved old record must be on the Cloudflare list. Add the missing ones by hand.
2. Set **Proxy status** to **DNS only** (grey cloud) for every MX, SPF, DKIM and DMARC record and
   every record that points to a mail server.
3. Check `www`, web mail and verification TXT records too.
4. Do not add tunnel records yet (step 3 adds them).

You should see the same number of MX, TXT and CNAME records as before, all grey for mail.

### 1.4 Switch the name servers

1. Read the two name servers in Cloudflare's **Overview** page.
2. Check again: `dig +short DS <domain>` prints nothing.
3. At the registrar, replace the name servers with the two from Cloudflare. Type them exactly.
4. Wait up to 24 hours. The zone shows **Active** on the **Domains** page.

```
dig +short NS <domain>
```

You should see the two Cloudflare name servers.
If it fails: the zone stays "Pending Nameserver Update". Check that the registrar saved the new
name servers and that no old one remains.

### 1.5 Check mail after the move

Repeat the five `dig` commands of 1.1 with `after-*.txt` names, then:

```
diff before-mx.txt after-mx.txt
diff before-spf.txt after-spf.txt
diff before-dkim.txt after-dkim.txt
diff before-dmarc.txt after-dmarc.txt
```

You should see no output. Only the order of lines may differ.
Also: `dig +short MX <domain> @<old-nameserver>` must give the same answer. Send the test mails of
1.1 again, both ways. Continue to step 3 only when all mail arrives.

### 1.6 Go back

1. Quick repair first: correct or add the record in Cloudflare. It takes effect as fast as the TTL.
2. Only if that is not enough: put the old name servers back at the registrar. This can take up to a
   day, because the name server TTL at the registry cannot be lowered. It is done when
   `dig +short NS <domain>` shows the old name servers. This is why the old zone stays active.
3. Turn DNSSEC on again only if it was on before, and only when the name servers are stable.

When mail works and the domain is stable, set the TTLs back to a normal value.

---

## Step 2. Prepare the two VMs (#71)

Goal: two VMs, one for `<staging-host>` and one for `<production-host>`. Each has Docker, Compose,
a place for its `.env` file, and no inbound ports (PLT-008 items 2 and 5). Do the same on both.
Do staging first.

*All of step 2 is not tried yet.*

### 2.1 Install what is needed

| Needed | Check |
|---|---|
| Docker Engine and the Compose plugin (v2) | `docker --version` and `docker compose version` |
| `git` | `git --version` |
| `openssl` (the setup script uses it) | `openssl version` |
| `curl` and `dig` | `curl --version`, `dig -v` |

Install Docker from its official guide for your system: <https://docs.docker.com/engine/install/>.
Use their repository steps, not a copied script.

```
sudo docker run hello-world
```

You should see "Hello from Docker!". If not, check the VM's internet access or proxy.

`<deploy-user>` must be in the `docker` group, or use `sudo`. The group gives root rights, so add
only `<deploy-user>`: `sudo usermod -aG docker <deploy-user>`, then log in again.
The deploy script checks that Docker answers and stops with a message if not. The setup script does not use Docker.

### 2.2 The image in GHCR

The image is `ghcr.io/wh1te-shad0w/tournaments:<full-commit-sha>`. GitHub Actions builds it on each
push to `main`, and the tag is the full commit SHA. Use only a SHA whose "Push Docker Image to GHCR"
run finished green.

Check the package visibility on GitHub: the repository, **Packages**, the package, **Package
settings**.

- **Public** (recommended): the VM needs no login.
- **Private**: log in on each VM with a token that has only `read:packages`:
  `docker login ghcr.io -u <github-user>`. Type the token when Docker asks. Never put it on the
  command line. Docker stores it unencrypted in `~/.docker/config.json`.

Check: `docker pull ghcr.io/wh1te-shad0w/tournaments:<full-commit-sha>`.
You should see "Downloaded newer image" or "Image is up to date". `denied` or `unauthorized` means
the package is private and you are not logged in. `manifest unknown` means the tag does not exist.

### 2.3 Clone the repository

```
sudo mkdir -p /srv/tournaments
sudo chown <deploy-user>: /srv/tournaments
cd /srv/tournaments
git clone https://github.com/WH1TE-SHAD0W/tournaments.git repo
```

You should see `/srv/tournaments/repo/compose` with `compose.yml`, `staging.yml`, `production.yml`,
`init.sql`, `init-env.sh`, `deploy.sh` and `.env.example`.

The `.env` file goes to `/srv/tournaments/.env`, next to `repo`, never inside it. The scripts put
it there by default. To update the scripts later: `git -C /srv/tournaments/repo pull`.

### 2.4 No inbound ports

```
grep -n "ports:" /srv/tournaments/repo/compose/staging.yml /srv/tournaments/repo/compose/production.yml
```

You should see no output. The Compose files use `expose`, not `ports`. `compose/dev.yml` publishes
port 5432; never use it on a VM. The deploy script refuses a Compose file that publishes a port.

After the stack runs (step 8):

```
sudo ss -tlnp
```

You should see no Docker port on `0.0.0.0` or `[::]` (for example `3000` or `5432`). Only your own
way in, such as SSH, may show, and it must not be reachable from the internet. Ask whoever runs the
DkIT network to confirm.

Outside check: `nmap -Pn <vm-address>` from a machine outside the DkIT network. You should see no
open port. *Not tried yet. Ask DkIT before you scan.*

If `ufw` is installed: `sudo ufw status verbose` should show `Default: deny (incoming)`.
*Not tried yet.*

---

## Step 3. Create the tunnels and DNS records (#82)

Goal: one tunnel per stack. Each tunnel has two replicas, the two `cloudflared` containers
(`cloudflared-1` and `cloudflared-2`). Both use the same token.

*All of step 3 is not tried yet.* Needs step 1 done and mail checked.

1. Cloudflare dashboard: **Networking**, **Tunnels** (or **Zero Trust**, **Networks**, **Tunnels**).
   Select **Create a tunnel**. Name it `tournaments-staging`.
2. The page shows an install command. **Do not run it.** Copy only the token, the long text that
   starts with `eyJ`. It is a secret. You will paste it into the setup script in step 7.
3. Open the tunnel's **Published application routes** (or **Routes**). Select **Add route**.
4. Enter the subdomain and the **Domain** that make `<staging-host>`.
5. **Service** type `HTTP`, **URL** `app:3000`. `app` is the Compose service name, and `3000` is the
   default `PORT`. If you change `PORT`, change this URL too.
6. Save. Cloudflare creates the DNS record. On **DNS Records** it is a CNAME to the tunnel with an
   orange cloud. This is the only proxied record. Mail records stay grey.
7. Repeat for production: its own tunnel, its own token, `<production-host>`.

You should see the tunnel **Inactive** until the stack runs. After step 8 it shows **Healthy** with
two connectors.

If it fails: a wrong token (a character missing from the copy) or outbound port 7844 blocked on the
VM. Check with `docker compose ... logs cloudflared-1` (see step 8).

---

## Step 4. The SMTP mailbox for admin emails (#83)

Goal: a mailbox on `<domain>` that sends the admin verification and reset emails (ADM-001).
Needs step 1 done.

*All of step 4 is not tried yet.*

1. Create a mailbox, for example `noreply@<domain>`, at your mail provider. Use a long password.
2. Note the provider's outgoing (SMTP) settings: host, port, user, password.
   - Port **587**: starts plain, then upgrades with STARTTLS. Use this.
   - Port **465**: encrypted from the start. The code supports it (`apps/server/src/lib/mailer.ts`),
     but we have not tried it.
3. Check that the VM reaches the mail host:

```
openssl s_client -starttls smtp -connect <smtp-host>:587 -crlf
```

   You should see a certificate and a line starting `250`. Type `QUIT`. If it hangs, the VM cannot
   reach the port; ask whoever runs the DkIT network.

4. The values go into the setup script in step 7: host, port, user, password, and the sender
   address `noreply@<domain>`. The sender must pass SPF and DKIM for `<domain>`. Your provider
   explains how.

After the first start (step 8), the app log says what it sees about mail. You should see
`Email is configured; the SMTP server has not been tried yet`. If you see
`Email is off: SMTP_HOST and SMTP_PORT must both be set`, the values were not written. The app never
logs an address or a password.

---

## Step 5. The Turnstile keys (#84)

Goal: one Turnstile widget per host name. It keeps bots from the registration form (REG-002).
*All of step 5 is not tried yet.*

1. Cloudflare dashboard: **Turnstile**, **Add widget**.
2. **Widget name:** `tournaments-staging`. **Hostname:** `<staging-host>` only.
3. **Widget mode:** **Managed**.
4. Select **Create**. Copy the **Site key** (public) and the **Secret key** (private).
5. Repeat for `<production-host>` with its own widget.

Where the keys go:

| Key | Variable | Where it is used |
|---|---|---|
| Secret key | `TURNSTILE_SECRET_KEY` | The `.env` on the VM. The server checks each token with it. |
| Site key | `VITE_TURNSTILE_SITE_KEY` | Read when the web app is **built** on GitHub. It is not in the VM `.env`. |
| Site key | `TURNSTILE_SITE_KEY` | Only checked by the server at start. Nothing else reads it. Fill it with the same key for tidiness. |

**Known problem (#699):** `VITE_TURNSTILE_SITE_KEY` never reaches the image build. The registration
page uses Cloudflare's public test site key. A real secret key rejects its tokens, so real
registrations are refused with `TURNSTILE_FAILED`.

Until #699 is fixed, on **staging only** you can use Cloudflare's public test secret
`1x0000000000000000000000000000000AA` (Cloudflare's Turnstile testing page). It pairs with the test
site key the page already uses. **These test keys accept everybody, including bots.** Never use them
in production, and take them out of staging before real registrations start.

With an empty `TURNSTILE_SECRET_KEY` the server refuses every registration. The setup script warns
you when a key is missing.

---

## Step 6. The Sentry projects and DSNs (#72)

Goal: two free Sentry projects, one for the server (platform **Node.js**) and one for the web app
(platform **React**). A DSN is the address errors are sent to. *All of step 6 is not tried yet.*

1. In Sentry create the two projects. Use separate projects for staging and production, or one per
   project with an environment name. Your choice.
2. Open each project's **Client Keys (DSN)** and copy the DSN. It looks like
   `https://<public-key>@<ingest-host>/<project-id>`. Explanation:
   <https://docs.sentry.io/concepts/key-terms/dsn-explainer/>.
3. The server DSN goes to the setup script in step 7 as `SENTRY_DSN`. The server accepts only an
   `https` address with a path.
4. The web DSN is `VITE_SENTRY_DSN`. It is read when the web app is built, so it does not go to the
   VM `.env`. Until #699 is fixed it cannot reach the image.
5. Both DSNs must have the **same ingest host**. The server adds the DSN's ingest host to the
   Content Security Policy, so set `SENTRY_DSN` on the VM too, on that same host.

Sentry is optional. An empty `SENTRY_DSN` is fine. The setup script accepts an empty answer.

---

## Step 7. Create the `.env` on each VM (#204)

Needs steps 2 to 6. Do this on each VM separately. Never use the same secrets on staging and
production. Never type a secret on a shared screen or into a chat.

The setup script generates all secrets itself, asks only for what only you know, never prints a
value, and writes the file with mode 600 outside the repository.

*All of step 7 is not tried yet.*

```
cd /srv/tournaments/repo
git pull
sh compose/init-env.sh
```

The script asks, in this order:

| Question | Answer |
|---|---|
| Which stack | `staging` or `production`. |
| Public address | `https://<staging-host>`, no `/` at the end. |
| Cloudflare Tunnel token | Paste it (hidden). |
| Turnstile site key, secret key | Paste them (the secret is hidden). Enter to skip. |
| Sentry address (DSN) | Paste it, or Enter to skip. |
| SMTP host | `<smtp-host>`, or Enter to skip all the SMTP questions. |
| SMTP port, user, password, sender | 587, the mailbox login, its password (hidden), `noreply@<domain>`. |
| Admin 1 email, password (twice), name | Your first admin. The password is 12 to 128 characters, hidden. |
| Admin 2 email, password (twice), name | Your second admin. |

Then the script generates `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET` and `REFEREE_COOKIE_SECRET`.

You should see:

```
Written: /srv/tournaments/.env (mode 600), for the staging stack
Generated: POSTGRES_PASSWORD, BETTER_AUTH_SECRET, REFEREE_COOKIE_SECRET (values are not shown).
Keep a copy of this file in a password manager. Nothing else holds the secrets.
Next: sh /srv/tournaments/repo/compose/deploy.sh staging <image-tag>
```

A warning "Turnstile is not complete" means one of the two keys is empty. Registration stays refused
until both are set. Fix it with step 7's "Change a value" below.

Check the rights:

```
stat -c '%a %U' /srv/tournaments/.env
```

You should see `600 <deploy-user>`.

If it fails:

| You see | What to do |
|---|---|
| `... already exists. Nothing was changed.` | A file is there. Do not delete it by hand unless it is a new install with no data. A new file does not work with an existing database, because the database password is fixed when the data is first created. |
| `you may not write in the folder` | Run as `<deploy-user>` in a folder you own. |
| `is inside a git work tree` | Do not put the `.env` in the clone. Use the default path. |
| `must not contain a single quote` or `must not end with a backslash` | Pick another value. Compose reads these characters wrongly. |
| `The address must start with https://` | Type `https://<staging-host>`. |
| `the input ended before ... Nothing was written.` | The terminal closed. Nothing was written. Run again. |

### Change a value in the `.env` later

Edit the file in an editor (`nano /srv/tournaments/.env`), keep it mode 600, then deploy the same tag
again (step 8, command `deploy.sh staging <tag>`). The deploy script checks the file and recreates
only what changed. Do not use `init-env.sh` for a change: it never overwrites.

### Variables

"Server" means the running app or Compose reads it. "Build" means the web app reads it when the image
is built on GitHub, so it is not set on the VM.

| Variable | What it is | How to make or find it | Required? | Used by | Set by `init-env.sh`? | In `compose/.env.example`? |
|---|---|---|---|---|---|---|
| `STACK` | Which stack the file is for. | Written by the script. | Yes for `deploy.sh`. | Script | Yes | **No** |
| `IMAGE_TAG` | Image to run. Also how you roll back. | Not in the file. `deploy.sh` sets it from the command line. | Set by the deploy script. | Compose (set in the shell) | No (by design) | Yes, as a placeholder |
| `APP_IMAGE` | Image name. | Leave the default. | Optional. | Compose | No | Yes |
| `NODE_ENV` | `production` on both VMs. | Written by the script. | Optional, default `production`. | Server | Yes | Yes |
| `PORT` | Port in the container. | Default `3000`. If you change it, change the tunnel URL. | Optional. | Server | No (default) | Yes |
| `APP_ORIGIN` | Public address, `https://` and no path. | `https://<staging-host>`. | Yes. | Server | Yes | Yes |
| `POSTGRES_USER` | Database user. | Default `tournaments`. | Optional. | Compose, Postgres | Yes | Yes |
| `POSTGRES_PASSWORD` | Database password. | Generated by the script (`openssl rand -hex 24`). | Yes. | Compose, Postgres | Yes | Yes |
| `POSTGRES_DB` | Database name. | Default `tournaments`. | Optional. | Compose, Postgres | Yes | Yes |
| `DATABASE_URL` | Connection string for the app and `migrate`. | Generated: `postgresql://<user>:<password>@postgres:5432/<db>`. | Yes. | Server | Yes | Yes |
| `BETTER_AUTH_SECRET` | Signs admin sessions. Also used to derive keys for stored replies. | Generated (`openssl rand -hex 32`). At least 32 characters. | Yes in production. | Server | Yes | Yes |
| `REFEREE_COOKIE_SECRET` | Signs referee sessions. Must differ from the one above. | Generated (`openssl rand -hex 32`). | Yes in production. | Server | Yes | Yes |
| `ADMIN_1_EMAIL`, `ADMIN_1_PASSWORD`, `ADMIN_1_NAME` | First admin account (ADM-001). | You choose. The password is 12 to 128 characters. The name is optional. | Yes for the first admin. | Server (creates the account at start if it is missing) | Yes | Yes |
| `ADMIN_2_EMAIL`, `ADMIN_2_PASSWORD`, `ADMIN_2_NAME` | Second admin. | As above. | Optional but the event has two admins. | Server | Yes | Yes |
| `TURNSTILE_SITE_KEY` | Turnstile site key. | From the widget (step 5). | Optional. | Server (only checked) | Yes | Yes |
| `TURNSTILE_SECRET_KEY` | Turnstile secret. | From the widget (step 5). | Required for real registrations. | Server | Yes | Yes |
| `SENTRY_DSN` | Server error address. | From the server Sentry project (step 6). | Optional. Also allowed in the policy. | Server (CSP only) | Yes | Yes |
| `SMTP_HOST`, `SMTP_PORT` | Mail server and port. Both are needed to send mail. | Step 4. Port 587 (or 465). | Optional. | Server | Yes | Yes |
| `SMTP_USER`, `SMTP_PASS` | Mailbox login. | Mail provider. | Optional. | Server | Yes | Yes |
| `SMTP_FROM` | Sender address. | `noreply@<domain>`. Default is `noreply@tournaments.local`, which mail servers refuse. | Required by the script when `SMTP_HOST` is set. | Server | Yes | Yes |
| `CLOUDFLARE_TUNNEL_TOKEN` | Tunnel token (step 3). | From the tunnel page. | Yes. | Compose (`cloudflared` replicas) | Yes | Yes |
| `VITE_TURNSTILE_SITE_KEY` | Turnstile site key inside the web app. | From the widget (step 5). | Optional. | **Build** (GitHub) | No, never on the VM | No, by design |
| `VITE_SENTRY_DSN` | Sentry address inside the web app. | From the web project (step 6). | Optional. | **Build** (GitHub) | No, never on the VM | No, by design |

Variables the code reads for development, tests or tooling only (not for a VM): `BASE_URL` and `CI`
(`e2e/playwright.config.ts`), `DATABASE_URL` in `apps/server/drizzle.config.ts` (migrations on a
laptop), and `GITHUB_*` and `GH_TOKEN` (`factory/scripts`). The root `.env.example` is for a laptop;
on a VM use `compose/.env.example` only as a reference, because the script writes the real file.

### Differences between the table and `compose/.env.example`

Checked on 17 December 2026 against `compose/*.yml` and the code:

1. `STACK` is written by `init-env.sh` and required by `deploy.sh`, but `compose/.env.example` does
   not list it. A file copied from the example, without `STACK`, is refused by `deploy.sh`.
2. `IMAGE_TAG` is a placeholder in the example. `init-env.sh` does not write it, and `deploy.sh`
   refuses a file that still holds a placeholder.
3. `VITE_TURNSTILE_SITE_KEY` and `VITE_SENTRY_DSN` are read by the web build (`apps/web`) and are
   correctly absent from the example, because they are not server settings. But the image build does
   not receive them (#699).
4. Every variable the server code reads is in `compose/.env.example`, and every one of them is
   passed to the app by all three Compose files. The server reads none that the example lacks.
5. `BETTER_AUTH_SECRET` is also read directly by `apps/server/src/modules/idempotency/crypto.ts`,
   not only through the env parser. Changing it has the effect in "Change a secret" below.
6. Compose uses `APP_IMAGE`, `IMAGE_TAG`, `CLOUDFLARE_TUNNEL_TOKEN` and `POSTGRES_*`, and the server
   does not read them. They are in the example as they should be.

### Change a secret later, and what breaks

Run the deploy of step 8 with the **same tag** after any change in `.env`, so Compose recreates the
changed containers. Do it outside event hours.

| Secret | How to change | What breaks | *Status* |
|---|---|---|---|
| `BETTER_AUTH_SECRET` | `openssl rand -hex 32`, edit `.env`, deploy the same tag. | Every admin is signed out. Stored replies that depend on the key cannot be replayed. Referees are not affected. | *Not tried yet.* |
| `REFEREE_COOKIE_SECRET` | Same. | Every referee must enter the PIN again. | *Not tried yet.* |
| `POSTGRES_PASSWORD` | Changing `.env` alone does **not** change the database. The password is set only when the data volume is first created. First change it inside the database: `dc exec postgres psql -U tournaments -d tournaments`, then `\password tournaments`, then enter the new password (`dc` is the helper of step 8). Then edit `POSTGRES_PASSWORD` and `DATABASE_URL` in `.env` and deploy the same tag. | The app cannot reach the database between the two steps. Do both in this order. Way back: `\password` with the old value, put the old values back, deploy. | *Not tried yet.* |
| `CLOUDFLARE_TUNNEL_TOKEN` | In Cloudflare, the tunnel, refresh the token (or **Rotate**). Put it in `.env`, deploy. | The site is down until the new token runs. | *Not tried yet.* |
| `TURNSTILE_SECRET_KEY` | In the widget, rotate the secret. Edit `.env`, deploy. | Registration is refused until both match. | *Not tried yet.* |
| SMTP password | Change at the mail provider, edit `.env`, deploy. | No mail until both match. | *Not tried yet.* |
| Admin password | Run `dc exec app node apps/server/dist/modules/auth/cli-create-admin.js` (source: `apps/server/src/modules/auth/cli-create-admin.ts`). It asks for email, password and name. For an existing email it sets the new password and signs out that admin's sessions. The `ADMIN_*` values in `.env` never change an existing account. | The admin is signed out. | *Not tried yet.* |
| Referee PIN | Not in `.env`. Stored as a hash and set by an admin (SCO-001). | Not part of this runbook. | |

### Make the secrets by hand (only if the script cannot be used)

The script makes them. Use these only in an emergency:

| Secret | Command | Length |
|---|---|---|
| `BETTER_AUTH_SECRET`, `REFEREE_COOKIE_SECRET` | `openssl rand -hex 32` | 64 characters (the server needs at least 32) |
| `POSTGRES_PASSWORD` | `openssl rand -hex 24` | 48 characters |

Never use the values from `compose/.env.example`. Its placeholders contain `replace-with`, and
`deploy.sh` refuses them.

---

## Step 8. Deploy the stack and check it (#204)

Needs step 7. The deploy script does the checks, the backup, the migration and the start, and it
waits for the health check.

*All of step 8 is not tried yet.*

### 8.1 Deploy

Use a full commit SHA whose image exists (step 2.2):

```
sh /srv/tournaments/repo/compose/deploy.sh staging <full-commit-sha>
```

You should see, in order: the image that will run, "No data volume and no earlier deploy: this is
the first deploy, so there is nothing to back up" (first time only), "Pulling the images...",
"Starting the database and running the migrations...", "Starting the stack...", "Waiting for the app
health check", and at the end:

```
Deployed staging with tag <full-commit-sha>. The app is healthy.
```

The script takes a lock per stack, so two deploys cannot run at once. It refuses a `.env` with the
wrong mode, the wrong stack, or a placeholder. Later deploys first save a database backup in
`/srv/tournaments/backups/`. The backup holds personal data: keep the folder private. The script
keeps the 10 newest backups per stack.

If it fails: the script prints `DEPLOY FAILED: <reason>`, the status, the last log lines of each
service and the exact command to go back to the last healthy tag. On a first deploy there is no tag to
go back to.

| You see | What to do |
|---|---|
| `Docker does not answer` | Check the Docker service and the `docker` group (step 2.1). |
| `.env must have mode 600` | Run the `chmod` command the message shows. |
| `this .env was made for the stack ...` | You are using the file of the other VM. |
| `the .env still holds placeholder values` | Fill in the value the message names (step 7). |
| `the backup failed` or `cannot be read back` | Nothing changed. Check the database container (`dc ps -a`). Only when going back to a tag that already ran, you may add `--skip-backup`. |
| `pull failed` | Step 2.2: the package is private, or the tag does not exist. |
| `migrations failed` | The app was not started. Read the migrate log (see 8.2). Tell us. |
| `the app is not healthy` | Read the log: `dc logs --tail 50 app`. |
| `another deploy of staging is running` | Wait. If the message says the process is gone, the script removes the old lock by itself on the next run. |

### 8.2 Helper for the checks

Set this once per shell session. Replace the tag with the same full SHA you deployed:

```
cd /srv/tournaments
dc() { IMAGE_TAG=<full-commit-sha> docker compose -p tournaments-staging --env-file /srv/tournaments/.env -f /srv/tournaments/repo/compose/staging.yml "$@"; }
```

On the production VM use `tournaments-production` and `production.yml`. Do not print the `.env`
file.

### 8.3 Check the state

```
dc ps -a
```

You should see `postgres` and `app` as `healthy`, `cloudflared-1` and `cloudflared-2` as `running`,
and `migrate` as `exited (0)`.

### 8.4 Check the database

```
dc exec postgres psql -U tournaments -d tournaments -c "select extname from pg_extension where extname = 'unaccent'; select collname from pg_collation where collname = 'sk_sk_icu';"
```

You should see one row `unaccent` and one row `sk_sk_icu`. *Not tried yet on a VM.*

### 8.5 Check the app from inside the VM

```
dc exec app node -e "fetch('http://127.0.0.1:3000/').then(r=>console.log(r.status))"
```

You should see a number below 500, for example `200`.

### 8.6 Check the tunnel

Cloudflare: **Networking**, **Tunnels**. You should see **Healthy** and two connectors.
If it fails, read `dc logs --tail 50 cloudflared-1`. Look for token or network errors.

### 8.7 Check from outside the VM

```
curl -sI https://<staging-host>/
```

You should see `HTTP/2 200` and the header `referrer-policy: no-referrer`. A `502` or `1033` means the
tunnel is not connected or the URL in step 3 is wrong.

### 8.8 Check that public sign-up is refused

Sign-up must answer `404` (ADM-001: no public sign-up; the server blocks the route, #697):

```
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<staging-host>/api/auth/sign-up/email -H 'Content-Type: application/json' --data '{}'
```

You should see `404`. Any other answer: stop and tell us.

### 8.9 Check that admin sign-in is mounted

```
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<staging-host>/api/auth/sign-in/email -H 'Content-Type: application/json' --data '{}'
```

You should see a code that is not `404`, for example `400` or `401`. A `404` means the sign-in route
is not mounted. Then sign in with `ADMIN_1_EMAIL` and `ADMIN_1_PASSWORD` in the admin screen of the
web app. *Not tried yet. Check the admin address in the web app first.*

### 8.10 Check the mail status in the log

```
dc logs app | grep -i "email"
```

You should see `Email is configured; the SMTP server has not been tried yet` (SMTP set), or the
`Email is off` warning (not set). The log never shows an address or a password.

### 8.11 Roll back or deploy a newer version

Deploy a newer tag with step 8.1. To go back to the last healthy tag:

```
sh /srv/tournaments/repo/compose/deploy.sh staging previous
```

`previous` is the last healthy tag, and the deploy script records it. Migrations that already ran are
not undone, so the old code must cope with the new schema. Nothing may add a migration after the
27 December freeze.

Not in use yet: `/health` (#256). Do not use that path for a check.

---

## Step 9. Edge rate limits (#94)

Goal: Cloudflare limits requests in front of `/register` and `/api` (PLT-004 item 3), but not so low
that the venue is blocked. Needs step 3 done. Official guide:
<https://developers.cloudflare.com/waf/rate-limiting-rules/create-zone-dashboard/>.
*All of step 9 is not tried yet.*

### The paths

| Path | What it is |
|---|---|
| `/register` and `/register/...` | Web pages. The QR code opens `/register`. |
| `/api/register` | Public registration (`GET` checks the key, `POST` registers). |
| `/api/referee/...` | Referee PIN sign-in and session. |
| `/api/admin/...` | Admin API. |
| `/api/public/...` | Public reads. |

### How the limit was calculated

Cloudflare counts per IP address. Up to 250 viewers, 10 referees and the admins can share the venue's
internet address. The limit must be above all of them together. The figures use 200 registering
players (owner's decision, PLT-004 history, 17 December).

- Viewers: about 1,667 per 10 seconds (250 viewers, polling every 3 s, two requests per poll).
- Referees: 30 per 10 seconds (3 events per second).
- Admins: about 50 per 10 seconds.
- Registration: 200 players, about 4 requests each, is 800 per 10 seconds.

Together about 2,550 per 10 seconds. A 50 percent margin gives about **3,800**. For registration alone,
800 with the same margin gives about **1,200**.

### Free plan: one rule

1. Dashboard of `<domain>`: **Security**, **Security rules**, **Create rule**, **Rate limiting rule**.
2. **Rule name:** `tournaments-edge`.
3. **Expression** (**Edit expression**):
   `(starts_with(http.request.uri.path, "/api/")) or (starts_with(http.request.uri.path, "/register"))`
4. **With the same characteristics:** **IP**.
5. **When rate exceeds:** **3800** requests per **10 seconds**.
6. **Then take action:** **Block**. **Duration:** **10 seconds** (the only value on Free).
7. **Deploy**.

The Free plan allows a small set of fields in the expression. If the dashboard refuses this
expression, copy the error and tell us. Do not add a host filter: the rule covers both hosts on one
domain.

### Pro plan: two rules

| Rule | Expression | Limit |
|---|---|---|
| Registration | `(http.request.uri.path eq "/api/register" or starts_with(http.request.uri.path, "/register")) and http.host eq "<staging-host>"` | 1200 per 10 seconds per IP |
| Everything else | `starts_with(http.request.uri.path, "/api/") and http.host eq "<staging-host>"` | 3000 per 10 seconds per IP |

Make one pair for each host. `/api/register` counts against both rules.

### What the server limits (not the edge)

- Registration: **10 attempts per 10 minutes per IP address** in the code today. The spec PLT-004
  says 600 (owner's decision, #706). The code has not caught up: **#707**. Until #707 is merged, the
  11th registration from the venue address in 10 minutes is refused. Every `POST /api/register`
  counts, failed ones too.
- Referee PIN: **5 wrong PINs per 10 minutes per IP address** (#708).

The edge rule is only a flood guard. It is not a fine control.

### Check the rule

1. After you deploy, the rule is active. Look for the security event log (**Security**, **Events**).
   *Not tried yet.*
2. Before the event, run the load test (LIV-010) from **one** address, ideally the venue Wi-Fi at the
   28 December rehearsal, and check the log for blocks from the rule.
3. If blocks appear, raise the number. A block lasts 10 seconds only, but the venue sees errors.

---

## Step 10. Final checks

Tick each one for each stack. All are **not tried yet**.

- [ ] Mail: send and receive a test mail for each mailbox on `<domain>`. `spf=pass`, `dkim=pass`.
- [ ] `dig +short NS <domain>` shows the Cloudflare name servers.
- [ ] `stat -c '%a %U' /srv/tournaments/.env` shows `600 <deploy-user>`.
- [ ] `grep -n "ports:" /srv/tournaments/repo/compose/<stack>.yml` shows nothing, and `sudo ss -tlnp`
      shows no published port.
- [ ] The tunnel is **Healthy** with two connectors.
- [ ] `curl -sI https://<host>/` answers `200` and has `referrer-policy: no-referrer`.
- [ ] `dc ps -a`: `migrate` exited with `0`; `app` and `postgres` healthy.
- [ ] The sign-up check of 8.8 answers `404`.
- [ ] The `.env` of staging and production share no secret.
- [ ] No secret, host name or token was written in the repository, an issue or a chat.
- [ ] The edge rule is deployed. The load test from one address shows no blocks.
- [ ] #699 and #707 are closed, or you accept their effect in writing for the event.
