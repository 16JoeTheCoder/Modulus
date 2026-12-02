import type { SurfaceType } from '../../contracts/simulation';
import type { TrackSpline } from '../../core/math/spline';
import type {
  ICompiledVehicle,
  IEngineContext,
  IGlobalBalanceConfig,
  IInputState,
  IModulusPlugin,
  IVehicleRuntimeState,
} from '../../core/types';

export const AI_SOLVER_STEP_M = 4.0;
export const AI_SOLVER_HORIZON_M = 260.0;
export const AI_ABS_SLIP_TARGET = -0.16;
export const AI_UNSTUCK_REVERSE_DURATION_S = 1.5;

const SURFACE_GRIP: Record<SurfaceType, number> = {
  tarmac: 1.0,
  kerb: 0.88,
  grass: 0.50,
  gravel: 0.66,
  dirt: 0.62,
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export interface IAiSpeedProfile {
  cacheKey: string;
  stepM: number;
  count: number;
  totalLengthM: number;
  targetSpeedMs: Float32Array;
  apexOffsetM: Float32Array;
  curvature: Float32Array;
  surfaceGrip: Float32Array;
}

/**
 * Load-time Forward-Backward Speed-Profile Solver (`4 m` step, cyclic `>= 260 m` horizon).
 * Factors per-node `SURFACE_GRIP` (gravel/tarmac `surfaceZones`), grade `tangent.y`,
 * corner banking, crest unloading, chassis CG stability, aero downforce, and braking/lateral grip.
 */
export function solveTrackSpeedProfile(
  spline: TrackSpline,
  vehicle: ICompiledVehicle,
  balance: IGlobalBalanceConfig,
  cacheKey: string
): IAiSpeedProfile {
  const totalLengthM = Math.max(80, spline.totalLengthM);
  const count = Math.max(32, Math.round(totalLengthM / AI_SOLVER_STEP_M));
  const ds = totalLengthM / count;

  const targetSpeedMs = new Float32Array(count);
  const apexOffsetM = new Float32Array(count);
  const curvatureArr = new Float32Array(count);
  const surfaceGripArr = new Float32Array(count);
  const sinThetaArr = new Float32Array(count);
  const cosThetaArr = new Float32Array(count);

  const gripBias = balance.physics_bias.pacejka_grip_mult;
  const baseTireMu = Math.min(vehicle.peakTireMuFront, vehicle.peakTireMuRear) * gripBias;
  const massKg = Math.max(600, vehicle.totalMassKg);
  const cgRatio = vehicle.cgHeightM / Math.max(1.2, vehicle.trackWidthM);
  // Taller/heavier MPV/truck builds (higher cgHeight/trackWidth) use extra lateral & braking stability margin
  const stabilityMargin = clamp(1.0 - Math.max(0, cgRatio - 0.25) * 1.15, 0.68, 0.94);
  const drivetrain = vehicle.build.chassis.drivetrain;
  const drivetrainMargin = drivetrain === 'FR' || drivetrain === 'MR' || drivetrain === 'RR' ? 0.90 : 0.95;

  // Chassis brake force capability in m/s²
  const wheelR = Math.max(0.26, (vehicle.wheelRadiusFrontM + vehicle.wheelRadiusRearM) * 0.5);
  const mechBrakeDecel =
    (vehicle.maxBrakeTorquePerAxleFrontNm + vehicle.maxBrakeTorquePerAxleRearNm) /
    (wheelR * massKg);

  // Peak vehicle speed cap from honest Micro-Bench or power/drag estimate
  const benchVmaxMs =
    vehicle.microBench && Number.isFinite(vehicle.microBench.trueVmaxKph) && vehicle.microBench.trueVmaxKph > 60
      ? vehicle.microBench.trueVmaxKph / 3.6
      : 78;
  const maxProfileSpeedMs = clamp(benchVmaxMs * 1.02, 35, 105);

  // Estimate modest power-to-weight acceleration envelope
  const pwrKwPerTon = (vehicle.peakPowerHp * 0.7457) / (massKg / 1000);
  const baseAccelMs2 = clamp(2.6 + pwrKwPerTon * 0.022, 2.5, 9.5);

  // Aero downforce coefficient (m^-1 equivalent: 0.5 * rho * Cl_total * A / m)
  const totalCl = Math.max(0, (vehicle.downforceClFront ?? 0) + (vehicle.downforceClRear ?? 0));
  const aeroK = (0.5 * 1.225 * totalCl * Math.max(1.5, vehicle.frontalAreaM2)) / massKg;

  // Sample spline nodes once
  const samples = new Array(count);
  for (let i = 0; i < count; i++) {
    const distM = i * ds;
    samples[i] = spline.sampleAtProgress(spline.progressAtDistance(distM));
  }

  // Pass 0: Pure lateral curvature + surface + grade + crest + banking speed limit
  for (let i = 0; i < count; i++) {
    const s = samples[i];
    const sPrev = samples[(i - 1 + count) % count];
    const sNext = samples[(i + 1) % count];
    const sAhead2 = samples[(i + 2) % count];
    const sAhead3 = samples[(i + 3) % count];

    // Look slightly ahead for loose-surface transitions so braking starts before hitting gravel
    const g0 = SURFACE_GRIP[s.surface] ?? 1.0;
    const gNext = SURFACE_GRIP[sNext.surface] ?? 1.0;
    const g2 = SURFACE_GRIP[sAhead2.surface] ?? 1.0;
    const g3 = SURFACE_GRIP[sAhead3.surface] ?? 1.0;
    const surfGrip = Math.min(g0, gNext, g2 * 1.05, g3 * 1.10);
    surfaceGripArr[i] = surfGrip;

    // Smoothed curvature magnitude over [i-2..i+2] so sharp corners are anticipated early
    const sPrev2 = samples[(i - 2 + count) % count];
    const localCurv = Math.max(
      s.curvature,
      sPrev.curvature * 0.92,
      sNext.curvature * 0.92,
      (sPrev2.curvature + sPrev.curvature + s.curvature + sNext.curvature + sAhead2.curvature) / 5
    );
    curvatureArr[i] = localCurv;

    const sinTheta = clamp(s.tangent.y, -0.25, 0.25);
    const cosTheta = Math.sqrt(Math.max(0.5, 1 - sinTheta * sinTheta));
    sinThetaArr[i] = sinTheta;
    cosThetaArr[i] = cosTheta;

    // Crest unloading: negative d(tangent.y)/ds means pitching nose-down over a crest
    const dTanY = (sNext.tangent.y - sPrev.tangent.y) / (2 * ds);
    const crestCurv = Math.max(0, -dTanY);

    // Narrow roads (6.5m Touge, 7.0m Bromo, 7.5m Sudirman ramps) get extra lateral margin
    const widthFactor = clamp((s.widthM - 5.8) / 8.5, 0, 1);
    const roadUtil = (0.61 + widthFactor * 0.09) * stabilityMargin * drivetrainMargin;
    // Extra safety margin on loose gravel/dirt where slip angles grow wide
    const gravelUtil = surfGrip < 0.8 ? 0.80 : 1.0;
    const muLat = baseTireMu * surfGrip * roadUtil * gravelUtil;

    // Banking helps only when leaning INTO the turn (positive bankRad drops +right -> helps right turns +signedCurvature)
    const turnSign = s.signedCurvature >= 0 ? 1 : -1;
    const bankAssist = clamp(turnSign * Math.sin(s.bankRad) * 9.81 * 0.45, -1.8, 2.4);

    // Downhill braking/turn-in caution: steep downhill corners unload the rear axle
    const downhillCaution = sinTheta < -0.04 ? clamp(1 + sinTheta * 1.1, 0.84, 1.0) : 1.0;

    const effCurv = Math.max(localCurv, 0.0004);
    const staticLatAccel = Math.max(2.0, (muLat * 9.81 * cosTheta + bankAssist) * downhillCaution);
    // Solve v^2 * effCurv = staticLatAccel + (muLat * aeroK - muLat * crestCurv) * v^2
    const aeroNet = clamp(muLat * aeroK * 0.45 - muLat * crestCurv * 1.4, -effCurv * 0.4, effCurv * 0.35);
    const denom = Math.max(0.0005, effCurv - aeroNet);
    let vLim = Math.sqrt(staticLatAccel / denom);

    // Also cap pure vertical crest speed so car never goes violently airborne on blind crests
    if (crestCurv > 0.0025) {
      const vCrest = Math.sqrt((9.81 * 0.55) / crestCurv);
      vLim = Math.min(vLim, vCrest);
    }

    targetSpeedMs[i] = Math.min(maxProfileSpeedMs, Math.max(8.0, vLim));

    // Subtle apex offset strictly inside safe track corridor (zero off-track risk!)
    const halfW = s.widthM * 0.5;
    const maxSafeApex = Math.max(0, Math.min(halfW - 1.75, s.widthM >= 8.5 ? 1.65 : 0.45));
    const smoothedSigned =
      (sPrev.signedCurvature + s.signedCurvature * 2 + sNext.signedCurvature) * 0.25;
    const apexIntensity = clamp(Math.abs(smoothedSigned) / 0.028, 0, 1);
    // signedCurvature > 0 = turning right (+right is inside apex)
    apexOffsetM[i] =
      smoothedSigned === 0 ? 0 : Math.sign(smoothedSigned) * apexIntensity * maxSafeApex;
  }

  // Pass 1 & 2: Cyclic Backward Braking Pass (propagates braking >= 260m & across S/F wrap)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = count - 1; i >= 0; i--) {
      const next = (i + 1) % count;
      const vNext = targetSpeedMs[next];
      const surfGrip = Math.min(surfaceGripArr[i], surfaceGripArr[next]);
      const cosTheta = cosThetaArr[i];
      const sinTheta = sinThetaArr[i];
      // Conservative straight-line braking decel so heavy braking finishes BEFORE turn-in
      const tireBrakeDecel =
        baseTireMu * surfGrip * 9.81 * cosTheta * (surfGrip < 0.8 ? 0.48 : 0.56) * stabilityMargin;
      const aBrakeRaw = Math.min(tireBrakeDecel, mechBrakeDecel * 0.64);
      // Uphill (+sinTheta) aids braking; downhill (-sinTheta) opposes braking!
      const aBrakeNet = Math.max(2.2, aBrakeRaw + 9.81 * sinTheta * 1.1);
      const vMaxEntry = Math.sqrt(vNext * vNext + 2 * aBrakeNet * ds);
      if (vMaxEntry < targetSpeedMs[i]) {
        targetSpeedMs[i] = vMaxEntry;
      }
    }
  }

  // Pass 3 & 4: Cyclic Forward Acceleration Pass (smooth speed envelope)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      const vCurr = targetSpeedMs[i];
      const surfGrip = surfaceGripArr[i];
      const sinTheta = sinThetaArr[i];
      const aAccelRaw = Math.min(baseAccelMs2, baseTireMu * surfGrip * 9.81 * 0.75);
      const aAccelNet = Math.max(1.2, aAccelRaw - 9.81 * sinTheta);
      const vMaxExit = Math.sqrt(vCurr * vCurr + 2 * aAccelNet * ds);
      if (vMaxExit < targetSpeedMs[next]) {
        targetSpeedMs[next] = vMaxExit;
      }
    }
  }

  return {
    cacheKey,
    stepM: ds,
    count,
    totalLengthM,
    targetSpeedMs,
    apexOffsetM,
    curvature: curvatureArr,
    surfaceGrip: surfaceGripArr,
  };
}

