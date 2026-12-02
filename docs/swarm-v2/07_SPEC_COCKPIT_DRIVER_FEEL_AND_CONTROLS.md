# SPEC 07 — COCKPIT OVERHAUL, DRIVER FEEL, NON-SPAGHETTI HANDS/FEET IK & EXPANDED CONTROLS

*Locked via 4-Round 6-Agent Debate (5/5 Unanimous Sign-Off). Strictly appended to the confirmed 2-Phase MODULUS v2 Super-Prompt without modifying any prior specs.*

---

## 1. 120 Hz 3-DOF Head-Jolt Spring-Damper & Speed Feel (`src/plugins/fx-renderer/**`)

Replace static cockpit view with a strictly visual (zero chassis feedback) **3-DOF mass-spring-damper** stepped at `dt = 1/120` s:
- **Parameters:** `ω_n = 20 rad/s`, `ζ = 0.85` (`k = ω_n² = 400`, `c = 2ζω_n = 34`), user **G-Force Motion** slider `I ∈ [0..1]` (default `0.70`), **60% horizon-lock** (`slerp 0.60` toward world-up), displacement clamp `±0.045 m`, rotation cap `maxDeg = isMobile ? 3.0 : 3.5`.
- **Equations (cockpit eye-local meters: `+X` Left/Console, `+Y` Up, `+Z` Forward):**
  ```ts
  // Local targets (m; subtract 1.0 from verticalG if runtimeState reports total-G)
  _target.set(
    clamp(lateralG * 0.028, -0.04, 0.04) * I,
    clamp(-verticalG * 0.012, -0.025, 0.025) * I,
    clamp(-longitudinalG * 0.025, -0.03, 0.045) * I
  );

  // Shift edge impulses injected into vel.z (guard shiftDurationS >= 0.01):
  // On isShifting rising edge (torque cut):  vel.z += 0.28 * I;
  // On shift complete (shiftDirection > 0):  vel.z -= clamp(0.06 / Math.max(shiftDurationS, 0.01), 0.25, 0.75) * I;

  // Zero-allocation 120Hz spring-damper integration
  _acc.subVectors(_target, pos).multiplyScalar(400).addScaledVector(vel, -34);
  vel.addScaledVector(_acc, dt);
  pos.addScaledVector(vel, dt);
  pos.set(clamp(pos.x, -0.045, 0.045), clamp(pos.y, -0.03, 0.03), clamp(pos.z, -0.035, 0.045));

  // High-speed aero buffeting (>150 kph; clamp BEFORE squaring so 0 kph = 0 shake!)
  const s = clamp((speedKph - 150) / 150, 0, 1);
  const amp = s * s * 0.0022 * I;
  const bufY = amp * (Math.sin(47 * t) + 0.5 * Math.sin(73 * t));

  // RH (+X Left, +Y Up, +Z Forward): +pos.z braking -> +pitchDeg nose-down; +pos.x left lean -> -rollDeg left-ear-down
  const pitchDeg = clamp(+pos.z * 78, -maxDeg, maxDeg);
  const rollDeg  = clamp(-pos.x * 62, -maxDeg, maxDeg); // slerp 0.60 toward world-up horizon
  ```
- **Dynamic Speed FOV:** Capped strictly at **`+5°` max** (`58° → 63°` desktop; `46° → 51°` on 20:9 mobile) to preserve braking-marker distance judgment and eliminate fisheye.
- **Reset Hygiene:** Zero `pos = (0,0,0)` and `vel = (0,0,0)` on `vehicle:reset` and `mode:changed` so post-crash impulses never leak into Lab or standing restarts.
- **Cut as Waste:** No 6-DOF ragdoll necks, no automatic Look-to-Apex yaw panning, no `> +5°` FOV warp.

---

## 2. Transmission Shift-Timing, Fairness & Rack Cap (`src/plugins/vehicle-solver/**`)

Drive every cockpit animation and camera kick directly from `IVehicleRuntimeState` so visuals and physics never desync:

