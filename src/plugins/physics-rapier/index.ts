import RAPIER from '@dimforge/rapier3d-compat';
import {
  DAMAGE_NORMAL_IMPULSE_MIN_NS,
  surfaceCodeToType as contractSurfaceCodeToType,
  type IVehicleImpactPulse,
} from '../../contracts/simulation';
import {
  DEFAULT_BALANCE_CONFIG,
  type ICompiledVehicle,
  type IEngineContext,
  type IGlobalBalanceConfig,
  type IInputState,
  type IModulusPlugin,
  type ITrackGeometryData,
  type IVehicleRuntimeState,
  type Quat,
  type SurfaceType,
  type Vec3,
} from '../../core/types';
import {
  applyNormalImpulseDamage,
  projectHullContactToDamageZone,
  resetVehicleDamageState,
  syncDamageBandAndCookedState,
} from './damageModel';

export * from './damageModel';

let rapierInitPromise: Promise<void> | null = null;

function ensureRapierInitialized(): Promise<void> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init();
  }
  return rapierInitPromise;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function isFiniteVec3(v: Vec3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function computeBasisFromQuat(q: Quat): {
  left: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
} {
  const { x, y, z, w } = q;
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;

  // Local +X = Left, Local +Y = Up, Local +Z = Forward (Right-Handed)
  const left: Vec3 = {
    x: 1 - 2 * (yy + zz),
    y: 2 * (xy + wz),
    z: 2 * (xz - wy),
  };
  const up: Vec3 = {
    x: 2 * (xy - wz),
    y: 1 - 2 * (xx + zz),
    z: 2 * (yz + wx),
  };
  const forward: Vec3 = {
    x: 2 * (xz + wy),
    y: 2 * (yz - wx),
    z: 1 - 2 * (xx + yy),
  };
  const right: Vec3 = {
    x: -left.x,
    y: -left.y,
    z: -left.z,
  };

  return { left, right, up, forward };
}

function localToWorldInto(state: IVehicleRuntimeState, lxIn: number, lyIn: number, lzIn: number, out: Vec3): void {
  const lx = -state.rightWorld.x;
  const ly = -state.rightWorld.y;
  const lz = -state.rightWorld.z;
  out.x = state.position.x + lx * lxIn + state.upWorld.x * lyIn + state.forwardWorld.x * lzIn;
  out.y = state.position.y + ly * lxIn + state.upWorld.y * lyIn + state.forwardWorld.y * lzIn;
  out.z = state.position.z + lz * lxIn + state.upWorld.z * lyIn + state.forwardWorld.z * lzIn;
}

function surfaceCodeToType(code: number): SurfaceType {
  return contractSurfaceCodeToType(code);
}

const FIXED_DEFAULT_DT = 1 / 120;
const NOMINAL_RIDE_REST_M = 0.295; // 0.22 + 75mm nominal ride height matching chassis.json y=0 ground frame
const DROOP_TRAVEL_M = 0.065;
const BUMP_TRAVEL_M = 0.085;

export class PhysicsRapierPlugin implements IModulusPlugin {
  public readonly id = 'physics-rapier';
  public readonly version = '2.1.0';
  public readonly priority = 75;

  private ctx: IEngineContext | null = null;
  private vehicle: ICompiledVehicle | null = null;
  private balanceConfig: IGlobalBalanceConfig = DEFAULT_BALANCE_CONFIG;

  private world: RAPIER.World | null = null;
  private chassisBody: RAPIER.RigidBody | null = null;
  private chassisCollider: RAPIER.Collider | null = null;
  private fallbackGroundCollider: RAPIER.Collider | null = null;
  private roadCollider: RAPIER.Collider | null = null;
  private wallCollider: RAPIER.Collider | null = null;

  private roadColliderHandle: number | null = null;
  private wallColliderHandle: number | null = null;
  private triangleSurfaces: Uint8Array | null = null;
  private roadTriangleCount = 0;

  // Pooled 4 wheel RAPIER.Ray instances + scratch vectors (zero per-tick GC)
  private wheelRays: [RAPIER.Ray, RAPIER.Ray, RAPIER.Ray, RAPIER.Ray] | null = null;
  private scratchComWorld: Vec3 = { x: 0, y: 0, z: 0 };
  private scratchRayOrigin: Vec3 = { x: 0, y: 0, z: 0 };
  private rayFilterPredicate: ((col: RAPIER.Collider) => boolean) | undefined = undefined;

  private appliedMassKg = 0;
  private appliedInertiaBias = 1.0;
  private vehicleCompiledInertiaBias = 1.0;
  private prevLinvel: Vec3 = { x: 0, y: 0, z: 0 };
  private expectedDeltaV: Vec3 = { x: 0, y: 0, z: 0 };
  private impactSeq = 0;
  private scrapeAudioCooldownS = 0;
  private prevWheelCompression: [number, number, number, number] = [0, 0, 0, 0];
  private prevWheelGrounded: [boolean, boolean, boolean, boolean] = [false, false, false, false];

  private unsubTrackBuilt: (() => void) | null = null;
  private unsubReset: (() => void) | null = null;

  public async init(ctx: IEngineContext): Promise<void> {
    this.ctx = ctx;
    this.vehicle = ctx.getCompiledVehicle();
    this.balanceConfig = ctx.getBalanceConfig();
    this.vehicleCompiledInertiaBias = this.balanceConfig.physics_bias.weight_inertia_mult;

    await ensureRapierInitialized();

    // Allocate the 4 pooled wheel rays once (zero per-tick allocation in castWheelRays)
    this.wheelRays = [
      new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }),
      new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }),
      new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }),
      new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }),
    ];

    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DEFAULT_DT;
    this.world.numSolverIterations = 6;

    // Fallback flat ground at y = 0 until track-generator emits track:built
    this.createFallbackGround(0);

    // Create dynamic chassis rigid body + single upper-body collider (0 child colliders)
    this.createChassisBody(ctx.getRuntimeState(), this.vehicle);

    // If track geometry was already built before physics-rapier initialized, build trimesh now
    const existingTrack = ctx.getTrackGeometry();
    if (existingTrack) {
      this.rebuildTrackColliders(existingTrack);
    }

    this.unsubTrackBuilt = ctx.events.on('track:built', ({ geometry }) => {
      this.rebuildTrackColliders(geometry);
    });

    this.unsubReset = ctx.events.on('vehicle:reset', ({ position, rotation }) => {
      this.resetBody(position, rotation);
    });
  }

  private createFallbackGround(surfaceY: number): void {
    if (!this.world) return;
    if (this.fallbackGroundCollider) {
      this.world.removeCollider(this.fallbackGroundCollider, false);
      this.fallbackGroundCollider = null;
    }
    const halfThick = 0.5;
    const desc = RAPIER.ColliderDesc.cuboid(12000, halfThick, 12000)
      .setTranslation(0, surfaceY - halfThick, 0)
      .setFriction(0.35)
      .setRestitution(0.05);
    this.fallbackGroundCollider = this.world.createCollider(desc);
  }

  private createChassisBody(state: IVehicleRuntimeState, vehicle: ICompiledVehicle): void {
    if (!this.world) return;

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(state.position.x, state.position.y, state.position.z)
      .setRotation(state.rotation)
      .setCanSleep(false)
      .setCcdEnabled(true)
      .setLinearDamping(0.0)
      .setAngularDamping(0.16);

    this.chassisBody = this.world.createRigidBody(bodyDesc);

    const hull = vehicle.collisionHull;
    const colDesc = RAPIER.ColliderDesc.cuboid(hull.halfExtents.x, hull.halfExtents.y, hull.halfExtents.z)
      .setTranslation(hull.localOffset.x, hull.localOffset.y, hull.localOffset.z)
      .setDensity(0) // Explicit mass & inertia tensor controlled via setAdditionalMassProperties
      .setFriction(hull.friction)
      .setRestitution(hull.restitution);

    this.chassisCollider = this.world.createCollider(colDesc, this.chassisBody);
    this.applyMassAndColliderDimensions(vehicle, state.fuelLiters, this.balanceConfig.physics_bias.weight_inertia_mult);
  }

  private applyMassAndColliderDimensions(
    vehicle: ICompiledVehicle,
    fuelLiters: number,
    inertiaBias: number
  ): void {
    if (!this.chassisBody) return;

    const liveMassKg = Math.max(550, vehicle.dryMassKg + Math.max(0, fuelLiters) * 0.75);
    const compiledBias = Math.max(0.25, this.vehicleCompiledInertiaBias);
    const biasScale = inertiaBias / compiledBias;

    // Principal axes in MODULUS local frame: X = Left (Pitch), Y = Up (Yaw), Z = Forward (Roll)
    const pitchI = Math.max(250, vehicle.pitchInertiaKgM2 * biasScale);
    const yawI = Math.max(300, vehicle.yawInertiaKgM2 * biasScale);
    const rollI = Math.max(120, vehicle.rollInertiaKgM2 * biasScale);

    const cg = vehicle.cgPositionLocal;
    this.chassisBody.setAdditionalMassProperties(
      liveMassKg,
      { x: cg.x, y: cg.y, z: cg.z },
      { x: pitchI, y: yawI, z: rollI },
      { x: 0, y: 0, z: 0, w: 1 },
      true
    );

    if (this.chassisCollider) {
      const hull = vehicle.collisionHull;
      this.chassisCollider.setHalfExtents({
        x: hull.halfExtents.x,
        y: hull.halfExtents.y,
        z: hull.halfExtents.z,
      });
      // Sync localOffset wrt parent rigid body on every chassis/build swap (03_SPEC §2)
      this.chassisCollider.setTranslationWrtParent({
        x: hull.localOffset.x,
        y: hull.localOffset.y,
        z: hull.localOffset.z,
      });
      this.chassisCollider.setFriction(hull.friction);
      this.chassisCollider.setRestitution(hull.restitution);
      this.world?.propagateModifiedBodyPositionsToColliders();
    }

    this.appliedMassKg = liveMassKg;
    this.appliedInertiaBias = inertiaBias;
  }

  private rebuildTrackColliders(geometry: ITrackGeometryData): void {
    if (!this.world) return;

    if (this.roadCollider) {
      this.world.removeCollider(this.roadCollider, false);
      this.roadCollider = null;
      this.roadColliderHandle = null;
    }
    if (this.wallCollider) {
      this.world.removeCollider(this.wallCollider, false);
      this.wallCollider = null;
      this.wallColliderHandle = null;
    }
    this.rayFilterPredicate = undefined;

    this.triangleSurfaces = geometry.triangleSurfaces ?? null;
    this.roadTriangleCount = Math.floor(geometry.roadIndices.length / 3);

    if (geometry.roadVertices.length >= 9 && geometry.roadIndices.length >= 3) {
      const roadDesc = RAPIER.ColliderDesc.trimesh(geometry.roadVertices, geometry.roadIndices)
        .setFriction(0.22)
        .setRestitution(0.05);
      this.roadCollider = this.world.createCollider(roadDesc);
      this.roadColliderHandle = this.roadCollider.handle;

      // Move fallback ground far below track as a deep safety catch-net
      this.createFallbackGround(-45);
    }

    if (
      geometry.wallVertices &&
      geometry.wallIndices &&
      geometry.wallVertices.length >= 9 &&
      geometry.wallIndices.length >= 3
    ) {
      // 04_SPEC §1: Welded continuous barriers (friction: 0.08, restitution: 0.12)
      const wallDesc = RAPIER.ColliderDesc.trimesh(geometry.wallVertices, geometry.wallIndices)
        .setFriction(0.08)
        .setRestitution(0.12);
      this.wallCollider = this.world.createCollider(wallDesc);
      this.wallColliderHandle = this.wallCollider.handle;
      const wallHandle = this.wallColliderHandle;
      this.rayFilterPredicate = (col: RAPIER.Collider) => col.handle !== wallHandle;
    }

    this.world.updateSceneQueries();
  }

  private resetBody(position: Vec3, rotation: Quat): void {
    if (!this.world || !this.chassisBody) return;

    this.chassisBody.setTranslation({ x: position.x, y: position.y, z: position.z }, true);
    this.chassisBody.setRotation({ x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w }, true);
    this.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.chassisBody.resetForces(true);
    this.chassisBody.resetTorques(true);

    this.prevLinvel.x = 0;
    this.prevLinvel.y = 0;
    this.prevLinvel.z = 0;
    this.expectedDeltaV.x = 0;
    this.expectedDeltaV.y = 0;
    this.expectedDeltaV.z = 0;
    this.scrapeAudioCooldownS = 0;
    this.prevWheelCompression = [0, 0, 0, 0];
    this.prevWheelGrounded = [false, false, false, false];

    this.world.propagateModifiedBodyPositionsToColliders();
    this.world.updateSceneQueries();

    const state = this.ctx?.getRuntimeState();
    const vehicle = this.vehicle ?? this.ctx?.getCompiledVehicle();
    if (state && vehicle) {
      resetVehicleDamageState(state, vehicle);
      state.rackAngleRad = 0;
      state.verticalG = 0;
      this.applyMassAndColliderDimensions(vehicle, state.fuelLiters, this.balanceConfig.physics_bias.weight_inertia_mult);
      this.syncChassisTransformToState(state, vehicle, FIXED_DEFAULT_DT, true);
      this.castWheelRays(state, vehicle, FIXED_DEFAULT_DT, true);
    }
  }

  public onBalanceConfigUpdated(config: IGlobalBalanceConfig): void {
    const prevBias = this.balanceConfig.physics_bias.weight_inertia_mult;
    this.balanceConfig = config;
    const nextBias = config.physics_bias.weight_inertia_mult;

    if (Math.abs(nextBias - prevBias) > 1e-5 && this.vehicle && this.ctx) {
      this.applyMassAndColliderDimensions(this.vehicle, this.ctx.getRuntimeState().fuelLiters, nextBias);
    }
  }

  public onBuildCompiled(vehicle: ICompiledVehicle): void {
    this.vehicle = vehicle;
    this.vehicleCompiledInertiaBias = this.balanceConfig.physics_bias.weight_inertia_mult;
    const fuelL = this.ctx?.getRuntimeState().fuelLiters ?? vehicle.build.fuelAndCooling.fuelLoadL;
    this.applyMassAndColliderDimensions(vehicle, fuelL, this.balanceConfig.physics_bias.weight_inertia_mult);
  }

  public onPhysicsStep(dt: number, state: IVehicleRuntimeState, _input: IInputState): void {
    const world = this.world;
    const body = this.chassisBody;
    const vehicle = this.vehicle ?? this.ctx?.getCompiledVehicle();
    if (!world || !body || !vehicle) return;

    // 1. Preserve previous transforms for render alpha interpolation
    state.prevPosition.x = state.position.x;
    state.prevPosition.y = state.position.y;
    state.prevPosition.z = state.position.z;
    state.prevRotation.x = state.rotation.x;
    state.prevRotation.y = state.rotation.y;
    state.prevRotation.z = state.rotation.z;
    state.prevRotation.w = state.rotation.w;

    for (let i = 0; i < 4; i++) {
      const w = state.wheels[i];
      w.prevWorldPosition.x = w.worldPosition.x;
      w.prevWorldPosition.y = w.worldPosition.y;
      w.prevWorldPosition.z = w.worldPosition.z;
    }

    // 2. Periodically update live body mass as fuel burns off
    const liveMassKg = Math.max(550, vehicle.dryMassKg + Math.max(0, state.fuelLiters) * 0.75);
    if (
      Math.abs(liveMassKg - this.appliedMassKg) > 0.35 ||
      Math.abs(this.balanceConfig.physics_bias.weight_inertia_mult - this.appliedInertiaBias) > 1e-4
    ) {
      this.applyMassAndColliderDimensions(
        vehicle,
        state.fuelLiters,
        this.balanceConfig.physics_bias.weight_inertia_mult
      );
    }

    // 3. Apply accumulated forces, torques, and point forces to Rapier RigidBody
    body.resetForces(true);
    body.resetTorques(true);

    let sumFx = 0;
    let sumFy = -9.81 * liveMassKg;
    let sumFz = 0;

    const fAcc = state.forceAccumulatorWorld;
    if (isFiniteVec3(fAcc) && (fAcc.x !== 0 || fAcc.y !== 0 || fAcc.z !== 0)) {
      body.addForce({ x: fAcc.x, y: fAcc.y, z: fAcc.z }, true);
      sumFx += fAcc.x;
      sumFy += fAcc.y;
      sumFz += fAcc.z;
    }

    const tAcc = state.torqueAccumulatorWorld;
    if (isFiniteVec3(tAcc) && (tAcc.x !== 0 || tAcc.y !== 0 || tAcc.z !== 0)) {
      body.addTorque({ x: tAcc.x, y: tAcc.y, z: tAcc.z }, true);
    }

    const pointForces = state.pointForces;
    for (let i = 0; i < pointForces.length; i++) {
      const pf = pointForces[i];
      if (isFiniteVec3(pf.forceWorld) && isFiniteVec3(pf.pointWorld)) {
        body.addForceAtPoint(
          { x: pf.forceWorld.x, y: pf.forceWorld.y, z: pf.forceWorld.z },
          { x: pf.pointWorld.x, y: pf.pointWorld.y, z: pf.pointWorld.z },
          true
        );
        sumFx += pf.forceWorld.x;
        sumFy += pf.forceWorld.y;
        sumFz += pf.forceWorld.z;
      }
    }

    const invMass = 1 / Math.max(550, liveMassKg);
    this.expectedDeltaV.x = sumFx * invMass * dt;
    this.expectedDeltaV.y = sumFy * invMass * dt;
    this.expectedDeltaV.z = sumFz * invMass * dt;

    // Clear accumulators for the next tick
    fAcc.x = 0;
    fAcc.y = 0;
    fAcc.z = 0;
    tAcc.x = 0;
    tAcc.y = 0;
    tAcc.z = 0;
    pointForces.length = 0;

    // 4. Advance Rapier3D physics simulation step
    world.timestep = dt;
    world.step();

    // 5. Read back rigid-body kinematics, single-hull contact projection, net verticalG & G-forces
    this.syncChassisTransformToState(state, vehicle, dt, false);

    // 6. Cast 4 pooled downward wheel rays (filtering out chassis body & guardrail walls)
    this.castWheelRays(state, vehicle, dt, false);
  }

  private syncChassisTransformToState(
    state: IVehicleRuntimeState,
    vehicle: ICompiledVehicle,
    dt: number,
    isReset: boolean
  ): void {
    const body = this.chassisBody;
    const world = this.world;
    if (!body || !world) return;

    const pos = body.translation();
    const rot = body.rotation();
    let linvel = body.linvel();
    let angvel = body.angvel();

    // Numerical stability clamp against freak high-energy collision impulses
    const speedSq = linvel.x * linvel.x + linvel.y * linvel.y + linvel.z * linvel.z;
    if (speedSq > 165 * 165) {
      const scale = 165 / Math.sqrt(speedSq);
      linvel = { x: linvel.x * scale, y: linvel.y * scale, z: linvel.z * scale };
      body.setLinvel(linvel, true);
    }
    const angSq = angvel.x * angvel.x + angvel.y * angvel.y + angvel.z * angvel.z;
    if (angSq > 18 * 18) {
      const scale = 18 / Math.sqrt(angSq);
      angvel = { x: angvel.x * scale, y: angvel.y * scale, z: angvel.z * scale };
      body.setAngvel(angvel, true);
    }

    state.position.x = pos.x;
    state.position.y = pos.y;
    state.position.z = pos.z;

    state.rotation.x = rot.x;
    state.rotation.y = rot.y;
    state.rotation.z = rot.z;
    state.rotation.w = rot.w;

    state.linearVelocityWorld.x = linvel.x;
    state.linearVelocityWorld.y = linvel.y;
    state.linearVelocityWorld.z = linvel.z;

    state.angularVelocityWorld.x = angvel.x;
    state.angularVelocityWorld.y = angvel.y;
    state.angularVelocityWorld.z = angvel.z;

    const basis = computeBasisFromQuat(state.rotation);
    state.forwardWorld.x = basis.forward.x;
    state.forwardWorld.y = basis.forward.y;
    state.forwardWorld.z = basis.forward.z;
    state.upWorld.x = basis.up.x;
    state.upWorld.y = basis.up.y;
    state.upWorld.z = basis.up.z;
    state.rightWorld.x = basis.right.x;
    state.rightWorld.y = basis.right.y;
    state.rightWorld.z = basis.right.z;

    // Local velocity: x = lateral (+right), y = vertical (+up), z = longitudinal (+forward)
    state.localVelocity.x = dot(state.linearVelocityWorld, state.rightWorld);
    state.localVelocity.y = dot(state.linearVelocityWorld, state.upWorld);
    state.localVelocity.z = dot(state.linearVelocityWorld, state.forwardWorld);

    state.speedMs = Math.hypot(linvel.x, linvel.y, linvel.z);
    state.forwardSpeedMs = state.localVelocity.z;
    state.speedKph = state.speedMs * 3.6;
    state.yawRateRadS = dot(state.angularVelocityWorld, state.upWorld);
    state.bodySlipAngleRad =
      Math.abs(state.localVelocity.z) > 1.0
        ? Math.atan2(state.localVelocity.x, Math.abs(state.localVelocity.z))
        : 0;

    if (isReset) {
      state.longitudinalG = 0;
      state.lateralG = 0;
      state.verticalG = 0;
      this.prevLinvel.x = linvel.x;
      this.prevLinvel.y = linvel.y;
      this.prevLinvel.z = linvel.z;
      return;
    }

    // ------------------------------------------------------------------
    // Single-Hull Contact-Point Projection & Normal-Impulse Wall-Scrape Filter (03_SPEC §3)
    // ------------------------------------------------------------------
    if (this.scrapeAudioCooldownS > 0) {
      this.scrapeAudioCooldownS = Math.max(0, this.scrapeAudioCooldownS - dt);
    }

    const unexpectedDv: Vec3 = {
      x: linvel.x - this.prevLinvel.x - this.expectedDeltaV.x,
      y: linvel.y - this.prevLinvel.y - this.expectedDeltaV.y,
      z: linvel.z - this.prevLinvel.z - this.expectedDeltaV.z,
    };

    const massKg = Math.max(550, this.appliedMassKg);
    const hull = vehicle.collisionHull;
    const simTimeS = state.simTimeMs * 0.001;

    let hasManifold = false;
    let manifoldNormalImpulseNs = 0;
    let weightSum = 0;
    let avgPtX = 0;
    let avgPtY = 0;
    let avgPtZ = 0;
    let avgNormX = 0;
    let avgNormY = 0;
    let avgNormZ = 0;

    const chassisCol = this.chassisCollider;
    if (chassisCol) {
      world.contactPairsWith(chassisCol, (otherCollider) => {
        if (otherCollider.isSensor()) return;
        world.contactPair(chassisCol, otherCollider, (manifold, flipped) => {
          const nContacts = manifold.numContacts();
          if (nContacts <= 0) return;

          const n = manifold.normal();
          const nSign = flipped ? -1 : 1;
          const nx = n.x * nSign;
          const ny = n.y * nSign;
          const nz = n.z * nSign;

          for (let c = 0; c < nContacts; c++) {
            const jn = Math.max(0, manifold.contactImpulse(c));
            const localPt = flipped ? manifold.localContactPoint2(c) : manifold.localContactPoint1(c);
            hasManifold = true;
            manifoldNormalImpulseNs += jn;
            const w = jn > 1e-3 ? jn : 1.0;
            if (localPt) {
              avgPtX += (localPt.x + hull.localOffset.x) * w;
              avgPtY += (localPt.y + hull.localOffset.y) * w;
              avgPtZ += (localPt.z + hull.localOffset.z) * w;
            }
            avgNormX += nx * w;
            avgNormY += ny * w;
            avgNormZ += nz * w;
            weightSum += w;
          }
        });
      });
    }

    let resolvedNormalImpulseNs = 0;
    let contactLocalPoint: Vec3 | null = null;
    let localDirection: Vec3 | null = null;

    if (hasManifold && weightSum > 0) {
      const invW = 1 / weightSum;
      contactLocalPoint = {
        x: avgPtX * invW,
        y: avgPtY * invW,
        z: avgPtZ * invW,
      };
      const nLen = Math.hypot(avgNormX, avgNormY, avgNormZ);
      const worldNormal: Vec3 =
        nLen > 1e-4
          ? { x: avgNormX / nLen, y: avgNormY / nLen, z: avgNormZ / nLen }
          : { x: 0, y: 1, z: 0 };

      // Strict normal-impulse projection: tangential wall-scrape friction is orthogonal to worldNormal -> 0
      const dvNormalProjNs = Math.abs(dot(unexpectedDv, worldNormal)) * massKg;
      resolvedNormalImpulseNs = Math.max(manifoldNormalImpulseNs, dvNormalProjNs);

      const dvMag = Math.hypot(unexpectedDv.x, unexpectedDv.y, unexpectedDv.z);
      if (dvMag > 1e-4) {
        const invDv = 1 / dvMag;
        const worldDir: Vec3 = {
          x: unexpectedDv.x * invDv,
          y: unexpectedDv.y * invDv,
          z: unexpectedDv.z * invDv,
        };
        localDirection = {
          x: -dot(worldDir, state.rightWorld),
          y: dot(worldDir, state.upWorld),
          z: dot(worldDir, state.forwardWorld),
        };
      } else {
        localDirection = {
          x: -dot(worldNormal, state.rightWorld),
          y: dot(worldNormal, state.upWorld),
          z: dot(worldNormal, state.forwardWorld),
        };
      }
    } else {
      // CCD single-step bounce fallback (when body separates before end of step)
      const horizImpactDv = Math.hypot(unexpectedDv.x, unexpectedDv.z);
      const horizImpulseNs = horizImpactDv * massKg;
      if (horizImpulseNs > DAMAGE_NORMAL_IMPULSE_MIN_NS) {
        const dvMag = Math.hypot(unexpectedDv.x, unexpectedDv.y, unexpectedDv.z);
        const invDv = 1 / Math.max(1e-4, dvMag);
        const worldDir: Vec3 = {
          x: unexpectedDv.x * invDv,
          y: unexpectedDv.y * invDv,
          z: unexpectedDv.z * invDv,
        };
        localDirection = {
          x: -dot(worldDir, state.rightWorld),
          y: dot(worldDir, state.upWorld),
          z: dot(worldDir, state.forwardWorld),
        };
        // Project impulse direction back onto the single hull surface
        contactLocalPoint = {
          x: -localDirection.x * hull.halfExtents.x,
          y: hull.localOffset.y,
          z: -localDirection.z * hull.halfExtents.z,
        };
        resolvedNormalImpulseNs = horizImpulseNs;
      }
    }

    if (contactLocalPoint && localDirection && resolvedNormalImpulseNs > DAMAGE_NORMAL_IMPULSE_MIN_NS) {
      const dmgResult = applyNormalImpulseDamage(
        state,
        contactLocalPoint,
        resolvedNormalImpulseNs,
        hull.halfExtents,
        simTimeS,
        this.balanceConfig.physics_bias.impact_damage_mult,
        vehicle,
        this.ctx?.events,
        localDirection
      );

      if (dmgResult.applied) {
        this.impactSeq++;
        // Guarantee real structural impacts (>3500 N·s) report >= 0.25 intensity for wall_skip & FX
        const pulseIntensity = clamp(
          0.25 + ((resolvedNormalImpulseNs - DAMAGE_NORMAL_IMPULSE_MIN_NS) / 20000) * 0.75,
          0.25,
          1.0
        );
        const pulse: IVehicleImpactPulse = {
          seq: this.impactSeq,
          tick: state.simTick,
          intensity01: pulseIntensity,
          impulseNs: Math.round(resolvedNormalImpulseNs),
          localDirection,
          zone: dmgResult.zone,
        };
        state.lastImpact = pulse;
        this.ctx?.events.emit('vehicle:impact', pulse);
      }
    } else if (
      contactLocalPoint &&
      localDirection &&
      resolvedNormalImpulseNs > 1500 &&
      this.scrapeAudioCooldownS <= 0
    ) {
      // Minor wall touch (< 3500 N·s): zero structural damage (wall-scrape filter), soft audio cue only
      const projected = projectHullContactToDamageZone(contactLocalPoint, hull.halfExtents, localDirection);
      this.impactSeq++;
      this.scrapeAudioCooldownS = 0.22;
      const pulse: IVehicleImpactPulse = {
        seq: this.impactSeq,
        tick: state.simTick,
        intensity01: clamp((resolvedNormalImpulseNs - 1500) / 12000, 0.05, 0.18),
        impulseNs: Math.round(resolvedNormalImpulseNs),
        localDirection,
        zone: projected.zone,
      };
      state.lastImpact = pulse;
      this.ctx?.events.emit('vehicle:impact', pulse);
    }

    // Keep damageSeverity synced every tick
    syncDamageBandAndCookedState(state, vehicle, this.ctx?.events);

    // ------------------------------------------------------------------
    // Kinematics G-Forces (verticalG = NET vertical G excluding 1g static gravity)
    // ------------------------------------------------------------------
    const invDt = dt > 1e-6 ? 1 / dt : 120;
    const accelWorld: Vec3 = {
      x: (linvel.x - this.prevLinvel.x) * invDt,
      y: (linvel.y - this.prevLinvel.y) * invDt,
      z: (linvel.z - this.prevLinvel.z) * invDt,
    };

    const rawLongG = clamp(dot(accelWorld, state.forwardWorld) / 9.81, -4.5, 4.5);
    const rawLatG = clamp(dot(accelWorld, state.rightWorld) / 9.81, -4.5, 4.5);
    // accelWorld is purely dv/dt (0 at rest on flat ground), so dot(accelWorld, upWorld)/9.81
    // is strictly NET vertical G excluding static 1g gravity (07_SPEC §1).
    const rawVertG = clamp(dot(accelWorld, state.upWorld) / 9.81, -4.5, 4.5);
    const gSmooth = 1 - Math.exp(-dt * 14);

    state.longitudinalG += (rawLongG - state.longitudinalG) * gSmooth;
    state.lateralG += (rawLatG - state.lateralG) * gSmooth;
    state.verticalG += (rawVertG - state.verticalG) * gSmooth;

    this.prevLinvel.x = linvel.x;
    this.prevLinvel.y = linvel.y;
    this.prevLinvel.z = linvel.z;
  }

  private castWheelRays(
    state: IVehicleRuntimeState,
    vehicle: ICompiledVehicle,
    dt: number,
    isReset: boolean
  ): void {
    const world = this.world;
    const body = this.chassisBody;
    const rays = this.wheelRays;
    if (!world || !body || !rays) return;

    const rayDirX = -state.upWorld.x;
    const rayDirY = -state.upWorld.y;
    const rayDirZ = -state.upWorld.z;

    localToWorldInto(
      state,
      vehicle.cgPositionLocal.x,
      vehicle.cgPositionLocal.y,
      vehicle.cgPositionLocal.z,
      this.scratchComWorld
    );
    const invDt = dt > 1e-6 ? 1 / dt : 120;
    const filterPredicate = this.rayFilterPredicate;

    for (let i = 0; i < 4; i++) {
      const w = state.wheels[i];
      const isFront = i < 2;
      const wheelRadius = isFront ? vehicle.wheelRadiusFrontM : vehicle.wheelRadiusRearM;
      const lStatic = vehicle.suspensionRestLengthM[i];
      const lMax = lStatic + DROOP_TRAVEL_M;
      const lMin = Math.max(0.11, lStatic - BUMP_TRAVEL_M);
      const maxRayDist = lMax + wheelRadius;

      const anchor = vehicle.wheelPositionsLocal[i];
      localToWorldInto(state, anchor.x, wheelRadius + NOMINAL_RIDE_REST_M, anchor.z, this.scratchRayOrigin);

      // Mutate pooled RAPIER.Ray in place (zero per-tick heap allocations)
      const ray = rays[i];
      ray.origin.x = this.scratchRayOrigin.x;
      ray.origin.y = this.scratchRayOrigin.y;
      ray.origin.z = this.scratchRayOrigin.z;
      ray.dir.x = rayDirX;
      ray.dir.y = rayDirY;
      ray.dir.z = rayDirZ;

      const hit = world.castRayAndGetNormal(
        ray,
        maxRayDist,
        true,
        undefined,
        undefined,
        undefined,
        body,
        filterPredicate
      );

      let validHit = false;
      let hitNormX = state.upWorld.x;
      let hitNormY = state.upWorld.y;
      let hitNormZ = state.upWorld.z;
      let hitDist = maxRayDist;

      if (hit !== null && hit.timeOfImpact >= 0 && hit.timeOfImpact <= maxRayDist) {
        const nLen = Math.hypot(hit.normal.x, hit.normal.y, hit.normal.z);
        if (nLen > 1e-4) {
          let nx = hit.normal.x / nLen;
          let ny = hit.normal.y / nLen;
          let nz = hit.normal.z / nLen;
          let align = nx * state.upWorld.x + ny * state.upWorld.y + nz * state.upWorld.z;
          // Flip back-face trimesh normals cleanly if triangle winding points down
          if (align < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
            align = -align;
          }
          if (align >= 0.35) {
            validHit = true;
            hitDist = hit.timeOfImpact;
            hitNormX = nx;
            hitNormY = ny;
            hitNormZ = nz;
          }
        }
      }

      if (validHit && hit !== null) {
        const rawSuspLen = hitDist - wheelRadius;
        const bottomedOut = rawSuspLen <= lMin + 0.01;
        const suspLen = clamp(rawSuspLen, lMin, lMax);
        const compressionM = clamp(lMax - suspLen, 0, lMax - lMin);

        let compVel = 0;
        if (!isReset && this.prevWheelGrounded[i]) {
          const rawVel = (compressionM - this.prevWheelCompression[i]) * invDt;
          compVel = clamp(w.compressionVelocityMs * 0.35 + rawVel * 0.65, -4.5, 4.5);
        } else if (!isReset) {
          const rx = this.scratchRayOrigin.x - this.scratchComWorld.x;
          const ry = this.scratchRayOrigin.y - this.scratchComWorld.y;
          const rz = this.scratchRayOrigin.z - this.scratchComWorld.z;
          const rotV = cross(state.angularVelocityWorld, { x: rx, y: ry, z: rz });
          const pvX = state.linearVelocityWorld.x + rotV.x;
          const pvY = state.linearVelocityWorld.y + rotV.y;
          const pvZ = state.linearVelocityWorld.z + rotV.z;
          compVel = clamp(-(pvX * hitNormX + pvY * hitNormY + pvZ * hitNormZ), -4.5, 4.5);
        }

        w.grounded = true;
        w.bottomedOut = bottomedOut;
        w.suspensionLengthM = suspLen;
        w.compressionM = compressionM;
        w.compressionVelocityMs = compVel;

        w.contactPointWorld.x = this.scratchRayOrigin.x + rayDirX * hitDist;
        w.contactPointWorld.y = this.scratchRayOrigin.y + rayDirY * hitDist;
        w.contactPointWorld.z = this.scratchRayOrigin.z + rayDirZ * hitDist;

        w.contactNormalWorld.x = hitNormX;
        w.contactNormalWorld.y = hitNormY;
        w.contactNormalWorld.z = hitNormZ;

        w.worldPosition.x = this.scratchRayOrigin.x + rayDirX * suspLen;
        w.worldPosition.y = this.scratchRayOrigin.y + rayDirY * suspLen;
        w.worldPosition.z = this.scratchRayOrigin.z + rayDirZ * suspLen;

        if (
          this.roadColliderHandle !== null &&
          hit.collider.handle === this.roadColliderHandle &&
          this.triangleSurfaces !== null &&
          hit.featureId !== undefined
        ) {
          let triIdx = hit.featureId;
          if (triIdx >= this.roadTriangleCount && this.roadTriangleCount > 0) {
            triIdx = triIdx % this.roadTriangleCount;
          }
          const surfaceCode = this.triangleSurfaces[triIdx] ?? 0;
          w.surface = surfaceCodeToType(surfaceCode);
        } else {
          w.surface = 'tarmac';
        }

        this.prevWheelCompression[i] = compressionM;
        this.prevWheelGrounded[i] = true;
      } else {
        w.grounded = false;
        w.bottomedOut = false;
        w.surface = 'tarmac';
        w.suspensionLengthM = lMax;
        w.compressionM = 0;
        w.compressionVelocityMs = 0;

        w.contactNormalWorld.x = state.upWorld.x;
        w.contactNormalWorld.y = state.upWorld.y;
        w.contactNormalWorld.z = state.upWorld.z;

        w.contactPointWorld.x = this.scratchRayOrigin.x + rayDirX * maxRayDist;
        w.contactPointWorld.y = this.scratchRayOrigin.y + rayDirY * maxRayDist;
        w.contactPointWorld.z = this.scratchRayOrigin.z + rayDirZ * maxRayDist;

        w.worldPosition.x = this.scratchRayOrigin.x + rayDirX * lMax;
        w.worldPosition.y = this.scratchRayOrigin.y + rayDirY * lMax;
        w.worldPosition.z = this.scratchRayOrigin.z + rayDirZ * lMax;

        this.prevWheelCompression[i] = 0;
        this.prevWheelGrounded[i] = false;
      }

      if (isReset) {
        w.prevWorldPosition.x = w.worldPosition.x;
        w.prevWorldPosition.y = w.worldPosition.y;
        w.prevWorldPosition.z = w.worldPosition.z;
      }
    }
  }

  public dispose(): void {
    this.unsubTrackBuilt?.();
    this.unsubTrackBuilt = null;
    this.unsubReset?.();
    this.unsubReset = null;

    this.wheelRays = null;
    this.rayFilterPredicate = undefined;
    this.roadCollider = null;
    this.wallCollider = null;
    this.fallbackGroundCollider = null;
    this.chassisCollider = null;
    this.chassisBody = null;

    if (this.world) {
      this.world.free();
      this.world = null;
    }
  }
}

export const physicsRapierPlugin: IModulusPlugin = new PhysicsRapierPlugin();
