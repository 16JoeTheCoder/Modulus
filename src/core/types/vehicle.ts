import { z } from 'zod';
import type {
  AspirationType,
  BlockMaterial,
  BodyPanelMaterial,
  BodyTemplateId,
  CaliperPistons,
  ChassisBodyStyle,
  DashArchetypeId,
  DifferentialType,
  DrivetrainLayout,
  EcuTuneMap,
  EngineLayout,
  ExhaustMaterial,
  FrameMaterial,
  FrontSplitterSpec,
  GearboxFamily,
  GearboxType,
  IHardpointMap,
  IVehicleEquippedParts,
  PartModuleCategory,
  PropulsionType,
  Quat,
  RadiatorSpec,
  RearDiffuserSpec,
  RearWingSpec,
  RimMaterial,
  RollCageSpec,
  RotorMaterial,
  SuspensionLayout,
  TireCompound,
  Vec3,
} from './content';

import type {
  AssistPreset,
  CookedCause,
  CookedReason,
  DamageSeverity,
  DamageZoneTuple,
  IMicroBenchResult,
  InputSourceKind,
  IVehicleCollisionHull,
  IVehicleImpactPulse,
  IVehicleStats,
  LeaderboardBuildClass,
  ReverseState,
  SurfaceType as ContractSurfaceType,
  TransmissionMode,
} from '../../contracts/simulation';

export type {
  CookedCause,
  CookedReason,
  DamageSeverity,
  IMicroBenchResult,
  InputSourceKind,
  IVehicleStats,
  LeaderboardBuildClass,
};

export type WheelIndex = 0 | 1 | 2 | 3; // 0: FL, 1: FR, 2: RL, 3: RR
export type SurfaceType = ContractSurfaceType;

/**
 * Full 8-Module Vehicle Customization & Tuning Configuration.
 */
export interface IVehicleBuildConfig {
  id: string;
  name: string;
  chassisId: string;
  /** Optional version metadata: legacy saved builds without it default to schema v1. */
  buildSchemaVersion?: number;
  buildRevision?: number;
  paintHex: string;
  accentHex: string;

  // Equipped Part IDs from /src/content/parts/*
  equippedPartIds: IVehicleEquippedParts;

  // Module 1: Chassis & Monocoque
  chassis: {
    drivetrain: DrivetrainLayout;
    frameMaterial: FrameMaterial;
    wheelbaseM: number;
    trackWidthM: number;
    rollCage: RollCageSpec;
    ballastMassKg: number; // 0 - 100, step 5
    ballastPositionX: number; // -1.0 (Rear) to +1.0 (Front), step 0.05
  };

  // Module 2: Engine & Powertrain (Gasoline, Diesel, or 48V Mild Hybrid — NO EVs)
  engine: {
    layout: EngineLayout;
    propulsion?: PropulsionType;
    displacementL: number;
    blockMaterial: BlockMaterial;
    aspiration: AspirationType;
    turboBoostBar: number; // 0.0 - 2.5, step 0.1
    camshaftProfile: number; // 0.0 - 1.0, step 0.1
    revLimiterRpm: number;
    exhaustMaterial: ExhaustMaterial;
    ecuTune: EcuTuneMap;
  };

  // Module 3: Drivetrain & Gearbox
  drivetrain: {
    gearboxType: GearboxType;
    finalDriveRatio: number; // 2.80 - 5.20, step 0.05
    gearRatios: number[]; // G1 - G7 (0.65 - 4.00, step 0.02)
    flywheelMassKg: number; // 3.5 - 12.0, step 0.5
    differentialType: DifferentialType;
    diffAccelLockPct: number; // 0 - 100, step 5
    diffDecelLockPct: number; // 0 - 100, step 5
  };

