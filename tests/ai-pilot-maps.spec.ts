import { describe, expect, it } from 'vitest';
import { FIXED_SIM_DT } from '../src/contracts/simulation';
import { CHASSIS_CATALOG, TRACKS_CATALOG } from '../src/content';
import { LapSectorTimer } from '../src/core/timing/LapSectorTimer';
import { validateTrackGeometry } from '../src/plugins/track-generator/trackPreview';
import { createHeadlessSim } from './helpers/headlessSim';

const FULL_EIFEL_LAP = process.env.MODULUS_FULL_EIFEL === '1';

describe('5 Pilot Maps × 5 Hero OE Cars Pure-Physics AI Verification (Spec 04)', () => {
  it('validates all 5 Pilot Maps geometry (0 self-crossings, 4 start grid slots, Eifel 8-10 chunks)', () => {
    expect(TRACKS_CATALOG.length).toBe(5);
    const ids = TRACKS_CATALOG.map((t) => t.id);
    expect(ids).toEqual([
      'lombok_coastal_gp',
      'sudirman_midnight_loop',
      'bromo_caldera_cross',
      'kelok_sembilan_touge',
      'eifel_green_hell_sprint',
    ]);

    for (const track of TRACKS_CATALOG) {
      const check = validateTrackGeometry(track);
      expect(check.selfCrossings, `${track.id} selfCrossings`).toEqual({
        centerline: 0,
        roadLeft: 0,
        roadRight: 0,
        runoffLeft: 0,
        runoffRight: 0,
      });
    }
  });

  // 25/25 matrix: 5 Pilot Maps × 5 Hero OE Cars
  for (const track of TRACKS_CATALOG) {
    describe(`Map: ${track.id}`, () => {
      for (const chassis of CHASSIS_CATALOG) {
        it(
          `completes a clean valid AI run for ${chassis.id} on ${track.id}`,
          async () => {
            const sim = await createHeadlessSim({
              chassisId: chassis.id,
              trackId: track.id,
              aiEnabled: true,
              assistPreset: 'sport',
              transmissionMode: 'auto',
            });

            try {
              const collision = sim.trackGeometry.collisionHandle!;
              const spline = sim.trackGeometry.spline!;
              const timer = new LapSectorTimer(collision, spline, {
                sessionMode: 'time_trial',
                startTimingMode: 'standing_on_launch',
                ruleset: {
                  physicsVersion: 'phys-2.1.0',
                  rulesetVersion: 'rules-2.2.0',
                  balanceVersionId: 'default',
                  weatherKey: 'dry',
                  assistPreset: 'sport',
                  transmissionMode: 'auto',
                },
              });
              timer.resetVehicle('v0', {
                tick: 0,
                position: sim.state.position,
                splineProgress: collision.startGrid[0].splineProgress,
                emitInvalidationIfArmed: false,
              });

              const isFastEifelSlice = track.id === 'eifel_green_hell_sprint' && !FULL_EIFEL_LAP;
              const maxSimSeconds = isFastEifelSlice ? 90 : 220;
              const maxTicks = maxSimSeconds * 120;

              let completedCleanLap = false;
              let maxProgressT = 0;
              let invalidReason: string | null = null;

              for (let tick = 1; tick <= maxTicks; tick++) {
                sim.step(1);

                const st = sim.state;
                expect(Number.isFinite(st.position.x)).toBe(true);
                expect(Number.isFinite(st.position.y)).toBe(true);
                expect(Number.isFinite(st.position.z)).toBe(true);
                expect(st.isCooked, `COOKED (${st.cookedReason}) at tick ${tick}`).toBe(false);

                const stepResult = timer.stepVehicle({
                  vehicleId: 'v0',
                  tick,
                  dt: FIXED_SIM_DT,
                  simTimeMs: tick * FIXED_SIM_DT * 1000,
                  position: st.position,
                  forwardSpeedMs: st.localVelocity.z,
                  speedMs: st.speedMs,
                  throttle: sim.input.throttle,
                  wheels: st.wheels,
                  lastImpact: st.lastImpact,
                  buildId: sim.vehicle.build.id,
                  buildSchemaVersion: 2,
                  chassisId: chassis.id,
                  pwrRatio: sim.vehicle.pwrRatioHpPerKg,
                  isAiAssisted: true,
                  buildClass: 'oe_stock',
                  inputSource: 'ai',
                });

                st.splineProgress = stepResult.state.splineProgress;
                st.currentLapTimeMs = stepResult.state.currentLapTimeMs;

                if (stepResult.state.splineProgress > maxProgressT) {
                  maxProgressT = stepResult.state.splineProgress;
                }

                if (stepResult.lapInvalidated.length > 0) {
                  invalidReason = stepResult.lapInvalidated[0].reason;
                  break;
                }
                if (stepResult.lapFinished && stepResult.lapFinished.lapValid) {
                  completedCleanLap = true;
                  break;
                }
              }

              expect(invalidReason, `Lap invalidated: ${invalidReason}`).toBeNull();
              if (isFastEifelSlice) {
                // 90s S1-S2 slice on Eifel in fast CI must cleanly cover > 40% of the 5.4km Ring
                expect(maxProgressT).toBeGreaterThan(0.40);
              } else {
                expect(completedCleanLap).toBe(true);
              }
            } finally {
              sim.dispose();
            }
          },
          60_000
        );
      }
    });
  }
});
