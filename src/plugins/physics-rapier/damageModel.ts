import {
  DAMAGE_COOKED_DRIVELINE_MIN,
  DAMAGE_COOKED_FRAME_INTEGRITY_MAX,
  DAMAGE_COOKED_OVERHEAT_DELTA_C,
  DAMAGE_HURT_MIN,
  DAMAGE_IMPULSE_COOLDOWN_S,
  DAMAGE_LIMP_MIN,
  DAMAGE_NORMAL_IMPULSE_MIN_NS,
  type CookedCause,
  type DamageSeverity,
  type DamageZoneId,
  type DamageZoneTuple,
  type Vec3,
} from '../../contracts/simulation';
import type { ICompiledVehicle, ITypedEventBus, IVehicleRuntimeState } from '../../core/types';

/** Cumulative normal impulse (N·s) that reduces frameIntegrity from 1.0 down to 0.15 (COOKED threshold). */
export const FRAME_COOKED_CUMULATIVE_IMPULSE_NS = 45000;

/** Phase 1 Limping coolant leak rate in L/s (03_SPEC §3). */
export const LIMP_COOLANT_LEAK_L_PER_S = 0.08;

/** Default nominal coolant capacity (L) when chassis/parts don't specify one. */
export const DEFAULT_COOLANT_CAPACITY_L = 7.5;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export interface IProjectedDamageTarget {
  zone: DamageZoneId;
  zoneIndex: number;
  secondaryIndex?: number;
}

/**
 * Single-hull contact-point projection onto the 10-zone Phase 1 damage layout (`damageZones[0..9]`).
 * Operates strictly in vehicle-local space (`+X = Left`, `+Y = Up`, `+Z = Forward`) relative to
 * the single `chassisCollider` half-extents (0 child colliders, <0.02 ms/tick).
 */
export function projectHullContactToDamageZone(
  localContactPoint: Vec3,
  hullHalfExtents: Vec3,
  localImpulseDir?: Vec3
): IProjectedDamageTarget {
  const hx = Math.max(0.35, hullHalfExtents.x);
  const hz = Math.max(0.9, hullHalfExtents.z);

  const nx = clamp(localContactPoint.x / hx, -1.5, 1.5);
  const nz = clamp(localContactPoint.z / hz, -1.5, 1.5);
  const ax = Math.abs(nx);
  const az = Math.abs(nz);

  // Corner wheel-arch hits (front/rear corners near wheel hubs)
  if (ax > 0.55 && az > 0.52) {
    if (nz >= 0 && nx >= 0) return { zone: 'wheel_fl', zoneIndex: 0, secondaryIndex: 4 };
    if (nz >= 0 && nx < 0) return { zone: 'wheel_fr', zoneIndex: 1, secondaryIndex: 4 };
    if (nz < 0 && nx >= 0) return { zone: 'wheel_rl', zoneIndex: 2, secondaryIndex: 5 };
    return { zone: 'wheel_rr', zoneIndex: 3, secondaryIndex: 5 };
  }

  // Front nose impact -> front bumper + radiator/cooling zone (index 8)
  if (nz >= 0.45 && az >= ax * 0.75) {
    return { zone: 'front', zoneIndex: 4, secondaryIndex: 8 };
  }

  // Rear impact -> rear bodywork + driveline (index 9)
  if (nz <= -0.45 && az >= ax * 0.75) {
    return { zone: 'rear', zoneIndex: 5, secondaryIndex: 9 };
  }

  // Side impacts (+X = Left, -X = Right)
  if (ax >= 0.35) {
    if (nx >= 0) return { zone: 'left_side', zoneIndex: 6 };
    return { zone: 'right_side', zoneIndex: 7 };
  }

  // Fallback to impulse direction if contact point is near origin (e.g. underbody slam)
  if (localImpulseDir) {
    const dx = Math.abs(localImpulseDir.x);
    const dz = Math.abs(localImpulseDir.z);
    if (dz >= dx) {
      return localImpulseDir.z <= 0
        ? { zone: 'front', zoneIndex: 4, secondaryIndex: 8 }
        : { zone: 'rear', zoneIndex: 5, secondaryIndex: 9 };
    }
    return localImpulseDir.x < 0
      ? { zone: 'left_side', zoneIndex: 6 }
      : { zone: 'right_side', zoneIndex: 7 };
  }

  return { zone: 'driveline', zoneIndex: 9 };
}

/**
 * Computes maximum damage value across `damageZones[0..9]`.
 */
export function getMaxDamageZone(damageZones: DamageZoneTuple): number {
  let maxVal = 0;
  for (let i = 0; i < 10; i++) {
    const v = damageZones[i] ?? 0;
    if (v > maxVal) maxVal = v;
  }
  return maxVal;
}

