import * as THREE from 'three';
import { CHASSIS_BY_ID } from '../../content';
import type {
  BodyTemplateId,
  ICompiledVehicle,
  PartModuleCategory,
} from '../../core/types';
import { buildCockpit, type ICockpitRig } from './buildCockpit';
import {
  makePartMatrix,
  materialBank,
  mergeColoredGeometries,
  mergePlainGeometries,
  type IColoredGeometryPart,
  type IPlainGeometryPart,
} from './materialBank';
import { getRoadBodyProfile } from './roadBodyProfiles';

export interface IWheelTransformInput {
  position: THREE.Vector3;
  steerRad: number;
  camberRad: number;
  spinRad: number;
  brakeTempC: number;
  pulledOutM?: number;
}

export interface IAssembledCarRig {
  root: THREE.Group;
  /** Sprung chassis body group (shifts with rideHeight in Lab mode) */
  bodyGroup: THREE.Group;
  /** Main exterior group (3 DC shell + 5 DC rigid subparts) — hidden in Cockpit Cam */
  exteriorGroup: THREE.Group;
  /** Lightweight <=3 DC hood + mirrors exterior group — shown ONLY in Cockpit Cam */
  cockpitExteriorGroup: THREE.Group;
  /** 4 DC Open-Hood internals (engine, induction, cooling, suspension) — culled on track when hood closed */
  internalsGroup: THREE.Group;
  /** 4 DC Instanced wheels group (tires, hollow rims, rotors, calipers) */
  wheelsGroup: THREE.Group;
  /** Live Cockpit interior rig (7 DC Mobile Low / 9 DC Med-High & Desktop) */
  cockpitRig: ICockpitRig;

  // Hinged / detachable rigid subparts (5 DC)
  hoodPivot: THREE.Group;
  hoodMesh: THREE.Mesh;
  frontBumperMesh: THREE.Mesh;
  rearWingMesh: THREE.Mesh;
  diffuserMesh: THREE.Mesh;
  exhaustMesh: THREE.Mesh;
  /** True when build has a rear wing / diffuser equipped */
  hasRearWing: boolean;
  hasDiffuser: boolean;

  // Individual internal meshes for hood/pulled-wheel visibility
  engineInternalMesh: THREE.Mesh;
  inductionInternalMesh: THREE.Mesh;
  coolingInternalMesh: THREE.Mesh;
  suspensionInternalMesh: THREE.Mesh;

  // Taillight emissive material driven live by brakeLightOn
  taillightMaterial: THREE.MeshStandardMaterial;
  /** True if rotor diameter clashes with inner rim barrel */
  hasBrakeFitmentClash: boolean;
  /** Exhaust tip local anchor points (for backfire FX) */
  exhaustTipsLocal: THREE.Vector3[];
  /** Nominal wheel radii [FL, FR, RL, RR] */
  wheelRadiiM: [number, number, number, number];
  /** Meshes grouped by PartModuleCategory for Lab highlight pulse */
  moduleMaterials: Record<PartModuleCategory, THREE.MeshStandardMaterial[]>;

  /** Updates all 4 instanced wheel transforms & rotor thermal glow with zero GC */
  updateWheels(wheels: [IWheelTransformInput, IWheelTransformInput, IWheelTransformInput, IWheelTransformInput]): void;
  /** Returns current visible car draw calls (excluding cockpit interior) */
  getExteriorDrawCalls(): number;
  /** Deterministic GPU cleanup so 10+ Showroom swaps keep renderer.info.memory.geometries flat */
  dispose: () => void;
}

const COMPOUND_STRIPE_HEX: Record<string, string> = {
  Street: '#475569',
  'Semi-Slick': '#CBD5E1',
  'Hard Slick': '#F8FAFC',
  'Med Slick': '#FACC15',
  'Soft Slick': '#EF4444',
  Wet: '#38BDF8',
};

const RIM_COLOR_HEX: Record<string, { color: string; metalness: number; roughness: number }> = {
  Steel: { color: '#334155', metalness: 0.55, roughness: 0.55 },
  'Cast Alloy': { color: '#CBD5E1', metalness: 0.78, roughness: 0.28 },
  'Forged Alloy': { color: '#E2E8F0', metalness: 0.88, roughness: 0.2 },
  Magnesium: { color: '#D4A359', metalness: 0.82, roughness: 0.26 },
  Carbon: { color: '#1E242E', metalness: 0.45, roughness: 0.32 },
};

const EXHAUST_COLOR_HEX: Record<string, string> = {
  Steel: '#64748B',
  Stainless: '#CBD5E1',
  Titanium: '#60A5FA',
  Inconel: '#F59E0B',
};

