import { useMemo, useState } from 'react';
import { Cloud, Flag, Gauge, Play, Settings, Shield, Wrench } from 'lucide-react';
import { CHASSIS_CATALOG, createFactoryBuild } from '../../content';
import type { ModulusEngine } from '../../core/Engine';
import type { StorageSync } from '../../core/StorageSync';
import type {
  IAuthUser,
  IChassisSchema,
  ICompiledVehicle,
  IGlobalBalanceConfig,
  IVehicleBuildConfig,
} from '../../core/types';
import { formatSpeedFromKph, speedUnitLabel, type PlayerSettings } from '../settingsStore';
import { BrandBadgeSvg, getActiveShowroomBrands, propulsionLabel } from './brandMeta';

export interface IGarageHomeProps {
  engine: ModulusEngine;
  storage: StorageSync;
  compiled: ICompiledVehicle;
  savedBuilds: IVehicleBuildConfig[];
  balanceConfig: IGlobalBalanceConfig;
  user: IAuthUser | null;
  settings: PlayerSettings;
  onSelectBuild: (build: IVehicleBuildConfig) => void;
  onBuildsChanged: () => void;
  onOpenLab: () => void;
  onDriveOe: () => void;
  onOpenCircuitModal: () => void;
  onOpenSettings: () => void;
  onOpenAuth: () => void;
}

/**
 * Data-Driven Brand -> Model Showroom (`05_SPEC` §1 & `06_SPEC` §2).
 * - Uses the SINGLE live Three.js Studio Turntable (ZERO 2nd WebGL context).
 * - Renders ONLY active Phase 1 brands that have models (zero dead tiles).
 * - Zero credits (`CR`), zero prices, zero shop locks — everything unlocked Day 1.
 * - Mobile Landscape (`667x375` & `844x390`) zero-overlap layout with `>=44px` touch targets.
 */
