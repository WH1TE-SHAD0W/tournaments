# Admin: a full copy of the database ("Systém")

**What it is for.** Taking a full copy of the database at any time, and putting one back (ADM-023). The section
**Systém** is at `/admin/system`, beside **Turnaje** and **Účty**. Only a platform admin sees it (an account from the
server's `.env`); an organiser gets a refusal.

## Take a copy: "Záloha teraz"
1. Open **Systém** and press **Záloha teraz**. It works at any time, also while matches are being played, and changes
   nothing in play.
2. The browser saves a file such as `choppa-20261229T080000Z.dump` (the time is UTC; Slovakia is one hour ahead in winter).
3. The list **Posledné zálohy a obnovenia** shows it with the time, your e-mail and the size.

The file holds every tournament, player, match, account, setting and the audit log. It does **not** hold uploaded
pictures and diploma templates; those stay in the file storage and keep working on the same server.

**Keep the file safe.** It is not encrypted and holds the personal data of every player, minors included.
- Store it somewhere only you can open. Never send it by e-mail or chat, and never add it to an issue or a repository.
- The server keeps no copy of it. A player you delete later stays in the file until you delete the file (PRV-004).
- Delete old copies once you do not need them.

## Put a copy back
This replaces the **whole** database: everything that is in it now and not in the file is gone, the audit log too.

1. Make sure no match is being played, in any tournament. Otherwise the button is off and the screen says how many are.
   A called match does not count.
2. Ask the referees and the other admin to stop for a moment, so nobody writes anything meanwhile.
3. Press **Vybrať zálohu** and choose the file (at most 50 MB).
4. Read the confirmation, type **OBNOVIŤ** and press **Obnoviť databázu**.
5. The browser first saves a fresh copy of the current database. **Keep it: it is the way back.** Then the import runs,
   usually for a few seconds. The site waits meanwhile.
6. **Databáza je obnovená zo zálohy.** The open public pages and TV screens refresh by themselves.

Afterwards:
- Everybody signs in again, with the accounts and passwords from the file. Referees and the buffet enter their PIN again
  (the PIN from the file). You stay signed in when the file holds your
  account. The accounts in the server's `.env` always exist.
- Players deleted after the copy was made are back, and so are the age, sex, phone and e-mail removed after it
  (PRV-003). Delete or remove them again.
- A copy made during a match brings that match back as running. Finish it before the next import.

A copy from an older version of the app works: it is brought up to date by itself. When something fails, the database is
exactly as it was.

## When it does not work
| The screen says | What to do |
|---|---|
| **Práve sa hrá zápas…** | Finish or cancel the running matches, then try again. |
| **Práve prebieha iná záloha, obnovenie alebo zmena databázy…** | Wait a moment; the 5-minute backup, another export or a deploy is running. |
| **Súbor nie je záloha tejto aplikácie alebo je poškodený.** | Download or copy the file again. A backup from the bucket (`….dump.age`) must be decrypted first ([runbook, 6.1](../runbooks/backup-and-monitoring.md#6-test-a-restore-252-plt-007-item-2)). |
| **Záloha je z novšej verzie aplikácie…** | Deploy the newer version first, then import. |
| **Aktuálnu databázu sa nepodarilo zálohovať…** | Nothing was replaced. Try again; if it stays, use the server's own backups. |
| **Server neodpovedal, takže nevieme…** | Press **Obnoviť databázu** again: the same import never runs twice. |
| **Príliš veľa pokusov…** | 20 exports and 20 imports in 10 minutes are allowed. |

## Beside the server's own backups
The encrypted backup every 5 minutes (PLT-007) goes on by itself and is not in this list. The files have the same format,
so a copy from this screen can also be restored on the server with `compose/restore.sh`: rename it to
`<stack>-<yyyymmdd>T<hhmmss>Z.dump` and give it mode 600. That is the way for a file over 50 MB.

A PIN or a personal link can be **shown** again only on a server with the same `PIN_ENCRYPTION_KEY`; the PINs and links
themselves work on any server.
