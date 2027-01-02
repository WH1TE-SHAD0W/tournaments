---
paths:
  - "src/pages/**"
  - "src/layouts/**"
  - "public/**"
---

# Findable: search engines and AI agents (SEO and GEO)

Every new or rebuilt page passes `node factory/scripts/check-findable.mjs --page </page/>` on the built site. It reads the
HTML as it is served, without a script, as most crawlers and AI agents do. The page's look doesn't change for it: what a
visitor doesn't need goes in the head, or behind one labelled control.

## For search engines
1. **Title** of 10 to 65 characters with the subject and the owner's name; **description** of 50 to 160 that says what the page
   shows, not what it is called.
2. **One `h1`, levels in order.** A heading says what was decided or found ("The bridge stays dark so that bats can cross"), not only the
   problem. Someone who reads just the headings gets the message.
3. **Canonical link, sitemap entry, language, alt text,** and nothing that blocks indexing.
4. **Its own social preview:** title, description, address and an image of 1200×630 px taken from the page's own picture.

## For AI agents
5. **Structured data:** JSON-LD built from `content.ts`, of the type that fits (`TechArticle` for a case study), with `headline`,
   `description`, `author` (the owner, with their profile links), `dateModified` and `about`.
6. **A plain summary** of 40 to 150 words in an element with `data-plain-summary`: who, what, the decisions, the reasons and
   the figures, in ordinary sentences. No metaphor from the drawing: an agent quotes this as fact. Visitors reach it through one
   control, such as "Read as text", and it doesn't count towards the page's word limit.
7. **A sentence in `llms.txt`** with the facts, not only a link.
8. **The same facts everywhere.** Before finishing, search the other pages, `llms.txt` and the structured data for the same
   subject. Two answers to one question make both useless; a page that contradicts another is reported to the owner.

A high score means a page can be read, not that it will be found: that takes something worth searching for. Never write text
for crawlers that a visitor is not shown.
