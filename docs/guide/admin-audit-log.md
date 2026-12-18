# Admin: the audit log

The log records every change made in the tournament: what changed, who made it and when. Open it from the console section **Záznam zmien** (`/admin/t/<id>/audit`).

## What you see
- **Záznam zmien** with the number of entries. The newest entry is first.
- Each row shows the kind of change (for example **Hráč prijatý do turnaja** or **Kontumácia zápasu**), who made it (the admin's email, **Rozhodca:** with the name typed on the match and the phone's id, or **Systém** for a change the app made by itself), the match and the player when the entry names them, and the date and time.
- **Strana X z Y** under the list. **Novšie** goes to the newer entries, **Staršie** to the older ones. A page holds 50 entries.

## Filter the log
- **Filtrovať podľa zápasu**: only the changes of one match.
- **Filtrovať podľa hráča**: only the changes that name one player.
- **Filtrovať podľa druhu zmeny**: only one kind of change.
- The filters combine. **Zrušiť filtre** removes them all. A new filter starts again from the newest entry.
- **Žiadne záznamy pre tieto filtre** means the filters match nothing.

## What the log does not show
- The log does not search text: the three filters above are the search.
- Values before and after a change are not shown on this screen.
- The internal code of a kind (such as `match.start`) is not shown: only its Slovak name.
- Tokens, the referee PIN and the registration key are never written to the log, so they never appear on it.

## When it does not load
- **Záznam sa nepodarilo načítať.** The log could not be read. Press **Skúsiť znova**.
- **Záznam sa nepodarilo obnoviť.** A later refresh failed; the list shown is the last one that loaded.
- If the match or player filter cannot load, the filter is greyed out and the log still works with the others.

(ADM-005 AC2: `apps/web/src/features/audit/`; the server answers `GET /api/admin/audit`.)
