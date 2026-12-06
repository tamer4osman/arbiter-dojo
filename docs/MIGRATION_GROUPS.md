# Unmigrated Working-Tree Changes — Programmatic Groupings

This document organizes every **uncommitted change in the working tree** (i.e. all
files git has not yet recorded: `M` modified, `??` untracked, `D` deleted) into
groups whose members are **programmatically related to one another** — they import
each other, generate each other, configure each other, or must change in lockstep
for the build to stay green.

**Scope:** 263 files — 76 new, 24 modified, 163 deleted.
**Verification at time of writing:** `bunx tsc --noEmit` ✅ · `bun run lint` ✅ ·
`next build` compiles ✅ (the `cp -r` packaging step of the `build` script is
POSIX-only and fails on Windows — unrelated to these groups).

---

## Group index

| # | Group | Files | Core relationship |
|---|---|---|---|
| 1 | App shell refactor: `page.tsx` → hooks + screens | 9 | The React entry point was split; its tests assert the new UI strings |
| 2 | PNG/JPG → WebP asset migration | 140 | One conversion toolchain produced every binary change |
| 3 | Deterministic simulation core | 4 | `types` → `moves` → `engine` → `game` import chain |
| 4 | The Arbiter's mind: AI + learning | 4 | `ai` drives `kernelClient` + `brain`; `trainer` reuses all three |
| 5 | Presentation layer: renderer + asset loader | 2 | `render.ts` draws exclusively through `assets.ts` |
| 6 | Build, lint, analysis & packaging config | 9 | Defines how the project is compiled, checked, and shipped |
| 7 | shadcn/ui component-library removal | 52 | The deleted components all imported `lib/utils.ts` and each other |
| 8 | Database & API removal | 4 | Prisma schema ↔ Prisma client ↔ API route |
| 9 | Legacy scripts & template-residue removal | 38 | Superseded tooling and unrelated scaffold files |
| 10 | Documentation sync | 1 | README rewritten to describe groups 1–5 |

Cross-group dependencies are listed at the end; read them before staging anything.

---

## Group 1 — App shell refactor: `page.tsx` → hooks + screens

**What changed:** the monolithic ~690-line `src/app/page.tsx` was decomposed into
a thin composition root plus a dedicated hooks module and four screen components,
following the arcade flow *boot → title → select → fight*. The E2E helpers and one
visual-check script were updated in the same change because they assert the exact
button labels and headings these screens render — they are a compile-time-adjacent
contract: if the screens and the tests are not committed together, CI goes red.

| File | Status | Comment |
|---|---|---|
| `src/app/page.tsx` | M (−627 lines) | Composition root. Now renders one screen at a time from `useArcadeState()` and wires the boot, trainer, keyboard, trace, and lifecycle hooks. Contains no effects of its own — all imperative logic moved to `hooks.ts`. |
| `src/app/hooks.ts` | ?? (new) | All client-side effects extracted from `page.tsx`: kernel/asset boot sequence, brain trainer controls, fight lifecycle (creates and destroys the `Game` instance), keyboard/gamepad plumbing, F1 kernel-trace polling, and the `window.__game` / `__brain` debug probes the E2E suite depends on. |
| `src/app/screens/BootScreen.tsx` | ?? (new) | Load-progress screen: kernel status, asset percentage, boot message. Pure presentational props. |
| `src/app/screens/TitleScreen.tsx` | ?? (new) | Title/credits screen; renders the `PRESS START` button that `e2e/helpers.ts#bootToMenu` waits for. |
| `src/app/screens/SelectScreen.tsx` | ?? (new) | Character/difficulty/persona/stage select, the brain-training console, and the controls reference. Emits `SELECT YOUR FIGHTER`, `HARBOR SIX`, and the six-button table strings that E2E asserts. |
| `src/app/screens/FightScreen.tsx` | ?? (new) | Canvas host plus pause / match-end / F1-trace overlays. Renders `QUIT TO TITLE` and the `.webp` KO banner (see Group 2). |
| `e2e/gameplay.spec.ts` | M | Retargeted from the old *menu → setup* flow to *title → character select* (`PRESS START`, `SELECT YOUR FIGHTER`, `QUIT TO TITLE`), plus a new fighter-swap assertion. Must ship with the screens it asserts. |
| `e2e/helpers.ts` | M | `bootToMenu()` / `enterFight()` now wait on the new labels; an eslint-disable for `no-explicit-any` was dropped (the rule no longer fires there). |
| `scripts/visual_check.mjs` | ?? (new) | Playwright script that walks the same three screens (title → select → fight) and screenshots them — a manual counterpart to the E2E flow above. |

