import * as THREE from 'three';

export const HEAD_JOLT_DT = 1 / 120;
export const HEAD_JOLT_OMEGA_N = 20;
export const HEAD_JOLT_ZETA = 0.85;
export const HEAD_JOLT_K = HEAD_JOLT_OMEGA_N * HEAD_JOLT_OMEGA_N; // 400
export const HEAD_JOLT_C = 2 * HEAD_JOLT_ZETA * HEAD_JOLT_OMEGA_N; // 34
export const HEAD_JOLT_HORIZON_LOCK = 0.60;

export const MOBILE_COCKPIT_EYE_OFFSET_Y = 0.08;
export const MOBILE_COCKPIT_EYE_OFFSET_Z = 0.10;
export const MOBILE_CAMERA_FAR_MAX_M = 1800;

export interface IHeadJoltState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  prevIsShifting: boolean;
  activeShiftDirection: -1 | 0 | 1;
  timeS: number;
  accumulatorS: number;
  // Zero-alloc reusable scratch vectors
  readonly _target: THREE.Vector3;
  readonly _acc: THREE.Vector3;
}

export interface IHeadJoltStepInput {
  lateralG: number;
  /** Net vertical G excluding 1g static gravity (0.0 at rest on flat tarmac). */
  verticalG: number;
  longitudinalG: number;
  speedKph: number;
  isShifting: boolean;
  shiftDirection: -1 | 0 | 1;
  shiftDurationS: number;
  /** User G-Force Motion slider [0..1] (default 0.70; 0 in Reduced Motion). */
  gForceMotion: number;
  isMobile: boolean;
}

