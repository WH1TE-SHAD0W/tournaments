---
load: named
---

# Upgrade: nothing lost, nothing invented

An upgrade is any new version of a page or app that exists: a new look, a rebuild, a move to another stack. It keeps its stack, build scripts
and hosting settings unless the owner asks for a move, and its lockfile fits its packages: try a clean install and the hosting build. The look may change
completely. What the old version says and what people can do with it stay, unless the owner decides otherwise.

1. **Take stock before designing.** `node factory/scripts/check-upgrade.mjs read --dir <old build> --also <its content file> --out
   before.json` opens the old version, presses everything on it, and writes down its facts, quotes, names, links, films, pictures, addresses,
   controls and fields. For an app, name every screen with `--path`. Keep the old build: it can't be read once it is gone.
2. **The old version is a source, and so is the list you give a designer.** A short list of facts written by hand leaves things out,
   and then the page does too. Hand over the whole of `before.json`, with corrections beside it.
3. **No information lost, nothing told twice.** What has to survive is the information, not every way it was shown. The owner, 2026-12-30: "What
   has to be kept is the facts, information. If there are real images showing the area, that stays. If the animation replaced it or
   there would be no added information, leave it out, explicitly; if not, it is wrong, because it would create duplicates." So each
   item of the old version is in the new one, or has a line in the ledger, a JSON file kept with the ticket:
   - changed: `{ "old": "control: Pause", "now": "control: Stop" }`
   - already told by something else: `{ "old": "picture: Map of the line", "covered": "picture: Drawing: the line from above" }`
   - carries no information: `{ "old": "number: 0.25", "nothing": "a setting of a developer's tool" }`
   - information that goes: `{ "old": "film: a.mp4", "reason": "…", "approved": "where the owner said so" }`. A good reason is not an approval.
   `now` and `covered` must exist in the new version. A fact is never "no information": without a source it stays and is marked. Real
   photos and films of the subject stay unless another one already shows the same thing. The report lists everything left out.
   Depth may move behind one labelled control or into the source list. What a reader needs to recognise and believe it stays in the story: real names, who saw or did what, and
   how sure that is.
4. **Same features.** What someone could do, they still can: every link, every form field with its rules, every old address
   (`#anchor`) and keyboard way. A renamed control is changed; ten slides that become one scene are changed when the scene says it all.
5. **Nothing invented.** Every number, name and quote in the new version is in the old one or in a named source (`--sources`), or has
   `{ "text": "number: 107", "source": "177 minus 70" }`. New claims without numbers are the reviewer's to find.
6. **Mistakes aren't kept.** Two sources can tell of one event: before two entries stand side by side, compare date, place and numbers in their sources; if they are one,
   merge them and keep both sources. A wrong or unproven fact in the old version is corrected or marked, in the ledger, and told to the owner.
7. `node factory/scripts/check-upgrade.mjs compare before.json after.json --ledger upgrade.json --sources <facts>` reaches 100% in all
   three: **content kept, features kept, nothing invented**. It compares words, so `reviewer` reads both versions for meaning:
   a fact that is still there but now says something else is lost.