| Gearbox | Torque Cut | Clutch Foot (`1 - clutchEngagement`) | Left Hand / Lever Animation (RHD) | Head-Cam Kick (`ζ=0.85, ω_n=20`) |
| :--- | :--- | :--- | :--- | :--- |
| **5/6-Spd H-Pattern** | **180 ms** | Ramp `0→1` (`0–35%`), hold (`35–65%`), `1→0` (`65–100%`) | Wheel → 2D H-gate `(col, row)` → wheel (`180 ms`) | `-0.45g` cut nod → `+0.30g` re-engage jolt |
| **6-Spd Sequential** | **95 ms** | Standing launch only (`speedMs < 4.2`) | Single-axis lever pull/push (`±18°`, `95 ms`) + `80 ms` downshift blip | Crisp `+0.40g` axial upshift punch |
| **7-Spd DCT Paddles** | **35 ms** | `0` (resting on dead-pedal) | Hands stay 9-and-3 (`0 ms` reach); fingers flick `±12°` paddles (`18 mm`) | Subtle `+0.12g` micro-thump |

- **Auto-Trans Parity Rule:** `transmissionMode: 'auto'` MUST enforce the **exact same** `shiftDurationSeconds` torque-cut curve as Manual — zero free instant auto-shifts on `OE Stock` leaderboards.
- **Universal Steering-Rack Speed Cap (`vehicle-solver/index.ts`):** Apply before Ackermann across Keyboard, Mouse, Touch, and AI:
  ```ts
  const maxDelta = 4.5 * dt; // maxRackSpeedRadS = 4.5 rad/s (~0.23s lock-to-lock)
  state.rackAngleRad += clamp(targetCenterSteerRad - state.rackAngleRad, -maxDelta, maxDelta);
  ```
  Zero `state.rackAngleRad = 0` on `vehicle:reset`.
- **Replay Determinism & Fairness:** All sensitivity, deadzone, linearity (`gamma`), and speed-taper curves execute **upstream of `IFixedStepInputFrame`**:
  ```ts
  const dz = Math.max(0, (Math.abs(raw) - cfg.deadzone) / (1 - cfg.deadzone));
  const curved = Math.sign(raw) * Math.pow(dz, cfg.linearity) * cfg.sensitivity;
  const taper = 1 / (1 + Math.pow(speedKph / cfg.speedTaperRefKph, 1.4) * cfg.speedTaper);
  const shapedSteer = clamp(curved * taper, -1, 1);
  ```
  - Tag `inputSource` (`keyboard | mouse | touch`) as metadata only (shared `OE Stock` / `Modified` leaderboards).
  - Zero the mouse steering accumulator on `vehicle:reset`.
  - Hard-disable keyboard counter-steer assist when `inputSource === 'mouse'`.

---

## 3. Zero-Spaghetti 2-Bone Analytic IK, 3-Pedal Foot Rig & 4 Shared Dash Archetypes (`src/plugins/car-assembler/buildCockpit.ts`)

### A. Zero-Spaghetti RHD Driver Rig (`<0.05 ms`/frame, zero GPU skinning)
- **Permanent `±135°` (270° total) Visual Wheel Clamp (`±2.356 rad`):** Permanently eliminates `>180°` hand-over-hand crossover spaghetti (tires retain full physical `steeringLockDeg`).
- **Closed-Form 2-Bone Analytic IK (`eye`-local meters: `+X` Left/Console, `+Y` Up, `+Z` Forward):**
  - Shoulders: `S_L = (+0.21, -0.24, -0.14)`, `S_R = (-0.21, -0.24, -0.14)`.
  - Bone lengths: `L1 = 0.29 m` (upper arm), `L2 = 0.27 m` (forearm).
  - Unit direction & reach clamp: `raw = |T - S|`, `u = (T - S) / max(raw, 1e-5)`, `d = clamp(raw, 0.08, 0.555)` (always divide by `raw`, never clamped `d`, so `|u| = 1`).
  - Law of Cosines: `a = (L1² - L2² + d²) / (2d)`, `h = sqrt(max(0, L1² - a²))`.
  - Outward/downward pole targets (`eye`-local): `pole_L = (+0.32, -0.45, -0.10)`, `pole_R = (-0.32, -0.45, -0.10)`.
  - Shoulder-relative pole projection (collinear-safe): `p = pole - S`, `proj = p - u * dot(p, u)`, `b = normalize(proj.lengthSq() < 1e-6 ? cross(u, (0, 0, 1)) : proj)`, `Elbow = S + a * u + h * b`.
