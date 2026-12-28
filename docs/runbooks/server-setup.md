# Runbook: set up the servers, Cloudflare and secrets

For the owner. Serves #54, #71, #82, #83, #84, #72, #94 and #204. Requirements: PLT-004 item 3 and
PLT-008 items 2, 4, 5 and 6 (`docs/specs/platform.md`). Nothing is marked delivered by this page.

**State of this page:** written from `main` on 17 December 2026, with the setup scripts of #752
(`compose/init-env.sh`, `compose/deploy.sh`), and updated the same day for plain Ubuntu VMs (#846).
Nobody has run these steps yet. Every step is **not tried yet**. Cloudflare changes its menus often; settings are named by their label. If a label
differs, use the closest one and tell us.

**Production is a three-node cluster since 21 December 2026** (PLT-015, ADR 0017). Its VMs, tunnel, Tailscale, bucket
and `prod.env` are set up with [cluster.md](cluster.md), not with this page. This page still sets up **staging** (one
VM), and the **single-node production fallback** (`compose/production.yml`) if the drill is a no-go or two cluster
nodes are lost ([cluster.md, section 10](cluster.md#10-the-single-node-fallback-composeproductionyml)): wherever it
says "the production VM", that is the fallback VM.

## Placeholders

Replace them with your own values. Never write a real value into the repository, an issue or a pull
request.

| Placeholder | Meaning |
|---|---|
| `<domain>` | The domain you own, now at Websupport. |
| `<staging-host>` | Public host of staging, for example `staging.<domain>`. You choose it. |
| `<production-host>` | Public host of production. Chosen once staging runs. |
| `<stack>` | `staging` or `production`. |
| `<deploy-user>` | The Linux user that runs Docker on a VM. |
| `<github-user>` | Your GitHub login (only for a private GHCR package). |
| `<full-commit-sha>` | A full 40-character commit SHA whose image is in GHCR. |
| `<old-nameserver>` | A name server of the old DNS provider. |
| `<cloudflare-nameserver>` | One of the two name servers Cloudflare gives your domain (step 1.2). |
| `<selector>` | Your DKIM selector (the label before `._domainkey`). |
| `<smtp-host>` | Outgoing mail host of your mail provider. |
| `<vm-address>` | The address of a VM, known only to you and DkIT. |
| `<user>`, `<password>`, `<db>` | Parts of `DATABASE_URL`: the three values of step 7's table. |
| `<public-key>`, `<project-id>`, `<ingest-host>` | Parts of a Sentry DSN (step 6). |
| `<reason>` | The reason the deploy script prints after `DEPLOY FAILED:`. |

## Known problems on `main`

Check this table before you start. Do not fix problems by editing files on a VM. When a row's issue
is merged, remove the row.

| What you will see | Cause | Issue |
|---|---|---|

## Order of the steps

```
Step 0  Decide and collect            (before anything)
Step 1  DNS to Cloudflare             #54    first; mail must keep working
Step 2  Prepare the two VMs           #71    can run at the same time as step 1
Step 3  Tunnels and DNS records       #82    needs step 1; gives the tunnel token
Step 4  SMTP mailbox                  #83    needs steps 1 and 2
Step 5  Turnstile keys                #84    needs step 1
Step 6  Sentry projects               #72    needs step 1
Step 7  Create the .env on each VM    #204   needs steps 2 to 6
Step 8  Deploy and check the stack    #204   needs step 7
Step 9  Edge rate limits              #94    needs step 3
Step 10 Final checks                  before the 28 December rehearsal
```

Staging first. Production only after staging works (`context.md` section 8, item 10).

---

## Step 0. Decide and collect

1. The domain and who runs its DNS now.
2. `<staging-host>`. The repository must not name it.
3. Your Cloudflare plan. Free allows one rate limiting rule (step 9). Check the plan page on the day.
4. The operating system of the two VMs. Docker's guide lists the supported ones.
5. How you reach a VM. Not through the internet (step 2.4).
6. Whether DkIT allows this personal data, minors' included, on its cluster. `context.md` section 8,
   item 9 is open. If the answer is no, stop and tell us.

---

## Step 1. Move the DNS to Cloudflare without breaking mail (#54)

Goal: Cloudflare answers DNS for `<domain>`; mail keeps working throughout. Mail records: MX, SPF
(TXT starting `v=spf1`), DKIM (TXT or CNAME at `<selector>._domainkey`), DMARC (TXT at `_dmarc`).

*All of step 1 is not tried yet.*

### 1.1 Save the old records

1. In the old provider's DNS page, write down or export every record (type, name, value, priority,
   TTL). Keep the file outside the repository.
2. Lower the TTL of MX, SPF, DKIM and DMARC to the smallest value allowed, at least one day before.
3. Keep the old DNS zone and account active **for at least a week after the move**.
4. If DNSSEC is on, turn it off at the registrar at least one day before, then check:

```
dig +short DS <domain>
```

   You should see no output. If a DS line shows, do not go on to 1.5.

5. Save what the world sees now. Sorted, so that the same answer gives the same file:

```
dig +short MX <domain> | sort > before-mx.txt
dig +short TXT <domain> | sort > before-spf.txt
dig +short TXT <selector>._domainkey.<domain> | sort > before-dkim.txt
dig +short CNAME <selector>._domainkey.<domain> | sort >> before-dkim.txt
dig +short TXT _dmarc.<domain> | sort > before-dmarc.txt
```

   You should see MX lines with a priority, a TXT line starting `"v=spf1`, a DKIM value and a TXT
   line starting `"v=DMARC1`. An empty file means that record does not exist today.
   If it fails: `dig` is missing. Run all of step 1 in one Linux shell that has `dig` (WSL or a VM), not in PowerShell.

6. Send a test mail from outside to each mailbox on `<domain>`, and from each mailbox outside. In
   "show original" write down `spf=pass` and `dkim=pass`.

### 1.2 Add the domain to Cloudflare

1. Cloudflare dashboard: **Domains**, **Onboard a domain**. Enter `<domain>`, choose the option that
   scans for existing DNS records, pick Free, select **Continue**.
2. Open **DNS Records**. Write down the two name servers Cloudflare gives (the `<cloudflare-nameserver>`
   values).

You should see the records Cloudflare found.

### 1.3 Compare every record and set it to DNS only

1. Every saved old record must be on the Cloudflare list. Add the missing ones by hand.
2. Set **Proxy status** to **DNS only** (grey cloud) for **every** imported record, not only the mail
   ones. Mail and imports do not work through the Cloudflare proxy.
3. Do not add tunnel records yet (step 3).

### 1.4 Check Cloudflare's name servers before the switch

Still before the switch, ask Cloudflare's name server directly and compare with the saved files:

```
dig +short MX <domain> @<cloudflare-nameserver> | sort > cf-mx.txt
dig +short TXT <domain> @<cloudflare-nameserver> | sort > cf-spf.txt
dig +short TXT <selector>._domainkey.<domain> @<cloudflare-nameserver> | sort > cf-dkim.txt
dig +short CNAME <selector>._domainkey.<domain> @<cloudflare-nameserver> | sort >> cf-dkim.txt
dig +short TXT _dmarc.<domain> @<cloudflare-nameserver> | sort > cf-dmarc.txt
diff before-mx.txt cf-mx.txt
diff before-spf.txt cf-spf.txt
diff before-dkim.txt cf-dkim.txt
diff before-dmarc.txt cf-dmarc.txt
```

You should see no output from the four `diff` lines. If the Cloudflare name server answers nothing, the
zone is not ready: do not switch, and tell us. If a diff shows, fix the record in Cloudflare first. If DKIM is a CNAME, `before-dkim.txt` also holds the key text. Then only the CNAME target line must match.

### 1.5 Switch the name servers

1. At the registrar, replace the old name servers with the two from 1.2. Type them exactly.
2. Wait up to 24 hours. The zone shows **Active** on the **Domains** page.

```
dig +short NS <domain>
```

You should see the two Cloudflare name servers. If the zone stays "Pending Nameserver Update", check
that the registrar saved the new name servers and that no old one remains.

### 1.6 Check mail after the move

Repeat the five `dig` commands of 1.1 with `after-*.txt` names (add `| sort`), then:

```
diff before-mx.txt after-mx.txt
diff before-spf.txt after-spf.txt
diff before-dkim.txt after-dkim.txt
diff before-dmarc.txt after-dmarc.txt
```

You should see no output. Also `dig +short MX <domain> @<old-nameserver>` should match. Send the test
mails of 1.1 again, both ways. Continue to step 3 only when all mail arrives with `spf=pass` and
`dkim=pass`.

### 1.7 Go back

1. Quick repair first: correct or add the record in Cloudflare. It takes effect as fast as its TTL.
2. Otherwise put the old name servers back at the registrar. This can take up to a day, because the
   name server TTL at the registry cannot be lowered. It is done when `dig +short NS <domain>` shows
   the old name servers. This is why the old zone stays active.
3. Turn DNSSEC on again only if it was on before, and only when the name servers are stable.

---

## Step 2. Prepare the two VMs (#71)

Goal: one VM for `<staging-host>` and one for `<production-host>`. Each has Docker, Compose, the
clone, and no inbound ports (PLT-008 items 2 and 5). Do the same on both; staging first.

*All of step 2 is not tried yet.* The Ansible route (2.0) was only tried on a disposable Ubuntu container,
not on a VM. Sections 2.1 to 2.4 are the manual fallback: the same result by hand.

### 2.0 The Ansible route, from WSL (normal way)

Ansible prepares the VM: Docker and the Compose plugin, the container log limits, the clock, automatic
security updates (no reboot, no Docker restart), the deploy user and the clone. It never handles secrets:
create the `.env` by hand in step 7. Run it from Ubuntu in WSL over SSH with a key. Supported: **Ubuntu 22.04, 24.04
or 26.04 LTS** (x86_64 or arm64). Any other system is refused before anything changes.

Keep the clone and the inventory on the WSL file system (`~/`), not under `/mnt/c`: Ansible ignores
`ansible.cfg` in a world-writable folder.

Install Ansible once, in a virtual environment (versions pinned in `compose/ansible/requirements.txt`):

```
sudo apt-get update
sudo apt-get install -y python3-venv git openssh-client
git clone https://github.com/<github-owner>/tournaments.git ~/src/tournaments
python3 -m venv ~/.venvs/tournaments-ansible
~/.venvs/tournaments-ansible/bin/pip install -r ~/src/tournaments/compose/ansible/requirements.txt
~/.venvs/tournaments-ansible/bin/ansible --version
```

You should see `ansible [core 2.21.7]`.

Make an SSH key for this VM and put its public half on the VM by hand, for the login name of the VM
(`<ssh-user>`, a user with `sudo`). The private key stays on WSL:

```
ssh-keygen -t ed25519 -f ~/.ssh/<key-name>
ssh-copy-id -i ~/.ssh/<key-name>.pub <ssh-user>@<vm-address>
```

The first SSH connection asks you to accept the VM's host key. Compare its fingerprint with the one DkIT
gives you before you say yes. Ansible keeps host key checking on; do not turn it off.

Write the inventory outside the repository, from the example (placeholders only, replace each one):

```
mkdir -p ~/.config/tournaments
cp ~/src/tournaments/compose/ansible/inventory.example.yml ~/.config/tournaments/inventory.yml
```

Then, in `compose/ansible`:

```
cd ~/src/tournaments/compose/ansible
~/.venvs/tournaments-ansible/bin/ansible-playbook -i ~/.config/tournaments/inventory.yml setup.yml --syntax-check
~/.venvs/tournaments-ansible/bin/ansible-playbook -i ~/.config/tournaments/inventory.yml setup.yml --ask-become-pass
```

`--ask-become-pass` asks for the VM's `sudo` password in the terminal; nothing stores it. You should see
`PLAY RECAP` with `failed=0`. Run the same playbook a second time: the recap must show `changed=0`.
Do not run it against the staging or production VM until you have checked it on a disposable system.

**Clean up the disposable test system.** The check for #833 ran on Docker containers on the developer's
machine, named `tournaments-833-*`. Remove them on that machine when you no longer need them. These
commands touch only those test objects, never the app's containers, volumes or backups:

```
docker rm -f tournaments-833-ctl tournaments-833-vm tournaments-833-vm22 tournaments-833-vmb tournaments-833-vm22b
docker network rm tournaments-833-net
docker image rm tournaments-833-base:24.04 tournaments-833-base:22.04
```

Check that nothing is left: `docker ps -a --filter name=tournaments-833` and
`docker images "tournaments-833-*"` print only their header lines.

Then create the `.env` on the VM by hand (step 7). Ansible does not do it:

```
ssh -t <ssh-user>@<vm-address> sudo -u <deploy-user> sh /srv/tournaments/repo/compose/init-env.sh
```

Continue with [deploy-and-rollback.md, section 2.0](deploy-and-rollback.md#20-the-ansible-route-from-wsl).

### 2.1 Install (manual fallback)

Needed: Docker Engine with the Compose plugin (v2), `git`, `openssl`, `curl`, `dig`.

**On Ubuntu** (a long-term support release), as a user with `sudo`. These commands follow Docker's
guide for Ubuntu (<https://docs.docker.com/engine/install/ubuntu/>); if they differ on the day, the
guide wins. Use Docker's own packages, not Ubuntu's `docker.io`: if `docker.io` or `podman-docker` is
already installed, remove it first, as the guide says.

```
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl dnsutils
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

If `apt-get update` says the Docker repository has no `Release` file, your Ubuntu release is too new
or too old for Docker's packages: check the guide's list of supported releases. On another system,
follow Docker's guide for it: <https://docs.docker.com/engine/install/>.

Docker must start again after a reboot:

```
sudo systemctl enable --now docker
systemctl is-enabled docker
```

You should see `enabled`. Check the versions:

```
docker --version
docker compose version
git --version
openssl version
```

You should see a version for each, and `dig -v` prints one too. Then:

```
sudo docker run hello-world
```

You should see "Hello from Docker!".

`<deploy-user>` runs the stack. If that user does not exist yet, create it with
`sudo adduser <deploy-user>`. It must be in the `docker` group, so that the deploy script can run Docker:
`sudo usermod -aG docker <deploy-user>`, then log in again as that user. `docker ps` must then work
without `sudo`. The group gives root rights, so add only
`<deploy-user>`. The deploy script checks that Docker answers and stops with a message if not.

### 2.2 The image in GHCR

The image is `ghcr.io/wh1te-shad0w/tournaments:<full-commit-sha>`. The main pipeline (`.github/workflows/main.yml`)
pushes it on each push to `main`, only after that run's checks and tests passed. Use only a SHA whose `main` run finished green.

The package is **public**: on 17 December 2026 an anonymous pull of a `main` tag worked, so the VM needs
no login. If it is ever made private, run `docker login ghcr.io -u <github-user>` on each VM, type a
token that has only `read:packages` when Docker asks, and never put the token on the command line
(Docker keeps it unencrypted).

```
docker pull ghcr.io/wh1te-shad0w/tournaments:<full-commit-sha>
```

You should see "Downloaded newer image" or "Image is up to date". `denied` or `unauthorized` means a
private package without login. `manifest unknown` means the tag does not exist.

The production cluster (PLT-015) also needs the Postgres + Patroni image,
`ghcr.io/wh1te-shad0w/tournaments-patroni:<full-commit-sha>`, built from `compose/cluster/patroni/Dockerfile`
(Postgres 16.16, Patroni 4.1.6, psycopg 3.3.10). The same `main` run pushes it with the same tag, so one SHA
names both images. It is a separate GHCR package: after its first push, check in the package settings that it
is public like the app image (or log in on each cluster VM as above). It reads its configuration from
`/etc/patroni/patroni.yml`, which the cluster stack renders when the container starts.

### 2.3 Clone the repository

```
sudo mkdir -p /srv/tournaments
sudo chown <deploy-user>: /srv/tournaments
cd /srv/tournaments
git clone https://github.com/WH1TE-SHAD0W/tournaments.git repo
```

You should see `/srv/tournaments/repo/compose` with `init-env.sh`, `deploy.sh`, the three Compose
files, and `.env.example`. The `.env` goes to `/srv/tournaments/.env`, next to `repo`. The scripts
use that path by default. To update the scripts later, check out the new SHA instead of pulling:
[deploy-and-rollback.md, section 2.1](deploy-and-rollback.md#21-check-out-the-sha).

### 2.4 No inbound ports

```
grep -n "ports:" /srv/tournaments/repo/compose/staging.yml /srv/tournaments/repo/compose/production.yml
```

You should see no output. The stacks use `expose`, not `ports`. The deploy script refuses a Compose
file that publishes a port. Never use `compose/dev.yml` on a VM: it publishes 5432.

After the stack runs (step 8):

```
sudo ss -tlnp
```

You should see no Docker port on `0.0.0.0` or `[::]`, for example `3000` or `5432`. Only your own
way in (SSH) may show, and it must not be reachable from the internet. Ask whoever runs the DkIT
network to confirm.

Outside check: `nmap -Pn <vm-address>` from a machine outside DkIT. You should see no open port.
*Not tried yet. Ask DkIT before you scan.* With `ufw` installed: `sudo ufw status verbose` should show
`Default: deny (incoming)`. *Not tried yet.*

---

## Step 3. Create the tunnels and DNS records (#82)

Goal: one tunnel per stack, with two replicas (`cloudflared-1` and `cloudflared-2`). Both use the same
token. Exactly two connectors per tunnel.

*All of step 3 is not tried yet.* Needs step 1 done.

1. Cloudflare dashboard: **Networking**, **Tunnels** (or **Zero Trust**, **Networks**). Select
   **Create a tunnel** and name it `tournaments-staging`.
2. The page shows an install command. **Do not run it.** Copy only the token (long text starting
   `eyJ`). It is a secret. Keep it in the clipboard only until step 7.
3. Open the tunnel's published application routes. **Add route**, then **Published application**.
4. Subdomain and **Domain** make `<staging-host>`. **Service**: type `HTTP`, URL `app:3000`. `app` is
   the Compose service name; `3000` is the default `PORT`.
5. Save. Cloudflare creates the DNS record: a CNAME to the tunnel, orange cloud. This is the only
   proxied record.
6. Repeat for production with its own tunnel, its own token and `<production-host>`.

**Check the name before you copy a token.** The token of the staging tunnel goes to the staging VM
only. Check it at step 8.6 after the staging deploy, before production is deployed.

What you should see: the tunnel **Inactive** until the stack runs. After step 8: **Healthy**, two
connectors.

If it fails: a token copied with a character missing, or outbound port 7844 blocked on the VM. Read
`dc logs --tail 50 cloudflared-1` (step 8.2).

**This log is private (PRV-005 item 6):** it can hold the full address of a failed request, with the token of a
player's personal link or of an admin's emailed password-reset or verification link. Read it on the VM; never paste a line of it into an issue, a chat,
a document or a support request.

---

## Step 4. The SMTP mailbox for admin emails (#83)

Goal: a mailbox on `<domain>` that sends the admin verification and reset emails. Needs steps 1 and 2.

*All of step 4 is not tried yet.*

1. Create a mailbox, for example `noreply@<domain>`, with a long password.
2. Note the provider's SMTP settings: host `<smtp-host>`, port, login. Use **587** (plain start,
   upgraded by STARTTLS) or **465** (encrypted from the start; the code supports it, not tried).
3. Check that the VM reaches the mail host:

```
openssl s_client -starttls smtp -connect <smtp-host>:587 -crlf
```

   You should see a certificate and a line starting `250`. Type `QUIT`. If it hangs, ask DkIT: some
   networks block outbound SMTP.

4. The values go to the setup script in step 7. The sender must pass SPF and DKIM for `<domain>`.

After step 8.10 the app log should say `Email is configured; the SMTP server has not been tried yet`.
If it says `Email is off: SMTP_HOST and SMTP_PORT must both be set`, the values were not written.

---

## Step 5. The Turnstile keys (#84)

Goal: one Turnstile widget per host. It keeps bots from the registration form (REG-002).

*All of step 5 is not tried yet.*

1. Cloudflare dashboard: **Turnstile**, **Add widget**.
2. **Widget name** `tournaments-staging`. **Hostname** `<staging-host>` only. **Widget mode**
   **Managed**.
3. **Create**. Copy the **Site key** and the **Secret key**.
4. Repeat for `<production-host>`.

Where the keys go:

| Key | Variable | Used |
|---|---|---|
| Secret key | `TURNSTILE_SECRET_KEY` | VM `.env`. The server checks each token with it. |
| Site key | `TURNSTILE_SITE_KEY` | VM `.env`. The server hands it to the browser at run time (`GET /api/config`), so one image serves both stacks. Enter the stack's own site key. |

Enter each stack's own real site key in step 7. The page gets it at run time, so no build is needed.

Staging only, if the test pair is used: Cloudflare's public test secret `1x0000000000000000000000000000000AA`
pairs with the test site key `1x00000000000000000000AA`. **Test keys accept everybody, including bots.** Never in
production. Take them off staging before real registrations start. With an empty
`TURNSTILE_SECRET_KEY` the server refuses every registration.

---

## Step 6. The Sentry projects and DSNs (#72)

Goal: one Sentry project (platform **Node.js**) that the server and the web app both report to, with one
DSN. A DSN is the address errors are sent to.

*All of step 6 is not tried yet.*

1. Create the project: one for each stack (staging, production), or one project with an environment name.
2. **Client Keys (DSN)** in that project: copy the DSN, shaped `https://<public-key>@<ingest-host>/<project-id>`.
3. `SENTRY_DSN` goes to step 7, one value per stack, and the same value serves the server and the browser.
   The server accepts only an `https` address with a path. The browser gets it from the server at run time
   (`GET /api/config`); there is no build variable. The server allows only that host in its Content Security
   Policy. The server sends its own unexpected errors (the ones answered with `500`) to the same DSN, with
   no message, request body, query string, cookies or headers: only the error's class, its database code,
   the stack frames and the method and path (tokens masked).

Sentry is optional: an empty answer is accepted in step 7.

---

## Step 7. Create the `.env` on each VM (#204)

Needs steps 2 to 6. Do this on each VM separately. Never reuse secrets between staging and
production. Never type a secret on a shared screen or into a chat.

The setup script makes all generated secrets itself, asks only for what only you know, never prints a
value, writes the file with mode 600, and refuses a path inside the clone.

*All of step 7 is not tried yet.*

```
cd /srv/tournaments/repo
# first check out the SHA you deploy (deploy-and-rollback.md, section 2.1); do not pull
sh compose/init-env.sh
```

It asks, in order: stack (`staging` or `production`); public address `https://<staging-host>` (no `/`
at the end); the tunnel token (hidden); Turnstile site key and secret (secret hidden; Enter to skip);
Sentry DSN (Enter to skip); SMTP host (Enter skips all SMTP questions), port (587), user, password
(hidden), sender `noreply@<domain>`; admin 1 email, password twice (hidden, 12 to 128 characters), name;
admin 2 the same.

You should see:

```
Written: /srv/tournaments/.env (mode 600), for the staging stack
Generated: POSTGRES_PASSWORD, BETTER_AUTH_SECRET, REFEREE_COOKIE_SECRET, PIN_ENCRYPTION_KEY (values are not shown).
Keep a copy of this file in a password manager. Nothing else holds the secrets.
Next: sh /srv/tournaments/repo/compose/deploy.sh staging <full-commit-sha>
```

A "Warning: Turnstile is not complete" line means a key is empty. Registration is refused until both
are set. Check the rights:

```
stat -c '%a %U' /srv/tournaments/.env
```

You should see `600 <deploy-user>`.

If it fails:

| You see | What to do |
|---|---|
| `... already exists. Nothing was changed.` | Do not delete it unless it is a new install with no data. A new file does not work with an existing database: the database password is fixed when the data is first created. |
| `you may not write in the folder` | Run as `<deploy-user>` in a folder you own. |
| `is inside a git work tree` | Use the default path, outside the clone. |
| `must not contain a single quote or a line break` / `must not end with a backslash` | Choose another value. |
| `The address must start with https://` | Type `https://<staging-host>`. |
| `the input ended before ... Nothing was written.` | The terminal closed. Run again. |

**Change a value later:** edit `/srv/tournaments/.env` in an editor (keep mode 600), then deploy the
same tag (step 8.1). Do not run `init-env.sh` for a change: it never overwrites.

### Variables

| Variable | Where to get it | VM or build |
|---|---|---|
| `STACK` | Written by the script. Required by `deploy.sh`. | VM |
| `IMAGE_TAG` | Not in the file. `deploy.sh` sets it from `<full-commit-sha>`. | VM (set by the script) |
| `APP_IMAGE` | Default `ghcr.io/wh1te-shad0w/tournaments`. Leave it. | VM (optional) |
| `NODE_ENV` | Written: `production`. | VM |
| `PORT` | Written: `3000`. If changed, change the tunnel URL. | VM |
| `APP_ORIGIN` | `https://<staging-host>`, no path. Written by the script. | VM |
| `POSTGRES_USER`, `POSTGRES_DB` | Written: `tournaments`. | VM |
| `POSTGRES_PASSWORD` | Generated (48 hex characters). | VM |
| `DATABASE_URL` | Generated: `postgresql://<user>:<password>@postgres:5432/<db>`. | VM |
| `BETTER_AUTH_SECRET` | Generated (64 hex characters). Signs admin sessions. | VM |
| `REFEREE_COOKIE_SECRET` | Generated (64 hex characters). Signs referee sessions. | VM |
| `PIN_ENCRYPTION_KEY` | Generated (64 hex characters). Encrypts the stored copies of the PINs and of the players' personal links so the console can show them (PLT-013). Required: the app does not start without it. A `.env` made before #1067 lacks it: add a line `PIN_ENCRYPTION_KEY='<openssl rand -hex 32>'`, then deploy. | VM |
| `ADMIN_1_EMAIL`, `ADMIN_1_PASSWORD`, `ADMIN_1_NAME` | You choose. Password 12 to 128 characters. | VM |
| `ADMIN_2_EMAIL`, `ADMIN_2_PASSWORD`, `ADMIN_2_NAME` | As above. | VM |
| `TURNSTILE_SECRET_KEY` | Step 5. | VM |
| `TURNSTILE_SITE_KEY` | Step 5 (site key). The browser gets it at run time. | VM |
| `SENTRY_DSN` | Step 6. The browser gets it at run time. | VM |
| `REGISTRATION_RATE_LIMIT` | Empty: 600 attempts per address per 10 minutes. Leave it empty at the venue, where all players share one address; a number only overrides it. | VM (optional) |
| `SIGNUP_RATE_LIMIT` | Empty: 10 organiser sign-ups per address per hour (PLT-004 item 4); a number only overrides it. Not asked by `init-env.sh`: it writes the line empty. | VM (optional) |
| `BACKUP_AGE_RECIPIENT`, `BACKUP_BUCKET` | The 5-minute encrypted backups (PLT-007, `compose/backup.sh`): the owner's age public key (`age1…`, never the private key) and `r2:<bucket>`. `init-env.sh` asks for the bucket's endpoint, name, token and the age key, and writes the token to `backup_rclone.conf` next to the `.env` (mode 600), never to the `.env` (#1466). Empty: the dumps stay on the VM only. Turning the dumps on: [backup-and-monitoring.md](backup-and-monitoring.md#3-turn-the-5-minute-dumps-on). | VM (optional) |
| `BACKUP_HEARTBEAT_URL` | The address of the check that alerts your phone when backups stop (PLT-007 item 3). `init-env.sh` does not ask for it; add it by hand: [backup-and-monitoring.md, 5.1](backup-and-monitoring.md#51-the-backup-alert-plt-007-item-3). A secret. Empty: no alert. | VM (optional) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Step 4. `SMTP_FROM` is `noreply@<domain>`; the default `noreply@tournaments.local` is refused by mail servers. | VM |
| `CLOUDFLARE_TUNNEL_TOKEN` | Step 3. | VM |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | The private Cloudflare R2 bucket of uploaded diploma templates (ADM-017; created by the owner, #1130) and sponsor logos (SPN-003). All four or none: a partial set stops the app at start and names the missing variables. `R2_ACCOUNT_ID` is the 32-hex account id; `R2_BUCKET` the bucket name. Create the bucket private (no public access, no r2.dev address) and its API token with **Object Read & Write** on that bucket only. Empty: no template or sponsor logo uploads. `init-env.sh` asks for them (#1466); a `.env` made before that lacks them: add the four lines, then deploy. | VM (optional) |
| `R2_JURISDICTION` | `eu` when the bucket's jurisdiction is European Union (its S3 API address reads `<account>.eu.r2.cloudflarestorage.com`); the server then uses the EU endpoint, the only one that bucket answers on. Empty: the default endpoint. Any other value stops the app at start. | VM (optional) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | The Google Gemini key that reads uploaded diploma templates (ADM-015; created by the owner, #1130) and the model, default `gemini-3.5-flash`. Only the diploma's artwork is sent, never a player's data; the key is never logged. Use a paid-tier key, whose terms keep Google from training on the content. Empty key: no template uploads in production. `init-env.sh` asks for them and refuses a model name the app would refuse (#1466); a `.env` made before that lacks them: add the lines, then deploy. | VM (optional) |
| `SSTZ_REGISTER`, `SSTZ_CACHE_DAYS` | Looking players up in the SSTZ's public register (DET-001, #1658). `SSTZ_REGISTER=fake` on a server that must never contact the SSTZ: staging and load tests; it then uses invented people. Leave it empty on production: the real register. Any other value stops the app at start. `SSTZ_CACHE_DAYS`: for how many days an answer is used again, 1 to 30; empty: 7. Not asked by `init-env.sh`: add the lines by hand, then deploy. | VM (optional) |

Development and tooling variables (`BASE_URL`, `CI`, `GITHUB_*`, `GH_TOKEN`, the drizzle `DATABASE_URL`)
are not for a VM.

### Change the database password (numbered)

Postgres reads its password only when the data volume is first created. Changing `.env` alone breaks
the app. Do this outside event hours. The database restarts.

1. Make a new value: `openssl rand -hex 24`. Hex has no characters that break `.env` or `DATABASE_URL`.
   It shows on the screen: do this alone. Save the new and the old value in your password manager, then run `clear`.
2. Inside the database (define the `dc` helper of step 8.2 first): `dc exec postgres psql -U tournaments -d tournaments`, then `\password tournaments`,
   and type the new value. Leave with `\q`.
3. Edit `/srv/tournaments/.env`: `POSTGRES_PASSWORD` and `DATABASE_URL` (same new value).
4. Deploy the same tag (step 8.1). The deploy takes a backup first and recreates the containers.
5. Step 8.3: `dc ps -a` shows `postgres` and `app` healthy.

Way back: `\password` with the old value, put the old values in `.env`, deploy the same tag. Keep the
old value until the site works. *Not tried yet.*

### Other secrets

| Secret | How to change | What breaks |
|---|---|---|
| `BETTER_AUTH_SECRET` | `openssl rand -hex 32`, edit `.env`, deploy the same tag. | Admins are signed out. Stored replies cannot be replayed. Referees are not affected. |
| `REFEREE_COOKIE_SECRET` | Same. | Every referee enters the PIN again. |
| `PIN_ENCRYPTION_KEY` | Same. | The console can no longer show the referee PIN ("Uložený PIN sa nedá zobraziť") until an admin sets a new one. Referees keep signing in. No player's link made before can be shown any more ("Tento odkaz sa nedá zobraziť"); the links keep working, but showing one needs **Nový odkaz**, which stops the old one. Do not change this key during an event. |
| `CLOUDFLARE_TUNNEL_TOKEN` | Cloudflare: the tunnel, refresh the token. Edit `.env`, deploy. | Site down until the new token runs. |
| `TURNSTILE_SECRET_KEY` | Widget: rotate the secret. Edit `.env`, deploy. | Registration refused until both match. |
| SMTP password | Mail provider, then `.env`, deploy. | No mail until both match. |
| Admin password | `dc exec app node apps/server/dist/modules/auth/cli-create-admin.js` (source `apps/server/src/modules/auth/cli-create-admin.ts`). For an existing email it sets the new password and signs that admin out. | That admin is signed out. |

Manual generation, only if the script cannot run: `openssl rand -hex 32` for the two cookie secrets,
`openssl rand -hex 24` for the database password.

---

## Step 8. Deploy the stack and check it (#204)

Needs step 7. The deploy script checks the `.env` and the Compose file, takes a backup, runs the
migration, starts the stack and waits for the health check.

For production, write `production` for `staging` and `<production-host>` for `<staging-host>` in every command.

*All of step 8 is not tried yet.*

### 8.1 Deploy

The command, the expected output and the failure table are in
[deploy-and-rollback.md, section 2](deploy-and-rollback.md#2-deploy-the-first-one-goes-to-staging-227), after the
checkout in [section 2.1](deploy-and-rollback.md#21-check-out-the-sha). Do not run `git pull` on the
clone: after a detached checkout it fails.

Backups of later deploys go to `/srv/tournaments/backups/`. They hold personal data: keep the folder
private. The script keeps the 10 newest per stack.

### 8.2 Helper for the checks

Set this once per shell session, with the same full SHA you deployed:

```
cd /srv/tournaments
dc() { IMAGE_TAG=<full-commit-sha> docker compose -p tournaments-<stack> --env-file /srv/tournaments/.env -f /srv/tournaments/repo/compose/<stack>.yml "$@"; }
```

For production use `<stack>` = `production`. Compose needs `IMAGE_TAG` even for `ps`, so the helper sets it.

### 8.3 State

```
dc ps -a
```

You should see `postgres` and `app` `healthy`, `cloudflared-1` and `cloudflared-2` `running`, and
`migrate` `exited (0)`.

### 8.4 Database

```
dc exec postgres psql -U tournaments -d tournaments -c "select extname from pg_extension where extname = 'unaccent'; select collname from pg_collation where collname = 'sk_sk_icu';"
```

You should see one row `unaccent` and one row `sk_sk_icu`. *Not tried yet on a VM.*

**A refused row leaves no values in the database's log (PRV-005 item 5).** *Not tried yet on a VM.* The block makes a temporary
table that is gone at once, and two rows in it are refused on purpose; it touches no app table:

```
dc exec postgres psql -U tournaments -d tournaments -Atc "SHOW log_error_verbosity"
dc exec -T postgres psql -q -U tournaments -d tournaments <<'SQL'
CREATE TEMP TABLE log_check (email text UNIQUE, age int CHECK (age > 3));
INSERT INTO log_check VALUES ($1, $2) \bind 'jakub.kovac@example.test' 14 \g
INSERT INTO log_check VALUES ($1, $2) \bind 'jakub.kovac@example.test' 15 \g
INSERT INTO log_check VALUES ($1, $2) \bind 'jakub.kovac@example.test' 1 \g
SQL
dc logs --since 5m postgres 2>&1 | grep -c 'ERROR:.*log_check'
dc logs --since 5m postgres 2>&1 | grep -c 'jakub.kovac'
```

You should see `terse`, two errors with a `DETAIL` line on your screen (only the log leaves it out), then `2` and `0`.
Type no real name or email into `psql`: a statement typed by hand with values in it is logged as it is when it fails.

### 8.5 The app inside the VM

```
dc exec app node -e "fetch('http://127.0.0.1:3000/health').then(r=>console.log(r.status))"
```

You should see `200`. `503` means the app cannot reach the database, the migrations are not applied, or
its LISTEN connection is down (PLT-005): read `dc logs --tail 50 app`. Do not trust `GET /` for this:
it answers even when the database is down, and the Compose check still uses it (#820).

### 8.6 The tunnel

Cloudflare: **Networking**, **Tunnels**. The tunnel shows **Healthy** with **exactly two** connectors.
After the staging deploy, `tournaments-staging` must have two connectors and `tournaments-production` must be **Inactive**. If it is the other way round, the staging VM has the production token: correct `CLOUDFLARE_TUNNEL_TOKEN` in `.env` and deploy the same tag. After the production deploy, each tunnel has two.
Four connectors mean the token of the other tunnel is on this VM: stop this stack
(`dc stop`), check step 3, and tell us. If it shows no connector, read
`dc logs --tail 50 cloudflared-1`.

**This log is private (PRV-005 item 6):** it can hold the full address of a failed request, with the token of a
player's personal link or of an admin's emailed password-reset or verification link. Read it on the VM; never paste a line of it into an issue, a chat,
a document or a support request.

### 8.7 From outside

```
curl -sI https://<staging-host>/
```

You should see `HTTP/2 200` and `referrer-policy: no-referrer`. `502` or `530` (error 1033) means the
tunnel is not connected or the URL in step 3 is wrong.

### 8.8 Public sign-up is refused

```
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<staging-host>/api/auth/sign-up/email -H 'Content-Type: application/json' --data '{}'
```

You should see `404` (ADM-001: no public sign-up, #697). Any other answer: stop and tell us.

### 8.9 Admin sign-in is mounted

```
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<staging-host>/api/auth/sign-in/email -H 'Content-Type: application/json' --data '{}'
```

You should see a code that is not `404`, for example `400` or `401`. Then sign in with `ADMIN_1_EMAIL`
and its password on the admin screen of the web app. *Not tried yet; check the admin address in the
web app first.*

### 8.10 Mail status

```
dc logs app | grep -i "email"
```

You should see `Email is configured; the SMTP server has not been tried yet` (SMTP set) or the
`Email is off` warning (not set). The log never shows an address or a password.

### 8.11 Deploy a newer tag, or go back

Newer: check out the new SHA and deploy it, as in
[deploy-and-rollback.md, section 2](deploy-and-rollback.md#2-deploy-the-first-one-goes-to-staging-227). Back: use
[section 5](deploy-and-rollback.md#5-roll-back). Do not use `previous`.

`/health` answers `200` when Postgres, the migrations and the LISTEN connection are up, otherwise `503`. The Compose
check still asks `GET /` (#820), so check `/health` by hand after a deploy (8.5, and deploy-and-rollback.md section 3).

---

## Step 9. Edge rate limits (#94)

Goal: Cloudflare limits requests in front of `/register` and `/api` (PLT-004 item 3), high enough for the
venue. Needs step 3.

*All of step 9 is not tried yet.* The limits below were checked on Cloudflare's rate limiting page on
17 December 2026: Free has one rule with a 10-second period and fields Path and Verified Bot; Pro has
two rules per zone and also the Host field.

Paths: `/register` and `/register/...` (web pages), `/api/register` (public registration), `/api/public/...`,
`/api/referee/...`, `/api/admin/...`.

**The numbers.** Per IP address, per 10 seconds: viewers about 1,667 (250 viewers, polling every 3 s,
two requests a poll), referees 30, admins 50, registration 800 (200 players, about 4 requests each). Sum
about 2,550; with a 50 percent margin, **3,800** for everything, and **1,200** for registration alone.

### Free plan: one rule

1. Dashboard of `<domain>`: **Security**, **Security rules**, **Create rule**, **Rate limiting rule**.
2. **Rule name** `tournaments-edge`.
3. **Expression**: `(starts_with(http.request.uri.path, "/api/")) or (starts_with(http.request.uri.path, "/register"))`
4. **With the same characteristics**: **IP**. **When rate exceeds**: **3800** requests per **10 seconds**.
5. **Then take action**: **Block**, **Duration** **10 seconds** (the only value on Free). **Deploy**.

No host filter: Free cannot use one, and the rule covers both hosts.

### Pro plan: two rules, no host filter

| Rule | Expression | Limit |
|---|---|---|
| Registration | `(http.request.uri.path eq "/api/register" or starts_with(http.request.uri.path, "/register"))` | 1200 per 10 seconds per IP |
| Everything else | `starts_with(http.request.uri.path, "/api/")` | 3000 per 10 seconds per IP |

`/api/register` counts against both rules.

### What the server limits

The edge rule is a flood guard only. The server limits: registration per address (600 attempts per
10 minutes by default, `REGISTRATION_RATE_LIMIT`, see the variables table) and the referee PIN per device
(SCO-001; a shared address is never locked).

### Check

1. The rule is active after deploy; the security event log shows its events. *Not tried yet.*
2. Load test LIV-010 (250 viewers, 10 referees): **not possible until the script exists in `load/`**
   (the folder is not in the repository yet). When it exists: staging only, from one address, never
   production.
3. A block lasts 10 seconds. If blocks show at the venue, raise the number.

---

## Step 10. Final checks

Everything is **not tried yet**.

Tick for each stack:

- [ ] `stat -c '%a %U' /srv/tournaments/.env` shows `600 <deploy-user>`.
- [ ] `grep -n "ports:" /srv/tournaments/repo/compose/<stack>.yml` shows nothing; `sudo ss -tlnp` shows no published port.
- [ ] The tunnel is **Healthy** with exactly two connectors.
- [ ] `curl -sI https://<host of this stack>/` answers `200` with `referrer-policy: no-referrer`.
- [ ] `curl -s -o /dev/null -w '%{http_code}\n' https://<host of this stack>/health` answers `200`.
- [ ] `systemctl is-enabled docker` shows `enabled`.
- [ ] `dc ps -a`: `migrate` exited `0`; `app` and `postgres` healthy.
- [ ] The sign-up check of 8.8 answers `404`.

Tick once:

- [ ] Mail: test mails to each mailbox on `<domain>`, `spf=pass`, `dkim=pass`.
- [ ] `dig +short NS <domain>` shows the Cloudflare name servers.
- [ ] No secret, host name or token is in the repository, an issue or a chat.
- [ ] The staging and production `.env` share no secret.
- [ ] Before the event: the deployed tag contains #699, #707 and #708 (check the tag's commit). No stack uses Cloudflare's test Turnstile secret.
- [ ] Staging only, never production: LIV-010 load test run, once the script exists.