/**
 * Pure-Physics Baseline AI Driver (`priority: 35`).
 * Active ONLY when `state.aiEnabled === true`.
 * - Load-time forward-backward speed-profile solver (`4 m` step, `260 m` horizon) factoring
 *   per-zone `SURFACE_GRIP` + grade `tangent.y` + chassis grip/braking/CG stability.
 * - Apex-offset Pure Pursuit steering with corridor containment guard & yaw/slip damping.
 * - Threshold ABS (`-0.16` slip target) + exit TCS + thermal protection.
 * - 1.5s reverse-and-turn unstuck recovery before resorting to vehicle reset.
 */
class AiTestDriverController {
  private ctx: IEngineContext | null = null;
  private profile: IAiSpeedProfile | null = null;
  private smoothSteer = 0;
  private smoothThrottle = 0;
  private smoothBrake = 0;
  private shiftCooldownS = 0;
  private stuckTimerS = 0;
  private reverseRecoveryS = 0;
  private reverseSteerSign = 1;
  private failedRecoveries = 0;
  private lastSplineProgressHint: number | undefined = undefined;
  private unsubReset: (() => void) | null = null;

  public init(ctx: IEngineContext): void {
    this.ctx = ctx;
    this.unsubReset = ctx.events.on('vehicle:reset', () => {
      this.resetInternalState();
    });
  }

