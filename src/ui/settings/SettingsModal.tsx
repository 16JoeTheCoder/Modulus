import { useEffect, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronRight,
  Gamepad2,
  RotateCcw,
  Sliders,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AssistPreset,
  ControlKeyBindings,
  DesktopControlPreset,
  MouseAutoCenterMode,
  MousePedalsMode,
  ShowDriverLimbsSetting,
  TouchControlLayout,
  TransmissionMode,
} from '../../contracts/simulation';
import {
  formatKeyCodeLabel,
  resetControlSettingsToDefaults,
  updateControlSettings,
  updatePlayerSettings,
  type ExtendedCameraPreset,
  type PlayerSettings,
  type SpeedUnit,
} from '../settingsStore';

export interface ISettingsModalProps {
  open: boolean;
  settings: PlayerSettings;
  onClose: () => void;
}

type SettingsTab = 'controls' | 'camera' | 'audio';

const CONTROL_BIND_LABELS: Array<{ key: keyof ControlKeyBindings; label: string }> = [
  { key: 'throttle', label: 'Gas / Throttle' },
  { key: 'brake', label: 'Brake / Reverse' },
  { key: 'left', label: 'Steer Left' },
  { key: 'right', label: 'Steer Right' },
  { key: 'handbrake', label: 'Handbrake' },
  { key: 'shiftUp', label: 'Shift Up' },
  { key: 'shiftDown', label: 'Shift Down' },
];

