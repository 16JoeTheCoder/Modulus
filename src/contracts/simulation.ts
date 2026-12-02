/**
 * MODULUS Shared Simulation Contracts (src/contracts/simulation.ts)
 *
 * Pure TypeScript contract layer with ZERO runtime imports from Three.js, Rapier3D, or React.
 * Shared across: 120 Hz physics, Micro-Bench, cockpit/IK/UI/audio, pilot maps, AI/replays, and Worker API.
 *
 * LOCKED CONVENTIONS:
 * - Right-handed vehicle local frame: +X = Left, +Y = Up, +Z = Forward (Local Right = -X).
 * - Steering sign: steer in [-1, +1], where +1 = Full Left, -1 = Full Right.
 * - Wheel index order: 0 = FL, 1 = FR, 2 = RL, 3 = RR.
 * - Fixed simulation rate: 120 Hz (FIXED_SIM_DT = 1 / 120 s) with monotonic integer tick.
 * - Sensitivity, deadzone, linearity, speed-taper, touch flip/slider, and mouse steering curves
 *   execute UPSTREAM of `IFixedStepInputFrame` so replay round-trip parity is 100% deterministic.
 * - Universal steering rack speed cap (`MAX_RACK_SPEED_RAD_S = 4.5 rad/s`) applies inside the
 *   fixed physics step before Ackermann across Keyboard, Mouse, Touch, and AI (`rackAngleRad = 0` on reset).
 * - Standing start: startGrid[0] nose-at-S/F, lapArmed = false on reset, arms on launch.
 */

export const FIXED_SIM_HZ = 120 as const;
export const FIXED_SIM_DT = 1 / FIXED_SIM_HZ;

export const CURRENT_BUILD_SCHEMA_VERSION = 2 as const;
export const LEGACY_BUILD_SCHEMA_VERSION = 1 as const;
export const CURRENT_PHYSICS_VERSION = 'phys-2.1.0' as const;
export const CURRENT_RULESET_VERSION = 'rules-2.2.0' as const;
export const DEFAULT_TRACK_VERSION = 'v1.0.0' as const;

// ============================================================================
// 0. LOCKED PHASE 1 PHYSICS, CONTROLS, COCKPIT & DAMAGE CONSTANTS
// ============================================================================

/** Universal steering rack rate limit (rad/s) applied before Ackermann across all input sources. */
export const MAX_RACK_SPEED_RAD_S = 4.5 as const;

/** Permanent ±135° (270° lock-to-lock) visual steering wheel clamp in radians (eliminates >180° IK spaghetti). */
export const VISUAL_STEER_WHEEL_MAX_RAD = (135 * Math.PI) / 180;

/** Locked mobile touch pedal tap floors (06_SPEC §2 & 07_SPEC §4A). */
export const BRAKE_TAP_FLOOR = 0.35 as const;
export const GAS_TAP_FLOOR = 0.55 as const;

/** Single-hull normal-impulse damage filter & gapless Hurt -> Limping -> COOKED thresholds (03_SPEC §3). */
export const DAMAGE_NORMAL_IMPULSE_MIN_NS = 3500 as const;
export const DAMAGE_IMPULSE_COOLDOWN_S = 0.20 as const;
export const DAMAGE_HURT_MIN = 0.20 as const;
export const DAMAGE_LIMP_MIN = 0.55 as const;
export const DAMAGE_COOKED_DRIVELINE_MIN = 0.95 as const;
export const DAMAGE_COOKED_FRAME_INTEGRITY_MAX = 0.15 as const;
export const DAMAGE_COOKED_OVERHEAT_DELTA_C = 24 as const;

/** Lap integrity thresholds (04_SPEC §2). */
export const WALL_SKIP_IMPACT_THRESHOLD = 0.25 as const;
export const OFF_TRACK_GRACE_M = 1.2 as const;
export const OFF_TRACK_GRACE_TICKS = 36 as const;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export type WheelIndex = 0 | 1 | 2 | 3; // 0: FL, 1: FR, 2: RL, 3: RR

export type SurfaceType = 'tarmac' | 'kerb' | 'grass' | 'gravel' | 'dirt';

