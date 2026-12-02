import type * as THREE from 'three';
import type {
  AssistPreset,
  ControlSettings,
  CookedCause,
  IFixedStepInputFrame,
  ILapInvalidatedEvent,
  InputSourceKind,
  ITrackCollisionHandle,
  ITrackRenderHandle,
  IVehicleCollisionHandle,
  IVehicleImpactPulse,
  IVehicleRenderHandle,
  IVehicleStateSnapshot,
  LapInvalidationReason,
  LeaderboardBuildClass,
  SessionMode,
  TransmissionMode,
  VerificationLevel,
} from '../../contracts/simulation';
import type { IGlobalBalanceConfig } from './balance';
import type { ITrackSplineSchema, PartModuleCategory, Quat, Vec3 } from './content';
import type {
  ICompiledVehicle,
  IInputState,
  ILapTelemetryPeaks,
  IMechanicDiagnosis,
  IVehicleBuildConfig,
  IVehicleRuntimeState,
} from './vehicle';
import type { TrackSpline } from '../math/spline';

export type VisualMode = 'lab' | 'track';
export type CameraPreset = 'cockpit' | 'hood' | 'chase' | 'orbit';

export interface IDrivingAssistConfig {
  transmissionMode: TransmissionMode;
  assistPreset: AssistPreset;
}

export interface IKeyBindings {
  throttle: string[];
  brake: string[];
  steerLeft: string[];
  steerRight: string[];
  handbrake: string[];
  gearUp: string[];
  gearDown: string[];
  reset: string[];
  camera: string[];
}

export const DEFAULT_KEY_BINDINGS: IKeyBindings = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  steerLeft: ['KeyA', 'ArrowLeft'],
  steerRight: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'],
  gearUp: ['KeyE', 'ShiftLeft'],
  gearDown: ['KeyQ', 'ControlLeft'],
  reset: ['KeyR'],
  camera: ['KeyC'],
};

export interface ISectorSplitPayload {
  sectorIndex: number;
  splitTimeMs: number;
  vehicleId?: string;
  tick?: number;
  sessionMode?: SessionMode;
  trackId?: string;
  trackVersion?: string;
  rulesetVersion?: string;
  lapNumber?: number;
  sectorCount?: number;
  sectorName?: string;
  cumulativeLapTimeMs?: number;
  deltaToBestSectorMs?: number | null;
  isBestSector?: boolean;
  sectorValid?: boolean;
  checkpointMask?: number;
}

export interface ILapFinishedPayload {
  trackId: string;
  balanceVersionId: string;
  lapNumber: number;
  lapTimeMs: number;
  sectorTimesMs: [number, number, number];
  peakSpeedKph: number;
  chassisId: string;
  buildId: string;
  pwrRatio: number;
  isAiAssisted: boolean;
  lapValid: boolean;
  // Shared contract extensions (v2)
  vehicleId?: string;
  tick?: number;
  sessionMode?: SessionMode;
  trackVersion?: string;
  geometryHash?: string;
  physicsVersion?: string;
  rulesetVersion?: string;
  buildSchemaVersion?: number;
  buildContentHash?: string;
  buildClass?: LeaderboardBuildClass;
  inputSource?: InputSourceKind;
  sectorNames?: string[];
  deltaToBestLapMs?: number | null;
  isPersonalBest?: boolean;
  invalidReasons?: LapInvalidationReason[];
  checkpointMask?: number;
  orderedCheckpointsHit?: number[];
  peakSpeedMs?: number;
  verificationLevel?: VerificationLevel;
  telemetryPeaks?: ILapTelemetryPeaks;
  mechanicDiagnosis?: IMechanicDiagnosis | null;
}

/** Emitted on transition into terminal `COOKED BEYOND REPAIR` DNF state (03_SPEC §3 & 06_SPEC §2). */
export interface IVehicleCookedPayload {
  reason: CookedCause;
  vehicleId?: string;
  tick?: number;
  engineTempC?: number;
  frameIntegrity?: number;
  drivelineDamage?: number;
  fuelLiters?: number;
}

export interface ITrackGeometryData {
  trackSchema: ITrackSplineSchema;
  spline: TrackSpline;
  /** Flat road + kerb collision vertices (x, y, z triples) for Rapier trimesh */
  roadVertices: Float32Array;
  roadIndices: Uint32Array;
  /** Optional left/right guardrail wall trimesh for off-track containment */
  wallVertices?: Float32Array;
  wallIndices?: Uint32Array;
  /** Triangle surface lookup: 0 = tarmac, 1 = kerb, 2 = grass, 3 = gravel, 4 = dirt */
  triangleSurfaces?: Uint8Array;
  spawnPosition: Vec3;
  spawnRotation: Quat;
  /** Shared contract render-vs-collision handles populated by track-generator (v2) */
  collisionHandle?: ITrackCollisionHandle;
  renderHandle?: ITrackRenderHandle;
}

export interface IAuthUser {
  id: string;
  email: string;
  role: 'player' | 'admin';
  /** @deprecated Abolished in v2; retained only for untouched Worker auth/DB serialization. */
  credits: number;
  unlockAll: boolean;
}

