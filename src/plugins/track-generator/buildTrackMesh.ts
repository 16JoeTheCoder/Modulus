import * as THREE from 'three';
import type {
  BarrierProfile,
  ITrackCollisionHandle,
  ITrackRenderHandle,
} from '../../contracts/simulation';
import { DeterministicPrng } from '../../core/math/prng';
import type { ISplineSample } from '../../core/math/spline';
import type { ITrackGeometryData, ITrackSplineSchema, Vec3 } from '../../core/types';
import {
  buildTrackCollision,
  computeBarrierTopOutwardShiftM,
} from './buildTrackCollision';
import {
  extractCrestAndDownhillBrakingZones,
  extractSurfaceTransitions,
} from './trackPreview';

export interface ITrackGeometryDataV2 extends ITrackGeometryData {
  collisionHandle: ITrackCollisionHandle;
  renderHandle: ITrackRenderHandle;
}

export interface IBuiltTrackBundle {
  group: THREE.Group;
  geometryData: ITrackGeometryDataV2;
  collisionHandle: ITrackCollisionHandle;
  renderHandle: ITrackRenderHandle;
  dispose: () => void;
}

const WHITE_LINE_WIDTH_M = 0.22;

interface StripDef {
  latA: number;
  latB: number;
  yA: number;
  yB: number;
  kind: 'grassL' | 'kerbL' | 'lineL' | 'tarmac' | 'lineR' | 'kerbR' | 'grassR';
  tarmacLane?: number;
}

function evalSurfacePoint(sample: ISplineSample, latOffset: number, upOffset: number): Vec3 {
  return {
    x: sample.position.x + sample.right.x * latOffset + sample.normal.x * upOffset,
    y: sample.position.y + sample.right.y * latOffset + sample.normal.y * upOffset,
    z: sample.position.z + sample.right.z * latOffset + sample.normal.z * upOffset,
  };
}

function pushQuadSmooth(
  positions: number[],
  normals: number[],
  colors: number[],
  p00: Vec3,
  p01: Vec3,
  p10: Vec3,
  p11: Vec3,
  n0: Vec3,
  n1: Vec3,
  c0: THREE.Color,
  c1: THREE.Color = c0
): void {
  // Winding: (p00, p01, p10) and (p01, p11, p10) -> outward normal = +right x +tangent = +normal (UP)
  positions.push(
    p00.x, p00.y, p00.z,
    p01.x, p01.y, p01.z,
    p10.x, p10.y, p10.z,
    p01.x, p01.y, p01.z,
    p11.x, p11.y, p11.z,
    p10.x, p10.y, p10.z
  );
  normals.push(
    n0.x, n0.y, n0.z,
    n0.x, n0.y, n0.z,
    n1.x, n1.y, n1.z,
    n0.x, n0.y, n0.z,
    n1.x, n1.y, n1.z,
    n1.x, n1.y, n1.z
  );
  colors.push(
    c0.r, c0.g, c0.b,
    c1.r, c1.g, c1.b,
    c0.r, c0.g, c0.b,
    c1.r, c1.g, c1.b,
    c1.r, c1.g, c1.b,
    c0.r, c0.g, c0.b
  );
}

function pushQuadFlat(
  positions: number[],
  colors: number[],
  p00: Vec3,
  p01: Vec3,
  p10: Vec3,
  p11: Vec3,
  c0: THREE.Color,
  c1: THREE.Color = c0
): void {
  positions.push(
    p00.x, p00.y, p00.z,
    p01.x, p01.y, p01.z,
    p10.x, p10.y, p10.z,
    p01.x, p01.y, p01.z,
    p11.x, p11.y, p11.z,
    p10.x, p10.y, p10.z
  );
  colors.push(
    c0.r, c0.g, c0.b,
    c1.r, c1.g, c1.b,
    c0.r, c0.g, c0.b,
    c1.r, c1.g, c1.b,
    c1.r, c1.g, c1.b,
    c0.r, c0.g, c0.b
  );
}

/**
 * Appends a transformed unit box (`sx, sy, sz` centered at `lx, ly, lz` in frame `basis` + `origin`)
 * into a merged vertex-colored buffer so gantries & grid lines cost only 1–2 draw calls total.
 */
