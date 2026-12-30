import {
  AbstractEngine,
  AbstractMesh,
  Camera,
  Color3,
  Color4,
  Matrix,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  Scene,
  StandardMaterial,
  Texture,
  Vector3,
} from "@babylonjs/core";
import { AnimationController } from "../animation/AnimationController";
import { AudioManager } from "../audio/AudioManager";
import { CameraController } from "../camera/CameraController";
import { CharacterController } from "../player/CharacterController";

export interface CombatTarget {
  name: string;
  level: number;
  root: AbstractMesh;
  anim: AnimationController;
  meshes: Set<AbstractMesh>;
  hp: number;
  maxHp: number;
  alive: boolean;
}

export interface CombatCallbacks {
  onPlayerStatsChanged: (hp: number, maxHp: number, mp: number, maxMp: number, xp: number) => void;
  onTargetChanged: (target: CombatTarget | null) => void;
  onDamageText?: (text: string, kind: "normal" | "crit" | "cold" | "xp") => void;
}

/**
 * Local combat interaction foundation (Phase 1D testing only — not server/multiplayer combat).
 * Handles target selection, indicator ring, attack presentation, VFX burst, hit/die reactions,
 * and floating damage numbers.
 */
export class CombatSystem {
  private readonly scene: Scene;
  private readonly engine: AbstractEngine;
  private readonly camera: Camera;
  private readonly cameraCtrl: CameraController;
  private readonly player: CharacterController;
  private readonly playerAnim: AnimationController;
  private readonly audio: AudioManager;
  private target: CombatTarget;
  private readonly targets: CombatTarget[] = [];
  private readonly callbacks: CombatCallbacks;

  private readonly targetRing: Mesh;
  private readonly floatingLayer: HTMLElement;
  private readonly glowTexUrl: string;

  public playerHp = 11420;
  public readonly playerMaxHp = 12400;
  public playerMp = 6240;
  public readonly playerMaxMp = 8000;
  public playerXp = 44.2;
  private targetSelected = false;

  constructor(
    scene: Scene,
    engine: AbstractEngine,
    cameraCtrl: CameraController,
    player: CharacterController,
    playerAnim: AnimationController,
    audio: AudioManager,
    target: CombatTarget,
    floatingLayer: HTMLElement,
    callbacks: CombatCallbacks
  ) {
    this.scene = scene;
    this.engine = engine;
    this.camera = cameraCtrl.camera;
    this.cameraCtrl = cameraCtrl;
    this.player = player;
    this.playerAnim = playerAnim;
    this.audio = audio;
    this.target = target;
    this.targets.push(target);
    this.floatingLayer = floatingLayer;
    this.callbacks = callbacks;

    this.targetRing = MeshBuilder.CreateTorus(
      "targetSelectRing",
      { diameter: 28, thickness: 1.0, tessellation: 28 },
      scene
    );
    const tRingMat = new StandardMaterial("targetRingMat", scene);
    tRingMat.emissiveColor = new Color3(1.0, 0.25, 0.2);
    tRingMat.disableLighting = true;
    tRingMat.alpha = 0.9;
    this.targetRing.material = tRingMat;
    this.targetRing.isPickable = false;
    this.targetRing.isVisible = false;

    const glowCanvas = document.createElement("canvas");
    glowCanvas.width = 64;
    glowCanvas.height = 64;
    const gctx = glowCanvas.getContext("2d")!;
    const ggrad = gctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    ggrad.addColorStop(0, "rgba(255, 255, 255, 1.0)");
    ggrad.addColorStop(0.35, "rgba(110, 205, 255, 0.85)");
    ggrad.addColorStop(1, "rgba(40, 140, 255, 0.0)");
    gctx.fillStyle = ggrad;
    gctx.fillRect(0, 0, 64, 64);
    this.glowTexUrl = glowCanvas.toDataURL("image/png");

    // Passive MP regeneration for local testing
    setInterval(() => {
      if (this.playerMp < this.playerMaxMp) {
        this.playerMp = Math.min(this.playerMaxMp, this.playerMp + 160);
        this.emitPlayerStats();
      }
    }, 1000);
  }

  public addTarget(t: CombatTarget): void {
    if (!this.targets.includes(t)) {
      this.targets.push(t);
    }
  }

  public isTargetMesh(mesh: AbstractMesh): boolean {
    return this.targets.some((t) => t.meshes.has(mesh));
  }

  public selectTargetByMesh(mesh: AbstractMesh): boolean {
    const found = this.targets.find((t) => t.meshes.has(mesh));
    if (!found || !found.alive) return false;
    this.target = found;
    this.setTargetSelected(true);
    return true;
  }

  public setTargetSelected(selected: boolean): void {
    this.targetSelected = selected && this.target.alive;
    this.targetRing.isVisible = this.targetSelected;
    if (this.targetSelected) {
      this.targetRing.position.set(
        this.target.root.position.x,
        this.target.root.position.y + 0.8,
        this.target.root.position.z
      );
      this.callbacks.onTargetChanged(this.target);
    } else {
      this.callbacks.onTargetChanged(null);
    }
  }

