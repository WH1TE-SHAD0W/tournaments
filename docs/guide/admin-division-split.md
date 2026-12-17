# Suggested split of the pool

The divisions screen shows a card **NÁVRH PRIPRAVENÝ** (suggestion ready) with the players who are in the pool, that is, have no division yet (DIV-002 AC1). The card says how many players the suggestion covers, how many each division gets, and which players no division fits, with the reason: a missing age or sex, a division that has already started, or no open division for their age and sex.

A division with fewer than 3 players after accepting is marked and asks you to merge it into another division (DIV-002 AC4). The count includes the players the division already has.

**Zobraziť návrh a potvrdiť** opens the review. Nothing is assigned until you accept:
- change the division of a player with the list next to the name; choose **Nezaradiť** to leave the player out;
- **Zavrieť bez zmeny** closes the review and changes nothing;
- **Potvrdiť zaradenie** assigns exactly the players and divisions shown in the review (DIV-002 AC2).

A player you moved by hand is never changed by the accept. The message says how many were assigned and how many were left as they were (DIV-002 AC3). Afterwards the divisions and the players are read again.

A division that has started is noticed when the data is refreshed or when you accept: the review says the list changed and the accept waits, and the server refuses a division that has started (it assigns nothing). A player who is withdrawn is refused the same way. **Obnoviť návrh** reads the suggestion again and drops your changes in the review. A refused accept says why; if the list cannot be read again, it says so.

If the answer does not arrive, the screen reads the list again. When the players already sit in the chosen divisions, the split was stored: the review closes and says so. Otherwise it says the split is not known to be stored, and accepting again sends the same request, so nothing is assigned twice.

When there is nothing to suggest (no player in the pool, or every player has a division), the card says so and offers no button.