  // Module 4: Suspension & Alignment Geometry
  suspension: {
    layout: SuspensionLayout;
    rideHeightFrontMm: number; // 45 - 140, step 5
    rideHeightRearMm: number; // 45 - 140, step 5
    springRateFrontNmm: number; // 30 - 220, step 5
    springRateRearNmm: number; // 30 - 220, step 5
    damperBumpFront: number; // 1 - 20, step 1
    damperBumpRear: number; // 1 - 20, step 1
    damperReboundFront: number; // 1 - 20, step 1
    damperReboundRear: number; // 1 - 20, step 1
    arbFrontNmm: number; // 10 - 120, step 5
    arbRearNmm: number; // 10 - 120, step 5
    camberFrontDeg: number; // -5.0 - 0.0, step 0.2
    camberRearDeg: number; // -5.0 - 0.0, step 0.2
    toeFrontDeg: number; // -1.0 - +1.0, step 0.05
    toeRearDeg: number; // -1.0 - +1.0, step 0.05
    casterFrontDeg: number; // 2.0 - 9.0, step 0.5
  };

  // Module 5: Wheels & Tires
  wheelsAndTires: {
    rimMaterial: RimMaterial;
    rimDiameterIn: number; // 15 - 20, step 1
    tireWidthFrontMm: number; // 155 - 345, step 10
    tireWidthRearMm: number; // 155 - 345, step 10
    sidewallProfilePct: number; // 30 - 60, step 5
    tireCompound: TireCompound;
    coldPressurePsi: number; // 20 - 38, step 0.5
  };

  // Module 6: Brakes & Thermal Cooling
  brakes: {
    rotorDiameterMm: number; // 280 - 400, step 20
    rotorMaterial: RotorMaterial;
    caliperPistons: CaliperPistons;
    brakeBiasFrontPct: number; // 50 - 75, step 1
    brakeDuctOpeningPct: number; // 0 - 100, step 10
  };

  // Module 7: Aerodynamics & Bodywork
  aero: {
    bodyPanelMaterial: BodyPanelMaterial;
    frontSplitter: FrontSplitterSpec;
    rearDiffuser: RearDiffuserSpec;
    rearWing: RearWingSpec;
    wingAngleDeg: number; // 0 - 20, step 1
  };

  // Module 8: Fuel & Radiator
  fuelAndCooling: {
    fuelLoadL: number; // 5 - 80, step 5
    radiatorSpec: RadiatorSpec;
  };
}

export interface IDynoPoint {
  rpm: number;
  torqueNm: number;
  powerHp: number;
  boostBar: number;
}

/** @deprecated Replaced by `IMicroBenchResult` (`compiled.microBench`) in v2 Phase 1. */
export interface ISpiderMetrics {
  acceleration: number; // 0 - 100
  topSpeed: number; // 0 - 100
  corneringG: number; // 0 - 100
  braking: number; // 0 - 100
  thermalStability: number; // 0 - 100
  aeroEfficiency: number; // 0 - 100
}

export interface IEngineeringWarning {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  module: string;
  title: string;
  message: string;
}

/**
 * Deterministic Compiled Vehicle Specification consumed by 120 Hz Physics,
 * `<2 ms` 1D Micro-Bench, 3D Car Assembler / Cockpit IK, Unified Lab, and Truth Gates.
 */
export interface ICompiledVehicle {
  build: IVehicleBuildConfig;
  chassisName: string;
  brandId: string;
  dashArchetype: DashArchetypeId;
  bodyTemplate: BodyTemplateId;
  propulsion: PropulsionType;
  gearboxFamily: GearboxFamily;
  bodyStyle: ChassisBodyStyle;

  // Mass & Inertia
  dryMassKg: number;
  fuelMassKg: number;
  totalMassKg: number;
  unsprungMassPerCornerKg: [number, number, number, number];
  cgPositionLocal: Vec3; // x: lateral (0), y: cgHeightM, z: +front / -rear offset from center
  cgHeightM: number;
  frontWeightDistributionPct: number; // e.g., 48.5 means 48.5% Front / 51.5% Rear
  yawInertiaKgM2: number;
  pitchInertiaKgM2: number;
  rollInertiaKgM2: number;
  torsionalRigidityNmDeg: number;