- **Left-Hand Shifter Reach (RHD):** Drive `smoothstep(0→1→0, activeShiftDurationMs)` directly from the active transmission's shift duration (**180 ms** H-Pattern / **95 ms** Sequential / **0 ms** on 7-DCT paddles) to blend `T_L` from the 9-o'clock wheel rim to reachable `shifterKnobLocal` (`+0.34, -0.44, +0.32` Sport [`0.518 m`]; `+0.32, -0.48, +0.30` Truck [`0.513 m`] — strictly `< 0.555 m` reach) while tilting the shifter stick `±12°` into the active slot.
- **3-Pedal Foot Rig:** Hinged low-poly **Clutch / Brake / Gas** pedals at `x = (+0.12, 0.00, -0.11)` pivoting `0° → 24°` (`0.42 rad`). Right foot lerps (`80 ms`) between Gas and Brake; left foot rests on dead-pedal and depresses Clutch whenever `clutchEngagement < 0.95`.
- **Cut as Waste:** `>180°` hand-over-hand IK, individual articulated fingers (use clean racing-glove grip blocks), rear seats/door buttons, and real-time render-target mirrors.

### B. 4 Shared Low-Poly Dashboard Archetypes & Hybrid Gauges (`<=12` DC Cap)
Cache shared `BufferGeometry` archetypes in `MaterialBank`, swapping only per-brand trim hex, accent color, and geometric brand SVG wheel-hub badge:
- **Phase 1 (2 Archetypes):**
  1. **Sport / Passenger** *(Civic Type-R, Evo IX, BMK M540, Valenti F400)*: Driver-angled binnacle hood, twin recessed dial pods, high center console with H-gate or sequential stick.
  2. **Truck / MPV** *(Takeda Kijang 2.4D)*: Upright blocky bulkhead, passenger A-pillar grab handle, steeper steering column, long floor-mounted diesel shifter, `5,000 RPM` diesel redline dial.
- **Phase 2 (+2 Archetypes → 4 Total):**
  3. **Sedan / Wagon** *(wide horizontal wing dash, louvered AC vents, 3-dial cluster with digital gear strip)*.
  4. **Supercar / Race** *(minimalist carbon cowl, flat-bottom GT wheel with 12-LED shift bar, column paddles, toggle-switch spine)*.
- **Hybrid Gauges & Exact Draw-Call Budget (`<=12` DC):**
  - Static merged dash/pillars (`1` DC) + baked dial face/brand hub (`1` DC) + **2 rigid mesh needles in 1 `InstancedMesh`** (`tach` + `speedo`, pure matrix `rotation.z`, **0 GPU uploads**, `1` DC) + **1 tiny `128×64` LCD `CanvasTexture` throttled to `15 Hz`** for gear/shift LEDs/fault lamps (`1` DC) + steering wheel (`1` DC) + shifter (`1` DC) + **3 hinged pedals in 1 `InstancedMesh`** (`1` DC) + driver limbs/gloves (`2` DC via 1 `InstancedMesh` sleeves + 1 `InstancedMesh` gloves, toggled by **`Show Driver Limbs`** — default `OFF` on Mobile `Low` tier, `ON` on `Med/High` & Desktop).
  - **Total Cockpit DC:** **`7` DC (Mobile Low) / `9` DC (Med/High & Desktop)** — strictly `<=12` DC. Cull unseen exterior car meshes in Cockpit Cam to a `<=3` DC hood/mirrors group so total Cockpit Cam scene budget stays **`<=68` DC**.

---

## 4. Expanded Phone Touch & Desktop Controls + 390px Cockpit HUD (`src/ui/**`, `src/plugins/input-*/**`)

