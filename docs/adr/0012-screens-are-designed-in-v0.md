# 0012. Screens are designed in v0 by the owner; agents port the designs and never create them

- **Status:** Accepted; the ban on agents building what the design lacks is superseded by 0015; which design is ported, by 0028
- **Date:** 2026-12-14
- **Source:** owner's instruction, 2026-12-14 ("use only the frontend design provided from v0; agents
  won't create the design, only implement it into the project")

## Context
The owner designs the frontend in v0. v0 generates React with Tailwind and shadcn/ui, which matches
this app's stack (ADR 0005), but its code targets its own sandbox (usually Next.js), holds mock data
and placeholder text, and is often in English. Agents left to fill gaps would invent layouts, states
and copy that the owner never saw, and two weeks before a hard freeze there is no time to redesign
afterwards.

## Decision
`design/v0/` is the only source of visual design. The owner exports each v0 design into
`design/v0/`, unchanged, with a screen map in `design/v0/README.md` (which file holds which screen, and the
known differences from the spec). Agents treat these files as read-only and **port** them into `apps/web/src/`:
- keep the layout, components, Tailwind classes, spacing, colours, icons and copy as designed;
- replace only what cannot run here: Next.js APIs (`next/link`, `next/image`, `next/navigation`,
  `"use client"`, server components) with the Vite and TanStack Router equivalents, mock data with
  the typed RPC client and TanStack Query, inline handlers with the real services;
- move every visible string into `apps/web/src/locales/sk/`: Slovak text is kept verbatim; English or
  placeholder text is translated into Slovak with the glossary in `docs/05-slovak.md`, keeping its
  meaning, never rewritten into new copy;
- take the theme tokens (`globals.css`) from the v0 export into the one theme file (PLT-012).

An agent never designs a screen, a component, a state (loading, empty, error, offline, confirmation)
or copy that the v0 design lacks. It reuses a pattern that already appears in a v0 design if one fits
exactly; otherwise it stops and asks the owner, in the issue's one batch of questions (AGENTS.md §1),
listing the missing pieces so the owner can make them in v0.

**The spec is the source of truth; the prototype is the look.** `docs/specs/` decides what a screen
does and shows; the v0 prototype decides how it looks. Where they differ (the prototype shows a
player's age publicly against PRV-001, lacks a field a requirement needs, has a button for a
feature no requirement asks for, or labels something differently from the spec's terms), the port
follows the spec and changes only what the requirement forces. Such a port **is not implemented
wrong**: reviewers and testers do not report it as a design deviation. Prototype elements that no
requirement asks for are not built; the PR lists them so the owner can specify them or drop them.

## Consequences
Screens look exactly as the owner designed them, and review compares a port against its source.
A screen task cannot start until its v0 design is in `design/v0/`; breaking a feature down marks such
tasks **design pending**. Missing states become owner work in v0, not agent work. The `tasteofux`
skill is no longer used to design screens here. Developer and tester agents cannot write under
`design/` (hook-enforced).

## Verification
No test result was provided; the hook that keeps agents out of `design/` is checked by a scripted
run of sample inputs.

## Alternatives considered
- **Agents design screens from the spec, owner reviews after:** the owner already designs in v0, and
  redesigning after review costs a round trip per screen before the freeze.
- **Paste v0 code straight into `apps/web` unchanged:** it targets Next.js, holds mock data and
  hard-coded text, and would break the i18n rule (ADR 0008) and the data flow.
