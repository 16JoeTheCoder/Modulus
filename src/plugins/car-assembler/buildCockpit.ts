import * as THREE from 'three';
import {
  VISUAL_STEER_WHEEL_MAX_RAD,
  type IVehicleStateSnapshot,
  type ShowDriverLimbsSetting,
  type Vec3,
} from '../../contracts/simulation';
import type { DashArchetypeId, ICompiledVehicle } from '../../core/types';
import { getCockpitAnchors } from '../../ui/engineBridge';
import { formatSpeedFromKph, type PlayerSettings } from '../../ui/settingsStore';
import {
  makePartMatrix,
  materialBank,
  mergeColoredGeometries,
  mergePlainGeometries,
} from './materialBank';

export { VISUAL_STEER_WHEEL_MAX_RAD };

export type Phase1DashArchetype = 'sport' | 'truck';

export const COCKPIT_IK_CONSTANTS = {
  SHOULDER_L: { x: 0.21, y: -0.24, z: -0.14 } as const,
  SHOULDER_R: { x: -0.21, y: -0.24, z: -0.14 } as const,
  POLE_L: { x: 0.32, y: -0.45, z: -0.10 } as const,
  POLE_R: { x: -0.32, y: -0.45, z: -0.10 } as const,
  L1: 0.29,
  L2: 0.27,
  MIN_REACH: 0.08,
  MAX_REACH: 0.555,
  /** Rim grip angle clamp (±76°) so hands stay on their respective sides without spaghetti crossover while wheel rotates ±135°. */
  HAND_GRIP_MAX_RAD: (76 * Math.PI) / 180,
  SHIFTER_KNOB_LOCAL: {
    sport: { x: 0.34, y: -0.44, z: 0.32 } as const,
    truck: { x: 0.32, y: -0.48, z: 0.30 } as const,
  },
  WHEEL_CENTER_LOCAL: {
    sport: { x: 0, y: -0.29, z: 0.32, radius: 0.165 } as const,
    truck: { x: 0, y: -0.31, z: 0.30, radius: 0.175 } as const,
  },
  PEDAL_X: {
    clutch: 0.12,
    brake: 0.0,
    gas: -0.11,
  },
  PEDAL_MAX_RAD: (24 * Math.PI) / 180,
  SHIFTER_TILT_MAX_RAD: (12 * Math.PI) / 180,
  LCD_MIN_INTERVAL_MS: 1000 / 15, // strictly <= 15 Hz
} as const;

export interface ITwoBoneIKResult {
  shoulder: Vec3;
  elbow: Vec3;
  wrist: Vec3;
  upperArmLen: number;
  forearmLen: number;
  clampedDistance: number;
}

export interface ICockpitDriverPoseInput {
  /** Steering command in [-1, +1] (+1 = Left, -1 = Right). */
  steer: number;
  /** Normalized shift progress [0..1]. */
  shiftProgress01: number;
  /** Active gearbox shift duration in milliseconds (180 H-pattern, 95 Sequential, 0 or 35 DCT). */
  shiftDurationMs: number;
  dashArchetype: Phase1DashArchetype;
}

