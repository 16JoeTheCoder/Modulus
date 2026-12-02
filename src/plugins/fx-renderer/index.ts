import * as THREE from 'three';
import type {
  CameraPreset,
  IEngineContext,
  IModulusPlugin,
  IVehicleRuntimeState,
} from '../../core/types';
import {
  getCameraPresetSafe,
  getCockpitAnchors,
  readVehicleSnapshot,
} from '../../ui/engineBridge';
import { getPlayerSettings, type MotionPreset } from '../../ui/settingsStore';
import {
  advanceHeadJoltFrame,
  computeChaseCameraParams,
  computeCockpitFovDeg,
  createHeadJoltState,
  HEAD_JOLT_HORIZON_LOCK,
  MOBILE_CAMERA_FAR_MAX_M,
  MOBILE_COCKPIT_EYE_OFFSET_Y,
  MOBILE_COCKPIT_EYE_OFFSET_Z,
  resetHeadJoltState,
  type IHeadJoltState,
} from './headJolt';
import { buildSurfaceFxRig, type ISurfaceFxRig } from './particlesAndSkids';
import {
  buildDualEnvironmentRig,
  isMobileViewport,
  type IDualEnvironmentRig,
} from './studioAndSky';

export {
  advanceHeadJoltFrame,
  computeChaseCameraParams,
  computeCockpitFovDeg,
  createHeadJoltState,
  HEAD_JOLT_C,
  HEAD_JOLT_DT,
  HEAD_JOLT_HORIZON_LOCK,
  HEAD_JOLT_K,
  HEAD_JOLT_OMEGA_N,
  HEAD_JOLT_ZETA,
  MOBILE_CAMERA_FAR_MAX_M,
  MOBILE_COCKPIT_EYE_OFFSET_Y,
  MOBILE_COCKPIT_EYE_OFFSET_Z,
  resetHeadJoltState,
  stepHeadJolt120Hz,
  type IHeadJoltOutput,
  type IHeadJoltState,
  type IHeadJoltStepInput,
} from './headJolt';

const DEG2RAD = Math.PI / 180;

class FxRendererController implements IModulusPlugin {
  public readonly id = 'fx-renderer';
  public readonly version = '2.0.0';
  public readonly priority = 90;

  private ctx: IEngineContext | null = null;
  private envRig: IDualEnvironmentRig | null = null;
  private surfaceFx: ISurfaceFxRig | null = null;
  private unsubs: Array<() => void> = [];

  // Interactive Damped Orbit Camera State
  private orbitYaw = 0.72;
  private orbitPitch = 0.27;
  private orbitDist = 5.4;
  private targetOrbitYaw = 0.72;
  private targetOrbitPitch = 0.27;
  private targetOrbitDist = 5.4;
  private lastInteractMs = 0;

  // Pointer & Pinch Tracking
  private activePointers = new Map<number, { x: number; y: number }>();
  private prevPinchDist: number | null = null;

  // Chase & Cockpit Camera State
  private chaseCamPos = new THREE.Vector3(0, 1.8, -5.0);
  private chaseLookAt = new THREE.Vector3(0, 1.08, 2);
  private smoothedFov = 54;
  private chaseInitialized = false;
  private lastRenderMs = 0;
  private elapsedSec = 0;

  // 120 Hz 3-DOF Head-Jolt Spring-Damper State (`07_SPEC` §1)
  private readonly headJoltState: IHeadJoltState = createHeadJoltState();
  private motionPreset: MotionPreset = getPlayerSettings().motionPreset;
  private gForceMotion = 0.70;
  private impactShakeAmp = 0;
  private impactShakeTime = 0;
  private lastImpactSeq = -1;

  // Reusable scratch math objects (zero per-frame GC)
  private readonly prevPos = new THREE.Vector3();
  private readonly currPos = new THREE.Vector3();
  private readonly interpPos = new THREE.Vector3();
  private readonly prevQuat = new THREE.Quaternion();
  private readonly currQuat = new THREE.Quaternion();
  private readonly interpQuat = new THREE.Quaternion();
  private readonly forwardVec = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly localOffset = new THREE.Vector3();
  private readonly horizonQuat = new THREE.Quaternion();
  private readonly alignUpQuat = new THREE.Quaternion();
  private readonly camBaseQuat = new THREE.Quaternion();
  private readonly headRotEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly headRotQuat = new THREE.Quaternion();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly camLookMat = new THREE.Matrix4();

