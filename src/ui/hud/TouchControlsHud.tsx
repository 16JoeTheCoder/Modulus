import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { ControlSettings, TransmissionMode } from '../../contracts/simulation';
import { computeTouchPedalValue, computeTouchSliderSteer } from '../../plugins/input/controlCurves';
import {
  clearAllTouchAxes,
  setTouchBrakeAxis,
  setTouchHandbrakeAxis,
  setTouchSteerAxis,
  setTouchThrottleAxis,
  triggerTouchShift,
} from '../../plugins/input-touch';

interface TouchControlsHudProps {
  visible: boolean;
  isCooked: boolean;
  isCockpitCam: boolean;
  transmissionMode: TransmissionMode;
  controls: ControlSettings;
  steer: number;
  throttle: number;
  brake: number;
  handbrake: number;
}

/**
 * DOM `setPointerCapture` Mobile Landscape Touch Controls (`06_SPEC` §2 & `07_SPEC` §4).
 * - Zero viewport-% canvas touch zones.
 * - `>=740px` (`844x390`): `96x84px` Split L/R, `76x92px` BRK / `84x112px` GAS (`>=125px` side clearance).
 * - `<740px` (`667x375`): `84x78px` Split L/R, `72x88px` BRK / `80x108px` GAS (`>=55px` side clearance).
 * - Brake `0.35 -> 1.0` over `48px` slide-up; Gas `0.55 -> 1.0` over `48px` slide-up.
 * - Analog Slider (`±72px` drag) + `flipLayout` side swap.
 * - Hides Shift pads when `transmissionMode === 'auto'`.
 * - Fades held touch pads to `35%` opacity in Cockpit Cam.
 * - Auto-hides completely on `isCooked`.
 */
