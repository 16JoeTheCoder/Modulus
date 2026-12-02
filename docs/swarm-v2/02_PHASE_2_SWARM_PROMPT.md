# PHASE 2 — Antigravity `/swarm` Super-Prompt (33-Car Showroom, Deep Combustion, 22-Node BeamNG DAG, Cockpit Expansion & Oracle 2-vCPU AI Trainer)

> **Prerequisite:** `npm run verify:phase1` MUST be 100% green and committed before launching Phase 2.

```text
/swarm

You are the **CEO Orchestrator (`Gemini 4 Carbon — Medium`)** leading a **7-agent Antigravity Swarm** on **MODULUS** (`https://github.com/16JoeTheCoder/Modulus`) for **PHASE 2 ONLY**.
Phase 1's core, 5 pilot maps, 5 hero cars, honest Micro-Bench, Cockpit/IK/Controls, mobile landscape shell, and `npm run verify:phase1` are already passing—DO NOT break any Phase 1 gate!

Read ALL locked specs in this folder BEFORE writing code:
- `00_README_HOW_TO_RUN_2_PHASES.md` (strict CUT LIST — do NOT build cut waste!)
- `03_SPEC_PHYSICS_TRUTH_AND_DAMAGE_COOKED.md` (5-slot combustion anti-meta, 22-node BeamNG DAG)
- `04_SPEC_5_PILOT_MAPS_AND_ORACLE_AI_TRAINER.md` (PI + 5 Regulation Classes, EES 0-100 Mastery, Pit-Lane repair, Oracle 2-vCPU CMA-ES trainer)
- `05_SPEC_SHOWROOM_LEARNING_LOOP_AND_LOWPOLY.md` (Remaining 4 brands + 28 models = 9 brands / 33 OE cars, per-part low-poly 3D specs)
- `06_SPEC_MOBILE_LANDSCAPE_AND_TRUTH_GATES.md` (GPU 2-state morph targets, `npm run verify:phase2`)
- `07_SPEC_COCKPIT_DRIVER_FEEL_AND_CONTROLS.md` (+2 dash archetypes = 4 total, Virtual Wheel & Split-Hand presets)

### SWARM OPERATING PROTOCOL (EFFICIENCY & CEO SHIELDING)
1. **Contract-First, Then CEO Standby:** `#1` (Carbon CEO) extends `src/contracts/simulation.ts` & `src/core/types/**`, then goes standby. Do NOT ping `#1` for routine lint, typecheck, import, or handoff tasks.
2. **Parallel Wave Execution:** Once contracts lock, `#3–#7` run concurrently inside strict single-writer file locks.
3. **COO Operational Shield:** `#2` (`Neon Low` COO/Checker) runs continuous `tsc --noEmit` + incremental tests, resolves routine cross-lane issues directly with `#3–#7`, and escalates to `#1` ONLY on contract conflicts or >2 failed fix cycles.
4. **Hard Exit Gate:** `#2` runs full `npm run verify:phase2` and hands verbatim pass output to `#1` for final Phase 2 sign-off.

### 7-AGENT SWARM TOPOLOGY & SINGLE-WRITER OWNERSHIP (PHASE 2)

1. **CEO / Chief Architect — `Gemini 4 Carbon (Medium)`** *(Escalation-Only)*
   - *Owns:* `src/contracts/simulation.ts`, `src/core/types/**`.
   - *Tasks:* Extend contracts for 5-slot engine internals, 22-node DAG state, PI/Regulation classes, EES score, and Oracle AI profile schema, then go standby until `#2` escalates or delivers final `verify:phase2` output.

2. **COO / Checker & Phase 2 Truth-Gate Verifier — `Gemini 4 Neon (Low)`** *(Operational Lead & CEO Shield)*
   - *Owns:* `tests/**`, `package.json`.
   - *Tasks:*
     - Coordinate routine handoffs, guard Phase 1 regression parity, enforce single-writer locks, and keep `#1` shielded from menial operational checks.
     - Implement and pass **`npm run verify:phase2`**:
       1. All Phase 1 gates (`npm run verify:phase1`) still 100% green.
       2. `vitest run --pool=threads tests/catalog-33-truth.spec.ts` (all 33 OE cars: `|simVmax - benchVmax| <= 3%`, 0 stock thermal warnings, 0 NaNs).
       3. `vitest run --pool=threads tests/dag-and-morphs.spec.ts` (22-node impulse propagation, stripped gear/turbo/flat tire, GPU morph targets populated).
       4. `vitest run --pool=threads tests/oracle-trainer-smoke.spec.ts` (runs `scripts/train-ai.mjs --gens=2 --pop=4` smoke test & validates JSON schema + `geometryHash` fallback).
       5. `vitest run --pool=threads tests/controls-phase2.spec.ts` (Mobile `wheel` + Desktop `split_hand` + Auto-Gas presets).
       6. `playwright test tests/vram-35-swaps.spec.ts` (35 Showroom car swaps across all 4 dash archetypes × 33 cars confirm flat `renderer.info.memory.geometries` in `MaterialBank`, `<35MB` VRAM, `<18` car DC, `<=68` Cockpit Cam DC).

