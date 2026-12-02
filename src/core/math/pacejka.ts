import type { AssistPreset } from '../../contracts/simulation';

/**
 * Pure Pacejka "Magic Formula" & Tire Contact Physics Helpers
 * Shared across 120Hz vehicle-solver, <2ms 1D Micro-Bench, AND /admin SVG curve previewer.
 */

export interface IPacejkaParams {
  B: number; // Stiffness factor
  C: number; // Shape factor
  D: number; // Peak value (mu * Fz)
  E: number; // Curvature factor
}

/**
 * Evaluates Pacejka Magic Formula: y(x) = D * sin(C * atan(B*x - E*(B*x - atan(B*x))))
 * @param slip dimensionless slip ratio kappa or slip angle tan(alpha) / radians
 */
export function evaluatePacejka(slip: number, params: IPacejkaParams): number {
  const bx = params.B * slip;
  return params.D * Math.sin(params.C * Math.atan(bx - params.E * (bx - Math.atan(bx))));
}

/**
 * Rear-axle lateral Pacejka C/E shape selection (03_SPEC §2):
 * - Beginner / Sport: softly clamped rear C/E (`C <= 1.28`, `E <= -0.45`) for progressive catchable slides.
 * - Pro: un-clamped true compiled Pacejka `C/E` for sharper peak breakaway & authentic limit handling.
 */
export function getRearLateralPacejkaCE(
  pacejkaC: number,
  pacejkaE: number,
  assistPreset: AssistPreset
): { C: number; E: number } {
  if (assistPreset === 'pro') {
    return { C: pacejkaC, E: pacejkaE };
  }
  return {
    C: Math.min(1.28, pacejkaC),
    E: Math.min(-0.45, pacejkaE),
  };
}

/**
 * Computes normalized friction coefficient mu(alphaDeg) for a given Pacejka parameter set
 * and live admin `pacejka_grip_mult`.
 */
export function evaluateSlipAngleGripCurve(
  slipAngleDeg: number,
  baseMu: number,
  pacejkaGripMult: number,
  B = 10.5,
  C = 1.38,
  E = -0.35
): number {
  const slipRad = (slipAngleDeg * Math.PI) / 180;
  return evaluatePacejka(slipRad, {
    B,
    C,
    D: baseMu * pacejkaGripMult,
    E,
  });
}

/**
 * Tire load sensitivity: actual friction coefficient drops slightly as vertical load Fz rises.
 */
export function computeLoadSensitiveMu(baseMu: number, normalLoadN: number, nominalLoadN = 3600): number {
  if (normalLoadN <= 1) return 0;
  const ratio = normalLoadN / nominalLoadN;
  const sensitivity = Math.max(0.74, 1.06 - 0.08 * ratio);
  return baseMu * sensitivity;
}

/**
 * Computes thermal grip multiplier [0.65 .. 1.04] from tire temperature vs compound window
 * and tire wear [0..1].
 */
export function computeThermalAndWearGripMultiplier(
  tireTempC: number,
  optimalWindowC: [number, number],
  tireWear: number
): number {
  const [minOpt, maxOpt] = optimalWindowC;
  let tempMult = 1.0;
  if (tireTempC < minOpt) {
    const deficit = minOpt - tireTempC;
    tempMult = Math.max(0.70, 1.0 - deficit * 0.0065);
  } else if (tireTempC > maxOpt) {
    const excess = tireTempC - maxOpt;
    tempMult = Math.max(0.62, 1.0 - excess * 0.0085);
  } else {
    tempMult = 1.02;
  }
  const wearMult = Math.max(0.55, 1.0 - Math.pow(Math.max(0, Math.min(1, tireWear)), 1.45) * 0.42);
  return tempMult * wearMult;
}

/**
 * Combined slip friction ellipse scaling so longitudinal + lateral forces never exceed mu * Fz.
 */
export function combineFrictionCircle(
  fxPure: number,
  fyPure: number,
  maxForceN: number
): { fx: number; fy: number } {
  const mag = Math.hypot(fxPure, fyPure);
  if (mag <= maxForceN || mag < 1e-5) {
    return { fx: fxPure, fy: fyPure };
  }
  const scale = maxForceN / mag;
  return { fx: fxPure * scale, fy: fyPure * scale };
}

