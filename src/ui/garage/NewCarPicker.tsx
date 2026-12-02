import { useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { CHASSIS_CATALOG, createFactoryBuild } from '../../content';
import type { IChassisSchema, IVehicleBuildConfig } from '../../core/types';
import { propulsionLabel } from './brandMeta';

interface NewCarPickerProps {
  onCreate: (build: IVehicleBuildConfig) => void;
  className: string;
  compact?: boolean;
}

/**
 * Zero-WebGL-Context Chassis Picker (uses single live Studio Turntable; all cars unlocked Day 1).
 */
export function NewCarPicker({ onCreate, className, compact }: NewCarPickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<IChassisSchema>(CHASSIS_CATALOG[0]);

  const handleSelect = (chassis: IChassisSchema) => {
    onCreate(createFactoryBuild(chassis, `build_${Date.now().toString(36)}`));
    dialog.current?.close();
  };

  return (
    <>
      <button
        type="button"
        aria-label={compact ? 'New build' : 'New car'}
        aria-haspopup="dialog"
        title={compact ? 'New build' : 'New car'}
        className={className}
        onClick={() => dialog.current?.showModal()}
      >
        <Plus aria-hidden="true" className="h-3.5 w-3.5" />
        {!compact && <span>New</span>}
      </button>

      <dialog
        ref={dialog}
        aria-label="Choose a chassis"
        className="pointer-events-auto fixed inset-0 m-auto max-h-[88dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-slate-700 bg-[#0A0D14] p-4 text-slate-100 backdrop:bg-black/70"
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white">Choose Factory Chassis</h2>
            <p className="text-xs text-slate-400">All Phase 1 OE models unlocked Day 1.</p>
          </div>
          <button
            type="button"
            aria-label="Close chassis picker"
            onClick={() => dialog.current?.close()}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-1.5" aria-label="Chassis models">
          {CHASSIS_CATALOG.map((chassis) => {
            const active = chassis.id === selected.id;
            return (
              <button
                key={chassis.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelected(chassis)}
                className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                  active
                    ? 'border-cyan-400 bg-cyan-500/15 text-white'
                    : 'border-slate-800 bg-slate-900/70 text-slate-200 hover:border-slate-600'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: chassis.primaryColorHex }}
                    />
                    <span className="truncate">{chassis.name}</span>
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-400">
                    {chassis.defaultDrivetrain} · {propulsionLabel(chassis.propulsion)} ·{' '}
                    {chassis.baseMassKg} kg
                  </div>
                </div>
                <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-cyan-300">
                  OE
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="min-h-[44px] rounded-lg border border-slate-700 px-4 text-xs font-semibold text-slate-300"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => handleSelect(selected)}
            className="min-h-[44px] rounded-lg bg-cyan-400 px-4 text-xs font-black uppercase tracking-wider text-slate-950 hover:bg-cyan-300"
          >
            Load OE Spec
          </button>
        </div>
      </dialog>
    </>
  );
}
