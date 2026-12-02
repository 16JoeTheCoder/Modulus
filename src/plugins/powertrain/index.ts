import {
  DEFAULT_BALANCE_CONFIG,
  getGearboxShiftDurationSeconds,
  normalizeGearboxFamily,
  type EngineLayout,
  type ICompiledVehicle,
  type IDynoPoint,
  type IEngineContext,
  type IGlobalBalanceConfig,
  type IInputState,
  type IModulusPlugin,
  type IVehicleRuntimeState,
  type PropulsionType,
  type WheelIndex,
} from '../../core/types';
import { syncDamageBandAndCookedState } from '../physics-rapier/damageModel';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export interface DynoSample {
  torqueNm: number;
  boostBar: number;
}

/**
 * Shared dyno curve linear interpolator used by both 120Hz PowertrainPlugin and <2ms 1D Micro-Bench.
 */
export function sampleDynoCurve(curve: IDynoPoint[], rpm: number, out?: DynoSample): DynoSample {
  const res = out ?? { torqueNm: 180, boostBar: 0 };
  const len = curve.length;
  if (len === 0) {
    res.torqueNm = 180;
    res.boostBar = 0;
    return res;
  }
  if (rpm <= curve[0].rpm) {
    const p0 = curve[0];
    const ratio = clamp(rpm / Math.max(1, p0.rpm), 0.35, 1.0);
    res.torqueNm = p0.torqueNm * (0.62 + 0.38 * ratio);
    res.boostBar = p0.boostBar * ratio;
    return res;
  }
  const last = curve[len - 1];
  if (rpm >= last.rpm) {
    const over = rpm - last.rpm;
    const taper = Math.max(0.1, 1 - over / 600);
    res.torqueNm = last.torqueNm * taper;
    res.boostBar = last.boostBar;
    return res;
  }

  const estIdx = Math.floor((rpm - curve[0].rpm) / 250);
  let i = clamp(estIdx, 0, len - 2);
  while (i > 0 && curve[i].rpm > rpm) i--;
  while (i < len - 2 && curve[i + 1].rpm < rpm) i++;

  const a = curve[i];
  const b = curve[i + 1];
  const span = Math.max(1, b.rpm - a.rpm);
  const t = clamp((rpm - a.rpm) / span, 0, 1);

  res.torqueNm = a.torqueNm + (b.torqueNm - a.torqueNm) * t;
  res.boostBar = a.boostBar + (b.boostBar - a.boostBar) * t;
  return res;
}

/**
 * Ratio-based auto-shift band computation off `(idleRpm, redlineRpm)` (03_SPEC §2):
 * - Diesels shift cleanly inside `[3500, 4200]` RPM rather than hanging past peak torque.
 * - Gasoline / 48V Mild Hybrid shift smoothly near `redlineRpm` with ratio-scaled downshift bands.
 */
export function computeAutoShiftThresholds(
  idleRpm: number,
  redlineRpm: number,
  revLimiterRpm: number,
  propulsion: PropulsionType,
  engineLayout?: EngineLayout
): {
  upshiftRpm: number;
  downshiftCeilingRpm: number;
  lowBandFracAccel: number;
  lowBandFracCruise: number;
  lowBandFracBrake: number;
} {
  const isDiesel = propulsion === 'diesel' || engineLayout === 'I4 Diesel';
  const span = Math.max(1200, redlineRpm - idleRpm);

  if (isDiesel) {
    const rawUp = idleRpm + span * 0.90;
    const maxSafeUp = Math.min(4200, revLimiterRpm - 140);
    const upshiftRpm = clamp(rawUp, Math.min(3500, maxSafeUp), maxSafeUp);
    return {
      upshiftRpm,
      downshiftCeilingRpm: idleRpm + span * 0.72,
      lowBandFracAccel: 0.26,
      lowBandFracCruise: 0.34,
      lowBandFracBrake: 0.46,
    };
  }

  const upshiftRpm = Math.min(revLimiterRpm - 160, idleRpm + span * 0.99);
  return {
    upshiftRpm,
    downshiftCeilingRpm: idleRpm + span * 0.75,
    lowBandFracAccel: 0.24,
    lowBandFracCruise: 0.32,
    lowBandFracBrake: 0.44,
  };
}

/**
 * Shared engine internal friction / engine-braking torque (N·m, <= 0).
 */