export function GarageHome({
  engine,
  compiled,
  savedBuilds,
  user,
  settings,
  onSelectBuild,
  onBuildsChanged,
  onOpenLab,
  onDriveOe,
  onOpenCircuitModal,
  onOpenSettings,
  onOpenAuth,
}: IGarageHomeProps) {
  const activeBrands = useMemo(() => getActiveShowroomBrands(CHASSIS_CATALOG), []);
  const initialBrandId = useMemo(() => {
    const currentChassis = CHASSIS_CATALOG.find((c) => c.id === compiled.build.chassisId);
    if (currentChassis?.brandId && activeBrands.some((g) => g.brand.id === currentChassis.brandId)) {
      return currentChassis.brandId;
    }
    return activeBrands[0]?.brand.id ?? '';
  }, [activeBrands, compiled.build.chassisId]);

  const [selectedBrandId, setSelectedBrandId] = useState<string>(initialBrandId);
  const [specsOpenMobile, setSpecsOpenMobile] = useState<boolean>(false);

  const activeBrandGroup =
    activeBrands.find((g) => g.brand.id === selectedBrandId) ?? activeBrands[0];

  const unitLabel = speedUnitLabel(settings.speedUnit);
  const mb = compiled.microBench;
  const vmaxDisplay = formatSpeedFromKph(
    mb?.trueVmaxKph ?? compiled.estimatedTopSpeedKph,
    settings.speedUnit
  );

  const handleSelectModel = (chassis: IChassisSchema) => {
    const existing = savedBuilds.find((b) => b.chassisId === chassis.id);
    if (existing) {
      onSelectBuild(existing);
      return;
    }
    const factory = createFactoryBuild(chassis, `build_oe_${chassis.id}`);
    engine.updateBuild(factory);
    onBuildsChanged();
  };

  const handleSelectBrand = (brandId: string) => {
    setSelectedBrandId(brandId);
    const group = activeBrands.find((g) => g.brand.id === brandId);
    if (group && group.models.length > 0) {
      const alreadyInBrand = group.models.some((m) => m.id === compiled.build.chassisId);
      if (!alreadyInBrand) {
        handleSelectModel(group.models[0]);
      }
    }
  };

  return (
    <div
      data-testid="showroom-screen"
      className="pointer-events-none fixed inset-0 z-10 flex h-[100dvh] flex-col justify-between overflow-hidden select-none"
    >
      {/* SINGLE 40px TOP BAR */}
      <header
        data-testid="showroom-top-bar"
        className="pointer-events-auto flex h-11 shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0A0C10]/88 px-3 backdrop-blur-md"
        style={{
          paddingLeft: 'max(var(--safe-left), 12px)',
          paddingRight: 'max(var(--safe-right), 12px)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs font-black tracking-[0.2em] text-white">MODULUS</span>
          <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-cyan-300">
            Showroom
          </span>
          <span className="hidden truncate font-mono text-[11px] text-slate-300 sm:inline">
            {compiled.chassisName}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSpecsOpenMobile((v) => !v)}
            className="flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 text-[11px] font-semibold text-slate-200 lg:hidden"
          >
            <Gauge className="h-3.5 w-3.5 text-cyan-400" />
            <span>Specs</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Settings"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-400"
          >
            <Settings className="h-3.5 w-3.5 text-cyan-400" />
            <span className="hidden sm:inline">Settings</span>
          </button>

          {user?.role === 'admin' && (
            <button
              type="button"
              onClick={() => {
                window.history.pushState({}, '', '/admin');
                window.dispatchEvent(new PopStateEvent('popstate'));
              }}
              className="flex min-h-[40px] items-center gap-1 rounded-lg border border-rose-500/50 bg-rose-500/15 px-2 text-[11px] font-bold text-rose-300"
            >
              <Shield className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Admin</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenAuth}
            aria-label="Cloud Sync"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-400"
          >
            <Cloud className="h-3.5 w-3.5 text-cyan-400" />
            <span className="hidden max-w-[90px] truncate sm:inline">
              {user ? user.email.split('@')[0] : 'Sync'}
            </span>
          </button>
        </div>
      </header>

      {/* MIDDLE: Left Brand -> Model Drawer | Open 3D Studio Turntable | Right Micro-Bench Card */}
      <div
        className="pointer-events-none relative flex min-h-0 flex-1 items-stretch justify-between gap-2 p-2"
        style={{
          paddingLeft: 'max(var(--safe-left), 8px)',
          paddingRight: 'max(var(--safe-right), 8px)',
        }}
      >
        {/* Left Drawer: Active Phase 1 Brands -> Models (hidden on mobile when Specs drawer is toggled) */}
        <aside
          data-testid="showroom-brand-drawer"
          className={`pointer-events-auto flex max-h-full w-[256px] flex-col overflow-hidden rounded-xl border border-slate-800/90 bg-[#0A0D14]/88 shadow-xl backdrop-blur-md sm:w-[288px] ${
            specsOpenMobile ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Active Brands Strip (Zero Dead Tiles) */}
          <div className="border-b border-slate-800 p-2">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Brands ({activeBrands.length})
            </div>
            <div className="flex gap-1.5 overflow-x-auto pb-0.5" role="tablist" aria-label="Brands">
              {activeBrands.map(({ brand }) => {
                const selected = brand.id === activeBrandGroup?.brand.id;
                return (
                  <button
                    key={brand.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    data-testid={`brand-tile-${brand.id}`}
                    onClick={() => handleSelectBrand(brand.id)}
                    className={`flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-left transition ${
                      selected
                        ? 'border-cyan-400 bg-cyan-500/15 text-white'
                        : 'border-slate-800 bg-slate-900/80 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <BrandBadgeSvg
                      brandId={brand.id}
                      accentHex={brand.accentHex}
                      className="h-5 w-5 shrink-0"
                    />
                    <span className="text-[11px] font-bold whitespace-nowrap">{brand.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Models for Active Brand */}
          <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
            {activeBrandGroup?.models.map((chassis) => {
              const isSelected = chassis.id === compiled.build.chassisId;
              return (
                <button
                  key={chassis.id}
                  type="button"
                  aria-pressed={isSelected}
                  data-testid={`model-card-${chassis.id}`}
                  onClick={() => handleSelectModel(chassis)}
                  className={`flex min-h-[52px] w-full flex-col justify-center rounded-xl border px-3 py-2 text-left transition ${
                    isSelected
                      ? 'border-cyan-400 bg-cyan-500/15 text-white shadow-[0_0_16px_rgba(0,240,255,0.12)]'
                      : 'border-slate-800 bg-[#0F141F]/90 text-slate-200 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/30"
                        style={{ backgroundColor: chassis.primaryColorHex }}
                      />
                      <span className="truncate text-xs font-bold">{chassis.name}</span>
                    </div>
                    <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-cyan-300">
                      {chassis.defaultDrivetrain}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                    <span>{propulsionLabel(chassis.propulsion)}</span>
                    <span>{chassis.baseMassKg} kg</span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Card: Honest <2ms Micro-Bench Stats */}
        <aside
          data-testid="showroom-specs-panel"
          className={`pointer-events-auto max-h-full w-[260px] flex-col overflow-hidden rounded-xl border border-slate-800/90 bg-[#0A0D14]/88 shadow-xl backdrop-blur-md sm:w-[288px] ${
            specsOpenMobile ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
              Honest Micro-Bench
            </span>
            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold text-emerald-300">
              OE UNLOCKED
            </span>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto p-2.5 font-mono text-[11px]">
            <div className="grid grid-cols-2 gap-1.5">
              <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
                <div className="text-[9px] text-slate-500">0–100 KM/H</div>
                <div className="font-bold text-cyan-300">
                  {mb ? `${mb.zeroTo100S.toFixed(2)} s` : '--'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
                <div className="text-[9px] text-slate-500">TRUE VMAX</div>
                <div className="font-bold text-amber-300">
                  {vmaxDisplay} {unitLabel}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
                <div className="text-[9px] text-slate-500">100–0 BRAKE</div>
                <div className="font-bold text-white">
                  {mb ? `${mb.brake100To0M.toFixed(1)} m` : '--'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
                <div className="text-[9px] text-slate-500">STEADY LAT G</div>
                <div className="font-bold text-emerald-300">
                  {mb ? `${mb.steadyLatG.toFixed(2)} G` : '--'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
                <div className="text-[9px] text-slate-500">POWER / MASS</div>
                <div className="font-bold text-white">
                  {Math.round(compiled.peakPowerHp)} HP · {Math.round(compiled.totalMassKg)} kg
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
                <div className="text-[9px] text-slate-500">30S WOT TEMP</div>
                <div
                  className={`font-bold ${
                    mb && mb.secondsToLimp !== null ? 'text-rose-400' : 'text-emerald-300'
                  }`}
                >
                  {mb ? `${Math.round(mb.wot30sTempC)}°C` : '--'}
                </div>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* BOTTOM ACTION BAR (>=44px touch targets) */}
      <footer
        data-testid="showroom-bottom-bar"
        className="pointer-events-auto flex shrink-0 items-center justify-between gap-2 border-t border-slate-800/80 bg-[#0A0C10]/90 px-3 py-1.5 backdrop-blur-md"
        style={{
          paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 6px)',
          paddingLeft: 'max(var(--safe-left), 12px)',
          paddingRight: 'max(var(--safe-right), 12px)',
        }}
      >
        <button
          type="button"
          data-testid="showroom-open-lab"
          onClick={onOpenLab}
          className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/90 px-4 text-xs font-bold text-slate-100 transition hover:border-cyan-400"
        >
          <Wrench className="h-3.5 w-3.5 text-cyan-400" />
          <span>Open Lab</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="showroom-choose-course"
            onClick={onOpenCircuitModal}
            className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/90 px-3.5 text-xs font-bold text-slate-200 transition hover:border-cyan-400"
          >
            <Flag className="h-3.5 w-3.5 text-cyan-400" />
            <span>Courses</span>
          </button>

          <button
            type="button"
            data-testid="showroom-drive-oe"
            onClick={onDriveOe}
            className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-cyan-400 px-5 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_20px_rgba(0,240,255,0.3)] transition hover:bg-cyan-300"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Drive OE</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