  public useHealthPotion(): boolean {
    if (this.playerHp >= this.playerMaxHp) return false;
    this.playerHp = Math.min(this.playerMaxHp, this.playerHp + 1500);
    this.spawnFloatingText(this.player.root.position.add(new Vector3(0, 20, 0)), "+1,500 HP", "xp");
    this.emitPlayerStats();
    return true;
  }

  public triggerAttack(slotEl?: HTMLElement, skillPower = 1.0): void {
    if (slotEl && slotEl.classList.contains("cooldown")) return;
    const mpCost = Math.round(120 * skillPower);
    if (this.playerMp < mpCost) return;

    this.playerMp = Math.max(0, this.playerMp - mpCost);
    this.emitPlayerStats();

    if (slotEl) {
      slotEl.classList.add("cooldown");
      setTimeout(() => slotEl.classList.remove("cooldown"), 900);
    }

    const inRange =
      this.target.alive && Vector3.Distance(this.player.root.position, this.target.root.position) < 110;
    if (inRange) {
      this.player.faceTowards(this.target.root.position);
      this.setTargetSelected(true);
    }

    this.playerAnim.setState("ATTACK", 1.0, true);
    this.audio.playAttack();
    this.cameraCtrl.triggerCombatShake(inRange ? 0.55 : 0.25, 0.14);

    const fwd = new Vector3(Math.sin(this.player.root.rotation.y), 0, Math.cos(this.player.root.rotation.y));
    const impactPos = inRange
      ? this.target.root.position.add(new Vector3(0, 14, 0))
      : this.player.root.position.add(new Vector3(0, 10, 0)).add(fwd.scale(14));
    this.spawnSkillBurst(impactPos);

    if (inRange) {
      const isCrit = Math.random() < 0.28;
      const dmg = Math.round((1150 + Math.random() * 550) * skillPower * (isCrit ? 1.85 : 1.0));
      this.target.hp = Math.max(0, this.target.hp - dmg);
      this.callbacks.onTargetChanged(this.target);

      const label = isCrit ? `CRIT ${dmg.toLocaleString()}!` : dmg.toLocaleString();
      const kind = isCrit ? "crit" : skillPower > 1.0 ? "cold" : "normal";
      this.spawnFloatingText(this.target.root.position.add(new Vector3(0, 24, 0)), label, kind);
      this.callbacks.onDamageText?.(label, kind);

      setTimeout(() => this.audio.playHit(), 180);

      if (this.target.hp <= 0) {
        this.target.alive = false;
        this.targetRing.isVisible = false;
        this.target.anim.setState("DIE", 1.0, true);
        this.playerXp = Math.min(99.9, this.playerXp + 6.4);
        this.emitPlayerStats();
        this.spawnFloatingText(this.player.root.position.add(new Vector3(0, 22, 0)), "+6.4% XP", "xp");

        setTimeout(() => {
          this.target.hp = this.target.maxHp;
          this.target.alive = true;
          this.target.root.setEnabled(true);
          this.target.anim.setState("IDLE", 1.0, true);
          if (this.targetSelected) {
            this.callbacks.onTargetChanged(this.target);
          }
        }, 4000);
      } else {
        this.target.anim.setState("HIT", 1.0, true);
      }
    }
  }

  private emitPlayerStats(): void {
    this.callbacks.onPlayerStatsChanged(
      this.playerHp,
      this.playerMaxHp,
      this.playerMp,
      this.playerMaxMp,
      this.playerXp
    );
  }

  private spawnSkillBurst(origin: Vector3): void {
    const burst = new ParticleSystem("skillPierceBurst", 90, this.scene);
    burst.particleTexture = new Texture(this.glowTexUrl, this.scene);
    burst.emitter = origin.clone();
    burst.minEmitBox = new Vector3(-3, -2, -3);
    burst.maxEmitBox = new Vector3(3, 2, 3);
    burst.color1 = new Color4(0.85, 0.96, 1.0, 1.0);
    burst.color2 = new Color4(0.25, 0.72, 1.0, 0.9);
    burst.colorDead = new Color4(0.1, 0.45, 1.0, 0.0);
    burst.minSize = 2.4;
    burst.maxSize = 6.2;
    burst.minLifeTime = 0.22;
    burst.maxLifeTime = 0.48;
    burst.manualEmitCount = 55;
    burst.direction1 = new Vector3(-12, 6, -12);
    burst.direction2 = new Vector3(12, 16, 12);
    burst.gravity = new Vector3(0, -10, 0);
    burst.disposeOnStop = true;
    burst.start();
    setTimeout(() => burst.stop(), 380);
  }

  private spawnFloatingText(worldPos: Vector3, text: string, kind: "normal" | "crit" | "cold" | "xp"): void {
    const proj = Vector3.Project(
      worldPos,
      Matrix.Identity(),
      this.scene.getTransformMatrix(),
      this.camera.viewport.toGlobal(this.engine.getRenderWidth(), this.engine.getRenderHeight())
    );
    const el = document.createElement("div");
    el.className = `dmg-pop ${kind}`;
    el.textContent = text;
    el.style.left = `${proj.x}px`;
    el.style.top = `${proj.y}px`;
    this.floatingLayer.appendChild(el);
    setTimeout(() => el.remove(), 1150);
  }
}
