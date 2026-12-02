import * as THREE from 'three';
import {
  DEFAULT_CONTROL_SETTINGS,
  type ShowDriverLimbsSetting,
} from '../../contracts/simulation';
import type {
  ICompiledVehicle,
  IEngineContext,
  ILabOverlayOptions,
  IModulusPlugin,
  IVehicleRuntimeState,
  PartModuleCategory,
} from '../../core/types';
import { getCameraPresetSafe, readVehicleSnapshot } from '../../ui/engineBridge';
import { getPlayerSettings } from '../../ui/settingsStore';
import {
  buildAssembledCar,
  type IAssembledCarRig,
  type IWheelTransformInput,
} from './buildCarGeometry';
import { buildLabOverlays, type ILabOverlaysRig } from './buildLabOverlays';
import { materialBank } from './materialBank';

export {
  COCKPIT_IK_CONSTANTS,
  computeShifterReachBlend,
  evaluateCockpitDriverPose,
  normalizePhase1DashArchetype,
  resolveShowDriverLimbs,
  solveTwoBoneArmIK,
  VISUAL_STEER_WHEEL_MAX_RAD,
  type ICockpitDriverPose,
  type ICockpitDriverPoseInput,
  type ICockpitRig,
  type ITwoBoneIKResult,
  type Phase1DashArchetype,
} from './buildCockpit';
export {
  MaterialBank,
  materialBank,
  mergeColoredGeometries,
  mergePlainGeometries,
} from './materialBank';

export const MAX_ACTIVE_DEBRIS = 3 as const;

const HIGHLIGHT_COLOR = new THREE.Color('#00F0FF');

interface IDebrisSlot {
  mesh: THREE.Mesh;
  active: boolean;
  ageS: number;
  maxAgeS: number;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
}

type DetachablePartKey = 'hood' | 'bumper' | 'wing' | 'diffuser' | 'exhaust';

function detectMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.innerHeight <= 520 ||
    window.innerWidth <= 920 ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
  );
}

function detectMobileLowTier(): boolean {
  if (!detectMobileViewport()) return false;
  if (typeof navigator === 'undefined') return true;
  const cores = navigator.hardwareConcurrency ?? 4;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  // Treat coarse-pointer mobile devices with <=4 logical cores or high-DPR constrained phones as Mobile Low tier
  return cores <= 6 || dpr <= 2.5;
}

class CarAssemblerController implements IModulusPlugin {
  public readonly id = 'car-assembler';
  public readonly version = '2.0.0';
  public readonly priority = 80;

  private ctx: IEngineContext | null = null;
  private compiled: ICompiledVehicle | null = null;
  private carRig: IAssembledCarRig | null = null;
  private overlaysRig: ILabOverlaysRig | null = null;
  private unsubs: Array<() => void> = [];

  // Pooled JS-ballistic debris (strictly <= 3 active meshes, zero Rapier bodies)
  private debrisPool: IDebrisSlot[] = [];
  private debrisCursor = 0;
  private detachedParts = new Set<DetachablePartKey>();

  // Control settings mirror
  private showDriverLimbsSetting: ShowDriverLimbsSetting = DEFAULT_CONTROL_SETTINGS.showDriverLimbs;

  // Reusable scratch objects (zero per-frame GC allocation)
  private readonly prevPos = new THREE.Vector3();
  private readonly currPos = new THREE.Vector3();
  private readonly interpPos = new THREE.Vector3();
  private readonly prevQuat = new THREE.Quaternion();
  private readonly currQuat = new THREE.Quaternion();
  private readonly interpQuat = new THREE.Quaternion();
  private readonly invCarQuat = new THREE.Quaternion();
  private readonly wheelWorldPrev = new THREE.Vector3();
  private readonly wheelWorldCurr = new THREE.Vector3();
  private readonly wheelLocal = new THREE.Vector3();
  private readonly worldSpawnTmp = new THREE.Vector3();
  private readonly wheelInputs: [
    IWheelTransformInput,
    IWheelTransformInput,
    IWheelTransformInput,
    IWheelTransformInput,
  ] = [
    { position: new THREE.Vector3(), steerRad: 0, camberRad: 0, spinRad: 0, brakeTempC: 60, pulledOutM: 0 },
    { position: new THREE.Vector3(), steerRad: 0, camberRad: 0, spinRad: 0, brakeTempC: 60, pulledOutM: 0 },
    { position: new THREE.Vector3(), steerRad: 0, camberRad: 0, spinRad: 0, brakeTempC: 60, pulledOutM: 0 },
    { position: new THREE.Vector3(), steerRad: 0, camberRad: 0, spinRad: 0, brakeTempC: 60, pulledOutM: 0 },
  ];

