import { z } from 'zod';
import type {
  BarrierProfile,
  ITrackSchemaV2Extensions,
  SurfaceType,
  TrackDifficultyStars,
} from '../../contracts/simulation';

export type { BarrierProfile, TrackDifficultyStars };

export type DrivetrainLayout = 'FF' | 'FR' | 'MR' | 'RR' | 'AWD';
export type FrameMaterial = 'Mild Steel' | 'Chromoly' | 'Aluminum' | 'Carbon Monocoque';
export type RollCageSpec = 'None' | 'Half-Cage' | 'Full FIA Welded';

/**
 * Strictly internal-combustion & 48V torque-fill propulsions (00_README & 05_SPEC §1).
 * NO EVs / electric-only drive in MODULUS v2.
 */
export type PropulsionType = 'gasoline' | 'diesel' | 'mild_hybrid_48v';

/**
 * 4 Shared Low-Poly Cockpit Dashboard Archetypes (07_SPEC §3B):
 * - Phase 1: `'sport'` (Sport/Passenger), `'truck'` (Truck/MPV)
 * - Phase 2: `'sedan'` (Sedan/Wagon), `'supercar'` (Supercar/Race)
 */
export type DashArchetypeId = 'sport' | 'truck' | 'sedan' | 'supercar';

/**
 * 4 Shared Low-Poly Exterior Body Templates (05_SPEC §1 & §3):
 * `'mpv'` | `'hatch'` | `'sedan'` | `'wedge'`
 */
export type BodyTemplateId = 'mpv' | 'hatch' | 'sedan' | 'wedge';

export type EngineLayout = 'I3' | 'I4' | 'I4 Diesel' | 'Flat-4' | 'I6' | 'V6' | 'V8' | 'Rotary';
export type BlockMaterial = 'Cast Iron' | 'Aluminum Alloy' | 'Billet Magnesium';
export type AspirationType = 'Naturally Aspirated' | 'Single Turbo' | 'Twin-Turbo' | 'Supercharger';
export type ExhaustMaterial = 'Steel' | 'Stainless' | 'Titanium' | 'Inconel';
export type EcuTuneMap = 'Eco / Endurance' | 'Balanced' | 'Qualifying Attack';

/** Canonical v2 gearbox family IDs (07_SPEC §2: 180ms H-pattern, 95ms Sequential, 35ms 7-DCT). */
export type GearboxFamily = 'h_pattern' | 'sequential' | 'dct_7';

/** Legacy part/specKey strings retained as harmless aliases while Wave 1B migrates catalog setups. */
export type LegacyGearboxType =
  | '5-Spd H'
  | '6-Spd H'
  | '6-Spd Sequential'
  | '7-Spd Dual-Clutch';

export type GearboxType = GearboxFamily | LegacyGearboxType;

/** Locked torque-cut shift durations in seconds per gearbox family (07_SPEC §2). */
export const GEARBOX_SHIFT_DURATION_S: Record<GearboxFamily, number> = {
  h_pattern: 0.180,
  sequential: 0.095,
  dct_7: 0.035,
} as const;

export function normalizeGearboxFamily(gearboxType: GearboxType | string): GearboxFamily {
  if (gearboxType === 'dct_7' || gearboxType === '7-Spd Dual-Clutch') return 'dct_7';
  if (gearboxType === 'sequential' || gearboxType === '6-Spd Sequential') return 'sequential';
  return 'h_pattern';
}

export function getGearboxShiftDurationSeconds(gearboxType: GearboxType | string): number {
  return GEARBOX_SHIFT_DURATION_S[normalizeGearboxFamily(gearboxType)];
}

export type DifferentialType = 'Open' | '1-Way LSD' | '1.5-Way LSD' | '2-Way LSD' | 'Torsen';

export type SuspensionLayout = 'MacPherson Strut' | 'Double Wishbone' | 'Pushrod Inboard';

export type RimMaterial = 'Steel' | 'Cast Alloy' | 'Forged Alloy' | 'Magnesium' | 'Carbon';
export type TireCompound = 'Street' | 'Semi-Slick' | 'Hard Slick' | 'Med Slick' | 'Soft Slick' | 'Wet';

export type RotorMaterial = 'Cast Iron' | 'Slotted Steel' | 'Carbon-Ceramic';
export type CaliperPistons = '2-Pot' | '4-Pot' | '6-Pot' | '8-Pot Monoblock';

