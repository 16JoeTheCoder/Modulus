import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Play,
  RotateCcw,
  Sparkles,
  Trophy,
  Wrench,
} from 'lucide-react';
import type {
  ILapFinishedEvent,
  InputSourceKind,
  LapInvalidationReason,
  LeaderboardBuildClass,
} from '../../contracts/simulation';
import {
  evaluateMechanicDiagnosis,
  type ILapTelemetryPeaks,
  type IMechanicDiagnosis,
  type ITrackSplineSchema,
  type PartModuleCategory,
} from '../../core/types';
import { formatSpeedValue, speedUnitLabel, type SpeedUnit } from '../settingsStore';

export interface IDebriefReport {
  event: ILapFinishedEvent;
  buildName: string;
  buildClass: LeaderboardBuildClass;
  inputSource: InputSourceKind;
  track: ITrackSplineSchema;
  isNewBestLap: boolean;
  bestLapTimeMs: number | null;
  deltaToBestLapMs: number | null;
  deltaToPrevLapMs: number | null;
  sectorDeltasMs: Array<number | null>;
  peaks: ILapTelemetryPeaks;
}

export interface IDebriefModalProps {
  report: IDebriefReport | null;
  speedUnit: SpeedUnit;
  onRetryLap: () => void;
  onContinueRolling: () => void;
  onAdjustCar: (targetModule?: PartModuleCategory | null) => void;
  onBackToGarage: () => void;
}

function formatTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  return `${mins}:${secs.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

function formatDelta(ms: number): string {
  const sign = ms >= 0 ? '+' : '-';
  return `${sign}${(Math.abs(ms) / 1000).toFixed(3)}s`;
}

function reasonLabel(r: LapInvalidationReason): string {
  if (r === 'off_track') return 'Off-track excursion';
  if (r === 'wall_skip') return 'Wall / barrier skip';
  if (r === 'missed_checkpoint') return 'Missed sector gate';
  if (r === 'wrong_way') return 'Wrong direction';
  return 'Manual reset';
}

/**
 * Lap Debrief & 6-Rule Beginner Mechanic Card (`05_SPEC` §2).
 * - Evaluates `evaluateMechanicDiagnosis(peaks)` showing ONLY the top 1 triggered fault.
 * - 1-tap CTA jumps straight into Lab with `highlightedModule` set to `diagnosis.targetModule`.
 * - Displays `OE Stock` vs `Modified` leaderboard tier & `inputSource` tag. Zero credits (`CR`).
 */
export function DebriefModal({
  report,
  speedUnit,
  onRetryLap,
  onContinueRolling,
  onAdjustCar,
  onBackToGarage,
}: IDebriefModalProps) {
  if (!report) return null;

  const {
    event,
    track,
    buildName,
    buildClass,
    inputSource,
    isNewBestLap,
    deltaToBestLapMs,
    deltaToPrevLapMs,
    peaks,
  } = report;

  const peakSpd = formatSpeedValue(event.peakSpeedMs, speedUnit);
  const unitLabel = speedUnitLabel(speedUnit);
  const diagnosis: IMechanicDiagnosis | null = evaluateMechanicDiagnosis(peaks);

  return (
    <div
      data-testid="debrief-modal"
      className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm select-none"
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-[#0B0F17]/96 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#080B11] px-4 py-2.5">
          <div className="flex items-center gap-2">
            {event.lapValid ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-400" />
            )}
            <div>
              <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-white">
                <span>Lap {event.lapNumber} Complete</span>
                {isNewBestLap && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/60 bg-cyan-500/20 px-2 py-0.5 font-mono text-[9px] text-cyan-200">
                    <Sparkles className="h-2.5 w-2.5" />
                    NEW PB
                  </span>
                )}
              </div>
              <div className="font-mono text-[10px] text-slate-400">
                {track.name} · {buildName}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 font-mono text-[10px]">
            <span
              data-testid="debrief-build-class"
              className={`rounded px-2 py-0.5 font-bold uppercase ring-1 ${
                buildClass === 'oe_stock'
                  ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/40'
                  : 'bg-amber-500/15 text-amber-300 ring-amber-500/40'
              }`}
            >
              {buildClass === 'oe_stock' ? 'OE Stock' : 'Modified'}
            </span>
            <span
              data-testid="debrief-input-source"
              className="rounded bg-slate-900 px-2 py-0.5 uppercase text-cyan-300 ring-1 ring-slate-700"
            >
              {inputSource}
            </span>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {/* Primary Time + Key Stats */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1.25fr_1fr]">
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Lap Time
              </div>
              <div className="mt-0.5 flex items-baseline gap-2.5">
                <span className="font-mono text-2xl font-black tracking-tight text-white">
                  {formatTime(event.lapTimeMs)}
                </span>
                {deltaToBestLapMs !== null && !isNewBestLap && (
                  <span
                    className={`font-mono text-xs font-bold ${
                      deltaToBestLapMs <= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatDelta(deltaToBestLapMs)} vs PB
                  </span>
                )}
              </div>
              {deltaToPrevLapMs !== null && (
                <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                  vs Prev: {formatDelta(deltaToPrevLapMs)}
                </div>
              )}
              {!event.lapValid && (
                <div className="mt-1.5 flex items-center gap-1 text-[10px] font-semibold text-rose-300">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>
                    Uncounted: {event.invalidReasons.map(reasonLabel).join(', ') || 'Off-track'}
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 font-mono text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                <div className="text-[9px] text-slate-500">PERSONAL BEST</div>
                <div className="mt-0.5 font-bold text-cyan-300">
                  {report.bestLapTimeMs !== null ? formatTime(report.bestLapTimeMs) : '--:--.---'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                <div className="text-[9px] text-slate-500">PEAK SPEED</div>
                <div className="mt-0.5 font-bold text-white">
                  {peakSpd} {unitLabel}
                </div>
              </div>
            </div>
          </div>

          {/* 6-Rule Beginner Mechanic Card (Top 1 Triggered Fault ONLY) */}
          <div
            data-testid="debrief-mechanic-card"
            className={`rounded-xl border p-3 ${
              diagnosis
                ? 'border-amber-400/50 bg-amber-500/10'
                : 'border-emerald-500/35 bg-emerald-500/10'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div
                  className={`text-[10px] font-bold uppercase tracking-wider ${
                    diagnosis ? 'text-amber-300' : 'text-emerald-300'
                  }`}
                >
                  {diagnosis ? `Mechanic Card · Priority #${diagnosis.priority}` : 'Mechanic Card'}
                </div>
                <p className="mt-0.5 text-xs font-semibold text-white">
                  {diagnosis
                    ? diagnosis.headline
                    : 'Clean mechanical run — temperatures, brakes, and grip stayed balanced.'}
                </p>
                {diagnosis && (
                  <p className="mt-0.5 text-[11px] text-slate-300">
                    Recommended upgrade: <b className="text-amber-200">{diagnosis.suggestedFix}</b>
                  </p>
                )}
              </div>

              {diagnosis && (
                <button
                  type="button"
                  data-testid="debrief-fix-module-btn"
                  onClick={() => onAdjustCar(diagnosis.targetModule)}
                  className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 text-xs font-black uppercase tracking-wider text-slate-950 transition hover:bg-amber-300"
                >
                  <Wrench className="h-3.5 w-3.5" />
                  <span>Fix {diagnosis.targetModule}</span>
                </button>
              )}
            </div>
          </div>

          {/* Sector Splits */}
          <div className="grid grid-cols-3 gap-2 font-mono">
            {event.sectorTimesMs.map((sMs, idx) => {
              const name = event.sectorNames[idx] ?? `S${idx + 1}`;
              const delta = report.sectorDeltasMs[idx] ?? null;
              return (
                <div
                  key={idx}
                  className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5"
                >
                  <div className="flex items-center justify-between text-[9px] text-slate-400">
                    <span>S{idx + 1}</span>
                    <span className="truncate pl-1">{name}</span>
                  </div>
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="text-sm font-black text-white">
                      {sMs > 0 ? `${(sMs / 1000).toFixed(2)}s` : '--.--'}
                    </span>
                    {delta !== null && (
                      <span
                        className={`text-[10px] font-bold ${
                          delta <= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatDelta(delta)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-[#080B11] px-4 py-2.5">
          <button
            type="button"
            onClick={onBackToGarage}
            className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-slate-300 hover:border-slate-500 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Showroom</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onContinueRolling}
              className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-slate-200 hover:border-cyan-400"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Keep Driving</span>
            </button>

            <button
              type="button"
              onClick={() => onAdjustCar(diagnosis?.targetModule ?? null)}
              className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 text-xs font-bold text-amber-200 hover:bg-amber-500/25"
            >
              <Wrench className="h-3.5 w-3.5" />
              <span>Open Lab</span>
            </button>

            <button
              type="button"
              onClick={onRetryLap}
              className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-cyan-400 px-4 text-xs font-black uppercase tracking-wider text-slate-950 hover:bg-cyan-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
