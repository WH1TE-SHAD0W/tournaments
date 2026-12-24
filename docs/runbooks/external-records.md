# Runbook: what Sentry and Cloudflare keep

Sentry and Cloudflare keep records outside our servers. This page says what they hold, how long, which part is
personal data and who can read it, and what the owner checks in the two dashboards (PRV-005 item 8).

**Nobody has looked in either dashboard for this page.** The plans in use, every retention time and every quota
below come from **search summaries** of the official documentation, as of December 2026, because the pages themselves
could not be opened. They are marked **(search summary)**. Where a dashboard says something else, the dashboard is
right: correct this page. The app cannot shorten any of these times.

All of these records are **private**. Only people to whom the owner gave access to the Sentry or the Cloudflare
account may read them.

- **Cloudflare's records are never pasted anywhere**: not into an issue, a chat, a document or a support request.
- From a Sentry report, only the error's class, code, stack, path, release and request id may be quoted.
- `cloudflared`'s own log on the VM is private in the same way (PRV-005 item 6, [server-setup.md](server-setup.md)).

## Plans in use

| Service | Plan in use | Checked on |
|---|---|---|
| Sentry | not checked yet | – |
| Cloudflare | not checked yet | – |

The owner fills this in ([The owner's checks](#the-owners-checks)). A plan name is fine here; an account, project or
host name is not.

## Sentry

### Error reports

| | |
|---|---|
| What it holds, from the server | The error's class, its database code, the stack (file, function, line), the method and path of the request (tokens masked), the request id, Cloudflare's Ray ID (tag `ray_id`; in our Cloudflare account it leads to the visitor's IP address), the version (release), the environment and the runtime version. For a public answer of the wrong shape, also which fields were wrong (never their values); for a crash, how the error escaped. No error message, request body, query string, cookie or other header, and no user. |
| What it holds, from the browser | The error's class and its message with tokens, e-mail addresses, phone numbers and query strings masked, the stack, the page's address without its query, recent page and API addresses (masked the same way) with their method and status, the request id of a failed call, the version, and the browser, system and device model when the report has them. |
| How long | 30 days on the free Developer plan, 90 days on Team and Business **(search summary)**. A later upgrade does not lengthen what is already stored. |
| Personal data | None is meant to be there. One risk stays in browser reports: a name written in free text inside an error message cannot be recognised. The app's code never puts names into error messages. |
| Who can read it | The members of the owner's Sentry organisation. |

**Sentry should store no visitor's IP address (not checked in the dashboard).** A browser sends its report straight to Sentry, so Sentry's server sees the
address on the connection. The app tells Sentry in every browser report not to take it (`infer_ip: never`), and the
server's reports come from our server, not from the visitor. This was checked in the code of the app and of its
Sentry library: check it once on a real report ([step 5](#the-owners-steps-in-sentry)).

Sentry also keeps its own records of its members (who signed in, who changed a setting). Those hold no visitors.

## Cloudflare

Every visit goes through Cloudflare, so its records hold **visitors' IP addresses, browsers and the addresses of
requests**, for players and spectators alike, minors included.

| Record | What it holds | How long | Personal data | Who can read it |
|---|---|---|---|---|
| Traffic and security analytics | requests: IP address, country, browser, host, path; whether the part after `?` is stored is **not confirmed** | up to 31 days on Free, Pro and Business **(search summary)** | IP address, browser, path | members of the owner's Cloudflare account |
| Security events | blocked or challenged requests, our rate limit ([server-setup step 9](server-setup.md#step-9-edge-rate-limits-94)) included | up to 31 days; Free shows samples only **(search summary)** | the same | the same |
| Turnstile analytics | how many challenges were shown and passed, with statistics by IP address | 7 days on Free, 30 on Enterprise; this may be out of date **(search summary)** | IP address | the same |
| Live view of `cloudflared`'s log | the tunnel's log lines while somebody watches: the full address of a request that failed or was cancelled (PRV-005 item 6) | whether Cloudflare stores it is **not confirmed** | a token in the address; at debug level, headers too | members with edit rights or the monitor role **(search summary)** |
| Account audit log | changes made by people in the Cloudflare account, no visitors | 18 months **(search summary)** | the account members who made each change | members of the account |
| Zero Trust Access log, only if Access is used (no runbook sets it up) | sign-ins to a protected address | 24 hours on Free, 30 days on Standard, 180 on Enterprise **(search summary)** | who signed in, from where | members of the account |
| Network Error Logging | failed connections: network, country and area; no IP address **(search summary)** | **not confirmed**; whether it is on by default is **not confirmed** either | none expected | members of the account |
| Full request logs (Logpush, Observability request logs) | **everything, IP addresses included** | as long as the destination keeps it | everything above | **must be off** |

`cloudflared` also writes its log **on our VM**: Docker keeps it, limited by size and not by time
(PRV-005 item 6, PLT-005 item 3).

## Links that carry a token

Cloudflare's records can hold the address of a request, and so the token of these links, **for up to 31 days**
(search summary). The owner accepted this for the first event; PRV-005 item 9 takes the tokens out of the addresses
afterwards.

| Link | Where the token is | What its reader could do |
|---|---|---|
| An **old** registration confirmation link, `/register/confirmation/<token>` (the app no longer makes these; the confirmation page's address holds no token today) | in the path, when somebody opens such a link | open one player's page, which shows public fields only |
| A player's personal link, and the page's repeated reads of the player's data (until PRV-005 item 7 is built) | after the `?` (whether Cloudflare stores that part is **not confirmed**) | the same |
| An admin's emailed password-reset link | in the path when the link is opened, then after the `?` on the page it leads to | **set that admin's password**, until the token is used or expires |
| An admin's emailed verification link | after the `?` (whether it is stored is **not confirmed**) | confirm that admin's e-mail address |

This is why the Cloudflare account is treated like the VM: only people the owner lets in.

## The owner's checks

Do these in both dashboards **before real registrations open**. *All of this is not tried yet.* The menu names are not
checked: if a label differs, look for the setting's name, and correct this page.

| # | Check | What you should see | If not |
|---|---|---|---|
| 1 | **The plan of each service.** Sentry: the subscription page of the organisation. Cloudflare: the plan shown for `<domain>`. | A plan name for each. Write both into [Plans in use](#plans-in-use). | If a retention time in this page differs for your plan, correct the page. |
| 2 | **Sentry's monthly error quota**, on the subscription or usage page. | 5,000 errors a month on the free plan **(search summary)**. | A lower figure: open an issue, the app's report limits are lowered in proportion (PLT-006 item 7). |
| 3 | **Retention**: the plan page, or the age of the oldest event and analytics view you can open. | The times in the tables above. | Correct this page. |
| 4 | **Logpush is off** in the account and for `<domain>`. | No Logpush job. It has been offered below Enterprise since autumn 2026 **(search summary)**, so look on any plan. | Disable the job and delete the logs at its destination. |
| 5 | **Observability request logs are off** (Cloudflare's Observability section). | No request log dataset is switched on. | Switch it off. |
| 6 | **Who has access** to the Sentry organisation and the Cloudflare account. | Only people you let in; each with their own sign-in and two-factor sign-in on. | Remove the others. |

## The owner's steps in Sentry

These protect the monthly quota (PLT-006 item 7). The Sentry address is public, as every browser needs it, so somebody
could send reports that are not ours, and only these settings help against that. Each step is done **if the plan offers
it**, which is **not confirmed**. Do them for each project. *All of these steps are not tried yet.*

| # | What to do (each **if the plan offers it**) | What you should see | If it fails |
|---|---|---|---|
| 1 | Switch **spike protection** on. | It shows as on for the project. | Note "not offered" next to [Plans in use](#plans-in-use). |
| 2 | **Inbound filters**: switch on **browser extensions** and **localhost**. Leave the filter for **old browsers off**: errors from old browsers are real here. | The first two on, the old-browser filter off. | The same. If old browsers cannot be switched off, note it and open an issue. |
| 3 | **Rate limit on the project's key**, in its client key (DSN) settings. No spec gives a number; suggested: **200 events an hour**, so that a flood needs about a day to use a month's 5,000. | The limit shows on the key. | Note "not offered". On the event day, raise it if real errors are being dropped. |
| 4 | **E-mail when most of the quota is used**, in the notification settings. | The notification is on, to an address you read. | Note "not offered", and look at the usage page yourself before and during the event. |
| 5 | **Prevent storing of IP addresses**, in the security and privacy settings. Then open one report that came from a browser. | The setting is on, and the report shows **no IP address**. | If a report shows one, stop sending reports (empty `SENTRY_DSN`, [server-setup step 7](server-setup.md#variables), then deploy) and open an issue. |

The app's own limits (PLT-006 item 7) come on top of these, once they are built.