  // Bound event listeners
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundWheel: (e: WheelEvent) => void;
  private boundSettingsChanged: () => void;

  constructor() {
    this.boundPointerDown = (e) => this.onPointerDown(e);
    this.boundPointerMove = (e) => this.onPointerMove(e);
    this.boundPointerUp = (e) => this.onPointerUp(e);
    this.boundWheel = (e) => this.onWheel(e);
    this.boundSettingsChanged = () => {
      this.motionPreset = getPlayerSettings().motionPreset;
      this.syncControlSettings();
    };
  }

  private syncControlSettings(): void {
    const cs = this.ctx?.getControlSettings?.();
    if (cs && typeof cs.gForceMotion === 'number' && Number.isFinite(cs.gForceMotion)) {
      this.gForceMotion = Math.max(0, Math.min(1, cs.gForceMotion));
    }
  }

  public init(ctx: IEngineContext): void {
    this.ctx = ctx;
    this.lastRenderMs = performance.now();
    this.lastInteractMs = this.lastRenderMs;
    this.syncControlSettings();

    this.envRig = buildDualEnvironmentRig(ctx.scene, ctx.getActiveTrack());
    this.surfaceFx = buildSurfaceFxRig(ctx.scene);
    this.applyVisualMode();

    const canvas = ctx.canvas;
    if (canvas) {
      canvas.addEventListener('pointerdown', this.boundPointerDown, { passive: true });
      window.addEventListener('pointermove', this.boundPointerMove, { passive: true });
      window.addEventListener('pointerup', this.boundPointerUp, { passive: true });
      window.addEventListener('pointercancel', this.boundPointerUp, { passive: true });
      canvas.addEventListener('wheel', this.boundWheel, { passive: false });
    }
    window.addEventListener('modulus:settings-changed', this.boundSettingsChanged);

    this.unsubs.push(
      ctx.events.on('mode:changed', () => {
        resetHeadJoltState(this.headJoltState);
        this.impactShakeAmp = 0;
        this.applyVisualMode();
        this.surfaceFx?.clear();
        this.chaseInitialized = false;
      }),
      ctx.events.on('track:selected', ({ schema }) => {
        if (this.envRig && this.ctx) {
          this.envRig.updateTrackTheme(schema, this.ctx.scene, this.ctx.getVisualMode());
          if (this.ctx.getVisualMode() === 'track') {
            const rawFar = this.envRig.getRecommendedCameraFar(schema);
            this.ctx.camera.far = isMobileViewport()
              ? Math.min(rawFar, MOBILE_CAMERA_FAR_MAX_M)
              : rawFar;
            this.ctx.camera.updateProjectionMatrix();
          }
        }
        this.surfaceFx?.clear();
        this.chaseInitialized = false;
      }),
      ctx.events.on('vehicle:reset', () => {
        resetHeadJoltState(this.headJoltState);
        this.impactShakeAmp = 0;
        this.surfaceFx?.clear();
        this.chaseInitialized = false;
      }),
      ctx.events.on('controls:changed', ({ settings }) => {
        if (typeof settings.gForceMotion === 'number' && Number.isFinite(settings.gForceMotion)) {
          this.gForceMotion = Math.max(0, Math.min(1, settings.gForceMotion));
        }
      }),
      ctx.events.on('camera:preset', ({ preset }) => {
        this.onCameraPresetChanged(preset);
      })
    );
  }

  private isOrbitInteractive(): boolean {
    if (!this.ctx) return false;
    return this.ctx.getVisualMode() === 'lab' || this.ctx.getCameraPreset() === 'orbit';
  }

  private onCameraPresetChanged(preset: CameraPreset): void {
    if (preset === 'chase') {
      this.chaseInitialized = false;
    } else if (preset === 'orbit') {
      this.targetOrbitDist = 6.2;
      this.targetOrbitPitch = 0.34;
    } else if (preset === 'cockpit') {
      resetHeadJoltState(this.headJoltState);
    }
  }

