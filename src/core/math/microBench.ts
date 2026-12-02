import type { IMicroBenchResult } from '../../contracts/simulation';
import {
  DEFAULT_BALANCE_CONFIG,
  getGearboxShiftDurationSeconds,
  normalizeGearboxFamily,
  type ICompiledVehicle,
  type IGlobalBalanceConfig,
} from '../types';
import { computeStraightLineAeroForces, type IStraightAeroForces } from '../../plugins/aerodynamics';
import {
  computeAutoShiftThresholds,
  computeEngineFrictionTorqueNm,
  computeIsgTorqueFillNm,
  sampleDynoCurve,
  type DynoSample,
} from '../../plugins/powertrain';
import { stepEngineTemperatureC, type IEngineThermalStepInput } from '../../plugins/thermals';
import { computeRollingResistanceForceN } from '../../plugins/vehicle-solver';
import {
  computeLoadSensitiveMu,
  computeSteadyStateLateralG,
  computeThermalAndWearGripMultiplier,
  evaluatePacejka,
  type IPacejkaParams,
} from './pacejka';

const BENCH_DT = 1 / 60;
const BENCH_MAX_TICKS = 3600; // 60 s virtual WOT
const TARGET_100_KPH_MS = 100 / 3.6;
const STANDARD_AMBIENT_TEMP_C = 24;
const INITIAL_ENGINE_TEMP_C = 82;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export type MicroBenchVehicleInput = Omit<
  ICompiledVehicle,
  'microBench' | 'stats' | 'estimatedTopSpeedKph' | 'warnings' | 'spider' | 'estimatedBuildValueCredits'
>;

/**
 * Pure `<2 ms` 1D Sim-Matched Micro-Bench (`03_SPEC` §1).
 * Zero-allocation 60 Hz Euler WOT acceleration + 1D Pacejka driven-wheel spin + thermal loop
 * (max 3,600 ticks = 60s), 1D threshold-ABS 100->0 km/h braking integration, and the
 * analytic `pacejka.ts` steady-state lateral cornering G solver using exact shared physics math.
 */