export interface IHeadJoltOutput {
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  bufY: number;
  pitchDeg: number;
  rollDeg: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function createHeadJoltState(): IHeadJoltState {
  return {
    pos: new THREE.Vector3(0, 0, 0),
    vel: new THREE.Vector3(0, 0, 0),
    prevIsShifting: false,
    activeShiftDirection: 0,
    timeS: 0,
    accumulatorS: 0,
    _target: new THREE.Vector3(0, 0, 0),
    _acc: new THREE.Vector3(0, 0, 0),
  };
}

/**
 * Reset hygiene: zeroes all spring-damper position, velocity, shift-edge, and timer state.
 * Must be called on `vehicle:reset` and `mode:changed`.
 */
export function resetHeadJoltState(state: IHeadJoltState): void {
  state.pos.set(0, 0, 0);
  state.vel.set(0, 0, 0);
  state.prevIsShifting = false;
  state.activeShiftDirection = 0;
  state.timeS = 0;
  state.accumulatorS = 0;
  state._target.set(0, 0, 0);
  state._acc.set(0, 0, 0);
}

/**
 * Pure, zero-allocation 120 Hz 3-DOF Head-Jolt Spring-Damper stepper (`07_SPEC` §1).
 * Exported directly for unit verification in `tests/cockpit-ik.spec.ts`.
 */
export function stepHeadJolt120Hz(
  state: IHeadJoltState,
  input: IHeadJoltStepInput,
  dt = HEAD_JOLT_DT
): IHeadJoltOutput {
  const I = clamp(Number.isFinite(input.gForceMotion) ? input.gForceMotion : 0.70, 0, 1);
  const lateralG = Number.isFinite(input.lateralG) ? input.lateralG : 0;
  const verticalG = Number.isFinite(input.verticalG) ? input.verticalG : 0;
  const longitudinalG = Number.isFinite(input.longitudinalG) ? input.longitudinalG : 0;
  const speedKph = Number.isFinite(input.speedKph) ? Math.max(0, input.speedKph) : 0;

  // Local targets (cockpit eye-local meters: +X Left/Console, +Y Up, +Z Forward)
  state._target.set(
    clamp(lateralG * 0.028, -0.04, 0.04) * I,
    clamp(-verticalG * 0.012, -0.025, 0.025) * I,
    clamp(-longitudinalG * 0.025, -0.03, 0.045) * I
  );

  // Shift edge impulses injected into vel.z (guard shiftDurationS >= 0.01)
  if (!state.prevIsShifting && input.isShifting) {
    state.vel.z += 0.28 * I;
    state.activeShiftDirection = input.shiftDirection;
  } else if (state.prevIsShifting && !input.isShifting) {
    const dir = input.shiftDirection !== 0 ? input.shiftDirection : state.activeShiftDirection;
    if (dir > 0) {
      const safeDur = Math.max(input.shiftDurationS || 0, 0.01);
      state.vel.z -= clamp(0.06 / safeDur, 0.25, 0.75) * I;
    }
    state.activeShiftDirection = 0;
  } else if (input.isShifting && input.shiftDirection !== 0) {
    state.activeShiftDirection = input.shiftDirection;
  }
  state.prevIsShifting = input.isShifting;

  // Zero-allocation 120 Hz spring-damper integration (k=400, c=34)
  state._acc
    .subVectors(state._target, state.pos)
    .multiplyScalar(HEAD_JOLT_K)
    .addScaledVector(state.vel, -HEAD_JOLT_C);
  state.vel.addScaledVector(state._acc, dt);
  state.pos.addScaledVector(state.vel, dt);

  // Strict per-axis displacement clamps
  state.pos.set(
    clamp(state.pos.x, -0.045, 0.045),
    clamp(state.pos.y, -0.03, 0.03),
    clamp(state.pos.z, -0.035, 0.045)
  );

  state.timeS += dt;

  // High-speed aero buffeting (>150 kph; pre-clamped s BEFORE squaring so 0 kph = 0 shake)
  const s = clamp((speedKph - 150) / 150, 0, 1);
  const amp = s * s * 0.0022 * I;
  const bufY = amp * (Math.sin(47 * state.timeS) + 0.5 * Math.sin(73 * state.timeS));

  // RH (+X Left, +Y Up, +Z Forward): +pos.z braking -> +pitchDeg nose-down; +pos.x left lean -> -rollDeg left-ear-down
  const maxDeg = input.isMobile ? 3.0 : 3.5;
  const pitchDeg = clamp(state.pos.z * 78, -maxDeg, maxDeg);
  const rollDeg = clamp(-state.pos.x * 62, -maxDeg, maxDeg);

  return {
    offsetX: state.pos.x,
    offsetY: state.pos.y + bufY,
    offsetZ: state.pos.z,
    bufY,
    pitchDeg,
    rollDeg,
  };
}

/**
 * Steps the 120 Hz head-jolt accumulator across a variable render-frame `frameDt` (capped at 4 substeps).
 */
export function advanceHeadJoltFrame(
  state: IHeadJoltState,
  input: IHeadJoltStepInput,
  frameDt: number
): IHeadJoltOutput {
  state.accumulatorS = Math.min(state.accumulatorS + Math.max(0, frameDt), HEAD_JOLT_DT * 4);
  let output: IHeadJoltOutput | null = null;
  while (state.accumulatorS >= HEAD_JOLT_DT) {
    state.accumulatorS -= HEAD_JOLT_DT;
    output = stepHeadJolt120Hz(state, input, HEAD_JOLT_DT);
  }
  if (output) return output;

  // Sub-tick readout without advancing state
  const I = clamp(Number.isFinite(input.gForceMotion) ? input.gForceMotion : 0.70, 0, 1);
  const speedKph = Number.isFinite(input.speedKph) ? Math.max(0, input.speedKph) : 0;
  const s = clamp((speedKph - 150) / 150, 0, 1);
  const amp = s * s * 0.0022 * I;
  const bufY = amp * (Math.sin(47 * state.timeS) + 0.5 * Math.sin(73 * state.timeS));
  const maxDeg = input.isMobile ? 3.0 : 3.5;
  return {
    offsetX: state.pos.x,
    offsetY: state.pos.y + bufY,
    offsetZ: state.pos.z,
    bufY,
    pitchDeg: clamp(state.pos.z * 78, -maxDeg, maxDeg),
    rollDeg: clamp(-state.pos.x * 62, -maxDeg, maxDeg),
  };
}

/**
 * Locked Chase Cam parameters (`06_SPEC` §1):
 * - followHeight = 1.65 + 0.12 * speedNorm
 * - followDist   = 4.6  + 0.55 * speedNorm
 * - lookOffsetY  = 1.08
 * - vFOV         = 54 * clamp(1.80 / aspect, 0.80, 1.0) + 5 * speedNorm
 * - microShakeAmp (>110 km/h) = 0.004 * speedNorm^2
 */
export function computeChaseCameraParams(
  speedKph: number,
  aspect: number,
  reducedMotion = false
): {
  speedNorm: number;
  followHeight: number;
  followDist: number;
  lookOffsetY: number;
  vFovDeg: number;
  microShakeAmpM: number;
} {
  const safeSpeedKph = Math.max(0, Number.isFinite(speedKph) ? speedKph : 0);
  const speedNorm = clamp(safeSpeedKph / 260, 0, 1);
  const safeAspect = Math.max(0.5, Number.isFinite(aspect) ? aspect : 16 / 9);
  const vFovDeg = 54 * clamp(1.80 / safeAspect, 0.80, 1.0) + 5 * speedNorm;
  const microShakeAmpM =
    !reducedMotion && safeSpeedKph > 110 ? 0.004 * speedNorm * speedNorm : 0;

  return {
    speedNorm,
    followHeight: 1.65 + 0.12 * speedNorm,
    followDist: 4.6 + 0.55 * speedNorm,
    lookOffsetY: 1.08,
    vFovDeg,
    microShakeAmpM,
  };
}

/**
 * Locked Cockpit Speed FOV (`07_SPEC` §1 & §4B):
 * Capped strictly at +5° max speed gain (58°->63° desktop; 46°->51° on 20:9 mobile).
 */
export function computeCockpitFovDeg(
  speedKph: number,
  aspect: number,
  isMobile: boolean
): number {
  const speedNorm = clamp(Math.max(0, speedKph) / 260, 0, 1);
  if (!isMobile) {
    return 58 + 5 * speedNorm;
  }
  const safeAspect = Math.max(0.5, Number.isFinite(aspect) ? aspect : 20 / 9);
  // 20:9 (2.222) -> 46° base, 16:9 (1.778) -> 54° base; +5° max speed gain
  const baseMobileFov = clamp(54 * clamp(1.80 / safeAspect, 46 / 54, 1.0), 46, 54);
  return baseMobileFov + 5 * speedNorm;
}
