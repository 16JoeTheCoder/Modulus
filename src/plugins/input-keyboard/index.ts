import {
  DEFAULT_CONTROL_SETTINGS,
  type ControlSettings,
  type DesktopControlPreset,
} from '../../contracts/simulation';
import type {
  CameraPreset,
  IEngineContext,
  IInputState,
  IKeyBindings,
  IModulusPlugin,
  IVehicleRuntimeState,
} from '../../core/types';
import { stepMouseSteer } from '../input/controlCurves';
import { DeterministicInputShaper } from './inputShaper';

const CAMERA_CYCLE: CameraPreset[] = ['cockpit', 'hood', 'chase', 'orbit'];

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function anyHeld(held: Set<string>, codes: string[]): boolean {
  for (let i = 0; i < codes.length; i++) {
    if (held.has(codes[i])) return true;
  }
  return false;
}

function matchesCode(code: string, codes: string[]): boolean {
  return codes.includes(code);
}

function emitPointerLockUiEvent(locked: boolean, preset: DesktopControlPreset): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('modulus:pointer-lock-change', {
      detail: { locked, preset },
    })
  );
}

/**
 * Keyboard & Mouse-Steering Input Controller (`priority: 30`).
 *
 * Phase 1 features (`07_SPEC` §2 & §4A):
 * - Desktop presets: `wasd`, `arrows`, `mouse` (`mousePedals: 'ws' | 'clicks'`, `mouseAutoCenter`).
 * - Zero-Trap Pointer Lock: NEVER auto-locks on load; locks ONLY on explicit click inside the track canvas.
 * - Immediately exits pointer lock & zeroes mouse accumulator on `Esc`, Pause, Lab, Debrief,
 *   `COOKED`, `vehicle:reset`, `blur`, `visibilitychange`, or `pointerlockchange`.
 * - Executes upstream sensitivity/deadzone/linearity/speed-taper before `IFixedStepInputFrame`.
 */
class InputKeyboardController {
  private ctx: IEngineContext | null = null;
  private heldKeys = new Set<string>();
  private shaper = new DeterministicInputShaper();
  private prevBrakeHeld = false;
  private controlSettings: ControlSettings = { ...DEFAULT_CONTROL_SETTINGS };

  // Mouse steering state (zero-trap pointer lock)
  private mouseSteerAccum = 0;
  private pendingMouseDeltaX = 0;
  private mouseButtons = 0; // bit 0 = LMB, bit 1 = RMB
  private pointerLocked = false;

  private unsubs: Array<() => void> = [];

  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;
  private boundVisibility: () => void;
  private boundCanvasClick: (e: MouseEvent) => void;
  private boundMouseMove: (e: MouseEvent) => void;
  private boundMouseDown: (e: MouseEvent) => void;
  private boundMouseUp: (e: MouseEvent) => void;
  private boundContextMenu: (e: MouseEvent) => void;
  private boundPointerLockChange: () => void;

