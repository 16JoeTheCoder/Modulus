import {
  normalizeTrackVersion,
  SURFACE_CODE,
  type BarrierProfile,
  type ITrackCollisionHandle,
  type SurfaceType,
  type Vec3,
} from '../../contracts/simulation';
import { TrackSpline, type ISplineSample } from '../../core/math/spline';
import type { ITrackSplineSchema } from '../../core/types';

export const TRACK_WALL_HEIGHT_M = 2.2;
export const TRACK_WALL_BELOW_M = 0.6;
export const TRACK_WALL_THICKNESS_M = 0.45;
export const JERSEY_BEVEL_RAD = (5 * Math.PI) / 180; // 5° from vertical (85° face)
export const EARTH_BANK_SLOPE_RAD = (24 * Math.PI) / 180;

export interface IBuiltTrackCollision {
  spline: TrackSpline;
  collisionHandle: ITrackCollisionHandle;
}

function evalSurfacePoint(sample: ISplineSample, latOffset: number, upOffset: number): Vec3 {
  return {
    x: sample.position.x + sample.right.x * latOffset + sample.normal.x * upOffset,
    y: sample.position.y + sample.right.y * latOffset + sample.normal.y * upOffset,
    z: sample.position.z + sample.right.z * latOffset + sample.normal.z * upOffset,
  };
}

function surfaceTypeToCode(surface: SurfaceType): number {
  return SURFACE_CODE[surface] ?? SURFACE_CODE.tarmac;
}

/**
 * Computes lateral outward shift at wall top for the track's barrier profile.
 * - `jersey_bevel_5deg`: 5° from-vertical (85° face) beveled Jersey barrier
 * - `earth_bank`: sloped volcanic earth embankment
 * - `f1_wall` / `welded_armco`: vertical smooth welded containment plane
 */
export function computeBarrierTopOutwardShiftM(
  profile: BarrierProfile | undefined,
  wallHeightSpanM: number
): number {
  if (profile === 'jersey_bevel_5deg') {
    return Math.tan(JERSEY_BEVEL_RAD) * wallHeightSpanM;
  }
  if (profile === 'earth_bank') {
    return Math.tan(EARTH_BANK_SLOPE_RAD) * wallHeightSpanM;
  }
  return 0;
}

/**
 * Pure-math / typed-array track collision builder (ZERO Three.js imports).
 * Produces the canonical `ITrackCollisionHandle` (road trimesh, per-track kerbs & runoff,
 * continuous welded containment walls with zero post colliders, standing start grid,
 * ordered timing gates, and bounds) from the exact same `TrackSpline` used by visuals & previews.
 */