  // Dimensions & Hardpoints
  wheelbaseM: number;
  trackWidthM: number;
  wheelRadiusFrontM: number;
  wheelRadiusRearM: number;
  wheelPositionsLocal: [Vec3, Vec3, Vec3, Vec3]; // FL, FR, RL, RR
  suspensionRestLengthM: [number, number, number, number];
  suspensionMaxTravelM: number;
  hardpoints: IHardpointMap;

  // Render-vs-Collision Anchors & Hull (per-chassis)
  cockpitEyeLocal: Vec3;
  steeringWheelLocal: Vec3;
  hoodCamLocal: Vec3;
  collisionHull: IVehicleCollisionHull;
  steeringLockDeg: number;

  // Powertrain, 48V ISG & Gearbox
  idleRpm: number;
  redlineRpm: number;
  revLimiterRpm: number;
  peakTorqueNm: number;
  peakTorqueRpm: number;
  peakPowerHp: number;
  peakPowerRpm: number;
  pwrRatioHpPerKg: number;
  engineRotationalInertiaKgM2: number;
  wheelRotationalInertiaKgM2: [number, number, number, number];
  drivetrainLossEfficiency: number; // e.g. 0.88 for AWD, 0.94 for FR
  shiftDurationSeconds: number;
  maxBoostBar: number;
  turboSpoolRate: number;
  fuelBurnRateLPerSecAtMaxPower: number;
  /** Optional 48V Mild Hybrid ISG torque-fill & regen parameters (0 for pure gas/diesel). */
  isgTorqueNm?: number;
  isgPowerKw?: number;
  isgRegenTorqueNm?: number;
  dynoCurve: IDynoPoint[];

  // Aerodynamics
  frontalAreaM2: number;
  dragCoefficientCd: number;
  liftCoefficientFrontCl: number; // Positive = downforce magnitude
  liftCoefficientRearCl: number; // Positive = downforce magnitude
  aeroBalanceFrontPct: number;
  diffuserOptimalRideHeightMm: [number, number];

  // Tires & Brakes
  peakTireMuFront: number;
  peakTireMuRear: number;
  tireOptimalTempWindowC: [number, number];
  tireWearRateMultiplier: number;
  pacejkaB: number;
  pacejkaC: number;
  pacejkaE: number;
  maxBrakeTorquePerAxleFrontNm: number;
  maxBrakeTorquePerAxleRearNm: number;
  brakeMaxSafeTempC: number;
  brakeColdBiteFactor: number;

  // Thermals & Coolant
  radiatorCoolingKw: number;
  coolantCapacityL?: number;
  engineThermalCapacityJPerC: number;
  engineMaxSafeTempC: number;
  engineHeatMultiplier: number;
  brakeCoolingFactor: number;

  // Honest <2ms 1D Micro-Bench & Engineering Diagnostics
  microBench: IMicroBenchResult;
  stats?: IVehicleStats;
  estimatedTopSpeedKph: number;
  /** @deprecated Abolished in v2 (zero credits). */
  estimatedBuildValueCredits?: number;
  /** @deprecated Abolished in v2 (`SpiderChart.tsx` deleted; read `microBench`). */
  spider?: ISpiderMetrics;
  warnings: IEngineeringWarning[];
}

export interface IInputState {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (right) .. +1 (left)
  handbrake: number; // 0..1
  clutch: number; // 0..1
  gearUp: boolean;
  gearDown: boolean;
  resetVehicle: boolean;
  /** Rising edge of brake/S press for deterministic reverse-on-fresh-press at standstill. */
  brakeFreshPress?: boolean;
  reverseRequest?: boolean;
  inputSource: InputSourceKind;
}

export interface IPointForceRequest {
  forceWorld: Vec3;
  pointWorld: Vec3;
}

