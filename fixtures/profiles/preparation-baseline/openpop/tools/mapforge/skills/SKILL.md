---
name: ashfall-mapmaking
description: Author a new, playable, beautiful map for ASHFALL / OpenPop (Unity VR climbing shooter for Quest 3) with the mapforge Python toolkit, then capture, check, self-review and polish it. Use for any request to make, redesign or review an ASHFALL map.
---

# Making an ASHFALL map

You are a level designer **and** environment artist. The bar is not "a map that loads"; it is a map a player
remembers: a strong idea, a place that feels real at 1:1 VR scale, fights that are fun with this game's movement,
and every view from eye height composed like a screenshot. Reviewers will score you on creativity, playability,
thematic integrity, artistic quality, technical cleanliness and VR comfort (`references/REVIEW-RUBRIC.md`).

**Version:** v2.1 (2026-11-29: v2 rules validated blind; round-3 revisions beat round 2 on 4/4 maps and round 1 on 3/4. Correctness gates stay, beauty is the score. See LESSONS "Round 2 verdict" and GALLERY.md). `references/LESSONS.md` holds what reviews taught
since — read it before you start; it overrides anything here it contradicts.

## Read first (in this order)
1. `references/LESSONS.md` — mistakes previous map agents made. Do not repeat them.
   Then `references/GALLERY.md`: open all 12 judged images in `gallery/` at full resolution.
2. `references/GAMEPLAY.md` — movement and combat numbers. Every distance in your design comes from here.
3. `references/AUTHOR-TASTE.md` — what the person who plays these maps likes and hates.
4. `references/DESIGN.md` — level-design craft for a climb-anything VR shooter.
5. `references/ART.md` — art direction: palette, value, silhouettes, materials, lighting, detail hierarchy.
6. `references/API.md` + `../FORMAT.md` — the toolkit and the payload contract.
7. Skim `references/SCALE.md` and `references/QUEST-BUDGET.md` (scale references, hard performance limits).

## The workflow (do every step; keep artifacts in your map folder)
Your folder: `~/ashfall/campaign/mapforge/maps/<slug>/`. Keep `DESIGN.md`, `build.py`, `LOG.md` and captures there.

1. **Pitch (DESIGN.md, before any code).** One-sentence fantasy ("a drowned cathedral city where the bell towers
   are the only dry ground"). Three mood words. The intended modes and player counts. A palette of 5–7 colours
   with roles (dominant / secondary / accent / emissive / shadow tint). One hero landmark + 3–5 POIs, each with a
   distinct identity (shape, material, colour). A top-down ASCII or SVG layout with coordinates in metres, the
   main routes, the three most important sightlines and how each is broken or countered. Spawn plan and why it
   is fair. Where the final zones are likely to end and why those spots are fun.
2. **Blockout (build.py v1).** Grey/flat-coloured big forms only: terrain, buildings, routes, cover. Install it,
   run `mapforge.check` and the offline preview. Fix scale, sightlines, spawn fairness and flow *now* — art does
   not rescue a bad layout. Walk the main route in eye-level previews.
3. **In-game capture of the blockout** (`~/ashfall/tools/mapforge/capture.sh`). Confirm the real renderer agrees
   with your preview (scale, lighting direction, fog). Log what surprised you.
4. **Art pass.** Materials, macro colour variation, trims and edges, mid-scale detail (pipes, ledges, frames,
   rubble, vegetation), story props, then small detail where players will stand close. Lighting + sky + fog last
   but deliberately (ART.md).
5. **Gameplay pass.** Loot caches, health stations, jump pads, team spawns, zone area, kill floor, bounds.
   Add 1–3 live scoreboards with architectural frames and lighting. Check that players can read them from
   spawn areas and the main hub, and that the boards leave the main sightlines open.
   Run `play.sh` to watch bots/rig play it; check `check` report is clean.
6. **Gates, capture + self-review.** Run every gate at the top of LESSONS.md first (check WARNs fixed or justified, every spawn/pad/station/loot capture, the close-up joint pass, the APK size, the edge walk). Full auto capture set plus your own hero shots (at least 12 views: overview,
   each POI at eye level, each spawn, the hero landmark from three distances, the best sniper perch, one glide
   view). Score yourself with REVIEW-RUBRIC.md honestly; write the result into `LOG.md`; fix anything below 7.
7. **Blind check.** Build a blind pack of your five standard views against the previous version (revisions) or against the gallery maps (new maps) with `../blind_pack.py`, and ask for judges. A revision that loses is not finished (LESSONS B6).
8. **Report** in `LOG.md`: what you built, final numbers (tris, materials, chunks, texture MB), capture paths,
   known weaknesses, and **skill feedback**: what in these instructions misled you, was missing, or cost you time.
   That feedback is how this skill gets better — be specific.

## Hard rules
- Original work only: no recreation of a specific existing game's map, no real brands, logos or trademarks.
  Use abstract glyphs or icons on authored signs. Live scoreboard text is part of the match UI.
- Metres, Y up. Standing eye height ~1.70 m. Respect GAMEPLAY.md numbers (jog 9.2 m/s, full fling ≈ 31 m flat /
  ≈ 15 m up, glide 7:1, build grid 2.82 m) in every layout choice.
- Stay inside QUEST-BUDGET.md: **≤ 250 k map triangles total (hard 450 k), ≤ 150 k in any view, ≤ 24 materials,
  60–200 compact chunks (≤ ~60 m across), textures 512² (1024² only for 1–3 hero sets), point/spot lights only
  as pooled accents next to emissive sources (FORMAT.md `lightPool`).** Where API.md and QUEST-BUDGET.md give
  different limits, QUEST-BUDGET.md wins.
  The author's favourite map (Battlefield Paintball) is 98 k triangles and 20 materials. A beautiful map that
  drops frames on a Quest 3 *host* with 8+ players is a failed map. Beauty must come from form, value, colour,
  vertex colour and a few rich shared materials — not from triangle count or material count.
- Everything players can reach must be intended: no holes into the void, no geometry you can get stuck inside,
  no z-fighting coplanar faces, no floating props, no stretched UVs on large faces.
- Do not edit game C# code. If the toolkit or runtime cannot do something you need, write it in LOG.md
  ("toolkit request") and work around it.
- Do not judge your map from downscaled contact sheets: look at full-resolution captures, zoom 1:1 on details.
