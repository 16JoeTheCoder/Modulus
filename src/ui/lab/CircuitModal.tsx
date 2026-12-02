import { useEffect, useRef, useState } from 'react';
import { Bot, Flag, MapPin, Play, Star, Trophy, X } from 'lucide-react';
import { TRACKS_CATALOG } from '../../content';
import {
  CURRENT_PHYSICS_VERSION,
  CURRENT_RULESET_VERSION,
  type LeaderboardBuildClass,
} from '../../contracts/simulation';
import type { StorageSync } from '../../core/StorageSync';
import type { ILapLeaderboardEntry, ITrackSplineSchema } from '../../core/types';
import { getTrackVersion } from '../engineBridge';
import { getTrackPersonalBest, makePbPartitionKey } from '../settingsStore';
import { TrackPreviewSvg } from './TrackPreviewSvg';

interface CircuitModalProps {
  open: boolean;
  onClose: () => void;
  buildName: string;
  storage: StorageSync;
  activeTrackId: string;
  balanceVersionId: string;
  onSelectTrack: (trackId: string) => void;
  onLaunchDrive: (aiEnabled: boolean, modeOverride?: 'practice' | 'time_trial') => void;
}

export function formatLapTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  return `${mins}:${secs.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

export function CircuitModal({
  open,
  onClose,
  buildName,
  storage,
  activeTrackId,
  balanceVersionId,
  onSelectTrack,
  onLaunchDrive,
}: CircuitModalProps) {
  const [leaderboard, setLeaderboard] = useState<ILapLeaderboardEntry[]>([]);
  const [loadingLb, setLoadingLb] = useState(false);
  const [classFilter, setClassFilter] = useState<'all' | LeaderboardBuildClass>('all');
  const dialog = useRef<HTMLDialogElement>(null);

  const activeTrack: ITrackSplineSchema =
    TRACKS_CATALOG.find((t) => t.id === activeTrackId) ?? TRACKS_CATALOG[0];
  const trackVersion = getTrackVersion(activeTrack);
  const personalBest = getTrackPersonalBest(
    makePbPartitionKey(activeTrack.id, trackVersion, balanceVersionId, CURRENT_RULESET_VERSION)
  ).bestLapTimeMs;

  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let mounted = true;
    setLoadingLb(true);
    void storage
      .fetchLeaderboard(activeTrack.id, balanceVersionId, {
        trackVersion,
        physicsVersion: CURRENT_PHYSICS_VERSION,
        rulesetVersion: CURRENT_RULESET_VERSION,
      })
      .then((entries) => {
        if (!mounted) return;
        setLeaderboard(entries);
        setLoadingLb(false);
      });
    return () => {
      mounted = false;
    };
  }, [open, activeTrack.id, trackVersion, balanceVersionId, storage]);

  if (!open) return null;

  const filteredLeaderboard =
    classFilter === 'all'
      ? leaderboard
      : leaderboard.filter((r) => (r.buildClass ?? 'modified') === classFilter);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="choose-course-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="pointer-events-auto m-auto w-[calc(100%-1.5rem)] max-w-4xl overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0B0F17] text-slate-100 backdrop:bg-black/75"
    >
      <div className="flex max-h-[90dvh] flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Flag className="h-4 w-4 text-cyan-400" />
            <div>
              <h2 id="choose-course-title" className="text-sm font-bold text-white">
                Pilot Courses ({TRACKS_CATALOG.length})
              </h2>
              <p className="text-[11px] text-slate-400">{buildName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label="Close circuit selector"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid flex-1 grid-cols-1 gap-3 overflow-y-auto p-3.5 md:grid-cols-[1.05fr_1fr]">
          {/* Left: 5 Pilot Map Cards */}
          <div className="space-y-2">
            {TRACKS_CATALOG.map((track) => {
              const selected = track.id === activeTrack.id;
              const stars = track.difficultyStars ?? 2;
              return (
                <button
                  key={track.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSelectTrack(track.id)}
                  className={`w-full rounded-xl border p-2.5 text-left transition ${
                    selected
                      ? 'border-cyan-400 bg-cyan-500/10 shadow-[0_0_16px_rgba(0,240,255,0.12)]'
                      : 'border-slate-800 bg-[#101622] hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <TrackPreviewSvg
                      track={track}
                      compact
                      showElevation={false}
                      className="shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-bold text-white">{track.name}</span>
                        <span
                          className="flex shrink-0 items-center gap-0.5 font-mono text-[10px] font-bold text-amber-300"
                          aria-label={`${stars} stars`}
                        >
                          {stars}
                          <Star className="h-3 w-3 fill-amber-300 text-amber-300" />
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-400">
                        <MapPin className="h-3 w-3 shrink-0 text-slate-500" />
                        <span className="truncate">{track.country}</span>
                        <span>•</span>
                        <span>{track.ambientTempC}°C</span>
                      </div>
                      <p className="mt-1 line-clamp-1 text-[11px] text-slate-400">
                        {track.description}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right: Preview + OE Stock vs Modified Leaderboard */}
          <div className="order-first flex flex-col gap-2.5 rounded-xl border border-slate-800 bg-[#0E131E] p-3 md:order-none">
            <TrackPreviewSvg track={activeTrack} showElevation showLegend />
            <div className="flex justify-between text-xs text-slate-300">
              <span>Personal Best</span>
              <span className="font-mono tabular-nums text-cyan-200">
                {personalBest === null ? '—' : formatLapTime(personalBest)}
              </span>
            </div>

            <div className="flex items-center justify-between border-t border-slate-800/80 pt-2">
              <div className="flex items-center gap-1.5">
                <Trophy className="h-3.5 w-3.5 text-amber-400" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
                  Leaderboard
                </span>
              </div>
              <div className="flex gap-1">
                {(['all', 'oe_stock', 'modified'] as const).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => setClassFilter(tier)}
                    className={`rounded px-2 py-0.5 font-mono text-[9px] font-bold uppercase ${
                      classFilter === tier
                        ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/50'
                        : 'bg-slate-900 text-slate-400'
                    }`}
                  >
                    {tier === 'oe_stock' ? 'OE Stock' : tier}
                  </button>
                ))}
              </div>
            </div>

            {loadingLb ? (
              <div className="flex flex-1 items-center justify-center py-6 text-xs text-slate-400">
                Loading leaderboard...
              </div>
            ) : filteredLeaderboard.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center py-6 text-center">
                <div className="text-xs font-semibold text-slate-300">No laps recorded yet</div>
                <div className="mt-1 text-[10px] text-slate-500">
                  Set the first benchmark on {activeTrack.name}.
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto">
                <table className="w-full text-left font-mono text-[10px]">
                  <thead className="border-b border-slate-800 text-[9px] uppercase text-slate-500">
                    <tr>
                      <th className="py-1 pr-2">#</th>
                      <th className="py-1 pr-2">Driver</th>
                      <th className="py-1 pr-2">Tier</th>
                      <th className="py-1">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {filteredLeaderboard.map((row, idx) => (
                      <tr key={row.id} className="text-slate-200">
                        <td className="py-1.5 pr-2 font-bold text-slate-400">{idx + 1}</td>
                        <td className="max-w-[100px] truncate py-1.5 pr-2">{row.emailMasked}</td>
                        <td className="py-1.5 pr-2">
                          <span className="rounded bg-slate-800 px-1 py-0.5 text-[8px] uppercase text-cyan-300">
                            {row.buildClass === 'oe_stock' ? 'OE' : 'MOD'}
                          </span>
                        </td>
                        <td className="py-1.5 font-semibold text-cyan-300">
                          {formatLapTime(row.lapTimeMs)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer Launch Bar (Zero Drift Mode) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-[#090C12] px-4 py-2.5">
          <div className="text-xs text-slate-400">
            Selected: <span className="font-semibold text-white">{activeTrack.name}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onLaunchDrive(true);
              }}
              className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 text-xs font-bold uppercase tracking-wider text-amber-300 transition hover:bg-amber-500/25"
            >
              <Bot className="h-3.5 w-3.5" />
              AI Test
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onLaunchDrive(false, 'time_trial');
              }}
              className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-cyan-400/50 px-3.5 text-xs font-bold uppercase tracking-wider text-cyan-200 hover:bg-cyan-400/15"
            >
              <Trophy className="h-3.5 w-3.5" />
              Time Trial
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onLaunchDrive(false, 'practice');
              }}
              className="flex min-h-[40px] items-center gap-1.5 rounded-lg bg-cyan-400 px-4 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_16px_rgba(0,240,255,0.28)] transition hover:bg-cyan-300"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Drive
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
