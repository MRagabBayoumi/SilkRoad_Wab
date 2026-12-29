import { AbstractMesh, ArcRotateCamera, Ray, Scene, Vector3 } from "@babylonjs/core";
import { AnimationController } from "../animation/AnimationController";
import { CollisionSystem } from "../world/CollisionSystem";

export interface CharacterControllerOptions {
  walkSpeed?: number;
  runSpeed?: number;
  accel?: number;
  decel?: number;
  turnSpeed?: number;
  collisionRadius?: number;
  onStep?: (isRunning: boolean) => void;
}

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Authentic Silkroad Online character controller.
 * Supports WASD/Arrow movement relative to camera, click-to-move, Shift walk toggle,
 * smooth acceleration/deceleration, smooth facing rotation, collision sliding,
 * and AnimationController speed synchronization.
 */
export class CharacterController {
  public readonly root: AbstractMesh;
  private readonly anim: AnimationController;
  private readonly collision: CollisionSystem;
  private readonly sampleGroundY: (x: number, z: number) => number;
  private readonly walkSpeed: number;
  private readonly runSpeed: number;
  private readonly accel: number;
  private readonly decel: number;
  private readonly turnSpeed: number;
  private readonly collisionRadius: number;
  private readonly onStep?: (isRunning: boolean) => void;

  private readonly keys = new Set<string>();
  private walkMode = false;
  private currentSpeed = 0;
  private moveTarget: Vector3 | null = null;
  private stepTimer = 0;

  // Scratch vectors/rays to avoid per-frame allocations
  private readonly moveDir = new Vector3();
  private readonly camFwd = new Vector3();
  private readonly camRight = new Vector3();
  private readonly groundRay = new Ray(new Vector3(0, 200, 0), new Vector3(0, -1, 0), 400);

  constructor(
    root: AbstractMesh,
    anim: AnimationController,
    collision: CollisionSystem,
    sampleGroundY: (x: number, z: number) => number,
    options: CharacterControllerOptions = {}
  ) {
    this.root = root;
    this.anim = anim;
    this.collision = collision;
    this.sampleGroundY = sampleGroundY;
    this.walkSpeed = options.walkSpeed ?? 35;
    this.runSpeed = options.runSpeed ?? 75;
    this.accel = options.accel ?? 360;
    this.decel = options.decel ?? 480;
    this.turnSpeed = options.turnSpeed ?? 14;
    this.collisionRadius = options.collisionRadius ?? 6.0;
    this.onStep = options.onStep;
  }

  public setKeyDown(key: string): void {
    const k = key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
      this.keys.add(k);
    } else if (k === "shift") {
      this.walkMode = true;
    }
  }

  public setKeyUp(key: string): void {
    const k = key.toLowerCase();
    this.keys.delete(k);
    if (k === "shift") {
      this.walkMode = false;
    }
  }

  public clearInputs(): void {
    this.keys.clear();
    this.walkMode = false;
  }

  public setMoveTarget(target: Vector3 | null): void {
    this.moveTarget = target ? target.clone() : null;
  }

  public getMoveTarget(): Vector3 | null {
    return this.moveTarget;
  }

  public isMoving(): boolean {
    return this.currentSpeed > 1.0;
  }

  public getSpeed(): number {
    return this.currentSpeed;
  }

  public sampleSurfaceY(scene: Scene, x: number, z: number): number {
    const terrainY = this.sampleGroundY(x, z);
    this.groundRay.origin.set(x, 200, z);
    const hit = scene.pickWithRay(
      this.groundRay,
      (m) => (m.metadata as { objId?: number } | undefined)?.objId === 587
    );
    if (hit && hit.hit && hit.pickedPoint) {
      return Math.max(terrainY, hit.pickedPoint.y);
    }
    return terrainY;
  }

  public faceTowards(targetPos: Vector3): void {
    const dx = targetPos.x - this.root.position.x;
    const dz = targetPos.z - this.root.position.z;
    if (dx * dx + dz * dz > 1e-4) {
      this.root.rotation.y = Math.atan2(dx, dz);
    }
  }

  public update(dt: number, camera: ArcRotateCamera, scene: Scene, canMove: boolean): boolean {
    if (!canMove || this.anim.isOneShotLocked()) {
      this.currentSpeed = 0;
      return false;
    }

    this.moveDir.set(0, 0, 0);
    const fwdRay = camera.getForwardRay().direction;
    this.camFwd.set(fwdRay.x, 0, fwdRay.z);
    if (this.camFwd.lengthSquared() > 1e-6) {
      this.camFwd.normalize();
    } else {
      this.camFwd.set(0, 0, 1);
    }
    Vector3.CrossToRef(Vector3.Up(), this.camFwd, this.camRight);
    this.camRight.normalize();

    if (this.keys.has("w") || this.keys.has("arrowup")) this.moveDir.addInPlace(this.camFwd);
    if (this.keys.has("s") || this.keys.has("arrowdown")) this.moveDir.subtractInPlace(this.camFwd);
    if (this.keys.has("d") || this.keys.has("arrowright")) this.moveDir.addInPlace(this.camRight);
    if (this.keys.has("a") || this.keys.has("arrowleft")) this.moveDir.subtractInPlace(this.camRight);

    let hasInput = false;
    if (this.moveDir.lengthSquared() > 0.001) {
      this.moveDir.normalize();
      this.moveTarget = null;
      hasInput = true;
    } else if (this.moveTarget) {
      const dx = this.moveTarget.x - this.root.position.x;
      const dz = this.moveTarget.z - this.root.position.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > 12.25) {
        const invDist = 1 / Math.sqrt(distSq);
        this.moveDir.set(dx * invDist, 0, dz * invDist);
        hasInput = true;
      } else {
        this.moveTarget = null;
      }
    }

    const targetSpeed = hasInput ? (this.walkMode ? this.walkSpeed : this.runSpeed) : 0;
    if (this.currentSpeed < targetSpeed) {
      this.currentSpeed = Math.min(targetSpeed, this.currentSpeed + this.accel * dt);
    } else if (this.currentSpeed > targetSpeed) {
      this.currentSpeed = Math.max(targetSpeed, this.currentSpeed - this.decel * dt);
    }

    if (this.currentSpeed > 0.5 && this.moveDir.lengthSquared() > 0.001) {
      const rawX = this.root.position.x + this.moveDir.x * this.currentSpeed * dt;
      const rawZ = this.root.position.z + this.moveDir.z * this.currentSpeed * dt;
      const solved = this.collision.resolve(rawX, rawZ, this.collisionRadius, this.root.position.y);
      const groundAt = this.sampleSurfaceY(scene, solved.x, solved.z);
      this.root.position.set(solved.x, groundAt, solved.z);

      // Smoothly rotate character toward movement direction
      const desiredYaw = Math.atan2(this.moveDir.x, this.moveDir.z);
      const diff = normalizeAngle(desiredYaw - this.root.rotation.y);
      this.root.rotation.y += diff * Math.min(1, this.turnSpeed * dt);

      this.anim.updateLocomotion(this.currentSpeed);

      // Footstep cadence
      const isRunning = this.currentSpeed > 45;
      const stepInterval = isRunning ? 0.34 : 0.52;
      this.stepTimer += dt;
      if (this.stepTimer >= stepInterval) {
        this.stepTimer = 0;
        this.onStep?.(isRunning);
      }
      return true;
    }

    this.stepTimer = 0;
    this.anim.updateLocomotion(0);
    return false;
  }
}