export function SettingsModal({ open, settings, onClose }: ISettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>('controls');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [rebindingAction, setRebindingAction] = useState<keyof ControlKeyBindings | null>(null);

  const controls = settings.controls;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (rebindingAction) {
        e.preventDefault();
        e.stopPropagation();
        if (e.code === 'Escape') {
          setRebindingAction(null);
          return;
        }
        updateControlSettings({
          keyBindings: {
            ...controls.keyBindings,
            [rebindingAction]: e.code,
          },
        });
        setRebindingAction(null);
        return;
      }
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, rebindingAction, controls.keyBindings, onClose]);

  if (!open) return null;

  return (
    <div
      data-testid="settings-drawer-backdrop"
      className="pointer-events-auto fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm select-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-testid="settings-drawer"
        className="flex h-[100dvh] w-full max-w-[390px] flex-col overflow-hidden border-l border-slate-700/90 bg-[#0B0F17] shadow-2xl"
      >
        {/* Header */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-slate-800 px-3.5">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-cyan-400" />
            <h2 className="text-xs font-black uppercase tracking-wider text-white">Settings</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3 Clean Category Tabs */}
        <div className="grid shrink-0 grid-cols-3 gap-1 border-b border-slate-800 bg-[#080B10] p-1">
          {(
            [
              { id: 'controls', label: 'Controls', icon: Gamepad2 },
              { id: 'camera', label: 'View & Feel', icon: Camera },
              { id: 'audio', label: 'Audio', icon: Volume2 },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setRebindingAction(null);
                }}
                className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-[11px] font-bold transition ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/50'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-3.5 overflow-y-auto p-3.5">
          {tab === 'controls' && (
            <>
              {/* Phone Touch Layout & Flip */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Phone Touch Layout
                  </span>
                  <button
                    type="button"
                    aria-pressed={controls.flipLayout}
                    onClick={() => updateControlSettings({ flipLayout: !controls.flipLayout })}
                    className={`min-h-[32px] rounded-md border px-2.5 text-[10px] font-bold uppercase transition ${
                      controls.flipLayout
                        ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700 bg-slate-900 text-slate-300'
                    }`}
                  >
                    Flip L/R: {controls.flipLayout ? 'ON' : 'OFF'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'split', label: 'Split L/R Pads' },
                      { id: 'slider', label: 'Analog Slider' },
                    ] as Array<{ id: TouchControlLayout; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={controls.touchLayout === opt.id}
                      onClick={() => updateControlSettings({ touchLayout: opt.id })}
                      className={`min-h-[40px] rounded-lg border px-2.5 text-xs font-bold transition ${
                        controls.touchLayout === opt.id
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Desktop Preset */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Desktop Control Preset
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'wasd', label: 'WASD' },
                      { id: 'arrows', label: 'Arrows' },
                      { id: 'mouse', label: 'Mouse' },
                    ] as Array<{ id: DesktopControlPreset; label: string }>
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={controls.desktopPreset === preset.id}
                      onClick={() => updateControlSettings({ desktopPreset: preset.id })}
                      className={`min-h-[40px] rounded-lg border text-xs font-bold transition ${
                        controls.desktopPreset === preset.id
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {controls.desktopPreset === 'mouse' && (
                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                    <div className="space-y-1">
                      <div className="text-[9px] font-bold uppercase text-slate-400">
                        Mouse Pedals
                      </div>
                      <div className="grid grid-cols-2 gap-1">
                        {(['ws', 'clicks'] as MousePedalsMode[]).map((mp) => (
                          <button
                            key={mp}
                            type="button"
                            onClick={() => updateControlSettings({ mousePedals: mp })}
                            className={`rounded border py-1 text-[10px] font-bold uppercase ${
                              controls.mousePedals === mp
                                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                                : 'border-slate-800 bg-slate-900 text-slate-400'
                            }`}
                          >
                            {mp === 'ws' ? 'W / S' : 'L / R'}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="text-[9px] font-bold uppercase text-slate-400">
                        Auto-Center
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {(['off', 'soft', 'strong'] as MouseAutoCenterMode[]).map((ac) => (
                          <button
                            key={ac}
                            type="button"
                            onClick={() => updateControlSettings({ mouseAutoCenter: ac })}
                            className={`rounded border py-1 text-[10px] font-bold uppercase ${
                              controls.mouseAutoCenter === ac
                                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                                : 'border-slate-800 bg-slate-900 text-slate-400'
                            }`}
                          >
                            {ac}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 4 Top-Level Control Sliders (07_SPEC §4A) */}
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-200">Steering Sensitivity</span>
                    <span className="font-mono font-bold text-cyan-300">
                      {controls.steerSensitivity.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Steering Sensitivity"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={controls.steerSensitivity}
                    onChange={(e) =>
                      updateControlSettings({ steerSensitivity: parseFloat(e.target.value) })
                    }
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-800 accent-cyan-400"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-200">Speed-Taper</span>
                    <span className="font-mono font-bold text-cyan-300">
                      {Math.round(controls.speedTaper * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Speed-Taper"
                    min={0}
                    max={1}
                    step={0.05}
                    value={controls.speedTaper}
                    onChange={(e) =>
                      updateControlSettings({ speedTaper: parseFloat(e.target.value) })
                    }
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-800 accent-cyan-400"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-200">Button Scale</span>
                    <span className="font-mono font-bold text-cyan-300">
                      {Math.round(controls.buttonScale * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Button Scale"
                    min={0.8}
                    max={1.25}
                    step={0.05}
                    value={controls.buttonScale}
                    onChange={(e) =>
                      updateControlSettings({ buttonScale: parseFloat(e.target.value) })
                    }
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-800 accent-cyan-400"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-200">Control Opacity</span>
                    <span className="font-mono font-bold text-cyan-300">
                      {Math.round(controls.controlOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Control Opacity"
                    min={0.35}
                    max={0.9}
                    step={0.05}
                    value={controls.controlOpacity}
                    onChange={(e) =>
                      updateControlSettings({ controlOpacity: parseFloat(e.target.value) })
                    }
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-800 accent-cyan-400"
                  />
                </div>
              </div>

              {/* Transmission & Assist Preset */}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Transmission
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {(['auto', 'manual'] as TransmissionMode[]).map((tm) => (
                      <button
                        key={tm}
                        type="button"
                        onClick={() => updatePlayerSettings({ transmissionMode: tm })}
                        className={`min-h-[36px] rounded-lg border text-[11px] font-bold uppercase ${
                          settings.transmissionMode === tm
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {tm}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Assist Preset
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(['beginner', 'sport', 'pro'] as AssistPreset[]).map((ap) => (
                      <button
                        key={ap}
                        type="button"
                        onClick={() => updatePlayerSettings({ assistPreset: ap })}
                        className={`min-h-[36px] rounded-lg border text-[10px] font-bold uppercase ${
                          settings.assistPreset === ap
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {ap === 'beginner' ? 'Beg' : ap}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Collapsed Advanced Tuning Accordion (Deadzone, Linearity, Return Rate) */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/60">
                <button
                  type="button"
                  aria-expanded={advancedOpen}
                  onClick={() => setAdvancedOpen((v) => !v)}
                  className="flex min-h-[40px] w-full items-center justify-between px-3 text-xs font-bold text-slate-200"
                >
                  <span>Advanced Tuning</span>
                  {advancedOpen ? (
                    <ChevronDown className="h-4 w-4 text-cyan-400" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-slate-400" />
                  )}
                </button>
                {advancedOpen && (
                  <div className="space-y-2.5 border-t border-slate-800 p-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-slate-300">Deadzone</span>
                        <span className="font-mono text-cyan-300">
                          {controls.advanced.deadzone.toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Deadzone"
                        min={0}
                        max={0.2}
                        step={0.01}
                        value={controls.advanced.deadzone}
                        onChange={(e) =>
                          updateControlSettings({
                            advanced: {
                              ...controls.advanced,
                              deadzone: parseFloat(e.target.value),
                            },
                          })
                        }
                        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-800 accent-cyan-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-slate-300">Linearity (Gamma)</span>
                        <span className="font-mono text-cyan-300">
                          {controls.advanced.linearity.toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Linearity"
                        min={0.8}
                        max={2.2}
                        step={0.05}
                        value={controls.advanced.linearity}
                        onChange={(e) =>
                          updateControlSettings({
                            advanced: {
                              ...controls.advanced,
                              linearity: parseFloat(e.target.value),
                            },
                          })
                        }
                        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-800 accent-cyan-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-slate-300">Return Rate</span>
                        <span className="font-mono text-cyan-300">
                          {controls.advanced.returnRate.toFixed(1)} /s
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Return Rate"
                        min={3.0}
                        max={14.0}
                        step={0.2}
                        value={controls.advanced.returnRate}
                        onChange={(e) =>
                          updateControlSettings({
                            advanced: {
                              ...controls.advanced,
                              returnRate: parseFloat(e.target.value),
                            },
                          })
                        }
                        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-800 accent-cyan-400"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Key Bindings Remap */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Key Bindings
                  </span>
                  <button
                    type="button"
                    onClick={() => resetControlSettingsToDefaults()}
                    className="flex items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset Defaults
                  </button>
                </div>
                <div className="divide-y divide-slate-800/70 rounded-xl border border-slate-800 bg-slate-950/60">
                  {CONTROL_BIND_LABELS.map((item) => {
                    const listening = rebindingAction === item.key;
                    const code = controls.keyBindings[item.key];
                    return (
                      <div
                        key={item.key}
                        className="flex items-center justify-between px-3 py-1.5 text-xs"
                      >
                        <span className="text-slate-300">{item.label}</span>
                        <button
                          type="button"
                          onClick={() => setRebindingAction(listening ? null : item.key)}
                          className={`min-h-[32px] rounded-md border px-2.5 font-mono text-[11px] font-bold transition ${
                            listening
                              ? 'animate-pulse border-amber-400 bg-amber-500/20 text-amber-200'
                              : 'border-slate-700 bg-slate-900 text-cyan-200 hover:border-cyan-400'
                          }`}
                        >
                          {listening ? 'Press key...' : formatKeyCodeLabel(code)}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {tab === 'camera' && (
            <>
              {/* G-Force Motion Slider (07_SPEC §1 & §4A) */}
              <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">G-Force Motion</span>
                  <span className="font-mono font-bold text-cyan-300">
                    {Math.round(controls.gForceMotion * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="G-Force Motion"
                  min={0}
                  max={1}
                  step={0.05}
                  value={controls.gForceMotion}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    updateControlSettings({ gForceMotion: val });
                    updatePlayerSettings({
                      motionPreset: val <= 0.05 ? 'reduced' : val >= 0.85 ? 'dynamic' : 'standard',
                    });
                  }}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-800 accent-cyan-400"
                />
                <div className="text-[10px] text-slate-500">
                  3-DOF cockpit head-jolt & shift kick intensity (0% = locked horizon)
                </div>
              </div>

              {/* Show Driver Limbs (auto | true | false) */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Show Driver Limbs (Cockpit IK)
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'auto', label: 'Auto' },
                      { id: true, label: 'On' },
                      { id: false, label: 'Off' },
                    ] as Array<{ id: ShowDriverLimbsSetting; label: string }>
                  ).map((opt) => (
                    <button
                      key={String(opt.id)}
                      type="button"
                      aria-pressed={controls.showDriverLimbs === opt.id}
                      onClick={() => updateControlSettings({ showDriverLimbs: opt.id })}
                      className={`min-h-[40px] rounded-lg border text-xs font-bold transition ${
                        controls.showDriverLimbs === opt.id
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Default Driving View */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Default Driving View
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'chase', label: 'Chase' },
                      { id: 'cockpit', label: 'Cockpit' },
                      { id: 'hood', label: 'Hood' },
                      { id: 'orbit', label: 'Orbit' },
                    ] as Array<{ id: ExtendedCameraPreset; label: string }>
                  ).map((cam) => (
                    <button
                      key={cam.id}
                      type="button"
                      onClick={() => updatePlayerSettings({ defaultCamera: cam.id })}
                      className={`min-h-[40px] rounded-lg border text-xs font-bold transition ${
                        settings.defaultCamera === cam.id
                          ? 'border-cyan-400 bg-cyan-500/15 text-white'
                          : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {cam.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Speed Units */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Speed Units
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'kph', label: 'KM/H' },
                      { id: 'mph', label: 'MPH' },
                    ] as Array<{ id: SpeedUnit; label: string }>
                  ).map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => updatePlayerSettings({ speedUnit: u.id })}
                      className={`min-h-[40px] rounded-lg border font-mono text-xs font-bold transition ${
                        settings.speedUnit === u.id
                          ? 'border-cyan-400 bg-cyan-500/15 text-white'
                          : 'border-slate-800 bg-slate-900/70 text-slate-300'
                      }`}
                    >
                      {u.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex min-h-[40px] cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2">
                <span className="text-xs font-semibold text-slate-200">
                  Open Debrief After Lap
                </span>
                <input
                  type="checkbox"
                  checked={settings.autoDebriefOnLap}
                  onChange={(e) => updatePlayerSettings({ autoDebriefOnLap: e.target.checked })}
                  className="h-4 w-4 accent-cyan-400"
                />
              </label>
            </>
          )}

          {tab === 'audio' && (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  {settings.muted ? (
                    <VolumeX className="h-4 w-4 text-rose-400" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-cyan-400" />
                  )}
                  <span>Cockpit Audio</span>
                </div>
                <button
                  type="button"
                  onClick={() => updatePlayerSettings({ muted: !settings.muted })}
                  className={`min-h-[36px] rounded-lg border px-3 text-xs font-bold transition ${
                    settings.muted
                      ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                      : 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                  }`}
                >
                  {settings.muted ? 'Muted' : 'Active'}
                </button>
              </div>

              {(
                [
                  { key: 'masterVolume', label: 'Master Volume' },
                  { key: 'engineVolume', label: 'Engine & Shifts' },
                  { key: 'tireSurfaceVolume', label: 'Tires & Impacts' },
                ] as const
              ).map((slider) => (
                <div key={slider.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-200">{slider.label}</span>
                    <span className="font-mono font-bold text-cyan-300">
                      {Math.round(settings[slider.key] * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings[slider.key]}
                    onChange={(e) =>
                      updatePlayerSettings({ [slider.key]: parseFloat(e.target.value) })
                    }
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-800 accent-cyan-400"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end border-t border-slate-800 bg-[#090C12] px-3.5 py-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-lg bg-cyan-400 px-5 text-xs font-black uppercase tracking-wider text-slate-950 transition hover:bg-cyan-300"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
