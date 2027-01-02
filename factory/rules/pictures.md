---
load: named
---

# Pictures and logos

Three sources, in this order. Say in `SOURCES.md` or `CREDITS.md`, beside the file, where each picture came from and its licence.

1. **Real photos and films** of the subject: the owner's, or with a licence. They prove something, so nothing replaces them.
2. **Drawn or rendered by us:** SVG, canvas, three.js, Blender (`blender` skill). For everything the visitor should understand, move or
   break: it is exact, it can be checked against the facts, and it can be changed.
3. **Generated** with Google's image models ("Nano Banana"): `node factory/scripts/make-image.mjs`. For what must look rich but claims nothing.

## What generated pictures are for
- Textures and surfaces, backdrops, light and mood references for a Blender or three.js scene, sketches of a direction before it is built,
  taking an object of ours out of its background, making a picture of ours larger.
- Start from our own sketch or render (`--ref`), so that the composition is ours. Draft at 1K, make the chosen one larger, stop after about ten.

## What they are never for
- **Anything a visitor could take for evidence:** a real event, place, product, screen, chart, or the owner's own work. Beside a real event no
  generated picture at all, not even as mood.
- **Real people,** named or recognisable, and faces that stand for customers, staff or victims.
- **Logos, lettering and brand products.** Only a brand's own file, see below.
- **The hero of a page as it comes out.** That is what looks like slop. It can be raw material for a picture of ours.
- A text in a generated picture is a picture of text: set it in type instead.

## Always
- **What stands beside something seems to belong to it.** Caption a photo with its place and date.
- Look at it at full size: hands, edges, mirrored letters, wrong physics. One mistake and it goes.
- Keep the `.json` that the script writes beside it. If a visitor could wonder, the page says that it is generated. Don't remove marks the
  model puts into the file.
- A prompt goes to an outside service and costs money: no personal data, nothing secret or unpublished, no pictures of people who haven't agreed.
- The key is a network secret for `generativelanguage.googleapis.com` (header `x-goog-api-key`), or `GEMINI_API_KEY`. The built page never calls
  the model. Without a key, say what you would have made and use the first two sources.

## Logos
Name a tool or company by its own logo, at a size that is recognised at once, never by a generic icon. No official logo: set the name in type.
- **Where from,** in this order: the owner's file; the brand's press kit; the npm packages `@iconify-json/logos`, `devicon` and `simple-icons`; the repositories `homarr-labs/dashboard-icons`,
  `selfhst/icons` and `cncf/artwork`. In full colour. Collections lag behind rebrands: search "<brand> new logo" once, and report what you could not confirm.
- **Never** redraw, recolour, stretch, crop, animate the parts of, or combine one. Clear space, a background it was made for, and no hint that the brand endorses the page.
- Files in a folder `logos/` of the app's assets, with a `SOURCES.md`.