  constructor() {
    this.boundKeyDown = (e) => this.onKeyDown(e);
    this.boundKeyUp = (e) => this.onKeyUp(e);
    this.boundBlur = () => this.onBlur();
    this.boundVisibility = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.releasePointerLockAndZero();
        this.onBlur();
      }
    };
    this.boundCanvasClick = (e) => this.onCanvasClick(e);
    this.boundMouseMove = (e) => this.onMouseMove(e);
    this.boundMouseDown = (e) => this.onMouseDown(e);
    this.boundMouseUp = (e) => this.onMouseUp(e);
    this.boundContextMenu = (e) => this.onContextMenu(e);
    this.boundPointerLockChange = () => this.onPointerLockChange();
  }

  public init(ctx: IEngineContext): void {
    this.ctx = ctx;
    if (typeof ctx.getControlSettings === 'function') {
      this.controlSettings = ctx.getControlSettings();
    }

    this.unsubs = [
      ctx.events.on('vehicle:reset', () => {
        this.shaper.reset();
        this.prevBrakeHeld = false;
        this.mouseSteerAccum = 0;
        this.pendingMouseDeltaX = 0;
      }),
      ctx.events.on('controls:changed', ({ settings }) => {
        const prevPreset = this.controlSettings.desktopPreset;
        this.controlSettings = settings;
        if (prevPreset === 'mouse' && settings.desktopPreset !== 'mouse') {
          this.releasePointerLockAndZero();
        }
        emitPointerLockUiEvent(this.pointerLocked, this.controlSettings.desktopPreset);
      }),
      ctx.events.on('sim:paused', ({ paused }) => {
        if (paused) {
          this.releasePointerLockAndZero();
        }
      }),
      ctx.events.on('mode:changed', ({ mode }) => {
        if (mode !== 'track') {
          this.releasePointerLockAndZero();
          this.shaper.reset();
        }
      }),
      ctx.events.on('vehicle:cooked', () => {
        this.releasePointerLockAndZero();
      }),
    ];

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.boundKeyDown);
      window.addEventListener('keyup', this.boundKeyUp);
      window.addEventListener('blur', this.boundBlur);
      window.addEventListener('mousemove', this.boundMouseMove);
      window.addEventListener('mousedown', this.boundMouseDown);
      window.addEventListener('mouseup', this.boundMouseUp);
      window.addEventListener('contextmenu', this.boundContextMenu);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundVisibility);
      document.addEventListener('pointerlockchange', this.boundPointerLockChange);
    }
    if (ctx.canvas) {
      ctx.canvas.addEventListener('click', this.boundCanvasClick);
    }
  }

  public dispose(): void {
    this.releasePointerLockAndZero();
    this.unsubs.forEach((fn) => fn());
    this.unsubs = [];
    if (this.ctx?.canvas) {
      this.ctx.canvas.removeEventListener('click', this.boundCanvasClick);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.boundKeyDown);
      window.removeEventListener('keyup', this.boundKeyUp);
      window.removeEventListener('blur', this.boundBlur);
      window.removeEventListener('mousemove', this.boundMouseMove);
      window.removeEventListener('mousedown', this.boundMouseDown);
      window.removeEventListener('mouseup', this.boundMouseUp);
      window.removeEventListener('contextmenu', this.boundContextMenu);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.boundVisibility);
      document.removeEventListener('pointerlockchange', this.boundPointerLockChange);
    }
    this.heldKeys.clear();
    this.shaper.reset();
    this.prevBrakeHeld = false;
    this.mouseButtons = 0;
    this.ctx = null;
  }

  private releasePointerLockAndZero(): void {
    this.mouseSteerAccum = 0;
    this.pendingMouseDeltaX = 0;
    this.mouseButtons = 0;
    this.pointerLocked = false;
    if (typeof document !== 'undefined' && document.pointerLockElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore if already unlocked
      }
    }
    emitPointerLockUiEvent(false, this.controlSettings.desktopPreset);
  }

  private onPointerLockChange(): void {
    const canvas = this.ctx?.canvas ?? null;
    const locked = Boolean(
      typeof document !== 'undefined' && canvas && document.pointerLockElement === canvas
    );
    this.pointerLocked = locked;
    if (!locked) {
      this.mouseSteerAccum = 0;
      this.pendingMouseDeltaX = 0;
      this.mouseButtons = 0;
    }
    emitPointerLockUiEvent(locked, this.controlSettings.desktopPreset);
  }

  private onCanvasClick(e: MouseEvent): void {
    if (!this.ctx || !this.ctx.canvas) return;
    if (this.controlSettings.desktopPreset !== 'mouse') return;
    if (this.ctx.getVisualMode() !== 'track') return;
    if (this.ctx.isSimulationPaused()) return;
    if (this.ctx.getRuntimeState().isCooked) return;
    if (e.target !== this.ctx.canvas) return;

    if (typeof document !== 'undefined' && document.pointerLockElement !== this.ctx.canvas) {
      try {
        const res = this.ctx.canvas.requestPointerLock?.() as unknown;
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {});
        }
      } catch {
        // ignore pointer lock rejection
      }
    }
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.pointerLocked || this.controlSettings.desktopPreset !== 'mouse') return;
    if (!this.ctx || this.ctx.getVisualMode() !== 'track') return;
    this.pendingMouseDeltaX += e.movementX;
  }

  private onMouseDown(e: MouseEvent): void {
    if (!this.pointerLocked || this.controlSettings.desktopPreset !== 'mouse') return;
    if (e.button === 0) this.mouseButtons |= 1;
    if (e.button === 2) {
      this.mouseButtons |= 2;
      this.ctx?.setHardwareInput('keyboard', { brakeFreshPress: true });
    }
  }

  private onMouseUp(e: MouseEvent): void {
    if (e.button === 0) this.mouseButtons &= ~1;
    if (e.button === 2) this.mouseButtons &= ~2;
  }

  private onContextMenu(e: MouseEvent): void {
    if (this.pointerLocked && this.controlSettings.desktopPreset === 'mouse') {
      e.preventDefault();
    }
  }

  private onBlur(): void {
    this.heldKeys.clear();
    this.shaper.reset();
    this.prevBrakeHeld = false;
    this.mouseSteerAccum = 0;
    this.pendingMouseDeltaX = 0;
    this.mouseButtons = 0;
    this.ctx?.setHardwareInput('keyboard', {
      throttle: 0,
      brake: 0,
      steer: 0,
      handbrake: 0,
      clutch: 0,
      gearUp: false,
      gearDown: false,
      resetVehicle: false,
      brakeFreshPress: false,
      reverseRequest: false,
    });
  }

  private getEffectiveBindings(): IKeyBindings {
    const base = this.ctx!.getKeyBindings();
    const kb = this.controlSettings.keyBindings;
    const preset = this.controlSettings.desktopPreset;

    if (preset === 'arrows') {
      return {
        ...base,
        throttle: ['ArrowUp'],
        brake: ['ArrowDown'],
        steerLeft: ['ArrowLeft'],
        steerRight: ['ArrowRight'],
        handbrake: [kb.handbrake],
        gearUp: [kb.shiftUp, 'ShiftLeft'],
        gearDown: [kb.shiftDown, 'ControlLeft'],
      };
    }

    return {
      ...base,
      throttle: Array.from(new Set([kb.throttle, ...base.throttle])),
      brake: Array.from(new Set([kb.brake, ...base.brake])),
      steerLeft: Array.from(new Set([kb.left, ...base.steerLeft])),
      steerRight: Array.from(new Set([kb.right, ...base.steerRight])),
      handbrake: Array.from(new Set([kb.handbrake, ...base.handbrake])),
      gearUp: Array.from(new Set([kb.shiftUp, ...base.gearUp])),
      gearDown: Array.from(new Set([kb.shiftDown, ...base.gearDown])),
    };
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (!this.ctx) return;
    if (isEditableElement(e.target) || isEditableElement(document.activeElement)) {
      return;
    }

    const code = e.code;

    if (code === 'Escape') {
      this.releasePointerLockAndZero();
      return;
    }

    const bindings = this.getEffectiveBindings();

    // Prevent browser scroll on driving keys while in track mode
    if (
      this.ctx.getVisualMode() === 'track' &&
      (code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight')
    ) {
      e.preventDefault();
    }

    this.heldKeys.add(code);

    if (e.repeat) return;
    if (this.ctx.getVisualMode() !== 'track') return;

    if (matchesCode(code, bindings.brake)) {
      this.ctx.setHardwareInput('keyboard', { brakeFreshPress: true });
    }
    if (matchesCode(code, bindings.gearUp)) {
      this.ctx.setHardwareInput('keyboard', { gearUp: true });
    } else if (matchesCode(code, bindings.gearDown)) {
      this.ctx.setHardwareInput('keyboard', { gearDown: true });
    } else if (matchesCode(code, bindings.reset)) {
      this.ctx.setHardwareInput('keyboard', { resetVehicle: true });
    } else if (matchesCode(code, bindings.camera)) {
      const current = this.ctx.getCameraPreset();
      const idx = CAMERA_CYCLE.indexOf(current);
      const next = CAMERA_CYCLE[(idx + 1) % CAMERA_CYCLE.length];
      this.ctx.setCameraPreset(next);
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.heldKeys.delete(e.code);
  }

  public step(dt: number, state: IVehicleRuntimeState, input: IInputState): void {
    if (!this.ctx) return;
    if (this.ctx.getVisualMode() !== 'track') {
      this.shaper.reset();
      this.prevBrakeHeld = false;
      this.mouseSteerAccum = 0;
      this.pendingMouseDeltaX = 0;
      return;
    }

    // Do not overwrite active AI or Touch input
    if (state.aiEnabled || input.inputSource === 'touch') {
      return;
    }

    const bindings = this.getEffectiveBindings();
    const isMousePreset = this.controlSettings.desktopPreset === 'mouse';

    let throttleRaw = anyHeld(this.heldKeys, bindings.throttle) ? 1 : 0;
    let brakeHeld = anyHeld(this.heldKeys, bindings.brake);
    const handbrakeRaw = anyHeld(this.heldKeys, bindings.handbrake) ? 1 : 0;

    if (isMousePreset && this.controlSettings.mousePedals === 'clicks' && this.pointerLocked) {
      if (this.mouseButtons & 1) throttleRaw = 1;
      if (this.mouseButtons & 2) brakeHeld = true;
    }
    const brakeRaw = brakeHeld ? 1 : 0;

    let rawSteer = 0;
    if (isMousePreset) {
      const deltaX = this.pendingMouseDeltaX;
      this.pendingMouseDeltaX = 0;
      if (this.pointerLocked) {
        this.mouseSteerAccum = stepMouseSteer(this.mouseSteerAccum, deltaX, dt, {
          steerSensitivity: this.controlSettings.steerSensitivity,
          mouseAutoCenter: this.controlSettings.mouseAutoCenter,
        });
      } else {
        this.mouseSteerAccum = 0;
      }
      rawSteer = this.mouseSteerAccum;
    } else {
      const steerLeft = anyHeld(this.heldKeys, bindings.steerLeft) ? 1 : 0;
      const steerRight = anyHeld(this.heldKeys, bindings.steerRight) ? 1 : 0;
      rawSteer = steerLeft - steerRight; // +1 = Left, -1 = Right
    }

    const freshBrakePress = (brakeHeld && !this.prevBrakeHeld) || Boolean(input.brakeFreshPress);
    this.prevBrakeHeld = brakeHeld;
    const tuning = this.ctx.getBalanceConfig().physics_bias;
    const source = isMousePreset ? 'mouse' : 'keyboard';

    const shaped = this.shaper.step(
      dt,
      {
        throttle: throttleRaw,
        brake: brakeRaw,
        steer: rawSteer,
        handbrake: handbrakeRaw,
      },
      state,
      state.assistPreset,
      tuning.steering_response,
      tuning.drift_forgiveness,
      this.controlSettings,
      source
    );

    // Record raw & shaped steering telemetry
    state.rawSteerInput = rawSteer;
    state.commandedSteer = shaped.steer;

    // Write directly into `input` for ZERO 1-tick lag AND mirror to Engine buffer
    input.throttle = shaped.throttle;
    input.brake = shaped.brake;
    input.steer = shaped.steer;
    input.handbrake = shaped.handbrake;
    input.clutch = 0;
    input.brakeFreshPress = freshBrakePress;
    input.inputSource = source;

    this.ctx.setHardwareInput('keyboard', {
      throttle: shaped.throttle,
      brake: shaped.brake,
      steer: shaped.steer,
      handbrake: shaped.handbrake,
      clutch: 0,
      inputSource: source,
    });
  }
}

const controller = new InputKeyboardController();

export const inputKeyboardPlugin: IModulusPlugin = {
  id: 'input-keyboard',
  version: '2.1.0',
  priority: 30,
  init(ctx) {
    controller.init(ctx);
  },
  onPhysicsStep(dt, state, input) {
    controller.step(dt, state, input);
  },
  dispose() {
    controller.dispose();
  },
};