export function computeEngineFrictionTorqueNm(
  engineRpm: number,
  idleRpm: number,
  revLimiterRpm: number,
  displacementL: number,
  effectiveThrottle: number
): number {
  const rpmFrac = clamp(
    (engineRpm - idleRpm) / Math.max(500, revLimiterRpm - idleRpm),
    0,
    1.2
  );
  const engineBrakeScale = 16 + displacementL * 13;
  const closedThrottleFrac = 1 - effectiveThrottle * 0.85;
  return -engineBrakeScale * (0.18 + 0.82 * rpmFrac) * closedThrottleFrac;
}

/**
 * Smooth 48V Mild Hybrid ISG regen taper before rear wheel lockup (03_SPEC §2):
 * `regenScale = clamp((rearSlipRatio + 0.08) / 0.04, 0, 1)` — ABS/EBD-coupled, zero 60Hz chatter.
 */
export function computeIsgRegenScale(rearSlipRatio: number): number {
  return clamp((rearSlipRatio + 0.08) / 0.04, 0, 1);
}

/**
 * Computes 48V Mild Hybrid ISG torque-fill assist (N·m at flywheel, torque-fill ONLY — never EV drive).
 */
export function computeIsgTorqueFillNm(
  vehicle: Pick<ICompiledVehicle, 'propulsion' | 'isgTorqueNm' | 'isgPowerKw' | 'idleRpm' | 'redlineRpm'>,
  engineRpm: number,
  effectiveThrottle: number
): number {
  const maxIsgTorque = vehicle.isgTorqueNm ?? 0;
  const maxIsgKw = vehicle.isgPowerKw ?? 0;
  if (vehicle.propulsion !== 'mild_hybrid_48v' || maxIsgTorque <= 0 || maxIsgKw <= 0 || effectiveThrottle <= 0.05) {
    return 0;
  }
  const omega = Math.max(80, (engineRpm * 2 * Math.PI) / 60);
  const rpmSpan = Math.max(1500, vehicle.redlineRpm - vehicle.idleRpm);
  // Strong low-RPM torque-fill tapering off cleanly toward redline
  const fillFrac = clamp(1 - ((engineRpm - vehicle.idleRpm) / (rpmSpan * 0.88)) * 0.85, 0.15, 1.0);
  const powerCapNm = (maxIsgKw * 1000) / omega;
  return Math.min(maxIsgTorque * fillFrac, powerCapNm) * effectiveThrottle;
}

function distributeAxleDifferential(
  axleTorqueNm: number,
  omegaLeft: number,
  omegaRight: number,
  diffType: ICompiledVehicle['build']['drivetrain']['differentialType'],
  accelLockPct: number,
  decelLockPct: number,
  isForwardDrive: boolean
): [number, number] {
  const halfTorque = axleTorqueNm * 0.5;
  const deltaOmega = omegaLeft - omegaRight;
  const isAccel = isForwardDrive ? axleTorqueNm >= 0 : axleTorqueNm <= 0;
  const absTorque = Math.abs(axleTorqueNm);

  let lockTorque = 0;
  const stabilityCap = Math.abs(deltaOmega) * 28;

  if (diffType === 'Open') {
    lockTorque = clamp(deltaOmega * 3.0, -20, 20);
  } else if (diffType === 'Torsen') {
    const lockFrac = (isAccel ? accelLockPct : decelLockPct * 0.35) / 100;
    const maxBiasTransfer = absTorque * clamp(lockFrac * 0.52, 0, 0.42);
    const desired = maxBiasTransfer * Math.tanh(deltaOmega * 0.25);
    lockTorque = clamp(desired, -stabilityCap, stabilityCap);
  } else {
    let lockFrac = 0;
    let preloadNm = 0;
    if (diffType === '1-Way LSD') {
      lockFrac = isAccel ? accelLockPct / 100 : 0.04;
      preloadNm = 30;
    } else if (diffType === '1.5-Way LSD') {
      lockFrac = isAccel ? accelLockPct / 100 : (decelLockPct / 100) * 0.55;
      preloadNm = 45;
    } else {
      lockFrac = isAccel ? accelLockPct / 100 : decelLockPct / 100;
      preloadNm = 60;
    }

    const rampTransfer = absTorque * lockFrac * 0.62;
    const totalLockCap = Math.min(preloadNm + rampTransfer, stabilityCap);
    const viscousLock = deltaOmega * (16 + lockFrac * 20);
    lockTorque = clamp(viscousLock, -totalLockCap, totalLockCap);
  }

  return [halfTorque - lockTorque, halfTorque + lockTorque];
}

