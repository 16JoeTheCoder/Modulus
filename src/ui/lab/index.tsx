import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Box,
  Cog,
  Cpu,
  Disc,
  Eye,
  Flame,
  Gauge,
  Play,
  RotateCcw,
  Settings,
  Sliders,
  Wind,
  X,
} from 'lucide-react';
import type { ModulusEngine } from '../../core/Engine';
import type { StorageSync } from '../../core/StorageSync';
import type {
  ICompiledVehicle,
  IGlobalBalanceConfig,
  ILabOverlayOptions,
  ITrackSplineSchema,
  IVehicleBuildConfig,
  PartModuleCategory,
  VisualMode,
} from '../../core/types';
import { emitHighlightModule, restoreOeBuildSafe } from '../engineBridge';
import { formatSpeedFromKph, speedUnitLabel, type PlayerSettings } from '../settingsStore';
import { CircuitModal } from './CircuitModal';
import { DynoChart } from './DynoChart';
import { ModuleEditor } from './ModuleEditor';

export interface ILabViewProps {
  engine: ModulusEngine;
  storage: StorageSync;
  visible: boolean;
  initialModule?: PartModuleCategory | null;
  settings: PlayerSettings;
  onBackToGarage: () => void;
  onOpenSettings: () => void;
  onLaunchDrive: (aiEnabled: boolean, modeOverride?: 'practice' | 'time_trial') => void;
}

const MODULES: Array<{
  id: PartModuleCategory;
  label: string;
  short: string;
  icon: typeof Box;
}> = [
  { id: 'chassis', label: 'Chassis & Frame', short: 'Chas', icon: Box },
  { id: 'engine', label: 'Engine & ECU', short: 'Eng', icon: Cpu },
  { id: 'drivetrain', label: 'Gearbox & Diff', short: 'Drv', icon: Cog },
  { id: 'suspension', label: 'Suspension', short: 'Susp', icon: Sliders },
  { id: 'tires', label: 'Wheels & Tires', short: 'Tire', icon: Disc },
  { id: 'brakes', label: 'Brakes', short: 'Brk', icon: Gauge },
  { id: 'aero', label: 'Aero & Body', short: 'Aero', icon: Wind },
  { id: 'cooling', label: 'Fuel & Cooling', short: 'Cool', icon: Flame },
];

type ActiveDrawer = PartModuleCategory | 'bench' | null;

/**
 * Unified Progressive Engineering Lab (`05_SPEC` §2 & `06_SPEC` §2).
 * - Single `40px` top bar (`data-testid="lab-top-bar"`).
 * - `48px` left vertical icon rail (`data-testid="lab-icon-rail"`).
 * - Mutually exclusive `296px` edge drawers on mobile landscape (0px overlaps on `844x390` & `667x375`).
 * - Open-Hood & Pulled-Wheel inspection toggles (`lab:overlay-toggled` + `lab:highlight-module`).
 * - 1-click "Restore OE Spec" button in Lab header (`data-testid="lab-restore-oe"`).
 * - Honest `<2 ms` Micro-Bench stat readout (`0-100`, `Vmax`, `100-0m`, `Lat G`, `30s WOT Temp`, `Time to Limp`).
 * - ALWAYS clears `highlightedModule = null` whenever closing a drawer or exiting Lab!
 */
