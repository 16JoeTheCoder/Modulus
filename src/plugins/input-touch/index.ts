import {
  DEFAULT_CONTROL_SETTINGS,
  type ControlSettings,
} from '../../contracts/simulation';
import type {
  IEngineContext,
  IInputState,
  IModulusPlugin,
  IVehicleRuntimeState,
} from '../../core/types';
import { clampUnit } from '../input/controlCurves';
import { DeterministicInputShaper } from '../input-keyboard/inputShaper';

function detectCoarsePointer(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
      return true;
    }
  } catch {
    // ignore
  }
  return 'ontouchstart' in window && navigator.maxTouchPoints > 0;
}

/**
 * DOM `setPointerCapture`-driven Mobile Touch Input Controller (`priority: 31`).
 *
 * Phase 1 Overhaul (`06_SPEC` §2 & `07_SPEC` §4A):
 * - ZERO viewport-% canvas touch listeners (eliminates BRK-in-GAS showstopper).
 * - Driven exclusively by interactive DOM elements in `TouchControlsHud.tsx` using `setPointerCapture`.
 * - Immediately zeroes all active axes on `pointercancel`, `window.blur`, `visibilitychange`,
 *   `vehicle:reset`, `vehicle:cooked`, and `mode:changed`.
 * - Routes steering & pedals through `DeterministicInputShaper` + upstream `ControlSettings` curves
 *   so 120 Hz `GhostRecorder` replays achieve exact round-trip parity.
 */
class InputTouchController {
  private ctx: IEngineContext | null = null;
  private enabled = false;
  private controlSettings: ControlSettings = { ...DEFAULT_CONTROL_SETTINGS };
  private shaper = new DeterministicInputShaper();

  private targetSteer = 0;
  private targetThrottle = 0;
  private targetBrake = 0;
  private targetHandbrake = 0;
  private prevBrakeActive = false;
  private hasAnyActiveContact = false;

  private unsubs: Array<() => void> = [];
  private boundManualToggle: (e: Event) => void;
  private boundBlur: () => void;
  private boundVisibility: () => void;

