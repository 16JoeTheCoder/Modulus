import { Cloud, Play, Settings, Wrench } from 'lucide-react';
import type { IAuthUser, ICompiledVehicle, ITrackSplineSchema } from '../../core/types';
import {
  formatSpeedFromKph,
  speedUnitLabel,
  type PlayerSettings,
  type ResumableSession,
} from '../settingsStore';

export interface ITitleScreenProps {
  compiled: ICompiledVehicle;
  activeTrack: ITrackSplineSchema;
  settings: PlayerSettings;
  resumableSession: ResumableSession | null;
  user: IAuthUser | null;
  onEnterGarage: () => void;
  onContinueDriving: () => void;
  onOpenSettings: () => void;
  onOpenAuth: () => void;
}

export function TitleScreen({
  compiled,
  activeTrack,
  settings,
  resumableSession,
  user,
  onEnterGarage,
  onContinueDriving,
  onOpenSettings,
  onOpenAuth,
}: ITitleScreenProps) {
  const topSpeed = formatSpeedFromKph(
    compiled.microBench?.trueVmaxKph ?? compiled.estimatedTopSpeedKph,
    settings.speedUnit
  );
  const unitLabel = speedUnitLabel(settings.speedUnit);

  return (
    <div
      data-testid="title-screen"
      className="pointer-events-none fixed inset-0 z-20 flex h-[100dvh] flex-col justify-between bg-gradient-to-b from-[#06080C]/80 via-transparent to-[#06080C]/92 select-none"
    >
      {/* Top Bar */}
      <header
        className="pointer-events-auto flex items-center justify-between px-4 py-2"
        style={{
          paddingLeft: 'max(var(--safe-left), 16px)',
          paddingRight: 'max(var(--safe-right), 16px)',
        }}
      >
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-400/40 bg-cyan-400/10 text-cyan-300">
            <Wrench className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-black tracking-[0.26em] text-white">MODULUS</div>
            <div className="font-mono text-[10px] uppercase tracking-widest text-slate-400">
              Engineering Sim
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0A0D14]/80 px-3 text-xs font-semibold text-slate-200 backdrop-blur-md transition hover:border-cyan-400 hover:text-white"
          >
            <Settings className="h-3.5 w-3.5 text-cyan-400" />
            <span>Settings</span>
          </button>

          <button
            type="button"
            onClick={onOpenAuth}
            className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0A0D14]/80 px-3 text-xs font-semibold text-slate-200 backdrop-blur-md transition hover:border-cyan-400 hover:text-white"
          >
            <Cloud className="h-3.5 w-3.5 text-cyan-400" />
            <span>{user ? user.email.split('@')[0] : 'Sync'}</span>
          </button>
        </div>
      </header>

      <div className="flex-1" />

      {/* Bottom Hero & Primary Actions */}
      <footer
        className="pointer-events-auto flex flex-wrap items-end justify-between gap-3 px-4 pb-3"
        style={{
          paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 12px)',
          paddingLeft: 'max(var(--safe-left), 16px)',
          paddingRight: 'max(var(--safe-right), 16px)',
        }}
      >
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-700/80 bg-[#0A0D14]/80 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-cyan-300 backdrop-blur-md">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: compiled.build.paintHex }}
            />
            <span>{compiled.chassisName}</span>
          </div>

          <h1 className="text-2xl font-black tracking-tight text-white sm:text-3xl">
            Build the machine. <span className="text-cyan-400">Feel every corner.</span>
          </h1>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-300">
            <span>{Math.round(compiled.peakPowerHp)} HP</span>
            <span className="text-slate-600">/</span>
            <span>{Math.round(compiled.totalMassKg)} kg</span>
            <span className="text-slate-600">/</span>
            <span>
              {topSpeed} {unitLabel}
            </span>
            <span className="text-slate-600">/</span>
            <span className="text-slate-400">{activeTrack.name}</span>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {resumableSession && (
            <button
              type="button"
              data-testid="title-continue-drive"
              onClick={onContinueDriving}
              className="flex min-h-[44px] items-center gap-2 rounded-xl border border-cyan-400/50 bg-[#0B1220]/90 px-4 text-xs font-black uppercase tracking-wider text-cyan-200 transition hover:border-cyan-300 hover:bg-cyan-500/15"
            >
              <Play className="h-3.5 w-3.5 fill-cyan-400 text-cyan-400" />
              <span>Drive</span>
            </button>
          )}

          <button
            type="button"
            data-testid="title-enter-showroom"
            onClick={onEnterGarage}
            className="flex min-h-[44px] items-center gap-2 rounded-xl bg-cyan-400 px-5 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_24px_rgba(0,240,255,0.3)] transition hover:bg-cyan-300"
          >
            <Wrench className="h-4 w-4" />
            <span>Enter Showroom</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
