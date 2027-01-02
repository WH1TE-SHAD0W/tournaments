# Registrácia hráča: what it must do

One page of a web app that runs a one-day table tennis tournament. A code hangs at the entrance of the hall; who scans it gets this page. No login, no account, nothing to install.
Everything on it is in **Slovak**, correct, with diacritics.

## Who opens it, and for what
| Who | Where | Wants |
|---|---|---|
| **A player** | at the entrance, phone in one hand, a bag in the other, people behind them, weak signal | to be in the tournament and go and warm up |
| **A parent or guardian** | the same, for a child | to know what the child's name is used for, and to be done |
| **Somebody who comes late** | in front of a closed registration or a full tournament | to know that at once, and what they can still do |
Most of them see the page once in their life.

## What it asks
1. **Name and surname.** Required, for everybody, 1 to 80 characters without the spaces around it.
2. **Age.** Required, a whole number from 4 to 100. Not a date of birth.
3. **Sex.** Required: muž, žena, or iné, which is also for somebody who doesn't want to say. Age and sex are asked because they decide in which division a person plays.
4. **May the name be shown publicly?** Yes is set. Who says no must give a **nickname** (prezývka), which is then shown everywhere in public instead of the name. The nickname is asked for only then. 2 to 30 characters. The rule is
   the same for a child and an adult. The organiser, the referees and the diplomas still use the real name, and the page says who still sees it before it is sent.
5. **Under 16: a parent or guardian confirms** that they are registering the player. Asked only when the age is under 16, and then required. From 16 it isn't asked.
6. **Phone and e-mail:** only when the organiser wants them (off today). Both are optional even then. Phone 6 to 20 characters: digits, spaces, `+`, `-`, brackets. E-mail at most 254.
7. **A check against robots** by an outside service. It usually passes by itself. Its box is the service's own, about 300 x 65 px, and needs that room; until it is there, its place says that it is loading.

## What it explains, before sending
- The name (or the nickname) and the results are public: on the web and on the screen in the hall.
- Age and sex put the player into a division. The age is never shown publicly; the sex is visible to the organiser only.
- Phone and e-mail, when they are asked for: only to reach the player about this tournament, only the organiser sees them.
- The name is looked up in the public register of the table tennis association, to find out who is a registered player there.
- The name and results stay in the history of tournaments until somebody asks to have them deleted. Age, sex, phone and e-mail are removed after the tournament.
- Deletion: through the organiser's page, `https://organizator.example/` (opens beside this page).

## What happens after sending
**Registered** (prihláška potvrdená). The confirmation has:
- the name that the public will see;
- the **personal link**, as a text and as a QR code for another phone. It opens the player's own page: group, next match and table, results, and the call when they are to play. This phone keeps it by itself. It is not sent anywhere: a
  parent whose child has a phone of their own passes it on now. Who loses it asks at the organiser's desk;
- **what to do now:** report to the organiser by name. Who hasn't reported before their division starts is not put into a group. This is the one thing people forget; being registered is not enough.

**Waiting for approval** (when the organiser approves everybody) and **on the waiting list** (when the places are full and there is a list): the page says which of the two it is, and that the organiser decides. The link is there too. No
instruction to report to the organiser, and no word that the player is in.

**After a reload** of the confirmation the link and the QR code are still there. The page no longer knows whether the registration is confirmed or which name is public, so it says neither, and nothing about reporting.

**What is filled in and not sent yet** stays in this tab when the page is loaded again, until it is sent or the tab is closed, and the page says so: a child's name can be among it. (Decided by the owner, 2027-01-01.)

## What can go wrong
| What | What the page does |
|---|---|
| Something is missing or out of its limits | says it at that question, in words that tell what to write; everything typed stays |
| The nickname is used by somebody else, or is somebody's real name (capitals, accents and spaces make no difference: "kubo " is "Kubo") | asks for another one; never says whose it is |
| The nickname holds an offensive word | refuses it, without saying which word |
| **The same person registers twice** (same name, age and sex) | accepts it like any other; the organiser sees the pair and decides. Two people can share a name |
| Registration is closed | says so in place of the form. The code stays the same: when registration opens again, the same page works. The organiser at the desk can still add somebody |
| It closes while somebody is typing | the answer to sending is: closed, not registered. Never looks like a success |
| The places are full and there is no waiting list | says so, not registered; the way is to the desk |
| **No connection while sending** | says that it isn't certain whether it arrived; what was typed stays; sending again is safe: the person is registered once and gets the link |
| The check against robots can't be loaded (after 10 seconds at the latest) | says so in its place, can be tried again without a reload, what was typed stays; sending isn't possible until then |
| The check against robots fails | not registered, can be tried again |
| Too many attempts from one address | says to try later, and how long to wait. The whole hall may be on one wireless network, so it needn't be this person's fault |
| The tournament doesn't exist | says only that, with a way to the list of tournaments |

## How it behaves
- A question that depends on an answer comes and goes with it: the nickname, the parent's confirmation. An age changed from 15 to 16 takes the confirmation away. Who allows the name again has no nickname, whatever was typed.
- While it is being sent, that can be seen, and a second tap registers nobody a second time.
- A player can't change or cancel a registration by themselves; the organiser at the desk does it.
- Works with a keyboard, a screen reader, large type and the phone's own filling in of a name. The right keyboard for a number, a phone, an e-mail.
- The phone keeps one link for a tournament. Who registers two children from one phone has to save the first link before the second child.

## Never
- Any other question: date of birth, address, club, strength, consent to marketing. No account, no password.
- A promise that isn't true yet: a division, a group, an opponent, a time. The page doesn't know them. No number of registered people or free places.
- Somebody else's name, age or registration, also not in an error. No advertising, no organiser functions.

## Words
registrácia, prihláška, hráč, meno a priezvisko, vek, pohlavie, prezývka, rodič alebo zákonný zástupca, osobný odkaz, potvrdená, čaká na schválenie, čakacia listina, organizátor, nahlásiť sa u organizátora, kategória (division), skupina,
turnaj, vymazanie údajov, overenie proti robotom.