3. **Deep Combustion & 22-Node BeamNG DAG Engineer — `Gemini 4 Neon (High)`**
   - *Owns:* `src/core/math/vehicleCompiler.ts`, `src/core/math/microBench.ts`, `src/plugins/powertrain/**`, `src/plugins/thermals/**`, `src/plugins/physics-rapier/**`, `src/plugins/vehicle-solver/**`.
   - *Tasks:*
     - Expand to the **5 high-signal combustion slots** (`Block/Internals`, `Valvetrain/Cams`, `Induction/Fuel`, `Exhaust`, `Cooling/48V`) with full Gasoline, Diesel (Common-Rail/VGT/EGT), and 48V Mild-Hybrid anti-meta physics (detonation/knock, turbo lag, 850+ Nm diesel axle snap, cold carbon-ceramic fade, regen bias).
     - Upgrade single-hull contact projection to the full **22-node Directed Impulse-Propagation DAG (`<0.05 ms/tick`, 0 child colliders)**: `bumper_f -> crash_bar -> [radiator, fmic, splitter] -> front_subframe -> [control_arms, steering_rack, engine_mounts] -> engine_block -> gearbox -> driveshaft -> rear_diff -> rear_axles`.
     - Add fine wear/failure states: single-gear strip (`health < 0.35`), turbo seizure (`0 bar`), clutch glazing, flat tire (`radius -45mm`, `crr 6x`), and `COOKED` on 2+ sheared hubs or `knockStress >= 1.0`.

4. **PI/EES Mastery, Pit-Lane & Oracle 2-vCPU AI Trainer Engineer — `Gemini 4 Neon (High)`**
   - *Owns:* `src/core/scoring/**`, `src/plugins/ai-test-driver/**`, `src/content/tracks/**`, `src/content/ai-profiles/**` (new), `scripts/train-ai.mjs` (new).
   - *Tasks:*
     - Implement deterministic **PI + 5 Regulation Classes** (`OE Stock`, `C-350 Street`, `B-500 Club`, `A-650 GT/Touge`, `S-800 Open Proto`) and **Engineering Efficiency Score (EES 0–100 + S–D Mastery)** + Spec-Series challenges.
     - Add spline `pitZone` (`t ≈ 0.96–0.02`) repair lanes on circuit/endurance maps (auto-trigger on pit roll-in or 1-tap `[PIT REPAIR]`: `4s` tires/brakes, `8s` suspension, `12s` radiator/aero, zero currency cost).
     - Build **`scripts/train-ai.mjs`** for the user's **Oracle Always Free (`2 vCPU / 12 GB RAM`)** server: 2 `worker_threads` (~50x real-time/core, `<400 MB` RAM) with deterministic per-individual `hash(seed, gen, idx)`, CMA-ES optimizing 24-knot racing-line + braking/throttle gains, fitness = `(dnf ? 600000 + (1 - progress) * 300000 : lapTimeMs) + wallHits*15000 + offTrackTicks*80 + limpTicks*200 + tempPenalty`, exporting `<4 KB` JSON per track to `src/content/ai-profiles/<trackId>.json`.
     - Update `aiTestDriverPlugin` to load matching `geometryHash + physicsVersion` profiles with automatic fallback to Phase 1's baseline solver.

5. **GPU 2-State Damage Morphs, Dash Archetypes & Low-Poly Internals Artist — `Gemini 4 Neon (Medium)`**
   - *Owns:* `src/plugins/car-assembler/**`, `src/plugins/fx-renderer/**`.
   - *Tasks:*
     - Procedurally bake **1 crumpled GPU morph target** per destructible panel at build time (`mesh.morphTargetInfluences[0] = damage01`) + vertex-color crease darkening (`uDamage` uniform) — zero per-frame vertex uploads, keeping `<18` DC/car.
     - Add remaining engine silhouettes (`I3`, `I5`, `Flat-4`, `V6`, `V10`, `V12`, `VGT Diesel`, `48V ISG` safety-orange conduits), layout-accurate `FF/FR/MR/RR/AWD` shafts + finned LSDs, and `MacPherson`/`Wishbone`/`Pushrod` suspension arms (all culled when hood closed on track LOD1).
     - Add the remaining **2 shared dash archetypes** in `MaterialBank` (*Sedan/Wagon* + *Supercar/Race* — 4 total) with per-brand trim hex & SVG wheel-hub badges across all 33 OE cars (still `7/9` cockpit DC, `<=68` total Cockpit Cam DC).

6. **Showroom Polish, EES Debrief & Phase 2 Control Presets Engineer — `Gemini 4 Neon (Medium)`**
   - *Owns:* `src/ui/**`, `src/plugins/input/**`, `src/plugins/input-touch/**`, `src/index.css`.
   - *Tasks:*
     - Wire EES (0–100) + Regulation Class badges into Lab, Course Selector, Leaderboards, and 2-column Debrief.
     - Add Phase 2 control options to `ControlSettings`: Mobile **`wheel`** (Virtual Steering Wheel dial), optional assist-tagged **Auto-Gas** toggle, and Desktop **`split_hand`** (`A/D` steer + `↑/↓` pedals) preset (keeping Phase 1's `split` & `slider` intact).
     - Surface 1-tap `[PIT REPAIR]` pill on pit approach when any part `<25%` health.

7. **33-Car Catalog Expansion & Core Wiring Engineer — `Gemini 4 Neon (Medium)`**
   - *Owns:* `src/content/brands/**`, `src/content/chassis/**`, `src/content/parts/**`, `src/App.tsx`, `src/core/Engine.ts`.
   - *Tasks:*
     - Wire Phase 2 plugins (`src/core/scoring/**`, Pit-Lane events) into `src/core/Engine.ts` & `src/App.tsx`.
     - Add the remaining **4 brands + 28 OE models** (completing all **9 brands / 33 OE models**, zero EVs, zero credit locks, every OE build thermally clean) + geometric SVG brand badges.

**STOP AT PHASE 2 COMPLETION.** `#2` reports `npm run verify:phase2` output verbatim to `#1` for final sign-off.
```
