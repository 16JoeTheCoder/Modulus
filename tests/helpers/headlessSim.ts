import * as THREE from 'three';
import {
  DEFAULT_CONTROL_SETTINGS,
  FIXED_SIM_DT,
  type ControlSettings,
  type DamageZoneTuple,
  type ITrackGeometryData,
  type ITrackSplineSchema,
  type IVehicleBuildConfig,
  type IVehicleRuntimeState,
  type IWheelRuntimeState,
  type VisualMode,
} from '../../src/contracts/simulation';
import {
  DEFAULT_BALANCE_CONFIG,
  type ICompiledVehicle,
  type IEngineContext,
  type IGlobalBalanceConfig,
  type IInputState,
  type ITrackSplineSchema as CoreTrackSchema,
  type SessionMode,
} from '../../src/core/types';
import { EventBus } from '../../src/core/EventBus';
import { compileVehicleBuild } from '../../src/core/math/vehicleCompiler';
import { CHASSIS_BY_ID, TRACKS_BY_ID, createOeBuildForChassis } from '../../src/content';
import { buildTrackBundle } from '../../src/plugins/track-generator/buildTrackMesh';
import { physicsRapierPlugin, resetVehicleDamageState } from '../../src/plugins/physics-rapier';
import { powertrainPlugin } from '../../src/plugins/powertrain';
import { aerodynamicsPlugin } from '../../src/plugins/aerodynamics';
import { vehicleSolverPlugin } from '../../src/plugins/vehicle-solver';
import { thermalsPlugin } from '../../src/plugins/thermals';
import { aiTestDriverPlugin } from '../../src/plugins/ai-test-driver';
import { initRapier } from './rapier';

function createInitialWheels(vehicle: ICompiledVehicle): [
  IWheelRuntimeState,
  IWheelRuntimeState,
  IWheelRuntimeState,
  IWheelRuntimeState,
] {
  const mk = (index: 0 | 1 | 2 | 3): IWheelRuntimeState => {
    const restLen = vehicle.suspensionRestLengthM[index] ?? 0.34;
    return {
      index,
      grounded: false,
      surface: 'tarmac',
      suspensionLengthM: restLen,
      prevCompressionM: 0,
      compressionM: 0,
      compressionVelocityMs: 0,
      bottomedOut: false,
      steerAngleRad: 0,
      camberAngleRad: 0,
      rotationAngleRad: 0,
      angularVelocityRadS: 0,
      normalLoadN: (vehicle.totalMassKg * 9.81) / 4,
      slipRatio: 0,
      slipAngleRad: 0,
      longitudinalForceN: 0,
      lateralForceN: 0,
      driveTorqueNm: 0,
      brakeTorqueNm: 0,
      lockupIntensity: 0,
      scrubIntensity: 0,
      tireTempC: 42,
      tireWear: 0,
      thermalGripMultiplier: 1.0,
      brakeTempC: 45,
      brakeFadeMultiplier: 1.0,
      contactPointWorld: { x: 0, y: 0, z: 0 },
      contactNormalWorld: { x: 0, y: 1, z: 0 },
      worldPosition: { x: 0, y: 0.35, z: 0 },
      prevWorldPosition: { x: 0, y: 0.35, z: 0 },
    } as unknown as IWheelRuntimeState;
  };
  return [mk(0), mk(1), mk(2), mk(3)];
}