export function TouchControlsHud({
  visible,
  isCooked,
  isCockpitCam,
  transmissionMode,
  controls,
  steer,
  throttle,
  brake,
  handbrake,
}: TouchControlsHudProps) {
  const [compact, setCompact] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 740 : false
  );
  const [heldPads, setHeldPads] = useState({
    left: false,
    right: false,
    slider: false,
    brake: false,
    gas: false,
    hb: false,
  });

  const leftPointers = useRef(new Set<number>());
  const rightPointers = useRef(new Set<number>());
  const sliderRef = useRef<{ pointerId: number; anchorX: number } | null>(null);
  const brakeRef = useRef<{ pointerId: number; anchorY: number } | null>(null);
  const gasRef = useRef<{ pointerId: number; anchorY: number } | null>(null);
  const hbRef = useRef<number | null>(null);

  useEffect(() => {
    const onResize = () => setCompact(window.innerWidth < 740);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!visible || isCooked) {
      leftPointers.current.clear();
      rightPointers.current.clear();
      sliderRef.current = null;
      brakeRef.current = null;
      gasRef.current = null;
      hbRef.current = null;
      clearAllTouchAxes();
      setHeldPads({
        left: false,
        right: false,
        slider: false,
        brake: false,
        gas: false,
        hb: false,
      });
    }
  }, [visible, isCooked]);

  if (!visible || isCooked) return null;

  const scale = Math.max(0.8, Math.min(1.15, controls.buttonScale));
  const baseOpacity = Math.max(0.35, Math.min(0.9, controls.controlOpacity));
  const padOpacity = (isHeld: boolean) => (isCockpitCam && isHeld ? 0.35 : baseOpacity);

  // Exact locked responsive pixel geometry (`06_SPEC` §2)
  const splitW = Math.round((compact ? 84 : 96) * scale);
  const splitH = Math.round((compact ? 78 : 84) * scale);
  const brkW = Math.round((compact ? 72 : 76) * scale);
  const brkH = Math.round((compact ? 88 : 92) * scale);
  const gasW = Math.round((compact ? 80 : 84) * scale);
  const gasH = Math.round((compact ? 108 : 112) * scale);

  const recomputeSplitSteer = () => {
    const l = leftPointers.current.size > 0 ? 1 : 0;
    const r = rightPointers.current.size > 0 ? 1 : 0;
    setTouchSteerAxis(l - r);
    setHeldPads((p) => ({ ...p, left: l > 0, right: r > 0 }));
  };

  const steerPct = ((1 - steer) * 0.5) * 100;

  const steeringCluster =
    controls.touchLayout === 'slider' ? (
      <div
        data-testid="touch-steer-slider"
        role="slider"
        aria-label="Steering slider"
        aria-valuemin={-100}
        aria-valuemax={100}
        aria-valuenow={Math.round(-steer * 100)}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          sliderRef.current = { pointerId: e.pointerId, anchorX: e.clientX };
          setHeldPads((p) => ({ ...p, slider: true }));
          setTouchSteerAxis(0);
        }}
        onPointerMove={(e) => {
          if (sliderRef.current?.pointerId !== e.pointerId) return;
          e.preventDefault();
          const deltaX = e.clientX - sliderRef.current.anchorX;
          setTouchSteerAxis(computeTouchSliderSteer(deltaX, 72));
        }}
        onPointerUp={(e) => {
          if (sliderRef.current?.pointerId !== e.pointerId) return;
          sliderRef.current = null;
          setTouchSteerAxis(0);
          setHeldPads((p) => ({ ...p, slider: false }));
        }}
        onPointerCancel={() => {
          sliderRef.current = null;
          setTouchSteerAxis(0);
          setHeldPads((p) => ({ ...p, slider: false }));
        }}
        onLostPointerCapture={() => {
          sliderRef.current = null;
          setTouchSteerAxis(0);
          setHeldPads((p) => ({ ...p, slider: false }));
        }}
        className="pointer-events-auto relative flex touch-none flex-col justify-center rounded-2xl border border-cyan-400/50 bg-[#0A0C10]/80 px-2.5 select-none"
        style={{
          width: compact ? 156 : 176,
          height: splitH,
          opacity: padOpacity(heldPads.slider),
        }}
      >
        <div className="mb-1 flex items-center justify-between font-mono text-[9px] font-bold uppercase text-cyan-300">
          <span>◀ L</span>
          <span>STEER</span>
          <span>R ▶</span>
        </div>
        <div className="relative h-8 w-full rounded-xl border border-slate-700 bg-slate-900/80">
          <div className="absolute inset-y-1 left-1/2 w-0.5 -translate-x-1/2 bg-slate-600" />
          <div
            className="absolute top-1 bottom-1 w-7 -translate-x-1/2 rounded-lg bg-cyan-400 shadow-[0_0_12px_rgba(0,240,255,0.6)]"
            style={{ left: `${Math.max(12, Math.min(88, steerPct))}%` }}
          />
        </div>
      </div>
    ) : (
      <div className="pointer-events-auto flex items-end gap-2">
        <button
          type="button"
          data-testid="touch-steer-left"
          aria-label="Steer Left"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            leftPointers.current.add(e.pointerId);
            recomputeSplitSteer();
          }}
          onPointerUp={(e) => {
            leftPointers.current.delete(e.pointerId);
            recomputeSplitSteer();
          }}
          onPointerCancel={(e) => {
            leftPointers.current.delete(e.pointerId);
            recomputeSplitSteer();
          }}
          onLostPointerCapture={(e) => {
            leftPointers.current.delete(e.pointerId);
            recomputeSplitSteer();
          }}
          className={`flex touch-none items-center justify-center rounded-2xl border font-mono text-sm font-black select-none ${
            heldPads.left
              ? 'border-cyan-300 bg-cyan-500/35 text-white'
              : 'border-cyan-400/45 bg-[#0A0C10]/75 text-cyan-200'
          }`}
          style={{
            width: splitW,
            height: splitH,
            opacity: padOpacity(heldPads.left),
          }}
        >
          ◀ L
        </button>

        <button
          type="button"
          data-testid="touch-steer-right"
          aria-label="Steer Right"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            rightPointers.current.add(e.pointerId);
            recomputeSplitSteer();
          }}
          onPointerUp={(e) => {
            rightPointers.current.delete(e.pointerId);
            recomputeSplitSteer();
          }}
          onPointerCancel={(e) => {
            rightPointers.current.delete(e.pointerId);
            recomputeSplitSteer();
          }}
          onLostPointerCapture={(e) => {
            rightPointers.current.delete(e.pointerId);
            recomputeSplitSteer();
          }}
          className={`flex touch-none items-center justify-center rounded-2xl border font-mono text-sm font-black select-none ${
            heldPads.right
              ? 'border-cyan-300 bg-cyan-500/35 text-white'
              : 'border-cyan-400/45 bg-[#0A0C10]/75 text-cyan-200'
          }`}
          style={{
            width: splitW,
            height: splitH,
            opacity: padOpacity(heldPads.right),
          }}
        >
          R ▶
        </button>
      </div>
    );

  const pedalsCluster = (
    <div className="pointer-events-auto flex flex-col items-end gap-1.5">
      {/* Shift Pads: strictly hidden when transmissionMode === 'auto' */}
      {transmissionMode === 'manual' && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="touch-shift-down"
            aria-label="Shift down"
            onPointerDown={(e) => {
              e.preventDefault();
              triggerTouchShift('down');
            }}
            className="flex h-10 w-11 touch-none items-center justify-center rounded-xl border border-slate-600/80 bg-[#0A0C10]/80 text-slate-200 active:border-cyan-400"
            style={{ opacity: baseOpacity }}
          >
            <ArrowDown className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-testid="touch-shift-up"
            aria-label="Shift up"
            onPointerDown={(e) => {
              e.preventDefault();
              triggerTouchShift('up');
            }}
            className="flex h-10 w-11 touch-none items-center justify-center rounded-xl border border-slate-600/80 bg-[#0A0C10]/80 text-slate-200 active:border-cyan-400"
            style={{ opacity: baseOpacity }}
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Handbrake Pad */}
      <button
        type="button"
        data-testid="touch-handbrake"
        aria-label="Handbrake"
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          hbRef.current = e.pointerId;
          setTouchHandbrakeAxis(1);
          setHeldPads((p) => ({ ...p, hb: true }));
        }}
        onPointerUp={(e) => {
          if (hbRef.current !== e.pointerId) return;
          hbRef.current = null;
          setTouchHandbrakeAxis(0);
          setHeldPads((p) => ({ ...p, hb: false }));
        }}
        onPointerCancel={() => {
          hbRef.current = null;
          setTouchHandbrakeAxis(0);
          setHeldPads((p) => ({ ...p, hb: false }));
        }}
        onLostPointerCapture={() => {
          hbRef.current = null;
          setTouchHandbrakeAxis(0);
          setHeldPads((p) => ({ ...p, hb: false }));
        }}
        className={`flex h-10 touch-none items-center justify-center rounded-xl border font-mono text-[10px] font-bold uppercase tracking-wider select-none ${
          handbrake > 0.1
            ? 'border-amber-400 bg-amber-500/35 text-amber-100'
            : 'border-amber-500/40 bg-[#0A0C10]/70 text-amber-300'
        }`}
        style={{
          width: brkW + gasW + 8,
          opacity: padOpacity(heldPads.hb),
        }}
      >
        HB
      </button>

      {/* BRK (0.35->1.0 over 48px) & GAS (0.55->1.0 over 48px) */}
      <div className={`flex items-end gap-2 ${controls.flipLayout ? 'flex-row-reverse' : 'flex-row'}`}>
        <button
          type="button"
          data-testid="touch-brake"
          aria-label="Brake"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            brakeRef.current = { pointerId: e.pointerId, anchorY: e.clientY };
            setTouchBrakeAxis(computeTouchPedalValue(0, 'brake'));
            setHeldPads((p) => ({ ...p, brake: true }));
          }}
          onPointerMove={(e) => {
            if (brakeRef.current?.pointerId !== e.pointerId) return;
            e.preventDefault();
            const slideUp = brakeRef.current.anchorY - e.clientY;
            setTouchBrakeAxis(computeTouchPedalValue(slideUp, 'brake', 48));
          }}
          onPointerUp={(e) => {
            if (brakeRef.current?.pointerId !== e.pointerId) return;
            brakeRef.current = null;
            setTouchBrakeAxis(0);
            setHeldPads((p) => ({ ...p, brake: false }));
          }}
          onPointerCancel={() => {
            brakeRef.current = null;
            setTouchBrakeAxis(0);
            setHeldPads((p) => ({ ...p, brake: false }));
          }}
          onLostPointerCapture={() => {
            brakeRef.current = null;
            setTouchBrakeAxis(0);
            setHeldPads((p) => ({ ...p, brake: false }));
          }}
          className="relative flex touch-none flex-col items-center justify-end overflow-hidden rounded-2xl border border-rose-500/60 bg-[#0A0C10]/75 pb-2 select-none"
          style={{
            width: brkW,
            height: brkH,
            opacity: padOpacity(heldPads.brake),
          }}
        >
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 bg-rose-500/45"
            style={{ height: `${Math.round(brake * 100)}%` }}
          />
          <span className="relative z-10 font-mono text-[11px] font-black uppercase text-rose-200">
            BRK
          </span>
        </button>

        <button
          type="button"
          data-testid="touch-gas"
          aria-label="Gas"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            gasRef.current = { pointerId: e.pointerId, anchorY: e.clientY };
            setTouchThrottleAxis(computeTouchPedalValue(0, 'gas'));
            setHeldPads((p) => ({ ...p, gas: true }));
          }}
          onPointerMove={(e) => {
            if (gasRef.current?.pointerId !== e.pointerId) return;
            e.preventDefault();
            const slideUp = gasRef.current.anchorY - e.clientY;
            setTouchThrottleAxis(computeTouchPedalValue(slideUp, 'gas', 48));
          }}
          onPointerUp={(e) => {
            if (gasRef.current?.pointerId !== e.pointerId) return;
            gasRef.current = null;
            setTouchThrottleAxis(0);
            setHeldPads((p) => ({ ...p, gas: false }));
          }}
          onPointerCancel={() => {
            gasRef.current = null;
            setTouchThrottleAxis(0);
            setHeldPads((p) => ({ ...p, gas: false }));
          }}
          onLostPointerCapture={() => {
            gasRef.current = null;
            setTouchThrottleAxis(0);
            setHeldPads((p) => ({ ...p, gas: false }));
          }}
          className="relative flex touch-none flex-col items-center justify-end overflow-hidden rounded-2xl border border-emerald-400/60 bg-[#0A0C10]/75 pb-2 select-none"
          style={{
            width: gasW,
            height: gasH,
            opacity: padOpacity(heldPads.gas),
          }}
        >
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 bg-emerald-400/45"
            style={{ height: `${Math.round(throttle * 100)}%` }}
          />
          <span className="relative z-10 font-mono text-[11px] font-black uppercase text-emerald-200">
            GAS
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <div
      data-testid="touch-controls-hud"
      className={`pointer-events-none fixed inset-x-0 bottom-0 z-20 flex items-end justify-between ${
        controls.flipLayout ? 'flex-row-reverse' : 'flex-row'
      }`}
      style={{
        paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 8px)',
        paddingLeft: 'max(var(--safe-left), 10px)',
        paddingRight: 'max(var(--safe-right), 10px)',
      }}
    >
      {steeringCluster}
      {pedalsCluster}
    </div>
  );
}
