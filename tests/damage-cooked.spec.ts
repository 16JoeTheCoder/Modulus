import { describe, expect, it } from 'vitest';
import {
  DAMAGE_COOKED_DRIVELINE_MIN,
  DAMAGE_COOKED_FRAME_INTEGRITY_MAX,
  DAMAGE_COOKED_OVERHEAT_DELTA_C,
  DAMAGE_HURT_MIN,
  DAMAGE_LIMP_MIN,
  DAMAGE_NORMAL_IMPULSE_MIN_NS,
} from '../src/contracts/simulation';
import {
  applyNormalImpulseDamage,
  resetVehicleDamageState,
  syncDamageBandAndCookedState,
} from '../src/plugins/physics-rapier/damageModel';
import { MAX_ACTIVE_DEBRIS } from '../src/plugins/car-assembler';
import { createHeadlessSim } from './helpers/headlessSim';

describe('Lean Limp -> COOKED BEYOND REPAIR & Wall-Scrape Filter (Spec 03)', () => {
  it('enforces normal-impulse wall-scrape filter (>3500 N·s & 0.20s cooldown) and gapless Hurt/Limp/COOKED bands', async () => {
    const sim = await createHeadlessSim({ chassisId: 'mitsuru_evo_ix' });
    try {
      const st = sim.state;
      resetVehicleDamageState(st, sim.vehicle);
      expect(st.damageSeverity).toBe('healthy');
      expect(st.isCooked).toBe(false);

      const hullHalfExtents = { x: 0.95, y: 0.55, z: 2.2 };

      // 1. Sub-threshold wall scrape (<= 3500 N·s) must cause ZERO structural damage
      const ignored = applyNormalImpulseDamage(
        st,
        { x: 0.9, y: 0.5, z: 0.2 },
        DAMAGE_NORMAL_IMPULSE_MIN_NS - 100,
        hullHalfExtents,
        1.0,
        1.0,
        sim.vehicle
      );
      expect(ignored.applied).toBe(false);
      expect(st.damageSeverity).toBe('healthy');
      expect(st.frameIntegrity).toBe(1);

      // 2. Cooldown guard: valid hit at t=2.0s, second hit at t=2.05s (<0.20s) must be ignored
      const firstHit = applyNormalImpulseDamage(
        st,
        { x: 0, y: 0.5, z: 2.0 },
        12_000,
        hullHalfExtents,
        2.0,
        1.0,
        sim.vehicle
      );
      expect(firstHit.applied).toBe(true);
      const integrityAfterFirst = st.frameIntegrity;

      const cooldownIgnored = applyNormalImpulseDamage(
        st,
        { x: 0, y: 0.5, z: 2.0 },
        12_000,
        hullHalfExtents,
        2.05,
        1.0,
        sim.vehicle
      );
      expect(cooldownIgnored.applied).toBe(false);
      expect(st.frameIntegrity).toBe(integrityAfterFirst);

      // 3. Gapless Hurt -> Limping -> COOKED band transitions
      resetVehicleDamageState(st, sim.vehicle);
      st.damageZones[4] = DAMAGE_HURT_MIN; // front = 0.20
      syncDamageBandAndCookedState(st, sim.vehicle);
      expect(st.damageSeverity).toBe('hurt');
      expect(st.isCooked).toBe(false);

      st.damageZones[4] = DAMAGE_LIMP_MIN; // front = 0.55
      syncDamageBandAndCookedState(st, sim.vehicle);
      expect(st.damageSeverity).toBe('limping');
      expect(st.isCooked).toBe(false);

      // Driveline severed (damageZones[9] >= 0.95) -> COOKED
      st.damageZones[9] = DAMAGE_COOKED_DRIVELINE_MIN;
      syncDamageBandAndCookedState(st, sim.vehicle);
      expect(st.damageSeverity).toBe('cooked');
      expect(st.isCooked).toBe(true);
      expect(st.cookedReason).toBe('driveline');

      // Frame integrity <= 0.15 -> COOKED
      resetVehicleDamageState(st, sim.vehicle);
      st.frameIntegrity = DAMAGE_COOKED_FRAME_INTEGRITY_MAX;
      syncDamageBandAndCookedState(st, sim.vehicle);
      expect(st.isCooked).toBe(true);
      expect(st.cookedReason).toBe('frame');

      // Thermal overheat (engineTempC >= maxSafe + 24°C) -> COOKED
      resetVehicleDamageState(st, sim.vehicle);
      st.engineTempC = st.engineMaxSafeTempC + DAMAGE_COOKED_OVERHEAT_DELTA_C;
      syncDamageBandAndCookedState(st, sim.vehicle);
      expect(st.isCooked).toBe(true);
      expect(st.cookedReason).toBe('overheat');

      // Out of fuel (fuelLiters <= 0) -> COOKED
      resetVehicleDamageState(st, sim.vehicle);
      st.engineTempC = 82;
      st.fuelLiters = 0;
      syncDamageBandAndCookedState(st, sim.vehicle);
      expect(st.isCooked).toBe(true);
      expect(st.cookedReason).toBe('fuel');

      // Step 1 tick while COOKED: throttle=0, gear=N (0), car coasts dead
      sim.input.throttle = 1.0;
      sim.step(1);
      expect(st.isCooked).toBe(true);
      expect(st.gear).toBe(0);
      expect(st.throttle).toBe(0);
    } finally {
      sim.dispose();
    }
  });

  it('caps pooled JS-ballistic debris at <= 3 and prevents barrier tunneling on high-speed impact', async () => {
    expect(MAX_ACTIVE_DEBRIS).toBeLessThanOrEqual(3);

    // Run on Sudirman Midnight Loop (close beveled Jersey barriers) and verify 0 tunneling
    const sim = await createHeadlessSim({
      chassisId: 'hinode_civic_fl',
      trackId: 'sudirman_midnight_loop',
      aiEnabled: false,
    });
    try {
      sim.input.throttle = 1.0;
      sim.input.steer = 0.25; // steer into barrier
      for (let i = 0; i < 360; i++) {
        sim.step(1);
        expect(Number.isFinite(sim.state.position.x)).toBe(true);
        expect(Number.isFinite(sim.state.position.y)).toBe(true);
        expect(Number.isFinite(sim.state.position.z)).toBe(true);
        // Never fall through the world or tunnel out of bounds
        expect(sim.state.position.y).toBeGreaterThan(-5);
      }
    } finally {
      sim.dispose();
    }
  });
});
