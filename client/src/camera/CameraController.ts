import { ArcRotateCamera, Ray, Scene, Vector3 } from "@babylonjs/core";

export interface CameraControllerOptions {
  defaultRadius?: number;
  minRadius?: number;
  maxRadius?: number;
  followLerp?: number;
  targetOffsetY?: number;
  sampleGroundY?: (x: number, z: number) => number;
}

/**
 * Authentic Silkroad Online third-person camera controller.
 * Features smooth behind-the-character follow, mouse orbit, vertical pitch limits,
 * scroll zoom, and terrain/building collision prevention without per-frame allocations.
 */
export class CameraController {
  public readonly camera: ArcRotateCamera;
  private followEnabled = false;
  private desiredRadius: number;
  private readonly minRadius: number;
  private readonly maxRadius: number;
  private readonly followLerp: number;
  private readonly targetOffsetY: number;
  private readonly sampleGroundY?: (x: number, z: number) => number;

  // Pre-allocated scratch objects to avoid per-frame GC pressure
  private readonly desiredTarget = new Vector3();
  private readonly nextTarget = new Vector3();
  private readonly collisionRay = new Ray(Vector3.Zero(), Vector3.Forward(), 100);
  private readonly rayDir = new Vector3();
  private shakeTime = 0;
  private shakeIntensity = 0;
  private lastCollisionCheckMs = 0;

  constructor(scene: Scene, canvas: HTMLCanvasElement, options: CameraControllerOptions = {}) {
    this.desiredRadius = options.defaultRadius ?? 62;
    this.minRadius = options.minRadius ?? 18;
    this.maxRadius = options.maxRadius ?? 1800;
    this.followLerp = options.followLerp ?? 0.18;
    this.targetOffsetY = options.targetOffsetY ?? 11;
    this.sampleGroundY = options.sampleGroundY;

    this.camera = new ArcRotateCamera(
      "mainCamera",
      -Math.PI / 2,
      Math.PI / 2.75,
      this.desiredRadius,
      new Vector3(960, 40, 960),
      scene
    );
    this.camera.attachControl(canvas, true);
    this.camera.minZ = 1;
    this.camera.maxZ = 18000;
    this.camera.wheelDeltaPercentage = 0.03;
    this.camera.inertia = 0.65;
    this.camera.angularSensibilityX = 550;
    this.camera.angularSensibilityY = 550;
    this.camera.lowerRadiusLimit = this.minRadius;
    this.camera.upperRadiusLimit = this.maxRadius;
    this.camera.lowerBetaLimit = 0.32;
    this.camera.upperBetaLimit = Math.PI / 2.08;
    this.camera.panningSensibility = 0; // Disable right-click panning like original SRO
  }

  public setFollowEnabled(enabled: boolean): void {
    this.followEnabled = enabled;
  }

  public isFollowEnabled(): boolean {
    return this.followEnabled;
  }

  public setGameplayZoomLimits(gameplay: boolean): void {
    this.camera.lowerRadiusLimit = this.minRadius;
    this.camera.upperRadiusLimit = gameplay ? 220 : this.maxRadius;
    if (gameplay && this.camera.radius > 220) {
      this.desiredRadius = 62;
      this.camera.radius = 62;
    }
  }

  public snapBehindCharacter(charPos: Vector3, charYaw: number, radius = 62): void {
    this.followEnabled = true;
    this.desiredRadius = radius;
    this.camera.radius = radius;
    // ArcRotateCamera alpha is angle from +X; behind character facing sin(yaw), cos(yaw)
    this.camera.alpha = -charYaw - Math.PI / 2;
    this.camera.beta = Math.PI / 2.7;
    this.desiredTarget.set(charPos.x, charPos.y + this.targetOffsetY, charPos.z);
    this.camera.setTarget(this.desiredTarget);
  }

  public focusPoint(target: Vector3, radius: number, alpha?: number, beta?: number): void {
    if (alpha !== undefined) this.camera.alpha = alpha;
    if (beta !== undefined) this.camera.beta = beta;
    this.desiredRadius = radius;
    this.camera.radius = radius;
    this.camera.setTarget(target.clone());
  }

  public triggerCombatShake(intensity = 0.45, durationSec = 0.14): void {
    this.shakeIntensity = intensity;
    this.shakeTime = durationSec;
  }

  public update(dt: number, charPos: Vector3, scene: Scene, isLoggedIn: boolean): void {
    if (!isLoggedIn) {
      this.camera.alpha += dt * 0.08;
      return;
    }

    if (this.followEnabled) {
      this.desiredTarget.set(charPos.x, charPos.y + this.targetOffsetY, charPos.z);
      if (this.shakeTime > 0) {
        this.shakeTime = Math.max(0, this.shakeTime - dt);
        const s = (this.shakeTime / 0.14) * this.shakeIntensity;
        this.desiredTarget.x += (Math.random() - 0.5) * s;
        this.desiredTarget.y += (Math.random() - 0.5) * s * 0.6;
      }
      const alpha = 1 - Math.pow(1 - this.followLerp, Math.max(1, dt * 60));
      Vector3.LerpToRef(this.camera.target, this.desiredTarget, alpha, this.nextTarget);
      this.camera.setTarget(this.nextTarget);
    }

    // Track user's zoom preference when not blocked
    this.desiredRadius = this.camera.radius;

    // Prevent camera from clipping below terrain or inside nearby buildings
    const camPos = this.camera.position;
    if (this.sampleGroundY) {
      const groundAtCam = this.sampleGroundY(camPos.x, camPos.z);
      const minCamY = Math.max(groundAtCam, -33.0) + 2.5;
      if (camPos.y < minCamY) {
        // Pull beta slightly up to keep camera above ground
        const dy = minCamY - this.camera.target.y;
        const dist = Math.max(this.minRadius, this.camera.radius);
        const maxAllowedBeta = Math.acos(Math.max(-0.95, Math.min(0.95, dy / dist)));
        if (this.camera.beta > maxAllowedBeta) {
          this.camera.beta = Math.max(this.camera.lowerBetaLimit ?? 0.32, maxAllowedBeta);
        }
      }
    }

    // Raycast from target toward camera against solid building meshes (throttled to ~20Hz)
    const nowMs = performance.now();
    if (this.followEnabled && this.desiredRadius < 250 && nowMs - this.lastCollisionCheckMs >= 50) {
      this.lastCollisionCheckMs = nowMs;
      this.rayDir.copyFrom(camPos).subtractInPlace(this.camera.target);
      const dist = this.rayDir.length();
      if (dist > 2) {
        this.rayDir.scaleInPlace(1 / dist);
        this.collisionRay.origin.copyFrom(this.camera.target);
        this.collisionRay.direction.copyFrom(this.rayDir);
        this.collisionRay.length = dist;
        const hit = scene.pickWithRay(
          this.collisionRay,
          (m) => m.isVisible && m.checkCollisions && (m.metadata as { objId?: number } | undefined)?.objId !== 587
        );
        if (hit && hit.hit && hit.distance > this.minRadius && hit.distance < dist - 1.5) {
          this.camera.radius = Math.max(this.minRadius, hit.distance - 1.5);
        }
      }
    }
  }
}