export const SURFACE_CODE = {
  tarmac: 0,
  kerb: 1,
  grass: 2,
  gravel: 3,
  dirt: 4,
} as const;

export type SurfaceCode = (typeof SURFACE_CODE)[SurfaceType];

export function surfaceCodeToType(code: number): SurfaceType {
  if (code === SURFACE_CODE.kerb) return 'kerb';
  if (code === SURFACE_CODE.grass) return 'grass';
  if (code === SURFACE_CODE.gravel) return 'gravel';
  if (code === SURFACE_CODE.dirt) return 'dirt';
  return 'tarmac';
}

/**
 * Active Phase 1 modes: `'practice' | 'time_trial' | 'ai_race'`.
 * Legacy literals (`'drift' | 'friend_race' | 'royal_prix'`) are retained as harmless type aliases
 * ONLY so untouched Worker API validation (`worker/**`) compiles cleanly; Wave 1B removes Drift & P2P netcode.
 */
export type SessionMode =
  | 'practice'
  | 'time_trial'
  | 'ai_race'
  | 'drift'
  | 'friend_race'
  | 'royal_prix';

export type VehicleControllerKind = 'local' | 'ai' | 'remote' | 'replay';

export type VerificationLevel = 'unverified' | 'local' | 'sanity_checked' | 'verified';

export type TransmissionMode = 'auto' | 'manual';

export type AssistPreset = 'beginner' | 'sport' | 'pro';

/** Phase 1 clean 2-tier leaderboard partition (zero credits / shop locks). */
export type LeaderboardBuildClass = 'oe_stock' | 'modified';

export type ReverseState =
  | 'forward'
  | 'stopped_brake_held'
  | 'reverse_ready'
  | 'reverse';

export const DAMAGE_ZONE_ORDER = [
  'wheel_fl',
  'wheel_fr',
  'wheel_rl',
  'wheel_rr',
  'front',
  'rear',
  'left_side',
  'right_side',
  'cooling',
  'driveline',
] as const;

export type DamageZoneId = (typeof DAMAGE_ZONE_ORDER)[number];

/** Length-10 damage array `[0..1]` per `DAMAGE_ZONE_ORDER` (`damageZones[9]` === `'driveline'`). */
export type DamageZoneTuple = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

/** Gapless Phase 1 damage bands: healthy (<0.20), hurt [0.20, 0.55), limping [0.55, 0.95) or overheat, cooked (terminal DNF). */
export type DamageSeverity = 'healthy' | 'hurt' | 'limping' | 'cooked';

/** Terminal DNF failure cause when `isCooked === true` (`'hubs'` and `'knock'` reserved for Phase 2 DAG/combustion). */
export type CookedReason =
  | 'overheat'
  | 'frame'
  | 'driveline'
  | 'fuel'
  | 'hubs'
  | 'knock'
  | null;

export type CookedCause = Exclude<CookedReason, null>;

// ============================================================================
// 1. VERSION IDENTIFIERS & HONEST <2ms 1D MICRO-BENCH STATS
// ============================================================================

export interface ICarBuildVersionMeta {
  buildId: string;
  chassisId: string;
  /** Schema version; legacy saved builds without this field default to 1. */
  buildSchemaVersion: number;
  /** Monotonic build edit counter (defaults to 1). */
  buildRevision: number;
  /** Deterministic canonical hash of the build config for replay/leaderboard provenance. */
  buildContentHash?: string;
  /** Clean 2-tier build classification ('oe_stock' vs 'modified'). */
  buildClass?: LeaderboardBuildClass;
  balanceVersionId: string;
}

export interface ITrackVersionMeta {
  trackId: string;
  /** Track version string; legacy tracks without this field default to 'v1.0.0'. */
  trackVersion: string;
  /** Deterministic hash of collision/spline geometry for replay & record partitioning. */
  geometryHash: string;
}

export interface IRulesetVersionKey {
  physicsVersion: string;
  rulesetVersion: string;
  balanceVersionId: string;
  weatherKey: string;
  assistPreset: AssistPreset;
  transmissionMode: TransmissionMode;
}

export function normalizeBuildSchemaVersion(version?: number): number {
  return typeof version === 'number' && Number.isInteger(version) && version >= 1
    ? version
    : LEGACY_BUILD_SCHEMA_VERSION;
}

