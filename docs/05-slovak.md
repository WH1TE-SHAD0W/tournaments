# Language: Slovak (sk-SK)

> Background and design, imported from the 14 December 2026 hand-over. The testable requirements are in `docs/specs/`: `i18n.md` (I18N). Where this page and a spec differ, the spec decides (ADR 0002).


- Every screen, message, date, number format and export is in Slovak: registration form, player page, referee app, admin console, dashboard and TV mode.
- All text lives in i18next translation files with Slovak as the default. Slovak plural forms (1 / 2 to 4 / 5+) are handled by the library. Other languages can be added later.
- Seed and sample data use Slovak names (for example Jozef Hruška, Mária Kováčová, Peter Novák, Lucia Sokolová, Martin Tomčík, Zuzana Bieliková, Ján Vlček, Katarína Mlynárová). Public screens show full names, or the nickname of a player who chose one (REG-008).
- Diacritics must render in every font. Sort with `Intl.Collator('sk')` in the app and ICU collation in Postgres. Search ignores diacritics through the `unaccent` extension, so "Kovac" finds "Kováč".

## Glossary (to be checked by a native speaker)
turnaj (tournament), skupina (group), kategória (division), zápas (match), set (set), bod (point), stôl (table), rozhodca (referee), pavúk (bracket), play-off, finále, zápas o 3. miesto (third-place match), tabuľka (standings), postupujúci (qualifier), kontumácia (walkover), vzdanie (retirement), podanie (serve), oddychový čas (timeout), späť (undo), diplom (diploma).

## Wording decided by the owner (22 Dec 2026, #1453)
- Catering line in the thank-you popup (SPN-010 item 2): "Jedlo zabezpečuje <name>", for every kind of food.
- Thank-you heading (SPN-010 item 7): "Ďakujeme za účasť!", replacing "Ďakujeme, že si prišiel!".
- Hint at the bottom of the thank-you popup (SPN-010 item 7): "Ťukni kamkoľvek a okno sa zavrie."
- Referee warning after a sign-out or an ended session discarded waiting actions (SCO-013 item 7): "Niektoré akcie sa nepodarilo odoslať, preto boli zahodené. Skontroluj skóre zápasu." The referee screens address the referee with "ty".