export type BodyPanelMaterial = 'Steel' | 'Fiberglass' | 'Kevlar' | 'Dry Carbon Fiber';
export type FrontSplitterSpec = 'None' | 'Street Lip' | 'Track Blade' | 'GT Pro';
export type RearDiffuserSpec = 'None' | 'Shallow Strakes' | 'Deep Venturi';
export type RearWingSpec = 'None' | 'Ducktail' | 'GT Wing' | 'Swan-Neck Dual Element';

export type RadiatorSpec = 'Compact' | 'Standard' | 'Dual-Pass Aluminum' | 'Endurance Spec';

export type PartModuleCategory =
  | 'chassis'
  | 'engine'
  | 'drivetrain'
  | 'suspension'
  | 'tires'
  | 'brakes'
  | 'aero'
  | 'cooling';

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

/** Data-driven Brand Showroom specification (05_SPEC §1: 5 Phase 1 Hero Brands -> 9 Phase 2 Brands). */
export interface IBrandSpec {
  id: string;
  name: string;
  inspiration?: string;
  accentHex: string;
  primaryHex?: string;
  country?: string;
  tagline?: string;
  badgeSvg?: string;
  activePhase: 1 | 2;
}

export interface IHardpointMap {
  engineBay: Vec3;
  gearbox: Vec3;
  fuelCell: Vec3;
  radiator: Vec3;
  frontSplitter: Vec3;
  rearDiffuser: Vec3;
  rearWing: Vec3;
  wheelFL: Vec3;
  wheelFR: Vec3;
  wheelRL: Vec3;
  wheelRR: Vec3;
}

/** Equipped part IDs map shared between `IVehicleBuildConfig.equippedPartIds` and `IChassisSchema.oeParts`. */
export interface IVehicleEquippedParts {
  engineBlockId: string;
  aspirationId: string;
  exhaustId: string;
  gearboxId: string;
  differentialId: string;
  suspensionId: string;
  rimId: string;
  tireCompoundId: string;
  rotorId: string;
  caliperId: string;
  bodyPanelId: string;
  frontSplitterId: string;
  rearDiffuserId: string;
  rearWingId: string;
  radiatorId: string;
  brakePadId?: string;
  oilCoolerId?: string;
  hybrid48vId?: string;
}

export type ChassisBodyStyle =
  | 'coupe'
  | 'wedge'
  | 'hatch'
  | 'prototype'
  | 'microcar'
  | 'sedan'
  | 'minivan'
  | 'pickup'
  | 'wagon'
  | 'roadster'
  | 'muscle'
  | 'mpv';

export interface IChassisSchema {
  id: string;
  name: string;
  subtitle: string;
  /** v2 Brand Showroom link (e.g. 'takeda', 'hinode', 'mitsuru', 'bmk', 'scuderia_valenti'). */
  brandId?: string;
  /** v2 Shared Low-Poly Cockpit Dashboard Archetype (`'sport' | 'truck' | 'sedan' | 'supercar'`). */
  dashArchetype?: DashArchetypeId;
  /** v2 Shared Low-Poly Exterior Body Template (`'mpv' | 'hatch' | 'sedan' | 'wedge'`). */
  bodyTemplate?: BodyTemplateId;
  /** v2 Propulsion family (`'gasoline' | 'diesel' | 'mild_hybrid_48v'`, zero EVs). */
  propulsion?: PropulsionType;
  /** v2 Factory OE equipped part IDs enabling deterministic 1-click "Restore OE Spec" & `'oe_stock'` class. */
  oeParts?: IVehicleEquippedParts;
  /** Optional nominal coolant capacity in liters (defaults to ~7.5 L). */
  coolantCapacityL?: number;
  /** @deprecated Abolished in v2 (set to `0` so untouched `worker/routes/garage.ts` compiles cleanly). */
  price: number;
  /** @deprecated Abolished in v2 (set to `true`; everything unlocked Day 1). */
  starterUnlocked: boolean;
  defaultDrivetrain: DrivetrainLayout;
  supportedDrivetrains: DrivetrainLayout[];
  baseMassKg: number;
  baseCgHeightM: number;
  baseWheelbaseM: number;
  baseTrackWidthM: number;
  baseFrontalAreaM2: number;
  baseDragCd: number;
  baseTorsionalRigidityNmDeg: number;
  bodyStyle: ChassisBodyStyle;
  roadGeometry?: {
    frontOverhangM: number;
    rearOverhangM: number;
    collisionBottomM: number;
    collisionTopM: number;
    eye: Vec3;
    steeringWheel: Vec3;
    hoodCam: Vec3;
    steeringLockDeg: number;
    chassisCgZ: number;
  };
  primaryColorHex: string;
  accentColorHex: string;
  hardpoints: IHardpointMap;
}