export function runVehicleMicroBench(
  vehicle: MicroBenchVehicleInput,
  balanceConfig: IGlobalBalanceConfig = DEFAULT_BALANCE_CONFIG
): IMicroBenchResult {
  const { build } = vehicle;
  const bias = balanceConfig.physics_bias;
  const gearRatios = build.drivetrain.gearRatios;
  const maxGear = Math.max(1, gearRatios.length);
  const finalDrive = build.drivetrain.finalDriveRatio;
  const drivetrain = build.chassis.drivetrain;
  const gearboxFamily = vehicle.gearboxFamily ?? normalizeGearboxFamily(build.drivetrain.gearboxType);
  const shiftDurationS = getGearboxShiftDurationSeconds(gearboxFamily);

  const totalMassKg = Math.max(550, vehicle.totalMassKg);
  const rFront = Math.max(0.25, vehicle.wheelRadiusFrontM);
  const rRear = Math.max(0.25, vehicle.wheelRadiusRearM);
  const rDriven =
    drivetrain === 'FF' ? rFront : drivetrain === 'AWD' ? 0.5 * (rFront + rRear) : rRear;

  const drivenWheelInertiaBase =
    drivetrain === 'FF'
      ? Math.max(0.42, vehicle.wheelRotationalInertiaKgM2[0]) * 2
      : drivetrain === 'AWD'
        ? Math.max(0.42, vehicle.wheelRotationalInertiaKgM2[0]) * 2 +
          Math.max(0.42, vehicle.wheelRotationalInertiaKgM2[2]) * 2
        : Math.max(0.42, vehicle.wheelRotationalInertiaKgM2[2]) * 2;
  const freeWheelEquivMassKg =
    drivetrain === 'FF'
      ? (vehicle.wheelRotationalInertiaKgM2[2] + vehicle.wheelRotationalInertiaKgM2[3]) / (rRear * rRear)
      : drivetrain === 'AWD'
        ? 0
        : (vehicle.wheelRotationalInertiaKgM2[0] + vehicle.wheelRotationalInertiaKgM2[1]) / (rFront * rFront);

  const frontFrac = clamp(vehicle.frontWeightDistributionPct / 100, 0.25, 0.75);
  const rearFrac = 1 - frontFrac;
  const weightN = totalMassKg * 9.81;
  const cgH = Math.max(0.25, vehicle.cgHeightM);
  const wheelbaseM = Math.max(1.8, vehicle.wheelbaseM);

  const thresholds = computeAutoShiftThresholds(
    vehicle.idleRpm,
    vehicle.redlineRpm,
    vehicle.revLimiterRpm,
    vehicle.propulsion,
    build.engine.layout
  );

  const aspiration = build.engine.aspiration;
  const turboLagMult = Math.max(0.25, bias.turbo_lag_mult);
  const boostGain = aspiration === 'Supercharger' ? 0.62 : 0.72;
  const baseSpoolRate =
    aspiration === 'Twin-Turbo' ? 5.8 : aspiration === 'Single Turbo' ? 3.8 : 18.0;
  const spoolUpRate =
    aspiration === 'Supercharger'
      ? 18.0 / Math.sqrt(turboLagMult)
      : baseSpoolRate / turboLagMult;
  const spoolDownRate = shiftDurationS <= 0.095 ? 1.8 : 6.2;

  const launchRpmCap = vehicle.propulsion === 'diesel' ? 1150 : 2100;
  const gripMult = Math.max(0.4, bias.pacejka_grip_mult);
  const launchTireTempMult = computeThermalAndWearGripMultiplier(
    STANDARD_AMBIENT_TEMP_C + 26,
    vehicle.tireOptimalTempWindowC,
    0
  );
  const engineInertia = Math.max(0.08, vehicle.engineRotationalInertiaKgM2);

  // Reusable scratch objects (zero per-tick GC allocations -> <1ms runtime)
  const dynoScratch: DynoSample = { torqueNm: 0, boostBar: 0 };
  const aeroScratch: IStraightAeroForces = {
    dragForceN: 0,
    downforceFrontN: 0,
    downforceRearN: 0,
    downforceTotalN: 0,
  };
  const pacejkaScratch: IPacejkaParams = {
    B: vehicle.pacejkaB * 1.06,
    C: Math.min(1.34, vehicle.pacejkaC * 1.01),
    D: 1,
    E: Math.min(-0.25, vehicle.pacejkaE),
  };

  const thermalScratch: IEngineThermalStepInput = {
    engineTempC: INITIAL_ENGINE_TEMP_C,
    ambientTempC: STANDARD_AMBIENT_TEMP_C,
    speedMs: 0,
    enginePowerHp: 0,
    engineRpm: vehicle.idleRpm,
    redlineRpm: vehicle.redlineRpm,
    turboBoostBar: 0,
    throttle: 1,
    engineLayout: build.engine.layout,
    engineHeatMultiplier: vehicle.engineHeatMultiplier,
    radiatorCoolingKw: vehicle.radiatorCoolingKw,
    engineThermalCapacityJPerC: vehicle.engineThermalCapacityJPerC,
    heatBias: bias.thermal_heat_soak_mult,
    coolingDamageZone01: 0,
    damageSeverity: 'healthy',
    coolantFraction01: 1.0,
    engineRunning: true,
    dt: BENCH_DT,
  };

  const absCamberFront = Math.abs(build.suspension.camberFrontDeg);
  const absCamberRear = Math.abs(build.suspension.camberRearDeg);
  const longCamberDriven =
    drivetrain === 'FF'
      ? Math.max(0.88, 1.0 - Math.max(0, absCamberFront - 1.5) * 0.018)
      : Math.max(0.88, 1.0 - Math.max(0, absCamberRear - 1.5) * 0.018);

  const tractionAssist = bias.traction_assist;
  const tcThresh = 0.30 - tractionAssist * 0.15;
  const coldPsi = build.wheelsAndTires.coldPressurePsi;
  const invMassTotal = 1 / (totalMassKg + freeWheelEquivMassKg);

  // ------------------------------------------------------------------
  // 1. 60-Second Virtual WOT 1D Euler Loop (0-100 km/h, Vmax, WOT Thermals)
  // ------------------------------------------------------------------
  let v = 0;
  let omegaDriven = 0;
  let lastKappa = 0;
  let maxSpeedMs = 0;
  let gear = 1;
  let pendingGear = 1;
  let shiftTimerS = 0;
  let shiftCooldownS = 0;
  let rpm = vehicle.idleRpm;
  let boostBar = 0;
  let prevLongG = 0;
  let engineTempC = INITIAL_ENGINE_TEMP_C;
  let engineLimp = false;

  let zeroTo100S: number | null = null;
  let wot30sTempC = INITIAL_ENGINE_TEMP_C;
  let secondsToLimp: number | null = null;

  const rpmScaleConst = 60 / (2 * Math.PI);

  for (let tick = 1; tick <= BENCH_MAX_TICKS; tick++) {
    if (shiftCooldownS > 0) {
      shiftCooldownS = Math.max(0, shiftCooldownS - BENCH_DT);
    }

    const isShifting = shiftTimerS > 0;
    if (isShifting) {
      shiftTimerS -= BENCH_DT;
      if (shiftTimerS <= 0) {
        shiftTimerS = 0;
        gear = pendingGear;
      }
    } else if (gear < maxGear && shiftCooldownS <= 0) {
      const hitLimiter = rpm >= vehicle.revLimiterRpm - 60;
      if ((rpm >= thresholds.upshiftRpm && Math.abs(lastKappa) < 0.32) || hitLimiter) {
        pendingGear = gear + 1;
        shiftTimerS = shiftDurationS;
        shiftCooldownS = 0.4;
      }
    }

    const activeGearRatio = gearRatios[clamp(gear - 1, 0, maxGear - 1)] ?? 1.0;
    const totalRatio = activeGearRatio * finalDrive;
    const inGear = shiftTimerS <= 0;
    const effectiveThrottle = inGear ? 1.0 : 0.0;

    // Launch clutch-slip phase (rpm >= launchRpm at v = 0) -> rigid clutch lock once slipBlend === 0
    const wheelImpliedRpm = omegaDriven * totalRatio * rpmScaleConst;
    const launchRpm = vehicle.idleRpm + launchRpmCap * effectiveThrottle;
    const slipBlend =
      gear === 1 && wheelImpliedRpm < launchRpm
        ? clamp((launchRpm - wheelImpliedRpm) / 500, 0, 1)
        : 0;

    let clutchEngagement = 1.0;
    if (!inGear) {
      clutchEngagement = 0;
    } else if (gear === 1 && v < 2.6 && gearboxFamily !== 'dct_7') {
      clutchEngagement = clamp(0.78 + 0.22 * clamp(v / 2.2, 0, 1), 0.78, 1.0);
    }

    if (!inGear) {
      const nextRatio = (gearRatios[clamp(pendingGear - 1, 0, maxGear - 1)] ?? activeGearRatio) * finalDrive;
      const nextImpliedRpm = Math.max(vehicle.idleRpm, omegaDriven * nextRatio * rpmScaleConst);
      rpm += (nextImpliedRpm - rpm) * Math.min(1, 10 * BENCH_DT);
    } else if (clutchEngagement >= 0.95 && slipBlend === 0) {
      // RIGID CLUTCH LOCK matching PowertrainPlugin 1:1
      rpm = wheelImpliedRpm;
    } else {
      const targetRpm = Math.max(vehicle.idleRpm * 0.88, launchRpm, wheelImpliedRpm);
      rpm += (targetRpm - rpm) * Math.min(1, clutchEngagement * 24 * BENCH_DT);
    }

    rpm = clamp(rpm, vehicle.idleRpm * 0.8, vehicle.revLimiterRpm + 180);

    // Dyno lookup & boost spool matching PowertrainPlugin
    const dyno = sampleDynoCurve(vehicle.dynoCurve, rpm, dynoScratch);
    if (aspiration === 'Naturally Aspirated') {
      boostBar = 0;
    } else if (aspiration === 'Supercharger') {
      const targetBoost = dyno.boostBar * (0.2 + 0.8 * effectiveThrottle);
      boostBar += (targetBoost - boostBar) * Math.min(1, spoolUpRate * BENCH_DT);
    } else {
      const targetBoost = dyno.boostBar * (0.1 + 0.9 * effectiveThrottle);
      const rate = targetBoost >= boostBar ? spoolUpRate : spoolDownRate;
      boostBar += (targetBoost - boostBar) * Math.min(1, rate * BENCH_DT);
      boostBar = clamp(boostBar, 0, vehicle.maxBoostBar);
    }

    const dynoBoostMult = 1 + dyno.boostBar * boostGain;
    const liveBoostMult = 1 + boostBar * boostGain;
    const dynamicWotTorqueNm = dyno.torqueNm * (liveBoostMult / Math.max(0.5, dynoBoostMult));

    // Soft rev-limiter taper over final 160 RPM
    let limiterScale = 1.0;
    if (rpm >= vehicle.revLimiterRpm) {
      limiterScale = 0;
    } else if (rpm > vehicle.revLimiterRpm - 160) {
      limiterScale = clamp((vehicle.revLimiterRpm - rpm) / 160, 0.15, 1.0);
    }

    // Gentle TC mirroring default assist launch modulation (monotonic in torque)
    let tcScale = 1.0;
    if (tractionAssist > 0 && Math.abs(lastKappa) > tcThresh) {
      const excess = Math.abs(lastKappa) - tcThresh;
      tcScale = clamp(1 - excess * tractionAssist * 2.2, 0.42, 1.0);
    }

    const isgTorqueNm = computeIsgTorqueFillNm(vehicle, rpm, effectiveThrottle);
    let combustionTorqueNm = (dynamicWotTorqueNm * effectiveThrottle + isgTorqueNm) * limiterScale * tcScale;
    if (engineLimp) {
      combustionTorqueNm *= 0.65;
    }

    const frictionTorqueNm = computeEngineFrictionTorqueNm(
      rpm,
      vehicle.idleRpm,
      vehicle.revLimiterRpm,
      build.engine.displacementL,
      effectiveThrottle
    );
    const netEngineTorqueNm = combustionTorqueNm + frictionTorqueNm;
    const enginePowerHp = Math.max(0, (combustionTorqueNm * rpm) / 7127);

    // Straight-line aero drag + downforce & tarmac rolling resistance
    const aero = computeStraightLineAeroForces(
      v,
      vehicle.frontalAreaM2,
      vehicle.dragCoefficientCd,
      vehicle.liftCoefficientFrontCl,
      vehicle.liftCoefficientRearCl,
      bias.aero_drag_mult,
      bias.aero_downforce_mult,
      aeroScratch
    );

    const longTransferN = (weightN * clamp(prevLongG, -1.5, 2.0) * cgH) / wheelbaseM;
    const fzFrontAxle = clamp(weightN * frontFrac + aero.downforceFrontN - longTransferN, 400, weightN * 1.6);
    const fzRearAxle = clamp(weightN * rearFrac + aero.downforceRearN + longTransferN, 400, weightN * 1.6);

    const muFront =
      computeLoadSensitiveMu(vehicle.peakTireMuFront, fzFrontAxle * 0.5, 3600) *
      gripMult *
      launchTireTempMult;
    const muRear =
      computeLoadSensitiveMu(vehicle.peakTireMuRear, fzRearAxle * 0.5, 3600) *
      gripMult *
      launchTireTempMult;

    let maxTractionN = 0;
    let drivenNormalLoadN = 0;
    let freeNormalLoadN = 0;
    if (drivetrain === 'FF') {
      maxTractionN = muFront * fzFrontAxle;
      drivenNormalLoadN = fzFrontAxle;
      freeNormalLoadN = fzRearAxle;
    } else if (drivetrain === 'AWD') {
      maxTractionN = muFront * fzFrontAxle + muRear * fzRearAxle;
      drivenNormalLoadN = fzFrontAxle + fzRearAxle;
      freeNormalLoadN = 0;
    } else {
      maxTractionN = muRear * fzRearAxle;
      drivenNormalLoadN = fzRearAxle;
      freeNormalLoadN = fzFrontAxle;
    }

    const drivenRrN = computeRollingResistanceForceN(drivenNormalLoadN, 'tarmac', coldPsi);
    const freeRrN = computeRollingResistanceForceN(freeNormalLoadN, 'tarmac', coldPsi);

    let driveTorqueTotalNm =
      inGear && clutchEngagement > 0.02
        ? netEngineTorqueNm * totalRatio * vehicle.drivetrainLossEfficiency * clutchEngagement
        : 0;

    // Monotonic torque-limiting cap when TC is active so extra HP never slows launch below peak grip
    if (tractionAssist > 0 && driveTorqueTotalNm > 0) {
      const peakGripTorqueNm = maxTractionN * longCamberDriven * rDriven * 1.12;
      if (driveTorqueTotalNm > peakGripTorqueNm) {
        driveTorqueTotalNm = peakGripTorqueNm + (driveTorqueTotalNm - peakGripTorqueNm) * 0.15;
      }
    }

    const reflectedEngInertiaTotal =
      inGear && clutchEngagement > 0.2
        ? engineInertia *
          0.35 *
          Math.max(0.25, 1 - slipBlend) *
          totalRatio *
          totalRatio *
          clutchEngagement
        : 0;
    const invAxleInertia = 1 / (drivenWheelInertiaBase + reflectedEngInertiaTotal);
    const drivenRrTorqueNm = drivenRrN * rDriven;
    const vLongDenom = Math.max(v, 0.75);

    // Adaptive substeps: 8 substeps during standstill launch (<6 m/s), 4 substeps (<18 m/s),
    // 1 substep at speed (>=18 m/s) where vLongDenom keeps Euler 100% stable (<1.3 ms total!)
    const wheelSubsteps = v < 6 ? 8 : v < 18 ? 4 : 1;
    const subDt = BENCH_DT / wheelSubsteps;
    pacejkaScratch.D = maxTractionN * longCamberDriven;

    let accumFx = 0;
    for (let s = 0; s < wheelSubsteps; s++) {
      const kappa = clamp((omegaDriven * rDriven - v) / vLongDenom, -1.5, 1.5);
      lastKappa = kappa;
      const fxStep = evaluatePacejka(kappa, pacejkaScratch);
      accumFx += fxStep;
      const netWheelTorque = driveTorqueTotalNm - fxStep * rDriven;
      let nextOmega = omegaDriven + netWheelTorque * invAxleInertia * subDt;
      const rrDecel = drivenRrTorqueNm * invAxleInertia * subDt;
      if (Math.abs(nextOmega) <= rrDecel) {
        nextOmega = 0;
      } else {
        nextOmega -= Math.sign(nextOmega) * rrDecel;
      }
      omegaDriven = clamp(nextOmega, -450, 450);
    }

    // Re-sync engine RPM after wheel spin when rigidly locked (matching vehicle-solver post-spin sync)
    if (inGear && clutchEngagement >= 0.95) {
      const postImplied = omegaDriven * totalRatio * rpmScaleConst;
      const postSlip =
        gear === 1 && postImplied < launchRpm ? clamp((launchRpm - postImplied) / 500, 0, 1) : 0;
      if (postSlip === 0) {
        rpm = clamp(postImplied, vehicle.idleRpm * 0.8, vehicle.revLimiterRpm + 180);
      }
    }

    const fxDrivenN = accumFx / wheelSubsteps;
    const netForceN = fxDrivenN - aero.dragForceN - freeRrN;
    const accelMs2 = netForceN * invMassTotal;
    const prevV = v;
    v = Math.max(0, v + accelMs2 * BENCH_DT);
    prevLongG = accelMs2 / 9.81;

    if (v > maxSpeedMs) {
      maxSpeedMs = v;
    }

    if (zeroTo100S === null && v >= TARGET_100_KPH_MS) {
      const frac = clamp((TARGET_100_KPH_MS - prevV) / Math.max(1e-5, v - prevV), 0, 1);
      zeroTo100S = (tick - 1 + frac) * BENCH_DT;
    }

    // WOT thermal rejection using exact shared stepEngineTemperatureC (zero allocation)
    const prevTempC = engineTempC;
    thermalScratch.engineTempC = engineTempC;
    thermalScratch.speedMs = v;
    thermalScratch.enginePowerHp = enginePowerHp;
    thermalScratch.engineRpm = rpm;
    thermalScratch.turboBoostBar = boostBar;
    thermalScratch.throttle = effectiveThrottle;
    thermalScratch.damageSeverity = engineLimp ? 'limping' : 'healthy';

    engineTempC = stepEngineTemperatureC(thermalScratch);

    if (!engineLimp && engineTempC >= vehicle.engineMaxSafeTempC) {
      engineLimp = true;
      if (secondsToLimp === null) {
        const frac = clamp(
          (vehicle.engineMaxSafeTempC - prevTempC) / Math.max(1e-5, engineTempC - prevTempC),
          0,
          1
        );
        secondsToLimp = (tick - 1 + frac) * BENCH_DT;
      }
    } else if (engineLimp && engineTempC <= vehicle.engineMaxSafeTempC - 8) {
      engineLimp = false;
    }

    if (tick === 1800) {
      wot30sTempC = engineTempC;
    } else if (
      tick > 1920 &&
      zeroTo100S !== null &&
      !engineLimp &&
      engineTempC < vehicle.engineMaxSafeTempC - 2 &&
      Math.abs(accelMs2) < 0.008 &&
      Math.abs(engineTempC - prevTempC) < 0.0004
    ) {
      break;
    }
  }

  // ------------------------------------------------------------------
  // 2. 1D Threshold-ABS 100 -> 0 km/h Braking Distance Integration
  // ------------------------------------------------------------------
  const wheelEquivMassAllKg =
    (vehicle.wheelRotationalInertiaKgM2[0] + vehicle.wheelRotationalInertiaKgM2[1]) / (rFront * rFront) +
    (vehicle.wheelRotationalInertiaKgM2[2] + vehicle.wheelRotationalInertiaKgM2[3]) / (rRear * rRear);
  const invBrakeMassKg = 1 / (totalMassKg + wheelEquivMassAllKg);

  let vBrake = TARGET_100_KPH_MS;
  let brakeDistM = 0;
  let prevDecelG = 0.85;
  const maxBrakeTicks = 1200; // 20s cap

  for (let tick = 0; tick < maxBrakeTicks && vBrake > 0.05; tick++) {
    const aero = computeStraightLineAeroForces(
      vBrake,
      vehicle.frontalAreaM2,
      vehicle.dragCoefficientCd,
      vehicle.liftCoefficientFrontCl,
      vehicle.liftCoefficientRearCl,
      bias.aero_drag_mult,
      bias.aero_downforce_mult,
      aeroScratch
    );

    const longTransferN = (weightN * clamp(prevDecelG, 0, 2.2) * cgH) / wheelbaseM;
    const fzFrontAxle = clamp(weightN * frontFrac + aero.downforceFrontN + longTransferN, 400, weightN * 1.9);
    const fzRearAxle = clamp(weightN * rearFrac + aero.downforceRearN - longTransferN, 200, weightN * 1.5);

    const muFront = computeLoadSensitiveMu(vehicle.peakTireMuFront, fzFrontAxle * 0.5, 3600) * gripMult;
    const muRear = computeLoadSensitiveMu(vehicle.peakTireMuRear, fzRearAxle * 0.5, 3600) * gripMult;

    // Threshold-ABS maintains ~95% peak longitudinal Pacejka utilization without lockup
    const frontTireMaxN = muFront * fzFrontAxle * 0.95;
    const rearTireMaxN = muRear * fzRearAxle * 0.92;

    const frontCaliperN = (vehicle.maxBrakeTorquePerAxleFrontNm * vehicle.brakeColdBiteFactor) / rFront;
    const rearCaliperN = (vehicle.maxBrakeTorquePerAxleRearNm * vehicle.brakeColdBiteFactor) / rRear;

    const fBrakeFront = Math.min(frontCaliperN, frontTireMaxN);
    const fBrakeRear = Math.min(rearCaliperN, rearTireMaxN);

    const rollingResistN = computeRollingResistanceForceN(
      weightN + aero.downforceTotalN,
      'tarmac',
      coldPsi
    );

    const totalDecelForceN = fBrakeFront + fBrakeRear + aero.dragForceN + rollingResistN;
    const decelMs2 = Math.max(1.0, totalDecelForceN * invBrakeMassKg);
    prevDecelG = decelMs2 / 9.81;

    const vNext = vBrake - decelMs2 * BENCH_DT;
    if (vNext <= 0) {
      const stopDt = vBrake / decelMs2;
      brakeDistM += 0.5 * vBrake * stopDt;
      vBrake = 0;
      break;
    } else {
      brakeDistM += 0.5 * (vBrake + vNext) * BENCH_DT;
      vBrake = vNext;
    }
  }

  // ------------------------------------------------------------------
  // 3. Separate Analytic Pacejka Steady-State Lateral Cornering G
  // ------------------------------------------------------------------
  const steadyLatG = computeSteadyStateLateralG({
    totalMassKg,
    frontWeightDistributionPct: vehicle.frontWeightDistributionPct,
    cgHeightM: cgH,
    trackWidthM: vehicle.trackWidthM,
    peakTireMuFront: vehicle.peakTireMuFront,
    peakTireMuRear: vehicle.peakTireMuRear,
    pacejkaB: vehicle.pacejkaB,
    pacejkaC: vehicle.pacejkaC,
    pacejkaE: vehicle.pacejkaE,
    camberFrontDeg: build.suspension.camberFrontDeg,
    camberRearDeg: build.suspension.camberRearDeg,
    frontalAreaM2: vehicle.frontalAreaM2,
    liftCoefficientFrontCl: vehicle.liftCoefficientFrontCl,
    liftCoefficientRearCl: vehicle.liftCoefficientRearCl,
    pacejkaGripMult: gripMult,
    aeroDownforceMult: bias.aero_downforce_mult,
  });

  const safeZeroTo100 =
    zeroTo100S !== null && Number.isFinite(zeroTo100S)
      ? Math.round(zeroTo100S * 100) / 100
      : 60.0;
  const safeTrueVmaxKph = Number.isFinite(maxSpeedMs) ? Math.round(maxSpeedMs * 3.6 * 10) / 10 : 0;
  const safeBrake100To0M = Number.isFinite(brakeDistM) ? Math.round(brakeDistM * 10) / 10 : 99.9;
  const safeSteadyLatG = Number.isFinite(steadyLatG) ? steadyLatG : 0.8;
  const safeWot30sTempC = Number.isFinite(wot30sTempC) ? Math.round(wot30sTempC * 10) / 10 : 85;
  const safeSecondsToLimp =
    secondsToLimp !== null && Number.isFinite(secondsToLimp)
      ? Math.round(secondsToLimp * 10) / 10
      : null;

  return {
    zeroTo100S: safeZeroTo100,
    trueVmaxKph: safeTrueVmaxKph,
    brake100To0M: safeBrake100To0M,
    steadyLatG: safeSteadyLatG,
    wot30sTempC: safeWot30sTempC,
    secondsToLimp: safeSecondsToLimp,
  };
}