---

## Group 2 — PNG/JPG → WebP asset migration

**What changed:** every sprite, UI, and VFX bitmap was converted from PNG to
WebP, two stage JPEGs and two README screenshots were lossily re-encoded under a
quality gate, `manifest.json` was repointed at the new files, and every hardcoded
`.webp` URL in the app was updated. All of it was produced by exactly two new
scripts, which is what binds this group: **the scripts, their outputs, their
deleted inputs, and the code that references the new paths**.

Conversion safety rules (encoded in the scripts, worth knowing before re-running):

- poses / ui / vfx: **lossless** WebP — pixel dimensions and alpha untouched, so
  `manifest.json` `w`/`h`/`draw_h` values stay valid.
- stages / screenshots: lossy WebP or mozjpeg re-encode accepted **only** at
  PSNR ≥ 42 dB and only when strictly smaller; otherwise the original bytes are kept
  (which is why only 2 of 4 stages and 2 of 8 screenshots show as modified).

| File(s) | Status | Comment |
|---|---|---|
| `public/game/assets/**/*.webp` (66 files) | ?? (new) | The converted sprites: 27 Kaito poses, 22 VX-9 poses, 8 UI elements, 9 VFX sheets. Replacements for the 66 deleted PNGs below, one-to-one by filename. |
| `public/game/assets/**/*.png` (66 files) | D | The pre-migration sources. Deleted by `convert-webp.mjs` after a successful conversion; safe to lose because the WebP files are lossless equivalents. |
| `public/game/assets/manifest.json` | M | The asset loader's single source of truth: every `file` field for poses/ui/vfx now ends `.webp`. Stage entries remain `.jpg` (kept, re-encoded only). If this file and the binaries are separated, `loadAllAssets()` 404s and the boot screen hangs. |
| `public/game/assets/stages/stage_finale.jpg`, `stage_umbra.jpg` | M | Re-encoded by `optimize-images.mjs` (PSNR-gated, ≥3% size saving). `stage_rooftop` / `stage_docks` were already optimal and are untouched. |
| `docs/screenshots/roster-kaito.jpg`, `roster-vx9.jpg` | M | Same optimizer run; these two README images met the savings threshold, the other six did not. |
| `scripts/convert-webp.mjs` | ?? (new) | One-shot converter: lossless WebP for sprites, q82 WebP for stages with the 42 dB gate, patches `manifest.json`, deletes replaced originals, and writes `/tmp/webp-map.json` for hardcoded-reference updates. |
| `scripts/optimize-images.mjs` | ?? (new) | Per-pixel safety-gated recompressor for PNG (palette quantization only if max channel delta ≤ 16/255) and JPEG (mozjpeg q85, retry q90/q95, else keep original). Never changes filenames or dimensions, so manifest and code references stay valid. Targets both `public/game/assets` and `docs/screenshots`. |
| `src/app/layout.tsx` | M | The app shell's only asset-related edit: the favicon path `title_emblem.png` → `.webp`. It rides with this group because its change is purely a reference to a converted file, not a structural app change. |

⚠ **Portability caveat:** `convert-webp.mjs` and `optimize-images.mjs` contain
absolute paths from the original machine (`/home/z/my-project/...`). They are
recorded here as-is; parameterize them before re-running on Windows.

---

## Group 3 — Deterministic simulation core