export function normalizeTrackVersion(version?: string): string {
  return version && version.trim().length > 0 ? version.trim() : DEFAULT_TRACK_VERSION;
}

/**
 * Honest `<2 ms` 1D Sim-Matched Micro-Bench contract (03_SPEC §1).
 * Shared 1:1 between `vehicleCompiler.ts`, Unified Lab UI, and `tests/sim-truth.spec.ts`.
 */
export interface IMicroBenchResult {
  /** 0 -> 100 km/h WOT time (s) including launch clutch-slip (`rpm >= launchRpm`) & shift torque cuts. */
  zeroTo100S: number;
  /** Asymptotic 60s flat-tarmac WOT top speed (km/h) with aero drag & downforce rolling resistance. */
  trueVmaxKph: number;
  /** 100 -> 0 km/h threshold-ABS stopping distance (m). */
  brake100To0M: number;
  /** Steady-state lateral cornering G from analytic Pacejka solver at static + aero normal load. */
  steadyLatG: number;
  /** Engine coolant/block temperature (°C) after 30s continuous WOT. */
  wot30sTempC: number;
  /** Continuous WOT seconds until thermal limp (`engineTempC >= engineMaxSafeTempC`), or `null` if stable across 60s. */
  secondsToLimp: number | null;
}

/** Combined vehicle summary stats pairing Micro-Bench truth outputs with core power/mass figures. */
export interface IVehicleStats extends IMicroBenchResult {
  peakPowerHp: number;
  peakTorqueNm: number;
  totalMassKg: number;
  pwrRatioHpPerKg: number;
  frontWeightDistributionPct: number;
}

// ============================================================================
// 2. LOCKED CONTROL SETTINGS & FIXED-STEP INPUT FRAME (120 Hz, deterministic)
// ============================================================================

export const INPUT_FLAG = {
  NONE: 0,
  GEAR_UP: 1 << 0,
  GEAR_DOWN: 1 << 1,
  RESET_VEHICLE: 1 << 2,
  PIT_REQUEST: 1 << 3,
  /** Rising edge of brake/S press: at standstill, release + fresh press engages reverse. */
  BRAKE_FRESH_PRESS: 1 << 4,
  /** Explicit reverse request (e.g. AI recovery or dedicated reverse bind). */
  REVERSE_REQUEST: 1 << 5,
} as const;

export type InputSourceKind =
  | 'keyboard'
  | 'mouse'
  | 'touch'
  | 'gamepad'
  | 'ai'
  | 'remote'
  | 'replay';

export type TouchControlLayout = 'split' | 'slider' | 'wheel';
export type DesktopControlPreset = 'wasd' | 'arrows' | 'mouse' | 'split_hand';
export type MousePedalsMode = 'ws' | 'clicks';
export type MouseAutoCenterMode = 'off' | 'soft' | 'strong';
export type ShowDriverLimbsSetting = 'auto' | boolean;

export interface ControlAdvancedTuning {
  /** Normalized center deadzone (default 0.04). */
  deadzone: number;
  /** Response curve exponent / gamma (default 1.25). */
  linearity: number;
  /** Steering return-to-center rate in 1/s (default 7.8). */
  returnRate: number;
}

export interface ControlKeyBindings {
  throttle: string;
  brake: string;
  left: string;
  right: string;
  handbrake: string;
  shiftUp: string;
  shiftDown: string;
}

/**
 * Locked v2 Control Settings Schema (07_SPEC §4A).
 * All sensitivity, deadzone, linearity, speed-taper, flip, and mouse curves execute UPSTREAM
 * of `IFixedStepInputFrame` so `GhostRecorder` replays achieve exact round-trip parity.
 */
