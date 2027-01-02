---
name: ui-design
description: "How to design and build a page or an app screen whose look is open: the message in text first, a story told by scrolling, one interactive moment, three rendered directions, a motion script, one 60/30/10 palette, a word budget, real logos, and critique of the running page. Use when an issue asks for a new look, an interactive or animated explanation, or a page that has no design to port."
---

# UI design: explain by showing

For a page or an app screen whose look is open (ADR 0017). `factory/taste.md` is what the owner likes; it beats every habit below. Behaviour, facts and accessibility
come from the spec.

## 0. What is being made?
Say it first, and read what fits. Leave the rest closed: it is for another job.
| It is | Read |
|---|---|
| **a page to read:** it tells a story | `factory/rules/story.md` |
| **an app to use:** people come to do something, often in a hurry | `factory/rules/app.md` |
| an upgrade of either | also `factory/rules/upgrade.md`, before you plan |
| about a real event in which people were hurt | also `factory/rules/real-event.md`, before the message. It wins over everything here |
| to have photos, generated pictures or logos | also `factory/rules/pictures.md` |
| to look real, as a photograph does | also the `blender` skill |

**The look is not a kind.** Drawn or near realistic, visitors change what happens. Something that only plays, such as a video, is not your work: say so. A kind that fits
none, such as a shop, has no rules yet: use this file and say what was missing.

## The order of work
| | Do | Go on when |
|---|---|---|
| A | **List the features** from the source: what each person can do, what must be shown, every state, what may never appear, each with where it stands | every requirement has a line |
| B | Message, beats, **the one moment** and scenes (1, 2). **At most four scenes,** or one great moment for an app; the rest goes behind the ending | |
| C | Three directions (3), each showing that moment, at 390 and 1280 px. **Hand back** their pictures | one is chosen |
| D | **The moment first,** at both sizes. Then **the whole thing rough,** first screen to last, every size and state. Polish nothing else | all of it is there |
| E | **Look at each scene alone,** at both sizes. Repair the weakest first, never the best | none is weaker |
| F | **Reach for fives:** for each row below, one sentence on what would make it a 5. Build the nearest two or three | `check-craft.mjs` and `check-return.mjs` find nothing, `between.mjs` shows nothing wrong |
| G | **Hand over the whole.** A new `designer` finishes it (`ui-finish`) | others have used it |

**What a 5 looks like**
- **Message:** a plain fact that carries a judgement, on the first screen; all that follows is its consequence.
- **Explains:** one object with a few clearly different states, understood with text covered.
- **Motion:** what moves is the thing being told, from start to rest without a cut, with weight.
- **Scroll:** one object goes through all scenes; no screen on which nothing happens. **Flow** in an app: no step that could go.
- **Interaction:** visitors make something of their own early; it is at stake later, and the end says what it changed.
- **Words:** the picture is read first, the word confirms it.
- **Colour:** each colour has one meaning from first to last.
- **Craft:** nothing to find, in every size and state.

## 1. Write the message first
In plain text, before any picture. The page is that text made visible.
- **For whom?** The spec names its users and their stories; if not, it is for anybody. Build for them: each story comes true, and what they don't know is shown or said in everyday words.
- **One line:** what this person or product stands for here, in the owner's own words where there are some. The first screen shows it, and why what follows belongs to it.
- **Three to five beats,** each resting on a fact. A step that says nothing about the one line goes. A "because" that nobody wrote down is a guess: leave it out and list it as a question.
- **Name the one moment** that everybody waits for or would photograph: the turn, the result, the end. It is interactive, and gets the most time, the strongest movement and
  the largest picture, with stillness before and after. It is never over in a second, and the ending, success above all, is never the emptiest screen.

Then finish: **after ten seconds the visitor understands ___, which a paragraph could not have made them feel.**