export interface ICockpitDriverPose {
  wheelAngleRad: number;
  shifterBlend: number;
  shifterTiltRad: number;
  leftArm: ITwoBoneIKResult;
  rightArm: ITwoBoneIKResult;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function normalizePhase1DashArchetype(archetype?: DashArchetypeId): Phase1DashArchetype {
  return archetype === 'truck' ? 'truck' : 'sport';
}

/**
 * Resolves `showDriverLimbs` setting (`07_SPEC` §3B & §5):
 * `'auto'` resolves `false` on Mobile Low tier (saving 2 DC) and `true` on Med/High & Desktop.
 */
export function resolveShowDriverLimbs(
  setting: ShowDriverLimbsSetting,
  isMobileLowTier: boolean
): boolean {
  if (setting === 'auto') {
    return !isMobileLowTier;
  }
  return Boolean(setting);
}

/**
 * Pure closed-form 2-bone analytic IK solver (`07_SPEC` §3A).
 * Eye-local coordinates: +X Left/Console, +Y Up, +Z Forward.
 * Guarantees 0 NaNs, exact bone lengths within <1e-5m, and collinear-safe shoulder-relative pole projection.
 */
export function solveTwoBoneArmIK(
  shoulder: Vec3,
  target: Vec3,
  pole: Vec3,
  l1 = COCKPIT_IK_CONSTANTS.L1,
  l2 = COCKPIT_IK_CONSTANTS.L2
): ITwoBoneIKResult {
  const dx = target.x - shoulder.x;
  const dy = target.y - shoulder.y;
  const dz = target.z - shoulder.z;
  const raw = Math.hypot(dx, dy, dz);
  const safeRaw = Math.max(raw, 1e-5);

  // Unit direction always divides by raw (never clamped d) so |u| === 1
  const ux = raw > 1e-5 ? dx / safeRaw : 0;
  const uy = raw > 1e-5 ? dy / safeRaw : 0;
  const uz = raw > 1e-5 ? dz / safeRaw : 1;

  const d = clamp(raw, COCKPIT_IK_CONSTANTS.MIN_REACH, COCKPIT_IK_CONSTANTS.MAX_REACH);

  // Law of Cosines
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));

  // Shoulder-relative pole projection (collinear-safe)
  const px = pole.x - shoulder.x;
  const py = pole.y - shoulder.y;
  const pz = pole.z - shoulder.z;
  const pDotU = px * ux + py * uy + pz * uz;

  let projX = px - ux * pDotU;
  let projY = py - uy * pDotU;
  let projZ = pz - uz * pDotU;
  let projLenSq = projX * projX + projY * projY + projZ * projZ;

  if (projLenSq < 1e-6) {
    // Fallback: cross(u, (0, 0, 1)) = (uy, -ux, 0)
    projX = uy;
    projY = -ux;
    projZ = 0;
    projLenSq = projX * projX + projY * projY;
    if (projLenSq < 1e-6) {
      projX = 0;
      projY = -1;
      projZ = 0;
      projLenSq = 1;
    }
  }
  const invProjLen = 1 / Math.sqrt(projLenSq);
  const bx = projX * invProjLen;
  const by = projY * invProjLen;
  const bz = projZ * invProjLen;

  const elbow: Vec3 = {
    x: shoulder.x + a * ux + h * bx,
    y: shoulder.y + a * uy + h * by,
    z: shoulder.z + a * uz + h * bz,
  };
  const wrist: Vec3 = {
    x: shoulder.x + d * ux,
    y: shoulder.y + d * uy,
    z: shoulder.z + d * uz,
  };

  const upperArmLen = Math.hypot(
    elbow.x - shoulder.x,
    elbow.y - shoulder.y,
    elbow.z - shoulder.z
  );
  const forearmLen = Math.hypot(
    wrist.x - elbow.x,
    wrist.y - elbow.y,
    wrist.z - elbow.z
  );

  return {
    shoulder: { x: shoulder.x, y: shoulder.y, z: shoulder.z },
    elbow,
    wrist,
    upperArmLen,
    forearmLen,
    clampedDistance: d,
  };
}

/**
 * Computes smoothstep(0->1->0) left-hand shifter reach blend.
 * Returns 0 on 7-DCT (<=45ms / 0ms) so hands stay 9-and-3 on paddles.
 */
export function computeShifterReachBlend(
  shiftProgress01: number,
  shiftDurationMs: number
): number {
  if (!Number.isFinite(shiftDurationMs) || shiftDurationMs <= 45) {
    return 0;
  }
  const p = clamp(Number.isFinite(shiftProgress01) ? shiftProgress01 : 0, 0, 1);
  if (p <= 0 || p >= 1) return 0;
  const tri = p <= 0.5 ? p * 2 : (1 - p) * 2;
  return tri * tri * (3 - 2 * tri);
}

/**
 * Pure cockpit driver pose evaluator for both runtime rendering and `tests/cockpit-ik.spec.ts`
 * 41×11 sweep across `'sport'` & `'truck'` archetypes and `180/95/0ms` shift durations.
 */
