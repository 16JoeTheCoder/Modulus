import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, RotateCw, Smartphone } from 'lucide-react';
import { CHASSIS_BY_ID, createFactoryBuild, TRACKS_BY_ID } from '../content';
import type { ModulusEngine } from '../core/Engine';
import type { StorageSync } from '../core/StorageSync';
import {
  classifyLeaderboardBuildClass,
  type IAuthUser,
  type ICompiledVehicle,
  type IGlobalBalanceConfig,
  type ILapTelemetryPeaks,
  type ITrackSplineSchema,
  type IVehicleBuildConfig,
  type PartModuleCategory,
} from '../core/types';
import type { SessionMode } from '../contracts/simulation';
import { DebriefModal, type IDebriefReport } from './debrief/DebriefModal';
import {
  emitHighlightModule,
  normalizeLapFinishedEvent,
  setCameraPresetSafe,
  setSessionModeSafe,
  setSimulationPausedSafe,
  syncAssistsToEngine,
  syncControlSettingsToEngine,
  syncKeyBindingsToEngine,
} from './engineBridge';
import { GarageHome } from './garage/GarageHome';
import { DriveHud } from './hud';
import { EngineeringLab } from './lab';
import { CircuitModal } from './lab/CircuitModal';
import { SettingsModal } from './settings/SettingsModal';
import {
  clearResumableSession,
  getPlayerSettings,
  getResumableSession,
  recordLocalLapAttempt,
  saveResumableSession,
  subscribePlayerSettings,
  type PlayerSettings,
  type ResumableSession,
} from './settingsStore';
import { TitleScreen } from './title/TitleScreen';

export interface IAppShellProps {
  engine: ModulusEngine;
  storage: StorageSync;
}

type AppScreen = 'title' | 'garage' | 'lab' | 'drive';

function defaultPeaks(): ILapTelemetryPeaks {
  return {
    engineTempC: 85,
    engineMaxSafeTempC: 115,
    engineLimpMode: false,
    peakBrakeTempC: 60,
    brakeFadeThresholdC: 650,
    peakFrontLockup: 0,
    peakRearSlip: 0,
    peakScrub: 0,
    bottomedOutCount: 0,
    diffuserStalled: false,
    topGearLimiterTimeS: 0,
  };
}

