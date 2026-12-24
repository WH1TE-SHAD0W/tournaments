# Admin: the registration window

For the panel **Registrácia hráčov** on the setup screen, **Nastavenie** (REG-001 item 1). Players register from the QR code, the header's **Registrácia** button or the **Hráč** tab, so the window must be open while they register.

## One QR code for the tournament
- The QR code and the address point to the tournament's form, `…/t/<id>/register`. There is no key in it and it never changes, so print it once.
- The panel always shows the QR code, the address, **Kopírovať adresu**, **Vytlačiť** and **Zobraziť na celú obrazovku**: also after a page reload, on another admin's screen, and while the window is closed. While it is closed the code is faded and its text says registration is closed.
- Codes printed before 19 December 2026 end in `?t=…`. They still open the same form: the part after `?t=` is ignored.

## Open and close
1. **Otvoriť registráciu** opens the window. The screen says **Registrácia je otvorená. QR kód a adresa fungujú.**
2. **Zavrieť registráciu** asks first. The form stops taking registrations at once (a submission is refused) and says the registration is closed. The screen says **Registrácia je zatvorená. Nové prihlášky sa už neprijímajú.**
3. Opening again uses the same QR code and address: nothing has to be printed anew.

## Print and show
- **Kopírovať adresu** copies the address. If the browser cannot copy, the screen says so: select the address by hand.
- **Vytlačiť** prints one A4 page: the tournament name, the QR code, the address and the instruction **Naskenujte QR kód telefónom a vyplňte prihlášku.** It can be printed before the window opens. Other pages print as before.
- **Zobraziť na celú obrazovku** shows the code on white for a projector. **Zavrieť zobrazenie** or Escape returns to the panel. While the window is closed the projected code is faded and says **Registrácia je zatvorená.**
- On localhost the screen says: **Telefóny túto adresu z localhostu neotvoria. Otvorte stránku z adresy, ktorú uvidia hráči.** Phones cannot open that address.

## What protects the form
Opening and closing the window is the only gate. While it is open, anyone with the address can register; the form is still protected by the Turnstile check, the limit of attempts per internet address, and the player cap and waitlist. Close the window when registration is over. While the Turnstile check loads, its place says "Načítava sa overenie proti robotom…". If a phone cannot load it (a lost connection, a content blocker) or it has not arrived after 10 seconds, the form says "Registrácia ešte nie je pripravená" with a button "Skúsiť znova"; a player who still sees it can turn the blocker off or change the connection.

## When an answer is lost
- The screen says **Spojenie zlyhalo a nevieme, či sa zmena uložila.** and shows only **Skúsiť znova**. Press it: the same change is sent again with the same request, so it is applied once. Nothing else can be pressed until the answer comes. The QR code stays on screen.

## Refusals
- **Údaje medzitým zmenil iný správca. Nič sa neuložilo.** The window was changed elsewhere; nothing was saved. Look at the panel again and try once more.
- **Relácia skončila. Prihláste sa znova.** The session ended; sign in again.