export interface IWheelRuntimeState {
  index: WheelIndex;
  grounded: boolean;
  surface: SurfaceType;
  contactPointWorld: Vec3;
  contactNormalWorld: Vec3;
  worldPosition: Vec3;
  prevWorldPosition: Vec3;
  suspensionLengthM: number;
  compressionM: number;
  compressionVelocityMs: number;
  bottomedOut: boolean;
  steerAngleRad: number;
  camberAngleRad: number;
  angularVelocityRadS: number;
  rotationAngleRad: number;
  normalLoadN: number;
  slipRatio: number; // kappa
  slipAngleRad: number; // alpha
  longitudinalForceN: number;
  lateralForceN: number;
  driveTorqueNm: number;
  brakeTorqueNm: number;
  tireTempC: number;
  tireWear: number; // 0.0 (fresh) .. 1.0 (shredded)
  thermalGripMultiplier: number;
  brakeTempC: number;
  brakeFadeMultiplier: number;
  /** 0..1 braking lockup cue for HUD & audio. */
  lockupIntensity: number;
  /** 0..1 tire scrub/slide cue for audio & FX. */
  scrubIntensity: number;
}

export interface IVehicleRuntimeState {
  // Fixed-Step Simulation Clock & Identity
  simTick: number;
  simTimeMs: number;
  vehicleId: string;

  // Spatial & Rigid Body (Local +X = Left, +Y = Up, +Z = Forward; Local Right = -X)
  position: Vec3;
  prevPosition: Vec3;
  rotation: Quat;
  prevRotation: Quat;
  linearVelocityWorld: Vec3;
  angularVelocityWorld: Vec3;
  localVelocity: Vec3; // x: lateral (+right), y: vertical (+up), z: longitudinal (+forward)
  forwardWorld: Vec3;
  upWorld: Vec3;
  rightWorld: Vec3;

  // Speed & Accelerations
  speedMs: number;
  forwardSpeedMs: number; // signed longitudinal speed (+forward, -reverse)
  speedKph: number;
  longitudinalG: number;
  lateralG: number;
  /**
   * NET vertical acceleration along vehicle local up-axis in Gs, EXCLUDING 1g static gravity
   * (`0.0` at rest on flat tarmac; `+` upward bump/compression, `-` crest/drop).
   * Consumed directly by 120 Hz 3-DOF cockpit head-jolt (`07_SPEC` §1) without subtracting 1.0.
   */
  verticalG: number;
  yawRateRadS: number;
  bodySlipAngleRad: number;

  // Steering, Universal 4.5 rad/s Rack Cap & Controls Telemetry
  rawSteerInput: number;
  commandedSteer: number;
  /** Physical steering rack angle in radians after `MAX_RACK_SPEED_RAD_S = 4.5 rad/s` cap; zeroed on `vehicle:reset`. */
  rackAngleRad: number;
  frontWheelAngleRad: number;
  reverseState: ReverseState;
  transmissionMode: TransmissionMode;
  assistPreset: AssistPreset;

  // Powertrain & Shift-Timing Runtime
  engineRpm: number;
  engineTorqueNm: number;
  enginePowerHp: number;
  engineLoad: number; // 0..1 normalized combustion load
  turboBoostBar: number;
  gear: number; // -1 = R, 0 = N, 1..7 = Forward gears
  shiftTimerS: number;
  isShifting: boolean;
  shiftDirection: -1 | 0 | 1;
  /** Active gearbox torque-cut shift duration in seconds (`0.180` H-pattern, `0.095` Sequential, `0.035` 7-DCT). */
  activeShiftDurationS: number;
  /** Normalized shift progress `[0..1]` (`0` when not shifting, `0 -> 1` across `activeShiftDurationS`). */
  shiftProgress01: number;
  clutchEngagement: number; // 0..1 (`< 0.95` depresses left clutch foot)
  fuelLiters: number;
  coolantLiters: number;

  // Aerodynamics Runtime
  downforceFrontN: number;
  downforceRearN: number;
  downforceTotalN: number;
  dragForceN: number;
  diffuserStalled: boolean;

  // Thermals Runtime
  ambientTempC: number;
  trackTempC: number;
  engineTempC: number;
  engineLimpMode: boolean;
  engineBlown: boolean;

