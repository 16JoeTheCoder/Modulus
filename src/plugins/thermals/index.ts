import { computeThermalAndWearGripMultiplier } from '../../core/math/pacejka';
import {
  DEFAULT_BALANCE_CONFIG,
  type DamageSeverity,
  type EngineLayout,
  type ICompiledVehicle,
  type IEngineContext,
  type IGlobalBalanceConfig,
  type IInputState,
  type IModulusPlugin,
  type IVehicleRuntimeState,
} from '../../core/types';
import {
  DEFAULT_COOLANT_CAPACITY_L,
  LIMP_COOLANT_LEAK_L_PER_S,
  syncDamageBandAndCookedState,
} from '../physics-rapier/damageModel';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export interface IEngineThermalStepInput {
  engineTempC: number;
  ambientTempC: number;
  speedMs: number;
  enginePowerHp: number;
  engineRpm: number;
  redlineRpm: number;
  turboBoostBar: number;
  throttle: number;
  engineLayout: EngineLayout;
  engineHeatMultiplier: number;
  radiatorCoolingKw: number;
  engineThermalCapacityJPerC: number;
  heatBias: number;
  coolingDamageZone01: number;
  damageSeverity: DamageSeverity;
  coolantFraction01: number;
  engineRunning: boolean;
  dt: number;
}

/**
 * Shared engine heat-rejection / radiator balance integrator used 1:1 by both the
 * 120Hz ThermalsPlugin and the <2ms 1D Micro-Bench (`src/core/math/microBench.ts`).
 */
export function stepEngineTemperatureC(params: IEngineThermalStepInput): number {
  const layoutHeatMult = params.engineLayout === 'Rotary' ? 1.18 : 1.0;
  const overRevExcess = Math.max(0, params.engineRpm - params.redlineRpm);
  const overRevMult = 1 + Math.pow(overRevExcess / 450, 1.5) * 0.55;

  let engineHeatW = 0;
  if (params.engineRunning) {
    const idleFloorW = 3600;
    const combustionWasteW =
      params.enginePowerHp * 240 * params.engineHeatMultiplier * layoutHeatMult;
    const boostHeatW =
      params.turboBoostBar * 6800 * (0.2 + 0.8 * clamp(params.throttle, 0, 1));
    engineHeatW = (idleFloorW + (combustionWasteW + boostHeatW) * overRevMult) * params.heatBias;
  }

  // Phase 1 Hurt/Limping cooling penalty: -20% cooling in Hurt/Limping + coolant level degradation
  const bandCoolingMult =
    params.damageSeverity === 'hurt' || params.damageSeverity === 'limping' || params.damageSeverity === 'cooked'
      ? 0.80
      : 1.0;
  const zoneCoolingMult = 1 - clamp(params.coolingDamageZone01, 0, 1) * 0.35;
  const coolantMult = clamp(params.coolantFraction01, 0.08, 1.0);
  const coolingHealth = bandCoolingMult * zoneCoolingMult * coolantMult;

  const airflowFactor = 0.28 + 0.72 * clamp(params.speedMs / 42, 0, 1.35);
  const thermostatOpen = clamp((params.engineTempC - 74) / 14, 0.08, 1.0);
  const engineDeltaT = Math.max(0, params.engineTempC - params.ambientTempC);
  const engineCoolW =
    params.radiatorCoolingKw *
    1000 *
    coolingHealth *
    airflowFactor *
    thermostatOpen *
    (engineDeltaT / 75);

  const engineCap = Math.max(8000, params.engineThermalCapacityJPerC);
  return clamp(
    params.engineTempC + ((engineHeatW - engineCoolW) / engineCap) * params.dt,
    params.ambientTempC,
    170
  );
}

export class ThermalsPlugin implements IModulusPlugin {
  public readonly id = 'thermals';
  public readonly version = '2.1.0';
  public readonly priority = 70;

  private ctx: IEngineContext | null = null;
  private vehicle: ICompiledVehicle | null = null;
  private balanceConfig: IGlobalBalanceConfig = DEFAULT_BALANCE_CONFIG;

  public init(ctx: IEngineContext): void {
    this.ctx = ctx;
    this.vehicle = ctx.getCompiledVehicle();
    this.balanceConfig = ctx.getBalanceConfig();
  }

  public onBalanceConfigUpdated(config: IGlobalBalanceConfig): void {
    this.balanceConfig = config;
  }

  public onBuildCompiled(vehicle: ICompiledVehicle): void {
    this.vehicle = vehicle;
  }

