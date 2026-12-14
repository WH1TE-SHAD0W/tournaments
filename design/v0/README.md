# design/v0 — the screen designs (owner-owned, read-only for agents)

Every screen of the app is designed by the owner in v0 (ADR 0012). Agents port these designs into
`apps/web/src/`; they never edit this folder and never design anything that is not here.

## Layout
```
design/v0/
  theme/                    the v0 globals.css (theme tokens) the app's theme file is taken from
  <feature>/                one folder per feature, named like apps/web/src/features/<feature>
    SOURCE.md               v0 link, export date, screens covered, requirement IDs
    *.tsx, *.css, …         the v0 export, unchanged
    screenshots/            optional: PNGs at phone (390×844) and TV (1920×1080) size
```

Feature folders follow `apps/web/src/features/`: `registration`, `referee`, `admin`, `divisions`,
`control-room`, `playoffs`, `dashboard`, `tv`.

## SOURCE.md template
```markdown
# <feature>
- **v0:** <link to the v0 chat or project>
- **Exported:** <YYYY-MM-DD>
- **Screens:** <screen> — <file>, …
- **Implements:** <requirement IDs, e.g. SCO-005, SCO-006>
- **Language:** Slovak | English (agents translate English into Slovak, ADR 0012)
- **Notes:** <anything the port must know: states included, intentional differences>
```

## Updating a design
Re-export from v0 and replace the feature folder in one commit; update `SOURCE.md`. The port is then
redone in an ordinary issue.

No designs are here yet.