  // 4-Corner Wheel States (0: FL, 1: FR, 2: RL, 3: RR)
  wheels: [IWheelRuntimeState, IWheelRuntimeState, IWheelRuntimeState, IWheelRuntimeState];

  // Phase 1 Lean Limp -> COOKED BEYOND REPAIR Damage State (10 zones: index 9 = 'driveline')
  damageZones: DamageZoneTuple;
  damageSeverity: DamageSeverity;
  isCooked: boolean;
  cookedReason: CookedReason;
  /** Structural chassis integrity [0..1], default `1.0` (`<= 0.15` triggers `cookedReason: 'frame'`). */
  frameIntegrity: number;
  /** Accumulated normal collision impulse (N·s) above `3,500 N·s` filter. */
  cumulativeNormalImpulseNs: number;
  /** Simulation time (s) when last structural normal-impulse damage was applied (`0.20s` cooldown). */
  lastDamageImpulseTimeS: number;
  lastImpact: IVehicleImpactPulse | null;

  // Per-Tick Force Accumulators consumed by physics-rapier
  forceAccumulatorWorld: Vec3;
  torqueAccumulatorWorld: Vec3;
  pointForces: IPointForceRequest[];

  // Lap, Sector & AI State
  aiEnabled: boolean;
  aiTargetPointWorld: Vec3;
  splineProgress: number; // 0..1 along track loop
  lapArmed: boolean;
  checkpointMask: number;
  currentLap: number;
  currentSector: number; // 0, 1, 2
  currentLapTimeMs: number;
  lastLapTimeMs: number | null;
  bestLapTimeMs: number | null;
  lapDeltaMs: number;
  sectorTimesMs: [number, number, number];
  peakLapSpeedKph: number;
  offTrackCount: number;
  lapValid: boolean;
}

// ============================================================================
// 6-RULE BEGINNER MECHANIC CARD & OE STOCK CLASSIFICATION (05_SPEC §2)
// ============================================================================

export type MechanicFaultId =
  | 'engine_overheat'
  | 'brake_fade'
  | 'front_lockup'
  | 'rear_wheelspin_or_scrub'
  | 'bottomed_out'
  | 'top_gear_limiter';

export interface IMechanicDiagnosis {
  faultId: MechanicFaultId;
  priority: 1 | 2 | 3 | 4 | 5 | 6;
  headline: string;
  targetModule: PartModuleCategory;
  suggestedFix: string;
}

export interface ILapTelemetryPeaks {
  /** Peak engine temperature (°C) observed during the stint/lap. */
  engineTempC: number;
  /** Compiled `engineMaxSafeTempC` (°C) for the active build. */
  engineMaxSafeTempC: number;
  /** True if engine entered thermal limp mode during the stint/lap. */
  engineLimpMode: boolean;
  /** Peak brake rotor temperature (°C) across all 4 corners. */
  peakBrakeTempC: number;
  /** Compiled `brakeMaxSafeTempC` (°C) fade threshold for the active build. */
  brakeFadeThresholdC: number;
  /** Peak front-axle lockup intensity [0..1]. */
  peakFrontLockup: number;
  /** Peak rear-axle longitudinal wheelspin / slip ratio magnitude. */
  peakRearSlip: number;
  /** Peak lateral/combined tire scrub intensity [0..1]. */
  peakScrub: number;
  /** Total suspension bottom-out count during the stint/lap. */
  bottomedOutCount: number;
  /** True if ground-effect diffuser stalled during the stint/lap. */
  diffuserStalled: boolean;
  /** Cumulative seconds spent on rev limiter in top gear. */
  topGearLimiterTimeS: number;
}

/**
 * Evaluates the 6 priority-ordered Plain-English Mechanic Card rules (`05_SPEC` §2),
 * returning ONLY the highest-priority triggered fault (or `null` on a clean mechanical run).
 */