  public onPhysicsStep(dt: number, state: IVehicleRuntimeState, input: IInputState): void {
    const vehicle = this.vehicle ?? this.ctx?.getCompiledVehicle();
    if (!vehicle) return;

    const { build } = vehicle;
    const heatBias = this.balanceConfig.physics_bias.thermal_heat_soak_mult;
    const ambientC = state.ambientTempC;
    const trackC = state.trackTempC;
    const speedMs = state.speedMs;

    // ------------------------------------------------------------------
    // 1. Coolant Leak (Limping) & Engine Thermal Balance
    // ------------------------------------------------------------------
    const nominalCoolantL = Math.max(2.0, vehicle.coolantCapacityL ?? DEFAULT_COOLANT_CAPACITY_L);
    if (!Number.isFinite(state.coolantLiters)) {
      state.coolantLiters = nominalCoolantL;
    }

    if (state.damageSeverity === 'limping' || state.damageSeverity === 'cooked') {
      // 03_SPEC §3: Limping band leaks coolant at -0.08 L/s
      state.coolantLiters = Math.max(0, state.coolantLiters - LIMP_COOLANT_LEAK_L_PER_S * dt);
    }

    const coolantFraction01 = clamp(state.coolantLiters / nominalCoolantL, 0.08, 1.0);
    const engineRunning = !state.engineBlown && !state.isCooked && state.fuelLiters > 0;

    state.engineTempC = stepEngineTemperatureC({
      engineTempC: state.engineTempC,
      ambientTempC: ambientC,
      speedMs,
      enginePowerHp: state.enginePowerHp,
      engineRpm: state.engineRpm,
      redlineRpm: vehicle.redlineRpm,
      turboBoostBar: state.turboBoostBar,
      throttle: input.throttle,
      engineLayout: build.engine.layout,
      engineHeatMultiplier: vehicle.engineHeatMultiplier,
      radiatorCoolingKw: vehicle.radiatorCoolingKw,
      engineThermalCapacityJPerC: vehicle.engineThermalCapacityJPerC,
      heatBias,
      coolingDamageZone01: state.damageZones[8] ?? 0,
      damageSeverity: state.damageSeverity,
      coolantFraction01,
      engineRunning,
      dt,
    });

    // Engine limp mode with hysteresis & terminal COOKED overheat threshold (+24°C)
    if (!state.engineLimpMode && state.engineTempC >= vehicle.engineMaxSafeTempC) {
      state.engineLimpMode = true;
    } else if (
      state.engineLimpMode &&
      !state.isCooked &&
      state.damageSeverity !== 'limping' &&
      state.engineTempC <= vehicle.engineMaxSafeTempC - 8
    ) {
      state.engineLimpMode = false;
    }

    syncDamageBandAndCookedState(state, vehicle, this.ctx?.events);

    // ------------------------------------------------------------------
    // 2. Per-Corner Brake Rotor & Tire Thermals + Wear / Fade
    // ------------------------------------------------------------------
    const rotorSizeScale = build.brakes.rotorDiameterMm / 320;
    const rotorBaseCap =
      build.brakes.rotorMaterial === 'Carbon-Ceramic'
        ? 1150
        : build.brakes.rotorMaterial === 'Slotted Steel'
          ? 1450
          : 1650;
    const rotorCapJPerC = rotorBaseCap * rotorSizeScale;

    const psiFlexFactor = clamp(1 + (28.5 - build.wheelsAndTires.coldPressurePsi) * 0.035, 0.72, 1.38);
    const [, maxOptTireC] = vehicle.tireOptimalTempWindowC;
    const limpBrakeFadeMult =
      state.damageSeverity === 'limping' || state.damageSeverity === 'cooked' ? 0.50 : 1.0;

    for (let i = 0; i < 4; i++) {
      const w = state.wheels[i];
      const isFront = i < 2;
      const wheelRadiusM = isFront ? vehicle.wheelRadiusFrontM : vehicle.wheelRadiusRearM;

      // --- 2a. Brake Rotor Heat & Cooling (fixes 0W Pro-lockup brake heating) ---
      const wheelSpinBrakeW = Math.abs(w.brakeTorqueNm * w.angularVelocityRadS);
      const effectiveBrakeForceN = Math.min(
        Math.abs(w.longitudinalForceN),
        w.brakeTorqueNm / Math.max(0.25, wheelRadiusM)
      );
      const kineticLockupBrakeW =
        w.grounded && w.brakeTorqueNm > 10 && speedMs > 1.0
          ? effectiveBrakeForceN * speedMs * 0.75
          : 0;
      const brakePowerW = Math.max(wheelSpinBrakeW, kineticLockupBrakeW) * 0.88 * heatBias;

      const brakeDeltaT = Math.max(0, w.brakeTempC - ambientC);
      const brakeConvectiveW = (10 + speedMs * 1.35 * vehicle.brakeCoolingFactor) * brakeDeltaT;
      const brakeRadiativeW = 0.000014 * Math.pow(brakeDeltaT, 2.35);

      w.brakeTempC = clamp(
        w.brakeTempC + ((brakePowerW - brakeConvectiveW - brakeRadiativeW) / rotorCapJPerC) * dt,
        ambientC,
        1150
      );

      // Cold bite (Carbon-Ceramic glazed below 220°C) + High-temp thermal fade above brakeMaxSafeTempC
      let coldMult = 1.0;
      if (w.brakeTempC < 220 && vehicle.brakeColdBiteFactor < 0.995) {
        const coldFrac = clamp((220 - w.brakeTempC) / 170, 0, 1);
        coldMult = 1.0 - (1.0 - vehicle.brakeColdBiteFactor) * coldFrac;
      }

      let fadeMult = 1.0;
      if (w.brakeTempC > vehicle.brakeMaxSafeTempC) {
        const excess = w.brakeTempC - vehicle.brakeMaxSafeTempC;
        fadeMult = Math.max(0.42, 1.0 - (excess / 260) * 0.58);
      }

      // Phase 1 Limping brake fade penalty (0.50x in limping/cooked)
      w.brakeFadeMultiplier = clamp(coldMult * fadeMult * limpBrakeFadeMult, 0.18, 1.02);

      // --- 2b. Tire Surface/Carcass Heat, Rebalanced Cooling & Wear ---
      // Cut excess cooling so track laps warm Street (55-75°C) & Semi-Slicks (68-90°C)
      const tireWidthMm = isFront
        ? build.wheelsAndTires.tireWidthFrontMm
        : build.wheelsAndTires.tireWidthRearMm;
      const tireCapJPerC = 2200 * (tireWidthMm / 235);

      let slipPowerW = 0;
      let flexPowerW = 0;
      if (w.grounded && w.normalLoadN > 10) {
        const vLongSlip = Math.abs(w.slipRatio) * Math.max(speedMs, 2.0);
        const vLatSlip = Math.abs(Math.sin(w.slipAngleRad)) * speedMs;
        slipPowerW =
          Math.abs(w.longitudinalForceN) * vLongSlip * 0.34 +
          Math.abs(w.lateralForceN) * vLatSlip * 0.42;
        flexPowerW = w.normalLoadN * speedMs * 0.0045 * psiFlexFactor;
      }

      // Radiant heat soak from hot brake discs into the wheel/tire carcass
      const brakeSoakW = Math.max(0, w.brakeTempC - 260) * 1.8;
      const tireHeatW = (slipPowerW + flexPowerW + brakeSoakW) * heatBias;

      const tireAirCoolW = (2.8 + speedMs * 0.28) * (w.tireTempC - ambientC);
      const tireRoadCoolW = w.grounded
        ? (4.4 + speedMs * 0.18) * (w.tireTempC - trackC)
        : 0;

      w.tireTempC = clamp(
        w.tireTempC + ((tireHeatW - tireAirCoolW - tireRoadCoolW) / tireCapJPerC) * dt,
        ambientC,
        160
      );

      // Progressive tire wear [0..1]
      if (w.grounded && w.normalLoadN > 10) {
        const overheatWearMult = w.tireTempC > maxOptTireC ? 1 + (w.tireTempC - maxOptTireC) * 0.06 : 1.0;
        const slipWear = (slipPowerW / 55000) * 0.0022 * vehicle.tireWearRateMultiplier * overheatWearMult * heatBias;
        const rollingWear = (w.normalLoadN / 4000) * speedMs * 0.0000042 * vehicle.tireWearRateMultiplier;
        w.tireWear = clamp(w.tireWear + (slipWear + rollingWear) * dt, 0, 1);
      }

      w.thermalGripMultiplier = computeThermalAndWearGripMultiplier(
        w.tireTempC,
        vehicle.tireOptimalTempWindowC,
        w.tireWear
      );
    }
  }
}

export const thermalsPlugin: IModulusPlugin = new ThermalsPlugin();