## 2. Let the visitor cause it
Turn that sentence into a small working model, not a picture with movement on top.
- **Write its parts:** the actors, the states of each, what the visitor can do, what changes. If nothing they do changes the outcome, it is a diagram.
- **Every action teaches one fact,** with something to see all the way, and its result at once. It can go wrong: let them break, overload or take away something. A miss, a refusal and taking back answer in the picture.
- **It invites, it doesn't play itself out.** What scrolling alone sets off looks like a film: say it's theirs before it moves.
- **What is pressed stays under the finger,** and a swipe that starts on a control only scrolls.
- **What visitors made stays theirs,** is never lost without a way back, and is true in everything that is said later.
- **Every order works:** each action in each state, twice, too early, half way. No path ends in a dead or false state.
- **It is true,** also in what a line and its picture say together. What something does in general may be shown as general; what it does here needs a fact. What only
  explains is marked where it stands, once.

## 3. Three directions, rendered
Three rough prototypes, single HTML files that work once. They differ in **world, composition and what the visitor does**, not in colour or font.
- Drop any that another subject could use, and any metaphor that must be decoded before one learns something.
- **Desktop is composed, not stretched.** What matters most is the largest thing at 1280 px too, and no column stays empty. The phone is its own design as well.
- Put pictures of all three side by side, without saying which you like.

## 4. Script the motion before building it
A table, one row per beat: what starts it, what moves, from where to where, how long, with what easing, **what is learned from it**, and what is on screen when it rests.
- **One continuous thing** keeps its identity through the scene. Things travel, split, dock, stack and drain; they do not fade.
- **Cause, then effect,** with a beat between. Two things that happen together belong together. The rest of the page holds still.
- **Weight:** heavy things start slowly and settle, light ones snap. Nothing moves without what holds, carries or pushes it.
- **It can be interrupted, replayed and stepped through,** and every state, also half way, is a finished picture.
- Entrance fades, hover lifts, counting numbers and drifting backgrounds explain nothing. Leave them out.

## 5. One palette, 60 / 30 / 10
Three colours, chosen before building, in every scene and state: **60%** the ground, **30%** the main objects, **10%** the accent, only on what this moment is about.
Black, white and tints are fine for text and lines; a fourth hue is not. Tell things apart by shape, position, pattern and label. Logos keep their colours and don't count.
`shoot.mjs` prints the shares, of every scene too.

## 6. Spend words like money
- First draw it, then label it, only then write it. A sentence that repeats the picture goes. A number is an object: show twelve things, not "12" beside a noun.
- A story has about 120 visible words, title, labels and buttons included, and no block over 25; the spec can set another number. What a screen reader needs, and a
  plain text version behind one labelled control, don't count and are never dropped.
- Letters that are drawn, cut or moving are still letters: readable in every state. Body text 17 px or more, labels 14.

**Every sentence in every state.** `node factory/scripts/sentences.mjs` writes down what is said after each press and in each order: give it the five to ten places where a visitor can do something. Read what
still stands after a press, as if you hadn't written it. Then somebody who hasn't does.
- What the page can't know it doesn't claim: "no answer", not "it is off". What is open isn't called settled. An exception that is named claims the rest.
- A heading is true for everything under it, all the time. A warning stays as long as it is true. An empty answer names its real reason. No two lines contradict each other. 

## 7. Not slop
If a stranger could say "an AI made this", start again. The signs: a centred hero with two buttons, rows of equal rounded cards, gradients and glows, glass, an eyebrow label
over every heading, numbered section labels, icons in tinted squares, a stats strip, dark navy with one neon accent, cream with a serif, and
copy that could sit on any page. Type, colour and form come from this subject and hold to the last section.

## 8. Look, then look again
`node factory/scripts/shoot.mjs --help` takes the pictures: every size and theme, and filmstrips; `--safari` how it looks on an iPhone. **Judge motion from filmstrips, never from code.** Each round:
1. First screen, three seconds: what is it?
2. Is the lesson in each filmstrip without captions?
3. Does the one thing to do next stand alone, at every size?
4. Leave it untouched for fifteen seconds. Is it still true and tidy?
5. Fix the weakest, repeat.

**Being found is part of the design** (SEO and GEO): `factory/rules/findable.md`, and `check-findable.mjs` at 100% for both.

## Hand over
The message, for whom, the palette and its shares, the direction chosen, the features and motion script, the word count, the results of the checks, the paths of the pictures.