export function evaluateCockpitDriverPose(
  input: ICockpitDriverPoseInput
): ICockpitDriverPose {
  const steer = clamp(Number.isFinite(input.steer) ? input.steer : 0, -1, 1);
  const wheelAngleRad = clamp(
    steer * VISUAL_STEER_WHEEL_MAX_RAD,
    -VISUAL_STEER_WHEEL_MAX_RAD,
    VISUAL_STEER_WHEEL_MAX_RAD
  );

  // Clamp hand grip angle on rim to ±76° so leftWrist.x > 0 and rightWrist.x < 0 across full ±135° wheel lock
  const handAngleRad = clamp(
    wheelAngleRad,
    -COCKPIT_IK_CONSTANTS.HAND_GRIP_MAX_RAD,
    COCKPIT_IK_CONSTANTS.HAND_GRIP_MAX_RAD
  );

  const wc = COCKPIT_IK_CONSTANTS.WHEEL_CENTER_LOCAL[input.dashArchetype];
  const cosA = Math.cos(handAngleRad);
  const sinA = Math.sin(handAngleRad);

  const leftRimTarget: Vec3 = {
    x: wc.x + wc.radius * cosA,
    y: wc.y - wc.radius * sinA,
    z: wc.z,
  };
  const rightRimTarget: Vec3 = {
    x: wc.x - wc.radius * cosA,
    y: wc.y + wc.radius * sinA,
    z: wc.z,
  };

  const shifterBlend = computeShifterReachBlend(input.shiftProgress01, input.shiftDurationMs);
  const knob = COCKPIT_IK_CONSTANTS.SHIFTER_KNOB_LOCAL[input.dashArchetype];

  const leftTarget: Vec3 = {
    x: leftRimTarget.x + (knob.x - leftRimTarget.x) * shifterBlend,
    y: leftRimTarget.y + (knob.y - leftRimTarget.y) * shifterBlend,
    z: leftRimTarget.z + (knob.z - leftRimTarget.z) * shifterBlend,
  };

  const leftArm = solveTwoBoneArmIK(
    COCKPIT_IK_CONSTANTS.SHOULDER_L,
    leftTarget,
    COCKPIT_IK_CONSTANTS.POLE_L
  );
  const rightArm = solveTwoBoneArmIK(
    COCKPIT_IK_CONSTANTS.SHOULDER_R,
    rightRimTarget,
    COCKPIT_IK_CONSTANTS.POLE_R
  );

  const shifterTiltRad = shifterBlend * COCKPIT_IK_CONSTANTS.SHIFTER_TILT_MAX_RAD;

  return {
    wheelAngleRad,
    shifterBlend,
    shifterTiltRad,
    leftArm,
    rightArm,
  };
}

// ============================================================================
// CACHED MATERIALBANK GEOMETRY BUILDERS (2 PHASE 1 DASH ARCHETYPES)
// ============================================================================

function getCachedStaticDashGeometry(archetype: Phase1DashArchetype): THREE.BufferGeometry {
  return materialBank.getGeometry(`cockpit:dash:${archetype}:v2`, () => {
    const isTruck = archetype === 'truck';
    const dashColor = isTruck ? '#2B313B' : '#1E242E';
    const trimColor = isTruck ? '#3B4250' : '#2C3442';
    const consoleColor = isTruck ? '#232830' : '#181D26';

    const parts = [
      // Main upper dashboard bulkhead
      {
        geo: new THREE.BoxGeometry(1.48, isTruck ? 0.34 : 0.26, isTruck ? 0.36 : 0.42),
        color: dashColor,
        matrix: makePartMatrix(0.24, isTruck ? -0.34 : -0.32, isTruck ? 0.64 : 0.68),
      },
      // Driver-angled binnacle hood over gauges
      {
        geo: new THREE.BoxGeometry(0.44, isTruck ? 0.14 : 0.12, 0.24),
        color: trimColor,
        matrix: makePartMatrix(0, isTruck ? -0.17 : -0.18, isTruck ? 0.56 : 0.58),
      },
      // Center console tunnel (+X left side for RHD)
      {
        geo: new THREE.BoxGeometry(0.26, 0.28, 0.72),
        color: consoleColor,
        matrix: makePartMatrix(0.34, -0.58, 0.34),
      },
      // Steering column shroud
      {
        geo: new THREE.CylinderGeometry(0.052, 0.062, 0.26, 8),
        color: trimColor,
        matrix: makePartMatrix(0, isTruck ? -0.30 : -0.28, isTruck ? 0.44 : 0.46, Math.PI / 2),
      },
      // Left & Right A-pillars (thin peripheral framing leaving apex clear)
      {
        geo: new THREE.CylinderGeometry(isTruck ? 0.022 : 0.016, isTruck ? 0.022 : 0.016, 0.74, 6),
        color: dashColor,
        matrix: makePartMatrix(0.92, 0.02, 0.52, -0.42, 0, 0.12),
      },
      {
        geo: new THREE.CylinderGeometry(isTruck ? 0.022 : 0.016, isTruck ? 0.022 : 0.016, 0.74, 6),
        color: dashColor,
        matrix: makePartMatrix(-0.46, 0.02, 0.52, -0.42, 0, -0.12),
      },
    ];

    if (isTruck) {
      // Truck/MPV passenger A-pillar grab handle
      parts.push({
        geo: new THREE.CylinderGeometry(0.014, 0.014, 0.26, 6),
        color: '#64748B',
        matrix: makePartMatrix(0.84, -0.04, 0.50, -0.42, 0, 0.12),
      });
    } else {
      // Sport twin recessed dial pod bezels
      parts.push(
        {
          geo: new THREE.CylinderGeometry(0.062, 0.062, 0.04, 12, 1, true),
          color: '#475569',
          matrix: makePartMatrix(0.085, -0.18, 0.51, Math.PI / 2),
        },
        {
          geo: new THREE.CylinderGeometry(0.062, 0.062, 0.04, 12, 1, true),
          color: '#475569',
          matrix: makePartMatrix(-0.085, -0.18, 0.51, Math.PI / 2),
        }
      );
    }

    return mergeColoredGeometries(parts, true);
  });
}