**What changed:** the fight simulation gained **character selection** (the human
can now play either fighter — the engine constructor takes the player's character
id and derives the AI's), and the internals were restructured for clarity:
phase handling split out of the `tick()` switch, per-state behavior moved into a
dispatch table, and input edge-detection factored into a helper. Visibility was
also tightened (`FighterView`, `Level`, `FRAME_SCALE` are no longer exported).
These four files form the project's import chain and must be committed as one unit.

| File | Status | Comment |
|---|---|---|
| `src/game/types.ts` | M | Shared vocabulary. Adds `MatchConfig.playerChar` (the select-screen choice that drives the whole feature) and narrows `Level` to module-private — `MoveDef` still exposes it, so external code is unaffected. |
| `src/game/moves.ts` | M | The 20-move frame-data rulebook both fighters obey. Only change: `FRAME_SCALE` (combo damage falloff) became private to the module; the exported `comboScale()` API is unchanged. |
| `src/game/engine.ts` | M (766 lines) | The 60 fps deterministic simulation. Key changes: `constructor(roundsToWin, playerChar)` picks the fighters' identities; `tick()`'s phase switch was split into `tickIntro` / `tickKO` / `tickRoundEnd`; per-state behavior now dispatches through a `stateStep` table instead of a long if-chain; `edge()` replaces inline button-rise checks; `UNBLOCKABLE_STATES` keeps the block test off the hot path; `snapshot(who)` supports both perspectives for self-play training. |
| `src/game/game.ts` | M | Match orchestrator. Passes `cfg.playerChar` into the engine; replaces the long if-chain in `buildPlayerCmd()` with a declarative `KEY_CMD` table plus a `MERGE_FLAGS` list for gamepad merging; keeps the `debugDrawState()` test hook the size-consistency suite uses. |

---

## Group 4 — The Arbiter's mind: AI + learning

**What changed:** the AI's decision execution was reorganized into **recipe
tables** grouped by decision kind, the kernel bridge's `choose()` was split into
its experience and plain paths, and brain loading was hardened against corrupt
`localStorage` data. The four files are one runtime pipeline — `ai.ts` calls
`kernelClient.choose(..., brain)`, `brain` supplies the blend, `trainer.ts`
instantiates two `ArbiterAI`s over one brain — so they migrate together.

| File | Status | Comment |
|---|---|---|
| `src/game/ai.ts` | M (471 lines) | The profile → describe → decide → execute pipeline. The ~60 decision choices are now expressed as `Recipe` functions over a `PlanCtx` (facing-relative direction presets), grouped into `NEUTRAL_PLANS` / `OFFENSE_PLANS` / `PUNISH_PLANS` / `ANTIAIR_PLANS` / `WAKEUP_PLANS` / `JUGGLE_PLANS`; `classOf()` now reads from a `CLASS_BY_MOVE` lookup table. Frame counts inside the recipes are asserted by E2E — do not tune them casually. |
| `src/game/kernelClient.ts` | M | WASM bridge. `choose()` was decomposed into `chooseByExperience()` (brain re-ranks the kernel's distribution, blended argmax becomes the choice and confidence) and `chooseFromDistribution()` (plain argmax with fuzzy result→option mapping); supporting types (`KernelEnvelope`, `ODKernel`, `ascii()`) narrowed to module scope. |
| `src/game/brain.ts` | M | Host-side port of the kernel's `odk_learn.c`. Extracts `sanitizeEntry()` so `load()` coerces every persisted field to safe non-negative numbers (drops malformed entries instead of poisoning stats), and reads saves as `unknown` before validation. `LOGIT_SCALE` and report types are now private. |
| `src/game/trainer.ts` | M | Headless self-play trainer and A/B evaluator. Only change: `EvalResult` became module-private (it was never consumed outside). |

---

## Group 5 — Presentation layer: renderer + asset loader

**What changed:** the Canvas renderer was optimized for the 60 fps budget and its
pose resolution was table-driven, while the asset loader's manifest types were
made module-private. The pair is a strict producer/consumer couple: `render.ts`
never touches an image except through the `Maps` that `assets.ts` builds from
`manifest.json` — which is why the manifest itself lives in Group 2 and must not
be separated from it.

| File | Status | Comment |
|---|---|---|
| `src/game/render.ts` | M (400 lines) | Canvas 2D renderer. Perf work: the vignette gradient is created once and cached, announce text ("FIGHT", "K.O.") is pre-rendered to an offscreen canvas instead of stroking every frame, `clearRect` is skipped when an opaque stage already covers the frame, and the painter's-order sort no longer allocates. Structural work: static pose selection moved into a `STATE_POSES` table, with explicit branches for the animated states (walk cycle, jump, blockstun/hitstun guard height, attack startup vs. active frames). |
| `src/game/assets.ts` | M | Manifest loader and sprite registry. Only change: `PoseEntry`, `AssetEntry`, `Manifest`, and `loadManifest()` are no longer exported — consumers only need the returned `Assets` object. Behavior identical. |

---

## Group 6 — Build, lint, analysis & packaging config

**What changed:** project metadata and every quality gate were retargeted at the
trimmed-down tree: Prisma scripts and dependencies dropped from `package.json`,
TypeScript's `include` narrowed from `**/*` to `src`/`e2e`/`scripts` (with the
former template directories excluded), ESLint's ignore list extended, a static-
analysis harness added, a release packager added, and the GitHub Actions workflows
deleted. These files collectively define *what gets compiled, linted, tested, and
shipped* — they are one configuration surface.

| File | Status | Comment |
|---|---|---|
| `package.json` | M | Scripts: `test` now runs Playwright; `dev`/`start` tee into log files; four `db:*` Prisma scripts removed. Dependencies: `@prisma/client` and `prisma` removed. ⚠ The package `name` regressed from `arbiter-dojo` to the template value `nextjs_tailwind_shadcn_ts` — likely unintentional, worth restoring before commit. |
| `bun.lock` | M | Lockfile regenerated to match the Prisma removal; must be committed with `package.json` or installs drift. |
| `tsconfig.json` | M | `include` narrowed from `**/*.ts(x)` to `src`, `e2e`, `scripts` (+ Next's generated types); `exclude` now lists the former template directories so they can never re-enter the program. |
| `eslint.config.mjs` | M | Ignore list extended with `arbiter-dojo/**`, `repos/**`, `omnidecide-wasm-1.0.0/**` — sibling checkouts that must not be linted as part of this project. |
| `scripts/omnicheck-scan.sh` | ?? (new) | Harness for the `oc` static analyzer: copies `src`/`e2e`/`scripts` into a temp root with a rewritten tsconfig so `@/` path aliases resolve (the analyzer otherwise stops at the analysis root and reports ~13 false findings). |
| `scripts/rebuild-zip.py` | ?? (new) | Rebuilds `download/arbiter-dojo.zip` from the live tree. Its exclusion list (`prisma`, `db`, `tests`, `examples`, `.zscripts`, `Caddyfile`, …) is the packaged mirror of the deletions in Groups 7–9 — the same cleanup, expressed for distribution instead of git. |
| `.github/workflows/ci.yml` | D | Lint/build workflow removed. ⚠ Losing CI means nothing gates future commits — confirm this is deliberate. |
| `.github/workflows/e2e.yml` | D | Playwright workflow removed (same caveat). |
| `.github/workflows/fallow.yml` | D | Static-analysis workflow removed (same caveat; `omnicheck-scan.sh` is the local successor). |

---

## Group 7 — shadcn/ui component-library removal

**What changed:** the entire shadcn/ui layer was deleted — the app never imported
it once the screens moved to plain Tailwind. The 48 primitives are not 48
independent deletions: they all import the `cn()` class-merge helper from
`src/lib/utils.ts`, are configured by `components.json`, and pull in the two
shared hooks. That import web is the programmatic relationship holding this group
together; removing any subset would leave dangling imports behind.

| File(s) | Status | Comment |
|---|---|---|
| `src/components/ui/*.tsx` (48 files) | D | Radix-based primitives (button, dialog, dropdown, toast, table, …). Zero imports from `src/app` or `src/game` — verified by grep before deletion. |
| `components.json` | D | shadcn/ui CLI configuration (aliases, style, rsc). Meaningless without the components. |
| `src/lib/utils.ts` | D | The `cn()` helper (`clsx` + `tailwind-merge`) that every primitive above imported; now unreferenced. |
| `src/hooks/use-toast.ts` | D | Toast state manager consumed only by the deleted toast primitives. |
| `src/hooks/use-mobile.ts` | D | `useIsMobile` breakpoint hook consumed only by the deleted sidebar primitive. |

⚠ Follow-up: `package.json` still declares the Radix UI, `framer-motion`,
`react-hook-form`, `zod`, and related dependencies these components needed.
Nothing imports them anymore — pruning is a safe, separate cleanup commit.

---

## Group 8 — Database & API removal

**What changed:** the application's server-side data layer was removed whole. The
four files are a single vertical slice — schema → database file → client singleton
→ the only API route — and `package.json`'s Prisma scripts/deps (Group 6) are the
fifth face of the same removal, which is why those two groups must land together.

| File | Status | Comment |
|---|---|---|
| `prisma/schema.prisma` | D | Data model definition; the source `prisma generate` compiled its client from. |
| `db/custom.db` | D | The local SQLite database file the schema materialized into. |
| `src/lib/db.ts` | D | PrismaClient singleton (dev-mode global caching) imported by server code. |
| `src/app/api/route.ts` | D | The project's only API endpoint (a hello-world `GET`). The game is entirely client-side; no caller remains. |

---

## Group 9 — Legacy scripts & template-residue removal

**What changed:** 38 files of superseded tooling and unrelated scaffold were
deleted. They cluster into five sub-families, each with a documented successor —
use that mapping if anything here ever needs to be recovered from git history.

| Sub-family | Files | Comment / successor |
|---|---|---|
| Sprite calibration & slicing | `scripts/analyze_sprites.py`, `calibrate_sprites.py`, `apply_calibration.py`, `kaito_rulers.py`, `vx9_rulers.py`, `vx9_core.py`, `slice_assets.py`, `scale_vx9_manifest.py`, `stack_contacts.py` | One-off art pipeline used to produce the original PNG poses and manifest `draw_h` values. Superseded by the Group 2 WebP tooling; the calibrated manifest itself already ships in `public/game/assets/manifest.json`. |
| Capture & input debugging | `scripts/capture_fight.ts`, `capture_states.ts`, `debug_pad.ts`, `verify_six_buttons.ts` | Ad-hoc screenshot/pad scripts from before the E2E suite existed. Superseded by `e2e/*` and `scripts/visual_check.mjs` (Group 1). |
| Training & brain export | `scripts/train_eval.ts`, `export_brain_seed.ts` | Standalone training/evaluation runners. Superseded by the in-app `Trainer.evaluate()` and `brain.save()` path (Group 4), which the Match Setup screen and `window.__evalBrain` expose. |
| Proposal / document generation | `scripts/gamefoundry/*` (9 files incl. `throughput.png`), `scripts/proposal_content_part{1,2,3}.js`, `gen_proposals.js`, `postprocess_docx.py` | Unrelated to the game — a document-assembly harness that happened to live in this repo. No successor; delete with confidence. |
| Template & infra residue | `.zscripts/database-runtime-build.sh`, `.zscripts/python-runtime-build.sh`, `tests/database-runtime-build.sh`, `tests/python-runtime-build.sh`, `tests/python-runtime-container.sh`, `examples/websocket/{frontend,server,shims}.{ts,tsx}`, `Caddyfile` | Original template's runtime-build harness, WebSocket demo, and deploy config. None are referenced by `package.json` scripts or the app; the same list appears as exclusions in `rebuild-zip.py` (Group 6). |

---

## Group 10 — Documentation sync

| File | Status | Comment |
|---|---|---|
| `README.md` | M | Rewritten to describe the post-refactor reality: screen flow now documented as *boot → title → select → fight*, `trainer.evaluate()` replaces the deleted `train_eval.ts` in the brain diagram, the shipped-brain visit count corrected to 15,797 (matches `public/game/brain-seed.json` exactly — verified), and the project-structure tree drops `components/ui` and `lib`. Describes Groups 1–5, so commit it **after** them. |

---

## Cross-group dependencies (read before staging)

```
Group 1 (screens)  ──hardcodes──▶  Group 2 (.webp URLs in 4 screens)
Group 1 (e2e)      ──asserts────▶  Group 1 (exact UI strings)  [intra-group]
Group 2 (manifest) ──consumed by▶  Group 5 (assets.ts loader)
Group 5 (render)   ──draws─────▶  Group 2 (pose/ui/vfx images)
Group 3 (engine)   ──driven by─▶  Group 4 (ai.ts snapshot/events)
Group 6 (package)  ──mirrors───▶  Groups 7, 8, 9 (removed deps/scripts)
Group 6 (rebuild-zip exclusions) ─ mirrors ─▶ Groups 7, 8, 9
Group 10 (README)  ──documents─▶  Groups 1–5
```

## Suggested commit order

Ordered so that each step's dependencies are already in place (note: this order
is derived from the import/reference graph above — run `bunx tsc --noEmit` and
`bun run lint` after each step to confirm):

1. **Group 3** — simulation core (foundation; nothing depends on it being last)
2. **Group 4** — AI + learning (consumes Group 3)
3. **Group 2** — WebP assets + manifest (loader and renderer need the files)
4. **Group 5** — renderer + asset loader (pairs with Group 2's manifest)
5. **Group 1** — screens, hooks, and their E2E assertions (needs 2–5 live)
6. **Group 6** — build/lint/analysis config (land after code so CI never sees a
   broken intermediate state; decide on the CI-workflow deletion here)
7. **Groups 7, 8, 9** — removals (independent; any order, ideally one commit each)
8. **Group 10** — README (documents the final state)
