# Spec 03 — Honest Physics Micro-Bench, 5-Slot Combustion & Limp -> `COOKED BEYOND REPAIR`

## 1. `<2 ms` 1D Sim-Matched Micro-Bench (`src/core/math/microBench.ts`)
- **Replaces:** Analytical top-speed guesswork (`vehicleCompiler.ts:422-447`) and `SpiderChart.tsx`.
- **Execution:** Pure 1D Euler loop (`dt = 1/60s`, max 3,600 ticks = 60s virtual WOT, `~0.8 ms` in JS) calling the **exact same shared functions** as the 120Hz sim (`sampleDynoCurve`, rigid clutch lock, `dragForceN`, launch clutch-slip phase (`rpm >= launchRpm` at `v = 0` so launch never stalls), tarmac rolling resistance with aero downforce `0.014 * (m * g + F_down)`, WOT friction, and `thermalsPlugin` heat-rejection; compute `steadyLatG` via a separate analytic `pacejka.ts` lateral solver).
- **Outputs & CI Tolerances vs. 120Hz Rapier:**
  - `zeroTo100S` (`±0.25s`), `trueVmaxKph` (`±3%`), `brake100To0M` (1D threshold-ABS integration, `±5%`), `steadyLatG` (analytic `pacejka.ts` peak at static+aero `Fz`, `±5%`), `wot30sTempC` & `secondsToLimp` (`±2°C` / `±1.5s`).

## 2. Mandatory Phase 1 Physics Fixes
- **Rigid Clutch Lock (`powertrain/index.ts:447-450`):** Lock `engineRpm = wheelImpliedRpm` whenever `clutchEngagement >= 0.95 && slipBlend === 0` (fixes +452 RPM phantom slip).
- **Collider Offset Sync (`physics-rapier/index.ts:270-276`):** Call `chassisCollider.setTranslation(hull.localOffset)` on every build/chassis swap (prevents tall MPV vs. low supercar collider misalignment). Pool the 4 `RAPIER.Ray` instances.
- **Thermal Rebalance (`thermals/index.ts:112-162`):** Cut excess tire cooling so laps warm Street tires (`55–75°C`) and Semi-Slicks (`68–90°C`); fix 0W brake heating under Pro lockup so Cast Iron fades (`500–650°C`) and Carbon-Ceramic clears `220°C` cold-bite.
- **Propulsion Edge Cases:** Scale auto-shift bands off `(idleRpm, redlineRpm)` ratio so diesels shift cleanly at `3,500–4,200 RPM`; smoothly taper 48V ISG regen off before rear lockup via `regenScale = clamp((rearSlipRatio + 0.08) / 0.04, 0, 1)` (ABS/EBD-coupled, zero 60Hz chatter). Un-clamp rear Pacejka `C/E` in `Pro` mode only.

## 3. Hurt -> Limping -> `COOKED BEYOND REPAIR` Thresholds
- **Single-Hull Contact Projection (0 Child Colliders):** Read contact point `(x, y, z)` and normal impulse from Rapier's single `chassisCollider` (`<0.02 ms/tick`). Ignore tangential friction; accumulate structural damage only from **normal** impulses `J_n > 3,500 N·s` with `0.20s` cooldown (eliminates wall-scrape false `COOKED`).
- **Phase 1 (Lean `damageZones[0..9]` + Thermals):**
  - **Hurt (`[0.20, 0.55)`):** Steering pull `±1.5°`, cooling `-20%`, aero `-25%`, driveline drag `-15%`.
  - **Limping (`[0.55, 0.95)` or `engineTempC >= maxSafeTempC`):** Power capped `65%`, steering pull `±3.5°`, coolant leak `-0.08 L/s`, tire grip `0.55x`, brake fade `0.50x`.
  - **`COOKED BEYOND REPAIR` (Terminal DNF — throttle=0, gear=N, coast dead):** `engineTempC >= maxSafe + 24°C`, **OR** `frameIntegrity <= 0.15` (>45 kN·s cumulative normal impulse), **OR** `damageZones[9] >= 0.95` (`damageZones.length === 10`, driveline severed), **OR** `fuelLiters <= 0`.
- **Phase 2 (Full 22-Node BeamNG DAG + 5-Slot Deep Combustion):**
  - **5 High-Signal Engine Slots:** `Block/Internals`, `Valvetrain/Cams`, `Induction/Fuel`, `Exhaust`, `Cooling/48V` (strictly Gasoline, Diesel Common-Rail/VGT/EGT, and 48V Mild Hybrid torque-fill — NO EVs; maxing every slot causes detonation, diesel axle snap, turbo lag, nose weight, or cold brake fade).
  - **22-Node DAG:** `bumper_f -> crash_bar -> [radiator, fmic, splitter] -> front_subframe -> [control_arms_fl/fr, steering_rack, engine_mounts] -> engine_block -> gearbox -> driveshaft -> rear_diff -> rear_axles`. Adds single-gear strip (`health < 0.35`), turbo seizure (`0 bar`), flat tire (`radius -45mm`, `crr 6x`), and `COOKED` on 2+ sheared hubs or `knockStress >= 1.0`.
