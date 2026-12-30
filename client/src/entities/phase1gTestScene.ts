import {
  AbstractEngine,
  Scene,
  SceneInstrumentation,
  SceneLoader,
  Vector3,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";
import { AnimationController, type AnimationState } from "../animation/AnimationController";
import { CameraController } from "../camera/CameraController";
import { attachWeaponToBone, CHINESE_SPEAR_ATTACHMENT } from "../equipment/WeaponAttachment";
import { CharacterController } from "../player/CharacterController";
import { CollisionSystem } from "../world/CollisionSystem";
import { JanganWorldLoader, setupJanganAtmosphere } from "../world/JanganWorldLoader";
import { EntityAssetLoader } from "./EntityAssetLoader";
import { MonsterController } from "./MonsterController";
import { NPCController } from "./NPCController";
import { SpawnDataLoader } from "./SpawnDataLoader";

/**
 * Dedicated Phase 1G Validation Scene (?test=phase1g).
 * Loads the Jangan world + Chinaman Warrior + 1 authentic NPC + 3 authentic Monsters
 * at their verified vSRO 1.188 Tab_RefNest coordinates.
 */
export async function runPhase1GTestScene(
  canvas: HTMLCanvasElement,
  engine: AbstractEngine
): Promise<void> {
  document.getElementById("loginScreen")?.classList.add("hidden");
  document.getElementById("hud")?.classList.add("hidden");
  document.getElementById("loadingOverlay")?.classList.add("hidden");

  const scene = new Scene(engine);
  scene.skipPointerMovePicking = true;

  const worldLoader = new JanganWorldLoader();
  const cameraCtrl = new CameraController(scene, canvas, {
    defaultRadius: 68,
    minRadius: 14,
    maxRadius: 3500,
    followLerp: 0.2,
    targetOffsetY: 11,
    sampleGroundY: (x, z) => worldLoader.sampleGroundY(x, z),
  });
  const camera = cameraCtrl.camera;
  const { shadowGen } = setupJanganAtmosphere(scene, camera);

  const instrumentation = new SceneInstrumentation(scene);
  instrumentation.captureFrameTime = false;

  const panel = document.createElement("div");
  panel.id = "phase1gPanel";
  panel.style.cssText =
    "position:fixed;top:12px;left:12px;z-index:9999;max-width:480px;background:rgba(16,14,11,0.92);border:1px solid #c9a252;padding:10px 14px;border-radius:6px;color:#f3e2bc;font-family:Segoe UI,sans-serif;font-size:12px;box-shadow:0 6px 20px rgba(0,0,0,0.65);";
  panel.innerHTML = `
    <div style="font-weight:700;color:#ffd97d;margin-bottom:4px">Phase 1G — Original Jangan NPC &amp; Monsters (?test=phase1g)</div>
    <div id="p1gStatus" style="color:#e0cfa9;margin-bottom:6px">Loading world &amp; sample entities...</div>
    <div id="p1gPerf" style="color:#9ad1ff;margin-bottom:8px">FPS: -- | DC: -- | Meshes: -- | Skel: -- | Anims: --</div>
    <div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px" id="p1gFocusBtns">
      <button data-focus="player" class="sro-btn">Player</button>
      <button data-focus="npc_ch_warehouse_m" class="sro-btn">NPC: Warehouse</button>
      <button data-focus="mob_ch_mangnyang" class="sro-btn">Mob: Mangyang</button>
      <button data-focus="mob_ch_bigeyeghost" class="sro-btn">Mob: BigEyeGhost</button>
      <button data-focus="mob_ch_gyo" class="sro-btn">Mob: Gyo</button>
      <button id="p1gGroupBtn" class="sro-btn">Group Preview (Player + 3 Mobs)</button>
    </div>
    <div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px" id="p1gAnimBtns">
      <button data-anim="IDLE" class="sro-btn">Idle</button>
      <button data-anim="WALK" class="sro-btn">Walk</button>
      <button data-anim="RUN" class="sro-btn">Run</button>
      <button data-anim="ATTACK" class="sro-btn">Attack</button>
      <button data-anim="HIT" class="sro-btn">Hit</button>
      <button data-anim="DIE" class="sro-btn">Die</button>
      <button id="p1gRespawnBtn" class="sro-btn">Respawn</button>
    </div>
    <div id="p1gInfo" style="padding:6px 8px;background:rgba(0,0,0,0.35);border:1px solid #59492c;border-radius:4px;font-size:11px;color:#ffe3a3"></div>
  `;
  document.body.appendChild(panel);

  const p1gStatus = document.getElementById("p1gStatus")!;
  const p1gPerf = document.getElementById("p1gPerf")!;
  const p1gInfo = document.getElementById("p1gInfo")!;

  const collision = new CollisionSystem();
  await collision.load("/assets/jangan_collision.json");

  await worldLoader.loadWorld(scene, {
    pickableObjects: false,
    collisionSystem: collision,
    onProgress: (pct, text) => {
      p1gStatus.textContent = `[${pct}%] ${text}`;
    },
  });

  const sampleGroundY = (x: number, z: number): number => worldLoader.sampleGroundY(x, z);

  // Player Chinaman Warrior
  const warriorRes = await SceneLoader.ImportMeshAsync("", "/assets/", "chinaman_warrior.glb", scene);
  const warriorRoot = warriorRes.meshes[0];
  const wy = Math.max(sampleGroundY(960, 960), -33.0);
  warriorRoot.position = new Vector3(960, wy, 960);
  warriorRoot.rotationQuaternion = null;
  warriorRes.meshes.forEach((m) => {
    if (m.getTotalVertices() > 0) shadowGen.addShadowCaster(m, false);
  });
  const warriorAnim = new AnimationController(warriorRes.animationGroups, {
    blendingSpeed: 0.14,
    baseWalkSpeed: 35,
    baseRunSpeed: 75,
  });
  const spearRes = await SceneLoader.ImportMeshAsync("", "/assets/", "ch_spear.glb", scene);
  attachWeaponToBone(spearRes.meshes, warriorRes.transformNodes, CHINESE_SPEAR_ATTACHMENT, shadowGen);

  const playerCtrl = new CharacterController(warriorRoot, warriorAnim, collision, sampleGroundY, {
    walkSpeed: 35,
    runSpeed: 75,
  });
  window.addEventListener("keydown", (e) => playerCtrl.setKeyDown(e.key));
  window.addEventListener("keyup", (e) => playerCtrl.setKeyUp(e.key));
  window.addEventListener("blur", () => playerCtrl.clearInputs());
  warriorAnim.setState("IDLE", 1.0, true);

  // Load verified Phase 1G sample entities
  const spawnLoader = new SpawnDataLoader();
  const manifest = await spawnLoader.load("/assets/jangan_sample_spawns.json");
  const entityLoader = new EntityAssetLoader();

  const npcs: NPCController[] = [];
  const monsters: MonsterController[] = [];
  const entityLookup = new Map<string, { pos: () => Vector3; info: string; ctrl?: MonsterController | NPCController }>();
  entityLookup.set("player", {
    pos: () => warriorRoot.position,
    info: "Chinaman Warrior (Player) | Jangan Plaza (960, 960)",
  });

  for (const rec of manifest.entities) {
    const asset = await entityLoader.loadEntity(scene, rec.glbUrl, shadowGen);
    if (rec.kind === "NPC") {
      const npc = new NPCController(rec, asset, sampleGroundY);
      npcs.push(npc);
      entityLookup.set(rec.key, {
        pos: () => npc.root.position,
        info: `${rec.codename} (ID=${rec.objId}) | Reg (${rec.sourceRegion.X},${rec.sourceRegion.Z}) ${rec.sourceRegion.areaName} | Pos (${npc.root.position.x.toFixed(1)}, ${npc.root.position.y.toFixed(1)}, ${npc.root.position.z.toFixed(1)}) | Clips: ${rec.animations.join(", ")}`,
        ctrl: npc,
      });
    } else {
      const mob = new MonsterController(rec, asset, collision, sampleGroundY);
      monsters.push(mob);
      entityLookup.set(rec.key, {
        pos: () => mob.root.position,
        info: `${rec.codename} (ID=${rec.objId}, Lv.${rec.level}) | Reg (${rec.sourceRegion.X},${rec.sourceRegion.Z}) | Pos (${mob.root.position.x.toFixed(1)}, ${mob.root.position.y.toFixed(1)}, ${mob.root.position.z.toFixed(1)}) | Clips: ${rec.animations.join(", ")}`,
        ctrl: mob,
      });
    }
  }

  let focusedKey = "npc_ch_warehouse_m";
  const focusEntity = (key: string) => {
    const entry = entityLookup.get(key);
    if (!entry) return;
    focusedKey = key;
    const p = entry.pos();
    cameraCtrl.setFollowEnabled(key === "player");
    const alpha = key === "player" ? -Math.PI / 2 : -Math.PI / 2.6;
    const beta = key === "player" ? Math.PI / 2.35 : Math.PI / 2.5;
    cameraCtrl.focusPoint(new Vector3(p.x, p.y + 8, p.z), 42, alpha, beta);
    p1gInfo.textContent = entry.info;
  };
  focusEntity("npc_ch_warehouse_m");

  panel.querySelectorAll<HTMLButtonElement>("[data-focus]").forEach((btn) => {
    btn.addEventListener("click", () => focusEntity(btn.dataset.focus!));
  });

  panel.querySelectorAll<HTMLButtonElement>("[data-anim]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const st = btn.dataset.anim as AnimationState;
      const entry = entityLookup.get(focusedKey);
      if (entry?.ctrl) {
        entry.ctrl.anim.setState(st, 1.0, true);
      }
    });
  });

  document.getElementById("p1gRespawnBtn")?.addEventListener("click", () => {
    const entry = entityLookup.get(focusedKey);
    if (entry?.ctrl && entry.ctrl instanceof MonsterController) {
      entry.ctrl.respawn();
    }
  });

  document.getElementById("p1gGroupBtn")?.addEventListener("click", () => {
    // Move Player and 3 Monsters together onto open Jangan Plaza street (away from Dragon Fountain)
    const baseZ = 955;
    const py = Math.max(sampleGroundY(925, baseZ), -33.0);
    warriorRoot.position.set(925, py, baseZ);
    warriorRoot.rotation.y = 0;

    const offsets = [
      { x: 907, z: baseZ + 24, yaw: Math.PI },
      { x: 925, z: baseZ + 32, yaw: Math.PI },
      { x: 943, z: baseZ + 24, yaw: Math.PI },
    ];
    monsters.forEach((mob, i) => {
      const off = offsets[i % offsets.length];
      const gy = Math.max(sampleGroundY(off.x, off.z), -33.0);
      mob.root.position.set(off.x, gy, off.z);
      mob.root.rotation.y = off.yaw;
      mob.state = "IDLE";
      mob.anim.setState("IDLE", 1.0, true);
    });
    cameraCtrl.setFollowEnabled(false);
    cameraCtrl.focusPoint(new Vector3(925, py + 9, baseZ + 16), 58, -Math.PI / 2, Math.PI / 2.45);
    p1gInfo.textContent = "Group Preview: Chinaman Warrior + Mangyang + BigEyeGhost + Gyo in Jangan Plaza";
  });

  p1gStatus.textContent = `Loaded 1 NPC + ${monsters.length} Monsters (100% authentic vSRO 1.188 spawns)`;

  let perfAccum = 0;
  scene.onBeforeRenderObservable.add(() => {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
    playerCtrl.update(dt, camera, scene, true);
    for (const mob of monsters) {
      mob.update(dt, warriorRoot.position);
    }
    if (focusedKey === "player") {
      cameraCtrl.update(dt, warriorRoot.position, scene, true);
    }
    perfAccum += dt;
    if (perfAccum >= 0.4) {
      perfAccum = 0;
      const fps = engine.getFps().toFixed(0);
      const dc = instrumentation.drawCallsCounter.current;
      const meshes = scene.getActiveMeshes().length;
      const skels = scene.skeletons.length;
      const anims = scene.animationGroups.length;
      p1gPerf.textContent = `FPS: ${fps} | DC: ${dc} | Active Meshes: ${meshes} | Skeletons: ${skels} | Anims: ${anims}`;
    }
  });

  engine.runRenderLoop(() => scene.render());
  window.addEventListener("resize", () => engine.resize());
}