export interface IPartStatsModifier {
  massKg?: number;
  unsprungMassPerCornerKg?: number;
  rotationalInertiaKgM2?: number;
  cgOffsetY?: number;
  rigidityMultiplier?: number;
  powerMultiplier?: number;
  torqueMultiplier?: number;
  peakRpmBonus?: number;
  dragCdDelta?: number;
  downforceClFront?: number;
  downforceClRear?: number;
  diffuserOptimalRideHeightMm?: [number, number];
  coolingCapacityKw?: number;
  coolantCapacityL?: number;
  heatGenerationMultiplier?: number;
  shiftTimeMs?: number;
  drivetrainLossPct?: number;
  peakFrictionMu?: number;
  optimalTempWindowC?: [number, number];
  wearRateMultiplier?: number;
  wetGripMultiplier?: number;
  brakeTorqueNm?: number;
  brakeFadeThresholdDeltaC?: number;
  maxSafeTempC?: number;
  coldBiteFactor?: number;
  minRimDiameterIn?: number;
  /** 48V Mild Hybrid ISG low-RPM torque-fill (Nm) & power cap (kW) — torque-fill only, never EV drive. */
  isgTorqueNm?: number;
  isgPowerKw?: number;
  isgRegenTorqueNm?: number;
}

export interface IPartSchema {
  id: string;
  module: PartModuleCategory;
  subCategory: string;
  name: string;
  description: string;
  /** @deprecated Abolished in v2 (set to `0` so untouched `worker/routes/garage.ts` compiles cleanly). */
  price: number;
  /** @deprecated Abolished in v2 (set to `true`; everything unlocked Day 1). */
  starterUnlocked: boolean;
  specKey: string;
  modifiers: IPartStatsModifier;
}

export interface ITrackControlPoint {
  x: number;
  y: number;
  z: number;
  bankDeg: number;
  widthM?: number;
  kerbLeft?: boolean;
  kerbRight?: boolean;
  surface?: SurfaceType;
}

export interface ITrackSplineSchema extends ITrackSchemaV2Extensions {
  id: string;
  name: string;
  country: string;
  description: string;
  /** v2 Pilot Map star rating (`1★` Lombok .. `5★` Eifel). */
  difficultyStars: TrackDifficultyStars;
  /** Per-track apex/edge kerb width in meters (replaces global hardcoded kerb width). */
  kerbWidthM: number;
  /** Per-track verge/runoff width in meters before welded barrier (replaces global `TRACK_RUNOFF_WIDTH_M`). */
  runoffWidthM: number;
  /** Optional narrowed ramp/bridge road width in meters (e.g. `7.5m` on Sudirman Midnight Loop). */
  rampRoadWidthM?: number;
  /** Welded continuous barrier profile (`'f1_wall' | 'jersey_bevel_5deg' | 'earth_bank' | 'welded_armco'`). */
  barrierProfile?: BarrierProfile;
  /** Frustum-culled track mesh chunk count (e.g. `8`–`10` chunks on Eifel Green Hell Sprint). */
  chunkCount?: number;
  /** @deprecated Legacy v1 label; use `difficultyStars` (`1..5`). */
  difficulty?: 'Beginner' | 'Technical' | 'Pro';
  /** @deprecated Abolished in v2 (zero credits). */
  baseLapRewardCredits?: number;
  /** @deprecated Optional reference times. */
  targetGoldTimeMs?: number;
  targetSilverTimeMs?: number;
  targetBronzeTimeMs?: number;
  ambientTempC: number;
  trackTempC: number;
  defaultWidthM: number;
  skyZenithHex: string;
  skyHorizonHex: string;
  sunColorHex: string;
  groundColorHex: string;
  treeDensity: number;
  rockDensity: number;
  closed: boolean;
  sectorFractions: [number, number];
  controlPoints: ITrackControlPoint[];
}

export const Vec3Schema = z.object({
  x: z.number(),
  y: z.number(),
  z: z.number(),
});