  public dispose(): void {
    if (this.unsubReset) {
      this.unsubReset();
      this.unsubReset = null;
    }
    this.ctx = null;
    this.profile = null;
  }

  private resetInternalState(): void {
    this.smoothSteer = 0;
    this.smoothThrottle = 0;
    this.smoothBrake = 0;
    this.shiftCooldownS = 0;
    this.stuckTimerS = 0;
    this.reverseRecoveryS = 0;
    this.failedRecoveries = 0;
    this.lastSplineProgressHint = undefined;
  }

  private ensureProfile(
    spline: TrackSpline,
    vehicle: ICompiledVehicle,
    balance: IGlobalBalanceConfig
  ): IAiSpeedProfile {
    const key = [
      spline.geometryHash,
      vehicle.build.id,
      vehicle.totalMassKg.toFixed(1),
      vehicle.peakTireMuFront.toFixed(3),
      vehicle.peakTireMuRear.toFixed(3),
      balance.physics_bias.pacejka_grip_mult.toFixed(3),
    ].join('|');

    if (this.profile && this.profile.cacheKey === key) {
      return this.profile;
    }
    this.profile = solveTrackSpeedProfile(spline, vehicle, balance, key);
    return this.profile;
  }

  private sampleProfileSpeed(profile: IAiSpeedProfile, distM: number): number {
    const len = profile.totalLengthM;
    const d = ((distM % len) + len) % len;
    const f = d / profile.stepM;
    const i0 = Math.floor(f) % profile.count;
    const i1 = (i0 + 1) % profile.count;
    const alpha = f - Math.floor(f);
    return profile.targetSpeedMs[i0] + (profile.targetSpeedMs[i1] - profile.targetSpeedMs[i0]) * alpha;
  }

