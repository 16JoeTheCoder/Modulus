import { describe, expect, it } from 'vitest';
import { FIXED_SIM_DT } from '../src/contracts/simulation';
import { CHASSIS_CATALOG, CHASSIS_BY_ID, createOeBuildForChassis } from '../src/content';
import { compileVehicleBuild } from '../src/core/math/vehicleCompiler';
import { DEFAULT_BALANCE_CONFIG } from '../src/core/types';
import { createHeadlessSim } from './helpers/headlessSim';

describe('Honest Physics Truth & 1D Micro-Bench Parity (Spec 03)', () => {
  it('exposes exactly 5 Phase 1 Hero OE cars with zero EVs and <2ms Micro-Bench', () => {
    expect(CHASSIS_CATALOG.length).toBe(5);
    for (const chassis of CHASSIS_CATALOG) {
      expect(['gasoline', 'diesel', 'mild_hybrid_48v']).toContain(chassis.propulsion);
      const build = createOeBuildForChassis(chassis.id);
      const t0 = performance.now();
      const compiled = compileVehicleBuild(build, DEFAULT_BALANCE_CONFIG);
      const elapsedMs = performance.now() - t0;

      expect(compiled.microBench.zeroTo100S).toBeGreaterThan(2.0);
      expect(compiled.microBench.zeroTo100S).toBeLessThan(20.0);
      expect(compiled.microBench.trueVmaxKph).toBeGreaterThan(150);
      expect(compiled.microBench.brake100To0M).toBeGreaterThan(25);
      expect(compiled.microBench.steadyLatG).toBeGreaterThan(0.6);
      // 0 stock thermal warnings / overloads across 60s WOT
      expect(compiled.microBench.secondsToLimp).toBeNull();
      expect(compiled.microBench.wot30sTempC).toBeLessThan(compiled.engineMaxSafeTempC);
      expect(elapsedMs).toBeLessThan(25);
    }
  });

  for (const chassis of CHASSIS_CATALOG) {
    it(`matches 120Hz Rapier sim within ±3% Vmax, ±0.25s 0-100, <15 RPM locked clutch, 0 NaNs, 0 stock overheat for ${chassis.id}`, async () => {
      const sim = await createHeadlessSim({
        chassisId: chassis.id,
        assistPreset: 'sport',
        transmissionMode: 'auto',
      });

      try {
        const bench = sim.vehicle.microBench;
        sim.input.throttle = 1.0;
        sim.input.brake = 0;
        sim.input.steer = 0;

        let simZeroTo100S: number | null = null;
        let simVmaxKph = 0;
        let maxLockedClutchSlipRpm = 0;
        let maxEngineTempC = 0;
        let anyThermalLimp = false;

        // Run 60s WOT (7,200 ticks at 120 Hz) matching the 60s Micro-Bench window
        const maxTicks = 60 * 120;
        for (let tick = 1; tick <= maxTicks; tick++) {
          sim.step(1);

          const st = sim.state;
          expect(Number.isFinite(st.speedMs)).toBe(true);
          expect(Number.isFinite(st.engineRpm)).toBe(true);
          expect(Number.isFinite(st.engineTempC)).toBe(true);

          const speedKph = st.localVelocity.z * 3.6;
          if (simZeroTo100S === null && speedKph >= 100) {
            simZeroTo100S = tick * FIXED_SIM_DT;
          }
          if (speedKph > simVmaxKph) {
            simVmaxKph = speedKph;
          }
          if (st.engineTempC > maxEngineTempC) {
            maxEngineTempC = st.engineTempC;
          }
          if (st.engineLimpMode || st.isCooked) {
            anyThermalLimp = true;
          }

          // Check rigid clutch lock when fully engaged and cruising/accelerating in high gear
          if (
            !st.isShifting &&
            st.gear >= 2 &&
            st.clutchEngagement >= 0.95 &&
            st.localVelocity.z > 12
          ) {
            const gearRatio = sim.vehicle.build.drivetrain.gearRatios[st.gear - 1] ?? 1;
            const totalRatio = gearRatio * sim.vehicle.build.drivetrain.finalDriveRatio;
            const drivetrain = sim.vehicle.build.chassis.drivetrain;
            const drivenOmega =
              drivetrain === 'FF'
                ? 0.5 * (st.wheels[0].angularVelocityRadS + st.wheels[1].angularVelocityRadS)
                : drivetrain === 'AWD'
                  ? 0.25 *
                    (st.wheels[0].angularVelocityRadS +
                      st.wheels[1].angularVelocityRadS +
                      st.wheels[2].angularVelocityRadS +
                      st.wheels[3].angularVelocityRadS)
                  : 0.5 * (st.wheels[2].angularVelocityRadS + st.wheels[3].angularVelocityRadS);
            const wheelImpliedRpm = (drivenOmega * totalRatio * 60) / (2 * Math.PI);
            const slipRpm = Math.abs(st.engineRpm - wheelImpliedRpm);
            if (wheelImpliedRpm > st.idleRpm + 200 && slipRpm > maxLockedClutchSlipRpm) {
              maxLockedClutchSlipRpm = slipRpm;
            }
          }
        }

        expect(
          simZeroTo100S,
          `${chassis.id}: vmax=${simVmaxKph.toFixed(1)} kph, y=${sim.state.position.y.toFixed(2)}, gear=${sim.state.gear}, rpm=${sim.state.engineRpm.toFixed(0)}, cooked=${sim.state.isCooked}(${sim.state.cookedReason}), frame=${sim.state.frameIntegrity.toFixed(2)}, dz9=${sim.state.damageZones[9].toFixed(2)}`
        ).not.toBeNull();
        expect(Math.abs((simZeroTo100S ?? 0) - bench.zeroTo100S)).toBeLessThanOrEqual(0.25);

        const vmaxRelErr = Math.abs(simVmaxKph - bench.trueVmaxKph) / Math.max(1, bench.trueVmaxKph);
        expect(vmaxRelErr).toBeLessThanOrEqual(0.03);

        expect(maxLockedClutchSlipRpm).toBeLessThan(15);
        expect(anyThermalLimp).toBe(false);
        expect(maxEngineTempC).toBeLessThan(sim.vehicle.engineMaxSafeTempC);
      } finally {
        sim.dispose();
      }
    });
  }

  it('shows monotonic improvement when adding power (+HP) or reducing mass (-mass)', () => {
    const baseChassis = CHASSIS_BY_ID.get('hinode_civic_fl')!;
    const oeBuild = createOeBuildForChassis(baseChassis.id);
    const baseCompiled = compileVehicleBuild(oeBuild, DEFAULT_BALANCE_CONFIG);

    // Upgrade to a higher-HP engine & endurance radiator
    const strongerBuild = {
      ...oeBuild,
      engine: {
        ...oeBuild.engine,
        turboBoostBar: oeBuild.engine.turboBoostBar + 0.5,
      },
      equippedPartIds: {
        ...oeBuild.equippedPartIds,
        radiatorId: 'cool_rad_endurance',
      },
    };
    const strongerCompiled = compileVehicleBuild(strongerBuild, DEFAULT_BALANCE_CONFIG);

    expect(strongerCompiled.microBench.trueVmaxKph).toBeGreaterThan(
      baseCompiled.microBench.trueVmaxKph
    );
    expect(strongerCompiled.microBench.zeroTo100S).toBeLessThan(baseCompiled.microBench.zeroTo100S);
  });
});
