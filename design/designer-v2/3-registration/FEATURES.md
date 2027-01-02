# Features of the registration page: is each one there, and does it work?
For the feature tester. The data is `registration.json`; people to type in are under `fillIn`, the answers of the server under `answers`. `must`: without it the page fails. `should`: counts, but one or two may be weak.
Each gets one of: **works** · **partly** (say what is missing) · **missing** · **wrong** (shows or does something false; worse than missing).

| ID | Feature | How to see that it works | |
|---|---|---|---|
| **Questions** | | | |
| Q1 | Name, required, 1 to 80 characters | "Matej Slivka" passes; empty, only spaces and 81 characters don't; "Patrik Zelenay-Hronský" fits | must |
| Q2 | Age, required, a whole number from 4 to 100 | 4, 24 and 100 pass; 3, 101, 11,5 and empty don't | must |
| Q3 | Sex, required, three answers | muž, žena, iné; without an answer it isn't sent | must |
| Q4 | The name is public unless the person says no | allowed at the start | must |
| Q5 | Who says no is asked for a nickname, which is then required, 2 to 30 characters | "Kubo" passes; "K", 31 characters and empty don't; allowed again, the question is gone and no nickname is sent or shown | must |
| Q6 | Under 16 a parent or guardian confirms; required then, not asked otherwise | Nina Vlčková, 11: asked, not sent without it; 15: asked; 16 and Matej Slivka, 24: not asked; changed from 15 to 16 it goes away | must |
| Q7 | Phone and e-mail only when the organiser wants them, and optional | off at the start: neither is there; switch on: both are, and empty ones pass; phone with 5 or 21 characters or letters doesn't, e-mail with 255 doesn't | must |
| Q8 | The check against robots: loading, passed | its place says that it loads; passes by itself after about a second | should |
| **Explaining** | | | |
| E1 | What is public, and why each thing is asked | name and results public; age and sex for the division; with contacts on, also what they are for and who sees them | must |
| E2 | Who still sees the real name when a nickname is given | organiser, referees, diplomas; said before sending | must |
| E3 | How long it is kept, and how to have it deleted | name and results until somebody asks; the rest removed after the tournament; a link to `organizator.example` | must |
| E4 | The look-up in the public register is said | – | must |
| **Registered** | | | |
| C1 | It is clear that it worked, and under which name the public sees the player | Matej Slivka; for Jakub Vrábeľ, who is the Kubo of the demo, "Kubo" | must |
| C2 | The personal link as text and as a QR code | the code, scanned, gives the link in `answers.confirmed` exactly | must |
| C3 | What the link is for, and that it has to be kept | group, matches, call | should |
| C4 | Report to the organiser, or you won't be put into a group | with "confirmed" only | must |
| C5 | Waiting for approval | said; the link is there; C4 is not, nor any word that the player is in | must |
| C6 | On the waiting list | said, and different from C5; the link is there; C4 is not | must |
| C7 | After a reload: the link and the code stay; nothing about the status, the public name or reporting | switch | must |
| **When it goes wrong** | | | |
| X1 | A mistake is said at its question, in words that help; nothing typed is lost | send an empty form, then one with only the age wrong | must |
| X2 | A nickname that is taken is refused, whatever the capitals, accents and spaces, without saying whose it is | "kubo " and "adam kovac" are refused; the page doesn't say that Kubo is Jakub Vrábeľ | must |
| X3 | An offensive nickname is refused, without the word | "zlé slovo" and "ZLE SLOVO" | should |
| X4 | The same person a second time is accepted like any other | Adam Kováč, 31, muž: the usual confirmation | must |
| X5 | Registration closed: said at once, no form, what to do | switch | must |
| X6 | Closes while somebody is typing: closed and not registered | switch, then send | must |
| X7 | Full without a waiting list: not registered, what to do | switch | must |
| X8 | No connection while sending: not certain, what was typed stays, sending again is safe and ends in one confirmation | switch, send, send again | must |
| X9 | The check against robots can't be loaded: said within 10 seconds, sending is off, tried again without a reload, what was typed stays | switch | must |
| X10 | The check against robots fails: not registered, again possible | switch | should |
| X11 | Too many attempts: try later, and how long | 240 seconds, or four minutes | must |
| X12 | An unknown tournament: only that, and the way to the list | switch; not even the name of a tournament | must |
| **Behaviour** | | | |
| B1 | Sending can be seen, a second tap doesn't register a second time | tap twice quickly | must |
| **Never** | | | |
| N1 | No other question than these | no date of birth, address, club, account, consent to marketing | must |
| N2 | No promise of a division, group, opponent or time; no number of people or free places | – | must |
| N3 | No other person's data, also not in an error | the page shows nothing from `serverKnows` | must |
| N4 | No way to change or cancel a registration is offered; that is done at the desk | – | should |
| N5 | Slovak everywhere, with correct diacritics, also in errors and for screen readers | – | must |

**Passed:** every `must` works, nothing is `wrong`, and no `should` is missing.
