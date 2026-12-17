# Admin: the registration window

For the panel **Registrácia hráčov** on the setup screen, **Nastavenie** (REG-001 item 1). Players register by scanning the QR code, so the window must be open while they register.

## Open, close, new code
1. **Otvoriť registráciu** opens the window and makes a new code. The QR code and the address (`…/register?t=…`) appear.
2. **Zavrieť registráciu** asks first. The code stops working at once and the form says the registration is closed.
3. **Vytvoriť nový kód** asks first. The old code stops working at once, so a printed old code no longer registers anyone.

## Print and show
- **Kopírovať adresu** copies the address. If the browser cannot copy, the screen says so: select the address by hand.
- **Vytlačiť** prints one A4 page: the tournament name, the QR code, the address and the instruction **Naskenujte QR kód telefónom a vyplňte prihlášku.** Other pages print as before.
- **Zobraziť na celú obrazovku** shows the code on white for a projector. **Zavrieť zobrazenie** or Escape returns to the panel.
- On localhost the screen says: **Telefóny túto adresu z localhostu neotvoria. Otvorte stránku z adresy, ktorú uvidia hráči.** Phones cannot open that address.

## What the screen can and cannot show
- While a code is shown, the screen asks the server whether it still works: when the page opens, when the page gets focus, and every 30 seconds. If another admin made a new code, the screen drops this one and says **Iný správca medzitým vytvoril nový kód. Tento kód už nefunguje.**; if another admin closed the window, it says **Registráciu medzitým zatvoril iný správca. Tento kód už nefunguje.** If the check cannot be made (no connection, server error), the code stays.
- The code is kept only in this browser tab. After a reload the screen cannot show it again and says **Registrácia je otvorená. Tento kód sa tu už nedá zobraziť znova; naposledy vytvorený kód funguje ďalej.** Print or save the code right away: **Vytlačte alebo uložte kód teraz. Po obnovení stránky sa už nedá zobraziť.**

## When an answer is lost
- The screen says **Spojenie zlyhalo a nevieme, či sa zmena uložila.** and shows only **Skúsiť znova**. Press it: the same change is sent again with the same request, so it is applied once. Nothing else can be pressed until the answer comes.

## Refusals
- **Údaje medzitým zmenil iný správca. Nič sa neuložilo.** The window was changed elsewhere; nothing was saved. Look at the panel again and try once more.
- **Relácia skončila. Prihláste sa znova.** The session ended; sign in again.
