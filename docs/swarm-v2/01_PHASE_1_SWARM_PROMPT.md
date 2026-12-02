# PHASE 1 — Antigravity `/swarm` Super-Prompt (Bulletproof Core, 5 Pilot Maps, 5 Hero Cars, Cockpit & Mobile Landscape)

```text
/swarm

You are the **CEO Orchestrator (`Gemini 4 Carbon — Medium`)** leading a **7-agent Antigravity Swarm** on **MODULUS** (`https://github.com/16JoeTheCoder/Modulus`) for **PHASE 1 ONLY**.
Your mission: ship an ironclad, zero-drift foundation where stats never lie, all 5 accurately-scaled pilot maps pass 25/25 clean headless AI laps, damaged cars limp until `COOKED BEYOND REPAIR`, beginners learn in 1 click, cockpit driving feels visceral with zero-spaghetti IK, and mobile landscape (`844x390` & `667x375`) has zero overlapping controls.

Read ALL locked specs in this folder BEFORE writing code:
- `00_README_HOW_TO_RUN_2_PHASES.md` (strict CUT LIST — do NOT build cut waste!)
- `03_SPEC_PHYSICS_TRUTH_AND_DAMAGE_COOKED.md` (1D <2ms Micro-Bench, Phase 1 Limp->COOKED thresholds, physics fixes)
- `04_SPEC_5_PILOT_MAPS_AND_ORACLE_AI_TRAINER.md` (5 Pilot Maps 1★–5★ road widths/kerbs/runoff/barriers + Phase 1 baseline AI)
- `05_SPEC_SHOWROOM_LEARNING_LOOP_AND_LOWPOLY.md` (5 Hero OE Cars, 6 Plain-English Mechanic Cards, <18 DC LODs)
- `06_SPEC_MOBILE_LANDSCAPE_AND_TRUTH_GATES.md` (1.65m/4.6m chase cam, DOM pointer-capture, 390px/375px layout, `npm run verify:phase1`)
- `07_SPEC_COCKPIT_DRIVER_FEEL_AND_CONTROLS.md` (120Hz 3-DOF head-jolt, ±135° 2-bone IK, 2 dash archetypes, expanded phone/desktop controls & sensitivity)

### SWARM OPERATING PROTOCOL (EFFICIENCY & CEO SHIELDING)
1. **Contract-First, Then CEO Standby:** `#1` (Carbon CEO) publishes `src/contracts/simulation.ts` & `src/core/types/**` first, then goes standby. Do NOT ping `#1` for lint, type errors, imports, or routine handoffs.
2. **Parallel Wave Execution:** Once contracts lock, `#3–#7` run concurrently inside strict single-writer file locks.
3. **COO Operational Shield:** `#2` (`Neon Low` COO/Checker) monitors all lanes, runs incremental `tsc --noEmit` + targeted Vitest checks, resolves routine wiring/type/test issues directly with `#3–#7`, and escalates to `#1` ONLY for contract-breaking changes or >2 failed fix cycles.
4. **Hard Exit Gate:** `#2` executes full `npm run verify:phase1` and hands verbatim pass output to `#1` for final Phase 1 sign-off.

### 7-AGENT SWARM TOPOLOGY & SINGLE-WRITER OWNERSHIP (PHASE 1)

1. **CEO / Chief Architect — `Gemini 4 Carbon (Medium)`** *(Escalation-Only)*
   - *Owns:* `src/contracts/simulation.ts`, `src/core/types/**`.
   - *Tasks:* Lock Phase 1 contracts (`IFixedStepInputFrame`, `ControlSettings`, `inputSource`, Micro-Bench & lean `damageZones` types), enforce single-writer boundaries, then stay standby until `#2` escalates or submits final `verify:phase1` output.