### A. Locked `ControlSettings` Schema & Defaults
```json
{
  "touchLayout": "split",
  "flipLayout": false,
  "steerSensitivity": 1.0,
  "speedTaper": 0.85,
  "speedTaperRefKph": 180,
  "buttonScale": 1.0,
  "controlOpacity": 0.70,
  "gForceMotion": 0.70,
  "showDriverLimbs": "auto",
  "advanced": { "deadzone": 0.04, "linearity": 1.25, "returnRate": 7.8 },
  "desktopPreset": "wasd",
  "mousePedals": "ws",
  "mouseAutoCenter": "soft",
  "keyBindings": {
    "throttle": "KeyW",
    "brake": "KeyS",
    "left": "KeyA",
    "right": "KeyD",
    "handbrake": "Space",
    "shiftUp": "KeyE",
    "shiftDown": "KeyQ"
  }
}
```
- **Phase 1 Layouts:** Phone **`split`** (default) + **`slider`** + **`flipLayout`**; Desktop **`wasd`** + **`arrows`** + **`mouse`** + full `keyBindings` remap.
- **Phase 2 Layouts:** Phone **`wheel`** (Virtual Steering Wheel dial) + Desktop **`split_hand`** (`A/D` steer + `↑/↓` pedals).
- **Clean 390px Settings Drawer:** Top-level shows **4 sliders** (`Steering Sensitivity [0.5..2.0]`, `Speed-Taper [0..1]`, `Button Scale [0.8..1.25]`, `Opacity [0.35..0.90]`) + Layout/Flip toggles + `G-Force Motion` + `Show Driver Limbs`. Tuck `Deadzone`, `Linearity`, and `Return Rate` into a collapsed **`Advanced Tuning`** accordion. **Cut** `Pedal Ramp Rate` & `Brake Tap Floor` sliders (lock brake tap floor at `0.35`).
- **Desktop Mouse-Steering Pointer Lock Lifecycle (Zero-Trap UX):**
  - Never auto-lock on page load. Call `canvas.requestPointerLock()` ONLY on an explicit click inside the track canvas (prompted by a slim `"CLICK TRACK TO STEER · ESC TO PAUSE"` pill).
  - Immediately call `document.exitPointerLock()` and zero steering accumulator on `Esc`, Pause `[⏸]`, Lab, Debrief, `COOKED BEYOND REPAIR`, or `pointerlockchange`.

### B. 390px / 375px Mobile Landscape Cockpit HUD
- **High-Eyeline Camera:** Raise cockpit eye anchor (`+0.08 m Y`, `+0.10 m Z`) with aspect-clamped `vFOV` `46°–54°` so the **top 62%** is open windshield/apex and the **bottom 38%** shows the 3D dash, wheel, hands, and shifter.
- **Cockpit HUD De-Clutter:** Hide the `56px` bottom-center speedo in Cockpit Cam and merge Gear + Speed + RPM LED directly into the single **`36px` top bar** (preserving full `62%` windshield sightline on `375px` tall screens without stacking an extra bar); auto-fade held touch pads to **`35%` opacity**; clamp mobile head pitch/roll to **`±3.0°`**.

---

## 5. Appended Automated Truth Gates

### Phase 1 (`npm run verify:phase1` — append these 3 checks)
1. **`vitest run tests/cockpit-ik.spec.ts`:** Sweep `steer ∈ [-1, 1]` (41 steps, `±135°` lock) × `shiftProgress ∈ [0, 1]` (11 steps) across both Phase 1 archetypes (*Sport/Passenger*, *Truck/MPV*) and all 3 shift durations (`180 ms`, `95 ms`, `0 ms`). Assert `0` NaN/Infinity matrices, upper/forearm bone lengths preserved within `±1 mm`, `elbow.y < shoulder.y`, `leftElbow.x > 0`, `rightElbow.x < 0`, `leftWrist.x > 0`, `rightWrist.x < 0`, and zero residual head-jolt `pos`/`vel` after `vehicle:reset`.
2. **`vitest run tests/controls-sensitivity.spec.ts`:** Assert deadzone zeroing, monotonic linearity, speed-sensitive attenuation, Left/Right Flip inversion, Mouse-Steer clamping `[-1, 1]`, **120 Hz `GhostRecorder` replay round-trip parity** for a `mouse`-steered lap with non-default sensitivity/gamma, and physical `4.5 rad/s` rack-cap clamping on an instantaneous `-1 → +1` mouse snap.
3. **Playwright Cockpit Gate (`tests/mobile-landscape.spec.ts` at `844×390` & `667×375`):** Assert cockpit adds `<=12` DC (`<=68` total with exterior culled to `<=3` DC hood/mirrors), `128×64` LCD ticks `<=15 Hz`, `showDriverLimbs: 'auto'` resolves `false` on Mobile `Low` (saving `2` DC), and **`0px` overlap** between the merged `36px` top bar and `35%`-faded touch pads.

### Phase 2 (`npm run verify:phase2` — append these 2 checks)
1. **Archetype Reuse Gate:** Swap all **4 dash archetypes × 33 cars** in `MaterialBank` asserting flat `renderer.info.memory.geometries`.
2. **Phase 2 Control Presets:** Unit tests for Mobile `wheel` (Virtual Wheel) and Desktop `split_hand` presets.
