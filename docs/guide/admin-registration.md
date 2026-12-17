# Admin: the registration window

For the panel **Registrácia hráčov** on the setup screen, **Nastavenie** (REG-001 item 1). The players
register by scanning the QR code, so the window must be open while they register.

## Open and close
1. Press **Otvoriť registráciu**. The window opens and a new code is made. The screen shows the QR code and the full address
   (`…/register?t=…`) under it.
2. To stop registrations, press **Zavrieť registráciu** and confirm. The code stops working at once; the form says the
   registration is closed.
3. To reopen, press **Otvoriť registráciu** again. The code is new, so the old printed code never works again.

## Print and project
- **Kopírovať adresu** copies the address. If the browser cannot copy, the screen says so; select the address by hand.
- **Vytlačiť** prints one A4 page: the tournament name, the QR code, the address and one instruction. The admin frame is not printed.
- **Zobraziť na celú obrazovku** shows the code in white over the whole screen for a projector. **Zavrieť zobrazenie** or Escape returns.

## What the screen can and cannot show
- The code is kept only in this browser tab. After a reload the screen cannot show it again: the printed code still works,
  and **Vytvoriť nový kód** makes a new one (the old one stops at once).
- **Vytvoriť nový kód** asks first, because the printed code stops working.
- If another admin changed the window, the code on this screen may no longer work. The screen says so; it never promises that the code is valid.
- **Stav sa medzitým zmenil** (another admin changed the details): nothing is saved; look at the window again and retry.
- **Spojenie zlyhalo**: the answer was lost. Press the button again: the same request is sent and applied once.
