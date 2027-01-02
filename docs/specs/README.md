# Module specs

The living record of behaviour (ADR 0002). A requirement exists only here, as a numbered ID. Issues
cite IDs; tests name them; the PR that delivers one sets its status. Written with the `spec` skill.

## Modules
| Spec | Prefix | Covers | Epic |
|---|---|---|---|
| [rules.md](rules.md) | RUL | pure tournament rules in `packages/rules` | [#9](https://github.com/WH1TE-SHAD0W/tournaments/issues/9), [#10](https://github.com/WH1TE-SHAD0W/tournaments/issues/10), [#11](https://github.com/WH1TE-SHAD0W/tournaments/issues/11), [#12](https://github.com/WH1TE-SHAD0W/tournaments/issues/12), [#13](https://github.com/WH1TE-SHAD0W/tournaments/issues/13), [#1107](https://github.com/WH1TE-SHAD0W/tournaments/issues/1107) |
| [registration.md](registration.md) | REG | QR registration, personal link, shared pool, nicknames | [#17](https://github.com/WH1TE-SHAD0W/tournaments/issues/17), [#18](https://github.com/WH1TE-SHAD0W/tournaments/issues/18), [#1405](https://github.com/WH1TE-SHAD0W/tournaments/issues/1405) |
| [divisions.md](divisions.md) | DIV | divisions, groups, shuffle, pinning, starting a division, match formats | [#19](https://github.com/WH1TE-SHAD0W/tournaments/issues/19), [#20](https://github.com/WH1TE-SHAD0W/tournaments/issues/20), [#14](https://github.com/WH1TE-SHAD0W/tournaments/issues/14), [#1107](https://github.com/WH1TE-SHAD0W/tournaments/issues/1107), [#1496](https://github.com/WH1TE-SHAD0W/tournaments/issues/1496), [#1475](https://github.com/WH1TE-SHAD0W/tournaments/issues/1475), [#1648](https://github.com/WH1TE-SHAD0W/tournaments/issues/1648) |
| [scoring.md](scoring.md) | SCO | referee PIN, match list, lock, tap-to-score, prompts, undo, timeout, corrections | [#22](https://github.com/WH1TE-SHAD0W/tournaments/issues/22), [#23](https://github.com/WH1TE-SHAD0W/tournaments/issues/23), [#24](https://github.com/WH1TE-SHAD0W/tournaments/issues/24), [#25](https://github.com/WH1TE-SHAD0W/tournaments/issues/25), [#1396](https://github.com/WH1TE-SHAD0W/tournaments/issues/1396) |
| [live.md](live.md) | LIV | live state, events, channels, ordering, reconnect, load | [#21](https://github.com/WH1TE-SHAD0W/tournaments/issues/21), [#37](https://github.com/WH1TE-SHAD0W/tournaments/issues/37) |
| [tables.md](tables.md) | TAB | tables, per-table queues, calling players, control room | [#26](https://github.com/WH1TE-SHAD0W/tournaments/issues/26), [#27](https://github.com/WH1TE-SHAD0W/tournaments/issues/27) |
| [playoffs.md](playoffs.md) | BRK | advancing, qualifiers, tie decider, bracket, placings | [#29](https://github.com/WH1TE-SHAD0W/tournaments/issues/29) |
| [dashboard.md](dashboard.md) | DSH | start page, tournament list, public tabs, player view, TV mode | [#30](https://github.com/WH1TE-SHAD0W/tournaments/issues/30), [#28](https://github.com/WH1TE-SHAD0W/tournaments/issues/28), [#1018](https://github.com/WH1TE-SHAD0W/tournaments/issues/1018), [#1396](https://github.com/WH1TE-SHAD0W/tournaments/issues/1396), [#1482](https://github.com/WH1TE-SHAD0W/tournaments/issues/1482) |
| [admin.md](admin.md) | ADM | organiser sign-up and approval, sign-in, tournaments, setup, players, PIN, audit, results, exports, diplomas, diploma templates, database export and import | [#15](https://github.com/WH1TE-SHAD0W/tournaments/issues/15), [#16](https://github.com/WH1TE-SHAD0W/tournaments/issues/16), [#31](https://github.com/WH1TE-SHAD0W/tournaments/issues/31), [#32](https://github.com/WH1TE-SHAD0W/tournaments/issues/32), [#1018](https://github.com/WH1TE-SHAD0W/tournaments/issues/1018), [#1121](https://github.com/WH1TE-SHAD0W/tournaments/issues/1121), [#1396](https://github.com/WH1TE-SHAD0W/tournaments/issues/1396), [#1475](https://github.com/WH1TE-SHAD0W/tournaments/issues/1475), [#1648](https://github.com/WH1TE-SHAD0W/tournaments/issues/1648), [#1649](https://github.com/WH1TE-SHAD0W/tournaments/issues/1649) |
| [privacy.md](privacy.md) | PRV | public fields, retention, deleting a player, hashed secrets | [#33](https://github.com/WH1TE-SHAD0W/tournaments/issues/33) |
| [i18n.md](i18n.md) | I18N | Slovak strings, plurals, formats, collation, search | [#8](https://github.com/WH1TE-SHAD0W/tournaments/issues/8) |
| [platform.md](platform.md) | PLT | API conventions, headers, rate limits, health, monitoring, backups, deploy, CI, theme, seed | [#4](https://github.com/WH1TE-SHAD0W/tournaments/issues/4), [#5](https://github.com/WH1TE-SHAD0W/tournaments/issues/5), [#6](https://github.com/WH1TE-SHAD0W/tournaments/issues/6), [#7](https://github.com/WH1TE-SHAD0W/tournaments/issues/7), [#34](https://github.com/WH1TE-SHAD0W/tournaments/issues/34), [#35](https://github.com/WH1TE-SHAD0W/tournaments/issues/35), [#36](https://github.com/WH1TE-SHAD0W/tournaments/issues/36) |
| [buffet.md](buffet.md) | BUF | buffet role and PIN, refreshments, buffet page, QR on the player card, scanner | [#1088](https://github.com/WH1TE-SHAD0W/tournaments/issues/1088) |
| [sponsors.md](sponsors.md) | SPN | sponsors and logos, public card, TV page, thank-you after a serving, support page with a bank-transfer QR | [#1386](https://github.com/WH1TE-SHAD0W/tournaments/issues/1386), [#1489](https://github.com/WH1TE-SHAD0W/tournaments/issues/1489) |
| [detection.md](detection.md) | DET | players looked up in the SSTZ register, search cache, "Detekcie" section, automatic flag in the players list, manual overrides | [#1655](https://github.com/WH1TE-SHAD0W/tournaments/issues/1655) |
| [factory.md](factory.md) | FAC | how a change is specified, built, reviewed and merged | [#38](https://github.com/WH1TE-SHAD0W/tournaments/issues/38) |

## Format
```markdown
# Spec: <module>

- **Module:** <what it is, where the code lives> · **Prefix:** <XXX> · **Epic:** <#N or none yet>
- **Intent:** `context.md` §<n> · **ADRs:** <numbers> · **Design:** <docs/0x page>

## Purpose
<two or three sentences>

## Users
<for anything people see, and it stands before the requirements: a row for each kind of user>
| User | Knows already | Doesn't know | Story |
|---|---|---|---|
| <who> | <what needs no explaining> | <what must be shown or said in everyday words> | As a <user>, I want <what>, so that <why> |

**To remember:** <one sentence, in the owner's words>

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