export interface ControlSettings {
  touchLayout: TouchControlLayout;
  flipLayout: boolean;
  /** [0.5 .. 2.0], default 1.0 */
  steerSensitivity: number;
  /** [0.0 .. 1.0], default 0.85 */
  speedTaper: number;
  /** Reference speed in km/h for speed-sensitive attenuation (default 180). */
  speedTaperRefKph: number;
  /** [0.8 .. 1.25], default 1.0 */
  buttonScale: number;
  /** [0.35 .. 0.90], default 0.70 */
  controlOpacity: number;
  /** Cockpit 3-DOF head-jolt intensity [0.0 .. 1.0], default 0.70 */
  gForceMotion: number;
  /** `'auto'` resolves `false` on Mobile Low tier (saving 2 DC) and `true` on Med/High & Desktop. */
  showDriverLimbs: ShowDriverLimbsSetting;
  advanced: ControlAdvancedTuning;
  desktopPreset: DesktopControlPreset;
  mousePedals: MousePedalsMode;
  mouseAutoCenter: MouseAutoCenterMode;
  keyBindings: ControlKeyBindings;
  /** Optional Phase 2 assist-tagged Auto-Gas compatibility (default false). */
  autoGas?: boolean;
}

export const DEFAULT_CONTROL_SETTINGS: ControlSettings = {
  touchLayout: 'split',
  flipLayout: false,
  steerSensitivity: 1.0,
  speedTaper: 0.85,
  speedTaperRefKph: 180,
  buttonScale: 1.0,
  controlOpacity: 0.70,
  gForceMotion: 0.70,
  showDriverLimbs: 'auto',
  advanced: {
    deadzone: 0.04,
    linearity: 1.25,
    returnRate: 7.8,
  },
  desktopPreset: 'wasd',
  mousePedals: 'ws',
  mouseAutoCenter: 'soft',
  keyBindings: {
    throttle: 'KeyW',
    brake: 'KeyS',
    left: 'KeyA',
    right: 'KeyD',
    handbrake: 'Space',
    shiftUp: 'KeyE',
    shiftDown: 'KeyQ',
  },
  autoGas: false,
};

/**
 * Deterministic fixed-step driver input frame consumed at tick `tick`.
 * Upstream `ControlSettings` curves (deadzone, linearity, sensitivity, speed taper, flip, mouse steer)
 * produce bounded `[-1..+1]` / `[0..1]` intents BEFORE recording into `IFixedStepInputFrame`.
 * Inside the fixed step, universal `4.5 rad/s` rack rate-limiting (`rackAngleRad`) applies across all
 * input sources, and keyboard counter-steer assist is hard-disabled when `inputSource === 'mouse'`.
 */
export interface IFixedStepInputFrame {
  /** Monotonic uint32 simulation tick at FIXED_SIM_HZ (120 Hz). */
  tick: number;
  /** Stable vehicle identifier within the simulation world (e.g. 'v0'..'v3'). */
  vehicleId: string;
  controllerKind: VehicleControllerKind;
  inputSource: InputSourceKind;
  /** Bounded [0..1] throttle intent. */
  throttle: number;
  /** Bounded [0..1] service brake intent. */
  brake: number;
  /** Bounded [-1..+1] steering intent (+1 = Left, -1 = Right). */
  steer: number;
  /** Bounded [0..1] handbrake intent. */
  handbrake: number;
  /** Bounded [0..1] clutch intent. */
  clutch: number;
  /** Bitmask of INPUT_FLAG values. */
  flags: number;
}

/** Compact quantized wire/replay representation of IFixedStepInputFrame. */
export interface IQuantizedInputFrame {
  tick: number;
  vehicleId: string;
  /** uint16 [0..65535] */
  throttleQ: number;
  /** uint16 [0..65535] */
  brakeQ: number;
  /** int16 [-32767..+32767] (+ = Left, - = Right) */
  steerQ: number;
  /** uint16 [0..65535] */
  handbrakeQ: number;
  /** uint16 [0..65535] */
  clutchQ: number;
  /** uint8 bitmask of INPUT_FLAG */
  flags: number;
}

// ============================================================================
// 3. VEHICLE STATE SNAPSHOT & MULTI-VEHICLE SIMULATION INTERFACE
// ============================================================================

export interface IWheelStateSnapshot {
  index: WheelIndex;
  grounded: boolean;
  surface: SurfaceType;
  suspensionLengthM: number;
  compressionM: number;
  compressionVelocityMs: number;
  steerAngleRad: number;
  camberAngleRad: number;
  rotationAngleRad: number;
  angularVelocityRadS: number;
  normalLoadN: number;
  slipRatio: number;
  slipAngleRad: number;
  /** 0..1 braking lockup intensity (HUD/audio cue). */
  lockupIntensity: number;
  /** 0..1 lateral/combined tire scrub intensity (audio/FX cue). */
  scrubIntensity: number;
  tireTempC: number;
  tireWear: number; // 0..1
  brakeTempC: number;
}