  constructor() {
    this.boundManualToggle = (e) => this.onManualToggle(e);
    this.boundBlur = () => this.clearAllAxes();
    this.boundVisibility = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.clearAllAxes();
      }
    };
  }

  public init(ctx: IEngineContext): void {
    this.ctx = ctx;
    this.enabled = detectCoarsePointer();
    if (typeof ctx.getControlSettings === 'function') {
      this.controlSettings = ctx.getControlSettings();
    }

    this.unsubs = [
      ctx.events.on('controls:changed', ({ settings }) => {
        this.controlSettings = settings;
      }),
      ctx.events.on('vehicle:reset', () => {
        this.clearAllAxes();
      }),
      ctx.events.on('vehicle:cooked', () => {
        this.clearAllAxes();
      }),
      ctx.events.on('mode:changed', ({ mode }) => {
        if (mode !== 'track') {
          this.clearAllAxes();
        }
      }),
    ];

    if (typeof window !== 'undefined') {
      window.addEventListener('modulus:touch-mode', this.boundManualToggle);
      window.addEventListener('blur', this.boundBlur);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundVisibility);
    }
  }

  public dispose(): void {
    this.unsubs.forEach((fn) => fn());
    this.unsubs = [];
    if (typeof window !== 'undefined') {
      window.removeEventListener('modulus:touch-mode', this.boundManualToggle);
      window.removeEventListener('blur', this.boundBlur);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.boundVisibility);
    }
    this.clearAllAxes();
    this.ctx = null;
  }

  private onManualToggle(e: Event): void {
    const custom = e as CustomEvent<{ enabled?: boolean }>;
    if (typeof custom.detail?.enabled === 'boolean') {
      this.enabled = custom.detail.enabled;
      if (!this.enabled) {
        this.clearAllAxes();
      }
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.clearAllAxes();
  }

  public setSteer(steer: number): void {
    this.enabled = true;
    this.targetSteer = clampUnit(steer, -1, 1);
    this.recomputeContactFlag();
  }

  public setThrottle(throttle: number): void {
    this.enabled = true;
    this.targetThrottle = clampUnit(throttle, 0, 1);
    this.recomputeContactFlag();
  }

  public setBrake(brake: number): void {
    this.enabled = true;
    const next = clampUnit(brake, 0, 1);
    if (next > 0.15 && !this.prevBrakeActive) {
      this.ctx?.setHardwareInput('touch', { brakeFreshPress: true, inputSource: 'touch' });
    }
    this.prevBrakeActive = next > 0.15;
    this.targetBrake = next;
    this.recomputeContactFlag();
  }

  public setHandbrake(handbrake: number): void {
    this.enabled = true;
    this.targetHandbrake = clampUnit(handbrake, 0, 1);
    this.recomputeContactFlag();
  }

  public triggerShift(direction: 'up' | 'down'): void {
    if (!this.ctx) return;
    this.ctx.setHardwareInput('touch', {
      gearUp: direction === 'up',
      gearDown: direction === 'down',
      inputSource: 'touch',
    });
  }

  public clearAllAxes(): void {
    this.targetSteer = 0;
    this.targetThrottle = 0;
    this.targetBrake = 0;
    this.targetHandbrake = 0;
    this.prevBrakeActive = false;
    this.hasAnyActiveContact = false;
    this.shaper.reset();
    this.ctx?.setHardwareInput('touch', {
      steer: 0,
      throttle: 0,
      brake: 0,
      handbrake: 0,
      clutch: 0,
      brakeFreshPress: false,
    });
  }

  private recomputeContactFlag(): void {
    this.hasAnyActiveContact =
      Math.abs(this.targetSteer) > 0.001 ||
      this.targetThrottle > 0.001 ||
      this.targetBrake > 0.001 ||
      this.targetHandbrake > 0.001;
  }

  public step(dt: number, state: IVehicleRuntimeState, input: IInputState): void {
    if (!this.ctx) return;

    if (!this.enabled || this.ctx.getVisualMode() !== 'track' || state.isCooked) {
      if (this.hasAnyActiveContact) {
        this.clearAllAxes();
      }
      return;
    }

    if (state.aiEnabled) return;

    // Only assert touch ownership when touch has active contacts or is decaying cleanly to zero
    const currentlyActive =
      this.hasAnyActiveContact ||
      (input.inputSource === 'touch' &&
        (Math.abs(input.steer) > 0.002 ||
          input.throttle > 0.002 ||
          input.brake > 0.002 ||
          input.handbrake > 0.002));

    if (!currentlyActive) return;

    const tuning = this.ctx.getBalanceConfig().physics_bias;
    const shaped = this.shaper.step(
      dt,
      {
        throttle: this.targetThrottle,
        brake: this.targetBrake,
        steer: this.targetSteer,
        handbrake: this.targetHandbrake,
      },
      state,
      state.assistPreset,
      tuning.steering_response,
      tuning.drift_forgiveness,
      this.controlSettings,
      'touch'
    );

    state.rawSteerInput = this.targetSteer;
    state.commandedSteer = shaped.steer;

    input.steer = shaped.steer;
    input.throttle = shaped.throttle;
    input.brake = shaped.brake;
    input.handbrake = shaped.handbrake;
    input.clutch = 0;
    input.inputSource = 'touch';

    this.ctx.setHardwareInput('touch', {
      steer: shaped.steer,
      throttle: shaped.throttle,
      brake: shaped.brake,
      handbrake: shaped.handbrake,
      clutch: 0,
      inputSource: 'touch',
    });
  }
}

const touchController = new InputTouchController();

export function setTouchSteerAxis(steer: number): void {
  touchController.setSteer(steer);
}

export function setTouchThrottleAxis(throttle: number): void {
  touchController.setThrottle(throttle);
}

export function setTouchBrakeAxis(brake: number): void {
  touchController.setBrake(brake);
}

export function setTouchHandbrakeAxis(handbrake: number): void {
  touchController.setHandbrake(handbrake);
}

export function triggerTouchShift(direction: 'up' | 'down'): void {
  touchController.triggerShift(direction);
}

export function clearAllTouchAxes(): void {
  touchController.clearAllAxes();
}

export function setTouchControlsEnabled(enabled: boolean): void {
  touchController.setEnabled(enabled);
}

export const inputTouchPlugin: IModulusPlugin = {
  id: 'input-touch',
  version: '2.0.0',
  priority: 31,
  init(ctx) {
    touchController.init(ctx);
  },
  onPhysicsStep(dt, state, input) {
    touchController.step(dt, state, input);
  },
  dispose() {
    touchController.dispose();
  },
};
