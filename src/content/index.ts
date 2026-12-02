import { ACTIVE_BRANDS, BRANDS_BY_ID, BRANDS_CATALOG } from './brands';
import { FACTORY_SETUPS } from './chassis/factorySetups';
import { HERO_CHASSIS } from './chassis/heroChassis';
import enginePartsData from './parts/engines.json';
import drivetrainPartsData from './parts/drivetrain.json';
import suspensionPartsData from './parts/suspension.json';
import tirePartsData from './parts/tires.json';
import brakePartsData from './parts/brakes.json';
import aeroPartsData from './parts/aero.json';
import coolingPartsData from './parts/cooling.json';
import {
  AUXILIARY_PARTS,
  STOCK_BRAKE_PAD,
  STOCK_HYBRID_48V_NONE,
  STOCK_OIL_COOLER,
} from './parts/auxiliaries';
import { PILOT_TRACKS } from './tracks';

import type {
  IBrandSpec,
  IChassisSchema,
  IPartSchema,
  ITrackSplineSchema,
  IVehicleBuildConfig,
} from '../core/types';

export { ACTIVE_BRANDS, BRANDS_BY_ID, BRANDS_CATALOG };
export type { IBrandSpec };

/**
 * Phase 1 Active Catalog — Strictly the 5 Playable Hero OE Cars (Zero EVs, Zero Legacy Chassis).
 */
export const CHASSIS_CATALOG: IChassisSchema[] = [...HERO_CHASSIS];

export const PARTS_CATALOG: IPartSchema[] = [
  ...(enginePartsData as unknown as IPartSchema[]),
  ...(drivetrainPartsData as unknown as IPartSchema[]),
  ...(suspensionPartsData as unknown as IPartSchema[]),
  ...(tirePartsData as unknown as IPartSchema[]),
  ...(brakePartsData as unknown as IPartSchema[]),
  ...(aeroPartsData as unknown as IPartSchema[]),
  ...(coolingPartsData as unknown as IPartSchema[]),
  ...AUXILIARY_PARTS,
];

/**
 * Phase 1 Active Tracks — Strictly the 5 Pilot Maps (1★–5★) exported by `src/content/tracks/index.ts`.
 */
export const TRACKS_CATALOG: ITrackSplineSchema[] = [...PILOT_TRACKS];

export const PARTS_BY_ID = new Map<string, IPartSchema>(
  PARTS_CATALOG.map((part) => [part.id, part])
);

export const CHASSIS_BY_ID = new Map<string, IChassisSchema>(
  CHASSIS_CATALOG.map((chassis) => [chassis.id, chassis])
);

export const TRACKS_BY_ID = new Map<string, ITrackSplineSchema>(
  TRACKS_CATALOG.map((track) => [track.id, track])
);

/** Credits/locks abolished in v2 — every chassis and part is unlocked Day 1. */
export const STARTER_OWNED_PART_IDS: string[] = [
  ...CHASSIS_CATALOG.map((c) => c.id),
  ...PARTS_CATALOG.map((p) => p.id),
];

export function getChassisByBrand(brandId: string): IChassisSchema[] {
  return CHASSIS_CATALOG.filter((c) => c.brandId === brandId);
}

