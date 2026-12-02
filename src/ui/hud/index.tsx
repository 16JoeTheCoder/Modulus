import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Camera,
  Cloud,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Smartphone,
  Trophy,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import type { ModulusEngine } from '../../core/Engine';
import type { StorageSync } from '../../core/StorageSync';
import {
  diagnoseCookedReason,
  type IAuthUser,
  type ILapFinishedPayload,
  type ILapTelemetryPeaks,
  type ITrackSplineSchema,
  type PartModuleCategory,
  type VisualMode,
} from '../../core/types';
import type { SessionMode } from '../../contracts/simulation';
import {
  getCameraPresetSafe,
  getTrackSectorNames,
  setCameraPresetSafe,
  setSimulationPausedSafe,
  subscribeGhostHudState,
  subscribeLapInvalidated,
  subscribeSectorSplit,
  type IGhostHudState,
} from '../engineBridge';
import {
  formatKeyCodeLabel,
  formatSpeedValue,
  speedUnitLabel,
  updatePlayerSettings,
  type ExtendedCameraPreset,
  type PlayerSettings,
} from '../settingsStore';
import { TouchControlsHud } from './TouchControlsHud';
import { useTelemetry } from './useTelemetry';

export interface IDriveHudProps {
  engine: ModulusEngine;
  storage: StorageSync;
  settings: PlayerSettings;
  sessionMode: SessionMode;
  debriefOpen: boolean;
  onBackToGarage: () => void;
  onOpenLab: (module?: PartModuleCategory | null) => void;
  onOpenSettings: () => void;
  onOpenLastDebrief?: () => void;
  onTelemetryPeaks?: (peaks: ILapTelemetryPeaks) => void;
}

const CAMERA_ORDER: ExtendedCameraPreset[] = ['chase', 'cockpit', 'hood', 'orbit'];

function formatTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  return `${mins}:${secs.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

function formatDelta(ms: number): string {
  const sign = ms >= 0 ? '+' : '-';
  return `${sign}${(Math.abs(ms) / 1000).toFixed(2)}s`;
}

function gearLabel(gear: number): string {
  if (gear === -1) return 'R';
  if (gear === 0) return 'N';
  return String(gear);
}

function detectCoarse(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

function createEmptyPeaks(engineMaxSafeTempC = 115, brakeFadeThresholdC = 650): ILapTelemetryPeaks {
  return {
    engineTempC: 85,
    engineMaxSafeTempC,
    engineLimpMode: false,
    peakBrakeTempC: 60,
    brakeFadeThresholdC,
    peakFrontLockup: 0,
    peakRearSlip: 0,
    peakScrub: 0,
    bottomedOutCount: 0,
    diffuserStalled: false,
    topGearLimiterTimeS: 0,
  };
}

/**
 * Zero-Overlap Mobile Landscape & Desktop Driving HUD (`06_SPEC` §2 & `07_SPEC` §4B).
 * - Single `36px` top ribbon: `[⏸]` pause drawer + 1-line timing pill + `[Cam]` `[Reset]`.
 * - In Cockpit Cam: hides bottom-center speedo cluster and merges Gear + Speed + RPM LED into the `36px` top bar.
 * - On `COOKED BEYOND REPAIR`: auto-hides touch pads & speedo cluster, displays centered `340x148px` Mechanic Card.
 */
export function DriveHud({
  engine,
  storage,
  settings,
  sessionMode,
  debriefOpen,
  onBackToGarage,
  onOpenLab,
  onOpenSettings,
  onOpenLastDebrief,
  onTelemetryPeaks,
}: IDriveHudProps) {
  const [visualMode, setVisualMode] = useState<VisualMode>(() => engine.getVisualMode());
  const [ghostHud, setGhostHud] = useState<IGhostHudState | null>(null);
  const [cameraPreset, setCameraPreset] = useState<ExtendedCameraPreset>(() =>
    getCameraPresetSafe(engine)
  );
  const [activeTrack, setActiveTrack] = useState<ITrackSplineSchema>(() =>
    engine.getActiveTrack()
  );
  const [user, setUser] = useState<IAuthUser | null>(() => storage.getUser());
  const [touchHudEnabled, setTouchHudEnabled] = useState<boolean>(() => detectCoarse());
  const [pauseDrawerOpen, setPauseDrawerOpen] = useState(false);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [compactViewport, setCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 740 : false
  );
  const [lapToast, setLapToast] = useState<{
    lapNumber: number;
    lapTimeMs: number;
    lapValid: boolean;
  } | null>(null);
  const [sectorFlash, setSectorFlash] = useState<{
    sectorIndex: number;
    sectorName: string;
    splitTimeMs: number;
    deltaMs: number | null;
  } | null>(null);
  const [invalidFlash, setInvalidFlash] = useState<string | null>(null);

  const peaksRef = useRef<ILapTelemetryPeaks>(createEmptyPeaks());
  const isTrackMode = visualMode === 'track';
  const telemetry = useTelemetry(engine, isTrackMode);

  useEffect(() => {
    const onResize = () => setCompactViewport(window.innerWidth < 740);
    const onLockChange = (e: Event) => {
      const detail = (e as CustomEvent<{ locked?: boolean }>).detail;
      setPointerLocked(Boolean(detail?.locked));
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('modulus:pointer-lock-change', onLockChange);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('modulus:pointer-lock-change', onLockChange);
    };
  }, []);

  useEffect(() => {
    const unsubs = [
      engine.events.on('mode:changed', ({ mode }) => {
        setVisualMode(mode);
        if (mode !== 'track') setPauseDrawerOpen(false);
      }),
      engine.events.on('camera:preset', () => setCameraPreset(getCameraPresetSafe(engine))),
      engine.events.on('track:selected', ({ schema }) => setActiveTrack(schema)),
      engine.events.on('auth:changed', ({ user: u }) => setUser(u)),
      subscribeGhostHudState(engine, (gs) => setGhostHud(gs)),
      engine.events.on('vehicle:reset', () => {
        const comp = engine.getCompiledVehicle();
        peaksRef.current = createEmptyPeaks(comp.engineMaxSafeTempC, comp.brakeMaxSafeTempC);
        setInvalidFlash(null);
      }),
      subscribeSectorSplit(engine, (ev) => {
        const names = getTrackSectorNames(engine.getActiveTrack());
        setSectorFlash({
          sectorIndex: ev.sectorIndex,
          sectorName: ev.sectorName ?? names[ev.sectorIndex] ?? `S${ev.sectorIndex + 1}`,
          splitTimeMs: ev.splitTimeMs,
          deltaMs: typeof ev.deltaToBestSectorMs === 'number' ? ev.deltaToBestSectorMs : null,
        });
        setTimeout(() => setSectorFlash(null), 2400);
      }),
      subscribeLapInvalidated(engine, (ev) => {
        const label =
          ev.reason === 'off_track'
            ? 'OFF-TRACK'
            : ev.reason === 'wall_skip'
            ? 'WALL SKIP'
            : ev.reason === 'wrong_way'
            ? 'WRONG WAY'
            : 'LAP UNCOUNTED';
        setInvalidFlash(label);
        setTimeout(() => setInvalidFlash(null), 2600);
      }),
      engine.events.on('lap:finished', (payload: ILapFinishedPayload) => {
        onTelemetryPeaks?.({ ...peaksRef.current });
        const comp = engine.getCompiledVehicle();
        peaksRef.current = createEmptyPeaks(comp.engineMaxSafeTempC, comp.brakeMaxSafeTempC);
        setLapToast({
          lapNumber: payload.lapNumber,
          lapTimeMs: payload.lapTimeMs,
          lapValid: payload.lapValid,
        });
        setTimeout(() => setLapToast(null), 4000);
      }),
    ];
    return () => unsubs.forEach((fn) => fn());
  }, [engine, onTelemetryPeaks]);

  // Accumulate 6-Rule Mechanic Card telemetry peaks during the lap
  useEffect(() => {
    if (!isTrackMode) return;
    const p = peaksRef.current;
    p.engineMaxSafeTempC = telemetry.engineMaxSafeTempC;
    p.brakeFadeThresholdC = telemetry.brakeMaxSafeTempC;
    if (telemetry.engineTempC > p.engineTempC) p.engineTempC = telemetry.engineTempC;
    if (telemetry.engineLimpMode) p.engineLimpMode = true;
    if (telemetry.diffuserStalled) p.diffuserStalled = true;

    const frontLock = Math.max(
      telemetry.wheels[0].lockupIntensity,
      telemetry.wheels[1].lockupIntensity
    );
    if (frontLock > p.peakFrontLockup) p.peakFrontLockup = frontLock;

    const rearSlip = Math.max(
      Math.abs(telemetry.wheels[2].slipRatio),
      Math.abs(telemetry.wheels[3].slipRatio)
    );
    if (rearSlip > p.peakRearSlip) p.peakRearSlip = rearSlip;

    for (let i = 0; i < 4; i++) {
      const w = telemetry.wheels[i];
      if (w.brakeTempC > p.peakBrakeTempC) p.peakBrakeTempC = w.brakeTempC;
      if (w.scrubIntensity > p.peakScrub) p.peakScrub = w.scrubIntensity;
    }

    if (telemetry.gear >= telemetry.topGear && telemetry.engineRpm >= telemetry.revLimiterRpm - 120) {
      p.topGearLimiterTimeS += 0.033;
    }
  }, [isTrackMode, telemetry]);

  if (!isTrackMode) return null;

  const isCockpitCam = cameraPreset === 'cockpit';
  const isCooked = telemetry.isCooked;
  const cookedDiagnosis = isCooked ? diagnoseCookedReason(telemetry.cookedReason) : null;

  const openPauseDrawer = () => {
    setPauseDrawerOpen(true);
    setSimulationPausedSafe(engine, true);
  };

  const closePauseDrawer = () => {
    setPauseDrawerOpen(false);
    if (!debriefOpen) {
      setSimulationPausedSafe(engine, false);
    }
  };

  const toggleTouchHud = () => {
    const next = !touchHudEnabled;
    setTouchHudEnabled(next);
    window.dispatchEvent(new CustomEvent('modulus:touch-mode', { detail: { enabled: next } }));
  };

  const cycleCamera = () => {
    const idx = CAMERA_ORDER.indexOf(cameraPreset);
    setCameraPresetSafe(engine, CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length]);
  };

  const displayedSpeed = formatSpeedValue(telemetry.speedMs, settings.speedUnit);
  const unitText = speedUnitLabel(settings.speedUnit);
  const rpmFrac = Math.max(
    0,
    Math.min(1, telemetry.engineRpm / Math.max(1000, telemetry.revLimiterRpm))
  );
  const shiftLightOn = telemetry.engineRpm >= telemetry.redlineRpm * 0.92;

  const frontLockup = Math.max(
    telemetry.wheels[0].lockupIntensity,
    telemetry.wheels[1].lockupIntensity
  );
  const maxScrub = Math.max(
    telemetry.wheels[0].scrubIntensity,
    telemetry.wheels[1].scrubIntensity,
    telemetry.wheels[2].scrubIntensity,
    telemetry.wheels[3].scrubIntensity
  );

  // Single-slot fault chip (24px, 6px above bottom center cluster)
  let faultChip: { text: string; tone: string } | null = null;
  if (telemetry.damageSeverity === 'limping' || telemetry.engineLimpMode) {
    faultChip = {
      text: 'LIMP MODE — 65% PWR',
      tone: 'border-rose-500/80 bg-rose-500/25 text-rose-100 animate-pulse',
    };
  } else if (telemetry.damageSeverity === 'hurt') {
    faultChip = {
      text: 'CHASSIS HURT',
      tone: 'border-amber-400/70 bg-amber-500/20 text-amber-100',
    };
  } else if (frontLockup > 0.35) {
    faultChip = {
      text: 'FRONT LOCKUP',
      tone: 'border-rose-500/70 bg-rose-500/20 text-rose-100',
    };
  } else if (telemetry.diffuserStalled) {
    faultChip = {
      text: 'DIFFUSER STALL',
      tone: 'border-amber-400/60 bg-amber-500/20 text-amber-200',
    };
  } else if (maxScrub > 0.5) {
    faultChip = {
      text: 'TIRE SCRUB',
      tone: 'border-amber-400/60 bg-amber-500/15 text-amber-200',
    };
  }

  // Input-aware drivePrompt (guarded by !telemetry.aiEnabled && !isCooked)
  let drivePrompt: string | null = null;
  if (!telemetry.aiEnabled && !isCooked && !pauseDrawerOpen && !debriefOpen) {
    if (settings.controls.desktopPreset === 'mouse' && !pointerLocked && !touchHudEnabled) {
      drivePrompt = 'CLICK TRACK TO STEER · ESC TO PAUSE';
    } else if (!telemetry.lapArmed && telemetry.currentLapTimeMs === 0 && telemetry.speedMs < 0.5) {
      drivePrompt = touchHudEnabled
        ? 'HOLD GAS TO LAUNCH'
        : `PRESS ${formatKeyCodeLabel(settings.controls.keyBindings.throttle)} TO LAUNCH`;
    } else if (telemetry.reverseState === 'stopped_brake_held') {
      drivePrompt = touchHudEnabled
        ? 'HOLD BRK TO REVERSE'
        : `RELEASE & PRESS ${formatKeyCodeLabel(settings.controls.keyBindings.brake)} FOR REVERSE`;
    } else if (telemetry.reverseState === 'reverse') {
      drivePrompt = 'REVERSE GEAR';
    }
  }

  return (
    <div
      data-testid="drive-hud"
      className="pointer-events-none fixed inset-0 z-10 flex h-[100dvh] flex-col justify-between overflow-hidden select-none"
    >
      {/* SINGLE 36px TOP RIBBON (`06_SPEC` §2 & `07_SPEC` §4B) */}
      <div
        data-testid="hud-top-bar"
        className="pointer-events-auto flex h-10 shrink-0 items-center justify-between gap-1.5 px-2"
        style={{
          paddingLeft: 'max(var(--safe-left), 8px)',
          paddingRight: 'max(var(--safe-right), 8px)',
        }}
      >
        {/* Left: [⏸] Pause Drawer + 1-Line Timing Pill */}
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="hud-pause-btn"
            aria-label="Pause and menu"
            onClick={openPauseDrawer}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-700/90 bg-[#0A0C10]/85 text-white backdrop-blur-md transition hover:border-cyan-400"
          >
            <Pause className="h-4 w-4 text-cyan-400" />
          </button>

          <div
            data-testid="hud-timing-pill"
            className="flex h-9 min-w-0 items-center gap-2 rounded-lg border border-slate-800/90 bg-[#0A0C10]/82 px-2.5 font-mono text-[11px] backdrop-blur-md"
          >
            <span className="font-bold text-slate-400">L{telemetry.currentLap}</span>
            <span className="font-black text-white tabular-nums">
              {formatTime(telemetry.currentLapTimeMs)}
            </span>
            {!telemetry.lapValid && (
              <span className="rounded bg-rose-500/25 px-1 text-[9px] font-bold text-rose-300">
                INV
              </span>
            )}
            {sessionMode === 'time_trial' && ghostHud?.hasGhost && ghostHud.liveDeltaMs !== null && (
              <span
                className={`hidden font-bold sm:inline ${
                  ghostHud.liveDeltaMs <= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatDelta(ghostHud.liveDeltaMs)}
              </span>
            )}
          </div>
        </div>

        {/* Center (COCKPIT CAM ONLY): Merged Gear + Speed + RPM LED directly in the 36px top bar */}
        {isCockpitCam && !isCooked && (
          <div
            data-testid="cockpit-merged-bar"
            className="flex h-9 items-center gap-2 rounded-lg border border-slate-700/90 bg-[#0A0C10]/88 px-2.5 font-mono backdrop-blur-md"
          >
            <span
              className={`text-sm font-black ${
                shiftLightOn ? 'text-rose-400' : 'text-cyan-300'
              }`}
            >
              {gearLabel(telemetry.gear)}
            </span>
            <span className="text-sm font-black text-white tabular-nums">
              {displayedSpeed}
              <span className="ml-0.5 text-[9px] font-semibold text-slate-400">{unitText}</span>
            </span>
            <div className="h-2 w-14 overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full ${
                  shiftLightOn ? 'bg-rose-500' : rpmFrac > 0.78 ? 'bg-amber-400' : 'bg-cyan-400'
                }`}
                style={{ width: `${Math.round(rpmFrac * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* Right: [Cam] & [Reset] (>=40px touch hit boxes) */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="hud-cam-btn"
            aria-label="Cycle Camera"
            onClick={cycleCamera}
            className="flex h-10 min-w-[40px] items-center justify-center gap-1 rounded-lg border border-slate-700/90 bg-[#0A0C10]/85 px-2.5 text-[11px] font-bold uppercase text-slate-200 backdrop-blur-md transition hover:border-cyan-400"
          >
            <Camera className="h-3.5 w-3.5 text-cyan-400" />
            <span className="hidden sm:inline">{cameraPreset}</span>
          </button>

          <button
            type="button"
            data-testid="hud-reset-btn"
            aria-label="Reset Vehicle"
            onClick={() => engine.resetVehicleToStart()}
            className="flex h-10 min-w-[40px] items-center justify-center gap-1 rounded-lg border border-slate-700/90 bg-[#0A0C10]/85 px-2.5 text-[11px] font-bold text-slate-200 backdrop-blur-md transition hover:border-cyan-400"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Reset</span>
          </button>
        </div>
      </div>

      {/* CENTER-TOP FEEDBACK BANNERS (Lap Toast, Sector Split, Input-Aware Prompt) */}
      {!debriefOpen && !pauseDrawerOpen && !isCooked && (
        <div className="pointer-events-none fixed top-11 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-1">
          {lapToast && (
            <div className="pointer-events-auto flex items-center gap-2 rounded-lg border border-cyan-400/60 bg-[#0A0C10]/90 px-3 py-1.5 backdrop-blur-md">
              <Trophy className="h-4 w-4 text-amber-400" />
              <span className="font-mono text-xs font-black text-white">
                L{lapToast.lapNumber} · {formatTime(lapToast.lapTimeMs)}
              </span>
              {onOpenLastDebrief && (
                <button
                  type="button"
                  onClick={onOpenLastDebrief}
                  className="rounded border border-cyan-400/50 bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-200"
                >
                  Debrief
                </button>
              )}
            </div>
          )}

          {sectorFlash && !lapToast && (
            <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-[#0A0C10]/85 px-2.5 py-0.5 font-mono text-[10px] backdrop-blur-md">
              <span className="font-bold text-cyan-300">S{sectorFlash.sectorIndex + 1}</span>
              <span className="font-bold text-white">
                {(sectorFlash.splitTimeMs / 1000).toFixed(2)}s
              </span>
              {sectorFlash.deltaMs !== null && (
                <span className={sectorFlash.deltaMs <= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {formatDelta(sectorFlash.deltaMs)}
                </span>
              )}
            </div>
          )}

          {invalidFlash && (
            <div className="flex items-center gap-1 rounded-lg border border-rose-500/70 bg-rose-500/20 px-2.5 py-0.5 font-mono text-[10px] font-bold text-rose-200">
              <AlertTriangle className="h-3 w-3" />
              <span>{invalidFlash}</span>
            </div>
          )}

          {drivePrompt && !lapToast && (
            <div
              data-testid={
                settings.controls.desktopPreset === 'mouse' && !pointerLocked
                  ? 'mouse-steer-pill'
                  : 'drive-prompt-pill'
              }
              className="rounded-lg border border-cyan-400/45 bg-[#0A0C10]/85 px-3 py-1 font-mono text-[10px] font-bold tracking-wider text-cyan-200 backdrop-blur-md"
            >
              {drivePrompt}
            </div>
          )}
        </div>
      )}

      {/* CENTER-BOTTOM SPEEDO CLUSTER (Hidden in Cockpit Cam & Hidden on COOKED) */}
      {!isCockpitCam && !isCooked && (
        <div
          className="pointer-events-none fixed bottom-2 left-1/2 z-10 flex -translate-x-1/2 flex-col items-center"
          style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
          {/* 1-Slot Fault Chip (24px, 6px above speedo cluster) */}
          {faultChip && (
            <div
              data-testid="hud-fault-chip"
              className={`mb-1.5 flex h-6 items-center gap-1 rounded-md border px-2 font-mono text-[9px] font-bold uppercase backdrop-blur-md ${faultChip.tone}`}
            >
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span>{faultChip.text}</span>
            </div>
          )}

          {/* 204x56px (>=740px) or 184x52px (<740px) Center Speedo Cluster */}
          <div
            data-testid="hud-center-cluster"
            className="flex flex-col justify-between rounded-xl border border-slate-800/90 bg-[#0A0C10]/86 px-2.5 py-1.5 backdrop-blur-md"
            style={{
              width: compactViewport ? 184 : 204,
              height: compactViewport ? 52 : 56,
            }}
          >
            {/* RPM LED Bar */}
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-[width] duration-75 ${
                  shiftLightOn ? 'bg-rose-500' : rpmFrac > 0.78 ? 'bg-amber-400' : 'bg-cyan-400'
                }`}
                style={{ width: `${Math.round(rpmFrac * 100)}%` }}
              />
            </div>

            {/* Gear + Speed + Grip */}
            <div className="flex items-baseline justify-between font-mono">
              <span
                className={`text-lg leading-none font-black ${
                  shiftLightOn ? 'text-rose-400' : 'text-cyan-300'
                }`}
              >
                {gearLabel(telemetry.gear)}
              </span>

              <div className="flex items-baseline gap-1">
                <span className="text-lg leading-none font-black text-white tabular-nums">
                  {displayedSpeed}
                </span>
                <span className="text-[9px] font-bold text-slate-400">{unitText}</span>
              </div>

              <span
                className={`text-[9px] font-bold uppercase ${
                  frontLockup > 0.3
                    ? 'text-rose-400'
                    : maxScrub > 0.45
                    ? 'text-amber-300'
                    : 'text-emerald-400'
                }`}
              >
                {frontLockup > 0.3 ? 'LOCK' : maxScrub > 0.45 ? 'SLIP' : 'GRIP'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* COOKED BEYOND REPAIR: Centered 340x148px Mechanic Card (`06_SPEC` §2) */}
      {isCooked && !pauseDrawerOpen && (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-black/50 backdrop-blur-[2px]">
          <div
            data-testid="cooked-mechanic-card"
            className="flex flex-col justify-between rounded-2xl border border-rose-500/80 bg-[#0B0F17]/96 p-3.5 shadow-[0_0_32px_rgba(244,63,94,0.35)]"
            style={{ width: 340, minHeight: 148 }}
          >
            <div>
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-rose-400">
                <Flame className="h-4 w-4 shrink-0" />
                <span>COOKED BEYOND REPAIR</span>
              </div>
              <p className="mt-1.5 text-xs leading-snug text-slate-200">
                {cookedDiagnosis?.headline ?? 'Critical mechanical failure ended this run.'}
              </p>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="cooked-reset-btn"
                onClick={() => engine.resetVehicleToStart()}
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-cyan-400 text-xs font-black uppercase tracking-wider text-slate-950 transition hover:bg-cyan-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Car</span>
              </button>
              <button
                type="button"
                data-testid="cooked-fix-btn"
                onClick={() => onOpenLab(cookedDiagnosis?.targetModule ?? 'cooling')}
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-amber-400/60 bg-amber-500/20 text-xs font-black uppercase tracking-wider text-amber-200 transition hover:bg-amber-500/30"
              >
                <Wrench className="h-3.5 w-3.5" />
                <span>Fix Weak Part</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PAUSE DRAWER (Houses AI, Sync, Lab, Showroom, Mute, Settings, Touch toggle) */}
      {pauseDrawerOpen && (
        <div
          data-testid="hud-pause-drawer"
          className="pointer-events-auto fixed inset-0 z-40 flex bg-black/70 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) closePauseDrawer();
          }}
        >
          <div className="flex h-full w-full max-w-[296px] flex-col border-r border-slate-800 bg-[#0B0F17] p-3 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div>
                <div className="text-xs font-black uppercase tracking-wider text-white">Paused</div>
                <div className="text-[10px] text-slate-400">{activeTrack.name}</div>
              </div>
              <button
                type="button"
                aria-label="Resume driving"
                onClick={closePauseDrawer}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-2.5 flex flex-1 flex-col gap-1.5 overflow-y-auto">
              <button
                type="button"
                onClick={closePauseDrawer}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-cyan-400 text-xs font-black uppercase tracking-wider text-slate-950"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Resume</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  closePauseDrawer();
                  onOpenLab(null);
                }}
                className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-bold text-slate-200 hover:border-cyan-400"
              >
                <Wrench className="h-4 w-4 text-cyan-400" />
                <span>Engineering Lab</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  closePauseDrawer();
                  onBackToGarage();
                }}
                className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-bold text-slate-200 hover:border-cyan-400"
              >
                <ArrowLeft className="h-4 w-4 text-cyan-400" />
                <span>Showroom</span>
              </button>

              <button
                type="button"
                onClick={() => engine.setAiEnabled(!telemetry.aiEnabled)}
                className={`flex min-h-[44px] items-center justify-between rounded-xl border px-3 text-xs font-bold ${
                  telemetry.aiEnabled
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Bot className="h-4 w-4" />
                  AI Driver
                </span>
                <span>{telemetry.aiEnabled ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                onClick={toggleTouchHud}
                className={`flex min-h-[44px] items-center justify-between rounded-xl border px-3 text-xs font-bold ${
                  touchHudEnabled
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Smartphone className="h-4 w-4" />
                  Touch Controls
                </span>
                <span>{touchHudEnabled ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                onClick={() => updatePlayerSettings({ muted: !settings.muted })}
                className="flex min-h-[44px] items-center justify-between rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-bold text-slate-200"
              >
                <span className="flex items-center gap-2">
                  {settings.muted ? (
                    <VolumeX className="h-4 w-4 text-rose-400" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-cyan-400" />
                  )}
                  Audio
                </span>
                <span>{settings.muted ? 'MUTED' : 'ON'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPauseDrawerOpen(false);
                  onOpenSettings();
                }}
                className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-bold text-slate-200 hover:border-cyan-400"
              >
                <Settings className="h-4 w-4 text-cyan-400" />
                <span>Settings</span>
              </button>

              <button
                type="button"
                onClick={() => engine.events.emit('auth:open-modal', undefined)}
                className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-bold text-slate-200 hover:border-cyan-400"
              >
                <Cloud className="h-4 w-4 text-cyan-400" />
                <span className="truncate">{user ? user.email : 'Cloud Sync'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DOM `setPointerCapture` MOBILE TOUCH CONTROLS */}
      <TouchControlsHud
        visible={touchHudEnabled && !pauseDrawerOpen && !debriefOpen}
        isCooked={isCooked}
        isCockpitCam={isCockpitCam}
        transmissionMode={telemetry.transmissionMode}
        controls={settings.controls}
        steer={telemetry.steer}
        throttle={telemetry.throttle}
        brake={telemetry.brake}
        handbrake={telemetry.handbrake}
      />
    </div>
  );
}