/**
 * Evaluates terminal `COOKED BEYOND REPAIR` trigger conditions (03_SPEC §3):
 * - `engineTempC >= engineMaxSafeTempC + 24` -> `'overheat'`
 * - `frameIntegrity <= 0.15` (>45 kN·s cumulative normal impulse) -> `'frame'`
 * - `damageZones[9] >= 0.95` (driveline severed) -> `'driveline'`
 * - `fuelLiters <= 0` -> `'fuel'`
 */
export function detectCookedCause(
  state: Pick<
    IVehicleRuntimeState,
    'isCooked' | 'cookedReason' | 'engineTempC' | 'engineBlown' | 'frameIntegrity' | 'damageZones' | 'fuelLiters'
  >,
  engineMaxSafeTempC: number
): CookedCause | null {
  if (state.isCooked && state.cookedReason) {
    return state.cookedReason;
  }
  if (state.engineTempC >= engineMaxSafeTempC + DAMAGE_COOKED_OVERHEAT_DELTA_C || state.engineBlown) {
    return 'overheat';
  }
  if (state.frameIntegrity <= DAMAGE_COOKED_FRAME_INTEGRITY_MAX) {
    return 'frame';
  }
  if ((state.damageZones[9] ?? 0) >= DAMAGE_COOKED_DRIVELINE_MIN) {
    return 'driveline';
  }
  if (state.fuelLiters <= 0) {
    return 'fuel';
  }
  return null;
}

/**
 * Evaluates the gapless Phase 1 damage severity band (03_SPEC §3):
 * - `healthy`: `[0, 0.20)` and not overheated
 * - `hurt`:    `[0.20, 0.55)`
 * - `limping`: `[0.55, 0.95)` OR `engineTempC >= engineMaxSafeTempC` OR `engineLimpMode`
 * - `cooked`:  terminal DNF (`overheat`, `frame <= 0.15`, `damageZones[9] >= 0.95`, or `fuel <= 0`)
 */
export function evaluateDamageSeverity(
  state: Pick<
    IVehicleRuntimeState,
    | 'isCooked'
    | 'cookedReason'
    | 'engineTempC'
    | 'engineLimpMode'
    | 'engineBlown'
    | 'frameIntegrity'
    | 'damageZones'
    | 'fuelLiters'
  >,
  engineMaxSafeTempC: number
): { severity: DamageSeverity; cookedCause: CookedCause | null } {
  const cookedCause = detectCookedCause(state, engineMaxSafeTempC);
  if (cookedCause !== null) {
    return { severity: 'cooked', cookedCause };
  }

  const maxZone = getMaxDamageZone(state.damageZones);
  if (
    maxZone >= DAMAGE_LIMP_MIN ||
    state.engineTempC >= engineMaxSafeTempC ||
    state.engineLimpMode
  ) {
    return { severity: 'limping', cookedCause: null };
  }

  if (maxZone >= DAMAGE_HURT_MIN) {
    return { severity: 'hurt', cookedCause: null };
  }

  return { severity: 'healthy', cookedCause: null };
}

/**
 * Synchronizes `state.damageSeverity`, `state.isCooked`, `state.cookedReason`, and
 * terminal DNF cutoffs (`gear = 0`, `clutchEngagement = 0`, emit `vehicle:cooked` once).
 */
export function syncDamageBandAndCookedState(
  state: IVehicleRuntimeState,
  vehicle: Pick<ICompiledVehicle, 'engineMaxSafeTempC'>,
  events?: ITypedEventBus | null
): DamageSeverity {
  const wasCooked = state.isCooked;
  const { severity, cookedCause } = evaluateDamageSeverity(state, vehicle.engineMaxSafeTempC);
  state.damageSeverity = severity;

  if (severity === 'cooked' && cookedCause !== null) {
    state.isCooked = true;
    state.cookedReason = cookedCause;
    state.engineLimpMode = true;
    if (cookedCause === 'overheat') {
      state.engineBlown = true;
    }
    state.gear = 0;
    state.isShifting = false;
    state.shiftTimerS = 0;
    state.shiftProgress01 = 0;
    state.shiftDirection = 0;
    state.clutchEngagement = 0;
    state.engineTorqueNm = 0;
    state.enginePowerHp = 0;
    state.engineLoad = 0;
    state.turboBoostBar = 0;

    if (!wasCooked && events) {
      events.emit('vehicle:cooked', {
        reason: cookedCause,
        vehicleId: state.vehicleId,
        tick: state.simTick,
        engineTempC: state.engineTempC,
        frameIntegrity: state.frameIntegrity,
        drivelineDamage: state.damageZones[9] ?? 0,
        fuelLiters: state.fuelLiters,
      });
    }
  }

  return severity;
}

