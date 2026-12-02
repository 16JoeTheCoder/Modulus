# Spec 04 — 5 Pilot Maps (`1★–5★`), Baseline AI & Oracle 2-vCPU Trainer

## 1. Five Accurately-Scaled Pilot Maps (Delete All 11 Legacy Tracks)
Replace global `TRACK_RUNOFF_WIDTH_M = 5.4` with per-track `kerbWidthM` and `runoffWidthM`; set `flatShading: false` on tarmac (kills shading bands); extrude smooth welded wall trimeshes (`friction: 0.08`, `restitution: 0.12`, zero post colliders):

| Diff | Map (Inspiration) | Road Width / Length | Kerbs, Runoff & Barriers | Engineering Stress Test |
| :--- | :--- | :--- | :--- | :--- |
| **1★** | **Lombok Coastal GP** *(FIA F1 Circuit)* | `14.5m` (16m grid) · `4.6 km` · 18m elev, 45°C | `1.2m` apex kerb (3cm bevel), `6.0m` wide runoff | Forgiving beginner onboarding; aero balance, T1 brake cooling, racing line |
| **2★** | **Sudirman Midnight Loop** *(Jakarta City Road)* | `10.5m` (3×3.5m lanes, `7.5m` ramps) · `4.2 km` | `0.3m` curb, `1.2m` shoulder, `5°` from-vertical (`85°` face) beveled Jersey barriers | First close-wall crash stakes; high-speed gearing & top speed |
| **3★** | **Bromo Caldera Cross** *(Volcanic Rally)* | `7.0m` (WRC spec) · `3.8 km` · 60% gravel / 40% tarmac, 95m elev | `0m` kerb, `3.0m` gravel verge, banked earth walls | Diesel low-end torque climbs, AWD diff, soft damping |
| **4★** | **Kelok Sembilan Touge** *(Mountain Pass)* | `6.5m` (2×3.25m lanes) · `3.1 km` · 13% grade, 145m elev | `0.5m` flat kerb (`<=3cm`), `2.0m` grass verge, welded Armco | Brake fade, low-airflow overheating, turbo lag, hairpin rotation |
| **5★** | **Eifel Green Hell Sprint** *(Nordschleife)* | `8.5m` (Ring width) · `5.4 km` · 180m elev, Karussell | `0.5m` flat kerb, `3.0m` grass verge, welded Armco; **8–10 frustum-culled chunks** | Blind crests, compression, chassis compliance, mechanical sympathy |

## 2. Phase 1 Baseline AI + Timing/Ghost Parity
- Fix `Engine.ts:400-408` so AI `resetVehicle` is processed *after* `stepPhysics()`.
- Enable AI threshold ABS (`-0.16` slip), add 1.5s reverse-and-turn unstuck, and run a load-time **forward-backward speed-profile solver** (`4m` step, `260m` horizon, factoring `SURFACE_GRIP` + grade `tangent.y`) + apex-offset Pure Pursuit.
- Wire `'wall_skip'` (`>= 0.25` impact), tighten off-track grace to `1.2m / 36 ticks`, unify `weatherKey: 'dry'` in `LapSectorTimer` & `GhostRecorder`, and fix `GhostPlayer.computeLiveDeltaMs` across `0.99 -> 0.00` S/F wrap.
- Phase 1 leaderboards: **2 clean tiers (`OE Stock` vs. `Modified`)**, zero credits. Phase 2 adds **PI + 5 Regulation Classes** (`OE Stock`, `C-350`, `B-500`, `A-650`, `S-800`), **EES (0–100) Mastery**, and spline `pitZone` (`t ≈ 0.96–0.02`) repair lanes.

## 3. Phase 2 Oracle Always Free (`2 vCPU / 12 GB RAM`) Offline AI Trainer
- **CLI:** `node scripts/train-ai.mjs --track=<id> --chassis=<id> --workers=2 --gens=250 --pop=16 --seed=42`
- **Architecture:** Spawns **2 Node `worker_threads`** (1 per vCPU, ~50× real-time/core, `<400 MB` RAM — zero GPU/Python needed). Runs **CMA-ES** directly on the headless 120Hz Rapier sim (~50–80 min/track for 4,000 rollouts).
- **Fitness (minimize):** `(dnf ? 600000 + (1 - progress) * 300000 : lapTimeMs) + wallHits*15000 + offTrackTicks*80 + limpTicks*200 + max(0, peakTempC - (safeTempC - 5))*500` (preserves evolution gradient on DNFs; derive per-individual PRNG via `hash(seed, gen, idx)` for deterministic `--workers=2` runs).
- **Output (`src/content/ai-profiles/<trackId>.json`, `<4 KB`):**
  `{ trackId, geometryHash, physicsVersion, profiles: { [chassisId]: { lapTimeMs, knots[24], brakeScale, muScale, throttleRamp, lookaheadGain } } }`.
  Runtime validates `geometryHash + physicsVersion` and falls back to the Phase 1 baseline solver if stale.