export interface EngineEventMap {
  'mode:changed': { mode: VisualMode };
  'session:mode-changed': { mode: SessionMode };
  'camera:preset': { preset: CameraPreset };
  'sim:paused': { paused: boolean };
  'assists:changed': IDrivingAssistConfig;
  'controls:changed': { settings: ControlSettings };
  'lab:overlay-toggled': {
    wireframe: boolean;
    cgSphere: boolean;
    aeroVectors: boolean;
    hoodOpen?: boolean;
    pulledWheel?: boolean;
  };
  'lab:highlight-module': { module: PartModuleCategory | null };
  'lab:highlightModule': { module: PartModuleCategory | null };
  'lab:restoreOe': { chassisId?: string; build?: IVehicleBuildConfig };
  'lab:restore-oe': { chassisId?: string; build?: IVehicleBuildConfig };
  'car:build-updated': { build: IVehicleBuildConfig; compiled: ICompiledVehicle };
  'car:rebuilt': { compiled: ICompiledVehicle };
  'vehicle:reset': { position: Vec3; rotation: Quat };
  'vehicle:impact': IVehicleImpactPulse;
  'vehicle:cooked': IVehicleCookedPayload;
  'track:selected': { trackId: string; schema: ITrackSplineSchema };
  'track:built': { geometry: ITrackGeometryData };
  'lap:finished': ILapFinishedPayload;
  'lap:invalidated': ILapInvalidatedEvent;
  'sector:split': ISectorSplitPayload;
  'config:updated': { config: IGlobalBalanceConfig };
  'ai:toggled': { enabled: boolean };
  'webgl:context-lost': undefined;
  'webgl:context-restored': undefined;
  'auth:open-modal': undefined;
  'auth:changed': { user: IAuthUser | null };
  'sync:status': { syncing: boolean; lastSyncedAt: string | null; error: string | null };
  /** @deprecated Abolished in v2; retained as harmless alias while Wave 1B cleans legacy callers. */
  'economy:updated': { credits: number; ownedPartIds: string[] };
}

export interface ITypedEventBus {
  on<K extends keyof EngineEventMap>(
    event: K,
    handler: (payload: EngineEventMap[K]) => void
  ): () => void;
  once<K extends keyof EngineEventMap>(
    event: K,
    handler: (payload: EngineEventMap[K]) => void
  ): () => void;
  emit<K extends keyof EngineEventMap>(event: K, payload: EngineEventMap[K]): void;
  clear(): void;
}

export interface ILabOverlayOptions {
  wireframe: boolean;
  cgSphere: boolean;
  aeroVectors: boolean;
  highlightedModule: PartModuleCategory | null;
  /** Open-Hood Lab inspection toggle (`05_SPEC` §3). */
  hoodOpen?: boolean;
  /** Pulled-Wheel rotor/caliper/suspension Lab inspection toggle (`05_SPEC` §3). */
  pulledWheel?: boolean;
}

export interface IEngineContext {
  readonly events: ITypedEventBus;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer | null;
  readonly canvas: THREE.WebGLRenderer['domElement'] | null;

  getVisualMode(): VisualMode;
  setVisualMode(mode: VisualMode): void;
  getCameraPreset(): CameraPreset;
  setCameraPreset(preset: CameraPreset): void;
  getLabOverlayOptions(): ILabOverlayOptions;
  setLabOverlayOptions(partial: Partial<ILabOverlayOptions>): void;

  getBalanceConfig(): IGlobalBalanceConfig;
  setBalanceConfig(config: IGlobalBalanceConfig): void;

  getCompiledVehicle(): ICompiledVehicle;
  updateBuild(build: IVehicleBuildConfig): ICompiledVehicle;
  restoreOeBuild?(chassisId?: string): ICompiledVehicle;

  getActiveTrack(): ITrackSplineSchema;
  selectTrack(trackId: string): void;
  getTrackGeometry(): ITrackGeometryData | null;
  setTrackGeometry(geometry: ITrackGeometryData): void;

  getRuntimeState(): IVehicleRuntimeState;
  getVehicleSnapshot(vehicleId?: string): IVehicleStateSnapshot;
  getVehicleCollisionHandle(vehicleId?: string): IVehicleCollisionHandle;
  getVehicleRenderHandle(vehicleId?: string): IVehicleRenderHandle;
  getInputState(): IInputState;
  getFixedStepInputFrame(): IFixedStepInputFrame;
  getCurrentTick(): number;
  onFixedStep(
    listener: (
      tick: number,
      inputFrame: IFixedStepInputFrame,
      snapshot: IVehicleStateSnapshot
    ) => void
  ): () => void;
  getSessionMode(): SessionMode;
  setSessionMode(mode: SessionMode): void;
  setHardwareInput(source: 'keyboard' | 'touch', partial: Partial<IInputState>): void;

  setSimulationPaused(paused: boolean): void;
  isSimulationPaused(): boolean;
  setDrivingAssists(partial: Partial<IDrivingAssistConfig>): void;
  getDrivingAssists(): IDrivingAssistConfig;
  setKeyBindings(partial: Partial<IKeyBindings>): void;
  getKeyBindings(): IKeyBindings;
  getControlSettings?(): ControlSettings;
  setControlSettings?(patch: Partial<ControlSettings>): void;

  resetVehicleToStart(): void;
  setAiEnabled(enabled: boolean): void;
}

/**
 * Core Locked Plugin Contract
 */
export interface IModulusPlugin {
  readonly id: string;
  readonly version: string;
  readonly priority: number; // Execution order in 120Hz loop
  init(ctx: IEngineContext): Promise<void> | void;
  onBalanceConfigUpdated?(config: IGlobalBalanceConfig): void;
  onBuildCompiled?(vehicle: ICompiledVehicle): void;
  onPhysicsStep?(dt: number, state: IVehicleRuntimeState, input: IInputState): void;
  onRender?(alpha: number, state: IVehicleRuntimeState): void;
  dispose?(): void;
}