function createBaseBuildTemplate(chassis: IChassisSchema, id: string): IVehicleBuildConfig {
  return {
    id,
    name: `${chassis.name} OE`,
    chassisId: chassis.id,
    buildSchemaVersion: 2,
    buildRevision: 1,
    paintHex: chassis.primaryColorHex,
    accentHex: chassis.accentColorHex,
    equippedPartIds: {
      engineBlockId: 'eng_block_alu',
      aspirationId: 'eng_asp_single_turbo',
      exhaustId: 'eng_exh_stainless',
      gearboxId: 'drv_gbx_6h',
      differentialId: 'drv_diff_torsen',
      suspensionId: 'sus_wishbone',
      rimId: 'rim_cast',
      tireCompoundId: 'tire_street',
      rotorId: 'brk_rotor_iron',
      caliperId: 'brk_cal_2pot',
      bodyPanelId: 'aero_body_steel',
      frontSplitterId: 'aero_split_none',
      rearDiffuserId: 'aero_diff_none',
      rearWingId: 'aero_wing_none',
      radiatorId: 'cool_rad_standard',
      brakePadId: STOCK_BRAKE_PAD,
      oilCoolerId: STOCK_OIL_COOLER,
      hybrid48vId: STOCK_HYBRID_48V_NONE,
      ...(chassis.oeParts ?? {}),
    },
    chassis: {
      drivetrain: chassis.defaultDrivetrain,
      frameMaterial: 'Chromoly',
      wheelbaseM: chassis.baseWheelbaseM,
      trackWidthM: chassis.baseTrackWidthM,
      rollCage: 'None',
      ballastMassKg: 0,
      ballastPositionX: 0.0,
    },
    engine: {
      layout: 'I4',
      propulsion: chassis.propulsion ?? 'gasoline',
      displacementL: 2.0,
      blockMaterial: 'Aluminum Alloy',
      aspiration: 'Single Turbo',
      turboBoostBar: 0.8,
      camshaftProfile: 0.5,
      revLimiterRpm: 7200,
      exhaustMaterial: 'Stainless',
      ecuTune: 'Balanced',
    },
    drivetrain: {
      gearboxType: 'h_pattern',
      finalDriveRatio: 3.9,
      gearRatios: [3.25, 2.12, 1.52, 1.15, 0.92, 0.76],
      flywheelMassKg: 7.0,
      differentialType: 'Torsen',
      diffAccelLockPct: 40,
      diffDecelLockPct: 20,
    },
    suspension: {
      layout: 'Double Wishbone',
      rideHeightFrontMm: 90,
      rideHeightRearMm: 95,
      springRateFrontNmm: 75,
      springRateRearNmm: 70,
      damperBumpFront: 8,
      damperBumpRear: 8,
      damperReboundFront: 9,
      damperReboundRear: 9,
      arbFrontNmm: 32,
      arbRearNmm: 28,
      camberFrontDeg: -1.6,
      camberRearDeg: -1.2,
      toeFrontDeg: -0.05,
      toeRearDeg: 0.10,
      casterFrontDeg: 6.0,
    },
    wheelsAndTires: {
      rimMaterial: 'Cast Alloy',
      rimDiameterIn: 17,
      tireWidthFrontMm: 225,
      tireWidthRearMm: 225,
      sidewallProfilePct: 45,
      tireCompound: 'Street',
      coldPressurePsi: 30.0,
    },
    brakes: {
      rotorDiameterMm: 320,
      rotorMaterial: 'Cast Iron',
      caliperPistons: '2-Pot',
      brakeBiasFrontPct: 62,
      brakeDuctOpeningPct: 40,
    },
    aero: {
      bodyPanelMaterial: 'Steel',
      frontSplitter: 'None',
      rearDiffuser: 'None',
      rearWing: 'None',
      wingAngleDeg: 0,
    },
    fuelAndCooling: {
      fuelLoadL: 40,
      radiatorSpec: 'Standard',
    },
  };
}

export function createFactoryBuild(chassis: IChassisSchema, id: string): IVehicleBuildConfig {
  const base = createBaseBuildTemplate(chassis, id);
  const setup = FACTORY_SETUPS[chassis.id];
  const drivetrain = { ...base.drivetrain, ...setup?.drivetrain };

  return {
    ...base,
    id,
    name: `${chassis.name} OE`,
    chassisId: chassis.id,
    paintHex: chassis.primaryColorHex,
    accentHex: chassis.accentColorHex,
    equippedPartIds: {
      ...base.equippedPartIds,
      ...(chassis.oeParts ?? {}),
      ...setup?.equippedPartIds,
    },
    chassis: {
      ...base.chassis,
      ...setup?.chassis,
      drivetrain: setup?.chassis?.drivetrain ?? chassis.defaultDrivetrain,
      wheelbaseM: chassis.baseWheelbaseM,
      trackWidthM: chassis.baseTrackWidthM,
    },
    engine: { ...base.engine, ...setup?.engine },
    drivetrain: { ...drivetrain, gearRatios: [...drivetrain.gearRatios] },
    suspension: { ...base.suspension, ...setup?.suspension },
    wheelsAndTires: { ...base.wheelsAndTires, ...setup?.wheelsAndTires },
    brakes: { ...base.brakes, ...setup?.brakes },
    aero: { ...base.aero, ...setup?.aero },
    fuelAndCooling: { ...base.fuelAndCooling, ...setup?.fuelAndCooling },
  };
}

export function createOeBuildForChassis(chassisId: string, id?: string): IVehicleBuildConfig {
  const chassis = CHASSIS_BY_ID.get(chassisId) ?? CHASSIS_CATALOG[0];
  return createFactoryBuild(chassis, id ?? `build_oe_${chassis.id}`);
}

export function createStarterBuild(): IVehicleBuildConfig {
  return createOeBuildForChassis('hinode_civic_fl', 'build_starter_hinode_civic_fl');
}