export function createInitialRuntimeState(
  vehicle: ICompiledVehicle,
  spawnPos = { x: 0, y: 0.65, z: 0 },
  spawnRot = { x: 0, y: 0, z: 0, w: 1 }
): IVehicleRuntimeState {
  const zeroZones: DamageZoneTuple = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  return {
    position: { ...spawnPos },
    prevPosition: { ...spawnPos },
    rotation: { ...spawnRot },
    prevRotation: { ...spawnRot },
    linearVelocity: { x: 0, y: 0, z: 0 },
    linearVelocityWorld: { x: 0, y: 0, z: 0 },
    localVelocity: { x: 0, y: 0, z: 0 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    angularVelocityWorld: { x: 0, y: 0, z: 0 },
    rightWorld: { x: -1, y: 0, z: 0 },
    upWorld: { x: 0, y: 1, z: 0 },
    forwardWorld: { x: 0, y: 0, z: 1 },
    speedMs: 0,
    forwardSpeedMs: 0,
    lateralSpeedMs: 0,
    longitudinalG: 0,
    lateralG: 0,
    verticalG: 0,
    yawRateRadS: 0,
    bodySlipAngleRad: 0,
    rawSteerInput: 0,
    commandedSteer: 0,
    rackAngleRad: 0,
    frontWheelAngleRad: 0,
    throttle: 0,
    brake: 0,
    handbrake: 0,
    clutchEngagement: 1,
    brakeLightOn: false,
    reverseState: 'forward',
    transmissionMode: 'auto',
    assistPreset: 'sport',
    aiEnabled: false,
    aiTargetPointWorld: { x: 0, y: 0, z: 20 },
    gear: 1,
    shiftTimerS: 0,
    isShifting: false,
    shiftDirection: 0,
    activeShiftDurationS: vehicle.shiftDurationSeconds ?? 0.18,
    shiftProgress01: 0,
    engineRpm: vehicle.idleRpm,
    idleRpm: vehicle.idleRpm,
    redlineRpm: vehicle.redlineRpm,
    revLimiterRpm: vehicle.revLimiterRpm,
    engineLoad: 0,
    turboBoostBar: 0,
    maxBoostBar: vehicle.maxBoostBar,
    engineTorqueNm: 0,
    enginePowerHp: 0,
    wheelDriveTorqueNm: [0, 0, 0, 0],
    ambientTempC: 24,
    trackTempC: 30,
    engineTempC: 82,
    engineMaxSafeTempC: vehicle.engineMaxSafeTempC,
    engineLimpMode: false,
    engineBlown: false,
    fuelLiters: vehicle.build.fuelAndCooling?.fuelLoadL || vehicle.fuelCapacityL || 50,
    fuelCapacityL: vehicle.fuelCapacityL || 50,
    downforceFrontN: 0,
    downforceRearN: 0,
    downforceTotalN: 0,
    dragForceN: 0,
    diffuserStalled: false,
    damageZones: zeroZones,
    damageSeverity: 'healthy',
    isCooked: false,
    cookedReason: null,
    frameIntegrity: 1,
    coolantLiters: vehicle.coolantCapacityL ?? 7.5,
    cumulativeNormalImpulseNs: 0,
    lastDamageImpulseTimeS: -10,
    lastImpact: null,
    wheels: createInitialWheels(vehicle),
    forceAccumulatorWorld: { x: 0, y: 0, z: 0 },
    torqueAccumulatorWorld: { x: 0, y: 0, z: 0 },
    pointForces: [],
    splineProgress: 0,
    lapArmed: false,
    checkpointMask: 0,
    currentLap: 1,
    currentSector: 0,
    currentLapTimeMs: 0,
    lastLapTimeMs: null,
    bestLapTimeMs: null,
    lapDeltaMs: 0,
    sectorTimesMs: [0, 0, 0],
    peakLapSpeedKph: 0,
    offTrackCount: 0,
    lapValid: true,
  } as unknown as IVehicleRuntimeState;
}

export function buildFlatTarmacGeometry(): ITrackGeometryData {
  return {
    trackId: 'flat_tarmac_test',
    trackVersion: 'v1.0.0',
    geometryHash: 'flat_tarmac_test',
    roadVertices: new Float32Array(0),
    roadIndices: new Uint32Array(0),
    wallVertices: new Float32Array(0),
    wallIndices: new Uint32Array(0),
    spawnPosition: { x: 0, y: 0.65, z: 0 },
    spawnRotation: { x: 0, y: 0, z: 0, w: 1 },
    startGrid: [
      {
        slotIndex: 0,
        position: { x: 0, y: 0.65, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        headingRad: 0,
      },
    ],
    sampleSurfaceAt: () => 'tarmac',
    sampleSurfaceCodeAt: () => 0,
    sampleTrackProgressAt: () => ({ t: 0, distanceFromCenterM: 0, withinTrack: true }),
  } as unknown as ITrackGeometryData;
}

export interface IHeadlessSimSession {
  vehicle: ICompiledVehicle;
  state: IVehicleRuntimeState;
  input: IInputState;
  events: EventBus;
  trackGeometry: ITrackGeometryData;
  step: (ticks?: number) => void;
  reset: () => void;
  dispose: () => void;
}

export async function createHeadlessSim(options: {
  chassisId: string;
  buildOverride?: IVehicleBuildConfig;
  trackId?: string;
  aiEnabled?: boolean;
  assistPreset?: 'beginner' | 'sport' | 'pro';
  transmissionMode?: 'auto' | 'manual';
  balanceConfig?: IGlobalBalanceConfig;
}): Promise<IHeadlessSimSession> {
  await initRapier();

  const balance = options.balanceConfig ?? DEFAULT_BALANCE_CONFIG;
  const chassis = CHASSIS_BY_ID.get(options.chassisId);
  if (!chassis) {
    throw new Error(`Unknown chassisId: ${options.chassisId}`);
  }

  const build = options.buildOverride ?? createOeBuildForChassis(chassis.id);
  const compiled = compileVehicleBuild(build, balance);

  const trackSchema: CoreTrackSchema =
    (options.trackId ? TRACKS_BY_ID.get(options.trackId) : undefined) ??
    Array.from(TRACKS_BY_ID.values())[0];

  let builtBundle: ReturnType<typeof buildTrackBundle> | null = null;
  const trackGeometry: ITrackGeometryData = options.trackId
    ? ((builtBundle = buildTrackBundle(trackSchema)), builtBundle.geometryData)
    : buildFlatTarmacGeometry();

  const startSlot =
    trackGeometry.collisionHandle?.startGrid?.[0] ?? trackGeometry.startGrid?.[0];
  const spawnPos = startSlot?.position ?? trackGeometry.spawnPosition;
  const spawnRot = startSlot?.rotation ?? trackGeometry.spawnRotation;

  const state = createInitialRuntimeState(compiled, spawnPos, spawnRot);
  state.aiEnabled = Boolean(options.aiEnabled);
  state.assistPreset = options.assistPreset ?? 'sport';
  state.transmissionMode = options.transmissionMode ?? 'auto';
  if (options.trackId) {
    state.ambientTempC = trackSchema.ambientTempC;
    state.trackTempC = trackSchema.trackTempC;
    if (startSlot && typeof startSlot.splineProgress === 'number') {
      state.splineProgress = startSlot.splineProgress;
    }
  }

  const input: IInputState = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: 0,
    clutch: 0,
    gearUp: false,
    gearDown: false,
    resetVehicle: false,
    pitRequest: false,
    brakeFreshPress: false,
    reverseRequest: false,
    inputSource: options.aiEnabled ? 'ai' : 'keyboard',
  } as unknown as IInputState;

  const events = new EventBus();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000);
  let activeTrackGeo: ITrackGeometryData | null = trackGeometry;
  let controlSettings: ControlSettings = { ...DEFAULT_CONTROL_SETTINGS };
  let simTimeS = 0;

  const reset = (): void => {
    const fresh = createInitialRuntimeState(compiled, spawnPos, spawnRot);
    Object.assign(state, fresh);
    state.aiEnabled = Boolean(options.aiEnabled);
    state.assistPreset = options.assistPreset ?? 'sport';
    state.transmissionMode = options.transmissionMode ?? 'auto';
    events.emit('vehicle:reset', { position: spawnPos, rotation: spawnRot });
  };

  const ctx: IEngineContext = {
    scene,
    camera,
    renderer: null as unknown as THREE.WebGLRenderer,
    canvas: null as unknown as HTMLCanvasElement,
    events,
    getVisualMode: (): VisualMode => 'track',
    getSessionMode: (): SessionMode => 'time_trial',
    getActiveTrack: (): ITrackSplineSchema => trackSchema,
    getTrackGeometry: () => activeTrackGeo,
    setTrackGeometry: (geo) => {
      activeTrackGeo = geo;
    },
    getCompiledVehicle: () => compiled,
    getRuntimeState: () => state,
    getVehicleState: () => state,
    getInputState: () => input,
    getBalanceConfig: () => balance,
    getControlSettings: () => controlSettings,
    setControlSettings: (patch) => {
      controlSettings = { ...controlSettings, ...patch };
    },
    getSimTimeSeconds: () => simTimeS,
    resetVehicle: reset,
  } as unknown as IEngineContext;

  const plugins = [
    ...(options.aiEnabled ? [aiTestDriverPlugin] : []),
    powertrainPlugin,
    aerodynamicsPlugin,
    vehicleSolverPlugin,
    thermalsPlugin,
    physicsRapierPlugin,
  ];

  for (const p of plugins) {
    await p.init(ctx);
  }
  events.emit('track:built', { geometry: trackGeometry });
  events.emit('vehicle:compiled', { vehicle: compiled });

  // Settle suspension on ground for 60 ticks (0.5s) with brakes held (AI paused), then clear any spawn-drop impulse
  const prevAi = state.aiEnabled;
  state.aiEnabled = false;
  input.throttle = 0;
  input.brake = 1;
  for (let i = 0; i < 60; i++) {
    state.forceAccumulatorWorld.x = 0;
    state.forceAccumulatorWorld.y = 0;
    state.forceAccumulatorWorld.z = 0;
    state.torqueAccumulatorWorld.x = 0;
    state.torqueAccumulatorWorld.y = 0;
    state.torqueAccumulatorWorld.z = 0;
    state.pointForces.length = 0;
    for (const p of plugins) {
      p.onPhysicsStep?.(FIXED_SIM_DT, state, input);
    }
  }
  input.brake = 0;
  state.aiEnabled = prevAi;
  resetVehicleDamageState(state, compiled);
  state.gear = 1;
  state.engineRpm = compiled.idleRpm;

  const step = (ticks = 1): void => {
    for (let i = 0; i < ticks; i++) {
      simTimeS += FIXED_SIM_DT;
      state.forceAccumulatorWorld.x = 0;
      state.forceAccumulatorWorld.y = 0;
      state.forceAccumulatorWorld.z = 0;
      state.torqueAccumulatorWorld.x = 0;
      state.torqueAccumulatorWorld.y = 0;
      state.torqueAccumulatorWorld.z = 0;
      state.pointForces.length = 0;
      for (const p of plugins) {
        p.onPhysicsStep?.(FIXED_SIM_DT, state, input);
      }
      input.gearUp = false;
      input.gearDown = false;
      input.resetVehicle = false;
      input.reverseRequest = false;
      input.brakeFreshPress = false;
    }
  };

  const dispose = (): void => {
    for (const p of plugins) {
      p.dispose?.();
    }
    builtBundle?.dispose();
  };

  return {
    vehicle: compiled,
    state,
    input,
    events,
    trackGeometry,
    step,
    reset,
    dispose,
  };
}
