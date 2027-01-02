# 0018. Pictures are real, rendered by us, or generated, and each source has its limits

- **Status:** Accepted; what it says about films is replaced by ADR 0020
- **Date:** 2027-01-02
- **Source:** carried over with the factory import; the owner: "add google api for nano banana into the factory", "incorporate the blender into it as well", and about a
  first render of plain boxes: "has to be near realistic".

## Context
Designs built so far drew everything in the browser. That explains well, but it can't show a thing as it really looks. A test made a ball and a
racket in Blender without a graphics card, and both held beside product photographs. Image models make rich pictures in seconds, but what they
show never happened, and visitors take pictures for evidence.

## Decision
The factory has three sources of pictures, in this order: real photos and films of the subject; what we draw or render ourselves, now with Blender
(`blender` skill, `factory/scripts/blender.mjs`, `factory/blender/kit.py`); and pictures generated with Google's image models
(`factory/scripts/make-image.mjs`). `factory/rules/pictures.md` says what each may be used for. A generated picture never stands for a real
event, place, person, product or brand. A real event is drawn, never rendered realistically. The site itself never calls a model.

## Consequences
Pages can look real where that helps. Rendering costs hours of processor time for a film, so look tests go to the owner first. Generated pictures
cost money per call and need the owner's key, which is kept as a network secret outside the repository. Every picture carries a record of its source.

## Verification
The kit's test scene rendered 12 frames, continued after a stop without rendering again, and made a film and a model. The image script made a
backdrop with the best model in 16 seconds and a texture with the cheapest one.

## Alternatives considered
- **Generate the heroes of pages:** quick, and exactly what the owner calls slop.
- **Stock photos:** they show somebody else's thing.
- **Only three.js:** stays the first choice for what a visitor changes; it can't reach the realism asked for on a phone.