export interface IVehicleImpactPulse {
  /** Monotonic per-vehicle impact sequence counter so audio/HUD never double-triggers. */
  seq: number;
  tick: number;
  /** Normalized impact severity [0..1]. */
  intensity01: number;
  impulseNs: number;
  /** Impact direction in car-local space (+X left, +Y up, +Z forward). */
  localDirection: Vec3;
  zone: DamageZoneId;
  otherVehicleId?: string;
}

/**
 * Full read-only vehicle snapshot emitted/polled for Cockpit IK, 3-DOF Head-Jolt, HUD, Audio, and Debrief.
 */
export interface IVehicleStateSnapshot {
  tick: number;
  simTimeMs: number;
  vehicleId: string;
  slotIndex: number;
  controllerKind: VehicleControllerKind;
  inputSource?: InputSourceKind;

  // Pose & Kinematics
  position: Vec3;
  rotation: Quat;
  linearVelocityWorld: Vec3;
  angularVelocityWorld: Vec3;
  /** Total 3D speed in m/s. */
  speedMs: number;
  /** Signed longitudinal speed along vehicle forward (+forward, -reverse) in m/s. */
  forwardSpeedMs: number;
  longitudinalG: number;
  lateralG: number;
  /**
   * NET vertical acceleration in vehicle local up-axis in Gs, EXCLUDING 1g static gravity
   * (`0.0` when stationary on flat ground; `+` upward bump/compression, `-` crest/drop).
   * Consumed directly by 3-DOF cockpit head-jolt without subtracting 1.0.
   */
  verticalG: number;
  yawRateRadS: number;
  /** Vehicle chassis sideslip angle in radians. */
  bodySlipAngleRad: number;

  // Steering, Rack, Pedals & Controls State
  rawSteerInput: number;
  /** Post-shaped steering command [-1..+1] (+Left, -Right). */
  commandedSteer: number;
  /** Physical steering rack angle in radians after universal 4.5 rad/s rate cap (zeroed on `vehicle:reset`). */
  rackAngleRad: number;
  /** Actual average front wheel steer angle in radians (post-Ackermann & toe). */
  frontWheelAngleRad: number;
  throttle: number;
  brake: number;
  handbrake: number;
  /** Clutch engagement [0..1] (`1` = fully locked, `< 0.95` depresses cockpit left clutch foot). */
  clutchEngagement: number;
  brakeLightOn: boolean;
  reverseState: ReverseState;
  transmissionMode: TransmissionMode;
  assistPreset: AssistPreset;

  // Powertrain, Shift Timing & Thermals
  gear: number; // -1 = R, 0 = N, 1..N = Forward
  isShifting: boolean;
  shiftDirection: -1 | 0 | 1;
  /** Active gearbox torque-cut shift duration in seconds (`0.180` H-pattern, `0.095` Sequential, `0.035` 7-DCT). */
  activeShiftDurationS: number;
  /** Normalized shift progress `[0..1]` (`0` when not shifting, `0 -> 1` across `activeShiftDurationS`). */
  shiftProgress01: number;
  engineRpm: number;
  idleRpm: number;
  redlineRpm: number;
  revLimiterRpm: number;
  /** Normalized combustion load [0..1] for cockpit audio & telemetry. */
  engineLoad: number;
  turboBoostBar: number;
  maxBoostBar: number;
  fuelLiters: number;
  fuelCapacityL: number;
  coolantLiters: number;
  engineTempC: number;
  engineMaxSafeTempC: number;
  engineLimpMode: boolean;
  engineBlown: boolean;

  // Aerodynamics
  downforceTotalN: number;
  diffuserStalled: boolean;

  // 4-Corner Wheels
  wheels: [IWheelStateSnapshot, IWheelStateSnapshot, IWheelStateSnapshot, IWheelStateSnapshot];