function getCachedDialFaceGeometry(archetype: Phase1DashArchetype): THREE.BufferGeometry {
  return materialBank.getGeometry(`cockpit:dialface:${archetype}:v2`, () => {
    const isTruck = archetype === 'truck';
    const parts = [
      // Left dial face (Tachometer)
      {
        geo: new THREE.CircleGeometry(0.056, 16),
        color: '#0B1018',
        matrix: makePartMatrix(0.085, -0.18, 0.515, 0, Math.PI, 0),
      },
      // Right dial face (Speedometer)
      {
        geo: new THREE.CircleGeometry(0.056, 16),
        color: '#0B1018',
        matrix: makePartMatrix(-0.085, -0.18, 0.515, 0, Math.PI, 0),
      },
      // Redline arc marker on tach (5,000 RPM diesel redline for truck vs 8,000 RPM sport)
      {
        geo: new THREE.RingGeometry(0.042, 0.052, 8, 1, isTruck ? -0.6 : -0.35, isTruck ? 0.95 : 0.65),
        color: '#EF4444',
        matrix: makePartMatrix(0.085, -0.18, 0.513, 0, Math.PI, 0),
      },
      // Outer tick ring on speedo
      {
        geo: new THREE.RingGeometry(0.046, 0.052, 14),
        color: '#38BDF8',
        matrix: makePartMatrix(-0.085, -0.18, 0.513, 0, Math.PI, 0),
      },
    ];
    return mergeColoredGeometries(parts, true);
  });
}

function getCachedSteeringWheelGeometry(archetype: Phase1DashArchetype): THREE.BufferGeometry {
  return materialBank.getGeometry(`cockpit:wheel:${archetype}:v2`, () => {
    const wc = COCKPIT_IK_CONSTANTS.WHEEL_CENTER_LOCAL[archetype];
    const r = wc.radius;
    const isTruck = archetype === 'truck';
    const parts = [
      // Main rim torus
      {
        geo: new THREE.TorusGeometry(r, isTruck ? 0.017 : 0.015, 7, 20),
        color: '#1A1F28',
      },
      // Top-dead-center accent stripe
      {
        geo: new THREE.BoxGeometry(0.022, 0.036, 0.036),
        color: isTruck ? '#F59E0B' : '#EF4444',
        matrix: makePartMatrix(0, r, 0),
      },
      // Center hub
      {
        geo: new THREE.CylinderGeometry(0.044, 0.048, 0.032, 10),
        color: '#252C38',
        matrix: makePartMatrix(0, 0, 0.012, Math.PI / 2),
      },
      // 3 spokes (left, right, bottom)
      {
        geo: new THREE.BoxGeometry(r * 1.84, 0.024, 0.014),
        color: '#64748B',
        matrix: makePartMatrix(0, 0, 0.006),
      },
      {
        geo: new THREE.BoxGeometry(0.026, r * 0.92, 0.014),
        color: '#64748B',
        matrix: makePartMatrix(0, -r * 0.46, 0.006),
      },
    ];
    return mergeColoredGeometries(parts, true);
  });
}

function getCachedShifterGeometry(archetype: Phase1DashArchetype): THREE.BufferGeometry {
  return materialBank.getGeometry(`cockpit:shifter:${archetype}:v2`, () => {
    const isTruck = archetype === 'truck';
    const stalkH = isTruck ? 0.22 : 0.14;
    const parts = [
      // Boot / base
      {
        geo: new THREE.CylinderGeometry(0.022, 0.042, 0.04, 8),
        color: '#181C24',
        matrix: makePartMatrix(0, 0.02, 0),
      },
      // Stalk
      {
        geo: new THREE.CylinderGeometry(0.008, 0.010, stalkH, 6),
        color: '#CBD5E1',
        matrix: makePartMatrix(0, stalkH * 0.5, 0),
      },
      // Shift knob
      {
        geo: new THREE.SphereGeometry(0.024, 8, 6),
        color: isTruck ? '#334155' : '#EF4444',
        matrix: makePartMatrix(0, stalkH + 0.015, 0),
      },
    ];
    return mergeColoredGeometries(parts, true);
  });
}