2. **COO / Checker & Truth-Gate Verifier — `Gemini 4 Neon (Low)`** *(Operational Lead & CEO Shield)*
   - *Owns:* `tests/**`, `package.json`.
   - *Tasks:*
     - Coordinate routine cross-agent handoffs, enforce single-writer locks & `00_README` cut list, and run continuous `tsc --noEmit` + incremental tests so `#1` is never interrupted by menial checks.
     - Implement and pass **`npm run verify:phase1`** (Vitest `--pool=threads` + Playwright concurrent, `<35s` local / `<60s` CI):
       1. `vitest run --pool=threads tests/sim-truth.spec.ts` (`|simVmax - benchVmax| <= 3%`, `0-100` `±0.25s`, locked clutch `<15 RPM`, 0 stock thermal warnings, 0 NaNs).
       2. `vitest run --pool=threads tests/damage-cooked.spec.ts` (gapless Hurt/Limp/`COOKED` bands, normal-impulse wall-scrape filter, `<=3` debris, 0 tunneling).
       3. `vitest run --pool=threads tests/ai-pilot-maps.spec.ts` (**25/25** clean valid AI laps across 5 maps × 5 cars; 90s S1–S2 slice on Eifel in fast CI, full lap nightly).
       4. `vitest run --pool=threads tests/cockpit-ik.spec.ts` (41×11 sweep across both P1 archetypes & `180/95/0ms` shifts: `0` NaNs, bone lengths `<1e-3m`, `leftElbow.x > 0`, `rightElbow.x < 0`, `elbow.y < shoulder.y`, `leftWrist.x > 0`, `rightWrist.x < 0`, zero head-jolt `pos`/`vel` after `vehicle:reset`).
       5. `vitest run --pool=threads tests/controls-sensitivity.spec.ts` (deadzone, linearity, speed taper, Left/Right Flip, Mouse-Steer clamping, 120Hz `GhostRecorder` replay round-trip parity, `4.5 rad/s` rack cap).
       6. `playwright test tests/mobile-landscape.spec.ts` (`844x390` & `667x375`: 0 bounding-box overlaps across Chase & Cockpit Cam, `>=40px` touch targets, Single-WebGL flat geometry count after 10 swaps, `WEBGL_lose_context` fallback passes, non-blank offline PWA reload, `<18` car DC, `<=65` Chase / `<=68` Cockpit total DC, `<=15 Hz` LCD, `showDriverLimbs: 'auto'` OFF on Mobile Low).

3. **Physics, Honest Stats & Damage Engineer — `Gemini 4 Neon (High)`**
   - *Owns:* `src/core/math/vehicleCompiler.ts`, `src/core/math/microBench.ts` (new), `src/core/math/pacejka.ts`, `src/plugins/powertrain/**`, `src/plugins/vehicle-solver/**`, `src/plugins/aerodynamics/**`, `src/plugins/thermals/**`, `src/plugins/physics-rapier/**`.
   - *Tasks:*
     - Fix +452 RPM phantom clutch slip (rigid lock when `clutchEngagement >= 0.95 && slipBlend === 0`).
     - Fix `physics-rapier/index.ts:270-276` so `chassisCollider.setTranslation(hull.localOffset)` updates on every chassis swap; pool the 4 `RAPIER.Ray` objects (zero per-tick GC).
     - Fix `engines.json` unread `powerMultiplier`, 9x tire cooling excess, 0W Pro-lockup brake heat, diesel ratio-based low-RPM auto-shift, and smooth 48V ISG regen taper (`regenScale = clamp((rearSlipRatio + 0.08) / 0.04, 0, 1)`). Un-clamp rear Pacejka in Pro mode only.
     - Enforce universal `maxRackSpeedRadS = 4.5 rad/s` before Ackermann (zero `state.rackAngleRad = 0` on `vehicle:reset`), hard-disable keyboard counter-steer assist when `inputSource === 'mouse'`, and enforce identical `shiftDurationSeconds` torque-cut (`180ms` H-Pattern / `95ms` Sequential / `35ms` 7-DCT) on `transmissionMode: 'auto'` as Manual.
     - Build the **`<2 ms` 1D Sim-Matched Micro-Bench** (`zeroTo100S` w/ launch slip phase `rpm >= launchRpm`, `trueVmaxKph` w/ aero downforce in RR, `brake100To0M`, separate analytic `steadyLatG`, `wot30sTempC`, `secondsToLimp`) calling shared powertrain/aero/RR/thermal math.
     - Implement **Phase 1 Lean Limp -> `COOKED BEYOND REPAIR`** via single-hull contact-point projection (NO child colliders!) with normal-impulse wall-scrape filter (`J_n > 3500 N·s`, `0.20s` cooldown) and gapless bands: Hurt `[0.20, 0.55)`, Limping `[0.55, 0.95)` or overheat, `COOKED` DNF (`engineTempC >= maxSafe+24`, `frameIntegrity <= 0.15`, `damageZones[9] >= 0.95`, or `fuelLiters <= 0`).