  // Phase 1 Lean Limp -> COOKED BEYOND REPAIR Damage State (10 zones, index 9 = 'driveline')
  damageZones: DamageZoneTuple;
  damageSeverity: DamageSeverity;
  isCooked: boolean;
  cookedReason: CookedReason;
  /** Structural chassis integrity [0..1], default `1.0` (`<= 0.15` triggers `cookedReason: 'frame'`). */
  frameIntegrity: number;
  /** Accumulated normal collision impulse (N·s) above `DAMAGE_NORMAL_IMPULSE_MIN_NS` (`3500 N·s`). */
  cumulativeNormalImpulseNs: number;
  /** Simulation time (s) when last structural normal-impulse damage was applied (`0.20s` cooldown). */
  lastDamageImpulseTimeS: number;
  lastImpact: IVehicleImpactPulse | null;

  // Lap & Sector Timing State
  lapNumber: number;
  sectorIndex: number;
  sectorCount: number;
  splineProgress: number;
  /** False while parked on standing grid before launch/line-cross; prevents pre-launch clock tick. */
  lapArmed: boolean;
  currentLapTimeMs: number;
  lastLapTimeMs: number | null;
  bestLapTimeMs: number | null;
  lapDeltaMs: number;
  sectorTimesMs: number[];
  lapValid: boolean;
  checkpointMask: number;
}

/**
 * Compact 15-30 Hz snapshot for visual ghost playback.
 */
export interface ICompactVehicleNetSnapshot {
  tick: number;
  vehicleId: string;
  position: Vec3;
  rotation: Quat;
  linearVelocityWorld: Vec3;
  angularVelocityWorld: Vec3;
  speedMs: number;
  engineRpm: number;
  gear: number;
  frontWheelAngleRad: number;
  wheelCompressionM: [number, number, number, number];
  wheelRotationRad: [number, number, number, number];
  brakeLightOn: boolean;
  /** Max tire scrub intensity across 4 wheels [0..1]. */
  skidIntensity: number;
  /** Quantized damage per 10 zones (0..255). */
  damageZonesQ: DamageZoneTuple;
  lapNumber: number;
  sectorIndex: number;
  splineProgress: number;
  lapValid: boolean;
}

/**
 * Deterministic starting/resume state for trusted replay verification.
 */
export interface ISimulationCheckpoint {
  tick: number;
  prngSeed: number;
  sessionMode: SessionMode;
  track: ITrackVersionMeta;
  ruleset: IRulesetVersionKey;
  vehicles: Array<{
    vehicleId: string;
    slotIndex: number;
    controllerKind: VehicleControllerKind;
    buildMeta: ICarBuildVersionMeta;
    position: Vec3;
    rotation: Quat;
    linearVelocityWorld: Vec3;
    angularVelocityWorld: Vec3;
    fuelLiters: number;
    coolantLiters?: number;
    engineTempC: number;
    tireTempsC: [number, number, number, number];
    tireWear: [number, number, number, number];
    brakeTempsC: [number, number, number, number];
    damageZones: DamageZoneTuple;
    frameIntegrity?: number;
    isCooked?: boolean;
    cookedReason?: CookedReason;
    rackAngleRad?: number;
    lapNumber: number;
    sectorIndex: number;
    checkpointMask: number;
    lapValid: boolean;
  }>;
}

// ============================================================================
// 4. LAP, SECTOR & CHECKPOINT EVENTS
// ============================================================================

export type LapInvalidationReason =
  | 'off_track'
  | 'reset'
  | 'wall_skip'
  | 'missed_checkpoint'
  | 'wrong_way';

export type StartTimingMode = 'standing_on_launch' | 'crossing_start_line' | 'countdown_go';

export interface ISectorSplitEvent {
  vehicleId: string;
  tick: number;
  sessionMode: SessionMode;
  trackId: string;
  trackVersion: string;
  rulesetVersion: string;
  lapNumber: number;
  sectorIndex: number; // 0-based
  sectorCount: number;
  sectorName: string;
  splitTimeMs: number;
  cumulativeLapTimeMs: number;
  deltaToBestSectorMs: number | null;
  isBestSector: boolean;
  sectorValid: boolean;
  checkpointMask: number;
}

export interface ILapInvalidatedEvent {
  vehicleId: string;
  tick: number;
  lapNumber: number;
  sectorIndex: number;
  reason: LapInvalidationReason;
}