export class PowertrainPlugin implements IModulusPlugin {
  public readonly id = 'powertrain';
  public readonly version = '2.1.0';
  public readonly priority = 40;

  private ctx: IEngineContext | null = null;
  private vehicle: ICompiledVehicle | null = null;
  private balanceConfig: IGlobalBalanceConfig = DEFAULT_BALANCE_CONFIG;
  private unsubscribeReset: (() => void) | null = null;

  private pendingTargetGear: number | null = null;
  private revLimiterCutTimerS = 0;
  private autoShiftCooldownS = 0;

  public init(ctx: IEngineContext): void {
    this.ctx = ctx;
    this.vehicle = ctx.getCompiledVehicle();
    this.balanceConfig = ctx.getBalanceConfig();
    this.unsubscribeReset = ctx.events.on('vehicle:reset', () => {
      this.resetInternalState();
    });
  }

  public onBalanceConfigUpdated(config: IGlobalBalanceConfig): void {
    this.balanceConfig = config;
  }

  public onBuildCompiled(vehicle: ICompiledVehicle): void {
    this.vehicle = vehicle;
    this.pendingTargetGear = null;
  }

  private resetInternalState(): void {
    this.pendingTargetGear = null;
    this.revLimiterCutTimerS = 0;
    this.autoShiftCooldownS = 0;
    const state = this.ctx?.getRuntimeState();
    const vehicle = this.vehicle ?? this.ctx?.getCompiledVehicle();
    if (state) {
      state.isShifting = false;
      state.shiftTimerS = 0;
      state.shiftProgress01 = 0;
      state.shiftDirection = 0;
      state.clutchEngagement = 1;
      state.activeShiftDurationS = vehicle
        ? getGearboxShiftDurationSeconds(vehicle.build.drivetrain.gearboxType)
        : 0.180;
    }
  }