export function evaluateMechanicDiagnosis(peaks: ILapTelemetryPeaks): IMechanicDiagnosis | null {
  if (peaks.engineTempC >= peaks.engineMaxSafeTempC - 5 || peaks.engineLimpMode) {
    return {
      faultId: 'engine_overheat',
      priority: 1,
      headline: 'Engine overheated & cut power.',
      targetModule: 'cooling',
      suggestedFix: 'Radiator',
    };
  }
  if (peaks.peakBrakeTempC >= peaks.brakeFadeThresholdC) {
    return {
      faultId: 'brake_fade',
      priority: 2,
      headline: 'Brakes faded on heavy stops.',
      targetModule: 'brakes',
      suggestedFix: 'Slotted/Carbon Rotors',
    };
  }
  if (peaks.peakFrontLockup > 0.35) {
    return {
      faultId: 'front_lockup',
      priority: 3,
      headline: 'Front wheels locked under braking.',
      targetModule: 'brakes',
      suggestedFix: 'Brake Bias / Pads',
    };
  }
  if (peaks.peakRearSlip > 0.40 || peaks.peakScrub > 0.45) {
    return {
      faultId: 'rear_wheelspin_or_scrub',
      priority: 4,
      headline: 'Tires lost grip exiting corners.',
      targetModule: 'tires',
      suggestedFix: 'Compound / Width',
    };
  }
  if (peaks.bottomedOutCount >= 3 || peaks.diffuserStalled) {
    return {
      faultId: 'bottomed_out',
      priority: 5,
      headline: 'Floor scraped and unsettled the car.',
      targetModule: 'suspension',
      suggestedFix: 'Ride Height / Springs',
    };
  }
  if (peaks.topGearLimiterTimeS > 1.5) {
    return {
      faultId: 'top_gear_limiter',
      priority: 6,
      headline: 'Topped out early on the straight.',
      targetModule: 'drivetrain',
      suggestedFix: 'Taller Final Drive',
    };
  }
  return null;
}

/** Maps a terminal `COOKED BEYOND REPAIR` failure cause to a Mechanic Card CTA target module. */
export function diagnoseCookedReason(reason: CookedReason): IMechanicDiagnosis | null {
  if (!reason) return null;
  switch (reason) {
    case 'overheat':
      return {
        faultId: 'engine_overheat',
        priority: 1,
        headline: 'Engine cooked beyond repair from extreme overheating.',
        targetModule: 'cooling',
        suggestedFix: 'Radiator',
      };
    case 'frame':
      return {
        faultId: 'bottomed_out',
        priority: 1,
        headline: 'Chassis frame integrity collapsed from heavy impacts.',
        targetModule: 'chassis',
        suggestedFix: 'Frame / Roll Cage',
      };
    case 'driveline':
      return {
        faultId: 'top_gear_limiter',
        priority: 1,
        headline: 'Driveline severed beyond repair.',
        targetModule: 'drivetrain',
        suggestedFix: 'Gearbox / Differential',
      };
    case 'fuel':
      return {
        faultId: 'engine_overheat',
        priority: 1,
        headline: 'Fuel tank ran dry mid-stint.',
        targetModule: 'cooling',
        suggestedFix: 'Fuel Load',
      };
    case 'hubs':
      return {
        faultId: 'bottomed_out',
        priority: 1,
        headline: 'Wheel hubs sheared beyond repair.',
        targetModule: 'suspension',
        suggestedFix: 'Suspension Geometry',
      };
    case 'knock':
      return {
        faultId: 'engine_overheat',
        priority: 1,
        headline: 'Severe detonation destroyed engine internals.',
        targetModule: 'engine',
        suggestedFix: 'Boost / ECU Tune',
      };
  }
}

/** Deterministic comparison of a build's mechanical configuration against its factory OE spec. */
export function isOeStockBuild(build: IVehicleBuildConfig, oeBuild: IVehicleBuildConfig): boolean {
  if (build.chassisId !== oeBuild.chassisId) return false;
  const stripCosmetics = (b: IVehicleBuildConfig) => ({
    chassisId: b.chassisId,
    equippedPartIds: b.equippedPartIds,
    chassis: b.chassis,
    engine: b.engine,
    drivetrain: b.drivetrain,
    suspension: b.suspension,
    wheelsAndTires: b.wheelsAndTires,
    brakes: b.brakes,
    aero: b.aero,
    fuelAndCooling: b.fuelAndCooling,
  });
  return JSON.stringify(stripCosmetics(build)) === JSON.stringify(stripCosmetics(oeBuild));
}