export interface ILapFinishedEvent {
  vehicleId: string;
  tick: number;
  sessionMode: SessionMode;
  trackId: string;
  trackVersion: string;
  geometryHash: string;
  physicsVersion: string;
  rulesetVersion: string;
  balanceVersionId: string;
  buildId: string;
  buildSchemaVersion: number;
  buildContentHash?: string;
  buildClass?: LeaderboardBuildClass;
  inputSource?: InputSourceKind;
  chassisId: string;
  pwrRatio: number;
  lapNumber: number;
  lapTimeMs: number;
  sectorTimesMs: number[];
  sectorNames: string[];
  deltaToBestLapMs: number | null;
  isPersonalBest: boolean;
  lapValid: boolean;
  invalidReasons: LapInvalidationReason[];
  checkpointMask: number;
  orderedCheckpointsHit: number[];
  peakSpeedMs: number;
  /** Redundant convenience field for legacy API / HUD compatibility. */
  peakSpeedKph: number;
  isAiAssisted: boolean;
  verificationLevel: VerificationLevel;
}

// ============================================================================
// 5. PILOT MAPS, AI PROFILES & RENDER-VS-COLLISION GEOMETRY HANDLES
// ============================================================================

export type CourseTag = 'race' | 'drift' | 'rally' | 'endurance' | 'mixed_surface' | 'city' | 'touge';

export type TrackDifficultyStars = 1 | 2 | 3 | 4 | 5;

export type BarrierProfile =
  | 'f1_wall'
  | 'jersey_bevel_5deg'
  | 'earth_bank'
  | 'welded_armco';

export interface ITrackGridSlot {
  slotIndex: number; // 0..3
  position: Vec3;
  rotation: Quat;
  splineProgress: number;
  lateralOffsetM: number;
}

export interface ITrackTimingGate {
  /** 0 = Start/Finish, 1..K = ordered sector & anti-cut checkpoint gates. */
  gateIndex: number;
  kind: 'start_finish' | 'sector' | 'checkpoint';
  /** 0-based sector completed upon crossing this gate (present for 'sector' and 'start_finish'). */
  sectorIndex?: number;
  sectorName?: string;
  t: number; // Spline parameter [0..1)
  center: Vec3;
  tangent: Vec3;
  right: Vec3;
  normal: Vec3;
  halfWidthM: number;
}

export interface ITrackSectorMeta {
  index: number;
  name: string;
  startT: number;
  endT: number;
  surface: SurfaceType;
}

/**
 * Track zone span in normalized spline parameter [0..1).
 * NOTE: `startT > endT` is permitted and indicates a zone wrapping across t = 0.
 */
export interface ITrackZoneMeta {
  id: string;
  name: string;
  kind: 'passing' | 'drift' | 'surface' | 'pit';
  startT: number;
  endT: number;
  surface?: SurfaceType;
}

/** v2 Pilot Track extensions on route JSON / `ITrackSplineSchema` (04_SPEC §1). */
export interface ITrackSchemaV2Extensions {
  trackVersion?: string;
  difficultyStars?: TrackDifficultyStars;
  kerbWidthM?: number;
  runoffWidthM?: number;
  rampRoadWidthM?: number;
  barrierProfile?: BarrierProfile;
  chunkCount?: number;
  ambientTempC?: number;
  propCadenceM?: number;
  courseTags?: CourseTag[];
  suggestedLaps?: number;
  sectors?: ITrackSectorMeta[];
  /** Zone spans may wrap across t = 0 when startT > endT. */
  passingZones?: Array<{ id: string; name: string; startT: number; endT: number }>;
  /** Zone spans may wrap across t = 0 when startT > endT. */
  driftZones?: Array<{ id: string; name: string; startT: number; endT: number }>;
  /** Zone spans may wrap across t = 0 when startT > endT. */
  surfaceZones?: Array<{ startT: number; endT: number; surface: SurfaceType }>;
  /** Optional width overrides (e.g. Sudirman 7.5m ramps). */
  widthZones?: Array<{ startT: number; endT: number; widthM: number }>;
}