  private elapsedSec = 0;
  private lastRenderMs = 0;
  private hoodOpenLerp = 0;
  private pulledWheelLerp = 0;

  public init(ctx: IEngineContext): void {
    this.ctx = ctx;
    this.lastRenderMs = performance.now();
    this.syncControlSettings();
    this.initDebrisPool(ctx);
    this.rebuildVehicle(ctx.getCompiledVehicle());

    this.unsubs.push(
      ctx.events.on('lab:overlay-toggled', () => {
        this.syncLabOverlays();
      }),
      ctx.events.on('lab:highlight-module', () => {
        this.syncLabOverlays();
      }),
      ctx.events.on('lab:highlightModule', () => {
        this.syncLabOverlays();
      }),
      ctx.events.on('mode:changed', () => {
        this.resetSubpartsAndDebris();
        this.syncLabOverlays();
      }),
      ctx.events.on('vehicle:reset', () => {
        this.resetSubpartsAndDebris();
      }),
      ctx.events.on('controls:changed', ({ settings }) => {
        if (settings.showDriverLimbs !== undefined) {
          this.showDriverLimbsSetting = settings.showDriverLimbs;
        }
      })
    );
  }

  private syncControlSettings(): void {
    const cs = this.ctx?.getControlSettings?.();
    if (cs && cs.showDriverLimbs !== undefined) {
      this.showDriverLimbsSetting = cs.showDriverLimbs;
    }
  }

  private initDebrisPool(ctx: IEngineContext): void {
    const isMobile = detectMobileViewport();
    const debrisGeo = materialBank.getGeometry(
      'debris:panelGeo',
      () => new THREE.BoxGeometry(0.46, 0.04, 0.32)
    );
    const debrisMat = materialBank.getMaterial('debris:panelMat', () =>
      new THREE.MeshStandardMaterial({
        color: '#262C36',
        roughness: 0.52,
        metalness: 0.42,
        flatShading: true,
      })
    );

    this.debrisPool = [];
    for (let i = 0; i < MAX_ACTIVE_DEBRIS; i++) {
      const mesh = new THREE.Mesh(debrisGeo, debrisMat);
      mesh.name = `pooled_debris_${i}`;
      mesh.visible = false;
      mesh.castShadow = !isMobile; // strictly castShadow: false on mobile
      mesh.receiveShadow = false;
      ctx.scene.add(mesh);
      this.debrisPool.push({
        mesh,
        active: false,
        ageS: 0,
        maxAgeS: 3.5,
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
      });
    }
  }

  private spawnDebrisFromMesh(sourceMesh: THREE.Object3D, carVel: { x: number; y: number; z: number }): void {
    if (this.debrisPool.length === 0) return;
    const slot = this.debrisPool[this.debrisCursor];
    this.debrisCursor = (this.debrisCursor + 1) % MAX_ACTIVE_DEBRIS;

    sourceMesh.getWorldPosition(this.worldSpawnTmp);
    slot.mesh.position.copy(this.worldSpawnTmp);
    slot.mesh.rotation.set(0, 0, 0);
    slot.mesh.visible = true;
    slot.active = true;
    slot.ageS = 0;
    slot.vel.set(
      carVel.x * 0.65 + (this.debrisCursor - 1) * 2.2,
      Math.max(2.4, Math.abs(carVel.y) + 3.2),
      carVel.z * 0.65 + 1.5
    );
    slot.angVel.set(5.5, 4.2, -6.0);
  }