export interface ICockpitRig {
  group: THREE.Group;
  dashArchetype: Phase1DashArchetype;
  /** Number of currently visible cockpit draw calls (7 on Mobile Low, 9 on Med/High & Desktop). */
  getVisibleDrawCalls(): number;
  /** Number of 128x64 LCD canvas texture redraws performed since creation. */
  getLcdRedrawCount(): number;
  /** Latest measured LCD redraw rate (Hz, guaranteed <= 15 Hz). */
  getMeasuredLcdHz(): number;
  setDriverLimbsVisible(visible: boolean): void;
  update(
    snapshot: IVehicleStateSnapshot,
    settings: PlayerSettings,
    showDriverLimbs?: ShowDriverLimbsSetting,
    isMobileLowTier?: boolean
  ): void;
}

/**
 * Builds the Phase 1 Cockpit Rig (`07_SPEC` §3):
 * - 2 shared dash archetypes cached in `MaterialBank` (`'sport'` & `'truck'`)
 * - Hybrid gauges: 1 DC static dash + 1 DC dial/hub + 1 DC 2-needle `InstancedMesh`
 *   + 1 DC `128×64` LCD `CanvasTexture` throttled `<= 15 Hz` + 1 DC steering wheel
 *   + 1 DC shifter + 1 DC 3-pedal `InstancedMesh` + 2 DC limbs/gloves `InstancedMesh`
 * - Total: **7 DC (Mobile Low) / 9 DC (Med-High & Desktop)** (strictly `<= 12` DC).
 */