export function classifyLeaderboardBuildClass(
  build: IVehicleBuildConfig,
  oeBuild?: IVehicleBuildConfig | null
): LeaderboardBuildClass {
  if (!oeBuild) return 'modified';
  return isOeStockBuild(build, oeBuild) ? 'oe_stock' : 'modified';
}

export const VEHICLE_TUNING_LIMITS = {
  wheelbaseM: { min: 2.0, max: 3.2 },
  trackWidthM: { min: 1.3, max: 2.0 },
  displacementL: { min: 0.6, max: 6.2 },
  revLimiterRpm: { min: 3750, max: 10000 },
  tireWidthMm: { min: 155, max: 345 },
};

export const VehicleBuildConfigSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(80),
  chassisId: z.string().min(1).max(60),
  buildSchemaVersion: z.number().int().min(1).optional(),
  buildRevision: z.number().int().min(1).optional(),
  paintHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  accentHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  equippedPartIds: z.object({
    engineBlockId: z.string(),
    aspirationId: z.string(),
    exhaustId: z.string(),
    gearboxId: z.string(),
    differentialId: z.string(),
    suspensionId: z.string(),
    rimId: z.string(),
    tireCompoundId: z.string(),
    rotorId: z.string(),
    caliperId: z.string(),
    bodyPanelId: z.string(),
    frontSplitterId: z.string(),
    rearDiffuserId: z.string(),
    rearWingId: z.string(),
    radiatorId: z.string(),
    brakePadId: z.string().optional(),
    oilCoolerId: z.string().optional(),
    hybrid48vId: z.string().optional(),
  }),
  chassis: z.object({
    drivetrain: z.enum(['FF', 'FR', 'MR', 'RR', 'AWD']),
    frameMaterial: z.enum(['Mild Steel', 'Chromoly', 'Aluminum', 'Carbon Monocoque']),
    wheelbaseM: z.number().min(VEHICLE_TUNING_LIMITS.wheelbaseM.min).max(VEHICLE_TUNING_LIMITS.wheelbaseM.max),
    trackWidthM: z.number().min(VEHICLE_TUNING_LIMITS.trackWidthM.min).max(VEHICLE_TUNING_LIMITS.trackWidthM.max),
    rollCage: z.enum(['None', 'Half-Cage', 'Full FIA Welded']),
    ballastMassKg: z.number().min(0).max(100),
    ballastPositionX: z.number().min(-1).max(1),
  }),
  engine: z.object({
    layout: z.enum(['I3', 'I4', 'I4 Diesel', 'Flat-4', 'I6', 'V6', 'V8', 'Rotary']),
    propulsion: z.enum(['gasoline', 'diesel', 'mild_hybrid_48v']).optional(),
    displacementL: z.number().min(VEHICLE_TUNING_LIMITS.displacementL.min).max(VEHICLE_TUNING_LIMITS.displacementL.max),
    blockMaterial: z.enum(['Cast Iron', 'Aluminum Alloy', 'Billet Magnesium']),
    aspiration: z.enum(['Naturally Aspirated', 'Single Turbo', 'Twin-Turbo', 'Supercharger']),
    turboBoostBar: z.number().min(0.0).max(2.5),
    camshaftProfile: z.number().min(0.0).max(1.0),
    revLimiterRpm: z.number().min(VEHICLE_TUNING_LIMITS.revLimiterRpm.min).max(VEHICLE_TUNING_LIMITS.revLimiterRpm.max),
    exhaustMaterial: z.enum(['Steel', 'Stainless', 'Titanium', 'Inconel']),
    ecuTune: z.enum(['Eco / Endurance', 'Balanced', 'Qualifying Attack']),
  }),
  drivetrain: z.object({
    gearboxType: z.enum([
      'h_pattern',
      'sequential',
      'dct_7',
      '5-Spd H',
      '6-Spd H',
      '6-Spd Sequential',
      '7-Spd Dual-Clutch',
    ]),
    finalDriveRatio: z.number().min(2.8).max(5.2),
    gearRatios: z.array(z.number().min(0.65).max(4.0)).min(5).max(7),
    flywheelMassKg: z.number().min(3.5).max(12.0),
    differentialType: z.enum(['Open', '1-Way LSD', '1.5-Way LSD', '2-Way LSD', 'Torsen']),
    diffAccelLockPct: z.number().min(0).max(100),
    diffDecelLockPct: z.number().min(0).max(100),
  }),
  suspension: z.object({
    layout: z.enum(['MacPherson Strut', 'Double Wishbone', 'Pushrod Inboard']),
    rideHeightFrontMm: z.number().min(45).max(140),
    rideHeightRearMm: z.number().min(45).max(140),
    springRateFrontNmm: z.number().min(30).max(220),
    springRateRearNmm: z.number().min(30).max(220),
    damperBumpFront: z.number().min(1).max(20),
    damperBumpRear: z.number().min(1).max(20),
    damperReboundFront: z.number().min(1).max(20),
    damperReboundRear: z.number().min(1).max(20),
    arbFrontNmm: z.number().min(10).max(120),
    arbRearNmm: z.number().min(10).max(120),
    camberFrontDeg: z.number().min(-5).max(0),
    camberRearDeg: z.number().min(-5).max(0),
    toeFrontDeg: z.number().min(-1).max(1),
    toeRearDeg: z.number().min(-1).max(1),
    casterFrontDeg: z.number().min(2).max(9),
  }),
  wheelsAndTires: z.object({
    rimMaterial: z.enum(['Steel', 'Cast Alloy', 'Forged Alloy', 'Magnesium', 'Carbon']),
    rimDiameterIn: z.number().min(15).max(20),
    tireWidthFrontMm: z.number().min(VEHICLE_TUNING_LIMITS.tireWidthMm.min).max(VEHICLE_TUNING_LIMITS.tireWidthMm.max),
    tireWidthRearMm: z.number().min(VEHICLE_TUNING_LIMITS.tireWidthMm.min).max(VEHICLE_TUNING_LIMITS.tireWidthMm.max),
    sidewallProfilePct: z.number().min(30).max(60),
    tireCompound: z.enum(['Street', 'Semi-Slick', 'Hard Slick', 'Med Slick', 'Soft Slick', 'Wet']),
    coldPressurePsi: z.number().min(20).max(38),
  }),
  brakes: z.object({
    rotorDiameterMm: z.number().min(280).max(400),
    rotorMaterial: z.enum(['Cast Iron', 'Slotted Steel', 'Carbon-Ceramic']),
    caliperPistons: z.enum(['2-Pot', '4-Pot', '6-Pot', '8-Pot Monoblock']),
    brakeBiasFrontPct: z.number().min(50).max(75),
    brakeDuctOpeningPct: z.number().min(0).max(100),
  }),
  aero: z.object({
    bodyPanelMaterial: z.enum(['Steel', 'Fiberglass', 'Kevlar', 'Dry Carbon Fiber']),
    frontSplitter: z.enum(['None', 'Street Lip', 'Track Blade', 'GT Pro']),
    rearDiffuser: z.enum(['None', 'Shallow Strakes', 'Deep Venturi']),
    rearWing: z.enum(['None', 'Ducktail', 'GT Wing', 'Swan-Neck Dual Element']),
    wingAngleDeg: z.number().min(0).max(20),
  }),
  fuelAndCooling: z.object({
    fuelLoadL: z.number().min(5).max(80),
    radiatorSpec: z.enum(['Compact', 'Standard', 'Dual-Pass Aluminum', 'Endurance Spec']),
  }),
});
