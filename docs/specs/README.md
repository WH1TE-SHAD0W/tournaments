# Module specs

The living record of behaviour (ADR 0002). A requirement exists only here, as a numbered ID. Issues
cite IDs; tests name them; the PR that delivers one sets its status. Owned by `spec-writer`.

## Modules
| Spec | Prefix | Covers | Epic |
|---|---|---|---|
| [rules.md](rules.md) | RUL | pure tournament rules in `packages/rules` | none yet |
| [registration.md](registration.md) | REG | QR registration, personal link, shared pool | none yet |
| [divisions.md](divisions.md) | DIV | divisions, groups, shuffle, pinning, starting a division, match formats | none yet |
| [scoring.md](scoring.md) | SCO | referee PIN, match list, lock, tap-to-score, prompts, undo, timeout, corrections | none yet |
| [live.md](live.md) | LIV | live state, events, channels, ordering, reconnect, load | none yet |
| [tables.md](tables.md) | TAB | tables, per-table queues, calling players, control room | none yet |
| [playoffs.md](playoffs.md) | BRK | advancing, qualifiers, tie decider, bracket, placings | none yet |
| [dashboard.md](dashboard.md) | DSH | public tabs, player view, TV mode | none yet |
| [admin.md](admin.md) | ADM | admin sign-in, setup, players, PIN, audit, results, exports, diplomas | none yet |
| [privacy.md](privacy.md) | PRV | public fields, retention, deleting a player, hashed secrets | none yet |
| [i18n.md](i18n.md) | I18N | Slovak strings, plurals, formats, collation, search | none yet |
| [platform.md](platform.md) | PLT | API conventions, headers, rate limits, health, monitoring, backups, deploy, CI, theme, seed | none yet |
| [factory.md](factory.md) | FAC | how a change is specified, built, reviewed and merged | none |

## Format
```markdown
# Spec: <module>

- **Module:** <what it is, where the code lives> · **Prefix:** <XXX> · **Epic:** <#N or none yet>
- **Intent:** `context.md` §<n> · **ADRs:** <numbers> · **Design:** <docs/0x page>

## Purpose
<two or three sentences>

## Requirements

### XXX-001 <title stating the behaviour>
- **Status:** accepted | implemented | retired
- **Delivered by:** #<N> | waits for its issue
- **Acceptance:**
  1. <observable, testable item: a stored value, an HTTP status, what a screen shows>
  2. Default: <a routine gap settled at the recommendation; see History>
- **Open:** <a question the owner has not answered; `context.md` §8 item n>
- **History:** <date>: <what changed and why>
```

## Rules
- IDs are never reused or renumbered. A new requirement takes the next free number in its prefix.
- A requirement starts `accepted`. Only the PR that delivers it sets `implemented` and **Delivered
  by**. A changed `implemented` requirement goes back to `accepted` with a **History** line.
- A requirement that is no longer wanted becomes `retired` with a **History** line; never delete it.
- A requirement with an **Open:** line cannot be cited by an issue until the line is settled. Where
  only one acceptance item depends on the open point, the issue may cite the requirement and leave
  that item out of scope, saying so.
- Each acceptance item is observable and testable, names its limits and error cases, and uses
  synthetic examples (the Slovak sample names in `docs/05-slovak.md`).
- Every requirement below started on 2026-12-14 as an import of Product Spec v0.3 and its summary
  docs (`context/handover-2026-12-14/`). Items marked `Default:` were settled while importing,
  where the source left a routine gap; each says so in its History line.
