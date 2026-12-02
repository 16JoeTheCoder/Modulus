# Spec 06 — Mobile Landscape Contract, Realistic Speed Feel & Automated Truth Gates

## 1. Realistic Speed Feel Without Fisheye (`src/plugins/fx-renderer/index.ts`)
- **Chase Cam:** `followHeight = 1.65 + 0.12 * speedNorm` (m), `followDist = 4.6 + 0.55 * speedNorm` (m), `desiredLook.y = pos.y + 1.08`.
- **Aspect-Clamped `vFOV`:** `54 * clamp(1.80 / aspect, 0.80, 1.0) + 5 * speedNorm` (`54°->59°` on 16:9 desktop; `43°->48°` vFOV / `~90°->96°` hFOV on 20:9 mobile).
- **Velocity Cues:** High-speed micro-shake `>110 km/h` (`amp = 0.004m * speedNorm^2`, disabled in Reduced Motion); trackside cadence at `50m` brake boards / `25m` posts on F1 and `12m` poles on Touge; mobile `cameraFar <= 1800m`.

## 2. Mobile Landscape Driving HUD & Controls (`667×375` & `844×390`, `max-height: 500px`)
- **DOM `setPointerCapture`:** Delete viewport-% canvas touch zones (fixes `BRK`-in-`GAS` showstopper). Bind `pointercancel`, `window.blur`, and `visibilitychange` to immediately zero all active touch axes.
- **Controls:** Split L/R Pads (`96×84px` at `>=740px`; `84×78px` at `<740px`) + Left-Thumb Analog Slider (`±72px`) + Left/Right Flip in Phase 1 (Virtual Steering Wheel + assist-tagged Auto-Gas added in Phase 2); Brake `0.35 -> 1.0` over `48px` slide-up; Gas `0.55 -> 1.0`; route touch through `DeterministicInputShaper`; hide Shift pads when `AUTO`; input-aware `drivePrompt` (`HOLD GAS TO LAUNCH` / `HOLD BRK TO REVERSE`, guarded by `!telemetry.aiEnabled`).
- **Zero-Overlap Zones (`safe-left`/`safe-right` applied everywhere):**
  - Top Ribbon (`36px`): `[⏸]` pause drawer (houses AI, Sync, Lab, Mute, Settings) + 1-line timing pill; `[Cam]` `[Reset]` right.
  - Center-Bottom (`204×56px` at `>=740px`; `184×52px` with `72×88px` BRK / `80×108px` GAS at `<740px`): RPM LED + Gear + Speed + Grip bar + 1-slot fault chip (`24px`, `6px` above), guaranteeing `>=55px` clearance per side on `667×375` and `>=125px` on `844×390`.
  - **On `COOKED BEYOND REPAIR`:** Auto-hide pedals and show centered `340×148px` Mechanic Card (cause + 44px `[RESET CAR]` and `[FIX WEAK PART]` CTAs).
- **Mobile Lab & Showroom:** Single `40px` top bar, `48px` left vertical icon rail + mutually exclusive `296px`/`300px` edge drawers, `>=44px` touch targets, delete `CarPreview.tsx` (single WebGL Studio Turntable), `MAX_SUBSTEPS_PER_FRAME = 4`, landscape manifest + portrait rotate gate, `sw.js` Vite+WASM precache, `AudioContext` suspend + `'interrupted'` handling.

## 3. Non-Hallucinatable Automated Truth Gates
- **`npm run verify:phase1` (Vitest `--pool=threads` + Playwright concurrent, `<35s` local / `<60s` CI, exits non-zero on any failure):**
  1. `vitest run tests/sim-truth.spec.ts` — 1D Micro-Bench vs 120Hz Rapier across all 5 Hero OE cars (`|simVmax - benchVmax| <= 3%`, `0-100` `±0.25s`, locked clutch `<15 RPM`, 0 stock thermal overloads, 0 NaNs, monotonic +HP/-mass improvement).
  2. `vitest run tests/damage-cooked.spec.ts` — Monotonic `damageZones` -> measurable limp -> `COOKED BEYOND REPAIR`, normal-impulse wall-scrape filter passes, `<=3` pooled debris, 0 barrier tunneling.
  3. `vitest run tests/ai-pilot-maps.spec.ts` — **25/25 clean valid AI laps** (`5 maps × 5 Hero OE cars`, 0 stuck/wall_skip/COOKED; 90s S1–S2 slice on Eifel in fast CI, full lap nightly).
  4. `playwright test tests/mobile-landscape.spec.ts` (`844×390` & `667×375`) — **0** overlapping interactive bounding boxes across all screens + driving + `COOKED` card, `>=40px` touch targets, Single-WebGL flat geometry count after 10 Showroom swaps, `WEBGL_lose_context` recovery banner with 0 `pageerror`s, non-blank offline PWA reload, `<18` car DC / `<=65` Chase scene DC / `<=68` Cockpit scene DC, `highlightedModule` cleared on exit.
- **`npm run verify:phase2`:** Runs `verify:phase1` + `catalog-33-truth.spec.ts` (33 cars `±3%` & 0 stock overheat) + `dag-and-morphs.spec.ts` + `oracle-trainer-smoke.spec.ts` (`--gens=2 --pop=4` & `geometryHash` fallback) + `vram-35-swaps.spec.ts` (`<35MB` VRAM).