function createExtrudedProfile(
  pointsXZ: Array<[number, number]>,
  width: number,
  bevelSize = 0.045
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pointsXZ[0][0], pointsXZ[0][1]);
  for (let i = 1; i < pointsXZ.length; i++) {
    shape.lineTo(pointsXZ[i][0], pointsXZ[i][1]);
  }
  shape.closePath();

  const extrudeDepth = Math.max(0.2, width - bevelSize * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelSegments: 1,
    steps: 1,
    bevelSize,
    bevelThickness: bevelSize,
  });

  geo.translate(0, 0, -extrudeDepth * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function resolveBodyTemplate(compiled: ICompiledVehicle): BodyTemplateId {
  if (compiled.bodyTemplate) return compiled.bodyTemplate;
  const id = compiled.build.chassisId;
  if (id.includes('kijang') || compiled.bodyStyle === 'minivan' || compiled.bodyStyle === 'pickup') {
    return 'mpv';
  }
  if (id.includes('civic') || compiled.bodyStyle === 'hatch' || compiled.bodyStyle === 'microcar') {
    return 'hatch';
  }
  if (id.includes('valenti') || id.includes('f400') || compiled.bodyStyle === 'wedge' || compiled.bodyStyle === 'prototype') {
    return 'wedge';
  }
  return 'sedan';
}

function resolveTemplateProfiles(
  template: BodyTemplateId,
  compiled: ICompiledVehicle,
  halfWb: number,
  frontZ: number,
  rearZ: number,
  bottomY: number
): {
  lower: Array<[number, number]>;
  cabin: Array<[number, number]>;
  cabinWidthRatio: number;
  hoodY: number;
  headlightY: number;
  taillightY: number;
  deckY: number;
} {
  const isWagon = compiled.bodyStyle === 'wagon' || compiled.build.chassisId.includes('touring');
  const roadBody = getRoadBodyProfile(
    isWagon ? 'wagon' : compiled.bodyStyle,
    halfWb,
    frontZ,
    rearZ,
    bottomY
  );
  if (roadBody && (template === 'mpv' || template === 'hatch' || template === 'sedan')) {
    return {
      lower: roadBody.body,
      cabin: roadBody.cabin,
      cabinWidthRatio: roadBody.cabinWidth,
      hoodY: roadBody.hoodHeight,
      headlightY: roadBody.headlightHeight,
      taillightY: roadBody.taillightHeight,
      deckY: roadBody.body[1][1],
    };
  }

  switch (template) {
    case 'mpv':
      return {
        lower: [
          [rearZ, bottomY + 0.14],
          [rearZ + 0.06, 1.12],
          [-halfWb * 0.9, 1.14],
          [halfWb * 0.72, 1.12],
          [frontZ - 0.14, 0.90],
          [frontZ, bottomY + 0.22],
          [frontZ - 0.08, bottomY],
          [rearZ + 0.08, bottomY],
        ],
        cabin: [
          [rearZ + 0.10, 1.10],
          [rearZ + 0.28, 1.74],
          [halfWb * 0.42, 1.74],
          [halfWb * 1.04, 1.08],
        ],
        cabinWidthRatio: 0.91,
        hoodY: 1.06,
        headlightY: 0.78,
        taillightY: 0.94,
        deckY: 1.12,
      };
    case 'hatch':
      return {
        lower: [
          [rearZ, bottomY + 0.12],
          [rearZ + 0.06, 0.86],
          [-halfWb * 0.58, 0.88],
          [halfWb * 0.56, 0.84],
          [frontZ - 0.16, 0.68],
          [frontZ, bottomY + 0.18],
          [frontZ - 0.08, bottomY],
          [rearZ + 0.08, bottomY],
        ],
        cabin: [
          [rearZ + 0.12, 0.84],
          [rearZ + 0.36, 1.35],
          [halfWb * 0.36, 1.33],
          [halfWb * 0.88, 0.82],
        ],
        cabinWidthRatio: 0.84,
        hoodY: 0.82,
        headlightY: 0.60,
        taillightY: 0.74,
        deckY: 0.86,
      };
    case 'wedge':
      return {
        lower: [
          [rearZ, bottomY + 0.10],
          [rearZ + 0.06, 0.76],
          [-halfWb * 0.35, 0.78],
          [halfWb * 0.45, 0.66],
          [frontZ - 0.28, 0.48],
          [frontZ, bottomY + 0.14],
          [frontZ - 0.08, bottomY],
          [rearZ + 0.08, bottomY],
        ],
        cabin: [
          [-halfWb * 0.68, 0.74],
          [-halfWb * 0.18, 1.11],
          [halfWb * 0.22, 1.10],
          [halfWb * 0.84, 0.62],
        ],
        cabinWidthRatio: 0.68,
        hoodY: 0.64,
        headlightY: 0.48,
        taillightY: 0.62,
        deckY: 0.76,
      };
    case 'sedan':
    default:
      return {
        lower: [
          [rearZ, bottomY + 0.12],
          [rearZ + 0.05, isWagon ? 0.94 : 0.82],
          [-halfWb * 0.72, isWagon ? 0.95 : 0.88],
          [halfWb * 0.68, 0.86],
          [frontZ - 0.14, 0.74],
          [frontZ, bottomY + 0.18],
          [frontZ - 0.08, bottomY],
          [rearZ + 0.08, bottomY],
        ],
        cabin: isWagon
          ? [
              [rearZ + 0.10, 0.92],
              [rearZ + 0.30, 1.42],
              [halfWb * 0.36, 1.42],
              [halfWb * 0.82, 0.84],
            ]
          : [
              [-halfWb * 0.94, 0.84],
              [-halfWb * 0.54, 1.38],
              [halfWb * 0.28, 1.38],
              [halfWb * 0.78, 0.84],
            ],
        cabinWidthRatio: isWagon ? 0.87 : 0.84,
        hoodY: 0.86,
        headlightY: 0.64,
        taillightY: isWagon ? 0.82 : 0.72,
        deckY: isWagon ? 0.94 : 0.82,
      };
  }
}

/**
 * Resolves engine bay local Z accurately by drivetrain layout (`FF/FR/AWD` front, `MR` mid, `RR` behind rear axle).
 */
function resolveEngineBayPosition(
  compiled: ICompiledVehicle,
  halfWb: number
): THREE.Vector3 {
  const drv = compiled.build.chassis.drivetrain;
  const hp = compiled.hardpoints.engineBay;
  if (drv === 'RR') {
    // Strictly behind rear axle (-halfWb)
    return new THREE.Vector3(0, Math.max(0.36, hp.y), -halfWb - 0.30);
  }
  if (drv === 'MR') {
    // Mid-engine bay directly behind cockpit and ahead of rear axle
    return new THREE.Vector3(0, Math.max(0.38, hp.y), -halfWb * 0.42);
  }
  // FF / FR / AWD: front engine bay
  return new THREE.Vector3(0, Math.max(0.42, hp.y), Math.max(halfWb * 0.68, hp.z));
}

/**
 * Builds the MODULUS v2 Phase 1 Low-Poly Modular Car Rig:
 * - Strictly **12 DC** in Chase Track (hood closed)
 * - Strictly **16 DC** in Lab (Open-Hood / Pulled-Wheel)
 * - Strictly **<= 3 DC** exterior (`1 DC` hood+mirrors) in Cockpit Cam
 * - Uses singleton `MaterialBank` + deterministic `dispose()` for flat VRAM across 10+ swaps
 */
export function buildAssembledCar(
  compiled: ICompiledVehicle,
  isMobile = false
): IAssembledCarRig {
  const { build, wheelbaseM, trackWidthM, hardpoints } = compiled;
  const template = resolveBodyTemplate(compiled);
  const halfWb = wheelbaseM * 0.5;
  const halfTrack = trackWidthM * 0.5;
  const bodyWidth = trackWidthM * 0.98;
  const roadGeometry = CHASSIS_BY_ID.get(build.chassisId)?.roadGeometry;
  const frontOverhang =
    roadGeometry?.frontOverhangM ?? (template === 'wedge' ? 0.86 : template === 'mpv' ? 0.82 : 0.80);
  const rearOverhang =
    roadGeometry?.rearOverhangM ?? (template === 'wedge' ? 0.84 : template === 'mpv' ? 0.88 : 0.78);
  const frontZ = halfWb + frontOverhang;
  const rearZ = -(halfWb + rearOverhang);
  const bottomY = roadGeometry?.collisionBottomM ?? (template === 'mpv' ? 0.22 : 0.14);

  const prof = resolveTemplateProfiles(template, compiled, halfWb, frontZ, rearZ, bottomY);
  const castShadows = !isMobile;

  const root = new THREE.Group();
  root.name = 'modulus_vehicle_root';

  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'vehicle_sprung_body';
  root.add(bodyGroup);

  const exteriorGroup = new THREE.Group();
  exteriorGroup.name = 'vehicle_exterior';
  bodyGroup.add(exteriorGroup);

  const internalsGroup = new THREE.Group();
  internalsGroup.name = 'vehicle_open_hood_internals';
  internalsGroup.visible = false;
  bodyGroup.add(internalsGroup);

  const wheelsGroup = new THREE.Group();
  wheelsGroup.name = 'vehicle_wheels_instanced';
  root.add(wheelsGroup);

  const cockpitExteriorGroup = new THREE.Group();
  cockpitExteriorGroup.name = 'vehicle_cockpit_exterior_lod';
  cockpitExteriorGroup.visible = false;
  bodyGroup.add(cockpitExteriorGroup);

  // Per-instance disposables (never includes MaterialBank cached resources)
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(res: T): T => {
    disposables.push(res);
    return res;
  };

  const moduleMaterials: Record<PartModuleCategory, THREE.MeshStandardMaterial[]> = {
    chassis: [],
    engine: [],
    drivetrain: [],
    suspension: [],
    tires: [],
    brakes: [],
    aero: [],
    cooling: [],
  };

  const registerMat = (
    cat: PartModuleCategory,
    params: THREE.MeshStandardMaterialParameters
  ): THREE.MeshStandardMaterial => {
    const mat = track(new THREE.MeshStandardMaterial(params));
    mat.userData.baseEmissiveHex = mat.emissive.getHex();
    mat.userData.baseEmissiveIntensity = mat.emissiveIntensity;
    moduleMaterials[cat].push(mat);
    return mat;
  };

  const isDryCarbonBody = build.aero.bodyPanelMaterial === 'Dry Carbon Fiber';
  const paintColor = isDryCarbonBody
    ? new THREE.Color(build.paintHex).lerp(new THREE.Color('#181C24'), 0.48)
    : new THREE.Color(build.paintHex);
  const accentColor = new THREE.Color(build.accentHex);
  const darkTrimHex = '#151922';
  const grilleHex = '#0C1018';
  const headlightHex = '#E0F2FE';

  // =========================================================================
  // 1. CHASSIS SHELL — STRICTLY 3 DRAW CALLS (Body + Glass + Un-Buried Taillights)
  // =========================================================================
  const shellParts: IColoredGeometryPart[] = [
    // Main sculpted low-poly lower body
    {
      geo: createExtrudedProfile(prof.lower, bodyWidth * 0.92, 0.05),
      color: paintColor,
    },
    // Widebody wheel arch fender haunches (front + rear)
    {
      geo: new THREE.BoxGeometry(bodyWidth * 1.04, 0.34, 0.86),
      color: paintColor,
      matrix: makePartMatrix(0, Math.max(0.42, hardpoints.wheelFL.y + 0.08), halfWb),
    },
    {
      geo: new THREE.BoxGeometry(bodyWidth * 1.06, 0.38, 0.94),
      color: paintColor,
      matrix: makePartMatrix(0, Math.max(0.45, hardpoints.wheelRL.y + 0.10), -halfWb),
    },
    // Roof cap panel
    {
      geo: new THREE.BoxGeometry(
        bodyWidth * prof.cabinWidthRatio * 0.86,
        0.045,
        Math.max(0.6, prof.cabin[2][0] - prof.cabin[1][0])
      ),
      color: paintColor,
      matrix: makePartMatrix(
        0,
        prof.cabin[2][1],
        (prof.cabin[2][0] + prof.cabin[1][0]) * 0.5
      ),
    },
    // Underbody flat floor pan + side skirts
    {
      geo: new THREE.BoxGeometry(bodyWidth * 0.88, 0.06, frontZ - rearZ - 0.18),
      color: darkTrimHex,
      matrix: makePartMatrix(0, bottomY, (frontZ + rearZ) * 0.5),
    },
    {
      geo: new THREE.BoxGeometry(0.10, 0.06, wheelbaseM - 0.70),
      color: darkTrimHex,
      matrix: makePartMatrix(bodyWidth * 0.50, bottomY + 0.02, 0),
    },
    {
      geo: new THREE.BoxGeometry(0.10, 0.06, wheelbaseM - 0.70),
      color: darkTrimHex,
      matrix: makePartMatrix(-bodyWidth * 0.50, bottomY + 0.02, 0),
    },
    // Headlights (left & right proud of nose)
    {
      geo: new THREE.BoxGeometry(0.32, 0.085, 0.07),
      color: headlightHex,
      matrix: makePartMatrix(bodyWidth * 0.34, prof.headlightY, frontZ - 0.02, 0, -0.15, 0),
    },
    {
      geo: new THREE.BoxGeometry(0.32, 0.085, 0.07),
      color: headlightHex,
      matrix: makePartMatrix(-bodyWidth * 0.34, prof.headlightY, frontZ - 0.02, 0, 0.15, 0),
    },
    // Left & right exterior wing mirrors
    {
      geo: new THREE.BoxGeometry(0.15, 0.08, 0.11),
      color: paintColor,
      matrix: makePartMatrix(bodyWidth * 0.52, prof.hoodY + 0.08, halfWb * 0.42),
    },
    {
      geo: new THREE.BoxGeometry(0.15, 0.08, 0.11),
      color: paintColor,
      matrix: makePartMatrix(-bodyWidth * 0.52, prof.hoodY + 0.08, halfWb * 0.42),
    },
  ];

  // Bespoke per-template / per-hero grille & styling cues
  if (template === 'mpv') {
    // Takeda Kijang Reborn 2.4D: bold 3-bar horizontal slatted chrome/dark grille + roof rails
    for (let s = 0; s < 3; s++) {
      shellParts.push({
        geo: new THREE.BoxGeometry(bodyWidth * 0.58, 0.045, 0.06),
        color: s === 0 ? '#CBD5E1' : grilleHex,
        matrix: makePartMatrix(0, prof.headlightY - 0.08 + s * 0.065, frontZ + 0.015),
      });
    }
  } else if (compiled.build.chassisId.includes('bmk')) {
    // BMK M540 Touring: signature twin kidney grille
    shellParts.push(
      {
        geo: new THREE.BoxGeometry(0.24, 0.14, 0.06),
        color: grilleHex,
        matrix: makePartMatrix(0.16, prof.headlightY - 0.04, frontZ + 0.015),
      },
      {
        geo: new THREE.BoxGeometry(0.24, 0.14, 0.06),
        color: grilleHex,
        matrix: makePartMatrix(-0.16, prof.headlightY - 0.04, frontZ + 0.015),
      }
    );
  } else if (template === 'wedge') {
    // Scuderia Valenti F400: twin side air intakes + louvered rear engine deck
    shellParts.push(
      {
        geo: new THREE.BoxGeometry(0.12, 0.24, 0.52),
        color: grilleHex,
        matrix: makePartMatrix(bodyWidth * 0.47, 0.50, -halfWb * 0.26),
      },
      {
        geo: new THREE.BoxGeometry(0.12, 0.24, 0.52),
        color: grilleHex,
        matrix: makePartMatrix(-bodyWidth * 0.47, 0.50, -halfWb * 0.26),
      },
      {
        geo: new THREE.BoxGeometry(bodyWidth * 0.56, 0.03, 0.62),
        color: darkTrimHex,
        matrix: makePartMatrix(0, prof.deckY + 0.015, -halfWb * 0.52),
      }
    );
  } else {
    // Hatch (Civic Type-R) & Sedan (Evo IX): wide aggressive intercooler grille + accent trim
    shellParts.push(
      {
        geo: new THREE.BoxGeometry(bodyWidth * 0.62, 0.16, 0.06),
        color: grilleHex,
        matrix: makePartMatrix(0, prof.headlightY - 0.10, frontZ + 0.015),
      },
      {
        geo: new THREE.BoxGeometry(bodyWidth * 0.64, 0.025, 0.07),
        color: accentColor,
        matrix: makePartMatrix(0, prof.headlightY - 0.01, frontZ + 0.018),
      }
    );
  }

  // Optional Roll Cage baked into shell (0 extra draw calls!)
  if (build.chassis.rollCage !== 'None') {
    const cageHex = build.chassis.rollCage === 'Full FIA Welded' ? '#F59E0B' : '#94A3B8';
    const cageW = bodyWidth * prof.cabinWidthRatio * 0.80;
    const cageH = prof.cabin[2][1] - 0.38;
    const hoopZ = -halfWb * 0.32;
    shellParts.push(
      {
        geo: new THREE.CylinderGeometry(0.024, 0.024, cageH, 6),
        color: cageHex,
        matrix: makePartMatrix(cageW * 0.46, 0.36 + cageH * 0.5, hoopZ),
      },
      {
        geo: new THREE.CylinderGeometry(0.024, 0.024, cageH, 6),
        color: cageHex,
        matrix: makePartMatrix(-cageW * 0.46, 0.36 + cageH * 0.5, hoopZ),
      },
      {
        geo: new THREE.CylinderGeometry(0.024, 0.024, cageW * 0.92, 6),
        color: cageHex,
        matrix: makePartMatrix(0, 0.36 + cageH, hoopZ, 0, 0, Math.PI / 2),
      }
    );
  }

  const shellMat = registerMat('chassis', {
    color: '#FFFFFF',
    vertexColors: true,
    roughness: isDryCarbonBody ? 0.36 : 0.30,
    metalness: isDryCarbonBody ? 0.40 : 0.50,
    flatShading: true,
  });
  const shellGeo = track(mergeColoredGeometries(shellParts, true));
  const shellMesh = new THREE.Mesh(shellGeo, shellMat);
  shellMesh.name = 'chassis_shell_body';
  shellMesh.castShadow = castShadows;
  shellMesh.receiveShadow = true;
  exteriorGroup.add(shellMesh); // DC #1

  // DC #2: Greenhouse canopy glass
  const glassMat = materialBank.getMaterial('car:glassMat', () =>
    new THREE.MeshStandardMaterial({
      color: '#0C1422',
      roughness: 0.08,
      metalness: 0.88,
      transparent: true,
      opacity: 0.54,
      flatShading: true,
    })
  );
  const cabinGeo = track(createExtrudedProfile(prof.cabin, bodyWidth * prof.cabinWidthRatio, 0.032));
  const cabinMesh = new THREE.Mesh(cabinGeo, glassMat);
  cabinMesh.name = 'chassis_shell_glass';
  exteriorGroup.add(cabinMesh); // DC #2

  // DC #3: Un-buried emissive taillights strictly proud of rear fascia (z = rearZ - 0.032)
  const taillightMaterial = track(
    new THREE.MeshStandardMaterial({
      color: '#EF4444',
      emissive: '#FF1E2D',
      emissiveIntensity: 0.85,
      roughness: 0.2,
    })
  );
  const tlParts: IPlainGeometryPart[] =
    template === 'wedge'
      ? [
          // Twin round supercar lamps on each side
          { geo: new THREE.CylinderGeometry(0.052, 0.052, 0.05, 10), matrix: makePartMatrix(bodyWidth * 0.34, prof.taillightY, rearZ - 0.028, Math.PI / 2) },
          { geo: new THREE.CylinderGeometry(0.052, 0.052, 0.05, 10), matrix: makePartMatrix(bodyWidth * 0.22, prof.taillightY, rearZ - 0.028, Math.PI / 2) },
          { geo: new THREE.CylinderGeometry(0.052, 0.052, 0.05, 10), matrix: makePartMatrix(-bodyWidth * 0.34, prof.taillightY, rearZ - 0.028, Math.PI / 2) },
          { geo: new THREE.CylinderGeometry(0.052, 0.052, 0.05, 10), matrix: makePartMatrix(-bodyWidth * 0.22, prof.taillightY, rearZ - 0.028, Math.PI / 2) },
        ]
      : [
          // Clean left + right lamp housings + slim center lightbar, strictly proud of rearZ
          { geo: new THREE.BoxGeometry(bodyWidth * 0.28, 0.11, 0.055), matrix: makePartMatrix(bodyWidth * 0.32, prof.taillightY, rearZ - 0.030) },
          { geo: new THREE.BoxGeometry(bodyWidth * 0.28, 0.11, 0.055), matrix: makePartMatrix(-bodyWidth * 0.32, prof.taillightY, rearZ - 0.030) },
          { geo: new THREE.BoxGeometry(bodyWidth * 0.38, 0.04, 0.045), matrix: makePartMatrix(0, prof.taillightY, rearZ - 0.028) },
        ];
  const tlGeo = track(mergePlainGeometries(tlParts, true));
  const tlMesh = new THREE.Mesh(tlGeo, taillightMaterial);
  tlMesh.name = 'chassis_shell_taillights';
  exteriorGroup.add(tlMesh); // DC #3

  // =========================================================================
  // 2. 5 HINGED / DETACHABLE RIGID SUBPARTS (5 DRAW CALLS)
  // =========================================================================
  const aeroMat = registerMat('aero', {
    color: '#FFFFFF',
    vertexColors: true,
    roughness: 0.38,
    metalness: 0.38,
    flatShading: true,
  });

  // DC #4: Hinged Hood panel (opens upward on hoodOpen in Lab; flops/detaches on front damage)
  const isMidRearEngine = build.chassis.drivetrain === 'MR' || build.chassis.drivetrain === 'RR';
  const hoodLen = isMidRearEngine ? 0.78 : Math.max(0.75, frontZ - halfWb * 0.58);
  const hoodPivotZ = isMidRearEngine ? -halfWb * 0.10 : frontZ - hoodLen;
  const hoodPivotY = isMidRearEngine ? prof.deckY + 0.02 : prof.hoodY + 0.015;
  const hoodCenterOffsetZ = isMidRearEngine ? -hoodLen * 0.5 : hoodLen * 0.5;

  const hoodPivot = new THREE.Group();
  hoodPivot.name = 'subpart_hood_pivot';
  hoodPivot.position.set(0, hoodPivotY, hoodPivotZ);
  exteriorGroup.add(hoodPivot);

  const hoodParts: IColoredGeometryPart[] = [
    {
      geo: new THREE.BoxGeometry(bodyWidth * 0.74, 0.038, hoodLen),
      color: paintColor,
      matrix: makePartMatrix(0, 0, hoodCenterOffsetZ),
    },
    {
      geo: new THREE.BoxGeometry(bodyWidth * 0.14, 0.042, hoodLen * 0.84),
      color: accentColor,
      matrix: makePartMatrix(0, 0.004, hoodCenterOffsetZ),
    },
  ];
  const hoodGeo = track(mergeColoredGeometries(hoodParts, true));
  const hoodMesh = new THREE.Mesh(hoodGeo, shellMat);
  hoodMesh.name = 'subpart_hood';
  hoodMesh.castShadow = castShadows;
  hoodPivot.add(hoodMesh); // DC #4

  // DC #5: Front Bumper + Splitter
  const hasSplitter = build.aero.frontSplitter !== 'None';
  const splitDepth =
    build.aero.frontSplitter === 'GT Pro'
      ? 0.38
      : build.aero.frontSplitter === 'Track Blade'
      ? 0.26
      : hasSplitter
      ? 0.16
      : 0.08;
  const bumperParts: IColoredGeometryPart[] = [
    {
      geo: new THREE.BoxGeometry(bodyWidth * 0.96, 0.16, 0.14),
      color: paintColor,
      matrix: makePartMatrix(0, bottomY + 0.12, frontZ + 0.02),
    },
    {
      geo: new THREE.BoxGeometry(
        hasSplitter ? bodyWidth * 1.04 : bodyWidth * 0.92,
        0.036,
        splitDepth
      ),
      color: '#191E28',
      matrix: makePartMatrix(0, bottomY + 0.01, frontZ + splitDepth * 0.35),
    },
  ];
  if (hasSplitter) {
    bumperParts.push({
      geo: new THREE.BoxGeometry(bodyWidth * 1.05, 0.018, 0.035),
      color: accentColor,
      matrix: makePartMatrix(0, bottomY + 0.025, frontZ + splitDepth * 0.80),
    });
  }
  const frontBumperGeo = track(mergeColoredGeometries(bumperParts, true));
  const frontBumperMesh = new THREE.Mesh(frontBumperGeo, aeroMat);
  frontBumperMesh.name = 'subpart_front_bumper';
  frontBumperMesh.castShadow = castShadows;
  exteriorGroup.add(frontBumperMesh); // DC #5

  // DC #6: Rear Wing
  const hasRearWing = build.aero.rearWing !== 'None';
  const wingParts: IColoredGeometryPart[] = [];
  if (hasRearWing) {
    const wingPitchRad = (build.aero.wingAngleDeg * Math.PI) / 180;
    const wingZ = rearZ + 0.12;
    const deckY = prof.deckY;
    if (build.aero.rearWing === 'Ducktail') {
      wingParts.push({
        geo: new THREE.BoxGeometry(bodyWidth * 0.88, 0.11, 0.22),
        color: paintColor,
        matrix: makePartMatrix(0, deckY + 0.06, wingZ - 0.04, -0.35 - wingPitchRad * 0.5),
      });
    } else {
      const isSwan = build.aero.rearWing === 'Swan-Neck Dual Element';
      const wingSpan = isSwan ? bodyWidth * 1.06 : bodyWidth * 0.98;
      const wingY = deckY + (isSwan ? 0.32 : 0.24);
      const pylonH = wingY - deckY;
      wingParts.push(
        {
          geo: new THREE.BoxGeometry(0.034, pylonH, 0.16),
          color: '#191E28',
          matrix: makePartMatrix(0.36, deckY + pylonH * 0.5, wingZ),
        },
        {
          geo: new THREE.BoxGeometry(0.034, pylonH, 0.16),
          color: '#191E28',
          matrix: makePartMatrix(-0.36, deckY + pylonH * 0.5, wingZ),
        },
        {
          geo: new THREE.BoxGeometry(wingSpan, 0.036, 0.28),
          color: '#191E28',
          matrix: makePartMatrix(0, wingY, wingZ - 0.05, wingPitchRad),
        },
        {
          geo: new THREE.BoxGeometry(0.030, isSwan ? 0.24 : 0.18, 0.38),
          color: accentColor,
          matrix: makePartMatrix(wingSpan * 0.5, wingY + 0.02, wingZ - 0.06, wingPitchRad),
        },
        {
          geo: new THREE.BoxGeometry(0.030, isSwan ? 0.24 : 0.18, 0.38),
          color: accentColor,
          matrix: makePartMatrix(-wingSpan * 0.5, wingY + 0.02, wingZ - 0.06, wingPitchRad),
        }
      );
    }
  }
  const rearWingGeo = track(mergeColoredGeometries(wingParts, true));
  const rearWingMesh = new THREE.Mesh(rearWingGeo, aeroMat);
  rearWingMesh.name = 'subpart_rear_wing';
  rearWingMesh.visible = hasRearWing;
  rearWingMesh.castShadow = castShadows;
  exteriorGroup.add(rearWingMesh); // DC #6

  // DC #7: Rear Diffuser
  const hasDiffuser = build.aero.rearDiffuser !== 'None';
  const diffParts: IColoredGeometryPart[] = [];
  if (hasDiffuser) {
    const isDeep = build.aero.rearDiffuser === 'Deep Venturi';
    const finCount = isDeep ? 5 : 3;
    const finH = isDeep ? 0.16 : 0.10;
    const finLen = isDeep ? 0.42 : 0.28;
    diffParts.push({
      geo: new THREE.BoxGeometry(bodyWidth * 0.74, 0.045, finLen),
      color: '#191E28',
      matrix: makePartMatrix(0, bottomY + 0.03, rearZ - finLen * 0.12, -0.22),
    });
    const spanW = bodyWidth * 0.62;
    for (let f = 0; f < finCount; f++) {
      const fx = -spanW * 0.5 + (spanW * f) / (finCount - 1);
      diffParts.push({
        geo: new THREE.BoxGeometry(0.024, finH, finLen),
        color: '#191E28',
        matrix: makePartMatrix(fx, bottomY + 0.02, rearZ - finLen * 0.12),
      });
    }
  }
  const diffuserGeo = track(mergeColoredGeometries(diffParts, true));
  const diffuserMesh = new THREE.Mesh(diffuserGeo, aeroMat);
  diffuserMesh.name = 'subpart_diffuser';
  diffuserMesh.visible = hasDiffuser;
  exteriorGroup.add(diffuserMesh); // DC #7

  // DC #8: Exhaust Pipes & Rear Tips
  const exhMat = registerMat('engine', {
    color: EXHAUST_COLOR_HEX[build.engine.exhaustMaterial] ?? '#CBD5E1',
    roughness: 0.26,
    metalness: 0.88,
    flatShading: true,
  });
  const exhaustTipsLocal: THREE.Vector3[] = [];
  const tipOffsetsX =
    build.engine.layout === 'V8'
      ? [-0.40, -0.28, 0.28, 0.40]
      : template === 'hatch'
      ? [-0.08, 0.0, 0.08]
      : [-0.34, 0.34];
  const exhParts: IPlainGeometryPart[] = [];
  for (const tx of tipOffsetsX) {
    exhParts.push({
      geo: new THREE.CylinderGeometry(0.044, 0.048, 0.24, 8),
      matrix: makePartMatrix(tx, bottomY + 0.08, rearZ - 0.04, Math.PI / 2),
    });
    exhaustTipsLocal.push(new THREE.Vector3(tx, bottomY + 0.08, rearZ - 0.16));
  }
  const exhaustGeo = track(mergePlainGeometries(exhParts, true));
  const exhaustMesh = new THREE.Mesh(exhaustGeo, exhMat);
  exhaustMesh.name = 'subpart_exhaust';
  exteriorGroup.add(exhaustMesh); // DC #8

  // =========================================================================
  // 3. 4 INSTANCED WHEELS — STRICTLY 4 DRAW CALLS (Tires, Hollow Rims, Rotors, Calipers)
  // =========================================================================
  const avgWheelR = (compiled.wheelRadiusFrontM + compiled.wheelRadiusRearM) * 0.5;
  const avgTireW =
    ((build.wheelsAndTires.tireWidthFrontMm + build.wheelsAndTires.tireWidthRearMm) * 0.5) / 1000;
  const rimRadiusM = (build.wheelsAndTires.rimDiameterIn * 0.0254) / 2;
  const rawRotorRadiusM = (build.brakes.rotorDiameterMm / 1000) * 0.5;
  // Detect wheel-brake fitment clash: rotor too large for rim inner barrel
  const hasBrakeFitmentClash = rawRotorRadiusM > rimRadiusM * 0.84;
  const visualRotorRadiusM = hasBrakeFitmentClash
    ? Math.min(rimRadiusM * 0.96, rawRotorRadiusM)
    : Math.min(rimRadiusM * 0.84, rawRotorRadiusM);

  const tireMat = registerMat('tires', {
    color: '#FFFFFF',
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.05,
    flatShading: true,
  });
  const stripeHex = COMPOUND_STRIPE_HEX[build.wheelsAndTires.tireCompound] ?? '#CBD5E1';
  const tireParts: IColoredGeometryPart[] = [
    // Hollow outer tire sidewall/tread (openEnded cylinder + inner sidewall rings so rim cavity stays hollow!)
    {
      geo: new THREE.CylinderGeometry(avgWheelR, avgWheelR, avgTireW, 16, 1, true),
      color: '#171A21',
      matrix: makePartMatrix(0, 0, 0, 0, 0, Math.PI / 2),
    },
    {
      geo: new THREE.RingGeometry(rimRadiusM, avgWheelR, 16),
      color: '#171A21',
      matrix: makePartMatrix(avgTireW * 0.5, 0, 0, 0, Math.PI / 2, 0),
    },
    {
      geo: new THREE.RingGeometry(rimRadiusM, avgWheelR, 16),
      color: '#171A21',
      matrix: makePartMatrix(-avgTireW * 0.5, 0, 0, 0, -Math.PI / 2, 0),
    },
    // Compound identification stripe on both sides (works for left & right instanced wheels)
    {
      geo: new THREE.RingGeometry(rimRadiusM * 1.05, rimRadiusM * 1.14, 16),
      color: stripeHex,
      matrix: makePartMatrix(avgTireW * 0.5 + 0.002, 0, 0, 0, Math.PI / 2, 0),
    },
    {
      geo: new THREE.RingGeometry(rimRadiusM * 1.05, rimRadiusM * 1.14, 16),
      color: stripeHex,
      matrix: makePartMatrix(-(avgTireW * 0.5 + 0.002), 0, 0, 0, -Math.PI / 2, 0),
    },
  ];
  const tireGeo = track(mergeColoredGeometries(tireParts, true));
  const tiresInstanced = new THREE.InstancedMesh(tireGeo, tireMat, 4);
  tiresInstanced.name = 'wheels_tires';
  tiresInstanced.castShadow = castShadows;
  tiresInstanced.receiveShadow = true;
  tiresInstanced.frustumCulled = false;
  wheelsGroup.add(tiresInstanced); // DC #9

  // DC #10: Hollow openEnded: true Rim Barrel + Spokes + Center Lock Nut (reveals rotors & calipers!)
  const rimSpec = RIM_COLOR_HEX[build.wheelsAndTires.rimMaterial] ?? RIM_COLOR_HEX['Cast Alloy'];
  const rimMat = registerMat('tires', {
    color: rimSpec.color,
    roughness: rimSpec.roughness,
    metalness: rimSpec.metalness,
    side: THREE.DoubleSide,
    flatShading: true,
  });
  const spokeCount =
    build.wheelsAndTires.rimMaterial === 'Carbon'
      ? 5
      : build.wheelsAndTires.rimMaterial === 'Forged Alloy'
      ? 7
      : 6;
  const rimParts: IPlainGeometryPart[] = [
    // Hollow openEnded: true cylinder barrel!
    {
      geo: new THREE.CylinderGeometry(rimRadiusM, rimRadiusM, avgTireW * 0.92, 14, 1, true),
      matrix: makePartMatrix(0, 0, 0, 0, 0, Math.PI / 2),
    },
    // Center lock nut
    {
      geo: new THREE.CylinderGeometry(0.040, 0.046, 0.05, 6),
      matrix: makePartMatrix(avgTireW * 0.42, 0, 0, 0, 0, Math.PI / 2),
    },
  ];
  for (let s = 0; s < spokeCount; s++) {
    rimParts.push({
      geo: new THREE.BoxGeometry(0.024, rimRadiusM * 1.84, 0.032),
      matrix: makePartMatrix(avgTireW * 0.40, 0, 0, (s / spokeCount) * Math.PI, 0, 0),
    });
  }
  const rimGeo = track(mergePlainGeometries(rimParts, true));
  const rimsInstanced = new THREE.InstancedMesh(rimGeo, rimMat, 4);
  rimsInstanced.name = 'wheels_rims';
  rimsInstanced.frustumCulled = false;
  wheelsGroup.add(rimsInstanced); // DC #10

  // DC #11: Spinning Brake Rotors (InstancedMesh, count 4)
  const rotorBaseHex = build.brakes.rotorMaterial === 'Carbon-Ceramic' ? '#334155' : '#94A3B8';
  const rotorMat = registerMat('brakes', {
    color: '#FFFFFF',
    roughness: 0.34,
    metalness: 0.76,
    flatShading: true,
  });
  const rotorGeo = track(new THREE.CylinderGeometry(visualRotorRadiusM, visualRotorRadiusM, 0.030, 16));
  rotorGeo.rotateZ(Math.PI / 2);
  const rotorsInstanced = new THREE.InstancedMesh(rotorGeo, rotorMat, 4);
  rotorsInstanced.name = 'wheels_rotors';
  rotorsInstanced.frustumCulled = false;
  const rotorBaseColor = new THREE.Color(rotorBaseHex);
  for (let i = 0; i < 4; i++) {
    rotorsInstanced.setColorAt(i, rotorBaseColor);
  }
  if (rotorsInstanced.instanceColor) rotorsInstanced.instanceColor.needsUpdate = true;
  wheelsGroup.add(rotorsInstanced); // DC #11

  // DC #12: Non-Spinning Brake Calipers (InstancedMesh, count 4; tints/clips bright red on fitment clash!)
  const caliperHex = hasBrakeFitmentClash
    ? '#FF1E2D'
    : build.brakes.caliperPistons === '8-Pot Monoblock'
    ? '#F59E0B'
    : build.brakes.caliperPistons === '6-Pot'
    ? '#EF4444'
    : build.brakes.caliperPistons === '4-Pot'
    ? '#00F0FF'
    : '#64748B';
  const caliperMat = registerMat('brakes', {
    color: caliperHex,
    emissive: hasBrakeFitmentClash ? '#FF1E2D' : '#000000',
    emissiveIntensity: hasBrakeFitmentClash ? 1.4 : 0,
    roughness: 0.30,
    metalness: 0.58,
    flatShading: true,
  });
  const calScale =
    build.brakes.caliperPistons === '8-Pot Monoblock'
      ? 1.25
      : build.brakes.caliperPistons === '6-Pot'
      ? 1.10
      : 0.92;
  const calGeo = track(
    new THREE.BoxGeometry(0.072, 0.145 * calScale, 0.105 * calScale)
  );
  const calipersInstanced = new THREE.InstancedMesh(calGeo, caliperMat, 4);
  calipersInstanced.name = 'wheels_calipers';
  calipersInstanced.frustumCulled = false;
  wheelsGroup.add(calipersInstanced); // DC #12

  // =========================================================================
  // 4. 4 OPEN-HOOD / PULLED-WHEEL INTERNALS (4 DRAW CALLS; CULLED ON TRACK)
  // =========================================================================
  const engPos = resolveEngineBayPosition(compiled, halfWb);
  const dispFactor = 0.78 + (build.engine.displacementL / 6.2) * 0.50;

  // DC #13: Engine Block + Valve Cover
  const blockHex =
    build.engine.blockMaterial === 'Billet Magnesium'
      ? '#D4AF37'
      : build.engine.blockMaterial === 'Cast Iron'
      ? '#475569'
      : '#CBD5E1';
  const coverHex =
    compiled.propulsion === 'diesel'
      ? '#334155'
      : compiled.propulsion === 'mild_hybrid_48v'
      ? '#F97316'
      : build.engine.ecuTune === 'Qualifying Attack'
      ? '#EF4444'
      : '#00F0FF';
  const engParts: IColoredGeometryPart[] = [];
  if (build.engine.layout === 'V8' || build.engine.layout === 'V6') {
    engParts.push(
      {
        geo: new THREE.BoxGeometry(0.22, 0.24, 0.44 * dispFactor),
        color: blockHex,
        matrix: makePartMatrix(engPos.x + 0.14, engPos.y + 0.05, engPos.z, 0, 0, -0.45),
      },
      {
        geo: new THREE.BoxGeometry(0.22, 0.24, 0.44 * dispFactor),
        color: blockHex,
        matrix: makePartMatrix(engPos.x - 0.14, engPos.y + 0.05, engPos.z, 0, 0, 0.45),
      }
    );
  } else {
    engParts.push({
      geo: new THREE.BoxGeometry(0.28, 0.30, 0.46 * dispFactor),
      color: blockHex,
      matrix: makePartMatrix(engPos.x, engPos.y, engPos.z),
    });
  }
  engParts.push({
    geo: new THREE.BoxGeometry(0.30, 0.07, 0.34 * dispFactor),
    color: coverHex,
    matrix: makePartMatrix(engPos.x, engPos.y + 0.17, engPos.z),
  });
  const engineInternalMat = registerMat('engine', {
    color: '#FFFFFF',
    vertexColors: true,
    roughness: 0.36,
    metalness: 0.72,
    flatShading: true,
  });
  const engineInternalGeo = track(mergeColoredGeometries(engParts, true));
  const engineInternalMesh = new THREE.Mesh(engineInternalGeo, engineInternalMat);
  engineInternalMesh.name = 'internal_engine_block';
  internalsGroup.add(engineInternalMesh); // DC #13

  // DC #14: Induction / FMIC / Drivetrain
  const indParts: IColoredGeometryPart[] = [
    {
      geo: new THREE.BoxGeometry(0.26, 0.22, 0.40),
      color: '#64748B',
      matrix: makePartMatrix(hardpoints.gearbox.x, hardpoints.gearbox.y, hardpoints.gearbox.z),
    },
  ];
  if (build.engine.aspiration === 'Single Turbo' || build.engine.aspiration === 'Twin-Turbo') {
    indParts.push(
      {
        geo: new THREE.TorusGeometry(0.072, 0.030, 6, 10),
        color: '#F59E0B',
        matrix: makePartMatrix(engPos.x + 0.22, engPos.y + 0.12, engPos.z + 0.12),
      },
      {
        geo: new THREE.BoxGeometry(0.68, 0.18, 0.07),
        color: '#CBD5E1',
        matrix: makePartMatrix(0, bottomY + 0.16, frontZ - 0.10),
      }
    );
    if (build.engine.aspiration === 'Twin-Turbo') {
      indParts.push({
        geo: new THREE.TorusGeometry(0.072, 0.030, 6, 10),
        color: '#F59E0B',
        matrix: makePartMatrix(engPos.x - 0.22, engPos.y + 0.12, engPos.z + 0.12),
      });
    }
  } else {
    indParts.push({
      geo: new THREE.BoxGeometry(0.24, 0.12, 0.30),
      color: '#94A3B8',
      matrix: makePartMatrix(engPos.x, engPos.y + 0.22, engPos.z),
    });
  }
  const inductionInternalMat = registerMat('drivetrain', {
    color: '#FFFFFF',
    vertexColors: true,
    roughness: 0.38,
    metalness: 0.72,
    flatShading: true,
  });
  const inductionInternalGeo = track(mergeColoredGeometries(indParts, true));
  const inductionInternalMesh = new THREE.Mesh(inductionInternalGeo, inductionInternalMat);
  inductionInternalMesh.name = 'internal_induction';
  internalsGroup.add(inductionInternalMesh); // DC #14

  // DC #15: Cooling Radiator + Fuel Cell
  const radScale =
    build.fuelAndCooling.radiatorSpec === 'Endurance Spec'
      ? 1.24
      : build.fuelAndCooling.radiatorSpec === 'Dual-Pass Aluminum'
      ? 1.10
      : build.fuelAndCooling.radiatorSpec === 'Compact'
      ? 0.78
      : 0.96;
  const coolParts: IColoredGeometryPart[] = [
    {
      geo: new THREE.BoxGeometry(0.72 * radScale, 0.26 * radScale, 0.07),
      color: '#93C5FD',
      matrix: makePartMatrix(0, bottomY + 0.22, frontZ - 0.16, 0.20),
    },
    {
      geo: new THREE.BoxGeometry(0.54, 0.22, 0.40),
      color: '#DC2626',
      matrix: makePartMatrix(hardpoints.fuelCell.x, hardpoints.fuelCell.y, hardpoints.fuelCell.z),
    },
  ];
  const coolingInternalMat = registerMat('cooling', {
    color: '#FFFFFF',
    vertexColors: true,
    roughness: 0.36,
    metalness: 0.65,
    flatShading: true,
  });
  const coolingInternalGeo = track(mergeColoredGeometries(coolParts, true));
  const coolingInternalMesh = new THREE.Mesh(coolingInternalGeo, coolingInternalMat);
  coolingInternalMesh.name = 'internal_cooling';
  internalsGroup.add(coolingInternalMesh); // DC #15

  // DC #16: 4-Corner Suspension Wishbones & Coilovers
  const susParts: IColoredGeometryPart[] = [];
  for (let i = 0; i < 4; i++) {
    const wp = compiled.wheelPositionsLocal[i];
    const signX = wp.x >= 0 ? 1 : -1;
    susParts.push(
      {
        geo: new THREE.BoxGeometry(0.36, 0.032, 0.13),
        color: '#94A3B8',
        matrix: makePartMatrix(signX * (halfTrack - 0.24), wp.y - 0.02, wp.z),
      },
      {
        geo: new THREE.CylinderGeometry(0.034, 0.034, 0.24, 6),
        color: '#F59E0B',
        matrix: makePartMatrix(signX * (halfTrack - 0.22), wp.y + 0.13, wp.z, 0, 0, signX * 0.22),
      }
    );
  }
  const suspensionInternalMat = registerMat('suspension', {
    color: '#FFFFFF',
    vertexColors: true,
    roughness: 0.40,
    metalness: 0.68,
    flatShading: true,
  });
  const suspensionInternalGeo = track(mergeColoredGeometries(susParts, true));
  const suspensionInternalMesh = new THREE.Mesh(suspensionInternalGeo, suspensionInternalMat);
  suspensionInternalMesh.name = 'internal_suspension';
  internalsGroup.add(suspensionInternalMesh); // DC #16

  // =========================================================================
  // 5. COCKPIT CAM EXTERIOR LOD (1 DC: Hood + Side Mirrors ONLY, strictly <= 3 DC!)
  // =========================================================================
  const cockpitExtParts: IColoredGeometryPart[] = [
    {
      geo: new THREE.BoxGeometry(bodyWidth * 0.76, 0.035, 0.88),
      color: paintColor,
      matrix: makePartMatrix(0, prof.hoodY, halfWb * 0.85, 0.08),
    },
    {
      geo: new THREE.BoxGeometry(0.15, 0.08, 0.11),
      color: paintColor,
      matrix: makePartMatrix(bodyWidth * 0.52, prof.hoodY + 0.08, halfWb * 0.42),
    },
    {
      geo: new THREE.BoxGeometry(0.15, 0.08, 0.11),
      color: paintColor,
      matrix: makePartMatrix(-bodyWidth * 0.52, prof.hoodY + 0.08, halfWb * 0.42),
    },
  ];
  const cockpitExtGeo = track(mergeColoredGeometries(cockpitExtParts, true));
  const cockpitExtMesh = new THREE.Mesh(cockpitExtGeo, shellMat);
  cockpitExtMesh.name = 'cockpit_exterior_hood_mirrors';
  cockpitExteriorGroup.add(cockpitExtMesh); // 1 DC!

  // =========================================================================
  // 6. COCKPIT INTERIOR RIG (7 DC Low / 9 DC Med-High & Desktop)
  // =========================================================================
  const cockpitRig = buildCockpit(compiled, track);
  cockpitRig.group.visible = false;
  bodyGroup.add(cockpitRig.group);

  // Zero-alloc scratch objects for instanced wheel matrix updates
  const _m = new THREE.Matrix4();
  const _qKnuckle = new THREE.Quaternion();
  const _qSpin = new THREE.Quaternion();
  const _qFlip = new THREE.Quaternion();
  const _qFinal = new THREE.Quaternion();
  const _e = new THREE.Euler(0, 0, 0, 'YXZ');
  const _pos = new THREE.Vector3();
  const _offset = new THREE.Vector3();
  const _scale = new THREE.Vector3();
  const _tmpColor = new THREE.Color();
  const _brakeGlowColor = new THREE.Color('#FF4500');
  const _brakeHotColor = new THREE.Color('#FFB020');

  const wheelRadiiM: [number, number, number, number] = [
    compiled.wheelRadiusFrontM,
    compiled.wheelRadiusFrontM,
    compiled.wheelRadiusRearM,
    compiled.wheelRadiusRearM,
  ];
  const wheelWidthsM: [number, number, number, number] = [
    build.wheelsAndTires.tireWidthFrontMm / 1000,
    build.wheelsAndTires.tireWidthFrontMm / 1000,
    build.wheelsAndTires.tireWidthRearMm / 1000,
    build.wheelsAndTires.tireWidthRearMm / 1000,
  ];

  const updateWheels = (
    wheels: [IWheelTransformInput, IWheelTransformInput, IWheelTransformInput, IWheelTransformInput]
  ) => {
    for (let i = 0; i < 4; i++) {
      const w = wheels[i];
      const isLeft = i === 0 || i === 2;
      const isFront = i < 2;
      const outerSign = isLeft ? 1 : -1;
      const rScale = wheelRadiiM[i] / Math.max(0.1, avgWheelR);
      const wScale = wheelWidthsM[i] / Math.max(0.08, avgTireW);
      const pullX = (w.pulledOutM ?? 0) * outerSign;

      // Knuckle orientation: steer around +Y, camber around ±Z
      const rotZ = isLeft ? -w.camberRad : w.camberRad;
      _e.set(0, w.steerRad, rotZ, 'YXZ');
      _qKnuckle.setFromEuler(_e);

      // Right-side wheels flip 180° around Y so rim face points outward (-X)
      if (!isLeft) {
        _qFlip.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.PI);
      } else {
        _qFlip.identity();
      }

      // Spin around local X (+X forward roll)
      _qSpin.setFromAxisAngle(new THREE.Vector3(1, 0, 0), isLeft ? w.spinRad : -w.spinRad);

      // Tire & Rim (pulled outward on pulledWheel in Lab!)
      _qFinal.copy(_qKnuckle).multiply(_qFlip).multiply(_qSpin);
      _pos.set(w.position.x + pullX, w.position.y, w.position.z);
      _scale.set(wScale, rScale, rScale);
      _m.compose(_pos, _qFinal, _scale);
      tiresInstanced.setMatrixAt(i, _m);
      rimsInstanced.setMatrixAt(i, _m);

      // Rotor stays on the hub even when wheel is pulled out in Lab!
      _offset.set(outerSign * (wheelWidthsM[i] * 0.14), 0, 0).applyQuaternion(_qKnuckle);
      _pos.copy(w.position).add(_offset);
      _scale.set(1, 1, 1);
      _m.compose(_pos, _qFinal, _scale);
      rotorsInstanced.setMatrixAt(i, _m);

      if (w.brakeTempC > 380) {
        const heatT = Math.min(1, (w.brakeTempC - 380) / 450);
        _tmpColor.copy(_brakeGlowColor).lerp(_brakeHotColor, heatT * 0.65);
        rotorsInstanced.setColorAt(i, _tmpColor);
      } else {
        rotorsInstanced.setColorAt(i, rotorBaseColor);
      }

      // Non-spinning Caliper mounted to knuckle (clashes outward on fitment clash)
      const calRadialOffset = hasBrakeFitmentClash
        ? rimRadiusM * 0.94
        : visualRotorRadiusM * 0.72;
      _offset
        .set(
          outerSign * (wheelWidthsM[i] * 0.18),
          0.03,
          isFront ? -calRadialOffset : calRadialOffset
        )
        .applyQuaternion(_qKnuckle);
      _pos.copy(w.position).add(_offset);
      _m.compose(_pos, _qKnuckle, _scale);
      calipersInstanced.setMatrixAt(i, _m);
    }

    tiresInstanced.instanceMatrix.needsUpdate = true;
    rimsInstanced.instanceMatrix.needsUpdate = true;
    rotorsInstanced.instanceMatrix.needsUpdate = true;
    calipersInstanced.instanceMatrix.needsUpdate = true;
    if (rotorsInstanced.instanceColor) rotorsInstanced.instanceColor.needsUpdate = true;
  };

  // Initialize neutral wheel poses
  updateWheels([
    { position: new THREE.Vector3(compiled.wheelPositionsLocal[0].x, wheelRadiiM[0], compiled.wheelPositionsLocal[0].z), steerRad: 0, camberRad: 0, spinRad: 0, brakeTempC: 60 },
    { position: new THREE.Vector3(compiled.wheelPositionsLocal[1].x, wheelRadiiM[1], compiled.wheelPositionsLocal[1].z), steerRad: 0, camberRad: 0, spinRad: 0, brakeTempC: 60 },
    { position: new THREE.Vector3(compiled.wheelPositionsLocal[2].x, wheelRadiiM[2], compiled.wheelPositionsLocal[2].z), steerRad: 0, camberRad: 0, spinRad: 0, brakeTempC: 60 },
    { position: new THREE.Vector3(compiled.wheelPositionsLocal[3].x, wheelRadiiM[3], compiled.wheelPositionsLocal[3].z), steerRad: 0, camberRad: 0, spinRad: 0, brakeTempC: 60 },
  ]);

  return {
    root,
    bodyGroup,
    exteriorGroup,
    cockpitExteriorGroup,
    internalsGroup,
    wheelsGroup,
    cockpitRig,
    hoodPivot,
    hoodMesh,
    frontBumperMesh,
    rearWingMesh,
    diffuserMesh,
    exhaustMesh,
    hasRearWing,
    hasDiffuser,
    engineInternalMesh,
    inductionInternalMesh,
    coolingInternalMesh,
    suspensionInternalMesh,
    taillightMaterial,
    hasBrakeFitmentClash,
    exhaustTipsLocal,
    wheelRadiiM,
    moduleMaterials,
    updateWheels,
    getExteriorDrawCalls(): number {
      if (cockpitExteriorGroup.visible) {
        return 1; // <= 3 DC hood/mirrors group in Cockpit Cam
      }
      let dc = 0;
      if (exteriorGroup.visible) {
        dc += 3; // body shell + glass + taillights
        if (hoodMesh.visible) dc += 1;
        if (frontBumperMesh.visible) dc += 1;
        if (rearWingMesh.visible) dc += 1;
        if (diffuserMesh.visible) dc += 1;
        if (exhaustMesh.visible) dc += 1;
      }
      if (wheelsGroup.visible) {
        dc += 4; // instanced tires, rims, rotors, calipers
      }
      if (internalsGroup.visible) {
        if (engineInternalMesh.visible) dc += 1;
        if (inductionInternalMesh.visible) dc += 1;
        if (coolingInternalMesh.visible) dc += 1;
        if (suspensionInternalMesh.visible) dc += 1;
      }
      return dc;
    },
    dispose: () => {
      for (const d of disposables) {
        d.dispose();
      }
      disposables.length = 0;
    },
  };
}