  public onPhysicsStep(dt: number, state: IVehicleRuntimeState, input: IInputState): void {
    const vehicle = this.vehicle ?? this.ctx?.getCompiledVehicle();
    if (!vehicle) return;

    const { build } = vehicle;
    const gearboxFamily = vehicle.gearboxFamily ?? normalizeGearboxFamily(build.drivetrain.gearboxType);
    const lockedShiftDurationS = getGearboxShiftDurationSeconds(gearboxFamily);
    state.activeShiftDurationS = lockedShiftDurationS;

    // Sync gapless damage/COOKED state first so terminal DNF kills powertrain cleanly
    syncDamageBandAndCookedState(state, vehicle, this.ctx?.events);
    if (state.isCooked) {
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
      state.engineRpm = Math.max(0, state.engineRpm - 1800 * dt);
      for (let i = 0; i < 4; i++) {
        state.wheels[i].driveTorqueNm = 0;
      }
      return;
    }

    const gearRatios = build.drivetrain.gearRatios;
    const maxGear = gearRatios.length;
    const finalDrive = build.drivetrain.finalDriveRatio;
    const drivetrain = build.chassis.drivetrain;

    const drivenIndices: WheelIndex[] =
      drivetrain === 'FF'
        ? [0, 1]
        : drivetrain === 'AWD'
          ? [0, 1, 2, 3]
          : [2, 3];

    let avgDrivenOmega = 0;
    let groundedDrivenCount = 0;
    let maxDrivenSlip = 0;
    for (let i = 0; i < drivenIndices.length; i++) {
      const w = state.wheels[drivenIndices[i]];
      avgDrivenOmega += w.angularVelocityRadS;
      if (w.grounded) groundedDrivenCount++;
      const absSlip = Math.abs(w.slipRatio);
      if (absSlip > maxDrivenSlip) maxDrivenSlip = absSlip;
    }
    avgDrivenOmega /= drivenIndices.length;

    // 1. Timers
    if (this.revLimiterCutTimerS > 0) {
      this.revLimiterCutTimerS = Math.max(0, this.revLimiterCutTimerS - dt);
    }
    if (this.autoShiftCooldownS > 0) {
      this.autoShiftCooldownS = Math.max(0, this.autoShiftCooldownS - dt);
    }

    // Identical torque-cut shift duration for Manual AND Auto (07_SPEC §2 Auto-Trans Parity Rule)
    const startShift = (nextGear: number, isManual: boolean) => {
      const clampedGear = clamp(nextGear, -1, maxGear);
      if (clampedGear === state.gear) return;
      this.pendingTargetGear = clampedGear;
      state.isShifting = true;
      state.shiftDirection = clampedGear > state.gear ? 1 : -1;
      state.activeShiftDurationS = lockedShiftDurationS;
      state.shiftTimerS = lockedShiftDurationS;
      state.shiftProgress01 = 0;
      this.autoShiftCooldownS = isManual ? 1.25 : 0.4;
    };

    // 2. Deterministic Standstill Reverse-on-Fresh-Press State Machine
    const vFwd = state.localVelocity.z;
    const atStandstill = Math.abs(vFwd) <= 0.35;

    if (!state.aiEnabled) {
      if (state.gear === -1) {
        state.reverseState = 'reverse';
        if (input.throttle > 0.12 && vFwd >= -0.35) {
          state.reverseState = 'forward';
          if (!state.isShifting) startShift(1, false);
        }
      } else {
        if (vFwd > 0.4) {
          state.reverseState = 'forward';
        } else if (atStandstill) {
          if (state.reverseState === 'forward' && input.brake > 0.08) {
            state.reverseState = 'stopped_brake_held';
          } else if (state.reverseState === 'stopped_brake_held' && input.brake < 0.06) {
            state.reverseState = 'reverse_ready';
          } else if (state.reverseState === 'forward' && input.brake < 0.06) {
            state.reverseState = 'reverse_ready';
          } else if (
            state.reverseState === 'reverse_ready' &&
            (input.brakeFreshPress || input.reverseRequest || input.brake > 0.25) &&
            input.throttle < 0.08
          ) {
            state.reverseState = 'reverse';
            if (!state.isShifting) {
              state.gear = -1;
              this.pendingTargetGear = null;
              state.shiftDirection = -1;
            }
          }
        }
      }
    } else {
      state.reverseState = state.gear === -1 ? 'reverse' : 'forward';
    }

    // 3. Shift state machine & gear selection (Manual + Auto Transmission Parity)
    if (state.isShifting) {
      state.shiftTimerS -= dt;
      if (state.shiftTimerS <= 0) {
        state.isShifting = false;
        state.shiftTimerS = 0;
        state.shiftProgress01 = 0;
        if (this.pendingTargetGear !== null) {
          state.gear = this.pendingTargetGear;
          this.pendingTargetGear = null;
        }
        state.shiftDirection = 0;
      } else {
        state.shiftProgress01 = clamp(
          1 - state.shiftTimerS / Math.max(0.01, state.activeShiftDurationS),
          0,
          1
        );
      }
    } else {
      state.shiftDirection = 0;
      state.shiftProgress01 = 0;
      if (input.gearUp) {
        if (state.gear < maxGear) {
          const next = state.gear === -1 ? 1 : state.gear + 1;
          if (next >= 1) state.reverseState = 'forward';
          startShift(next, true);
        }
      } else if (input.gearDown) {
        if (state.gear > -1) {
          if (state.gear === 1 && vFwd > 2.5) {
            // Prevent accidental reverse engagement at forward road speed
          } else {
            const next = state.gear === 1 ? -1 : state.gear - 1;
            if (next === -1) state.reverseState = 'reverse';
            startShift(next, true);
          }
        }
      } else if (
        this.autoShiftCooldownS <= 0 &&
        (state.transmissionMode === 'auto' || state.aiEnabled)
      ) {
        if (state.gear === 0 && input.throttle > 0.2) {
          startShift(1, false);
        } else if (state.gear >= 1) {
          const thresholds = computeAutoShiftThresholds(
            vehicle.idleRpm,
            vehicle.redlineRpm,
            vehicle.revLimiterRpm,
            vehicle.propulsion,
            build.engine.layout
          );
          const hitLimiterEmergency = state.engineRpm >= vehicle.revLimiterRpm - 60;
          if (
            state.gear < maxGear &&
            input.throttle > 0.25 &&
            groundedDrivenCount > 0 &&
            ((state.engineRpm >= thresholds.upshiftRpm && maxDrivenSlip < 0.32) || hitLimiterEmergency)
          ) {
            startShift(state.gear + 1, false);
          } else if (state.gear > 1) {
            const lowerRatio = gearRatios[state.gear - 2] * finalDrive;
            const projectedRpm = Math.abs(avgDrivenOmega * lowerRatio * 60) / (2 * Math.PI);
            const bandFrac =
              input.brake > 0.2
                ? thresholds.lowBandFracBrake
                : input.throttle > 0.7
                  ? thresholds.lowBandFracAccel
                  : thresholds.lowBandFracCruise;
            const lowBandRpm =
              vehicle.idleRpm + Math.max(1200, vehicle.redlineRpm - vehicle.idleRpm) * bandFrac;

            if (state.engineRpm < lowBandRpm && projectedRpm < thresholds.downshiftCeilingRpm) {
              startShift(state.gear - 1, false);
            }
          }
        }
      }
    }

    const activeGearRatio =
      state.gear === 0
        ? 0
        : state.gear === -1
          ? -(gearRatios[0] * 0.85)
          : gearRatios[clamp(state.gear - 1, 0, maxGear - 1)] ?? 1.0;
    const totalRatio = activeGearRatio * finalDrive;

    // 4. Dyno lookup & Dynamic Turbo Boost Spool
    const dyno = sampleDynoCurve(vehicle.dynoCurve, state.engineRpm);
    const aspiration = build.engine.aspiration;

    const isReversing = state.gear === -1 && state.reverseState === 'reverse';
    const rawDriveCmd = isReversing
      ? clamp(input.brake, 0, 1) * (Math.abs(vFwd) > 7.5 ? 0.12 : 0.78)
      : clamp(input.throttle, 0, 1);

    let effectiveThrottle = rawDriveCmd;
    if (state.isShifting) {
      const isDownshift = this.pendingTargetGear !== null && this.pendingTargetGear < state.gear;
      effectiveThrottle = isDownshift ? 0.28 : 0.0;
    }

    const turboLagMult = Math.max(0.25, this.balanceConfig.physics_bias.turbo_lag_mult);
    let boostGain = 0.72;

    if (aspiration === 'Naturally Aspirated') {
      state.turboBoostBar = 0;
    } else if (aspiration === 'Supercharger') {
      boostGain = 0.62;
      const targetBoost = dyno.boostBar * (0.2 + 0.8 * effectiveThrottle);
      const rate = 18.0 / Math.sqrt(turboLagMult);
      state.turboBoostBar += (targetBoost - state.turboBoostBar) * Math.min(1, rate * dt);
    } else {
      const baseSpoolRate = aspiration === 'Twin-Turbo' ? 5.8 : 3.8;
      const spoolUpRate = baseSpoolRate / turboLagMult;
      const isFlatShift = state.isShifting && lockedShiftDurationS <= 0.095;
      const spoolDownRate = isFlatShift ? 1.8 : 6.2;

      const targetBoost =
        state.engineBlown || state.fuelLiters <= 0
          ? 0
          : dyno.boostBar * (0.1 + 0.9 * effectiveThrottle);

      const rate = targetBoost >= state.turboBoostBar ? spoolUpRate : spoolDownRate;
      state.turboBoostBar += (targetBoost - state.turboBoostBar) * Math.min(1, rate * dt);
      state.turboBoostBar = clamp(state.turboBoostBar, 0, vehicle.maxBoostBar);
    }

    // 5. Engine Torque Calculation (soft rev limiter, 48V ISG torque-fill, limp mode, driveline damage)
    const dynoBoostMult = 1 + dyno.boostBar * boostGain;
    const liveBoostMult = 1 + state.turboBoostBar * boostGain;
    const dynamicWotTorqueNm = dyno.torqueNm * (liveBoostMult / Math.max(0.5, dynoBoostMult));

    // Progressive soft rev-limiter taper over final 160 RPM before hard fuel cut
    let limiterScale = 1.0;
    if (state.engineRpm >= vehicle.revLimiterRpm) {
      this.revLimiterCutTimerS = 0.024;
      limiterScale = 0;
    } else if (state.engineRpm > vehicle.revLimiterRpm - 160) {
      limiterScale = clamp((vehicle.revLimiterRpm - state.engineRpm) / 160, 0.15, 1.0);
    }

    // Gentle traction-control assist in Beginner / Sport presets (0 intervention in Pro)
    let tcScale = 1.0;
    const tractionAssist = this.balanceConfig.physics_bias.traction_assist;
    if (tractionAssist > 0 && !state.aiEnabled && state.assistPreset !== 'pro' && state.gear >= 1 && effectiveThrottle > 0.15) {
      const beginner = state.assistPreset === 'beginner';
      const tcThresh = (beginner ? 0.30 : 0.44) - tractionAssist * 0.15;
      if (maxDrivenSlip > tcThresh) {
        const excess = maxDrivenSlip - tcThresh;
        const correction = excess * tractionAssist * (beginner ? 3.0 : 1.9);
        tcScale = clamp(1 - correction, 0.32, 1.0);
      }
    }

    let combustionTorqueNm = 0;
    const canFire =
      !state.engineBlown &&
      !state.isCooked &&
      state.fuelLiters > 0.0001 &&
      this.revLimiterCutTimerS <= 0;

    if (canFire) {
      const isgTorqueFillNm = computeIsgTorqueFillNm(vehicle, state.engineRpm, effectiveThrottle);
      combustionTorqueNm =
        (dynamicWotTorqueNm * effectiveThrottle + isgTorqueFillNm) * limiterScale * tcScale;

      if (state.engineLimpMode || state.damageSeverity === 'limping') {
        combustionTorqueNm *= 0.65;
      }

      if (state.engineRpm < vehicle.idleRpm + 120) {
        const deficit = clamp((vehicle.idleRpm + 120 - state.engineRpm) / 450, 0, 1);
        combustionTorqueNm = Math.max(combustionTorqueNm, dynamicWotTorqueNm * 0.25 * deficit);
      }
    }

    const engineFrictionTorqueNm = computeEngineFrictionTorqueNm(
      state.engineRpm,
      vehicle.idleRpm,
      vehicle.revLimiterRpm,
      build.engine.displacementL,
      effectiveThrottle
    );

    const netEngineTorqueNm = combustionTorqueNm + engineFrictionTorqueNm;

    // 6. Clutch Engagement Profile (07_SPEC §2) & Rigid Clutch Lock (03_SPEC §2)
    const wheelImpliedRpm = (avgDrivenOmega * totalRatio * 60) / (2 * Math.PI);
    const inGear = state.gear !== 0 && !state.isShifting;
    const manualClutch = 1 - clamp(input.clutch, 0, 1);

    if (state.gear === 0) {
      state.clutchEngagement = 0;
    } else if (state.isShifting) {
      if (gearboxFamily === 'h_pattern') {
        // 07_SPEC §2: Clutch foot (1 - clutchEngagement) ramps 0->1 (0-35%), holds 1 (35-65%), 1->0 (65-100%)
        const p = state.shiftProgress01;
        if (p < 0.35) {
          state.clutchEngagement = clamp(1 - p / 0.35, 0, 1);
        } else if (p <= 0.65) {
          state.clutchEngagement = 0;
        } else {
          state.clutchEngagement = clamp((p - 0.65) / 0.35, 0, 1);
        }
      } else if (gearboxFamily === 'sequential') {
        // Standing launch only (`speedMs < 4.2`); rolling sequential shifts keep clutch engaged
        state.clutchEngagement = state.speedMs < 4.2 ? 0.2 : manualClutch;
      } else {
        // 7-Spd DCT: dual-clutch paddles, left foot rests on dead-pedal (`clutchEngagement = 1`)
        state.clutchEngagement = manualClutch;
      }
    } else {
      if (Math.abs(state.gear) === 1 && Math.abs(vFwd) < 2.6) {
        if (gearboxFamily === 'dct_7') {
          state.clutchEngagement = manualClutch;
        } else {
          const launchProgress = clamp(Math.abs(vFwd) / 2.2, 0, 1);
          const launchEngage =
            effectiveThrottle > 0.05
              ? clamp(0.78 + 0.22 * launchProgress, 0.78, 1.0)
              : clamp(launchProgress, 0.15, 1.0);
          state.clutchEngagement = manualClutch * launchEngage;
        }
      } else {
        state.clutchEngagement = Math.min(manualClutch, Math.min(1, state.clutchEngagement + dt * 24));
      }
    }

    const engineInertia = Math.max(0.08, vehicle.engineRotationalInertiaKgM2);
    const omegaEngine = (state.engineRpm * 2 * Math.PI) / 60;

    if (!inGear || state.clutchEngagement < 0.05 || groundedDrivenCount === 0) {
      const alphaEng = netEngineTorqueNm / engineInertia;
      const nextOmega = omegaEngine + alphaEng * dt;
      state.engineRpm = (nextOmega * 60) / (2 * Math.PI);
    } else {
      const launchRpmCap = vehicle.propulsion === 'diesel' ? 1150 : 2100;
      const launchRpm = vehicle.idleRpm + launchRpmCap * effectiveThrottle;
      const slipBlend =
        Math.abs(state.gear) === 1 && wheelImpliedRpm < launchRpm
          ? clamp((launchRpm - wheelImpliedRpm) / 500, 0, 1)
          : 0;

      if (state.clutchEngagement >= 0.95 && slipBlend === 0) {
        // RIGID CLUTCH LOCK (03_SPEC §2): eliminates +452 RPM phantom clutch slip (<15 RPM slip)
        state.engineRpm = wheelImpliedRpm;
      } else {
        // Smooth launch RPM slip band holding launchRpm until wheelImpliedRpm catches up (zero bogging)
        const launchTargetRpm = Math.max(vehicle.idleRpm * 0.88, launchRpm, wheelImpliedRpm);
        const targetOmega = (launchTargetRpm * 2 * Math.PI) / 60;
        const lockStrength = clamp(state.clutchEngagement * 24 * dt, 0, 0.95);
        const coupledOmega = omegaEngine + (targetOmega - omegaEngine) * lockStrength;
        state.engineRpm = (coupledOmega * 60) / (2 * Math.PI);
      }
    }

    state.engineRpm = clamp(
      state.engineRpm,
      state.engineBlown ? 0 : vehicle.idleRpm * 0.8,
      vehicle.revLimiterRpm + 180
    );

    state.engineTorqueNm = netEngineTorqueNm;
    state.enginePowerHp = Math.max(0, (combustionTorqueNm * state.engineRpm) / 7127);
    state.engineLoad = clamp(
      canFire
        ? effectiveThrottle * (0.35 + 0.65 * clamp(combustionTorqueNm / Math.max(40, vehicle.peakTorqueNm), 0, 1.2))
        : 0,
      0,
      1
    );

    // 7. Dynamic Fuel Consumption & Fuel-Dry COOKED check
    if (!state.engineBlown && state.fuelLiters > 0) {
      const powerFrac = clamp(state.enginePowerHp / Math.max(1, vehicle.peakPowerHp), 0, 1.25);
      const burnRateLPerS = vehicle.fuelBurnRateLPerSecAtMaxPower * (0.035 + 0.965 * powerFrac);
      state.fuelLiters = Math.max(0, state.fuelLiters - burnRateLPerS * dt);
      if (state.fuelLiters <= 0) {
        syncDamageBandAndCookedState(state, vehicle, this.ctx?.events);
      }
    }

    // 8. Wheel Drive Torque Distribution, Differential Vectoring & Smooth 48V ISG Regen Taper
    for (let i = 0; i < 4; i++) {
      state.wheels[i].driveTorqueNm = 0;
    }

    // Phase 1 Hurt/Limping driveline drag penalty (-15% in hurt, worsens slightly toward 0.95)
    const drivelineZone = clamp(state.damageZones[9] ?? 0, 0, 1);
    const bandDrivelineMult =
      state.damageSeverity === 'hurt'
        ? 0.85
        : state.damageSeverity === 'limping'
          ? 0.85 * (1 - clamp((drivelineZone - 0.55) / 0.45, 0, 1) * 0.25)
          : 1.0 - drivelineZone * 0.15;

    if (!state.isCooked && inGear && state.clutchEngagement > 0.02 && Math.abs(totalRatio) > 0.01) {
      let totalWheelTorqueNm =
        netEngineTorqueNm *
        totalRatio *
        vehicle.drivetrainLossEfficiency *
        bandDrivelineMult *
        state.clutchEngagement;

      if (state.gear >= 1 && Math.abs(avgDrivenOmega) < 0.8 && totalWheelTorqueNm < 0) {
        totalWheelTorqueNm *= clamp(Math.abs(avgDrivenOmega) / 0.8, 0, 1);
      } else if (state.gear === -1 && Math.abs(avgDrivenOmega) < 0.8 && totalWheelTorqueNm > 0) {
        totalWheelTorqueNm *= clamp(Math.abs(avgDrivenOmega) / 0.8, 0, 1);
      }

      const diffType = build.drivetrain.differentialType;
      const accelLock = build.drivetrain.diffAccelLockPct;
      const decelLock = build.drivetrain.diffDecelLockPct;
      const isForward = state.gear > 0;

      if (drivetrain === 'FF') {
        const [tFL, tFR] = distributeAxleDifferential(
          totalWheelTorqueNm,
          state.wheels[0].angularVelocityRadS,
          state.wheels[1].angularVelocityRadS,
          diffType,
          accelLock,
          decelLock,
          isForward
        );
        state.wheels[0].driveTorqueNm = tFL;
        state.wheels[1].driveTorqueNm = tFR;
      } else if (drivetrain === 'AWD') {
        const avgFront = 0.5 * (state.wheels[0].angularVelocityRadS + state.wheels[1].angularVelocityRadS);
        const avgRear = 0.5 * (state.wheels[2].angularVelocityRadS + state.wheels[3].angularVelocityRadS);
        const centerTransfer = clamp(
          (avgFront - avgRear) * 260,
          -Math.abs(totalWheelTorqueNm) * 0.25,
          Math.abs(totalWheelTorqueNm) * 0.25
        );

        const frontAxleTorque = totalWheelTorqueNm * 0.42 - centerTransfer;
        const rearAxleTorque = totalWheelTorqueNm * 0.58 + centerTransfer;

        const [tFL, tFR] = distributeAxleDifferential(
          frontAxleTorque,
          state.wheels[0].angularVelocityRadS,
          state.wheels[1].angularVelocityRadS,
          diffType,
          accelLock * 0.85,
          decelLock * 0.85,
          isForward
        );
        const [tRL, tRR] = distributeAxleDifferential(
          rearAxleTorque,
          state.wheels[2].angularVelocityRadS,
          state.wheels[3].angularVelocityRadS,
          diffType,
          accelLock,
          decelLock,
          isForward
        );
        state.wheels[0].driveTorqueNm = tFL;
        state.wheels[1].driveTorqueNm = tFR;
        state.wheels[2].driveTorqueNm = tRL;
        state.wheels[3].driveTorqueNm = tRR;
      } else {
        const [tRL, tRR] = distributeAxleDifferential(
          totalWheelTorqueNm,
          state.wheels[2].angularVelocityRadS,
          state.wheels[3].angularVelocityRadS,
          diffType,
          accelLock,
          decelLock,
          isForward
        );
        state.wheels[2].driveTorqueNm = tRL;
        state.wheels[3].driveTorqueNm = tRR;
      }
    }

    // 9. Smooth 48V Mild Hybrid ISG Regen Braking Taper (03_SPEC §2)
    //    Coupled to rear slip ratio & EBD/ABS: smoothly fades to 0 before rear lockup (zero 60Hz chatter).
    const maxIsgRegenNm = vehicle.isgRegenTorqueNm ?? 0;
    if (
      vehicle.propulsion === 'mild_hybrid_48v' &&
      maxIsgRegenNm > 0 &&
      !state.isCooked &&
      state.gear >= 1 &&
      vFwd > 2.2 &&
      effectiveThrottle < 0.05
    ) {
      const rearSlipRatio = Math.min(state.wheels[2].slipRatio, state.wheels[3].slipRatio);
      const regenScale = computeIsgRegenScale(rearSlipRatio);
      if (regenScale > 0) {
        const brakeDemand = clamp(input.brake, 0, 1);
        // Gentle lift-off regen (22%) + blended brake regen up to 100%, scaled smoothly by rear slip taper
        const regenCmd = (0.22 + 0.78 * brakeDemand) * regenScale;
        const speedFade = clamp((vFwd - 2.2) / 5.0, 0, 1);
        const regenPerRearWheelNm = -maxIsgRegenNm * regenCmd * speedFade * 0.5;
        state.wheels[2].driveTorqueNm += regenPerRearWheelNm;
        state.wheels[3].driveTorqueNm += regenPerRearWheelNm;
      }
    }
  }

  public dispose(): void {
    this.unsubscribeReset?.();
    this.unsubscribeReset = null;
  }
}

export const powertrainPlugin: IModulusPlugin = new PowertrainPlugin();