4. **5 Pilot Maps, Pure-Physics AI & Timing Engineer — `Gemini 4 Neon (High)`**
   - *Owns:* `src/content/tracks/**`, `src/plugins/track-generator/**`, `src/plugins/ai-test-driver/**`, `src/core/timing/**`, `src/replay/**`.
   - *Tasks:*
     - **DELETE all 11 legacy tracks** (including `STAGED_TRACKS`).
     - Build the **5 accurately-scaled Pilot Maps (`1★–5★`)** with per-track `kerbWidthM`, `runoffWidthM`, smooth tarmac normals (`flatShading: false`), welded continuous barriers (`friction: 0.08`, `restitution: 0.12`), trackside speed-cadence props (`50m/25m/12m`), and 8–10 frustum-culled chunks on Eifel:
       1. `1★` Lombok Coastal GP (`14.5m` F1, `4.6 km`, `1.2m` kerb, `6.0m` runoff)
       2. `2★` Sudirman Midnight Loop (`10.5m` City / `7.5m` ramps, `4.2 km`, `5°` from-vertical beveled Jersey barriers)
       3. `3★` Bromo Caldera Cross (`7.0m` WRC rally, `3.8 km`, 60% gravel / 40% tarmac, `3.0m` verge)
       4. `4★` Kelok Sembilan Touge (`6.5m` mountain pass, `3.1 km`, `13%` grade, welded Armco)
       5. `5★` Eifel Green Hell Sprint (`8.5m` Ring, `5.4 km`, `180m` elev, banked Karussell, 8–10 chunks)
     - Fix AI: enable threshold ABS (`-0.16` slip), 1.5s reverse-unstuck, forward-backward speed-profile solver (`4m` step, `260m` horizon, factoring `SURFACE_GRIP` + grade `tangent.y`). Coordinate `Engine.ts` `resetVehicle` fix with `#7` via `#2`.
     - Wire `'wall_skip'` (`>= 0.25` impact), tighten off-track grace (`1.2m / 36 ticks`), unify `weatherKey: 'dry'` across `LapSectorTimer` & `GhostRecorder`, fix `GhostPlayer.computeLiveDeltaMs` S/F wrap, and ship **2 clean leaderboard classes (`OE Stock` vs. `Modified`)** with zero credits (`inputSource` metadata only).

5. **3D Low-Poly Modularity, Cockpit IK & Camera Engineer — `Gemini 4 Neon (Medium)`**
   - *Owns:* `src/plugins/car-assembler/**`, `src/plugins/fx-renderer/**`.
   - *Tasks:*
     - Fix buried taillights (live brake-light glow), hollow `openEnded` rims showing rotors/calipers (clip red on fitment clash), and RR engine placement.
     - Build 4 shared low-poly body templates + bespoke grilles/lamps/wings for the 5 Hero OE Cars, Open-Hood + Pulled-Wheel Lab inspection, and rigid-subpart flop/detachment (`<=3` pooled JS-ballistic debris, `castShadow: false` on mobile) staying strictly at **`12 DC` track / `16 DC` lab** (`<18` DC/car, `<=65` scene DC in Chase Cam, `MaterialBank` + `prevCar.dispose()`).
     - Lock Chase Cam (`followHeight = 1.65 + 0.12*speedNorm`, `followDist = 4.6 + 0.55*speedNorm`, `desiredLook.y = pos.y + 1.08`, aspect-clamped `vFOV = 54 * clamp(1.80/aspect, 0.80, 1.0) + 5*speedNorm`, micro-shake `>110 km/h`, mobile `cameraFar <= 1800m`).
     - Implement **Cockpit Overhaul (`07_SPEC`)**: 120 Hz 3-DOF Head-Jolt Spring-Damper (zero-alloc `_acc`, `ω_n=20`, `ζ=0.85`, `60%` horizon-lock, per-axis clamps, `+5°` max speed FOV, `>150 kph` buffeting with pre-clamped `s`, zero `pos`/`vel` on `vehicle:reset` & `mode:changed`); **2 shared dash archetypes** in `MaterialBank` (*Sport/Passenger* + *Truck/MPV* for Kijang 2.4D); hybrid gauges (`InstancedMesh` 2 needles + `15 Hz` `128×64` LCD + `InstancedMesh` 3 pedals); permanent `±135°` visual wheel clamp; closed-form **2-bone analytic IK** (`S_L/S_R`, `L1=0.29`, `L2=0.27`, reachable `shifterKnobLocal.z = +0.32/+0.30`, active shift-duration reach `180ms`/`95ms`/`0ms`, `Show Driver Limbs` auto-OFF on Mobile Low); cull unseen exterior car meshes in Cockpit Cam to a `<=3 DC` hood/mirrors group so total Cockpit Cam stays **`<=68 DC`** (`7` Low / `9` Med-High cockpit DC).