export function EngineeringLab({
  engine,
  storage,
  visible,
  initialModule,
  settings,
  onBackToGarage,
  onOpenSettings,
  onLaunchDrive,
}: ILabViewProps) {
  const [visualMode, setVisualMode] = useState<VisualMode>(() => engine.getVisualMode());
  const [compiled, setCompiled] = useState<ICompiledVehicle>(() => engine.getCompiledVehicle());
  const [balanceConfig, setBalanceConfig] = useState<IGlobalBalanceConfig>(() =>
    engine.getBalanceConfig()
  );
  const [activeTrack, setActiveTrack] = useState<ITrackSplineSchema>(() =>
    engine.getActiveTrack()
  );
  const [overlays, setOverlays] = useState<ILabOverlayOptions>(() =>
    engine.getLabOverlayOptions()
  );
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(initialModule ?? null);
  const [circuitModalOpen, setCircuitModalOpen] = useState(false);

  const clearInspectionState = useCallback(() => {
    emitHighlightModule(engine, null);
    engine.setLabOverlayOptions({
      highlightedModule: null,
      hoodOpen: false,
      pulledWheel: false,
    });
  }, [engine]);

  // Sync external initialModule jump (e.g. from Debrief / COOKED Mechanic Card)
  useEffect(() => {
    if (visible && initialModule) {
      setActiveDrawer(initialModule);
      emitHighlightModule(engine, initialModule);
    }
  }, [visible, initialModule, engine]);

  // Always clear highlightedModule when leaving Lab
  useEffect(() => {
    if (!visible || visualMode !== 'lab') {
      clearInspectionState();
    }
  }, [visible, visualMode, clearInspectionState]);

  useEffect(() => {
    const unsubs = [
      engine.events.on('mode:changed', ({ mode }) => setVisualMode(mode)),
      engine.events.on('car:rebuilt', ({ compiled: c }) => setCompiled(c)),
      engine.events.on('config:updated', ({ config }) => setBalanceConfig(config)),
      engine.events.on('track:selected', ({ schema }) => setActiveTrack(schema)),
      engine.events.on('lab:overlay-toggled', (ov) =>
        setOverlays((prev) => ({ ...prev, ...ov }))
      ),
    ];
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [engine]);

  if (!visible || visualMode !== 'lab') return null;

  const build = compiled.build;
  const mb = compiled.microBench;
  const unitLabel = speedUnitLabel(settings.speedUnit);
  const vmaxDisplay = formatSpeedFromKph(
    mb?.trueVmaxKph ?? compiled.estimatedTopSpeedKph,
    settings.speedUnit
  );

  const handleUpdateBuild = (next: IVehicleBuildConfig) => {
    engine.updateBuild(next);
  };

  const handleToggleDrawer = (target: ActiveDrawer) => {
    if (activeDrawer === target) {
      setActiveDrawer(null);
      emitHighlightModule(engine, null);
      return;
    }
    setActiveDrawer(target);
    if (target && target !== 'bench') {
      emitHighlightModule(engine, target);
    } else {
      emitHighlightModule(engine, null);
    }
  };

  const handleCloseDrawer = () => {
    setActiveDrawer(null);
    emitHighlightModule(engine, null);
  };

  const handleRestoreOe = () => {
    restoreOeBuildSafe(engine, build.chassisId);
  };

  const handleExitToShowroom = () => {
    clearInspectionState();
    setActiveDrawer(null);
    onBackToGarage();
  };

  const handleLaunch = (aiEnabled: boolean, modeOverride?: 'practice' | 'time_trial') => {
    clearInspectionState();
    setActiveDrawer(null);
    onLaunchDrive(aiEnabled, modeOverride);
  };

  const toggleHood = () => {
    const next = !overlays.hoodOpen;
    engine.setLabOverlayOptions({ hoodOpen: next });
    if (next) emitHighlightModule(engine, 'engine');
    else if (activeDrawer === null || activeDrawer === 'bench') emitHighlightModule(engine, null);
  };

  const togglePulledWheel = () => {
    const next = !overlays.pulledWheel;
    engine.setLabOverlayOptions({ pulledWheel: next });
    if (next) emitHighlightModule(engine, 'brakes');
    else if (activeDrawer === null || activeDrawer === 'bench') emitHighlightModule(engine, null);
  };

  const renderBenchContent = () => (
    <div className="space-y-2.5">
      {/* Honest <2ms Micro-Bench Readout */}
      <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
        <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
          <div className="text-[9px] text-slate-500">0–100 KM/H</div>
          <div className="text-xs font-bold text-cyan-300">
            {mb ? `${mb.zeroTo100S.toFixed(2)} s` : '--'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
          <div className="text-[9px] text-slate-500">TRUE VMAX</div>
          <div className="text-xs font-bold text-amber-300">
            {vmaxDisplay} {unitLabel}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
          <div className="text-[9px] text-slate-500">100–0 BRAKE</div>
          <div className="text-xs font-bold text-white">
            {mb ? `${mb.brake100To0M.toFixed(1)} m` : '--'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
          <div className="text-[9px] text-slate-500">STEADY LAT G</div>
          <div className="text-xs font-bold text-emerald-300">
            {mb ? `${mb.steadyLatG.toFixed(2)} G` : '--'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
          <div className="text-[9px] text-slate-500">30S WOT TEMP</div>
          <div
            className={`text-xs font-bold ${
              mb && mb.secondsToLimp !== null ? 'text-rose-400' : 'text-emerald-300'
            }`}
          >
            {mb ? `${Math.round(mb.wot30sTempC)}°C` : '--'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
          <div className="text-[9px] text-slate-500">TIME TO LIMP</div>
          <div
            className={`text-xs font-bold ${
              mb && mb.secondsToLimp !== null ? 'text-rose-400' : 'text-emerald-300'
            }`}
          >
            {mb ? (mb.secondsToLimp === null ? 'STABLE' : `${mb.secondsToLimp.toFixed(1)}s`) : '--'}
          </div>
        </div>
      </div>

      {/* Live Dyno */}
      <DynoChart compiled={compiled} />

      {/* Engineering Warnings */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400">
          <span>Engineering Alerts</span>
          <span className="font-mono">{compiled.warnings.length}</span>
        </div>
        {compiled.warnings.length === 0 ? (
          <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-2 text-[10px] text-emerald-300">
            All subsystems balanced within safe thermal & mechanical limits.
          </div>
        ) : (
          compiled.warnings.map((w) => (
            <div
              key={w.id}
              className={`rounded-lg border px-2.5 py-1.5 ${
                w.severity === 'critical'
                  ? 'border-rose-500/45 bg-rose-500/12 text-rose-200'
                  : 'border-amber-500/45 bg-amber-500/12 text-amber-200'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[10px] font-bold">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                <span>{w.title}</span>
              </div>
              <p className="mt-0.5 text-[10px] leading-snug opacity-90">{w.message}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );

  const activeModuleMeta =
    activeDrawer && activeDrawer !== 'bench'
      ? MODULES.find((m) => m.id === activeDrawer)
      : null;

  return (
    <div
      data-testid="lab-screen"
      className="pointer-events-none fixed inset-0 z-10 flex h-[100dvh] flex-col overflow-hidden select-none"
    >
      {/* SINGLE 40px TOP BAR */}
      <header
        data-testid="lab-top-bar"
        className="pointer-events-auto flex h-10 shrink-0 items-center justify-between gap-1.5 border-b border-slate-800/80 bg-[#0A0C10]/90 px-2 backdrop-blur-md"
        style={{
          paddingLeft: 'max(var(--safe-left), 8px)',
          paddingRight: 'max(var(--safe-right), 8px)',
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="lab-back-showroom"
            onClick={handleExitToShowroom}
            className="flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900/90 px-2 text-[11px] font-bold text-slate-200 transition hover:border-cyan-400"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-cyan-400" />
            <span className="hidden sm:inline">Showroom</span>
          </button>

          <span className="truncate text-xs font-bold text-white">{compiled.chassisName}</span>

          <button
            type="button"
            data-testid="lab-restore-oe"
            onClick={handleRestoreOe}
            title="Restore factory OE specification"
            className="flex min-h-[40px] shrink-0 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 text-[10px] font-bold text-amber-200 transition hover:bg-amber-500/25"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Restore OE</span>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="lab-toggle-hood"
            aria-pressed={Boolean(overlays.hoodOpen)}
            onClick={toggleHood}
            className={`flex min-h-[40px] items-center gap-1 rounded-lg border px-2 text-[10px] font-bold transition ${
              overlays.hoodOpen
                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700/80 bg-slate-900/80 text-slate-300 hover:text-white'
            }`}
          >
            <Eye className="h-3 w-3" />
            <span>Hood</span>
          </button>

          <button
            type="button"
            data-testid="lab-toggle-wheel"
            aria-pressed={Boolean(overlays.pulledWheel)}
            onClick={togglePulledWheel}
            className={`flex min-h-[40px] items-center gap-1 rounded-lg border px-2 text-[10px] font-bold transition ${
              overlays.pulledWheel
                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700/80 bg-slate-900/80 text-slate-300 hover:text-white'
            }`}
          >
            <Disc className="h-3 w-3" />
            <span>Wheel</span>
          </button>

          <button
            type="button"
            aria-label="Settings"
            onClick={onOpenSettings}
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900/90 text-slate-200 transition hover:border-cyan-400"
          >
            <Settings className="h-3.5 w-3.5 text-cyan-400" />
          </button>

          <button
            type="button"
            data-testid="lab-drive-cta"
            onClick={() => setCircuitModalOpen(true)}
            className="flex min-h-[40px] items-center gap-1 rounded-lg bg-cyan-400 px-3 text-[11px] font-black uppercase tracking-wider text-slate-950 transition hover:bg-cyan-300"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>Drive</span>
          </button>
        </div>
      </header>

      {/* BODY: 48px Left Vertical Icon Rail + Mutually Exclusive 296px Edge Drawer + Open 3D Studio */}
      <div className="pointer-events-none relative flex min-h-0 flex-1 items-stretch">
        {/* 48px LEFT VERTICAL ICON RAIL */}
        <nav
          data-testid="lab-icon-rail"
          aria-label="Lab modules"
          className="pointer-events-auto flex w-12 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-slate-800/80 bg-[#080B10]/92 py-1 backdrop-blur-md"
          style={{ paddingLeft: 'var(--safe-left)' }}
        >
          {MODULES.map((m) => {
            const Icon = m.icon;
            const active = activeDrawer === m.id;
            return (
              <button
                key={m.id}
                type="button"
                aria-label={m.label}
                aria-pressed={active}
                data-testid={`lab-rail-${m.id}`}
                onClick={() => handleToggleDrawer(m.id)}
                className={`flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-lg text-[8px] font-bold transition ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/60'
                    : 'text-slate-400 hover:bg-slate-800/80 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{m.short}</span>
              </button>
            );
          })}

          <div className="my-0.5 h-px w-7 bg-slate-800" />

          <button
            type="button"
            aria-label="Micro-Bench Telemetry"
            aria-pressed={activeDrawer === 'bench'}
            data-testid="lab-rail-bench"
            onClick={() => handleToggleDrawer('bench')}
            className={`flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-lg text-[8px] font-bold transition ${
              activeDrawer === 'bench'
                ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/60'
                : 'text-slate-400 hover:bg-slate-800/80 hover:text-white'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Bench</span>
          </button>
        </nav>

        {/* MUTUALLY EXCLUSIVE 296px EDGE DRAWER (Module Editor OR Micro-Bench) */}
        {activeDrawer !== null && (
          <aside
            data-testid="lab-edge-drawer"
            className="pointer-events-auto flex max-h-full w-[280px] shrink-0 flex-col overflow-hidden border-r border-slate-800/90 bg-[#0A0D14]/92 shadow-2xl backdrop-blur-md sm:w-[296px]"
          >
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-slate-800 px-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                {activeDrawer === 'bench'
                  ? 'Honest Micro-Bench'
                  : activeModuleMeta?.label ?? activeDrawer}
              </span>
              <button
                type="button"
                aria-label="Close drawer"
                data-testid="lab-drawer-close"
                onClick={handleCloseDrawer}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {activeDrawer === 'bench' ? (
                renderBenchContent()
              ) : (
                <ModuleEditor
                  activeModule={activeDrawer}
                  build={build}
                  onChangeBuild={handleUpdateBuild}
                />
              )}
            </div>
          </aside>
        )}

        {/* Open Center 3D Turntable Space */}
        <div className="flex-1" />

        {/* Desktop-only (>=1024px) Right Micro-Bench Dock (never rendered on mobile landscape) */}
        {activeDrawer !== 'bench' && (
          <aside className="pointer-events-auto hidden max-h-full w-[300px] shrink-0 flex-col overflow-hidden border-l border-slate-800/90 bg-[#0A0D14]/88 backdrop-blur-md lg:flex">
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-slate-800 px-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
                Honest Micro-Bench
              </span>
              <span className="font-mono text-[10px] text-cyan-300">
                {Math.round(compiled.peakPowerHp)} HP · {Math.round(compiled.totalMassKg)} kg
              </span>
            </div>
            <div className="flex-1 overflow-y-auto p-3">{renderBenchContent()}</div>
          </aside>
        )}
      </div>

      <CircuitModal
        open={circuitModalOpen}
        onClose={() => setCircuitModalOpen(false)}
        buildName={compiled.build.name}
        storage={storage}
        activeTrackId={activeTrack.id}
        balanceVersionId={balanceConfig.version_id}
        onSelectTrack={(id) => engine.selectTrack(id)}
        onLaunchDrive={handleLaunch}
      />
    </div>
  );
}