export function buildTrackCollision(
  schema: ITrackSplineSchema,
  sampleCount?: number
): IBuiltTrackCollision {
  const spline = new TrackSpline(schema, sampleCount);
  const samples = spline.samples;
  const n = samples.length;
  const trackVersion = normalizeTrackVersion(schema.trackVersion);
  const kerbWidthM = spline.kerbWidthM;
  const runoffWidthM = spline.runoffWidthM;
  const hasKerbStrip = kerbWidthM > 0.01;
  const barrierProfile: BarrierProfile = schema.barrierProfile ?? 'welded_armco';
  const runoffSurfCode: number =
    barrierProfile === 'earth_bank' ? SURFACE_CODE.gravel : SURFACE_CODE.grass;

  // =========================================================================
  // 1. PHYSICS COLLISION TRIMESH (Shared indexed vertices, watertight loop)
  // =========================================================================
  // Omit zero-width kerb columns when kerbWidthM === 0 (e.g. Bromo Caldera Cross)
  // so Rapier receives zero degenerate triangles.
  const COLL_COLS = hasKerbStrip ? 9 : 7;
  const roadVertices = new Float32Array(n * COLL_COLS * 3);
  const roadIndices = new Uint32Array(n * (COLL_COLS - 1) * 6);
  const triangleSurfaces = new Uint8Array(n * (COLL_COLS - 1) * 2);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  // Flat/beveled kerb height strictly <= 3cm (0.03m) per 04_SPEC §1
  const kerbInnerH = 0.028;
  const kerbOuterH = 0.016;

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const halfW = s.widthM * 0.5;
    const kerbLat = halfW + kerbWidthM;
    const outerLat = kerbLat + runoffWidthM;

    const colLats = hasKerbStrip
      ? [-outerLat, -kerbLat, -halfW, -halfW * 0.5, 0, halfW * 0.5, halfW, kerbLat, outerLat]
      : [-outerLat, -halfW, -halfW * 0.5, 0, halfW * 0.5, halfW, outerLat];

    const colUps = hasKerbStrip
      ? [
          -0.06,
          s.kerbLeft ? kerbOuterH : -0.015,
          s.kerbLeft ? kerbInnerH : 0.0,
          0.012,
          0.018,
          0.012,
          s.kerbRight ? kerbInnerH : 0.0,
          s.kerbRight ? kerbOuterH : -0.015,
          -0.06,
        ]
      : [-0.06, 0.0, 0.012, 0.018, 0.012, 0.0, -0.06];

    for (let c = 0; c < COLL_COLS; c++) {
      const p = evalSurfacePoint(s, colLats[c], colUps[c]);
      const vIdx = (i * COLL_COLS + c) * 3;
      roadVertices[vIdx] = p.x;
      roadVertices[vIdx + 1] = p.y;
      roadVertices[vIdx + 2] = p.z;

      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
  }

  let idxCursor = 0;
  let triCursor = 0;
  for (let i = 0; i < n; i++) {
    const iNext = (i + 1) % n;
    const s = samples[i];
    const roadSurfCode = surfaceTypeToCode(s.surface);
    for (let c = 0; c < COLL_COLS - 1; c++) {
      const v00 = i * COLL_COLS + c;
      const v01 = i * COLL_COLS + (c + 1);
      const v10 = iNext * COLL_COLS + c;
      const v11 = iNext * COLL_COLS + (c + 1);

      roadIndices[idxCursor++] = v00;
      roadIndices[idxCursor++] = v01;
      roadIndices[idxCursor++] = v10;

      roadIndices[idxCursor++] = v01;
      roadIndices[idxCursor++] = v11;
      roadIndices[idxCursor++] = v10;

      let surf: number = roadSurfCode;
      if (hasKerbStrip) {
        if (c === 0 || c === 7) surf = runoffSurfCode;
        else if (c === 1) surf = s.kerbLeft ? SURFACE_CODE.kerb : runoffSurfCode;
        else if (c === 6) surf = s.kerbRight ? SURFACE_CODE.kerb : runoffSurfCode;
      } else {
        if (c === 0 || c === 5) surf = runoffSurfCode;
      }

      triangleSurfaces[triCursor++] = surf;
      triangleSurfaces[triCursor++] = surf;
    }
  }

  // =========================================================================
  // 2. CONTINUOUS WELDED CONTAINMENT WALLS (Zero post colliders, zero tunneling)
  //    Extruded solid-back welded prism (inner face + top cap + outer backing)
  //    with per-track profile (5° beveled Jersey, banked earth, F1 wall, Armco).
  // =========================================================================
  const WALL_VERTS_PER_RING = 8; // Left: IB, IT, OT, OB | Right: IB, IT, OT, OB
  const wallVertices = new Float32Array(n * WALL_VERTS_PER_RING * 3);
  const wallIndices = new Uint32Array(n * 6 * 6); // 3 quads per side (inner, top, outer) * 2 sides

  const totalWallSpanM = TRACK_WALL_HEIGHT_M + TRACK_WALL_BELOW_M;
  const topOutwardShiftM = computeBarrierTopOutwardShiftM(barrierProfile, totalWallSpanM);

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const outerLat = s.widthM * 0.5 + kerbWidthM + runoffWidthM;
    const innerTopLat = outerLat + topOutwardShiftM;
    const backBotLat = outerLat + TRACK_WALL_THICKNESS_M;
    const backTopLat = innerTopLat + TRACK_WALL_THICKNESS_M;

    const pLIB = evalSurfacePoint(s, -outerLat, -TRACK_WALL_BELOW_M);
    const pLIT = evalSurfacePoint(s, -innerTopLat, TRACK_WALL_HEIGHT_M);
    const pLOT = evalSurfacePoint(s, -backTopLat, TRACK_WALL_HEIGHT_M);
    const pLOB = evalSurfacePoint(s, -backBotLat, -TRACK_WALL_BELOW_M);

    const pRIB = evalSurfacePoint(s, outerLat, -TRACK_WALL_BELOW_M);
    const pRIT = evalSurfacePoint(s, innerTopLat, TRACK_WALL_HEIGHT_M);
    const pROT = evalSurfacePoint(s, backTopLat, TRACK_WALL_HEIGHT_M);
    const pROB = evalSurfacePoint(s, backBotLat, -TRACK_WALL_BELOW_M);

    const base = i * WALL_VERTS_PER_RING * 3;
    wallVertices[base] = pLIB.x;
    wallVertices[base + 1] = pLIB.y;
    wallVertices[base + 2] = pLIB.z;

    wallVertices[base + 3] = pLIT.x;
    wallVertices[base + 4] = pLIT.y;
    wallVertices[base + 5] = pLIT.z;

    wallVertices[base + 6] = pLOT.x;
    wallVertices[base + 7] = pLOT.y;
    wallVertices[base + 8] = pLOT.z;

    wallVertices[base + 9] = pLOB.x;
    wallVertices[base + 10] = pLOB.y;
    wallVertices[base + 11] = pLOB.z;

    wallVertices[base + 12] = pRIB.x;
    wallVertices[base + 13] = pRIB.y;
    wallVertices[base + 14] = pRIB.z;

    wallVertices[base + 15] = pRIT.x;
    wallVertices[base + 16] = pRIT.y;
    wallVertices[base + 17] = pRIT.z;

    wallVertices[base + 18] = pROT.x;
    wallVertices[base + 19] = pROT.y;
    wallVertices[base + 20] = pROT.z;

    wallVertices[base + 21] = pROB.x;
    wallVertices[base + 22] = pROB.y;
    wallVertices[base + 23] = pROB.z;
  }

  let wIdx = 0;
  const pushWallQuad = (a: number, b: number, c: number, d: number) => {
    wallIndices[wIdx++] = a;
    wallIndices[wIdx++] = b;
    wallIndices[wIdx++] = c;
    wallIndices[wIdx++] = b;
    wallIndices[wIdx++] = d;
    wallIndices[wIdx++] = c;
  };

  for (let i = 0; i < n; i++) {
    const iNext = (i + 1) % n;
    const b0 = i * WALL_VERTS_PER_RING;
    const b1 = iNext * WALL_VERTS_PER_RING;

    const lib0 = b0, lit0 = b0 + 1, lot0 = b0 + 2, lob0 = b0 + 3;
    const rib0 = b0 + 4, rit0 = b0 + 5, rot0 = b0 + 6, rob0 = b0 + 7;

    const lib1 = b1, lit1 = b1 + 1, lot1 = b1 + 2, lob1 = b1 + 3;
    const rib1 = b1 + 4, rit1 = b1 + 5, rot1 = b1 + 6, rob1 = b1 + 7;

    // Left wall: inner face (+right), top cap (+up), outer back (-right)
    pushWallQuad(lib0, lib1, lit0, lit1);
    pushWallQuad(lot0, lit0, lot1, lit1);
    pushWallQuad(lob0, lot0, lob1, lot1);

    // Right wall: inner face (-right), top cap (+up), outer back (+right)
    pushWallQuad(rib0, rit0, rib1, rit1);
    pushWallQuad(rit0, rot0, rit1, rot1);
    pushWallQuad(rot0, rob0, rot1, rob1);
  }

  const startGrid = spline.getStartGridSlots(4);
  const timingGates = spline.buildTimingGates();

  const collisionHandle: ITrackCollisionHandle = {
    handleId: `${schema.id}:${trackVersion}:${spline.geometryHash}`,
    trackId: schema.id,
    trackVersion,
    geometryHash: spline.geometryHash,
    totalLengthM: spline.totalLengthM,
    roadVertices,
    roadIndices,
    wallVertices,
    wallIndices,
    triangleSurfaces,
    startGrid,
    timingGates,
    sectors: spline.sectors,
    zones: spline.zones,
    bounds: {
      min: { x: minX, y: minY, z: minZ },
      max: { x: maxX, y: maxY, z: maxZ },
    },
  };

  return { spline, collisionHandle };
}