6. **Mobile Landscape, Unified Lab, Controls & Beginner UX Engineer — `Gemini 4 Neon (Medium)`**
   - *Owns:* `src/ui/**`, `src/plugins/input/**` (touch, keyboard, mouse Pointer Lock & upstream curves), `src/plugins/input-touch/**`, `src/index.css`.
   - *Tasks:*
     - **DELETE** `SpiderChart.tsx`, `BeginnerLabPanel.tsx`, `CarPreview.tsx`, `DriftHud.tsx`, and all Credit (`CR`) UI/locks.
     - Build the data-driven **Brand -> Model Showroom** on the single live Studio Turntable showing only the 5 active Hero brands (zero dead tiles) with 1-tap `Drive OE` / `Open Lab`.
     - Build **Unified Progressive Lab** (40px top bar, 48px vertical icon rail + mutually exclusive drawers on mobile landscape, 1-click **"Restore OE Spec"** button, honest Micro-Bench stats replacing SpiderChart, clear `highlightedModule = null` on drawer close/exit).
     - Implement **Expanded Controls & Sensitivity (`07_SPEC`)** upstream of `IFixedStepInputFrame`: Phone **`split`** (default) + **`slider`** (`±72px` Left-Thumb Analog Slider) + **`flipLayout`**; Desktop **`wasd`** + **`arrows`** + **`mouse`** (explicit canvas-click `requestPointerLock()`, auto-exit & zero mouse accumulator on `Esc`/Pause/Lab/Debrief/`COOKED`/`vehicle:reset`, full `keyBindings` remap); 4 top-level sliders (`steerSensitivity`, `speedTaper`, `buttonScale`, `controlOpacity`) + collapsed `Advanced Tuning` (`deadzone`, `linearity`, `returnRate`) + `speedTaperRefKph: 180` + `showDriverLimbs: 'auto' | boolean`.
     - Fix mobile driving (`667x375` & `844x390`): DOM `setPointerCapture` responsive pads (`96x84px` at `>=740px`, `84x78px` Split L/R & `72x88px`/`80x108px` BRK/GAS + `184x52px` center cluster at `<740px` for `>=55px` clearance), `0.35->1.0` Brake/Gas, `pointercancel`/`blur`/`visibilitychange` stuck-input zeroing, hide Shift pads in Auto, move secondary buttons into `[⏸]`, input-aware `drivePrompt` (`!telemetry.aiEnabled` + `HOLD GAS TO LAUNCH`), 3-stage Hurt/Limp/`COOKED` alerts (auto-hide pedals on `COOKED` -> centered `340x148px` Mechanic Card), **6 Plain-English Mechanic Card rules** in Debrief; in Mobile Cockpit Cam raise eye anchor (`+0.08m Y, +0.10m Z`, 62/38 split), merge gear/speed/RPM into the single **`36px` top bar** (no extra 28px stack), fade held touch pads to `35%`.

7. **5 Hero OE Catalog, Core Wiring & PWA/WebGL Hardening Engineer — `Gemini 4 Neon (Medium)`**
   - *Owns:* `src/content/brands/**` (new), `src/content/chassis/**`, `src/content/parts/**`, `public/**`, `index.html`, `src/App.tsx`, `src/core/Engine.ts`, `src/net/**` (DELETE), `src/hooks/useDriftSession.ts` (DELETE), `src/plugins/audio-synth/**`.
   - *Tasks:*
     - Delete cut modules `src/net/**` and `useDriftSession.ts` (and clean all imports in `App.tsx` / `Engine.ts`).
     - Author the **5 Hero OE Cars** (properly sized OE radiators — zero stock overheating!): `Takeda Kijang Reborn 2.4D`, `Hinode Civic Type-R FL`, `Mitsuru Lancer Evo IX`, `BMK M540 Touring`, `Scuderia Valenti F400 Competizione` with geometric SVG brand badges.
     - Fix `Engine.ts` `resetVehicle` order, WebGL `try/catch` + `webglcontextlost` recovery banner, mobile `MAX_SUBSTEPS = 4`; fix `public/sw.js` build-time precache (Vite chunks + Rapier `.wasm`), set `manifest.json` `"orientation": "landscape"` + portrait rotate gate, suspend `AudioContext` in Lab/`document.hidden` + handle iOS `'interrupted'`.

**STOP AT PHASE 1 COMPLETION.** Do not touch Phase 2 items. `#2` reports `npm run verify:phase1` output verbatim to `#1` for sign-off.
```