/** Trained CMA-ES AI profile per chassis (`src/content/ai-profiles/<trackId>.json`, 04_SPEC §3). */
export interface IChassisAiProfile {
  lapTimeMs: number;
  knots: number[]; // length 24 apex lateral offsets
  brakeScale: number;
  muScale: number;
  throttleRamp: number;
  lookaheadGain: number;
}

export interface ITrackAiProfileBundle {
  trackId: string;
  geometryHash: string;
  physicsVersion: string;
  profiles: Record<string, IChassisAiProfile>;
}

/**
 * Pure math / typed-array track collision handle (ZERO Three.js imports).
 * Built from the exact same TrackSpline as previews and ITrackRenderHandle.
 */
export interface ITrackCollisionHandle {
  handleId: string;
  trackId: string;
  trackVersion: string;
  geometryHash: string;
  totalLengthM: number;
  roadVertices: Float32Array;
  roadIndices: Uint32Array;
  wallVertices?: Float32Array;
  wallIndices?: Uint32Array;
  /** Per-triangle surface codes matching SURFACE_CODE (0=tarmac, 1=kerb, 2=grass, 3=gravel, 4=dirt). */
  triangleSurfaces: Uint8Array;
  startGrid: ITrackGridSlot[];
  timingGates: ITrackTimingGate[];
  sectors: ITrackSectorMeta[];
  zones: ITrackZoneMeta[];
  bounds: { min: Vec3; max: Vec3 };
}

/**
 * Visual track handle paired 1:1 with ITrackCollisionHandle via handleId & geometryHash.
 */
export interface ITrackRenderHandle {
  handleId: string;
  trackId: string;
  trackVersion: string;
  geometryHash: string;
  /** Opaque render root (THREE.Group in browser runtime). */
  sceneObject: unknown;
  dispose(): void;
}

/**
 * Vehicle collision hull specification (car-local coordinates).
 */
export interface IVehicleCollisionHull {
  /** Cuboid half-extents: x = halfWidth, y = halfHeight, z = halfLength. */
  halfExtents: Vec3;
  /** Center offset in vehicle local frame (clears wheels/kerbs). */
  localOffset: Vec3;
  friction: number;
  restitution: number;
}

/**
 * Pure physics handle for a vehicle (ghosts set collisionEnabled: false and have no Rapier body).
 */
export interface IVehicleCollisionHandle {
  handleId: string;
  vehicleId: string;
  chassisId: string;
  buildSchemaVersion: number;
  collisionEnabled: boolean;
  hull: IVehicleCollisionHull;
  wheelAnchorsLocal: [Vec3, Vec3, Vec3, Vec3];
  wheelRadiusFrontM: number;
  wheelRadiusRearM: number;
  /** Opaque Rapier rigid-body handle when collisionEnabled is true. */
  bodyHandle?: number;
  /** Opaque Rapier collider handle when collisionEnabled is true. */
  colliderHandle?: number;
}

/**
 * Visual vehicle handle paired with IVehicleCollisionHandle, exposing per-chassis cockpit anchors.
 */
export interface IVehicleRenderHandle {
  handleId: string;
  vehicleId: string;
  chassisId: string;
  isGhost: boolean;
  /** Per-chassis driver eye point in vehicle local space (+X left, +Y up, +Z forward). */
  cockpitEyeLocal: Vec3;
  /** Per-chassis steering wheel pivot in vehicle local space. */
  steeringWheelLocal: Vec3;
  /** Per-chassis hood camera mount in vehicle local space. */
  hoodCamLocal: Vec3;
  /** Opaque render root (THREE.Group in browser runtime). */
  sceneObject: unknown;
  dispose(): void;
}

// ============================================================================
// 6. MULTI-VEHICLE SIMULATION STEP INTERFACE
// ============================================================================

export interface ISimulationWorldStepApi {
  readonly fixedHz: typeof FIXED_SIM_HZ;
  readonly fixedDt: typeof FIXED_SIM_DT;
  getCurrentTick(): number;
  step(tick: number, dt: number, inputsByVehicleId: ReadonlyMap<string, IFixedStepInputFrame>): void;
  getVehicleSnapshot(vehicleId: string): IVehicleStateSnapshot | null;
  listVehicleSnapshots(): IVehicleStateSnapshot[];
}