export function AppShell({ engine, storage }: IAppShellProps) {
  const [screen, setScreen] = useState<AppScreen>('title');
  const [settings, setSettings] = useState<PlayerSettings>(() => getPlayerSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [circuitModalOpen, setCircuitModalOpen] = useState(false);
  const [sessionMode, setSessionMode] = useState<SessionMode>('practice');
  const [initialLabModule, setInitialLabModule] = useState<PartModuleCategory | null>(null);
  const [webglLost, setWebglLost] = useState(false);

  const [resumableSession, setResumableSession] = useState<ResumableSession | null>(() =>
    getResumableSession()
  );
  const [compiled, setCompiled] = useState<ICompiledVehicle>(() => engine.getCompiledVehicle());
  const [activeTrack, setActiveTrack] = useState<ITrackSplineSchema>(() =>
    engine.getActiveTrack()
  );
  const [balanceConfig, setBalanceConfig] = useState<IGlobalBalanceConfig>(() =>
    engine.getBalanceConfig()
  );
  const [savedBuilds, setSavedBuilds] = useState<IVehicleBuildConfig[]>(
    () => storage.getGarageState().savedBuilds
  );
  const [user, setUser] = useState<IAuthUser | null>(() => storage.getUser());

  const [activeDebrief, setActiveDebrief] = useState<IDebriefReport | null>(null);
  const [lastDebrief, setLastDebrief] = useState<IDebriefReport | null>(null);

  const lapPeaksRef = useRef<ILapTelemetryPeaks>(defaultPeaks());
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const sessionModeRef = useRef(sessionMode);
  sessionModeRef.current = sessionMode;

  useEffect(() => {
    setSessionModeSafe(engine, sessionMode);
  }, [engine, sessionMode]);

  // Keep studio overlays clean outside Lab; always clear highlightedModule on exit
  useEffect(() => {
    if (screen !== 'lab') {
      emitHighlightModule(engine, null);
      engine.setLabOverlayOptions({
        cgSphere: false,
        aeroVectors: false,
        wireframe: false,
        highlightedModule: null,
        hoodOpen: false,
        pulledWheel: false,
      });
    }
  }, [engine, screen]);

  // Sync player settings & Phase 1 ControlSettings -> engine
  useEffect(() => {
    syncAssistsToEngine(engine, {
      transmissionMode: settings.transmissionMode,
      assistPreset: settings.assistPreset,
    });
    syncKeyBindingsToEngine(engine, settings.keyBindings);
    syncControlSettingsToEngine(engine, settings.controls);
  }, [
    engine,
    settings.transmissionMode,
    settings.assistPreset,
    settings.keyBindings,
    settings.controls,
  ]);

  useEffect(() => {
    const unsubSettings = subscribePlayerSettings((next) => setSettings(next));

    const unsubs = [
      unsubSettings,
      engine.events.on('webgl:context-lost', () => setWebglLost(true)),
      engine.events.on('webgl:context-restored', () => setWebglLost(false)),
      engine.events.on('mode:changed', ({ mode }) => {
        if (mode === 'track') {
          setScreen('drive');
          setSimulationPausedSafe(engine, false);
        } else {
          setSimulationPausedSafe(engine, false);
          setActiveDebrief(null);
          setScreen((prev) => (prev === 'drive' ? 'garage' : prev));
        }
      }),
      engine.events.on('car:rebuilt', ({ compiled: c }) => {
        setCompiled(c);
        setSavedBuilds([...storage.getGarageState().savedBuilds]);
      }),
      engine.events.on('track:selected', ({ schema }) => setActiveTrack(schema)),
      engine.events.on('config:updated', ({ config }) => setBalanceConfig(config)),
      engine.events.on('auth:changed', ({ user: u }) => {
        setUser(u);
        setSavedBuilds([...storage.getGarageState().savedBuilds]);
      }),
      engine.events.on('lap:finished', (rawPayload) => {
        const track = engine.getActiveTrack();
        const currentComp = engine.getCompiledVehicle();
        const currentBuild = currentComp.build;
        const normalized = normalizeLapFinishedEvent(
          {
            ...(rawPayload as unknown as Record<string, unknown>),
            sessionMode: sessionModeRef.current,
          },
          track
        );

        const chassis = CHASSIS_BY_ID.get(currentBuild.chassisId);
        const oeBuild = chassis ? createFactoryBuild(chassis, currentBuild.id) : null;
        const buildClass =
          normalized.buildClass ?? classifyLeaderboardBuildClass(currentBuild, oeBuild);
        const inputSource =
          normalized.inputSource ?? engine.getInputState().inputSource ?? 'keyboard';

        const pbResult = recordLocalLapAttempt({
          id: `${Date.now()}_${normalized.lapNumber}`,
          timestamp: new Date().toISOString(),
          trackId: normalized.trackId,
          trackVersion: normalized.trackVersion,
          balanceVersionId: normalized.balanceVersionId,
          rulesetVersion: normalized.rulesetVersion,
          buildId: normalized.buildId,
          buildName: currentBuild.name,
          buildClass,
          inputSource,
          chassisId: normalized.chassisId,
          lapNumber: normalized.lapNumber,
          lapTimeMs: normalized.lapTimeMs,
          sectorTimesMs: normalized.sectorTimesMs,
          sectorNames: normalized.sectorNames,
          peakSpeedMs: normalized.peakSpeedMs,
          lapValid: normalized.lapValid,
          isAiAssisted: normalized.isAiAssisted,
        });

        const nextSession: ResumableSession = {
          trackId: track.id,
          buildId: currentBuild.id,
          buildName: currentBuild.name,
          trackName: track.name,
          lastPlayedAt: new Date().toISOString(),
          lastLapTimeMs: normalized.lapTimeMs,
        };
        saveResumableSession(nextSession);
        setResumableSession(nextSession);

        const payloadPeaks = rawPayload.telemetryPeaks ?? lapPeaksRef.current;

        const report: IDebriefReport = {
          event: normalized,
          buildName: currentBuild.name,
          buildClass,
          inputSource,
          track,
          isNewBestLap: pbResult.isNewBestLap,
          bestLapTimeMs: pbResult.pbAfter.bestLapTimeMs,
          deltaToBestLapMs: pbResult.deltaToBestLapMs,
          deltaToPrevLapMs: pbResult.deltaToPrevLapMs,
          sectorDeltasMs: pbResult.sectorDeltasMs,
          peaks: { ...payloadPeaks },
        };
        setLastDebrief(report);

        if (settingsRef.current.autoDebriefOnLap && !normalized.isAiAssisted) {
          setActiveDebrief(report);
          setSimulationPausedSafe(engine, true);
        }
      }),
    ];

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [engine, storage]);

  const handleLaunchDrive = useCallback(
    (aiEnabled: boolean, modeOverride?: 'practice' | 'time_trial') => {
      const track = engine.getActiveTrack();
      const build = engine.getCompiledVehicle().build;
      const effectiveMode: SessionMode = modeOverride ?? sessionModeRef.current;
      if (effectiveMode !== sessionModeRef.current) {
        setSessionMode(effectiveMode);
      }
      setSessionModeSafe(engine, aiEnabled ? 'ai_race' : effectiveMode);

      const nextSession: ResumableSession = {
        trackId: track.id,
        buildId: build.id,
        buildName: build.name,
        trackName: track.name,
        lastPlayedAt: new Date().toISOString(),
        lastLapTimeMs: resumableSession?.lastLapTimeMs ?? null,
      };
      saveResumableSession(nextSession);
      setResumableSession(nextSession);

      setActiveDebrief(null);
      setInitialLabModule(null);
      setCameraPresetSafe(engine, settingsRef.current.defaultCamera);
      engine.setAiEnabled(aiEnabled);
      engine.setVisualMode('track');
      setSimulationPausedSafe(engine, false);
      setScreen('drive');
    },
    [engine, resumableSession?.lastLapTimeMs]
  );

  const handleContinueDriving = useCallback(() => {
    if (resumableSession) {
      const saved = storage
        .getGarageState()
        .savedBuilds.find((b) => b.id === resumableSession.buildId);
      if (saved) engine.updateBuild(saved);
      if (TRACKS_BY_ID.has(resumableSession.trackId)) {
        engine.selectTrack(resumableSession.trackId);
      }
    }
    handleLaunchDrive(false, 'practice');
  }, [engine, storage, resumableSession, handleLaunchDrive]);

  const handleOpenSettings = useCallback(() => {
    setSettingsOpen(true);
    if (engine.getVisualMode() === 'track') {
      setSimulationPausedSafe(engine, true);
    }
  }, [engine]);

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
    if (engine.getVisualMode() === 'track' && !activeDebrief) {
      setSimulationPausedSafe(engine, false);
    }
  }, [engine, activeDebrief]);

  const handleOpenLab = useCallback(
    (targetModule: PartModuleCategory | null = null) => {
      setActiveDebrief(null);
      setSimulationPausedSafe(engine, false);
      setInitialLabModule(targetModule);
      engine.setVisualMode('lab');
      setScreen('lab');
    },
    [engine]
  );

  const handleTelemetryPeaks = useCallback((peaks: ILapTelemetryPeaks) => {
    lapPeaksRef.current = peaks;
  }, []);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 h-[100dvh] w-screen overflow-hidden">
      {screen === 'title' && (
        <TitleScreen
          compiled={compiled}
          activeTrack={activeTrack}
          settings={settings}
          resumableSession={resumableSession}
          user={user}
          onEnterGarage={() => setScreen('garage')}
          onContinueDriving={handleContinueDriving}
          onOpenSettings={handleOpenSettings}
          onOpenAuth={() => engine.events.emit('auth:open-modal', undefined)}
        />
      )}

      {screen === 'garage' && (
        <GarageHome
          engine={engine}
          storage={storage}
          compiled={compiled}
          savedBuilds={savedBuilds}
          balanceConfig={balanceConfig}
          user={user}
          settings={settings}
          onSelectBuild={(b) => engine.updateBuild(b)}
          onBuildsChanged={() => {
            const builds = storage.getGarageState().savedBuilds;
            setSavedBuilds([...builds]);
            if (resumableSession && !builds.some((build) => build.id === resumableSession.buildId)) {
              clearResumableSession();
              setResumableSession(null);
            }
          }}
          onOpenLab={() => handleOpenLab(null)}
          onDriveOe={() => handleLaunchDrive(false, 'practice')}
          onOpenCircuitModal={() => setCircuitModalOpen(true)}
          onOpenSettings={handleOpenSettings}
          onOpenAuth={() => engine.events.emit('auth:open-modal', undefined)}
        />
      )}

      <EngineeringLab
        engine={engine}
        storage={storage}
        visible={screen === 'lab'}
        initialModule={initialLabModule}
        settings={settings}
        onBackToGarage={() => {
          setInitialLabModule(null);
          setScreen('garage');
        }}
        onOpenSettings={handleOpenSettings}
        onLaunchDrive={handleLaunchDrive}
      />

      <DriveHud
        engine={engine}
        storage={storage}
        settings={settings}
        sessionMode={sessionMode}
        debriefOpen={Boolean(activeDebrief)}
        onBackToGarage={() => {
          setActiveDebrief(null);
          setSimulationPausedSafe(engine, false);
          engine.setVisualMode('lab');
          setScreen('garage');
        }}
        onOpenLab={(mod) => handleOpenLab(mod ?? null)}
        onOpenSettings={handleOpenSettings}
        onOpenLastDebrief={
          lastDebrief
            ? () => {
                setActiveDebrief(lastDebrief);
                setSimulationPausedSafe(engine, true);
              }
            : undefined
        }
        onTelemetryPeaks={handleTelemetryPeaks}
      />

      <DebriefModal
        report={activeDebrief}
        speedUnit={settings.speedUnit}
        onRetryLap={() => {
          setActiveDebrief(null);
          setSimulationPausedSafe(engine, false);
          engine.resetVehicleToStart();
        }}
        onContinueRolling={() => {
          setActiveDebrief(null);
          setSimulationPausedSafe(engine, false);
        }}
        onAdjustCar={(mod) => handleOpenLab(mod ?? null)}
        onBackToGarage={() => {
          setActiveDebrief(null);
          setSimulationPausedSafe(engine, false);
          engine.setVisualMode('lab');
          setScreen('garage');
        }}
      />

      <CircuitModal
        open={circuitModalOpen}
        onClose={() => setCircuitModalOpen(false)}
        buildName={compiled.build.name}
        storage={storage}
        activeTrackId={activeTrack.id}
        balanceVersionId={balanceConfig.version_id}
        onSelectTrack={(id) => engine.selectTrack(id)}
        onLaunchDrive={handleLaunchDrive}
      />

      <SettingsModal open={settingsOpen} settings={settings} onClose={handleCloseSettings} />

      {/* WebGL Context-Lost Recovery Banner (`06_SPEC` §3) */}
      {webglLost && (
        <div
          data-testid="webgl-context-lost-banner"
          role="alert"
          className="pointer-events-auto fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-4 backdrop-blur-md"
        >
          <div className="w-full max-w-sm rounded-2xl border border-amber-400/70 bg-[#0B0F17] p-5 text-center shadow-2xl">
            <AlertTriangle className="mx-auto h-8 w-8 text-amber-400" />
            <h2 className="mt-2 text-sm font-black uppercase tracking-wider text-white">
              Graphics Context Lost
            </h2>
            <p className="mt-1.5 text-xs text-slate-300">
              WebGL paused safely after a GPU reset. Reload to resume the simulation.
            </p>
            <button
              type="button"
              data-testid="webgl-reload-btn"
              onClick={() => window.location.reload()}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-cyan-400 px-5 text-xs font-black uppercase tracking-wider text-slate-950 hover:bg-cyan-300"
            >
              <RotateCw className="h-4 w-4" />
              <span>Reload Sim</span>
            </button>
          </div>
        </div>
      )}

      {/* Portrait Rotate Gate Overlay (display:none in landscape via CSS media query) */}
      <div
        data-testid="portrait-rotate-gate"
        className="modulus-portrait-gate pointer-events-auto fixed inset-0 z-[65] flex-col items-center justify-center bg-[#06080C]/96 p-6 text-center backdrop-blur-md"
      >
        <Smartphone className="h-10 w-10 rotate-90 text-cyan-400" />
        <h2 className="mt-3 text-base font-black uppercase tracking-wider text-white">
          Rotate to Landscape
        </h2>
        <p className="mt-1.5 max-w-xs text-xs text-slate-300">
          MODULUS is engineered for widescreen landscape driving. Rotate your device horizontally to
          continue.
        </p>
      </div>
    </div>
  );
}
