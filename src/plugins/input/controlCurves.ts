import {
  BRAKE_TAP_FLOOR,
  DEFAULT_CONTROL_SETTINGS,
  GAS_TAP_FLOOR,
  type ControlSettings,
  type MouseAutoCenterMode,
  type TouchControlLayout,
} from '../../contracts/simulation';

export function clampUnit(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export type SteerCurveConfig = Pick<
  ControlSettings,
  'steerSensitivity' | 'speedTaper' | 'speedTaperRefKph' | 'advanced'
>;

/**
 * Pure upstream steering curve (`07_SPEC` §2):
 * Executes BEFORE `IFixedStepInputFrame` so `GhostRecorder` replays have exact 120 Hz parity.
 *
 * Formula:
 *   dz     = max(0, (|raw| - deadzone) / (1 - deadzone))
 *   curved = sign(raw) * dz^linearity * steerSensitivity
 *   taper  = 1 / (1 + (speedKph / speedTaperRefKph)^1.4 * speedTaper)
 *   out    = clamp(curved * taper, -1, 1)
 */
export function shapeControlSteer(
  rawSteer: number,
  speedKph: number,
  cfg: Partial<SteerCurveConfig> = DEFAULT_CONTROL_SETTINGS
): number {
  if (!Number.isFinite(rawSteer) || rawSteer === 0) return 0;

  const deadzone = clampUnit(
    cfg.advanced?.deadzone ?? DEFAULT_CONTROL_SETTINGS.advanced.deadzone,
    0,
    0.45
  );
  const linearity = clampUnit(
    cfg.advanced?.linearity ?? DEFAULT_CONTROL_SETTINGS.advanced.linearity,
    0.5,
    3.0
  );
  const sensitivity = clampUnit(
    cfg.steerSensitivity ?? DEFAULT_CONTROL_SETTINGS.steerSensitivity,
    0.5,
    2.0
  );
  const speedTaper = clampUnit(
    cfg.speedTaper ?? DEFAULT_CONTROL_SETTINGS.speedTaper,
    0,
    1
  );
  const speedTaperRefKph = Math.max(
    1,
    cfg.speedTaperRefKph ?? DEFAULT_CONTROL_SETTINGS.speedTaperRefKph
  );

  const absRaw = Math.abs(rawSteer);
  const dz = Math.max(0, (absRaw - deadzone) / Math.max(1e-5, 1 - deadzone));
  if (dz <= 0) return 0;

  const curved = Math.sign(rawSteer) * Math.pow(dz, linearity) * sensitivity;
  const safeSpeedKph = Math.max(0, Number.isFinite(speedKph) ? speedKph : 0);
  const taper = 1 / (1 + Math.pow(safeSpeedKph / speedTaperRefKph, 1.4) * speedTaper);

  return clampUnit(curved * taper, -1, 1);
}

export interface ITouchLayoutMapping {
  layout: TouchControlLayout;
  flipLayout: boolean;
  steerSide: 'left' | 'right';
  pedalSide: 'left' | 'right';
  /** Signed steering value (+1 Left, -1 Right), inverted when flipLayout is used for raw axis flip. */
  steer: number;
}

/**
 * Pure helper mapping touch steering & layout sides for `flipLayout` (`06_SPEC` §2 & `07_SPEC` §4A).
 * - Default (`flipLayout = false`): Steer on left, Pedals on right.
 * - Flipped (`flipLayout = true`): Steer on right, Pedals on left, and raw horizontal flip inversion.
 */
export function applyTouchLayout(
  rawSteer: number,
  flipLayout: boolean,
  layout: TouchControlLayout = 'split'
): ITouchLayoutMapping {
  const clamped = clampUnit(rawSteer, -1, 1);
  return {
    layout,
    flipLayout,
    steerSide: flipLayout ? 'right' : 'left',
    pedalSide: flipLayout ? 'left' : 'right',
    steer: flipLayout ? -clamped : clamped,
  };
}

/**
 * Pure touch analog slider conversion (`±72px` default span -> `[-1, +1]`).
 * Drag left (`-deltaXpx`) steers Left (`+1`); drag right (`+deltaXpx`) steers Right (`-1`).
 */
export function computeTouchSliderSteer(deltaXpx: number, maxSpanPx = 72): number {
  const span = Math.max(1, maxSpanPx);
  return clampUnit(-deltaXpx / span, -1, 1);
}

/**
 * Pure touch pedal pressure conversion (`06_SPEC` §2):
 * - Brake: `0.35 -> 1.0` over `48px` slide-up (`BRAKE_TAP_FLOOR`).
 * - Gas:   `0.55 -> 1.0` over `48px` slide-up (`GAS_TAP_FLOOR`).
 */
export function computeTouchPedalValue(
  slideUpPx: number,
  kind: 'brake' | 'gas',
  slideSpanPx = 48
): number {
  const floor = kind === 'brake' ? BRAKE_TAP_FLOOR : GAS_TAP_FLOOR;
  const frac = clampUnit(slideUpPx / Math.max(1, slideSpanPx), 0, 1);
  return clampUnit(floor + frac * (1 - floor), floor, 1);
}

export interface IMouseSteerStepOptions {
  steerSensitivity?: number;
  mouseAutoCenter?: MouseAutoCenterMode;
  /** Pixels of mouse travel for full 1.0 lock at 1.0 sensitivity (default 260px). */
  pixelsForFullLock?: number;
}

const MOUSE_AUTO_CENTER_RATE: Record<MouseAutoCenterMode, number> = {
  off: 0,
  soft: 1.6,
  strong: 4.2,
};

/**
 * Pure mouse-steering accumulator step (`07_SPEC` §2 & §4A).
 * - Moving mouse right (`+deltaMovementX`) steers right (`-steer`).
 * - Moving mouse left (`-deltaMovementX`) steers left (`+steer`).
 * - Strictly clamped to `[-1, 1]`.
 * - Optional auto-center decay toward `0` when mouse is still.
 */
export function stepMouseSteer(
  currentAccumSteer: number,
  deltaMovementX: number,
  dt: number,
  options: IMouseSteerStepOptions = {}
): number {
  const safeCurrent = Number.isFinite(currentAccumSteer) ? currentAccumSteer : 0;
  const safeDelta = Number.isFinite(deltaMovementX) ? deltaMovementX : 0;
  const safeDt = Math.max(0, Number.isFinite(dt) ? dt : 0);
  const sensitivity = clampUnit(
    options.steerSensitivity ?? DEFAULT_CONTROL_SETTINGS.steerSensitivity,
    0.5,
    2.0
  );
  const pixelsForFullLock = Math.max(40, options.pixelsForFullLock ?? 260);
  const autoCenterMode = options.mouseAutoCenter ?? DEFAULT_CONTROL_SETTINGS.mouseAutoCenter;

  let next = safeCurrent - (safeDelta / pixelsForFullLock) * sensitivity;

  if (Math.abs(safeDelta) < 0.01 && safeDt > 0) {
    const rate = MOUSE_AUTO_CENTER_RATE[autoCenterMode] ?? 0;
    if (rate > 0) {
      const decay = rate * safeDt;
      if (Math.abs(next) <= decay) {
        next = 0;
      } else {
        next -= Math.sign(next) * decay;
      }
    }
  }

  return clampUnit(next, -1, 1);
}

/**
 * Resolves `showDriverLimbs: 'auto' | boolean` (`07_SPEC` §3B):
 * `'auto'` resolves `false` on Mobile Low tier (saving 2 DC) and `true` on Med/High & Desktop.
 */
export function resolveShowDriverLimbs(
  setting: ControlSettings['showDriverLimbs'],
  qualityTier: 'low' | 'medium' | 'high' = 'high',
  isMobile = false
): boolean {
  if (typeof setting === 'boolean') return setting;
  if (isMobile && qualityTier === 'low') return false;
  return true;
}