  private updateDebris(dt: number): void {
    for (let i = 0; i < this.debrisPool.length; i++) {
      const slot = this.debrisPool[i];
      if (!slot.active) continue;
      slot.ageS += dt;
      if (slot.ageS >= slot.maxAgeS) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }
      slot.vel.y -= 9.81 * dt;
      slot.mesh.position.addScaledVector(slot.vel, dt);
      slot.mesh.rotation.x += slot.angVel.x * dt;
      slot.mesh.rotation.y += slot.angVel.y * dt;
      slot.mesh.rotation.z += slot.angVel.z * dt;
      if (slot.mesh.position.y < 0.08) {
        slot.mesh.position.y = 0.08;
        slot.vel.y = Math.abs(slot.vel.y) * 0.35;
        slot.vel.x *= 0.72;
        slot.vel.z *= 0.72;
        slot.angVel.multiplyScalar(0.7);
      }
    }
  }

  private resetSubpartsAndDebris(): void {
    this.detachedParts.clear();
    for (const slot of this.debrisPool) {
      slot.active = false;
      slot.mesh.visible = false;
      slot.ageS = 0;
    }
    if (!this.carRig) return;
    this.carRig.hoodPivot.rotation.set(0, 0, 0);
    this.carRig.hoodMesh.visible = true;
    this.carRig.frontBumperMesh.visible = true;
    this.carRig.frontBumperMesh.position.set(0, 0, 0);
    this.carRig.frontBumperMesh.rotation.set(0, 0, 0);
    this.carRig.rearWingMesh.visible = this.carRig.hasRearWing;
    this.carRig.rearWingMesh.position.set(0, 0, 0);
    this.carRig.rearWingMesh.rotation.set(0, 0, 0);
    this.carRig.diffuserMesh.visible = this.carRig.hasDiffuser;
    this.carRig.diffuserMesh.position.set(0, 0, 0);
    this.carRig.diffuserMesh.rotation.set(0, 0, 0);
    this.carRig.exhaustMesh.visible = true;
    this.carRig.exhaustMesh.position.set(0, 0, 0);
    this.carRig.exhaustMesh.rotation.set(0, 0, 0);
  }

  public onBuildCompiled(vehicle: ICompiledVehicle): void {
    this.rebuildVehicle(vehicle);
  }

  private rebuildVehicle(vehicle: ICompiledVehicle): void {
    if (!this.ctx) return;
    this.compiled = vehicle;
    this.detachedParts.clear();

    if (this.overlaysRig && this.carRig) {
      this.carRig.root.remove(this.overlaysRig.group);
      this.overlaysRig.dispose();
      this.overlaysRig = null;
    }
    if (this.carRig) {
      this.ctx.scene.remove(this.carRig.root);
      this.carRig.dispose();
      this.carRig = null;
    }

    this.carRig = buildAssembledCar(vehicle, detectMobileViewport());
    this.overlaysRig = buildLabOverlays(vehicle);
    this.carRig.root.add(this.overlaysRig.group);
    this.ctx.scene.add(this.carRig.root);

    this.syncLabOverlays();
  }

  private syncLabOverlays(): void {
    if (!this.ctx || !this.carRig || !this.overlaysRig) return;
    const isLab = this.ctx.getVisualMode() === 'lab';
    const opts: ILabOverlayOptions = this.ctx.getLabOverlayOptions();

    this.overlaysRig.group.visible = isLab;
    this.overlaysRig.applyOptions(opts);

    if (isLab) {
      const showInternals = Boolean(opts.hoodOpen || opts.pulledWheel);
      this.carRig.internalsGroup.visible = showInternals;
    } else {
      this.carRig.internalsGroup.visible = false;
    }
  }

  private updateDamageSubparts(state: IVehicleRuntimeState): void {
    if (!this.carRig || !this.compiled) return;
    const frontDmg = state.damageZones?.[4] ?? 0;
    const rearDmg = state.damageZones?.[5] ?? 0;
    const drvDmg = state.damageZones?.[9] ?? 0;
    const speedFactor = Math.min(1, state.speedKph / 120);
    const flutter = Math.sin(this.elapsedSec * 28) * 0.08 * speedFactor;

    // 1. Hood flop / detach
    if (frontDmg >= 0.85 && !this.detachedParts.has('hood')) {
      this.detachedParts.add('hood');
      this.carRig.hoodMesh.visible = false;
      this.spawnDebrisFromMesh(this.carRig.hoodMesh, state.linearVelocityWorld);
    } else if (!this.detachedParts.has('hood')) {
      const isMidRear =
        this.compiled.build.chassis.drivetrain === 'MR' ||
        this.compiled.build.chassis.drivetrain === 'RR';
      const flopAngle =
        frontDmg >= 0.30 ? (frontDmg - 0.30) * 0.45 + Math.abs(flutter) * frontDmg : 0;
      this.carRig.hoodPivot.rotation.set(isMidRear ? flopAngle : -flopAngle, 0, flutter * frontDmg * 0.4);
    }

    // 2. Front bumper / splitter sag / detach
    if (frontDmg >= 0.85 && !this.detachedParts.has('bumper')) {
      this.detachedParts.add('bumper');
      this.carRig.frontBumperMesh.visible = false;
      this.spawnDebrisFromMesh(this.carRig.frontBumperMesh, state.linearVelocityWorld);
    } else if (!this.detachedParts.has('bumper')) {
      const sag = frontDmg >= 0.25 ? (frontDmg - 0.25) * 0.09 : 0;
      this.carRig.frontBumperMesh.position.set(0, -sag, 0);
      this.carRig.frontBumperMesh.rotation.set(sag * 1.4, 0, sag * 1.8);
    }

    // 3. Rear wing tilt / detach
    if (this.carRig.hasRearWing) {
      if (rearDmg >= 0.85 && !this.detachedParts.has('wing')) {
        this.detachedParts.add('wing');
        this.carRig.rearWingMesh.visible = false;
        this.spawnDebrisFromMesh(this.carRig.rearWingMesh, state.linearVelocityWorld);
      } else if (!this.detachedParts.has('wing')) {
        const tilt = rearDmg >= 0.30 ? (rearDmg - 0.30) * 0.22 : 0;
        this.carRig.rearWingMesh.rotation.set(-tilt, 0, tilt * 1.1);
      }
    }

    // 4. Diffuser sag / detach
    if (this.carRig.hasDiffuser) {
      if (rearDmg >= 0.85 && !this.detachedParts.has('diffuser')) {
        this.detachedParts.add('diffuser');
        this.carRig.diffuserMesh.visible = false;
        this.spawnDebrisFromMesh(this.carRig.diffuserMesh, state.linearVelocityWorld);
      } else if (!this.detachedParts.has('diffuser')) {
        const sag = rearDmg >= 0.30 ? (rearDmg - 0.30) * 0.08 : 0;
        this.carRig.diffuserMesh.position.set(0, -sag, 0);
      }
    }

    // 5. Exhaust droop / detach
    const exhDmg = Math.max(rearDmg, drvDmg * 0.9);
    if (exhDmg >= 0.90 && !this.detachedParts.has('exhaust')) {
      this.detachedParts.add('exhaust');
      this.carRig.exhaustMesh.visible = false;
      this.spawnDebrisFromMesh(this.carRig.exhaustMesh, state.linearVelocityWorld);
    } else if (!this.detachedParts.has('exhaust')) {
      const droop = exhDmg >= 0.35 ? (exhDmg - 0.35) * 0.10 : 0;
      this.carRig.exhaustMesh.position.set(0, -droop, 0);
      this.carRig.exhaustMesh.rotation.set(droop * 1.5, 0, droop);
    }
  }

  public onRender(alpha: number, state: IVehicleRuntimeState): void {
    if (!this.ctx || !this.carRig || !this.compiled) return;

    const nowMs = performance.now();
    const dt = Math.min(0.05, Math.max(0, (nowMs - this.lastRenderMs) / 1000));
    this.lastRenderMs = nowMs;
    this.elapsedSec += dt;

    const mode = this.ctx.getVisualMode();
    const rig = this.carRig;
    const compiled = this.compiled;

    if (mode === 'lab') {
      rig.exteriorGroup.visible = true;
      rig.wheelsGroup.visible = true;
      rig.cockpitExteriorGroup.visible = false;
      rig.cockpitRig.group.visible = false;

      const opts = this.ctx.getLabOverlayOptions();
      const targetHood = opts.hoodOpen ? 1 : 0;
      const targetPull = opts.pulledWheel ? 1 : 0;
      const labDamp = 1 - Math.exp(-dt * 10);
      this.hoodOpenLerp += (targetHood - this.hoodOpenLerp) * labDamp;
      this.pulledWheelLerp += (targetPull - this.pulledWheelLerp) * labDamp;

      // Open-Hood / Pulled-Wheel internals (16 DC in Lab when open, 12 DC when closed)
      rig.internalsGroup.visible = this.hoodOpenLerp > 0.02 || this.pulledWheelLerp > 0.02;
      const isMidRear =
        compiled.build.chassis.drivetrain === 'MR' ||
        compiled.build.chassis.drivetrain === 'RR';
      rig.hoodPivot.rotation.set(
        (isMidRear ? 0.68 : -0.68) * this.hoodOpenLerp,
        0,
        0
      );

      // Park cleanly at studio pedestal (0, 0, 0) resting tires on floor y = 0
      rig.root.position.set(0, 0, 0);
      rig.root.quaternion.identity();

      const avgRideMm =
        (compiled.build.suspension.rideHeightFrontMm + compiled.build.suspension.rideHeightRearMm) * 0.5;
      const rideDeltaM = (avgRideMm - 75) / 1000;
      const rakeAngleRad =
        ((compiled.build.suspension.rideHeightRearMm - compiled.build.suspension.rideHeightFrontMm) /
          1000) /
        Math.max(1.5, compiled.wheelbaseM);

      rig.bodyGroup.position.set(0, rideDeltaM, 0);
      rig.bodyGroup.rotation.set(rakeAngleRad, 0, 0);

      const camberF = (compiled.build.suspension.camberFrontDeg * Math.PI) / 180;
      const camberR = (compiled.build.suspension.camberRearDeg * Math.PI) / 180;
      const toeF = (compiled.build.suspension.toeFrontDeg * Math.PI) / 180;
      const toeR = (compiled.build.suspension.toeRearDeg * Math.PI) / 180;

      for (let i = 0; i < 4; i++) {
        const wp = compiled.wheelPositionsLocal[i];
        const isFront = i < 2;
        const isLeft = i === 0 || i === 2;
        const wi = this.wheelInputs[i];
        wi.position.set(wp.x, rig.wheelRadiiM[i], wp.z);
        wi.steerRad = isLeft ? -(isFront ? toeF : toeR) : isFront ? toeF : toeR;
        wi.camberRad = isFront ? camberF : camberR;
        wi.spinRad = 0;
        wi.brakeTempC = 60;
        wi.pulledOutM = i === 0 ? 0.55 * this.pulledWheelLerp : 0;
      }
      rig.updateWheels(this.wheelInputs);

      rig.taillightMaterial.emissiveIntensity = 0.85;
      this.overlaysRig?.updateAnimation(this.elapsedSec, opts.highlightedModule);
      this.applyModuleHighlight(opts.highlightedModule);
      this.publishDebugMetrics(false);
      return;
    }

    // === TRACK MODE ===
    this.applyModuleHighlight(null);
    rig.bodyGroup.position.set(0, 0, 0);
    rig.bodyGroup.rotation.set(0, 0, 0);
    rig.internalsGroup.visible = false; // Strictly culled when hood closed on track (12 DC!)

    // 1. Interpolate chassis transform (prev -> curr by alpha)
    this.prevPos.set(state.prevPosition.x, state.prevPosition.y, state.prevPosition.z);
    this.currPos.set(state.position.x, state.position.y, state.position.z);
    this.interpPos.lerpVectors(this.prevPos, this.currPos, alpha);

    this.prevQuat.set(
      state.prevRotation.x,
      state.prevRotation.y,
      state.prevRotation.z,
      state.prevRotation.w
    );
    this.currQuat.set(state.rotation.x, state.rotation.y, state.rotation.z, state.rotation.w);
    this.interpQuat.slerpQuaternions(this.prevQuat, this.currQuat, alpha);

    rig.root.position.copy(this.interpPos);
    rig.root.quaternion.copy(this.interpQuat);
    this.invCarQuat.copy(this.interpQuat).invert();

    // 2. Articulate 4 Instanced Wheels
    let totalBrakeTorque = 0;
    for (let i = 0; i < 4; i++) {
      const wState = state.wheels[i];
      const wp = compiled.wheelPositionsLocal[i];
      const radiusM = rig.wheelRadiiM[i];
      totalBrakeTorque += wState.brakeTorqueNm;

      this.wheelWorldPrev.set(
        wState.prevWorldPosition.x,
        wState.prevWorldPosition.y,
        wState.prevWorldPosition.z
      );
      this.wheelWorldCurr.set(
        wState.worldPosition.x,
        wState.worldPosition.y,
        wState.worldPosition.z
      );
      this.wheelLocal
        .lerpVectors(this.wheelWorldPrev, this.wheelWorldCurr, alpha)
        .sub(this.interpPos)
        .applyQuaternion(this.invCarQuat);

      const dx = this.wheelLocal.x - wp.x;
      const dz = this.wheelLocal.z - wp.z;
      let localHubY = radiusM + Math.max(-0.12, Math.min(0.14, wState.compressionM - 0.05));
      if (dx * dx + dz * dz < 1.2) {
        localHubY = Math.max(radiusM - 0.16, Math.min(radiusM + 0.18, this.wheelLocal.y));
      }

      const wi = this.wheelInputs[i];
      wi.position.set(wp.x, localHubY, wp.z);
      wi.steerRad = wState.steerAngleRad;
      wi.camberRad = wState.camberAngleRad;
      wi.spinRad = wState.rotationAngleRad;
      wi.brakeTempC = wState.brakeTempC;
      wi.pulledOutM = 0;
    }

    // 3. Damage-driven rigid subpart flop/detachment + pooled JS-ballistic debris
    this.updateDamageSubparts(state);
    this.updateDebris(dt);

    // 4. Live brakeLightOn emissive glow & Cockpit Cam exterior culling
    const snap = readVehicleSnapshot(this.ctx);
    const input = this.ctx.getInputState();
    const isBraking = snap.brakeLightOn || input.brake > 0.05 || totalBrakeTorque > 80;
    rig.taillightMaterial.emissiveIntensity = isBraking ? 3.6 : 0.80;

    const isCockpitCam = getCameraPresetSafe(this.ctx) === 'cockpit';
    if (isCockpitCam) {
      // Cull unseen exterior meshes down to 1 DC hood+mirrors group so total Cockpit Cam stays <= 68 DC
      rig.exteriorGroup.visible = false;
      rig.wheelsGroup.visible = false;
      rig.cockpitExteriorGroup.visible = true;
      rig.cockpitRig.group.visible = true;
      rig.cockpitRig.update(
        snap,
        getPlayerSettings(),
        this.showDriverLimbsSetting,
        detectMobileLowTier()
      );
    } else {
      rig.exteriorGroup.visible = true;
      rig.wheelsGroup.visible = true;
      rig.cockpitExteriorGroup.visible = false;
      rig.cockpitRig.group.visible = false;
      rig.updateWheels(this.wheelInputs);
    }

    this.publishDebugMetrics(isCockpitCam);
  }

  private publishDebugMetrics(isCockpitCam: boolean): void {
    if (typeof window === 'undefined' || !this.carRig) return;
    const activeDebris = this.debrisPool.reduce((acc, s) => acc + (s.active ? 1 : 0), 0);
    (window as unknown as Record<string, unknown>).__MODULUS_CAR_METRICS__ = {
      exteriorDrawCalls: this.carRig.getExteriorDrawCalls(),
      cockpitDrawCalls: isCockpitCam ? this.carRig.cockpitRig.getVisibleDrawCalls() : 0,
      totalCarDrawCalls:
        this.carRig.getExteriorDrawCalls() +
        (isCockpitCam ? this.carRig.cockpitRig.getVisibleDrawCalls() : 0),
      lcdRedrawCount: this.carRig.cockpitRig.getLcdRedrawCount(),
      lcdMeasuredHz: this.carRig.cockpitRig.getMeasuredLcdHz(),
      activeDebrisCount: activeDebris,
      materialBank: materialBank.getStats(),
      hasBrakeFitmentClash: this.carRig.hasBrakeFitmentClash,
    };
  }

  private applyModuleHighlight(activeModule: PartModuleCategory | null): void {
    if (!this.carRig) return;
    const pulse = 0.28 + 0.32 * (0.5 + 0.5 * Math.sin(this.elapsedSec * 6.5));
    const cats = Object.keys(this.carRig.moduleMaterials) as PartModuleCategory[];
    for (const cat of cats) {
      const mats = this.carRig.moduleMaterials[cat];
      const isHighlighted = activeModule === cat;
      for (const mat of mats) {
        if (isHighlighted) {
          mat.emissive.copy(HIGHLIGHT_COLOR);
          mat.emissiveIntensity = pulse;
        } else {
          mat.emissive.setHex((mat.userData.baseEmissiveHex as number) ?? 0x000000);
          mat.emissiveIntensity = (mat.userData.baseEmissiveIntensity as number) ?? 0;
        }
      }
    }
  }

  public dispose(): void {
    for (const unsub of this.unsubs) {
      unsub();
    }
    this.unsubs = [];

    if (this.ctx) {
      for (const slot of this.debrisPool) {
        this.ctx.scene.remove(slot.mesh);
      }
    }
    this.debrisPool = [];
    this.detachedParts.clear();

    if (this.overlaysRig && this.carRig) {
      this.carRig.root.remove(this.overlaysRig.group);
      this.overlaysRig.dispose();
      this.overlaysRig = null;
    }
    if (this.carRig && this.ctx) {
      this.ctx.scene.remove(this.carRig.root);
      this.carRig.dispose();
      this.carRig = null;
    }
    this.compiled = null;
    this.ctx = null;
  }
}

export const carAssemblerPlugin: IModulusPlugin = new CarAssemblerController();
