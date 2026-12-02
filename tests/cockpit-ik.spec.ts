import { describe, expect, it } from 'vitest';
import {
  COCKPIT_IK_CONSTANTS,
  VISUAL_STEER_WHEEL_MAX_RAD,
  evaluateCockpitDriverPose,
  resolveShowDriverLimbs,
  type Phase1DashArchetype,
} from '../src/plugins/car-assembler/buildCockpit';
import {
  computeCockpitFovDeg,
  createHeadJoltState,
  resetHeadJoltState,
  stepHeadJolt120Hz,
} from '../src/plugins/fx-renderer/headJolt';

function dist3(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number }
): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function isFiniteVec3(v: { x: number; y: number; z: number }): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

describe('Cockpit 2-Bone Analytic IK & 120Hz 3-DOF Head-Jolt (Spec 07)', () => {
  const archetypes: Phase1DashArchetype[] = ['sport', 'truck'];
  const shiftDurationsMs = [180, 95, 0] as const;
  const STEER_STEPS = 41; // [-1 .. +1]
  const SHIFT_STEPS = 11; // [0 .. 1]

  it('41x11 sweep across both P1 archetypes and 180/95/0ms shifts has 0 NaNs, <1mm bone error, and zero spaghetti crossover', () => {
    let evaluated = 0;

    for (const dashArchetype of archetypes) {
      for (const shiftDurationMs of shiftDurationsMs) {
        for (let si = 0; si < STEER_STEPS; si++) {
          const steer = -1 + (2 * si) / (STEER_STEPS - 1);
          for (let pi = 0; pi < SHIFT_STEPS; pi++) {
            const shiftProgress01 = pi / (SHIFT_STEPS - 1);
            const pose = evaluateCockpitDriverPose({
              steer,
              shiftProgress01,
              shiftDurationMs,
              dashArchetype,
            });
            evaluated++;

            // Visual wheel clamp ±135°
            expect(Number.isFinite(pose.wheelAngleRad)).toBe(true);
            expect(Math.abs(pose.wheelAngleRad)).toBeLessThanOrEqual(
              VISUAL_STEER_WHEEL_MAX_RAD + 1e-6
            );

            // 7-DCT / 0ms shift keeps left hand on wheel
            if (shiftDurationMs === 0) {
              expect(pose.shifterBlend).toBe(0);
            }

            const { leftArm, rightArm } = pose;
            for (const arm of [leftArm, rightArm]) {
              expect(isFiniteVec3(arm.shoulder)).toBe(true);
              expect(isFiniteVec3(arm.elbow)).toBe(true);
              expect(isFiniteVec3(arm.wrist)).toBe(true);

              const measuredUpper = dist3(arm.shoulder, arm.elbow);
              const measuredForearm = dist3(arm.elbow, arm.wrist);
              expect(Math.abs(measuredUpper - COCKPIT_IK_CONSTANTS.L1)).toBeLessThan(1e-3);
              expect(Math.abs(measuredForearm - COCKPIT_IK_CONSTANTS.L2)).toBeLessThan(1e-3);

              // Elbows stay below shoulders
              expect(arm.elbow.y).toBeLessThan(arm.shoulder.y);
            }

            // No arm/wrist crossover across vehicle centerline (eye-local +X Left, -X Right)
            expect(leftArm.elbow.x).toBeGreaterThan(0);
            expect(rightArm.elbow.x).toBeLessThan(0);
            expect(leftArm.wrist.x).toBeGreaterThan(0);
            expect(rightArm.wrist.x).toBeLessThan(0);
          }
        }
      }
    }

    expect(evaluated).toBe(archetypes.length * shiftDurationsMs.length * STEER_STEPS * SHIFT_STEPS);
  });

  it('120Hz 3-DOF head-jolt stays bounded, has 0 buffeting at 0 kph, and zeroes pos/vel on vehicle:reset', () => {
    const state = createHeadJoltState();

    // At 0 kph and 0 G, buffeting must be exactly 0 (clamped BEFORE squaring)
    const idleOut = stepHeadJolt120Hz(state, {
      lateralG: 0,
      verticalG: 0,
      longitudinalG: 0,
      speedKph: 0,
      isShifting: false,
      shiftDirection: 0,
      shiftDurationS: 0.18,
      gForceMotion: 0.7,
      isMobile: true,
    });
    expect(idleOut.bufY).toBe(0);

    // Drive heavy G + upshift impulse
    for (let i = 0; i < 60; i++) {
      const out = stepHeadJolt120Hz(state, {
        lateralG: 1.8,
        verticalG: 1.2,
        longitudinalG: -1.4,
        speedKph: 240,
        isShifting: i >= 10 && i < 20,
        shiftDirection: 1,
        shiftDurationS: 0.095,
        gForceMotion: 1.0,
        isMobile: true,
      });
      expect(Number.isFinite(out.offsetX)).toBe(true);
      expect(Number.isFinite(out.offsetY)).toBe(true);
      expect(Number.isFinite(out.offsetZ)).toBe(true);
      expect(Math.abs(out.offsetX)).toBeLessThanOrEqual(0.045 + 1e-6);
      expect(Math.abs(out.offsetY)).toBeLessThanOrEqual(0.03 + 1e-6);
      expect(out.offsetZ).toBeGreaterThanOrEqual(-0.035 - 1e-6);
      expect(out.offsetZ).toBeLessThanOrEqual(0.045 + 1e-6);
      expect(Math.abs(out.pitchDeg)).toBeLessThanOrEqual(3.0 + 1e-6);
      expect(Math.abs(out.rollDeg)).toBeLessThanOrEqual(3.0 + 1e-6);
    }

    expect(state.pos.length()).toBeGreaterThan(0);

    // Reset hygiene (vehicle:reset / mode:changed)
    resetHeadJoltState(state);
    expect(state.pos.x).toBe(0);
    expect(state.pos.y).toBe(0);
    expect(state.pos.z).toBe(0);
    expect(state.vel.x).toBe(0);
    expect(state.vel.y).toBe(0);
    expect(state.vel.z).toBe(0);
  });

  it('caps cockpit speed FOV to +5 deg max and resolves showDriverLimbs auto OFF on Mobile Low', () => {
    const desk0 = computeCockpitFovDeg(0, 16 / 9, false);
    const desk350 = computeCockpitFovDeg(350, 16 / 9, false);
    expect(desk350 - desk0).toBeLessThanOrEqual(5.0 + 1e-6);

    const mob0 = computeCockpitFovDeg(0, 844 / 390, true);
    const mob350 = computeCockpitFovDeg(350, 844 / 390, true);
    expect(mob350 - mob0).toBeLessThanOrEqual(5.0 + 1e-6);

    expect(resolveShowDriverLimbs('auto', true)).toBe(false);
    expect(resolveShowDriverLimbs('auto', false)).toBe(true);
    expect(resolveShowDriverLimbs(true, true)).toBe(true);
    expect(resolveShowDriverLimbs(false, false)).toBe(false);
  });
});