  private onPointerDown(e: PointerEvent): void {
    if (!this.isOrbitInteractive()) return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.lastInteractMs = performance.now();
    if (this.activePointers.size === 2) {
      this.prevPinchDist = this.getTwoPointerDistance();
    }
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.activePointers.has(e.pointerId)) return;
    const prev = this.activePointers.get(e.pointerId)!;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;
    this.lastInteractMs = performance.now();

    if (!this.isOrbitInteractive()) return;

    if (this.activePointers.size === 1) {
      this.targetOrbitYaw -= dx * 0.0068;
      this.targetOrbitPitch = Math.max(0.08, Math.min(1.36, this.targetOrbitPitch + dy * 0.0058));
    } else if (this.activePointers.size === 2) {
      const dist = this.getTwoPointerDistance();
      if (this.prevPinchDist !== null && dist > 0) {
        const delta = this.prevPinchDist - dist;
        this.targetOrbitDist = Math.max(3.1, Math.min(12.5, this.targetOrbitDist + delta * 0.015));
      }
      this.prevPinchDist = dist;
    }
  }

  private onPointerUp(e: PointerEvent): void {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.prevPinchDist = null;
    }
  }

  private onWheel(e: WheelEvent): void {
    if (!this.isOrbitInteractive()) return;
    e.preventDefault();
    this.lastInteractMs = performance.now();
    this.targetOrbitDist = Math.max(
      3.1,
      Math.min(12.5, this.targetOrbitDist + e.deltaY * 0.0038)
    );
  }

  private getTwoPointerDistance(): number {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  private applyVisualMode(): void {
    if (!this.ctx || !this.envRig) return;
    const mode = this.ctx.getVisualMode();
    const mobile = isMobileViewport();
    this.envRig.setMode(mode, this.ctx.scene, this.ctx.getActiveTrack());
    if (this.surfaceFx) {
      this.surfaceFx.group.visible = mode === 'track';
    }
    if (mode === 'lab') {
      this.targetOrbitDist = 5.4;
      this.targetOrbitPitch = 0.27;
      this.smoothedFov = 46;
      this.ctx.camera.fov = 46;
      this.ctx.camera.far = mobile ? Math.min(1800, MOBILE_CAMERA_FAR_MAX_M) : 2400;
      this.ctx.camera.updateProjectionMatrix();
    } else {
      const rawFar = this.envRig.getRecommendedCameraFar(this.ctx.getActiveTrack());
      this.ctx.camera.far = mobile ? Math.min(rawFar, MOBILE_CAMERA_FAR_MAX_M) : rawFar;
      const preset = getCameraPresetSafe(this.ctx);
      const initialFov =
        preset === 'cockpit'
          ? computeCockpitFovDeg(0, this.ctx.camera.aspect, mobile)
          : computeChaseCameraParams(0, this.ctx.camera.aspect, this.motionPreset === 'reduced').vFovDeg;
      this.smoothedFov = initialFov;
      this.ctx.camera.fov = initialFov;
      this.ctx.camera.updateProjectionMatrix();
    }
  }

  public onRender(alpha: number, state: IVehicleRuntimeState): void {
    if (!this.ctx || !this.envRig) return;

    const nowMs = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastRenderMs) / 1000));
    this.lastRenderMs = nowMs;
    this.elapsedSec += dt;

    const mode = this.ctx.getVisualMode();
    const cam = this.ctx.camera;
    const damp = 1 - Math.exp(-dt * 9.5);
    const mobile = isMobileViewport();

    if (mode === 'lab') {
      if (this.activePointers.size === 0 && nowMs - this.lastInteractMs > 3800) {
        this.targetOrbitYaw += dt * 0.11;
      }

      this.orbitYaw += (this.targetOrbitYaw - this.orbitYaw) * damp;
      this.orbitPitch += (this.targetOrbitPitch - this.orbitPitch) * damp;
      this.orbitDist += (this.targetOrbitDist - this.orbitDist) * damp;

      const cosP = Math.cos(this.orbitPitch);
      const focusY = 0.56;
      cam.position.set(
        Math.sin(this.orbitYaw) * cosP * this.orbitDist,
        focusY + Math.sin(this.orbitPitch) * this.orbitDist,
        Math.cos(this.orbitYaw) * cosP * this.orbitDist
      );
      cam.up.set(0, 1, 0);
      cam.lookAt(0, focusY, 0);

      if (Math.abs(cam.fov - 46) > 0.05) {
        cam.fov += (46 - cam.fov) * damp;
        cam.updateProjectionMatrix();
      }
      return;
    }

    // === TRACK MODE ===
    if (mobile && cam.far > MOBILE_CAMERA_FAR_MAX_M) {
      cam.far = MOBILE_CAMERA_FAR_MAX_M;
      cam.updateProjectionMatrix();
    }

    this.prevPos.set(state.prevPosition.x, state.prevPosition.y, state.prevPosition.z);
    this.currPos.set(state.position.x, state.position.y, state.position.z);
    this.interpPos.lerpVectors(this.prevPos, this.currPos, alpha);

    this.prevQuat.set(
      state.prevRotation.x,
      state.prevRotation.y,
      state.prevRotation.z,
      state.prevRotation.w
    );
    this.currQuat.set(state.rotation.x, state.rotation.y, state.rotation.z, state.rotation.w);
    this.interpQuat.slerpQuaternions(this.prevQuat, this.currQuat, alpha);

    // Local basis: +Z forward, +Y up, -X right (+X left)
    this.forwardVec.set(0, 0, 1).applyQuaternion(this.interpQuat).normalize();
    this.upVec.set(0, 1, 0).applyQuaternion(this.interpQuat).normalize();
    this.rightVec.set(-1, 0, 0).applyQuaternion(this.interpQuat).normalize();

    const preset = getCameraPresetSafe(this.ctx);
    const snap = readVehicleSnapshot(this.ctx);
    const anchors = getCockpitAnchors(this.ctx.getCompiledVehicle());
    const reducedMotion = this.motionPreset === 'reduced';
    const effectiveGForceMotion = reducedMotion ? 0 : this.gForceMotion;

    // Impact micro-shake (strictly scaled by gForceMotion; 0 in Reduced Motion)
    if (snap.lastImpact && snap.lastImpact.seq !== this.lastImpactSeq) {
      this.lastImpactSeq = snap.lastImpact.seq;
      this.impactShakeAmp =
        Math.min(0.035, snap.lastImpact.intensity01 * 0.03) * effectiveGForceMotion;
      this.impactShakeTime = 0;
    }
    if (this.impactShakeAmp > 0.0003) {
      this.impactShakeTime += dt;
      this.impactShakeAmp *= Math.exp(-dt * 12.0);
    } else {
      this.impactShakeAmp = 0;
    }

    if (preset === 'cockpit') {
      const eye = anchors.cockpitEyeLocal;
      const speedKph = snap.speedMs * 3.6;

      // 120 Hz 3-DOF Head-Jolt Spring-Damper (`07_SPEC` §1)
      const jolt = advanceHeadJoltFrame(
        this.headJoltState,
        {
          lateralG: snap.lateralG,
          verticalG: snap.verticalG,
          longitudinalG: snap.longitudinalG,
          speedKph,
          isShifting: snap.isShifting,
          shiftDirection: snap.shiftDirection,
          shiftDurationS: snap.activeShiftDurationS || 0.18,
          gForceMotion: effectiveGForceMotion,
          isMobile: mobile,
        },
        dt
      );

      const shakeX = Math.sin(this.impactShakeTime * 68) * this.impactShakeAmp;
      const shakeY = Math.cos(this.impactShakeTime * 82) * this.impactShakeAmp * 0.7;

      // Mobile Cockpit high-eyeline offset (+0.08m Y, +0.10m Z for 62/38 split, `07_SPEC` §4B)
      const mobileEyeY = mobile ? MOBILE_COCKPIT_EYE_OFFSET_Y : 0;
      const mobileEyeZ = mobile ? MOBILE_COCKPIT_EYE_OFFSET_Z : 0;

      // Eye-local (+X Left, +Y Up, +Z Forward) transformed by interpolated chassis quaternion
      this.localOffset
        .set(
          eye.x + jolt.offsetX + shakeX,
          eye.y + mobileEyeY + jolt.offsetY + shakeY,
          eye.z + mobileEyeZ + jolt.offsetZ
        )
        .applyQuaternion(this.interpQuat)
        .add(this.interpPos);
      cam.position.copy(this.localOffset);

      // Straight-ahead sightline over hood (NO Look-to-Apex yaw panning — explicitly cut in `07_SPEC` §1)
      this.desiredLook
        .set(eye.x, eye.y + mobileEyeY - (mobile ? 0.12 : 0.14), eye.z + mobileEyeZ + 24.0)
        .applyQuaternion(this.interpQuat)
        .add(this.interpPos);

      // Build base camera orientation looking forward with chassis up, then slerp 60% toward world-up horizon
      this.camLookMat.lookAt(cam.position, this.desiredLook, this.upVec);
      this.camBaseQuat.setFromRotationMatrix(this.camLookMat);

      this.alignUpQuat.setFromUnitVectors(this.upVec, this.worldUp);
      this.horizonQuat.multiplyQuaternions(this.alignUpQuat, this.camBaseQuat);
      this.camBaseQuat.slerp(this.horizonQuat, HEAD_JOLT_HORIZON_LOCK);

      // Apply clamped head pitch (+pitchDeg = nose down) & roll (-rollDeg = left-ear down)
      // In Three.js camera local space (-Z forward, +X right, +Y up):
      // Negative rotateX pitches nose down; positive rotateZ rolls left-ear down.
      this.headRotEuler.set(-jolt.pitchDeg * DEG2RAD, 0, -jolt.rollDeg * DEG2RAD, 'YXZ');
      this.headRotQuat.setFromEuler(this.headRotEuler);
      cam.quaternion.multiplyQuaternions(this.camBaseQuat, this.headRotQuat);

      // Strictly +5° max speed FOV (`58°->63°` desktop; `46°->51°` 20:9 mobile)
      const targetFov = computeCockpitFovDeg(speedKph, cam.aspect, mobile);
      this.smoothedFov += (targetFov - this.smoothedFov) * damp;
      cam.fov = this.smoothedFov;
      cam.updateProjectionMatrix();
    } else if (preset === 'hood') {
      const hood = anchors.hoodCamLocal;
      this.localOffset
        .set(hood.x, hood.y, hood.z)
        .applyQuaternion(this.interpQuat)
        .add(this.interpPos);
      this.desiredLook
        .set(hood.x, hood.y - 0.18, hood.z + 20.0)
        .applyQuaternion(this.interpQuat)
        .add(this.interpPos);

      cam.position.copy(this.localOffset);
      cam.up.copy(this.upVec).lerp(this.worldUp, HEAD_JOLT_HORIZON_LOCK).normalize();
      cam.lookAt(this.desiredLook);

      const speedNorm = Math.min(1, snap.speedMs / 65);
      const targetFov = 58 + speedNorm * 5;
      this.smoothedFov += (targetFov - this.smoothedFov) * damp;
      cam.fov = this.smoothedFov;
      cam.updateProjectionMatrix();
    } else if (preset === 'orbit') {
      this.orbitYaw += (this.targetOrbitYaw - this.orbitYaw) * damp;
      this.orbitPitch += (this.targetOrbitPitch - this.orbitPitch) * damp;
      this.orbitDist += (this.targetOrbitDist - this.orbitDist) * damp;

      const cosP = Math.cos(this.orbitPitch);
      cam.position.set(
        this.interpPos.x + Math.sin(this.orbitYaw) * cosP * this.orbitDist,
        this.interpPos.y + 0.75 + Math.sin(this.orbitPitch) * this.orbitDist,
        this.interpPos.z + Math.cos(this.orbitYaw) * cosP * this.orbitDist
      );
      cam.up.set(0, 1, 0);
      cam.lookAt(this.interpPos.x, this.interpPos.y + 0.65, this.interpPos.z);

      this.smoothedFov += (54 - this.smoothedFov) * damp;
      cam.fov = this.smoothedFov;
      cam.updateProjectionMatrix();
    } else {
      // === LOCKED CHASE CAM (`06_SPEC` §1) ===
      const chase = computeChaseCameraParams(state.speedKph, cam.aspect, reducedMotion);
      const motionScale = reducedMotion ? 0 : effectiveGForceMotion;
      const latSwing = Math.max(-0.45, Math.min(0.45, state.lateralG * 0.24)) * motionScale;

      // Flatten forward direction gently so crests & banking feel smooth
      const flatFwdX = this.forwardVec.x;
      const flatFwdY = this.forwardVec.y * 0.30;
      const flatFwdZ = this.forwardVec.z;
      const flatLen = Math.hypot(flatFwdX, flatFwdY, flatFwdZ) || 1;

      // High-speed micro-shake >110 km/h (amp = 0.004 * speedNorm^2, disabled in Reduced Motion)
      const microShakeX =
        chase.microShakeAmpM * (Math.sin(this.elapsedSec * 53) + 0.4 * Math.sin(this.elapsedSec * 89));
      const microShakeY =
        chase.microShakeAmpM * (Math.cos(this.elapsedSec * 61) + 0.4 * Math.sin(this.elapsedSec * 97));

      this.desiredPos.set(
        this.interpPos.x - (flatFwdX / flatLen) * chase.followDist + this.rightVec.x * (latSwing + microShakeX),
        this.interpPos.y - (flatFwdY / flatLen) * chase.followDist + chase.followHeight + microShakeY,
        this.interpPos.z - (flatFwdZ / flatLen) * chase.followDist + this.rightVec.z * (latSwing + microShakeX)
      );
      this.desiredLook.set(
        this.interpPos.x + this.forwardVec.x * 4.2,
        this.interpPos.y + chase.lookOffsetY,
        this.interpPos.z + this.forwardVec.z * 4.2
      );

      if (!this.chaseInitialized) {
        this.chaseCamPos.copy(this.desiredPos);
        this.chaseLookAt.copy(this.desiredLook);
        this.chaseInitialized = true;
      } else {
        const posAlpha = 1 - Math.exp(-dt * 12.0);
        const lookAlpha = 1 - Math.exp(-dt * 16.0);
        this.chaseCamPos.lerp(this.desiredPos, posAlpha);
        this.chaseLookAt.lerp(this.desiredLook, lookAlpha);
      }

      cam.position.copy(this.chaseCamPos);
      const rollLean = Math.max(-0.035, Math.min(0.035, state.lateralG * 0.018)) * motionScale;
      cam.up
        .set(this.rightVec.x * rollLean, 1.0, this.rightVec.z * rollLean)
        .normalize();
      cam.lookAt(this.chaseLookAt);

      this.smoothedFov += (chase.vFovDeg - this.smoothedFov) * (1 - Math.exp(-dt * 7.5));
      cam.fov = this.smoothedFov;
      cam.updateProjectionMatrix();
    }

    // Update car-following directional sun shadow frustum & camera-centered sky dome
    this.envRig.updateTrackFollow(this.interpPos, cam.position);

    // Update skidmark ribbons, tire smoke puffs, and exhaust backfire flashes
    this.surfaceFx?.update(
      dt,
      state,
      this.ctx.getInputState(),
      this.ctx.getCompiledVehicle(),
      this.interpPos,
      this.interpQuat
    );
  }

  public dispose(): void {
    for (const unsub of this.unsubs) {
      unsub();
    }
    this.unsubs = [];

    const canvas = this.ctx?.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.boundPointerDown);
      canvas.removeEventListener('wheel', this.boundWheel);
    }
    window.removeEventListener('pointermove', this.boundPointerMove);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerUp);
    window.removeEventListener('modulus:settings-changed', this.boundSettingsChanged);

    if (this.ctx) {
      this.envRig?.dispose(this.ctx.scene);
      this.surfaceFx?.dispose(this.ctx.scene);
    }
    this.envRig = null;
    this.surfaceFx = null;
    this.ctx = null;
  }
}

export const fxRendererPlugin: IModulusPlugin = new FxRendererController();
