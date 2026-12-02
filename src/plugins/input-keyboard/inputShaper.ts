import {
  DEFAULT_CONTROL_SETTINGS,
  type AssistPreset,
  type ControlSettings,
  type InputSourceKind,
} from '../../contracts/simulation';
import type { IVehicleRuntimeState } from '../../core/types';
import { clampUnit, shapeControlSteer } from '../input/controlCurves';

function moveTowards(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}

export interface IRawDriverAxes {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (right) .. +1 (left)
  handbrake: number; // 0..1
}

export interface IShapedDriverAxes {
  throttle: number;
  brake: number;
  steer: number; // -1 (right) .. +1 (left), post upstream curve + optional keyboard counter-steer
  handbrake: number;
}

/**
 * Legacy speed-progressive steering authority helper retained for compatibility.
 */
export function computeSpeedSteerAuthority(speedMs: number): number {
  const v = Math.max(0, speedMs);
  if (v <= 3.0) return 1.0;
  return clampUnit(1 / (1 + Math.pow((v - 3.0) / 11.5, 1.35)), 0.16, 1.0);
}

/**
 * Deterministic Fixed-Step Driver Input Shaper (`07_SPEC` §2).
 * Executes upstream of `IFixedStepInputFrame` so live runs and 120 Hz `GhostRecorder`
 * replays achieve exact round-trip parity.
 *
 * - Applies `ControlSettings` deadzone, linearity, sensitivity, speed-taper, and returnRate.
 * - Hard-disables keyboard counter-steer assist when `inputSource === 'mouse'`.
 */
export class DeterministicInputShaper {
  private throttle = 0;
  private brake = 0;
  private steer = 0;
  private handbrake = 0;

  public reset(): void {
    this.throttle = 0;
    this.brake = 0;
    this.steer = 0;
    this.handbrake = 0;
  }

  public step(
    dt: number,
    raw: IRawDriverAxes,
    state: Pick<IVehicleRuntimeState, 'speedMs' | 'localVelocity' | 'yawRateRadS'>,
    assistPreset: AssistPreset,
    steeringResponse = 1,
    driftForgiveness = 0,
    controlSettings: ControlSettings = DEFAULT_CONTROL_SETTINGS,
    inputSource: InputSourceKind = 'keyboard'
  ): IShapedDriverAxes {
    const throttleTarget = clampUnit(raw.throttle, 0, 1);
    const brakeTarget = clampUnit(raw.brake, 0, 1);
    const handbrakeTarget = clampUnit(raw.handbrake, 0, 1);
    const rawSteer = clampUnit(raw.steer, -1, 1);

    // Progressive pedal ramping for digital keyboard taps; analog touch/mouse pedals respond crisply
    const isAnalogPedal = inputSource === 'touch';
    const throttleRate = isAnalogPedal ? 24.0 : throttleTarget > this.throttle ? 6.5 : 14.0;
    const brakeRate = isAnalogPedal ? 26.0 : brakeTarget > this.brake ? 7.5 : 16.0;
    this.throttle = moveTowards(this.throttle, throttleTarget, throttleRate * dt);
    this.brake = moveTowards(this.brake, brakeTarget, brakeRate * dt);
    this.handbrake = moveTowards(this.handbrake, handbrakeTarget, 16.0 * dt);

    const speedMs = Math.max(0, state.speedMs);
    const speedKph = speedMs * 3.6;

    // Upstream sensitivity / deadzone / linearity / speed-taper curve (`07_SPEC` §2)
    const targetSteer = shapeControlSteer(rawSteer, speedKph, controlSettings);

    if (inputSource === 'mouse') {
      // Mouse steering is already analog/direct; zero digital lag and HARD-DISABLE counter-steer assist
      this.steer = targetSteer;
      return {
        throttle: this.throttle,
        brake: this.brake,
        steer: clampUnit(this.steer, -1, 1),
        handbrake: this.handbrake,
      };
    }

    const bodySlipRad =
      state.localVelocity.z > 2.5
        ? Math.atan2(state.localVelocity.x, state.localVelocity.z)
        : 0;
    const absSlipRad = Math.abs(bodySlipRad);

    // Digital keyboard / touch pad smoothing with configurable returnRate
    const isReturning =
      Math.abs(rawSteer) < 0.02 || Math.sign(targetSteer) !== Math.sign(this.steer);
    const returnRate = clampUnit(
      controlSettings.advanced?.returnRate ?? DEFAULT_CONTROL_SETTINGS.advanced.returnRate,
      2.0,
      20.0
    );
    const baseTurnInRate =
      inputSource === 'touch'
        ? 14.0
        : clampUnit(4.6 - (speedMs / 35) * 1.3, 2.6, 4.6);
    const nearCenterBoost = Math.abs(this.steer) < 0.35 ? 1.25 : 1.0;
    const transitionBoost = absSlipRad > 0.16 && isReturning ? 1.28 : 1.0;
    const steerRate = isReturning
      ? returnRate * transitionBoost
      : baseTurnInRate * nearCenterBoost;

    this.steer = moveTowards(this.steer, targetSteer, steerRate * steeringResponse * dt);

    // Catchable counter-steer assist scaled by assistPreset (0 in Pro, hard-disabled on Mouse)
    let counterSteer = 0;
    const assistGain =
      assistPreset === 'beginner' ? 0.48 : assistPreset === 'sport' ? 0.28 : 0.0;

    if (assistGain > 0 && state.localVelocity.z > 4.0) {
      const speedBlend = clampUnit((state.localVelocity.z - 4.0) / 8.0, 0, 1);
      const handbrakeScale = 1.0 - this.handbrake * 0.78;
      const recovery =
        -bodySlipRad * assistGain * (1 + driftForgiveness * 0.9) -
        state.yawRateRadS * driftForgiveness * 0.08;
      counterSteer = clampUnit(recovery, -0.46, 0.46) * speedBlend * handbrakeScale;
    }

    return {
      throttle: this.throttle,
      brake: this.brake,
      steer: clampUnit(this.steer + counterSteer, -1, 1),
      handbrake: this.handbrake,
    };
  }
}