  private sampleProfileApex(profile: IAiSpeedProfile, distM: number): number {
    const len = profile.totalLengthM;
    const d = ((distM % len) + len) % len;
    const f = d / profile.stepM;
    const i0 = Math.floor(f) % profile.count;
    const i1 = (i0 + 1) % profile.count;
    const alpha = f - Math.floor(f);
    return profile.apexOffsetM[i0] + (profile.apexOffsetM[i1] - profile.apexOffsetM[i0]) * alpha;
  }

  public step(dt: number, state: IVehicleRuntimeState, input: IInputState): void {
    if (!this.ctx || !state.aiEnabled) {
      this.stuckTimerS = 0;
      this.reverseRecoveryS = 0;
      return;
    }

    // Cooked car coasts dead (no inputs)
    if (state.isCooked) {
      input.steer = 0;
      input.throttle = 0;
      input.brake = 0;
      input.handbrake = 0;
      input.clutch = 0;
      input.gearUp = false;
      input.gearDown = false;
      input.reverseRequest = false;
      input.inputSource = 'ai';
      return;
    }

    const trackGeom = this.ctx.getTrackGeometry();
    if (!trackGeom?.spline) return;

    const spline = trackGeom.spline;
    const vehicle = this.ctx.getCompiledVehicle();
    const balance = this.ctx.getBalanceConfig();
    const profile = this.ensureProfile(spline, vehicle, balance);

    const speedMs = Math.max(0, state.speedMs);
    const closest = spline.findClosestSample(
      state.position,
      this.lastSplineProgressHint ?? state.splineProgress
    );
    this.lastSplineProgressHint = closest.sample.t;
    const totalLen = Math.max(100, spline.totalLengthM);
    const halfWidth = closest.sample.widthM * 0.5;
    const latOffset = closest.lateralOffsetM; // +right, -left
    const isOffTrack = Math.abs(latOffset) > halfWidth + 1.1;
    const isFlipped = state.upWorld.y < 0.35;

    // Heading alignment with track tangent
    const headingDot =
      state.forwardWorld.x * closest.sample.tangent.x +
      state.forwardWorld.y * closest.sample.tangent.y +
      state.forwardWorld.z * closest.sample.tangent.z;

    // 1. 1.5s Reverse-and-Turn Unstuck Recovery (before resorting to resetVehicle)
    if (this.reverseRecoveryS > 0) {
      this.reverseRecoveryS = Math.max(0, this.reverseRecoveryS - dt);
      input.steer = this.reverseSteerSign;
      input.throttle = 0;
      input.brake = 0.72; // In reverse gear, brake pedal drives reverse throttle
      input.handbrake = 0;
      input.clutch = 0;
      input.gearUp = false;
      input.gearDown = false;
      input.reverseRequest = true;
      input.brakeFreshPress = this.reverseRecoveryS > AI_UNSTUCK_REVERSE_DURATION_S - dt * 3;
      input.inputSource = 'ai';

      // Exit early if clear and aligned
      if (this.reverseRecoveryS <= 0) {
        this.smoothSteer = 0;
        this.smoothBrake = 0;
        this.smoothThrottle = 0.25;
        input.reverseRequest = false;
        input.gearUp = true;
      }
      return;
    }

    const isStalled = speedMs < 1.3 && state.currentLapTimeMs > 2200;
    const isFacingBackwards = headingDot < -0.35 && speedMs < 4.5;
    if (isFlipped) {
      this.stuckTimerS += dt;
      if (this.stuckTimerS > 1.8) {
        this.resetInternalState();
        input.resetVehicle = true;
        input.inputSource = 'ai';
        return;
      }
    } else if (isStalled || isFacingBackwards) {
      this.stuckTimerS += dt;
      if (this.stuckTimerS >= 0.85) {
        this.stuckTimerS = 0;
        if (this.failedRecoveries >= 2) {
          this.resetInternalState();
          input.resetVehicle = true;
          input.inputSource = 'ai';
          return;
        }
        this.failedRecoveries += 1;
        this.reverseRecoveryS = AI_UNSTUCK_REVERSE_DURATION_S;
        // While reversing, steering opposite to wall swings nose back toward centerline
        this.reverseSteerSign = latOffset >= 0 ? -0.85 : 0.85;
        input.reverseRequest = true;
        input.brakeFreshPress = true;
        input.brake = 0.7;
        input.throttle = 0;
        input.steer = this.reverseSteerSign;
        input.inputSource = 'ai';
        return;
      }
    } else if (speedMs > 4.5 && headingDot > 0.4) {
      this.stuckTimerS = Math.max(0, this.stuckTimerS - dt * 2.5);
      this.failedRecoveries = 0;
    }

    // 2. Apex-Offset Pure Pursuit Steering + Corridor Safety Guard
    const currDistM = closest.sample.distanceM;
    const nearCurv = Math.max(
      closest.sample.curvature,
      spline.sampleAtProgress(spline.progressAtDistance(currDistM + 18)).curvature
    );
    // Tighten lookahead slightly in tight bends/narrow roads so car tracks apex cleanly
    const curvLookaheadScale = clamp(1.0 - nearCurv * 11.0, 0.58, 1.0);
    const widthLookaheadScale = clamp(0.76 + (closest.sample.widthM - 6.0) * 0.03, 0.76, 1.05);
    const lookaheadM = clamp(
      (7.5 + speedMs * 0.44) * curvLookaheadScale * widthLookaheadScale,
      7.5,
      36.0
    );

    const targetDistM = currDistM + lookaheadM;
    const targetProgress = spline.progressAtDistance(targetDistM);
    const targetSample = spline.sampleAtProgress(targetProgress);

    // Blend apex offset toward 0 if drifting near track edge
    const edgeFrac = Math.abs(latOffset) / Math.max(1.5, halfWidth);
    const apexWeight = clamp(1.0 - (edgeFrac - 0.55) / 0.35, 0, 1);
    const targetLatOffset = this.sampleProfileApex(profile, targetDistM) * apexWeight;

    const targetWorldX = targetSample.position.x + targetSample.right.x * targetLatOffset;
    const targetWorldY = targetSample.position.y + targetSample.right.y * targetLatOffset;
    const targetWorldZ = targetSample.position.z + targetSample.right.z * targetLatOffset;

    state.aiTargetPointWorld.x = targetWorldX;
    state.aiTargetPointWorld.y = targetWorldY;
    state.aiTargetPointWorld.z = targetWorldZ;

    // Transform target into vehicle local coordinates (+Z forward, +X left)
    const dx = targetWorldX - state.position.x;
    const dy = targetWorldY - state.position.y;
    const dz = targetWorldZ - state.position.z;

    const fwd = state.forwardWorld;
    const right = state.rightWorld;
    const leftX = -right.x;
    const leftY = -right.y;
    const leftZ = -right.z;

    const localZ = dx * fwd.x + dy * fwd.y + dz * fwd.z;
    const localX = dx * leftX + dy * leftY + dz * leftZ;
    const distSq = Math.max(4.0, localX * localX + localZ * localZ);

    let steerCmd: number;
    if (localZ < -1.2) {
      steerCmd = localX >= 0 ? 1 : -1;
    } else {
      const purePursuitAngle = Math.atan2(2 * vehicle.wheelbaseM * localX, distSq);
      const maxSteerRad = (vehicle.steeringLockDeg * Math.PI) / 180;
      steerCmd = purePursuitAngle / Math.max(0.28, maxSteerRad * 0.85);
    }

    // Soft lateral corridor guard keeps wheels well clear of 1.2m off-track line & walls
    const safeHalfCorridor = Math.max(1.1, halfWidth - 1.5);
    let corridorCorrection = 0;
    if (headingDot > 0.3 && Math.abs(latOffset) > safeHalfCorridor) {
      const excess = Math.abs(latOffset) - safeHalfCorridor;
      // If offset is +right (>0), steer +left (+steer); if -left (<0), steer -right (-steer)
      corridorCorrection = Math.sign(latOffset) * clamp(excess * 0.34, 0, 0.55);
    }

    // Yaw & body-slip damping (stabilizes FR/MR cars and loose gravel slides)
    const vel = state.linearVelocityWorld;
    const vForward = vel.x * fwd.x + vel.y * fwd.y + vel.z * fwd.z;
    const vRight = vel.x * right.x + vel.y * right.y + vel.z * right.z;
    const bodySlipRad = vForward > 3.0 ? Math.atan2(vRight, vForward) : 0;

    // Sliding right (+vRight) -> counter-steer right (-steer); sliding left (-vRight) -> counter-steer left (+steer)
    const isLooseSurface =
      closest.sample.surface === 'gravel' || closest.sample.surface === 'dirt';
    const slipGain = isLooseSurface ? 0.88 : 1.18;
    const slipDamping = -bodySlipRad * slipGain - state.yawRateRadS * 0.19;
    const rawSteer = clamp(steerCmd + corridorCorrection + slipDamping, -1, 1);

    const steerBlend = clamp(dt * 20, 0, 1);
    this.smoothSteer += (rawSteer - this.smoothSteer) * steerBlend;

    // 3. Longitudinal Speed Control from Precomputed Forward-Backward Profile (260m horizon)
    const vTargetNow = this.sampleProfileSpeed(profile, currDistM + 4.0);
    const vTargetNear = Math.min(
      vTargetNow,
      this.sampleProfileSpeed(profile, currDistM + 14.0),
      this.sampleProfileSpeed(profile, currDistM + 26.0)
    );

    // Extra dynamic brake check along 260m horizon in case speed exceeds precomputed envelope
    const gripBias = balance.physics_bias.pacejka_grip_mult;
    const surfGripNow = SURFACE_GRIP[closest.sample.surface] ?? 1.0;
    const baseMu = Math.min(vehicle.peakTireMuFront, vehicle.peakTireMuRear) * gripBias;
    const gradeNow = clamp(closest.sample.tangent.y, -0.25, 0.25);
    const availBrakeDecel = Math.max(
      2.4,
      baseMu * surfGripNow * 9.81 * (surfGripNow < 0.8 ? 0.50 : 0.60) + 9.81 * gradeNow
    );

    let maxBrakeCmd = 0;
    // Check immediate overspeed relative to solved speed profile
    const immediateOverspeed = speedMs - vTargetNow;
    if (immediateOverspeed > 0.5) {
      maxBrakeCmd = clamp((immediateOverspeed - 0.4) / 4.8, 0, 1);
    }

    // Horizon sweep out to 260m in 12m strides (cheap: ~21 O(1) array lookups!)
    for (let aheadM = 12; aheadM <= AI_SOLVER_HORIZON_M; aheadM += 12) {
      const vGoal = this.sampleProfileSpeed(profile, currDistM + aheadM);
      const v2Diff = speedMs * speedMs - vGoal * vGoal;
      if (v2Diff > 0) {
        const effDist = Math.max(4.0, aheadM - 4.0);
        const reqDecel = v2Diff / (2 * effDist);
        if (reqDecel > availBrakeDecel * 0.52) {
          const brakeFrac = clamp(
            (reqDecel - availBrakeDecel * 0.46) / (availBrakeDecel * 0.52),
            0,
            1
          );
          if (brakeFrac > maxBrakeCmd) {
            maxBrakeCmd = brakeFrac;
          }
        }
      }
    }

    // 4. Threshold ABS (`-0.16` slip target) + Traction-Limited Corner-Exit Throttle
    let targetBrake = maxBrakeCmd;
    let targetThrottle = 0;

    if (targetBrake > 0.04) {
      targetThrottle = 0;
      // Trail-braking stability: ease brake if chassis is already yawing/sliding to prevent rear snap-spin
      const absSlip = Math.abs(bodySlipRad);
      if (absSlip > 0.09) {
        targetBrake *= clamp(1.0 - (absSlip - 0.09) * 3.8, 0.15, 1.0);
      }
      // Threshold ABS modulation directly in AI control loop (`-0.16` slip target)
      if (speedMs > 2.5) {
        let minSlip = 0;
        for (let i = 0; i < 4; i++) {
          const w = state.wheels[i];
          if (w.grounded && w.slipRatio < minSlip) {
            minSlip = w.slipRatio;
          }
        }
        if (minSlip < AI_ABS_SLIP_TARGET) {
          const overshoot = clamp((AI_ABS_SLIP_TARGET - minSlip) / 0.14, 0, 1);
          targetBrake *= clamp(1.0 - overshoot * 0.72, 0.18, 1.0);
        }
      }
    } else {
      targetBrake = 0;
      // Smooth proportional speed-tracking throttle
      const speedErr = vTargetNear - speedMs;
      let speedCapFactor = 1.0;
      if (speedErr < 3.5) {
        speedCapFactor = clamp((speedErr + 1.0) / 4.5, 0.0, 1.0);
      }

      // Driven-wheel slip TCS & body-slip / steer traction modulation (drops to 0 on oversteer!)
      let maxDriveSlip = 0;
      for (let i = 0; i < 4; i++) {
        const w = state.wheels[i];
        if (w.grounded && w.slipRatio > maxDriveSlip) {
          maxDriveSlip = w.slipRatio;
        }
      }
      const absSlip = Math.abs(bodySlipRad);
      const wheelspinPenalty = maxDriveSlip > 0.13 ? clamp((maxDriveSlip - 0.13) * 3.0, 0, 0.95) : 0;
      const slipPenalty = clamp(absSlip * (isLooseSurface ? 2.4 : 4.2), 0, 1.0);
      const steerPenalty = clamp(Math.abs(this.smoothSteer) * 0.30, 0, 0.30);
      const pwrCaution = vehicle.pwrRatioHpPerKg > 0.25 ? 0.14 : 0.0;
      const tractionFloor = absSlip > 0.12 ? 0.0 : 0.14;
      const tractionLimit = clamp(
        1.0 - Math.max(slipPenalty, wheelspinPenalty) - steerPenalty * (1 + pwrCaution),
        tractionFloor,
        1.0
      );

      targetThrottle = clamp(speedCapFactor * tractionLimit, 0, 1);

      // Gentle re-entry if near edge/off-track
      if (isOffTrack && speedMs > 16) {
        targetThrottle = Math.min(targetThrottle, 0.22);
      }

      // Thermal protection: keep engine cleanly below overheat/COOKED threshold
      if (state.engineTempC >= vehicle.engineMaxSafeTempC - 3) {
        targetThrottle = Math.min(targetThrottle, 0.65);
      }
    }

    const pedalBlend = clamp(dt * 16, 0, 1);
    this.smoothThrottle += (targetThrottle - this.smoothThrottle) * pedalBlend;
    this.smoothBrake += (targetBrake - this.smoothBrake) * pedalBlend;

    // 5. Ratio-Based Automatic Shifting (handles low-RPM Diesels + high-RPM Gasoline cleanly)
    this.shiftCooldownS = Math.max(0, this.shiftCooldownS - dt);
    const gearRatios = vehicle.build.drivetrain.gearRatios;
    const maxGears = gearRatios.length;
    let gearUp = false;
    let gearDown = false;

    const rpmSpan = Math.max(500, vehicle.redlineRpm - vehicle.idleRpm);
    const rpmNorm = (state.engineRpm - vehicle.idleRpm) / rpmSpan;

    if (this.shiftCooldownS <= 0 && !state.isShifting) {
      if (state.gear <= 0) {
        gearUp = true;
        this.shiftCooldownS = 0.30;
      } else if (
        (rpmNorm >= 0.90 || state.engineRpm >= vehicle.redlineRpm * 0.93) &&
        state.gear < maxGears
      ) {
        gearUp = true;
        this.shiftCooldownS = Math.max(0.24, vehicle.shiftDurationSeconds + 0.15);
      } else if (
        state.gear > 1 &&
        rpmNorm <= 0.42 &&
        (this.smoothBrake > 0.12 || this.smoothThrottle > 0.25)
      ) {
        // Guard against money-shifting over redline
        const currRatio = gearRatios[state.gear - 1] ?? 1;
        const nextRatio = gearRatios[state.gear - 2] ?? currRatio;
        const projectedRpm = state.engineRpm * (nextRatio / Math.max(0.1, currRatio));
        if (projectedRpm < vehicle.redlineRpm * 0.88) {
          gearDown = true;
          this.shiftCooldownS = Math.max(0.28, vehicle.shiftDurationSeconds + 0.18);
        }
      }
    }

    // Write physical commands directly into IInputState
    input.steer = clamp(this.smoothSteer, -1, 1);
    input.throttle = clamp(this.smoothThrottle, 0, 1);
    input.brake = clamp(this.smoothBrake, 0, 1);
    input.handbrake = 0;
    input.clutch = 0;
    input.gearUp = gearUp;
    input.gearDown = gearDown;
    input.reverseRequest = false;
    input.inputSource = 'ai';
  }
}

const aiController = new AiTestDriverController();

export const aiTestDriverPlugin: IModulusPlugin = {
  id: 'ai-test-driver',
  version: '2.0.0',
  priority: 35,
  init(ctx) {
    aiController.init(ctx);
  },
  onPhysicsStep(dt, state, input) {
    aiController.step(dt, state, input);
  },
  dispose() {
    aiController.dispose();
  },
};
