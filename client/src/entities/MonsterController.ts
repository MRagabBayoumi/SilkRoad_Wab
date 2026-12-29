import { AbstractMesh, Vector3 } from "@babylonjs/core";
import { AnimationController } from "../animation/AnimationController";
import { CollisionSystem } from "../world/CollisionSystem";
import { LoadedEntityAsset } from "./EntityAssetLoader";
import { isInsideJanganTerrainBounds, SampleSpawnRecord } from "./SpawnDataLoader";

export type MonsterState = "IDLE" | "DETECT" | "CHASE" | "ATTACK" | "HIT" | "DIE" | "RESPAWN";

export interface MonsterControllerOptions {
  detectRadius?: number;
  attackRange?: number;
  moveSpeed?: number;
  attackCooldownSec?: number;
  respawnDelaySec?: number;
}

/**
 * Local browser-side monster behavior prototype (Phase 1G).
 * Isolated from player input and designed to be replaced by authoritative vSRO packets later.
 */
export class MonsterController {
  public readonly record: SampleSpawnRecord;
  public readonly root: AbstractMesh;
  public readonly anim: AnimationController;
  public readonly meshes: Set<AbstractMesh>;
  public readonly spawnPos: Vector3;

  public state: MonsterState = "IDLE";
  public hp: number;
  public readonly maxHp: number;

  private readonly collision: CollisionSystem;
  private readonly sampleGroundY: (x: number, z: number) => number;
  private readonly detectRadiusSq: number;
  private readonly attackRangeSq: number;
  private readonly moveSpeed: number;
  private readonly attackCooldownSec: number;
  private readonly respawnDelaySec: number;

  private attackTimer = 0;
  private deadTimer = 0;
  private readonly deltaVec = new Vector3();

  constructor(
    record: SampleSpawnRecord,
    asset: LoadedEntityAsset,
    collision: CollisionSystem,
    sampleGroundY: (x: number, z: number) => number,
    options: MonsterControllerOptions = {}
  ) {
    this.record = record;
    this.root = asset.root;
    this.meshes = new Set(asset.meshes);
    this.collision = collision;
    this.sampleGroundY = sampleGroundY;

    this.maxHp = record.maxHp || 100;
    this.hp = this.maxHp;

    const det = options.detectRadius ?? 140;
    const atk = options.attackRange ?? 24;
    this.detectRadiusSq = det * det;
    this.attackRangeSq = atk * atk;
    this.moveSpeed = options.moveSpeed ?? 36;
    this.attackCooldownSec = options.attackCooldownSec ?? 1.8;
    this.respawnDelaySec = options.respawnDelaySec ?? 5.0;

    const { x, y, z } = record.worldPos;
    const groundedY = isInsideJanganTerrainBounds(x, z)
      ? Math.max(sampleGroundY(x, z), y)
      : y;

    this.spawnPos = new Vector3(x, groundedY, z);
    this.root.position = this.spawnPos.clone();
    this.root.rotation = new Vector3(0, record.yawRad, 0);

    this.anim = new AnimationController(asset.animationGroups, {
      blendingSpeed: 0.14,
      baseWalkSpeed: 32,
      baseRunSpeed: 64,
      onMissingClip: (st, clip) =>
        console.warn(`[Monster:${record.codename}] Missing clip '${clip}' for state ${st}`),
    });

    if (this.anim.hasClip("IDLE")) {
      this.anim.setState("IDLE", 1.0, true);
    }
  }

  public applyDamage(amount: number): void {
    if (this.state === "DIE") return;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      this.state = "DIE";
      this.deadTimer = 0;
      this.anim.setState("DIE", 1.0, true);
    } else {
      this.state = "HIT";
      this.anim.setState("HIT", 1.0, true);
    }
  }

  public respawn(): void {
    this.hp = this.maxHp;
    this.state = "RESPAWN";
    this.root.position.copyFrom(this.spawnPos);
    this.root.rotation.y = this.record.yawRad;
    this.anim.setState("IDLE", 1.0, true);
    this.state = "IDLE";
  }

  public update(dt: number, playerPos?: Vector3): void {
    if (this.state === "DIE") {
      this.deadTimer += dt;
      if (this.deadTimer >= this.respawnDelaySec) {
        this.respawn();
      }
      return;
    }

    if (this.attackTimer > 0) {
      this.attackTimer = Math.max(0, this.attackTimer - dt);
    }

    if (!playerPos || this.anim.isOneShotLocked()) return;

    this.deltaVec.copyFrom(playerPos).subtractInPlace(this.root.position);
    this.deltaVec.y = 0;
    const distSq = this.deltaVec.lengthSquared();

    if (distSq > this.detectRadiusSq) {
      if (this.state !== "IDLE") {
        this.state = "IDLE";
        this.anim.setState("IDLE", 1.0);
      }
      return;
    }

    // Face player
    const yaw = Math.atan2(this.deltaVec.x, this.deltaVec.z);
    this.root.rotation.y = yaw;

    if (distSq <= this.attackRangeSq) {
      if (this.attackTimer <= 0) {
        this.state = "ATTACK";
        this.attackTimer = this.attackCooldownSec;
        this.anim.setState("ATTACK", 1.0, true);
      } else if (this.state !== "ATTACK") {
        this.state = "DETECT";
        this.anim.setState("IDLE", 1.0);
      }
      return;
    }

    // Chase player within terrain/collision bounds
    this.state = "CHASE";
    const dist = Math.sqrt(distSq);
    const step = (this.moveSpeed * dt) / Math.max(dist, 0.001);
    const nextX = this.root.position.x + this.deltaVec.x * step;
    const nextZ = this.root.position.z + this.deltaVec.z * step;
    const resolved = this.collision.resolve(
      nextX,
      nextZ,
      6.0,
      this.root.position.y
    );
    this.root.position.x = resolved.x;
    this.root.position.z = resolved.z;
    if (isInsideJanganTerrainBounds(resolved.x, resolved.z)) {
      this.root.position.y = Math.max(this.sampleGroundY(resolved.x, resolved.z), this.spawnPos.y);
    }

    if (this.anim.hasClip("RUN")) {
      this.anim.setState("RUN", 1.0);
    } else if (this.anim.hasClip("WALK")) {
      this.anim.setState("WALK", 1.0);
    }
  }

  public dispose(): void {
    this.anim.dispose();
  }
}
