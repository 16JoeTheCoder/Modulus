import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface IColoredGeometryPart {
  geo: THREE.BufferGeometry;
  color: THREE.ColorRepresentation;
  matrix?: THREE.Matrix4;
}

export interface IPlainGeometryPart {
  geo: THREE.BufferGeometry;
  matrix?: THREE.Matrix4;
}

/**
 * Normalizes a BufferGeometry to non-indexed with strictly `position` and `normal`
 * (and optional `color`) attributes so `mergeGeometries` never fails on attribute mismatch.
 */
function normalizeGeometry(
  source: THREE.BufferGeometry,
  matrix?: THREE.Matrix4,
  color?: THREE.ColorRepresentation
): THREE.BufferGeometry {
  const geo = source.index ? source.toNonIndexed() : source.clone();
  if (matrix) {
    geo.applyMatrix4(matrix);
  }
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }

  // Strip any extra attributes (uv, uv1, tangent, etc.) so all merged parts share identical layout
  for (const attrName of Object.keys(geo.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'color') {
      geo.deleteAttribute(attrName);
    }
  }

  if (color !== undefined) {
    const posAttr = geo.getAttribute('position');
    const count = posAttr.count;
    const c = new THREE.Color(color);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  } else if (geo.getAttribute('color')) {
    geo.deleteAttribute('color');
  }

  return geo;
}

/**
 * Merges multiple geometries with baked per-part vertex colors into 1 single BufferGeometry (1 Draw Call).
 * Immediately disposes all temporary normalized geometries (and optionally the input geometries)
 * so `renderer.info.memory.geometries` never leaks.
 */
export function mergeColoredGeometries(
  parts: IColoredGeometryPart[],
  disposeInputs = true
): THREE.BufferGeometry {
  if (parts.length === 0) {
    const empty = new THREE.BufferGeometry();
    empty.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
    empty.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(0), 3));
    empty.setAttribute('color', new THREE.BufferAttribute(new Float32Array(0), 3));
    return empty;
  }

  const normalized: THREE.BufferGeometry[] = [];
  for (const part of parts) {
    normalized.push(normalizeGeometry(part.geo, part.matrix, part.color));
    if (disposeInputs) {
      part.geo.dispose();
    }
  }

  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) {
    g.dispose();
  }
  if (!merged) {
    throw new Error('MaterialBank: mergeColoredGeometries failed to merge buffer geometries.');
  }
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Merges multiple single-material geometries into 1 BufferGeometry (1 Draw Call),
 * disposing all temporary intermediates immediately.
 */
export function mergePlainGeometries(
  parts: IPlainGeometryPart[],
  disposeInputs = true
): THREE.BufferGeometry {
  if (parts.length === 0) {
    const empty = new THREE.BufferGeometry();
    empty.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
    empty.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(0), 3));
    return empty;
  }

  const normalized: THREE.BufferGeometry[] = [];
  for (const part of parts) {
    normalized.push(normalizeGeometry(part.geo, part.matrix));
    if (disposeInputs) {
      part.geo.dispose();
    }
  }

  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) {
    g.dispose();
  }
  if (!merged) {
    throw new Error('MaterialBank: mergePlainGeometries failed to merge buffer geometries.');
  }
  merged.computeBoundingSphere();
  return merged;
}

/** Helper to compose a static transform matrix for geometry baking. */
export function makePartMatrix(
  px = 0,
  py = 0,
  pz = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
  m.compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(sx, sy, sz));
  return m;
}

/**
 * Singleton GPU Resource Cache (`MaterialBank`) for MODULUS v2.
 *
 * Caches shared `BufferGeometry` (4 body templates, 2 Phase-1 dash archetypes,
 * wheel/pedal/limb primitives) and shared `Material` instances so 10+ Showroom
 * car swaps keep `renderer.info.memory.geometries` flat with zero VRAM leak.
 *
 * Cached resources are owned by the bank and must NOT be disposed by individual car rigs;
 * per-car unique resources (e.g. dynamic LCD CanvasTexture or paint-specific merged shells
 * if not cached) are tracked and disposed deterministically in `prevCar.dispose()`.
 */
export class MaterialBank {
  private readonly geometries = new Map<string, THREE.BufferGeometry>();
  private readonly materials = new Map<string, THREE.Material>();

  public getGeometry(
    key: string,
    factory: () => THREE.BufferGeometry
  ): THREE.BufferGeometry {
    let geo = this.geometries.get(key);
    if (!geo) {
      geo = factory();
      geo.userData.materialBankKey = key;
      this.geometries.set(key, geo);
    }
    return geo;
  }

  public getMaterial<T extends THREE.Material>(
    key: string,
    factory: () => T
  ): T {
    let mat = this.materials.get(key) as T | undefined;
    if (!mat) {
      mat = factory();
      mat.userData.materialBankKey = key;
      this.materials.set(key, mat);
    }
    return mat;
  }

  public hasGeometry(key: string): boolean {
    return this.geometries.has(key);
  }

  public hasMaterial(key: string): boolean {
    return this.materials.has(key);
  }

  public getStats(): { geometries: number; materials: number } {
    return {
      geometries: this.geometries.size,
      materials: this.materials.size,
    };
  }

  /** Only for full app teardown or test isolation. */
  public clearAll(): void {
    for (const geo of this.geometries.values()) {
      geo.dispose();
    }
    for (const mat of this.materials.values()) {
      mat.dispose();
    }
    this.geometries.clear();
    this.materials.clear();
  }
}

export const materialBank = new MaterialBank();
