# MODULUS v2 — Strict 2-Phase Antigravity `/swarm` Package (4-Round Team Consensus)

> **Why 2 Separate Prompts?** Splitting into **Phase 1** (bulletproof core + 5 pilot maps + 5 hero cars + honest stats + lean Limp->COOKED + mobile landscape + automated truth-gates) and **Phase 2** (full 9-brand/33-car roster + 5-slot deep combustion + 22-node BeamNG DAG + GPU morphs + PI/EES + Oracle 2-vCPU AI trainer) stops Antigravity from drifting. **Do NOT start Phase 2 until `npm run verify:phase1` exits 0.**

## How to Run
1. Unzip this folder into your `Modulus` repo (e.g., `docs/swarm-v2/`).
2. Open Antigravity, paste **`01_PHASE_1_SWARM_PROMPT.md`** into `/swarm`, and let it run until `npm run verify:phase1` passes 100%.
3. Commit Phase 1, then open a fresh `/swarm` session and paste **`02_PHASE_2_SWARM_PROMPT.md`** until `npm run verify:phase2` passes 100%.
4. Later, copy `scripts/train-ai.mjs` + repo to your **Oracle Always Free (`2 vCPU / 12 GB RAM`)** server and run overnight CMA-ES training to drop `<4 KB` pro AI profiles into `src/content/ai-profiles/`.

## Swarm Model Routing (7-Agent Zero-Bottleneck Config)
- **#1 CEO / Chief Architect — `Gemini 4 Carbon (Medium)`** *(Escalation-only)*: Locks `src/contracts/simulation.ts` & `src/core/types/**`, then goes standby; never bothered with menial checks.
- **#2 COO / Checker & Gatekeeper — `Gemini 4 Neon (Low)`**: Shields the CEO—runs continuous `tsc`/lint/lock enforcement, coordinates routine cross-agent handoffs, owns `tests/**` & `package.json`, and runs `verify:phase1` / `verify:phase2`.
- **#3 Physics/Damage & #4 Maps/AI/Oracle — `Gemini 4 Neon (High)`**: Heavy math, 120 Hz physics, spline tracks, and CMA-ES AI lanes.
- **#5 3D/Cockpit IK, #6 Mobile/UI/Controls & #7 Catalog/Wiring/PWA — `Gemini 4 Neon (Medium)`**: Parallel feature & integration lanes with strict single-writer file locks.

## Explicitly CUT AS WASTE (Do NOT Build)
- **Credits (`CR`), Shop Locks, Economy Multipliers** — abolished permanently (everything unlocked Day 1).
- **All 11 Legacy Tracks** (including 4 `STAGED_TRACKS`) — deleted completely; replaced by 5 accurately-scaled Pilot Maps (`1★–5★`).
- **EVs / Electric-Only Drive** — strictly Gasoline, Diesel, and 48V Mild Hybrid (torque-fill only).
- **6–8 Rapier Child Colliders & Dynamic Rapier Debris Bodies** — replaced by single-hull contact-point projection (`<0.02 ms/tick`) + pooled JS ballistic debris (`<=3` mobile).
- **Soft-Body FEM Physics, 2D Compressor Maps, Separate Oil-vs-Coolant Loops, Per-Cylinder Misfire Arrays, Flat-Spot Harmonics.**
- **`SpiderChart.tsx`, `BeginnerLabPanel.tsx`, `CarPreview.tsx` (2nd WebGL context).**
- **Tilt/Gyro Steering, Steering-Wheel Picker, 7-Node Mobile Wireframes, Propulsion Multi-Bar Strips, Exploded View Slider, Fresnel X-Ray Shader.**
- **Drift Mode (`useDriftSession.ts`, `DriftHud.tsx`) & P2P Friend Lobby (`src/net/`)** — cut from Phase 1 scope to eliminate drift.

### Appended Module (`07_SPEC_COCKPIT_DRIVER_FEEL_AND_CONTROLS.md`)
- **Cockpit Overhaul, Driver Feel & Expanded Controls:** Adds 4 shared low-poly dashboard archetypes (P1: *Sport/Passenger* + *Truck/MPV*; P2: *Sedan/Wagon* + *Supercar/Race*), zero-spaghetti `±135°` 2-bone analytic IK hands + RHD left-hand shifter + 3-pedal foot rig, 120 Hz 3-DOF Head-Jolt Spring-Damper (`60%` horizon-lock, `+5°` max speed FOV), hybrid gauges (`7` DC Low / `9` DC Med-High via InstancedMesh needles & pedals; `<=68` total Cockpit Cam DC), expanded Phone Touch + Desktop (Keyboard & Mouse Steering) layouts with sensitivity/linearity/speed-taper sliders, and appended `verify:phase1`/`verify:phase2` truth gates. All previously confirmed specs remain untouched.
