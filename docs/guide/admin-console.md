# The admin console and the audit log

**What it is for.** Running the tournament. The two admin accounts sign in to one console at `<event-address>/admin`;
both can do everything, at the same time, from a laptop or a phone. Every change is written to the audit log with who
made it and when.

## Sign in
1. Open `/admin`. Signed out, you are sent to `/admin/sign-in`; after sign-in you land on your tournament list.
2. Enter the e-mail and password of your account and press **Prihlásiť sa**.
3. Forgotten password: **Zabudli ste heslo?** sends a link valid for one hour.

The platform admins' accounts are set in the server's `.env`; organisers sign up and wait for a platform admin's approval. Details:
[admin-sign-in.md](admin-sign-in.md).

## Your tournaments
After sign-in the console opens on **Turnaje** (`/admin`): the tournaments you may manage, newest first, each with its
date, venue and state (**Koncept**, **Prebieha**, **Ukončený**, **Archivovaný**). An organiser sees the tournaments
they own; a platform admin sees all of them, each with its organiser's e-mail (ADM-010, ADM-011).

- **Nový turnaj** (`/admin/new`): enter the name, venue and date and press **Vytvoriť turnaj**. The tournament starts as
  a **Koncept** owned by your account and opens on its **Nastavenie**. An account still waiting for approval cannot
  create one.
- **Spravovať** chooses a tournament: every section below then works on that tournament only. Its address is
  `/admin/t/<id>/…`, so a bookmark or a second tab keeps its own tournament. The sidebar (on a phone, the bar under the
  header) names the chosen tournament and its state; **Všetky turnaje** goes back to the list.
- The header opens the chosen tournament's **Verejná stránka** (its public page), **TV režim** (in a new tab, for the
  projector), **Bufet** and **Rozhodca** (the referee pages), and always the manual, **Návod** (ADM-020). On a phone or a
  narrower window (under 1200 px) these are in the header's **Menu**, with **Odhlásiť sa** last.
- **Archivovať** (a **Ukončený** tournament only): it leaves the public list on `/turnaje` but keeps its data, its
  addresses and the players' personal links. It stays in your list as **Archivovaný**. Only a platform admin can
  **Obnoviť z archívu**.
- **Vymazať** (a **Koncept** with no players at all): it is deleted with its divisions and tables; its addresses then
  show that the tournament was not found.

Archiving, restoring and deleting each open a confirmation screen that names the tournament; nothing changes until you
press its **Áno, …** button. When the server refuses (the state changed meanwhile, the tournament has players), the
screen says why. An address of a tournament that does not exist, or that you do not own, shows **Turnaj sa nenašiel**.

## The sections
A chosen tournament opens on **Nastavenie**. The menu (a sidebar on a laptop, a bar on a phone) has:

| Section | Address | What you do there | Guide |
|---|---|---|---|
| **Nastavenie** | `/admin/t/<id>/setup` | Details, tables, referee PIN, registration, points, match format, start and complete the tournament | [event-setup.md](event-setup.md) |
| **Kategórie** | `/admin/t/<id>/divisions` | The stats block, the phases, divisions and their stage moves | [divisions-and-groups.md](divisions-and-groups.md) |
| **Hráči** | `/admin/t/<id>/players` | Players: add, import, review, merge, withdraw, delete | [registration.md](registration.md) |
| **Skupiny** | `/admin/t/<id>/groups` | Draw, adjust and lock the groups | [divisions-and-groups.md](divisions-and-groups.md) |
| **Pavúk** | `/admin/t/<id>/bracket` | Qualifiers, tie deciders, the bracket, final places | [playoffs.md](playoffs.md) |
| **Živá réžia** | `/admin/t/<id>/control` | The tables board, queues, issue flags | [tables-and-control-room.md](tables-and-control-room.md) |
| **Hlásenia** | `/admin/t/<id>/issues` | Not built yet: a placeholder. Use the flags on **Živá réžia**. | |
| **Záznam zmien** | `/admin/t/<id>/audit` | The audit log | below |
| **Export** | `/admin/t/<id>/export` | Results files and diplomas | [exports-and-diplomas.md](exports-and-diplomas.md) |

Next to each section's heading, the **?** button (**Nápoveda**) says in two sentences what the section is for. On a
laptop, point at it or reach it with Tab; on a phone, tap it, and tap again or anywhere else to close it. **Escape**
closes it too (ADM-014).

**Rozhodca** in the console's header opens the referee pages; **Odhlásiť sa** signs you out.

## The audit log
**Záznam zmien** lists every change, newest first, 50 to a page: the kind of change, who made it (an admin's e-mail, or
a referee with the name typed on the match), the match and the player it names, and the time.

1. To find what happened to one match, pick it in **Filtrovať podľa zápasu**.
2. To find what happened to one player, pick them in **Filtrovať podľa hráča**.
3. To see one kind of change (for example walkovers), pick it in **Filtrovať podľa druhu zmeny**.
4. **Zrušiť filtre** shows everything again.

The log never holds a PIN, a token or the registration key. It does not search text and does not show the values before
and after a change. Details: [admin-audit-log.md](admin-audit-log.md).

## A full copy of the database
A platform admin finds **Systém** beside the tournament list: **Záloha teraz** downloads a full copy of the database at any
time, and such a copy can be put back while no match is being played. The file is not encrypted and holds personal data.
Details: [admin-system.md](admin-system.md).

## Two admins at once
Both admins can work at the same time. When the other admin changed the same thing first, the screen says so (for
example **Údaje medzitým zmenil iný správca.**), saves nothing of yours, and shows the current state: check it and try
again.

## Editing a match's result
Any match's result can be set or changed (ADM-006): in **Skupiny**, open a group's schedule and press **Upraviť
výsledok** on the match; for the playoffs, the **Zápasy pavúka** list under a confirmed bracket has the same button.
- Choose the result (**Dohraný**, **Kontumácia**, **Skreč**), the winner where the sets do not decide it, and the set
  scores (**Pridať set**, **Odobrať posledný set**). A walkover takes no points.
- **Táto zmena mení, kto postupuje.** The change moves a qualifier, a group's order, a seed or a bracket slot. The list
  shows each change; a bracket match marked *(zápas sa odohrá znova)* has already started or finished. Check it, then
  press **Potvrdiť zmenu**. Changing a value first asks again.
- **Túto zmenu nie je možné urobiť: od výsledku závisia ďalšie zápasy (rozhodujúce zápasy o postup alebo pavúk).** Other
  matches already rest on this result: the bracket would have to be drawn again, or a decider for a qualifying spot was
  already chosen or has started.
- **Zápas sa medzitým zmenil.** Someone else changed the match: it is read again; check it and save once more.
- Every edit is in the audit log with the old and new values.

## When something goes wrong
- **Relácia skončila. Prihláste sa znova.** or you land on the sign-in screen: the session ended. Sign in; you land on your
  tournament list.
- **A wrong e-mail or password** gives the same message on purpose. After too many tries the screen says how long to wait.
- **No password reset mail.** The server's mail sending may not be set up; see
  [server-setup](../runbooks/server-setup.md).
- **An answer was lost** (no connection): press the same button again. Every change carries a request id, so the server
  applies it once.
- **Záznam sa nepodarilo načítať.**: press **Skúsiť znova**.

## Not built yet
- The **Hlásenia** section (the flags are on the board).
- Taking over a match from the board (#403).