export function buildCockpit(
  compiled: ICompiledVehicle,
  track: <T extends { dispose(): void }>(resource: T) => T
): ICockpitRig {
  const { cockpitEyeLocal: eye } = getCockpitAnchors(compiled);
  const archetype = normalizePhase1DashArchetype(compiled.dashArchetype);
  const wc = COCKPIT_IK_CONSTANTS.WHEEL_CENTER_LOCAL[archetype];
  const knob = COCKPIT_IK_CONSTANTS.SHIFTER_KNOB_LOCAL[archetype];

  const group = new THREE.Group();
  group.name = 'vehicle_cockpit_interior';
  group.position.set(eye.x, eye.y, eye.z);

  // Shared materials from MaterialBank (never disposed per-car)
  const vertexColorMat = materialBank.getMaterial('cockpit:vertexColorMat', () =>
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.18,
      flatShading: true,
    })
  );
  const needleMat = materialBank.getMaterial('cockpit:needleMat', () =>
    new THREE.MeshBasicMaterial({ color: '#FF3B30' })
  );
  const pedalMat = materialBank.getMaterial('cockpit:pedalMat', () =>
    new THREE.MeshStandardMaterial({
      color: '#94A3B8',
      roughness: 0.42,
      metalness: 0.75,
      flatShading: true,
    })
  );
  const sleeveMat = materialBank.getMaterial('cockpit:sleeveMat', () =>
    new THREE.MeshStandardMaterial({
      color: '#1E293B',
      roughness: 0.85,
      metalness: 0.08,
      flatShading: true,
    })
  );
  const gloveMat = materialBank.getMaterial('cockpit:gloveMat', () =>
    new THREE.MeshStandardMaterial({
      color: '#E11D48',
      roughness: 0.72,
      metalness: 0.12,
      flatShading: true,
    })
  );

  // 1 DC: Static merged dash + A-pillars + console
  const staticDashMesh = new THREE.Mesh(getCachedStaticDashGeometry(archetype), vertexColorMat);
  staticDashMesh.name = 'cockpit_static_dash';
  group.add(staticDashMesh);

  // 2 DC: Baked dial face + redline arc
  const dialFaceMesh = new THREE.Mesh(getCachedDialFaceGeometry(archetype), vertexColorMat);
  dialFaceMesh.name = 'cockpit_dial_face_hub';
  group.add(dialFaceMesh);

  // 3 DC: 2 rigid mesh needles in 1 InstancedMesh (index 0 = tach, index 1 = speedo)
  const needleGeo = materialBank.getGeometry('cockpit:needleGeo', () => {
    const g = new THREE.BoxGeometry(0.004, 0.044, 0.003);
    g.translate(0, 0.018, 0);
    return g;
  });
  const needlesInstanced = new THREE.InstancedMesh(needleGeo, needleMat, 2);
  needlesInstanced.name = 'cockpit_needles_instanced';
  needlesInstanced.frustumCulled = false;
  group.add(needlesInstanced);

  // 4 DC: Single tiny 128x64 LCD CanvasTexture strictly throttled <= 15 Hz
  const lcdCanvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  if (lcdCanvas) {
    lcdCanvas.width = 128;
    lcdCanvas.height = 64;
  }
  const lcdCtx = lcdCanvas?.getContext('2d') ?? null;
  const lcdTexture = lcdCanvas && lcdCtx ? track(new THREE.CanvasTexture(lcdCanvas)) : null;
  if (lcdTexture) {
    lcdTexture.colorSpace = THREE.SRGBColorSpace;
    lcdTexture.minFilter = THREE.LinearFilter;
    lcdTexture.magFilter = THREE.LinearFilter;
  }
  const lcdMat = track(
    new THREE.MeshBasicMaterial({
      map: lcdTexture,
      color: lcdTexture ? '#ffffff' : '#101820',
      toneMapped: false,
    })
  );
  const lcdGeo = materialBank.getGeometry('cockpit:lcdPlaneGeo', () => new THREE.PlaneGeometry(0.11, 0.055));
  const lcdMesh = new THREE.Mesh(lcdGeo, lcdMat);
  lcdMesh.name = 'cockpit_lcd_128x64';
  lcdMesh.position.set(0, -0.18, 0.512);
  lcdMesh.rotation.y = Math.PI;
  group.add(lcdMesh);

  // 5 DC: Steering wheel (±135° clamped)
  const steeringWheelMesh = new THREE.Mesh(
    getCachedSteeringWheelGeometry(archetype),
    vertexColorMat
  );
  steeringWheelMesh.name = 'cockpit_steering_wheel';
  steeringWheelMesh.position.set(wc.x, wc.y, wc.z);
  group.add(steeringWheelMesh);

  // 6 DC: Shifter lever (tilts ±12° on active shifts)
  const stalkH = archetype === 'truck' ? 0.22 : 0.14;
  const shifterMesh = new THREE.Mesh(getCachedShifterGeometry(archetype), vertexColorMat);
  shifterMesh.name = 'cockpit_shifter';
  shifterMesh.position.set(knob.x, knob.y - stalkH, knob.z);
  group.add(shifterMesh);

  // 7 DC: 3-Pedal InstancedMesh (Clutch +0.12, Brake 0.00, Gas -0.11; pivots 0°->24°)
  const pedalGeo = materialBank.getGeometry('cockpit:pedalGeo', () => {
    const g = mergePlainGeometries([
      { geo: new THREE.BoxGeometry(0.014, 0.14, 0.012), matrix: makePartMatrix(0, -0.07, 0) },
      { geo: new THREE.BoxGeometry(0.056, 0.082, 0.014), matrix: makePartMatrix(0, -0.14, -0.008) },
    ]);
    return g;
  });
  const pedalsInstanced = new THREE.InstancedMesh(pedalGeo, pedalMat, 3);
  pedalsInstanced.name = 'cockpit_pedals_instanced';
  pedalsInstanced.frustumCulled = false;
  group.add(pedalsInstanced);

  // 8 & 9 DC: Driver Limbs (4 sleeve cylinders) & Gloves (2 grip blocks) — toggled by showDriverLimbs
  const limbUnitGeo = materialBank.getGeometry('cockpit:limbUnitGeo', () => {
    // Unit-length cylinder along +Y from 0..1 so scaling Y sets exact bone length
    const g = new THREE.CylinderGeometry(0.036, 0.042, 1.0, 7);
    g.translate(0, 0.5, 0);
    return g;
  });
  const sleevesInstanced = new THREE.InstancedMesh(limbUnitGeo, sleeveMat, 4);
  sleevesInstanced.name = 'cockpit_driver_sleeves';
  sleevesInstanced.frustumCulled = false;
  group.add(sleevesInstanced);

  const gloveGeo = materialBank.getGeometry('cockpit:gloveGeo', () =>
    new THREE.BoxGeometry(0.056, 0.068, 0.078)
  );
  const glovesInstanced = new THREE.InstancedMesh(gloveGeo, gloveMat, 2);
  glovesInstanced.name = 'cockpit_driver_gloves';
  glovesInstanced.frustumCulled = false;
  group.add(glovesInstanced);

  // Zero-alloc scratch objects for per-frame matrix updates
  const _mat = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3(1, 1, 1);
  const _euler = new THREE.Euler(0, 0, 0, 'XYZ');
  const _dir = new THREE.Vector3();
  const _upY = new THREE.Vector3(0, 1, 0);

  const setLimbSegment = (idx: number, p0: Vec3, p1: Vec3, radiusScale: number) => {
    _dir.set(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
    const len = Math.max(0.01, _dir.length());
    _dir.divideScalar(len);
    _quat.setFromUnitVectors(_upY, _dir);
    _pos.set(p0.x, p0.y, p0.z);
    _scale.set(radiusScale, len, radiusScale);
    _mat.compose(_pos, _quat, _scale);
    sleevesInstanced.setMatrixAt(idx, _mat);
  };

  let lastLcdDrawMs = -Infinity;
  let lcdRedrawCount = 0;
  let firstLcdDrawMs = -1;
  let limbsVisible = true;

  const setDriverLimbsVisible = (visible: boolean) => {
    limbsVisible = visible;
    sleevesInstanced.visible = visible;
    glovesInstanced.visible = visible;
  };

  // Initialize neutral matrices immediately so frame-0 is never identity garbage
  const initPose = evaluateCockpitDriverPose({
    steer: 0,
    shiftProgress01: 0,
    shiftDurationMs: 0,
    dashArchetype: archetype,
  });
  setLimbSegment(0, initPose.leftArm.shoulder, initPose.leftArm.elbow, 1.05);
  setLimbSegment(1, initPose.leftArm.elbow, initPose.leftArm.wrist, 0.86);
  setLimbSegment(2, initPose.rightArm.shoulder, initPose.rightArm.elbow, 1.05);
  setLimbSegment(3, initPose.rightArm.elbow, initPose.rightArm.wrist, 0.86);
  sleevesInstanced.instanceMatrix.needsUpdate = true;

  return {
    group,
    dashArchetype: archetype,
    getVisibleDrawCalls(): number {
      // 7 base meshes + 2 limb InstancedMeshes when visible
      return limbsVisible ? 9 : 7;
    },
    getLcdRedrawCount(): number {
      return lcdRedrawCount;
    },
    getMeasuredLcdHz(): number {
      if (lcdRedrawCount <= 1 || firstLcdDrawMs < 0) return 0;
      const elapsedS = Math.max(0.001, (lastLcdDrawMs - firstLcdDrawMs) / 1000);
      return (lcdRedrawCount - 1) / elapsedS;
    },
    setDriverLimbsVisible,
    update(
      snapshot: IVehicleStateSnapshot,
      settings: PlayerSettings,
      showDriverLimbs: ShowDriverLimbsSetting = 'auto',
      isMobileLowTier = false
    ) {
      const wantLimbs = resolveShowDriverLimbs(showDriverLimbs, isMobileLowTier);
      if (wantLimbs !== limbsVisible) {
        setDriverLimbsVisible(wantLimbs);
      }

      // 1. Evaluate zero-spaghetti 2-bone IK pose (±135° wheel clamp + RHD left-hand shifter reach)
      const shiftDurationMs = (snapshot.activeShiftDurationS ?? 0) * 1000;
      const pose = evaluateCockpitDriverPose({
        steer: snapshot.commandedSteer,
        shiftProgress01: snapshot.isShifting ? snapshot.shiftProgress01 : 0,
        shiftDurationMs: snapshot.isShifting ? shiftDurationMs : 0,
        dashArchetype: archetype,
      });

      // Steering wheel rotates around Z (CCW when steering left in +Z forward view)
      steeringWheelMesh.rotation.z = -pose.wheelAngleRad;

      // Shifter tilts ±12° along X (forward/back) during active H-pattern/sequential shifts
      const tiltDir = snapshot.shiftDirection < 0 ? -1 : 1;
      shifterMesh.rotation.x = pose.shifterTiltRad * tiltDir;

      // 2. Update 2 rigid mesh needles in 1 InstancedMesh (0 GPU texture uploads)
      const maxRpmDial = archetype === 'truck' ? 6000 : Math.max(7000, snapshot.redlineRpm * 1.1);
      const rpmFrac = clamp(snapshot.engineRpm / maxRpmDial, 0, 1);
      const speedKph = Math.max(0, snapshot.speedMs * 3.6);
      const speedFrac = clamp(speedKph / 300, 0, 1);

      // Sweep -130° to +130° around Z
      const tachAngle = (130 - rpmFrac * 260) * (Math.PI / 180);
      _euler.set(0, 0, tachAngle);
      _quat.setFromEuler(_euler);
      _pos.set(0.085, -0.18, 0.511);
      _scale.set(1, 1, 1);
      _mat.compose(_pos, _quat, _scale);
      needlesInstanced.setMatrixAt(0, _mat);

      const speedoAngle = (130 - speedFrac * 260) * (Math.PI / 180);
      _euler.set(0, 0, speedoAngle);
      _quat.setFromEuler(_euler);
      _pos.set(-0.085, -0.18, 0.511);
      _mat.compose(_pos, _quat, _scale);
      needlesInstanced.setMatrixAt(1, _mat);
      needlesInstanced.instanceMatrix.needsUpdate = true;

      // 3. Update 3-Pedal InstancedMesh (Clutch +0.12, Brake 0.00, Gas -0.11; pivot 0°->24°)
      const clutchDepress = snapshot.clutchEngagement < 0.95 ? 1 - clamp(snapshot.clutchEngagement, 0, 1) : 0;
      const brakeDepress = clamp(snapshot.brake, 0, 1);
      const gasDepress = clamp(snapshot.throttle, 0, 1);
      const pedalInputs = [clutchDepress, brakeDepress, gasDepress];
      const pedalXs = [
        COCKPIT_IK_CONSTANTS.PEDAL_X.clutch,
        COCKPIT_IK_CONSTANTS.PEDAL_X.brake,
        COCKPIT_IK_CONSTANTS.PEDAL_X.gas,
      ];
      for (let i = 0; i < 3; i++) {
        _euler.set(pedalInputs[i] * COCKPIT_IK_CONSTANTS.PEDAL_MAX_RAD, 0, 0);
        _quat.setFromEuler(_euler);
        _pos.set(pedalXs[i], -0.56, 0.56);
        _scale.set(1, 1, 1);
        _mat.compose(_pos, _quat, _scale);
        pedalsInstanced.setMatrixAt(i, _mat);
      }
      pedalsInstanced.instanceMatrix.needsUpdate = true;

      // 4. Update 2-Bone IK Driver Limbs & Gloves (skipped when hidden on Mobile Low)
      if (limbsVisible) {
        setLimbSegment(0, pose.leftArm.shoulder, pose.leftArm.elbow, 1.05);
        setLimbSegment(1, pose.leftArm.elbow, pose.leftArm.wrist, 0.86);
        setLimbSegment(2, pose.rightArm.shoulder, pose.rightArm.elbow, 1.05);
        setLimbSegment(3, pose.rightArm.elbow, pose.rightArm.wrist, 0.86);
        sleevesInstanced.instanceMatrix.needsUpdate = true;

        _quat.identity();
        _scale.set(1, 1, 1);
        _pos.set(pose.leftArm.wrist.x, pose.leftArm.wrist.y, pose.leftArm.wrist.z);
        _mat.compose(_pos, _quat, _scale);
        glovesInstanced.setMatrixAt(0, _mat);

        _pos.set(pose.rightArm.wrist.x, pose.rightArm.wrist.y, pose.rightArm.wrist.z);
        _mat.compose(_pos, _quat, _scale);
        glovesInstanced.setMatrixAt(1, _mat);
        glovesInstanced.instanceMatrix.needsUpdate = true;
      }

      // 5. Update tiny 128x64 LCD CanvasTexture strictly throttled <= 15 Hz
      if (lcdCtx && lcdTexture) {
        const nowMs = typeof performance !== 'undefined' ? performance.now() : snapshot.simTimeMs;
        if (nowMs - lastLcdDrawMs >= COCKPIT_IK_CONSTANTS.LCD_MIN_INTERVAL_MS) {
          if (firstLcdDrawMs < 0) firstLcdDrawMs = nowMs;
          lastLcdDrawMs = nowMs;
          lcdRedrawCount += 1;

          lcdCtx.fillStyle = '#0A1018';
          lcdCtx.fillRect(0, 0, 128, 64);

          // Shift LED strip (8 segments)
          const ledLit = Math.round(clamp(snapshot.engineRpm / Math.max(1000, snapshot.redlineRpm), 0, 1) * 8);
          for (let i = 0; i < 8; i++) {
            lcdCtx.fillStyle = i >= ledLit ? '#1E293B' : i < 5 ? '#38BDF8' : i < 7 ? '#FACC15' : '#EF4444';
            lcdCtx.fillRect(4 + i * 15, 4, 13, 6);
          }

          // Gear indicator
          const gearStr = snapshot.gear < 0 ? 'R' : snapshot.gear === 0 ? 'N' : String(snapshot.gear);
          lcdCtx.fillStyle = '#38BDF8';
          lcdCtx.font = '700 28px monospace';
          lcdCtx.textBaseline = 'middle';
          lcdCtx.fillText(gearStr, 8, 36);

          // Digital speed
          const dispSpeed = Math.round(formatSpeedFromKph(speedKph, settings.speedUnit));
          lcdCtx.fillStyle = '#F8FAFC';
          lcdCtx.font = '700 20px monospace';
          lcdCtx.fillText(String(dispSpeed).padStart(3, ' '), 42, 32);

          // Fault lamp strip (COOKED / LIMP / TEMP)
          const faultText = snapshot.isCooked
            ? 'COOKED'
            : snapshot.engineLimpMode || snapshot.damageSeverity === 'limping'
            ? 'LIMP'
            : snapshot.damageSeverity === 'hurt'
            ? 'HURT'
            : settings.speedUnit === 'mph'
            ? 'MPH'
            : 'KPH';
          lcdCtx.fillStyle =
            snapshot.isCooked || snapshot.engineLimpMode
              ? '#EF4444'
              : snapshot.damageSeverity === 'hurt'
              ? '#F59E0B'
              : '#94A3B8';
          lcdCtx.font = '700 11px monospace';
          lcdCtx.fillText(faultText, 44, 54);

          lcdTexture.needsUpdate = true;
        }
      }
    },
  };
}
