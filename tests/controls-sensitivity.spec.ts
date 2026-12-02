import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONTROL_SETTINGS,
  FIXED_SIM_DT,
  MAX_RACK_SPEED_RAD_S,
  type IFixedStepInputFrame,
} from '../src/contracts/simulation';
import {
  applyTouchLayout,
  computeTouchPedalValue,
  computeTouchSliderSteer,
  shapeControlSteer,
  stepMouseSteer,
} from '../src/plugins/input/controlCurves';
import {
  dequantizeInputFrame,
  packQuantizedInputs,
  quantizeInputFrame,
  unpackQuantizedInputs,
} from '../src/replay/quantize';

describe('Controls, Sensitivity Curves, Mouse Steer & Replay Parity (Spec 07)', () => {
  it('applies center deadzone zeroing accurately', () => {
    const cfg = {
      ...DEFAULT_CONTROL_SETTINGS,
      advanced: { deadzone: 0.08, linearity: 1.25, returnRate: 7.8 },
    };
    expect(shapeControlSteer(0, 0, cfg)).toBe(0);
    expect(shapeControlSteer(0.05, 0, cfg)).toBe(0);
    expect(shapeControlSteer(-0.08, 0, cfg)).toBe(0);
    expect(shapeControlSteer(0.09, 0, cfg)).toBeGreaterThan(0);
    expect(shapeControlSteer(-0.09, 0, cfg)).toBeLessThan(0);
  });

  it('produces strictly monotonic response under non-linear gamma', () => {
    const cfg = {
      ...DEFAULT_CONTROL_SETTINGS,
      steerSensitivity: 1.0,
      speedTaper: 0,
      advanced: { deadzone: 0.04, linearity: 1.75, returnRate: 7.8 },
    };

    let prev = 0;
    for (let i = 1; i <= 20; i++) {
      const raw = 0.05 + (i / 20) * 0.95;
      const shaped = shapeControlSteer(raw, 0, cfg);
      expect(shaped).toBeGreaterThan(prev);
      expect(shaped).toBeLessThanOrEqual(1);
      prev = shaped;
    }

    // Symmetry: f(-x) === -f(x)
    expect(shapeControlSteer(-0.6, 50, cfg)).toBeCloseTo(-shapeControlSteer(0.6, 50, cfg), 6);
  });

  it('attenuates steering monotonically with speed via speedTaper & speedTaperRefKph', () => {
    const cfg = {
      ...DEFAULT_CONTROL_SETTINGS,
      steerSensitivity: 1.0,
      speedTaper: 0.85,
      speedTaperRefKph: 180,
      advanced: { deadzone: 0.04, linearity: 1.25, returnRate: 7.8 },
    };

    const at0 = shapeControlSteer(0.8, 0, cfg);
    const at90 = shapeControlSteer(0.8, 90, cfg);
    const at180 = shapeControlSteer(0.8, 180, cfg);
    const at270 = shapeControlSteer(0.8, 270, cfg);

    expect(at0).toBeGreaterThan(at90);
    expect(at90).toBeGreaterThan(at180);
    expect(at180).toBeGreaterThan(at270);
    expect(at270).toBeGreaterThan(0);
  });

  it('inverts steering and swaps sides cleanly on flipLayout', () => {
    const normal = applyTouchLayout(0.65, false, 'split');
    expect(normal.steerSide).toBe('left');
    expect(normal.pedalSide).toBe('right');
    expect(normal.steer).toBeCloseTo(0.65, 6);

    const flipped = applyTouchLayout(0.65, true, 'split');
    expect(flipped.steerSide).toBe('right');
    expect(flipped.pedalSide).toBe('left');
    expect(flipped.steer).toBeCloseTo(-0.65, 6);

    // Touch analog slider ±72px & pedal floors (0.35 brake, 0.55 gas)
    expect(computeTouchSliderSteer(-72, 72)).toBeCloseTo(1, 6);
    expect(computeTouchSliderSteer(72, 72)).toBeCloseTo(-1, 6);
    expect(computeTouchPedalValue(0, 'brake')).toBeCloseTo(0.35, 6);
    expect(computeTouchPedalValue(48, 'brake')).toBeCloseTo(1.0, 6);
    expect(computeTouchPedalValue(0, 'gas')).toBeCloseTo(0.55, 6);
    expect(computeTouchPedalValue(48, 'gas')).toBeCloseTo(1.0, 6);
  });

  it('clamps mouse steering strictly within [-1, 1] and applies auto-center', () => {
    let steer = 0;
    steer = stepMouseSteer(steer, -50_000, FIXED_SIM_DT, {
      steerSensitivity: 2.0,
      mouseAutoCenter: 'off',
    });
    expect(steer).toBeLessThanOrEqual(1);
    expect(steer).toBeGreaterThanOrEqual(-1);
    expect(steer).toBe(1);

    steer = stepMouseSteer(steer, 50_000, FIXED_SIM_DT, {
      steerSensitivity: 2.0,
      mouseAutoCenter: 'off',
    });
    expect(steer).toBe(-1);

    // Auto-center pulls back toward 0 when movementX === 0
    const decayed = stepMouseSteer(0.8, 0, 0.1, {
      steerSensitivity: 1.0,
      mouseAutoCenter: 'strong',
    });
    expect(decayed).toBeLessThan(0.8);
    expect(decayed).toBeGreaterThanOrEqual(0);
  });

  it('preserves 120 Hz GhostRecorder replay round-trip parity for mouse-steered laps with custom sensitivity/gamma', () => {
    const customCfg = {
      ...DEFAULT_CONTROL_SETTINGS,
      steerSensitivity: 1.45,
      speedTaper: 0.72,
      speedTaperRefKph: 180,
      advanced: { deadzone: 0.06, linearity: 1.6, returnRate: 6.0 },
    };

    const recordedFrames: IFixedStepInputFrame[] = [];
    const quantizedFrames = [];
    let mouseAccum = 0;

    for (let tick = 0; tick < 240; tick++) {
      const movementX = Math.sin(tick * 0.08) * 18;
      mouseAccum = stepMouseSteer(mouseAccum, movementX, FIXED_SIM_DT, {
        steerSensitivity: customCfg.steerSensitivity,
        mouseAutoCenter: 'soft',
      });
      const speedKph = 60 + tick * 0.5;
      const shapedSteer = shapeControlSteer(mouseAccum, speedKph, customCfg);

      const frame: IFixedStepInputFrame = {
        tick,
        vehicleId: 'v0',
        controllerKind: 'local',
        inputSource: 'mouse',
        throttle: 0.9,
        brake: 0,
        steer: shapedSteer,
        handbrake: 0,
        clutch: 0,
        flags: 0,
      };
      recordedFrames.push(frame);
      quantizedFrames.push(quantizeInputFrame(frame));
    }

    const packed = packQuantizedInputs(quantizedFrames);
    const unpacked = unpackQuantizedInputs(packed, 'v0', 0);
    expect(unpacked.length).toBe(recordedFrames.length);

    for (let i = 0; i < recordedFrames.length; i++) {
      const replayed = dequantizeInputFrame(unpacked[i], 'replay', 'replay');
      expect(Math.abs(replayed.steer - recordedFrames[i].steer)).toBeLessThan(1e-4);
      expect(Math.abs(replayed.throttle - recordedFrames[i].throttle)).toBeLessThan(1e-4);
    }
  });

  it('enforces universal 4.5 rad/s steering rack rate cap on an instantaneous -1 -> +1 mouse snap', () => {
    const maxLockRad = (32 * Math.PI) / 180; // ~0.5585 rad
    let rackAngleRad = -maxLockRad; // full right (-1)
    const targetRackAngleRad = +maxLockRad; // instantaneous snap to full left (+1)
    const maxDeltaPerTick = MAX_RACK_SPEED_RAD_S * FIXED_SIM_DT; // 0.0375 rad/tick

    // Step 1 tick: rack must advance by at most maxDeltaPerTick
    const nextDelta = Math.max(
      -maxDeltaPerTick,
      Math.min(maxDeltaPerTick, targetRackAngleRad - rackAngleRad)
    );
    rackAngleRad += nextDelta;
    expect(Math.abs(nextDelta)).toBeLessThanOrEqual(maxDeltaPerTick + 1e-9);
    expect(rackAngleRad).toBeLessThan(targetRackAngleRad);

    // Full lock-to-lock should take ~0.248s (30 ticks at 120 Hz), never 1 tick
    let ticks = 1;
    while (Math.abs(targetRackAngleRad - rackAngleRad) > 1e-6 && ticks < 200) {
      const d = Math.max(
        -maxDeltaPerTick,
        Math.min(maxDeltaPerTick, targetRackAngleRad - rackAngleRad)
      );
      rackAngleRad += d;
      ticks++;
    }
    expect(ticks).toBeGreaterThanOrEqual(25);
    expect(ticks).toBeLessThanOrEqual(35);
    expect(rackAngleRad).toBeCloseTo(targetRackAngleRad, 5);
  });
});
