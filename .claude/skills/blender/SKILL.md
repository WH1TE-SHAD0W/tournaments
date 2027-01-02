---
name: blender
description: "How to use Blender for a web page: detailed, near-photorealistic 3D objects that the browser shows and the visitor moves by scrolling or touching, with real proportions, materials and baked light, made without a graphics card, and stills of them. Use when a page needs a 3D object or scene that must look real, or a product shown being made or taken apart. Not for films or videos, flat illustration, diagrams or logos."
---

# Blender: objects for a page that must look real

Blender is the workshop, the browser is the stage. What the visitor sees moves live in three.js, with their scroll and under their fingers. **You make no
films:** a video is set, an animation answers the visitor. Something that only plays, such as a video for a screen at an event, is another agent's work. Say so.

## 1. Is it worth it?
| You need | Use |
|---|---|
| A thing with real shape and material that turns, opens, is built or comes apart | an object from Blender, moved in three.js |
| Simple bodies, many equal things, a drawn look | three.js alone |
| The first picture, a preview picture, reduced motion, no JavaScript | a still from the same Blender scene |
| An explanation, a diagram, a flat look | SVG or CSS. Realism adds nothing |

**A real event is never shown realistically:** people would take it for how it was. Use a drawing.

## 2. Set up
`node factory/scripts/blender.mjs setup` once per machine, then `node factory/scripts/blender.mjs run scene.py`. `factory/blender/kit.py` has the
scene, lamps, camera, materials and simple bodies, and `bake`, `clip`, `model` and `still`. Scene scripts and downloads stay outside the repository; only
models and stills go in.

## 3. What makes it look real
Compare with product photography, name what gives the picture away, fix that, repeat. In this order:
1. **Light.** One large soft lamp at the side, a weaker one behind, dark elsewhere, and a photographed place (`surroundings()`, HDRI) in the
   reflections. Bad light can't be saved by material.
2. **Lens.** 70 to 100 mm, shallow focus, camera at the height of the thing. A wide lens makes a toy of it. The same lens in the browser.
3. **Edges and surfaces.** No sharp edge, no even gloss: `bevel`, `wear`, `grain`. Scratches, dust and finger marks where hands and tools go.
4. **True sizes and real layers.** Build the thing as it is built, in metres. A guitar body is glued plates, not a slab with stripes.
5. **Weight.** Things start slowly and settle; what falls bounces once and rests.
6. **The weakest thing decides.** One thing that looks like a rough model spoils the good ones beside it: put a close-up of every object on one sheet, and make the worst one better or leave it out.
   People and hands fail nearly always (four of four): tell it without them.

Free material: Poly Haven (CC0: textures, HDRIs), `@pmndrs/assets` on npm (CC0). Write each into the credits.

## 4. From Blender into the browser
- **Compute ahead what doesn't change.** `bake()` puts light and soft shadow into the picture on a thing that stands still. What moves is lit in the browser, by
  the same surroundings as a small prefiltered HDRI, with a soft contact shadow.
- **Fine relief is a picture,** not triangles: normal and roughness maps. Copies of a part are instances.
- **Movement** is a function of the scroll, in the page. Only what is hard to compute there, such as a hand or cloth, is a `clip()` in the model.
- **Procedural materials don't leave Blender.** What isn't baked or a picture is lost on export: open the .glb in the browser at once and look.
- A fast action loses its force when it is scrolled slowly: let it run at its own speed when the visitor reaches it, and let them repeat it.

## 5. Order of work
1. **Script:** what moves, what rests, what is learned, by place in the scroll. One thing moves at a time.
2. **Look tests:** for each main thing a still from Blender and the same view in the browser, side by side, 720 px or more. Close the gap first. **Show the
   owner before going on:** a wrong look is cheap now.
3. **The whole story with rough bodies,** from the first scene to the last. Then the fine ones, one by one.

## 6. What it costs
- **The visitor:** `node factory/scripts/blender.mjs size <models>`: 3 MB together, and under 1 MB before the first scene. Budgets for speed are in
  `factory/rules/story.md`. A machine without a graphics card shows frames slowly: test on a real phone before you call it smooth.
- **The machine:** a still at 540×960 takes about 10 seconds on 4 cores, a bake at 1024 px one or two minutes. Not more than 3 threads when others share it.
