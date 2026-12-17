# design/v0 — the screen designs (owner-owned, read-only for agents)

These are the owner's v0 designs (ADR 0012). Agents port them into `apps/web/src/` and never edit this
folder. A screen or state that is not here is composed from the parts that are (ADR 0015).

**The spec is the source of truth; the prototype is the look.** `docs/specs/` decides what a screen
does and shows. Where the prototype differs, the port follows the spec, and that is correct, not a
defect. Prototype elements no requirement asks for are not built; the PR lists them.

## The prototype
`table-tennis-tournament-prototype/` is one v0 export (Next.js 16, Tailwind 4, shadcn/ui, Slovak
text). Its `lib/mock-data.ts`, `lib/tournament-store.ts` and `lib/tournament-logic.ts` are mock
state and stand-in logic: **never port them**. Data comes from the API and rules from
`packages/rules`.

## Screen map
| Area (`apps/web/src/features/…`) | Screen | Prototype source |
|---|---|---|
| theme | colours, type scale, base styles | `app/globals.css`, `app/tv-mode.css`, `app/layout.tsx` (fonts, metadata) |
| registration | registration form | `components/player-registration.tsx` (`PlayerRegistration`), `app/register/page.tsx` |
| registration | confirmation with personal link and QR | `components/player-pages.tsx` (`RegistrationConfirmation`), `app/register/confirmation/[playerId]/page.tsx` |
| dashboard | player view | `components/player-pages.tsx` (`PlayerProfile`), `app/player/[playerId]/page.tsx` |
| dashboard | public tabs: tables, matches, groups, playoffs | `components/tournament-dashboard.tsx` (`TablesView`, `MatchesView`, `GroupsView`, `PlayoffsView`, `MatchRow`), `app/page.tsx` |
| tv | TV mode | `components/live-tv-mode.tsx` (`LiveTvMode`), `app/tv-mode.css` |
| referee | PIN, table list, table, scoring | `components/referee-console.tsx` (`screen` = `pin`, `tables`, `table`, `scoring`), `app/referee/*.css` |
| admin | console shell, setup, age bands | `components/admin-console.tsx` (`AdminConsole`, `SetupView`, `AgeBandEditor`, `AdultPoolSetup`), `app/admin/*.css` |
| admin | divisions, players, groups, bracket | `components/admin-screens.tsx` (`DivisionsView`, `PlayersView`, `GroupsView`, `BracketView`) |
| control-room | control room, issue flags | `components/admin-screens.tsx` (`ControlView`, `IssuesView`) |
| admin | audit log, exports, shared parts | `components/admin-screens.tsx` (`AuditView`, `ExportView`, `StatCard`, `PanelHeading`, `SetupCheck`, `EmptyState`) |

## Known differences from the spec (the spec wins)
- Divisions: the prototype uses age bands U11/U13/U15/U18 and an adult pool; the spec's defaults are
  kids, men 18–35, men 36–65, men 65+ and women, every boundary editable (DIV-001).
- Player name: the prototype has first and last name; the spec has one name field (REG-002).
- Sex option "Neuvádza" (not stated) is not in the spec (REG-002 item 5: one of the listed options).
- Referee PIN: the prototype allows exactly 4 digits; the spec says 4 to 8 (ADM-004).
- Vercel Analytics in `app/layout.tsx`: not ported (no third-party requests, `.claude/rules/web.md`).
- Anything the prototype shows publicly about age or sex is not ported (PRV-001).

## Adding or updating a design
Re-export from v0 into this folder (replace the prototype, or add a new folder with a `SOURCE.md`:
v0 link, export date, screens, requirement IDs). The port is redone in an ordinary issue.