export interface INormalImpulseResult {
  applied: boolean;
  zone: DamageZoneId;
  zoneIndex: number;
  intensity01: number;
  normalImpulseNs: number;
}

/**
 * Applies normal-impulse structural damage with the Phase 1 wall-scrape filter (03_SPEC §3):
 * - Ignores impulses `<= 3500 N·s` (`DAMAGE_NORMAL_IMPULSE_MIN_NS`) and enforces `0.20 s` cooldown.
 * - Accumulates `cumulativeNormalImpulseNs` and reduces `frameIntegrity` linearly so `>45 kN·s` hits `<= 0.15`.
 * - Projects contact point into `damageZones[0..9]` (`[9] = driveline`).
 */
export function applyNormalImpulseDamage(
  state: IVehicleRuntimeState,
  localContactPoint: Vec3,
  normalImpulseNs: number,
  hullHalfExtents: Vec3,
  simTimeS: number,
  impactDamageMult: number,
  vehicle: Pick<ICompiledVehicle, 'engineMaxSafeTempC'>,
  events?: ITypedEventBus | null,
  localImpulseDir?: Vec3
): INormalImpulseResult {
  const target = projectHullContactToDamageZone(localContactPoint, hullHalfExtents, localImpulseDir);

  if (
    !Number.isFinite(normalImpulseNs) ||
    normalImpulseNs <= DAMAGE_NORMAL_IMPULSE_MIN_NS ||
    simTimeS - state.lastDamageImpulseTimeS < DAMAGE_IMPULSE_COOLDOWN_S - 1e-6
  ) {
    return {
      applied: false,
      zone: target.zone,
      zoneIndex: target.zoneIndex,
      intensity01: 0,
      normalImpulseNs: Math.max(0, normalImpulseNs),
    };
  }

  const effectiveImpulseNs = normalImpulseNs;
  const intensity01 = clamp(
    (effectiveImpulseNs - DAMAGE_NORMAL_IMPULSE_MIN_NS) / 22000,
    0.08,
    1.0
  );

  state.lastDamageImpulseTimeS = simTimeS;
  state.cumulativeNormalImpulseNs += effectiveImpulseNs;
  state.frameIntegrity = clamp(
    1 - (state.cumulativeNormalImpulseNs / FRAME_COOKED_CUMULATIVE_IMPULSE_NS) * 0.85,
    0,
    1
  );

  const mult = clamp(impactDamageMult, 0.5, 2.0);
  const damageAdd = clamp(intensity01 * 0.42 * mult, 0.05, 0.65);

  state.damageZones[target.zoneIndex] = clamp(
    (state.damageZones[target.zoneIndex] ?? 0) + damageAdd,
    0,
    1
  );

  if (target.secondaryIndex !== undefined && intensity01 > 0.22) {
    state.damageZones[target.secondaryIndex] = clamp(
      (state.damageZones[target.secondaryIndex] ?? 0) + damageAdd * 0.52,
      0,
      1
    );
  }

  // Severe front/rear/underbody impacts also transmit shock into driveline (`damageZones[9]`)
  if (
    intensity01 > 0.48 &&
    target.zoneIndex !== 9 &&
    target.secondaryIndex !== 9 &&
    (target.zoneIndex === 4 || target.zoneIndex === 5 || target.zoneIndex <= 3)
  ) {
    state.damageZones[9] = clamp((state.damageZones[9] ?? 0) + damageAdd * 0.22, 0, 1);
  }

  syncDamageBandAndCookedState(state, vehicle, events);

  return {
    applied: true,
    zone: target.zone,
    zoneIndex: target.zoneIndex,
    intensity01,
    normalImpulseNs: effectiveImpulseNs,
  };
}

/**
 * Resets all Phase 1 damage, COOKED, coolant, and frame integrity fields cleanly on `vehicle:reset`.
 */
export function resetVehicleDamageState(
  state: IVehicleRuntimeState,
  vehicle?: Pick<ICompiledVehicle, 'coolantCapacityL'> | null
): void {
  for (let i = 0; i < 10; i++) {
    state.damageZones[i] = 0;
  }
  state.damageSeverity = 'healthy';
  state.isCooked = false;
  state.cookedReason = null;
  state.frameIntegrity = 1.0;
  state.coolantLiters = vehicle?.coolantCapacityL ?? DEFAULT_COOLANT_CAPACITY_L;
  state.cumulativeNormalImpulseNs = 0;
  state.lastDamageImpulseTimeS = -10;
  state.lastImpact = null;
  state.engineLimpMode = false;
  state.engineBlown = false;
}
