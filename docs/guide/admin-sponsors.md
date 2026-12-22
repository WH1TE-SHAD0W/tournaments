# Admin: sponsors

For the panel **Sponzori** at the end of the setup screen, **Nastavenie** (SPN-006). It holds the tournament's sponsors:
at most 24, each with a category, an optional text, link and logo. Everything here is public by design, so **do not enter
players' names**. They show in the card **Partneri turnaja** at the end of
the public tabs and of the registration page (SPN-007), at most about two minutes after a change, also on pages that are open, and on
the TV for 20 seconds in each round (SPN-008). The catering sponsors are also
thanked on a player's own page after the buffet confirms their food (SPN-010, [player-page.md](player-page.md)).

## Add a sponsor
1. Open **Nastavenie**, go to **Sponzori** and press **Pridať sponzora**.
2. Fill in **NÁZOV** (at most 80 characters) and choose the **KATEGÓRIA**: **Hlavný partner**, **Partner občerstvenia**,
   **Mediálny partner** or **Partner**.
3. For **Partner občerstvenia** two more fields appear: **OBČERSTVENIE**, what the sponsor supplied (for example
   `Hot dog`; required), and **POĎAKOVANIE**, a thank-you text of at most 160 characters. Several sponsors can supply food,
   each with its own item. They are not saved for another category.
4. **VEREJNÝ TEXT** (at most 120 characters) and **WEBOVÁ ADRESA** are optional. The address must start with `https://`.
5. Press **Uložiť sponzora**. A field that is refused shows why under it, and what you typed stays.

## Add, replace or remove a logo
A logo is added to a saved sponsor. Press **Pridať logo** (or **Vymeniť logo**) and choose a PNG, JPEG or WebP image of at
most 2 MB; SVG files are refused. The server makes a large image smaller and removes its metadata. **Odstrániť logo** takes
it away. When an image is refused, the earlier logo stays.

## Change, order and delete
- **Upraviť** opens the same form with the saved values. While a form is open, the other buttons of the panel are off.
- The sponsors stand in groups by category, in the order of the public card. **Vyššie** and **Nižšie** move a sponsor
  within its category; to move it to another one, edit its category.
- **Zmazať** asks first and names the sponsor. Its logo goes with it, and it cannot be undone.

Sponsors can be changed at any time, also while the tournament runs. When two people edit one sponsor, the last save wins.

## What the panel tells you
- **Odpoveď nedorazila.** The answer was lost, so the change may or may not be saved. The list is read again: check
  it first. If a new sponsor is already there, press **Zrušiť**. If it is not, press the button again without changing the form;
  that never adds the sponsor twice, but a changed form is a new sponsor.
- **Zoznam sponzorov sa medzitým zmenil.** Somebody else added, moved or deleted a sponsor. The list is read again; repeat the move.
- **Tento sponzor už neexistuje.** Somebody else deleted it; an open form of that sponsor closes.
- **Logo sa teraz nedá uložiť.** The server has no file storage, or it does not answer. Sponsors without logos keep working.
