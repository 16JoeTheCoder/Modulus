import { describe, expect, it } from 'vitest';
import { initRapier } from './helpers/rapier';

describe('Rapier3D WASM smoke check', () => {
  it('initializes @dimforge/rapier3d-compat and steps a dynamic rigid body at 120 Hz', async () => {
    const RAPIER = await initRapier();
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = 1 / 120;

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 10, 0);
    const body = world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(1, 0.5, 2);
    world.createCollider(colliderDesc, body);

    for (let i = 0; i < 120; i++) {
      world.step();
    }

    const pos = body.translation();
    // After 1.0s of freefall under -9.81 m/s^2, y ≈ 10 - 0.5 * 9.81 = 5.095 m
    expect(Number.isFinite(pos.y)).toBe(true);
    expect(pos.y).toBeLessThan(6.0);
    expect(pos.y).toBeGreaterThan(4.5);

    world.free();
  });
});