export interface ISteadyLatGInput {
  totalMassKg: number;
  frontWeightDistributionPct: number;
  cgHeightM: number;
  trackWidthM: number;
  peakTireMuFront: number;
  peakTireMuRear: number;
  pacejkaB: number;
  pacejkaC: number;
  pacejkaE: number;
  camberFrontDeg: number;
  camberRearDeg: number;
  frontalAreaM2: number;
  liftCoefficientFrontCl: number;
  liftCoefficientRearCl: number;
  pacejkaGripMult: number;
  aeroDownforceMult: number;
  /** Reference cornering speed in m/s (default 27.78 m/s = 100 km/h sweeper). */
  referenceSpeedMs?: number;
}

function peakNormalizedPacejka(B: number, C: number, E: number): number {
  let maxVal = 0;
  for (let i = 1; i <= 24; i++) {
    const slip = i * 0.012;
    const val = Math.abs(evaluatePacejka(slip, { B, C, D: 1, E }));
    if (val > maxVal) maxVal = val;
  }
  return maxVal > 0 ? maxVal : 1;
}

function computeLatCamberMult(camberDeg: number): number {
  const absDeg = Math.abs(camberDeg);
  return camberDeg <= 0
    ? 1.0 + Math.min(absDeg, 3.0) * 0.022 - Math.max(0, absDeg - 3.6) * 0.025
    : 1.0 - absDeg * 0.035;
}

/**
 * Analytic Pacejka steady-state lateral cornering G solver at static + aero normal load (03_SPEC §1).
 * Accounts for tire load sensitivity, lateral load transfer across inner/outer wheels, camber,
 * aero downforce at cornering speed, and front/rear moment-balance limiting axle.
 */
export function computeSteadyStateLateralG(input: ISteadyLatGInput): number {
  const massKg = Math.max(400, input.totalMassKg);
  const weightN = massKg * 9.81;
  const frontFrac = Math.max(0.25, Math.min(0.75, input.frontWeightDistributionPct / 100));
  const rearFrac = 1 - frontFrac;
  const trackM = Math.max(1.1, input.trackWidthM);
  const cgH = Math.max(0.2, input.cgHeightM);
  const vRef = input.referenceSpeedMs ?? 27.78; // 100 km/h steady sweeper

  const q = 0.5 * 1.225 * vRef * vRef * input.frontalAreaM2 * input.aeroDownforceMult;
  const fzFrontAxle = weightN * frontFrac + q * Math.max(0, input.liftCoefficientFrontCl);
  const fzRearAxle = weightN * rearFrac + q * Math.max(0, input.liftCoefficientRearCl);

  const peakNormFront = peakNormalizedPacejka(input.pacejkaB, input.pacejkaC, input.pacejkaE);
  const rearCE = getRearLateralPacejkaCE(input.pacejkaC, input.pacejkaE, 'sport');
  const peakNormRear = peakNormalizedPacejka(input.pacejkaB, rearCE.C, rearCE.E);

  const camberFrontMult = computeLatCamberMult(input.camberFrontDeg);
  const camberRearMult = computeLatCamberMult(input.camberRearDeg);
  const gripMult = Math.max(0.4, input.pacejkaGripMult);

  let latG = 1.0;
  for (let iter = 0; iter < 5; iter++) {
    const totalTransferN = (weightN * latG * cgH) / trackM;
    const dFzFront = totalTransferN * frontFrac;
    const dFzRear = totalTransferN * rearFrac;

    const fzFL = Math.max(50, 0.5 * fzFrontAxle + dFzFront);
    const fzFR = Math.max(50, 0.5 * fzFrontAxle - dFzFront);
    const fzRL = Math.max(50, 0.5 * fzRearAxle + dFzRear);
    const fzRR = Math.max(50, 0.5 * fzRearAxle - dFzRear);

    const fyFront =
      (computeLoadSensitiveMu(input.peakTireMuFront, fzFL, 3600) * fzFL +
        computeLoadSensitiveMu(input.peakTireMuFront, fzFR, 3600) * fzFR) *
      gripMult *
      camberFrontMult *
      peakNormFront;

    const fyRear =
      (computeLoadSensitiveMu(input.peakTireMuRear, fzRL, 3600) * fzRL +
        computeLoadSensitiveMu(input.peakTireMuRear, fzRR, 3600) * fzRR) *
      gripMult *
      camberRearMult *
      peakNormRear;

    // Yaw-moment equilibrium about CG limits steady-state cornering to the weaker axle
    const fyBalanced = Math.min(fyFront / frontFrac, fyRear / rearFrac);
    const nextLatG = fyBalanced / weightN;
    if (!Number.isFinite(nextLatG)) break;
    latG = latG * 0.3 + nextLatG * 0.7;
  }

  return Math.max(0.3, Math.round(latG * 100) / 100);
}