function appendMergedBox(
  positions: number[],
  normals: number[],
  colors: number[],
  origin: THREE.Vector3,
  basis: THREE.Matrix4,
  lx: number,
  ly: number,
  lz: number,
  sx: number,
  sy: number,
  sz: number,
  color: THREE.Color
): void {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;

  const xf = (x: number, y: number, z: number): THREE.Vector3 => {
    return new THREE.Vector3(lx + x, ly + y, lz + z).applyMatrix4(basis).add(origin);
  };
  const xn = (x: number, y: number, z: number): THREE.Vector3 => {
    return new THREE.Vector3(x, y, z).transformDirection(basis);
  };

  const faces: Array<{ verts: [number, number, number][]; norm: [number, number, number] }> = [
    { norm: [0, 0, 1], verts: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { norm: [0, 0, -1], verts: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
    { norm: [1, 0, 0], verts: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    { norm: [-1, 0, 0], verts: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    { norm: [0, 1, 0], verts: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
    { norm: [0, -1, 0], verts: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
  ];

  for (const f of faces) {
    const nVec = xn(f.norm[0], f.norm[1], f.norm[2]);
    const v0 = xf(f.verts[0][0], f.verts[0][1], f.verts[0][2]);
    const v1 = xf(f.verts[1][0], f.verts[1][1], f.verts[1][2]);
    const v2 = xf(f.verts[2][0], f.verts[2][1], f.verts[2][2]);
    const v3 = xf(f.verts[3][0], f.verts[3][1], f.verts[3][2]);
    const triVerts = [v0, v1, v2, v0, v2, v3];
    for (const v of triVerts) {
      positions.push(v.x, v.y, v.z);
      normals.push(nVec.x, nVec.y, nVec.z);
      colors.push(color.r, color.g, color.b);
    }
  }
}

/**
 * Spatial hash over all spline samples in XZ for fast exact terrain-clearance & prop setback queries.
 */
class SplineSpatialIndex {
  private readonly cellSize: number;
  private readonly buckets = new Map<string, ISplineSample[]>();
  private readonly allSamples: ISplineSample[];
  private readonly kerbWidthM: number;
  private readonly runoffWidthM: number;

  constructor(samples: ISplineSample[], kerbWidthM: number, runoffWidthM: number, cellSize = 24) {
    this.cellSize = cellSize;
    this.allSamples = samples;
    this.kerbWidthM = kerbWidthM;
    this.runoffWidthM = runoffWidthM;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const cx = Math.floor(s.position.x / cellSize);
      const cz = Math.floor(s.position.z / cellSize);
      const key = `${cx},${cz}`;
      let list = this.buckets.get(key);
      if (!list) {
        list = [];
        this.buckets.set(key, list);
      }
      list.push(s);
    }
  }

  public queryClearance(
    wx: number,
    wz: number,
    corridorExtraM: number
  ): {
    nearestSample: ISplineSample;
    nearestDist: number;
    inCorridor: boolean;
    minCorridorRoadY: number;
  } {
    const cx = Math.floor(wx / this.cellSize);
    const cz = Math.floor(wz / this.cellSize);
    const searchRadiusCells = Math.max(2, Math.ceil((28 + corridorExtraM) / this.cellSize));

    let nearestDistSq = Infinity;
    let nearestSample: ISplineSample | null = null;
    let inCorridor = false;
    let minCorridorRoadY = Infinity;

    for (let dz = -searchRadiusCells; dz <= searchRadiusCells; dz++) {
      for (let dx = -searchRadiusCells; dx <= searchRadiusCells; dx++) {
        const list = this.buckets.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const sp = list[i];
          const ddx = wx - sp.position.x;
          const ddz = wz - sp.position.z;
          const d2 = ddx * ddx + ddz * ddz;
          if (d2 < nearestDistSq) {
            nearestDistSq = d2;
            nearestSample = sp;
          }
          const outerLat = sp.widthM * 0.5 + this.kerbWidthM + this.runoffWidthM;
          const cRad = outerLat + corridorExtraM;
          if (d2 <= cRad * cRad) {
            inCorridor = true;
            const edgeDip = Math.abs(Math.sin(sp.bankRad)) * outerLat;
            const lowY = sp.position.y - edgeDip;
            if (lowY < minCorridorRoadY) {
              minCorridorRoadY = lowY;
            }
          }
        }
      }
    }

    if (!nearestSample) {
      const step = Math.max(1, Math.floor(this.allSamples.length / 180));
      for (let i = 0; i < this.allSamples.length; i += step) {
        const sp = this.allSamples[i];
        const ddx = wx - sp.position.x;
        const ddz = wz - sp.position.z;
        const d2 = ddx * ddx + ddz * ddz;
        if (d2 < nearestDistSq) {
          nearestDistSq = d2;
          nearestSample = sp;
        }
      }
    }

    const best = nearestSample ?? this.allSamples[0];
    return {
      nearestSample: best,
      nearestDist: Math.sqrt(nearestDistSq),
      inCorridor,
      minCorridorRoadY: inCorridor ? minCorridorRoadY : best.position.y,
    };
  }
}

/**
 * Builds canonical collision handle (via pure-math `buildTrackCollision`) and
 * smooth-normal, low-DC, frustum-chunked visual geometry for any v2 Pilot Track.
 */
export function buildTrackBundle(schema: ITrackSplineSchema): IBuiltTrackBundle {
  const { spline, collisionHandle } = buildTrackCollision(schema);
  const samples = spline.samples;
  const n = samples.length;
  const kerbWidthM = spline.kerbWidthM;
  const runoffWidthM = spline.runoffWidthM;
  const hasKerbStrip = kerbWidthM > 0.01;
  const barrierProfile: BarrierProfile = schema.barrierProfile ?? 'welded_armco';
  const chunkCount = Math.max(1, Math.min(10, Math.round(schema.chunkCount ?? 1)));
  const prng = new DeterministicPrng(schema.id);
  const spatialIndex = new SplineSpatialIndex(samples, kerbWidthM, runoffWidthM, 24);

  const root = new THREE.Group();
  root.name = `track_${schema.id}`;

  const disposables: Array<{ dispose: () => void }> = [];
  const trackDisposable = <T extends { dispose: () => void }>(res: T): T => {
    disposables.push(res);
    return res;
  };

  // Smooth signed curvature for racing-line rubber groove shading
  const smoothedCurv = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    const radius = 5;
    for (let k = -radius; k <= radius; k++) {
      sum += samples[(i + k + n) % n].signedCurvature;
    }
    smoothedCurv[i] = sum / (radius * 2 + 1);
  }

  // =========================================================================
  // 1. SMOOTH-NORMAL ROAD + KERBS + RUNOFF RIBBON (flatShading: false, chunked)
  // =========================================================================
  const groundBase = new THREE.Color(schema.groundColorHex);
  const isMidnightCity = schema.id === 'sudirman_midnight_loop';
  const isVolcanicRally = barrierProfile === 'earth_bank';
  const asphaltBase = new THREE.Color(isMidnightCity ? '#222836' : '#2E3440');
  const asphaltGroove = new THREE.Color(isMidnightCity ? '#161B26' : '#1F242D');
  const gravelBase = new THREE.Color('#8C7860');
  const gravelGroove = new THREE.Color('#6F5E4A');
  const whitePaint = new THREE.Color('#F1F5F9');
  const kerbRed = new THREE.Color(isMidnightCity ? '#F59E0B' : '#DC2626');
  const kerbWhite = new THREE.Color('#F8FAFC');
  const concreteEdge = new THREE.Color('#94A3B8');
  const checkerDark = new THREE.Color('#111827');
  const sector1Amber = new THREE.Color('#F59E0B');
  const sector2Cyan = new THREE.Color('#00F0FF');
  const tmpColor = new THREE.Color();
  const tmpColor2 = new THREE.Color();

  const sectorGateIndices = new Map<number, THREE.Color>();
  if (schema.sectorFractions[0] > 0 && schema.sectorFractions[0] < 1) {
    sectorGateIndices.set(spline.indexAtProgress(schema.sectorFractions[0]), sector1Amber);
  }
  if (schema.sectorFractions[1] > 0 && schema.sectorFractions[1] < 1) {
    sectorGateIndices.set(spline.indexAtProgress(schema.sectorFractions[1]), sector2Cyan);
  }

  const roadMat = trackDisposable(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.05,
      flatShading: false,
    })
  );

  // Smooth beveled kerb heights strictly <= 3 cm (0.03m) per 04_SPEC §1
  const buildStrips = (s: ISplineSample, segIndex: number): StripDef[] => {
    const hw = s.widthM * 0.5;
    const kerbLat = hw + kerbWidthM;
    const outerLat = kerbLat + runoffWidthM;
    const innerLine = hw - WHITE_LINE_WIDTH_M;
    const kerbWaveL = s.kerbLeft ? (segIndex % 2 === 0 ? 0.03 : 0.024) : -0.012;
    const kerbWaveR = s.kerbRight ? (segIndex % 2 === 0 ? 0.03 : 0.024) : -0.012;

    const strips: StripDef[] = [
      { latA: -outerLat, latB: -kerbLat, yA: -0.06, yB: -0.012, kind: 'grassL' },
    ];
    if (hasKerbStrip) {
      strips.push({
        latA: -kerbLat,
        latB: -hw,
        yA: s.kerbLeft ? 0.016 : -0.012,
        yB: kerbWaveL,
        kind: 'kerbL',
      });
    }
    strips.push(
      { latA: -hw, latB: -innerLine, yA: 0.006, yB: 0.008, kind: 'lineL' },
      { latA: -innerLine, latB: -hw * 0.5, yA: 0.008, yB: 0.014, kind: 'tarmac', tarmacLane: 0 },
      { latA: -hw * 0.5, latB: 0, yA: 0.014, yB: 0.018, kind: 'tarmac', tarmacLane: 1 },
      { latA: 0, latB: hw * 0.5, yA: 0.018, yB: 0.014, kind: 'tarmac', tarmacLane: 2 },
      { latA: hw * 0.5, latB: innerLine, yA: 0.014, yB: 0.008, kind: 'tarmac', tarmacLane: 3 },
      { latA: innerLine, latB: hw, yA: 0.008, yB: 0.006, kind: 'lineR' }
    );
    if (hasKerbStrip) {
      strips.push({
        latA: hw,
        latB: kerbLat,
        yA: kerbWaveR,
        yB: s.kerbRight ? 0.016 : -0.012,
        kind: 'kerbR',
      });
    }
    strips.push({ latA: kerbLat, latB: outerLat, yA: -0.012, yB: -0.06, kind: 'grassR' });
    return strips;
  };

  for (let chunkIdx = 0; chunkIdx < chunkCount; chunkIdx++) {
    const segStart = Math.floor((chunkIdx * n) / chunkCount);
    const segEnd = Math.floor(((chunkIdx + 1) * n) / chunkCount);
    const roadPos: number[] = [];
    const roadNorm: number[] = [];
    const roadCol: number[] = [];

    for (let i = segStart; i < segEnd; i++) {
      const iNext = (i + 1) % n;
      const s0 = samples[i];
      const s1 = samples[iNext];
      const strips0 = buildStrips(s0, i);
      const strips1 = buildStrips(s1, iNext);
      const hw = s0.widthM * 0.5;

      const grooveLat = Math.max(-0.78, Math.min(0.78, smoothedCurv[i] * 135)) * hw;
      const noise = (prng.next() - 0.5) * 0.02;
      const isGravel = s0.surface === 'gravel' || s0.surface === 'dirt';
      const baseRoadColor = isGravel ? gravelBase : asphaltBase;
      const grooveRoadColor = isGravel ? gravelGroove : asphaltGroove;
      const sectorStripeColor = sectorGateIndices.get(i);

      for (let k = 0; k < strips0.length; k++) {
        const a0 = strips0[k];
        const a1 = strips1[k];
        const p00 = evalSurfacePoint(s0, a0.latA, a0.yA);
        const p01 = evalSurfacePoint(s0, a0.latB, a0.yB);
        const p10 = evalSurfacePoint(s1, a1.latA, a1.yA);
        const p11 = evalSurfacePoint(s1, a1.latB, a1.yB);

        if (a0.kind === 'tarmac') {
          if (i === 0 || i === n - 1) {
            const lane = a0.tarmacLane ?? 0;
            const row = i === 0 ? 0 : 1;
            const isWhite = (lane + row) % 2 === 0;
            tmpColor.copy(isWhite ? whitePaint : checkerDark);
            pushQuadSmooth(roadPos, roadNorm, roadCol, p00, p01, p10, p11, s0.normal, s1.normal, tmpColor);
          } else if (s0.surface !== s1.surface) {
            tmpColor.copy(asphaltBase).lerp(gravelBase, 0.5).lerp(sector1Amber, 0.25);
            pushQuadSmooth(roadPos, roadNorm, roadCol, p00, p01, p10, p11, s0.normal, s1.normal, tmpColor);
          } else if (sectorStripeColor) {
            tmpColor.copy(baseRoadColor).lerp(sectorStripeColor, 0.58);
            pushQuadSmooth(roadPos, roadNorm, roadCol, p00, p01, p10, p11, s0.normal, s1.normal, tmpColor);
          } else {
            const dA = Math.abs(a0.latA - grooveLat) / hw;
            const dB = Math.abs(a0.latB - grooveLat) / hw;
            const wearA = Math.exp(-dA * dA * 3.8);
            const wearB = Math.exp(-dB * dB * 3.8);

            tmpColor.copy(baseRoadColor).lerp(grooveRoadColor, wearA * 0.7);
            tmpColor.offsetHSL(0, 0, noise);

            tmpColor2.copy(baseRoadColor).lerp(grooveRoadColor, wearB * 0.7);
            tmpColor2.offsetHSL(0, 0, noise * 0.7);

            pushQuadSmooth(
              roadPos,
              roadNorm,
              roadCol,
              p00,
              p01,
              p10,
              p11,
              s0.normal,
              s1.normal,
              tmpColor,
              tmpColor2
            );
          }
        } else if (a0.kind === 'lineL' || a0.kind === 'lineR') {
          if (isGravel) {
            tmpColor.copy(gravelBase).lerp(groundBase, 0.35);
            pushQuadSmooth(roadPos, roadNorm, roadCol, p00, p01, p10, p11, s0.normal, s1.normal, tmpColor);
          } else {
            pushQuadSmooth(roadPos, roadNorm, roadCol, p00, p01, p10, p11, s0.normal, s1.normal, whitePaint);
          }
        } else if (a0.kind === 'kerbL') {
          if (s0.kerbLeft) {
            tmpColor.copy(i % 2 === 0 ? kerbRed : kerbWhite);
          } else {
            tmpColor.copy(concreteEdge).lerp(groundBase, 0.55);
            tmpColor.offsetHSL(0, 0, noise * 0.8);
          }
          pushQuadSmooth(roadPos, roadNorm, roadCol, p00, p01, p10, p11, s0.normal, s1.normal, tmpColor);
        } else if (a0.kind === 'kerbR') {
          if (s0.kerbRight) {
            tmpColor.copy(i % 2 === 0 ? kerbRed : kerbWhite);
          } else {
            tmpColor.copy(concreteEdge).lerp(groundBase, 0.55);
            tmpColor.offsetHSL(0, 0, noise * 0.8);
          }
          pushQuadSmooth(roadPos, roadNorm, roadCol, p00, p01, p10, p11, s0.normal, s1.normal, tmpColor);
        } else {
          const vergeBase = isVolcanicRally ? gravelBase : groundBase;
          tmpColor.copy(vergeBase);
          tmpColor.offsetHSL((prng.next() - 0.5) * 0.015, (prng.next() - 0.5) * 0.03, noise * 1.2);
          tmpColor2.copy(vergeBase);
          tmpColor2.offsetHSL(0, -0.02, -0.03 + noise);
          if (a0.kind === 'grassL') {
            pushQuadSmooth(
              roadPos,
              roadNorm,
              roadCol,
              p00,
              p01,
              p10,
              p11,
              s0.normal,
              s1.normal,
              tmpColor2,
              tmpColor
            );
          } else {
            pushQuadSmooth(
              roadPos,
              roadNorm,
              roadCol,
              p00,
              p01,
              p10,
              p11,
              s0.normal,
              s1.normal,
              tmpColor,
              tmpColor2
            );
          }
        }
      }
    }

    const roadGeo = trackDisposable(new THREE.BufferGeometry());
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
    roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNorm, 3));
    roadGeo.setAttribute('color', new THREE.Float32BufferAttribute(roadCol, 3));
    roadGeo.computeBoundingBox();
    roadGeo.computeBoundingSphere();

    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    roadMesh.castShadow = false;
    roadMesh.frustumCulled = true;
    roadMesh.name = chunkCount > 1 ? `track_road_chunk_${chunkIdx}` : 'track_road_surface';
    root.add(roadMesh);
  }

  // =========================================================================
  // 2. MERGED STANDING START GRID BOXES (1 Draw Call Total!)
  // =========================================================================
  {
    const gPos: number[] = [];
    const gNorm: number[] = [];
    const gCol: number[] = [];
    const gridColor = new THREE.Color('#F1F5F9');

    for (const slot of collisionHandle.startGrid) {
      const s = spline.sampleAtProgress(slot.splineProgress);
      const basis = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(-s.right.x, -s.right.y, -s.right.z),
        new THREE.Vector3(s.normal.x, s.normal.y, s.normal.z),
        new THREE.Vector3(s.tangent.x, s.tangent.y, s.tangent.z)
      );
      const baseP = evalSurfacePoint(s, slot.lateralOffsetM, 0.03);
      const origin = new THREE.Vector3(baseP.x, baseP.y, baseP.z);

      appendMergedBox(gPos, gNorm, gCol, origin, basis, 0, 0, 2.15, 2.4, 0.015, 0.22, gridColor);
      appendMergedBox(gPos, gNorm, gCol, origin, basis, 1.12, 0, 1.48, 0.16, 0.015, 1.35, gridColor);
      appendMergedBox(gPos, gNorm, gCol, origin, basis, -1.12, 0, 1.48, 0.16, 0.015, 1.35, gridColor);
    }

    const gridGeo = trackDisposable(new THREE.BufferGeometry());
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
    gridGeo.setAttribute('normal', new THREE.Float32BufferAttribute(gNorm, 3));
    gridGeo.setAttribute('color', new THREE.Float32BufferAttribute(gCol, 3));
    const gridMat = trackDisposable(
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const gridMesh = new THREE.Mesh(gridGeo, gridMat);
    gridMesh.name = 'track_start_grid';
    root.add(gridMesh);
  }

  // =========================================================================
  // 3. CONTINUOUS WELDED SAFETY BARRIERS (Matched to BarrierProfile, chunked)
  // =========================================================================
  const railSteel = new THREE.Color(
    barrierProfile === 'f1_wall'
      ? '#E2E8F0'
      : barrierProfile === 'jersey_bevel_5deg'
      ? '#94A3B8'
      : barrierProfile === 'earth_bank'
      ? '#7C624A'
      : '#CBD5E1'
  );
  const railShadow = new THREE.Color(
    barrierProfile === 'earth_bank' ? '#524030' : '#475569'
  );
  const railAccentA = new THREE.Color(
    barrierProfile === 'jersey_bevel_5deg'
      ? '#F59E0B'
      : barrierProfile === 'earth_bank'
      ? '#8B6F52'
      : '#E11D48'
  );
  const railAccentB = new THREE.Color(
    barrierProfile === 'jersey_bevel_5deg'
      ? '#1E293B'
      : barrierProfile === 'earth_bank'
      ? '#69533E'
      : '#F8FAFC'
  );

  const railBotH = barrierProfile === 'welded_armco' ? 0.18 : -0.08;
  const railTopH =
    barrierProfile === 'f1_wall'
      ? 1.25
      : barrierProfile === 'earth_bank'
      ? 1.35
      : barrierProfile === 'jersey_bevel_5deg'
      ? 1.0
      : 0.92;
  const railThick = barrierProfile === 'earth_bank' ? 0.95 : 0.34;
  const topShiftVisualM = computeBarrierTopOutwardShiftM(barrierProfile, railTopH - railBotH);

  const barrierMat = trackDisposable(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: barrierProfile === 'earth_bank' ? 0.92 : 0.62,
      metalness: barrierProfile === 'welded_armco' ? 0.32 : 0.08,
      flatShading: false,
    })
  );

  for (let chunkIdx = 0; chunkIdx < chunkCount; chunkIdx++) {
    const segStart = Math.floor((chunkIdx * n) / chunkCount);
    const segEnd = Math.floor(((chunkIdx + 1) * n) / chunkCount);
    const barrierPos: number[] = [];
    const barrierCol: number[] = [];

    for (let i = segStart; i < segEnd; i++) {
      const iNext = (i + 1) % n;
      const s0 = samples[i];
      const s1 = samples[iNext];
      const outer0 = s0.widthM * 0.5 + kerbWidthM + runoffWidthM;
      const outer1 = s1.widthM * 0.5 + kerbWidthM + runoffWidthM;

      const highCurve = s0.curvature > 0.011;
      const stripeCol = highCurve
        ? Math.floor(i / 2) % 2 === 0
          ? railAccentA
          : railAccentB
        : i % 6 === 0
        ? railShadow
        : railSteel;

      for (const side of [-1, 1] as const) {
        const iBotLat0 = side * outer0;
        const iTopLat0 = side * (outer0 + topShiftVisualM);
        const oTopLat0 = side * (outer0 + topShiftVisualM + railThick);
        const oBotLat0 = side * (outer0 + railThick);

        const iBotLat1 = side * outer1;
        const iTopLat1 = side * (outer1 + topShiftVisualM);
        const oTopLat1 = side * (outer1 + topShiftVisualM + railThick);
        const oBotLat1 = side * (outer1 + railThick);

        const i0b = evalSurfacePoint(s0, iBotLat0, railBotH);
        const i0t = evalSurfacePoint(s0, iTopLat0, railTopH);
        const o0t = evalSurfacePoint(s0, oTopLat0, railTopH);
        const o0b = evalSurfacePoint(s0, oBotLat0, railBotH);

        const i1b = evalSurfacePoint(s1, iBotLat1, railBotH);
        const i1t = evalSurfacePoint(s1, iTopLat1, railTopH);
        const o1t = evalSurfacePoint(s1, oTopLat1, railTopH);
        const o1b = evalSurfacePoint(s1, oBotLat1, railBotH);

        if (side === -1) {
          pushQuadFlat(barrierPos, barrierCol, i0t, i0b, i1t, i1b, stripeCol);
          pushQuadFlat(barrierPos, barrierCol, o0t, i0t, o1t, i1t, railSteel);
          pushQuadFlat(barrierPos, barrierCol, o0b, o0t, o1b, o1t, railShadow);
        } else {
          pushQuadFlat(barrierPos, barrierCol, i0b, i0t, i1b, i1t, stripeCol);
          pushQuadFlat(barrierPos, barrierCol, i0t, o0t, i1t, o1t, railSteel);
          pushQuadFlat(barrierPos, barrierCol, o0t, o0b, o1t, o1b, railShadow);
        }
      }
    }

    const barrierGeo = trackDisposable(new THREE.BufferGeometry());
    barrierGeo.setAttribute('position', new THREE.Float32BufferAttribute(barrierPos, 3));
    barrierGeo.setAttribute('color', new THREE.Float32BufferAttribute(barrierCol, 3));
    barrierGeo.computeVertexNormals();
    barrierGeo.computeBoundingBox();
    barrierGeo.computeBoundingSphere();

    const barrierMesh = new THREE.Mesh(barrierGeo, barrierMat);
    barrierMesh.castShadow = false;
    barrierMesh.receiveShadow = true;
    barrierMesh.frustumCulled = true;
    barrierMesh.name = chunkCount > 1 ? `track_barrier_chunk_${chunkIdx}` : 'track_barriers';
    root.add(barrierMesh);
  }

  // =========================================================================
  // 3B. INSTANCED SPEED-CADENCE TRACKSIDE POLES (1 Draw Call, ZERO physics colliders!)
  //     25m posts on GP/City/Rally/Ring; 12m cadence poles on Kelok Sembilan Touge.
  // =========================================================================
  const cadenceIntervalM = Math.max(8, schema.propCadenceM ?? 25);
  const cadenceIndices: number[] = [];
  let nextCadenceDistM = 0;
  for (let i = 0; i < n; i++) {
    if (samples[i].distanceM >= nextCadenceDistM) {
      cadenceIndices.push(i);
      nextCadenceDistM = samples[i].distanceM + cadenceIntervalM;
    }
  }
  const cadenceCount = cadenceIndices.length * 2;
  const poleHeight = isMidnightCity ? 4.4 : cadenceIntervalM <= 15 ? 1.55 : 1.75;
  const poleWidth = isMidnightCity ? 0.16 : 0.11;
  const postGeo = trackDisposable(new THREE.BoxGeometry(poleWidth, poleHeight, poleWidth));
  const postMat = trackDisposable(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      roughness: 0.55,
      metalness: isMidnightCity ? 0.45 : 0.25,
      flatShading: true,
    })
  );
  const postInstanced = new THREE.InstancedMesh(postGeo, postMat, cadenceCount);
  postInstanced.castShadow = false;
  postInstanced.name = 'track_cadence_poles';
  const dummy = new THREE.Object3D();
  const polePrimaryCol = new THREE.Color(
    isMidnightCity ? '#60A5FA' : cadenceIntervalM <= 15 ? '#F59E0B' : '#94A3B8'
  );
  const poleAltCol = new THREE.Color(
    isMidnightCity ? '#E2E8F0' : cadenceIntervalM <= 15 ? '#F8FAFC' : '#CBD5E1'
  );
  let pCursor = 0;
  for (let k = 0; k < cadenceIndices.length; k++) {
    const s = samples[cadenceIndices[k]];
    const outerLat =
      s.widthM * 0.5 + kerbWidthM + runoffWidthM + topShiftVisualM + railThick + 0.35;
    for (const side of [-1, 1] as const) {
      if (pCursor >= cadenceCount) break;
      const p = evalSurfacePoint(s, side * outerLat, poleHeight * 0.45);
      dummy.position.set(p.x, p.y, p.z);
      dummy.lookAt(p.x + s.tangent.x, p.y + s.tangent.y, p.z + s.tangent.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postInstanced.setMatrixAt(pCursor, dummy.matrix);
      postInstanced.setColorAt(pCursor, k % 2 === 0 ? polePrimaryCol : poleAltCol);
      pCursor++;
    }
  }
  postInstanced.count = pCursor;
  postInstanced.instanceMatrix.needsUpdate = true;
  if (postInstanced.instanceColor) postInstanced.instanceColor.needsUpdate = true;
  root.add(postInstanced);

  // =========================================================================
  // 4. SCULPTED TERRAIN APRON + CORRIDOR EMBANKMENT SKIRT
  // =========================================================================
  const { min: bMin, max: bMax } = collisionHandle.bounds;
  const centerX = (bMin.x + bMax.x) * 0.5;
  const centerZ = (bMin.z + bMax.z) * 0.5;
  const minY = bMin.y;
  const span = Math.max(bMax.x - bMin.x, bMax.z - bMin.z) + 480;
  const gridSegs = span > 2600 ? 160 : span > 1400 ? 128 : 96;
  const cellSize = span / gridSegs;
  const corridorExtraM = cellSize * 1.35 + 3.0;

  const terrainGeo = trackDisposable(new THREE.PlaneGeometry(span, span, gridSegs, gridSegs));
  terrainGeo.rotateX(-Math.PI / 2);

  const tPos = terrainGeo.attributes.position as THREE.BufferAttribute;
  const tColors = new Float32Array(tPos.count * 3);
  const hillHighCol = new THREE.Color(schema.groundColorHex).lerp(new THREE.Color('#94A3B8'), 0.42);
  const valleyLowCol = new THREE.Color(schema.groundColorHex).lerp(new THREE.Color('#3F5935'), 0.25);
  const warmSunTint = new THREE.Color(schema.groundColorHex).lerp(new THREE.Color('#D9B978'), 0.24);
  const isMountain =
    schema.id.includes('touge') || schema.id.includes('eifel') || schema.id.includes('bromo');
  const hillAmp = isMidnightCity ? 8 : isMountain ? 34 : 18;

  const evalTerrainHeight = (wx: number, wz: number): { y: number; hillWave: number } => {
    const q = spatialIndex.queryClearance(wx, wz, corridorExtraM);
    const nearestSample = q.nearestSample;
    const nearestDist = q.nearestDist;
    const outerLat = nearestSample.widthM * 0.5 + kerbWidthM + runoffWidthM;
    const corridorRadius = outerLat + corridorExtraM;

    const hillWave =
      Math.sin(wx * 0.011 + 0.7) * Math.cos(wz * 0.013 - 0.4) * 0.55 +
      Math.sin((wx + wz) * 0.021 + 1.9) * 0.3 +
      Math.cos((wx - wz) * 0.037) * 0.15;

    if (q.inCorridor) {
      return { y: q.minCorridorRoadY - 0.55, hillWave };
    }

    const outerRim = Math.max(0, (nearestDist - 125) / 170);
    const rawHillY =
      minY -
      2.4 +
      (hillWave * 0.5 + 0.5) * hillAmp +
      outerRim * outerRim * (isMountain ? 44 : isMidnightCity ? 6 : 22);

    const blend = Math.max(0, Math.min(1, (nearestDist - corridorRadius) / 56));
    const smoothBlend = blend * blend * (3 - 2 * blend);
    const roadBedY = nearestSample.position.y - 0.55;
    const finalY = roadBedY * (1 - smoothBlend) + rawHillY * smoothBlend;
    return { y: finalY, hillWave };
  };

  for (let v = 0; v < tPos.count; v++) {
    const wx = tPos.getX(v) + centerX;
    const wz = tPos.getZ(v) + centerZ;
    const { y: clampedY, hillWave } = evalTerrainHeight(wx, wz);

    tPos.setXYZ(v, wx, clampedY, wz);

    const hNorm = Math.max(0, Math.min(1, (clampedY - (minY - 2)) / (hillAmp + 18)));
    if (hNorm > 0.62) {
      tmpColor.copy(groundBase).lerp(hillHighCol, (hNorm - 0.62) / 0.38);
    } else if (hNorm < 0.25) {
      tmpColor.copy(valleyLowCol).lerp(groundBase, hNorm / 0.25);
    } else {
      tmpColor.copy(groundBase).lerp(warmSunTint, Math.abs(hillWave) * 0.38);
    }
    tmpColor.offsetHSL(0, 0, (prng.next() - 0.5) * 0.035);
    tColors[v * 3] = tmpColor.r;
    tColors[v * 3 + 1] = tmpColor.g;
    tColors[v * 3 + 2] = tmpColor.b;
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(tColors, 3));
  terrainGeo.computeVertexNormals();

  const terrainMat = trackDisposable(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
      flatShading: true,
    })
  );
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.name = 'track_terrain_apron';
  root.add(terrainMesh);

  // Dynamic 2-tier corridor embankment skirt (chunked when chunkCount > 1)
  const skirtColMid = new THREE.Color(schema.groundColorHex).multiplyScalar(0.93);
  const skirtColOuter = new THREE.Color(schema.groundColorHex).multiplyScalar(0.84);
  const dynamicSkirtReachM = Math.min(48, Math.max(14, corridorExtraM + cellSize * 0.55));
  const shoulderOffsetM = 5.5;

  const evalSkirtOuterPoint = (s: ISplineSample, side: -1 | 1, reachM: number): Vec3 => {
    const outerLat = s.widthM * 0.5 + kerbWidthM + runoffWidthM;
    const raw = evalSurfacePoint(s, side * (outerLat + reachM), 0);
    const terrY = evalTerrainHeight(raw.x, raw.z).y;
    const clearance = spatialIndex.queryClearance(raw.x, raw.z, 3.0);
    const safeRoadCeiling = clearance.inCorridor
      ? clearance.minCorridorRoadY - 0.62
      : s.position.y - 0.55;
    const groundedY = Math.min(terrY - 0.35, safeRoadCeiling, s.position.y - 1.2);
    return { x: raw.x, y: groundedY, z: raw.z };
  };

  const evalSkirtMidPoint = (s: ISplineSample, side: -1 | 1): Vec3 => {
    const outerLat = s.widthM * 0.5 + kerbWidthM + runoffWidthM;
    const raw = evalSurfacePoint(s, side * (outerLat + shoulderOffsetM), 0);
    const terrY = evalTerrainHeight(raw.x, raw.z).y;
    const clearance = spatialIndex.queryClearance(raw.x, raw.z, 2.0);
    const safeRoadCeiling = clearance.inCorridor
      ? clearance.minCorridorRoadY - 0.52
      : s.position.y - 0.52;
    const midY = Math.min(s.position.y - 0.58, terrY - 0.12, safeRoadCeiling);
    return { x: raw.x, y: midY, z: raw.z };
  };

  const leftMidRing: Vec3[] = new Array(n);
  const leftOuterRing: Vec3[] = new Array(n);
  const rightMidRing: Vec3[] = new Array(n);
  const rightOuterRing: Vec3[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    leftMidRing[i] = evalSkirtMidPoint(s, -1);
    leftOuterRing[i] = evalSkirtOuterPoint(s, -1, dynamicSkirtReachM);
    rightMidRing[i] = evalSkirtMidPoint(s, 1);
    rightOuterRing[i] = evalSkirtOuterPoint(s, 1, dynamicSkirtReachM);
  }

  for (let chunkIdx = 0; chunkIdx < chunkCount; chunkIdx++) {
    const segStart = Math.floor((chunkIdx * n) / chunkCount);
    const segEnd = Math.floor(((chunkIdx + 1) * n) / chunkCount);
    const skirtPos: number[] = [];
    const skirtCol: number[] = [];

    for (let i = segStart; i < segEnd; i++) {
      const iNext = (i + 1) % n;
      const s0 = samples[i];
      const s1 = samples[iNext];
      const outer0 = s0.widthM * 0.5 + kerbWidthM + runoffWidthM;
      const outer1 = s1.widthM * 0.5 + kerbWidthM + runoffWidthM;

      const aL0 = evalSurfacePoint(s0, -outer0, -0.06);
      const aL1 = evalSurfacePoint(s1, -outer1, -0.06);
      pushQuadFlat(skirtPos, skirtCol, leftMidRing[i], aL0, leftMidRing[iNext], aL1, skirtColMid, groundBase);
      pushQuadFlat(
        skirtPos,
        skirtCol,
        leftOuterRing[i],
        leftMidRing[i],
        leftOuterRing[iNext],
        leftMidRing[iNext],
        skirtColOuter,
        skirtColMid
      );

      const aR0 = evalSurfacePoint(s0, outer0, -0.06);
      const aR1 = evalSurfacePoint(s1, outer1, -0.06);
      pushQuadFlat(skirtPos, skirtCol, aR0, rightMidRing[i], aR1, rightMidRing[iNext], groundBase, skirtColMid);
      pushQuadFlat(
        skirtPos,
        skirtCol,
        rightMidRing[i],
        rightOuterRing[i],
        rightMidRing[iNext],
        rightOuterRing[iNext],
        skirtColMid,
        skirtColOuter
      );
    }

    const skirtGeo = trackDisposable(new THREE.BufferGeometry());
    skirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(skirtPos, 3));
    skirtGeo.setAttribute('color', new THREE.Float32BufferAttribute(skirtCol, 3));
    skirtGeo.computeVertexNormals();
    skirtGeo.computeBoundingBox();
    skirtGeo.computeBoundingSphere();

    const skirtMesh = new THREE.Mesh(skirtGeo, terrainMat);
    skirtMesh.receiveShadow = true;
    skirtMesh.frustumCulled = true;
    skirtMesh.name = chunkCount > 1 ? `track_skirt_chunk_${chunkIdx}` : 'track_corridor_skirt';
    root.add(skirtMesh);
  }

  // =========================================================================
  // 5. MERGED START/FINISH & SECTOR TIMING GANTRIES (2 Draw Calls Total!)
  // =========================================================================
  {
    const framePos: number[] = [];
    const frameNorm: number[] = [];
    const frameCol: number[] = [];
    const accentPos: number[] = [];
    const accentNorm: number[] = [];
    const accentCol: number[] = [];

    const frameSlate = new THREE.Color('#1E293B');
    const tileWhite = new THREE.Color('#F8FAFC');
    const tileDark = new THREE.Color('#0F172A');
    const lampGreen = new THREE.Color('#10B981');

    const gantryDefs: Array<{ sample: ISplineSample; isStartFinish: boolean; accentHex: string }> = [
      { sample: spline.sampleAtProgress(0.0), isStartFinish: true, accentHex: '#00F0FF' },
      { sample: spline.sampleAtProgress(schema.sectorFractions[0]), isStartFinish: false, accentHex: '#F59E0B' },
      { sample: spline.sampleAtProgress(schema.sectorFractions[1]), isStartFinish: false, accentHex: '#00F0FF' },
    ];

    for (const def of gantryDefs) {
      const s = def.sample;
      const outerLat = s.widthM * 0.5 + kerbWidthM + runoffWidthM;
      const spanW = (outerLat + topShiftVisualM + railThick + 0.65) * 2;
      const height = def.isStartFinish ? 7.2 : 6.0;
      const origin = new THREE.Vector3(s.position.x, s.position.y, s.position.z);
      const basis = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(-s.right.x, -s.right.y, -s.right.z),
        new THREE.Vector3(s.normal.x, s.normal.y, s.normal.z),
        new THREE.Vector3(s.tangent.x, s.tangent.y, s.tangent.z)
      );
      const accCol = new THREE.Color(def.accentHex);

      // Left & right pillars + top beam
      appendMergedBox(framePos, frameNorm, frameCol, origin, basis, spanW * 0.5, height * 0.5, 0, 0.65, height, 0.75, frameSlate);
      appendMergedBox(framePos, frameNorm, frameCol, origin, basis, -spanW * 0.5, height * 0.5, 0, 0.65, height, 0.75, frameSlate);
      appendMergedBox(framePos, frameNorm, frameCol, origin, basis, 0, height - 0.3, 0, spanW + 1.0, def.isStartFinish ? 1.35 : 0.75, 0.9, frameSlate);
      // Glowing accent bar
      appendMergedBox(accentPos, accentNorm, accentCol, origin, basis, 0, height - (def.isStartFinish ? 0.95 : 0.68), 0, spanW - 0.8, 0.16, 0.96, accCol);

      if (def.isStartFinish) {
        const tiles = 12;
        const bannerW = Math.min(spanW - 2.0, s.widthM + 4.0);
        const tileW = bannerW / tiles;
        for (let t = 0; t < tiles; t++) {
          const x = -(bannerW * 0.5) + tileW * (t + 0.5);
          for (let row = 0; row < 2; row++) {
            appendMergedBox(
              framePos,
              frameNorm,
              frameCol,
              origin,
              basis,
              x,
              height - 0.1 + (row === 0 ? 0.22 : -0.22),
              0,
              tileW * 0.96,
              0.42,
              0.96,
              (t + row) % 2 === 0 ? tileWhite : tileDark
            );
          }
        }
        for (let p = -2; p <= 2; p++) {
          appendMergedBox(framePos, frameNorm, frameCol, origin, basis, p * 1.15, height - 1.45, 0, 0.45, 0.72, 0.3, frameSlate);
          appendMergedBox(accentPos, accentNorm, accentCol, origin, basis, p * 1.15, height - 1.52, -0.18, 0.22, 0.22, 0.18, lampGreen);
        }
      }
    }

    const gantryFrameGeo = trackDisposable(new THREE.BufferGeometry());
    gantryFrameGeo.setAttribute('position', new THREE.Float32BufferAttribute(framePos, 3));
    gantryFrameGeo.setAttribute('normal', new THREE.Float32BufferAttribute(frameNorm, 3));
    gantryFrameGeo.setAttribute('color', new THREE.Float32BufferAttribute(frameCol, 3));
    const gantryFrameMat = trackDisposable(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.45,
        metalness: 0.5,
        flatShading: true,
      })
    );
    const gantryFrameMesh = new THREE.Mesh(gantryFrameGeo, gantryFrameMat);
    gantryFrameMesh.name = 'track_gantries_frame';
    root.add(gantryFrameMesh);

    const gantryAccentGeo = trackDisposable(new THREE.BufferGeometry());
    gantryAccentGeo.setAttribute('position', new THREE.Float32BufferAttribute(accentPos, 3));
    gantryAccentGeo.setAttribute('normal', new THREE.Float32BufferAttribute(accentNorm, 3));
    gantryAccentGeo.setAttribute('color', new THREE.Float32BufferAttribute(accentCol, 3));
    const gantryAccentMat = trackDisposable(
      new THREE.MeshBasicMaterial({ vertexColors: true })
    );
    const gantryAccentMesh = new THREE.Mesh(gantryAccentGeo, gantryAccentMat);
    gantryAccentMesh.name = 'track_gantries_accent';
    root.add(gantryAccentMesh);
  }

  // =========================================================================
  // 6. INSTANCED BRAKE DISTANCE (50m/100m), CREST & SURFACE BOARDS (2 Draw Calls!)
  // =========================================================================
  const brakeBoardPositions: Array<{
    sample: ISplineSample;
    side: -1 | 1;
    kind: '100' | '50' | 'crest' | 'surface';
  }> = [];
  let lastBrakeCornerDist = -200;
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    if (s.curvature < 0.02) continue;
    const prevS = spline.sampleAtProgress(spline.progressAtDistance(s.distanceM - 45));
    if (prevS.curvature > 0.013) continue;
    if (s.distanceM - lastBrakeCornerDist < 170) continue;
    lastBrakeCornerDist = s.distanceM;

    const outsideSide: -1 | 1 = s.signedCurvature >= 0 ? -1 : 1;
    for (const distM of [100, 50] as const) {
      const markerSample = spline.sampleAtProgress(spline.progressAtDistance(s.distanceM - distM));
      brakeBoardPositions.push({
        sample: markerSample,
        side: outsideSide,
        kind: distM === 100 ? '100' : '50',
      });
    }
  }

  const hazards = extractCrestAndDownhillBrakingZones(spline);
  for (const h of hazards) {
    if (h.kind === 'blind_crest') {
      const crestApproach = spline.sampleAtProgress(spline.progressAtDistance(h.distanceM - 45));
      brakeBoardPositions.push({ sample: crestApproach, side: -1, kind: 'crest' });
      brakeBoardPositions.push({ sample: crestApproach, side: 1, kind: 'crest' });
    } else {
      for (const distM of [85, 45] as const) {
        const ms = spline.sampleAtProgress(spline.progressAtDistance(h.distanceM - distM));
        brakeBoardPositions.push({
          sample: ms,
          side: h.outsideSide,
          kind: distM === 85 ? '100' : '50',
        });
      }
    }
  }

  const surfaceTransitions = extractSurfaceTransitions(spline);
  for (const st of surfaceTransitions) {
    const approach = spline.sampleAtProgress(spline.progressAtDistance(st.distanceM - 30));
    brakeBoardPositions.push({ sample: approach, side: -1, kind: 'surface' });
    brakeBoardPositions.push({ sample: approach, side: 1, kind: 'surface' });
  }

  if (brakeBoardPositions.length > 0) {
    const boardCount = brakeBoardPositions.length;
    const boardGeo = trackDisposable(new THREE.BoxGeometry(1.15, 0.72, 0.1));
    const boardMat = trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.45, flatShading: true })
    );
    const boardPostGeo = trackDisposable(new THREE.BoxGeometry(0.1, 1.4, 0.1));
    const boardPostMat = trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.7, flatShading: true })
    );
    const boardInstanced = new THREE.InstancedMesh(boardGeo, boardMat, boardCount);
    const boardPostInstanced = new THREE.InstancedMesh(boardPostGeo, boardPostMat, boardCount);
    boardInstanced.name = 'track_brake_boards';
    boardPostInstanced.name = 'track_brake_board_posts';

    const col100 = new THREE.Color('#F8FAFC');
    const col50 = new THREE.Color('#F59E0B');
    const colCrest = new THREE.Color('#EF4444');
    const colSurface = new THREE.Color('#D97706');

    for (let idx = 0; idx < boardCount; idx++) {
      const m = brakeBoardPositions[idx];
      const s = m.sample;
      const outerLat =
        s.widthM * 0.5 + kerbWidthM + runoffWidthM + topShiftVisualM + railThick + 1.05;
      const pPost = evalSurfacePoint(s, m.side * outerLat, 0.7);
      const pBoard = evalSurfacePoint(s, m.side * outerLat, 1.45);
      const basis = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(-s.right.x, -s.right.y, -s.right.z),
        new THREE.Vector3(s.normal.x, s.normal.y, s.normal.z),
        new THREE.Vector3(s.tangent.x, s.tangent.y, s.tangent.z)
      );
      dummy.quaternion.setFromRotationMatrix(basis);
      dummy.scale.set(1, 1, 1);

      dummy.position.set(pPost.x, pPost.y, pPost.z);
      dummy.updateMatrix();
      boardPostInstanced.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(pBoard.x, pBoard.y, pBoard.z);
      dummy.updateMatrix();
      boardInstanced.setMatrixAt(idx, dummy.matrix);

      const c =
        m.kind === '100'
          ? col100
          : m.kind === '50'
          ? col50
          : m.kind === 'crest'
          ? colCrest
          : colSurface;
      boardInstanced.setColorAt(idx, c);
    }
    boardPostInstanced.instanceMatrix.needsUpdate = true;
    boardInstanced.instanceMatrix.needsUpdate = true;
    if (boardInstanced.instanceColor) boardInstanced.instanceColor.needsUpdate = true;
    root.add(boardPostInstanced);
    root.add(boardInstanced);
  }

  // =========================================================================
  // 7. GPU INSTANCED LOW-POLY PROPS (Trees, Boulders, Apex Bollards)
  // =========================================================================
  const isSafeFromRoad = (x: number, z: number, extraMargin: number): boolean => {
    const q = spatialIndex.queryClearance(x, z, extraMargin);
    const minClear =
      q.nearestSample.widthM * 0.5 +
      kerbWidthM +
      runoffWidthM +
      extraMargin +
      (q.nearestSample.inPassingZone ? 4.0 : 0);
    return q.nearestDist >= minClear;
  };

  // 7A. Low-Poly Trees (2 DC)
  const targetTrees =
    schema.treeDensity <= 0 ? 0 : Math.floor(220 * Math.max(0.05, schema.treeDensity));
  const treeMatrices: THREE.Matrix4[] = [];
  const foliageMatrices: THREE.Matrix4[] = [];
  const foliageColors: THREE.Color[] = [];

  const treePalette = isMountain
    ? ['#1E4D2B', '#2D6A4F', '#40916C', '#E07A5F', '#D97706']
    : isMidnightCity
    ? ['#1E3A2F', '#264653', '#2A4D3E']
    : ['#2B580C', '#3E7C17', '#5C9438', '#4F772D'];

  for (let attempt = 0; attempt < targetTrees * 4 && treeMatrices.length < targetTrees; attempt++) {
    const s = samples[prng.int(0, n - 1)];
    const side = prng.next() > 0.5 ? 1 : -1;
    const lateralDist =
      s.widthM * 0.5 + kerbWidthM + runoffWidthM + prng.range(7.0, 68.0);
    const px = s.position.x + s.right.x * side * lateralDist + prng.range(-4, 4);
    const pz = s.position.z + s.right.z * side * lateralDist + prng.range(-4, 4);
    if (!isSafeFromRoad(px, pz, 4.5)) continue;

    const py = evalTerrainHeight(px, pz).y;
    const scale = prng.range(0.75, 1.85);
    const rotY = prng.range(0, Math.PI * 2);

    dummy.position.set(px, py + 1.1 * scale, pz);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(scale, scale, scale);
    dummy.updateMatrix();
    treeMatrices.push(dummy.matrix.clone());

    dummy.position.set(px, py + 3.4 * scale, pz);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(scale, scale * (isMountain ? 1.3 : 1.15), scale);
    dummy.updateMatrix();
    foliageMatrices.push(dummy.matrix.clone());

    const baseTreeHex = treePalette[prng.int(0, treePalette.length - 1)];
    const tc = new THREE.Color(baseTreeHex);
    tc.offsetHSL((prng.next() - 0.5) * 0.03, 0, (prng.next() - 0.5) * 0.08);
    foliageColors.push(tc);
  }

  if (treeMatrices.length > 0) {
    const trunkGeo = trackDisposable(new THREE.CylinderGeometry(0.22, 0.34, 2.4, 5));
    const trunkMat = trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#5C4033', roughness: 0.92, flatShading: true })
    );
    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treeMatrices.length);
    trunkMesh.castShadow = false;
    trunkMesh.receiveShadow = true;

    const crownGeo = trackDisposable(new THREE.ConeGeometry(1.75, 4.6, 6));
    const crownMat = trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.82, flatShading: true })
    );
    const crownMesh = new THREE.InstancedMesh(crownGeo, crownMat, foliageMatrices.length);
    crownMesh.castShadow = false;
    crownMesh.receiveShadow = true;

    for (let i = 0; i < treeMatrices.length; i++) {
      trunkMesh.setMatrixAt(i, treeMatrices[i]);
      crownMesh.setMatrixAt(i, foliageMatrices[i]);
      crownMesh.setColorAt(i, foliageColors[i]);
    }
    trunkMesh.instanceMatrix.needsUpdate = true;
    crownMesh.instanceMatrix.needsUpdate = true;
    if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;
    root.add(trunkMesh);
    root.add(crownMesh);
  }

  // 7B. Low-Poly Boulders / Rocks (1 DC)
  const targetRocks =
    schema.rockDensity <= 0 ? 0 : Math.floor(130 * Math.max(0.05, schema.rockDensity));
  const rockMatrices: THREE.Matrix4[] = [];
  const rockColors: THREE.Color[] = [];
  const baseRockHex = isVolcanicRally ? '#57534E' : isMountain ? '#64748B' : '#78716C';

  for (let attempt = 0; attempt < targetRocks * 4 && rockMatrices.length < targetRocks; attempt++) {
    const s = samples[prng.int(0, n - 1)];
    const side = prng.next() > 0.5 ? 1 : -1;
    const lateralDist =
      s.widthM * 0.5 + kerbWidthM + runoffWidthM + prng.range(5.5, 56.0);
    const px = s.position.x + s.right.x * side * lateralDist + prng.range(-3, 3);
    const pz = s.position.z + s.right.z * side * lateralDist + prng.range(-3, 3);
    if (!isSafeFromRoad(px, pz, 3.6)) continue;

    const py = evalTerrainHeight(px, pz).y;
    const sx = prng.range(0.8, 3.4);
    const sy = prng.range(0.6, 2.4);
    const sz = prng.range(0.8, 3.2);

    dummy.position.set(px, py + sy * 0.35, pz);
    dummy.rotation.set(prng.range(0, Math.PI), prng.range(0, Math.PI), prng.range(0, Math.PI));
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    rockMatrices.push(dummy.matrix.clone());

    const rc = new THREE.Color(baseRockHex);
    rc.offsetHSL(0, (prng.next() - 0.5) * 0.05, (prng.next() - 0.5) * 0.14);
    rockColors.push(rc);
  }

  if (rockMatrices.length > 0) {
    const rockGeo = trackDisposable(new THREE.DodecahedronGeometry(1.0, 0));
    const rockMat = trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.9, flatShading: true })
    );
    const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, rockMatrices.length);
    rockMesh.castShadow = false;
    rockMesh.receiveShadow = true;
    for (let i = 0; i < rockMatrices.length; i++) {
      rockMesh.setMatrixAt(i, rockMatrices[i]);
      rockMesh.setColorAt(i, rockColors[i]);
    }
    rockMesh.instanceMatrix.needsUpdate = true;
    if (rockMesh.instanceColor) rockMesh.instanceColor.needsUpdate = true;
    root.add(rockMesh);
  }

  // 7C. Apex Bollards along tight kerbs (1 DC, skipped when kerbWidthM === 0)
  if (hasKerbStrip) {
    const bollardMatrices: THREE.Matrix4[] = [];
    const bollardStep = Math.max(4, Math.round(n / 90));
    for (let i = 0; i < n; i += bollardStep) {
      const s = samples[i];
      if (s.inPassingZone || s.inDriftZone) continue;
      if (s.curvature < 0.012) continue;
      const hw = s.widthM * 0.5;
      if (s.kerbLeft && s.signedCurvature < 0) {
        const p = evalSurfacePoint(s, -(hw + kerbWidthM + 0.45), 0.36);
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        bollardMatrices.push(dummy.matrix.clone());
      }
      if (s.kerbRight && s.signedCurvature > 0) {
        const p = evalSurfacePoint(s, hw + kerbWidthM + 0.45, 0.36);
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        bollardMatrices.push(dummy.matrix.clone());
      }
    }

    if (bollardMatrices.length > 0) {
      const bollardGeo = trackDisposable(new THREE.CylinderGeometry(0.1, 0.13, 0.72, 6));
      const bollardMat = trackDisposable(
        new THREE.MeshStandardMaterial({
          color: '#FF5722',
          emissive: '#FF5722',
          emissiveIntensity: 0.18,
          roughness: 0.45,
          flatShading: true,
        })
      );
      const bollardMesh = new THREE.InstancedMesh(bollardGeo, bollardMat, bollardMatrices.length);
      bollardMesh.castShadow = false;
      for (let i = 0; i < bollardMatrices.length; i++) {
        bollardMesh.setMatrixAt(i, bollardMatrices[i]);
      }
      bollardMesh.instanceMatrix.needsUpdate = true;
      root.add(bollardMesh);
    }
  }

  const dispose = () => {
    for (const item of disposables) {
      item.dispose();
    }
  };

  const renderHandle: ITrackRenderHandle = {
    handleId: collisionHandle.handleId,
    trackId: collisionHandle.trackId,
    trackVersion: collisionHandle.trackVersion,
    geometryHash: collisionHandle.geometryHash,
    sceneObject: root,
    dispose,
  };

  const legacySpawn = spline.getLegacySpawnTransform();
  const geometryData: ITrackGeometryDataV2 = {
    trackSchema: schema,
    spline,
    roadVertices: collisionHandle.roadVertices,
    roadIndices: collisionHandle.roadIndices,
    wallVertices: collisionHandle.wallVertices,
    wallIndices: collisionHandle.wallIndices,
    triangleSurfaces: collisionHandle.triangleSurfaces,
    spawnPosition: legacySpawn.position,
    spawnRotation: legacySpawn.rotation,
    collisionHandle,
    renderHandle,
  };

  return {
    group: root,
    geometryData,
    collisionHandle,
    renderHandle,
    dispose,
  };
}
