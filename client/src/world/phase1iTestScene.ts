import {
  AbstractEngine,
  Color3,
  MeshBuilder,
  Scene,
  SceneInstrumentation,
  SceneLoader,
  Vector3,
  type LinesMesh,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";
import { AnimationController } from "../animation/AnimationController";
import { CameraController } from "../camera/CameraController";
import { SpawnDataLoader } from "../entities/SpawnDataLoader";
import { attachWeaponToBone, CHINESE_SPEAR_ATTACHMENT } from "../equipment/WeaponAttachment";
import { CharacterController } from "../player/CharacterController";
import { CollisionSystem } from "./CollisionSystem";
import { JanganWorldLoader, setupJanganAtmosphere, type RegionManifestEntry } from "./JanganWorldLoader";

/**
 * Dedicated Phase 1I Validation Scene (?test=phase1i).
 * Verifies 11-region Jangan expansion: per-region terrain continuity, .o2 objects,
 * .nvm collisions, streaming, and original Mangyang/BigEyeGhost/Gyo spawn ground validation.
 */
export async function runPhase1ITestScene(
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
    defaultRadius: 85,
    minRadius: 16,
    maxRadius: 9000,
    followLerp: 0.2,
    targetOffsetY: 11,
    sampleGroundY: (x, z) => worldLoader.sampleGroundY(x, z),
  });
  const camera = cameraCtrl.camera;
  const { shadowGen } = setupJanganAtmosphere(scene, camera);

  const instrumentation = new SceneInstrumentation(scene);
  instrumentation.captureFrameTime = false;

  const panel = document.createElement("div");
  panel.id = "phase1iPanel";
  panel.style.cssText =
    "position:fixed;top:12px;left:12px;z-index:9999;max-width:520px;background:rgba(16,14,11,0.92);border:1px solid #c9a252;padding:10px 14px;border-radius:6px;color:#f3e2bc;font-family:Segoe UI,sans-serif;font-size:12px;box-shadow:0 6px 20px rgba(0,0,0,0.65);";
  panel.innerHTML = `
    <div style="font-weight:700;color:#ffd97d;margin-bottom:4px">Phase 1I — Expanded Jangan World (?test=phase1i)</div>
    <div id="p1iStatus" style="color:#e0cfa9;margin-bottom:4px">Loading 11 regions...</div>
    <div id="p1iCounts" style="color:#9ad1ff;margin-bottom:4px">Regions: -- | Models: -- | Instances: -- | NVM: --</div>
    <div id="p1iPerf" style="color:#a8e6a3;margin-bottom:6px">FPS: -- | Draw Calls: -- | Active Meshes: --</div>
    <div id="p1iRegionInfo" style="padding:5px 8px;margin-bottom:6px;background:rgba(0,0,0,0.4);border:1px solid #59492c;border-radius:4px;font-size:11px;color:#ffe3a3">Region: --</div>
    <div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px" id="p1iWarps">
      <button data-warp="center" class="sro-btn">Central (168,97)</button>
      <button data-warp="mangyang" class="sro-btn">Mangyang (168,96)</button>
      <button data-warp="bigeye" class="sro-btn">BigEyeGhost (170,98)</button>
      <button data-warp="gyo" class="sro-btn">Gyo (168,99)</button>
      <button data-warp="west" class="sro-btn">West (167,97)</button>
      <button data-warp="east" class="sro-btn">East (169,97)</button>
      <button data-warp="sw" class="sro-btn">SW (167,96)</button>
      <button data-warp="se" class="sro-btn">SE (169,96)</button>
      <button data-warp="seam" class="sro-btn">Seam Walk (167,97↔96)</button>
      <button data-warp="wide" class="sro-btn">Wide World View</button>
      <button id="p1iGridBtn" class="sro-btn active">Borders: ON</button>
    </div>
    <div id="p1iSpawns" style="font-size:11px;color:#d6c49e"></div>
  `;
  document.body.appendChild(panel);

  const p1iStatus = document.getElementById("p1iStatus")!;
  const p1iCounts = document.getElementById("p1iCounts")!;
  const p1iPerf = document.getElementById("p1iPerf")!;
  const p1iRegionInfo = document.getElementById("p1iRegionInfo")!;
  const p1iSpawns = document.getElementById("p1iSpawns")!;

  const collision = new CollisionSystem();
  const { regions, stats } = await worldLoader.loadExpandedWorld(
    scene,
    "/assets/regions/regions_manifest.json",
    {
      pickableObjects: false,
      collisionSystem: collision,
      onProgress: (pct, text) => {
        p1iStatus.textContent = `[${pct}%] ${text}`;
      },
    }
  );

  const regionByKey = new Map<string, RegionManifestEntry>();
  const borderLines: LinesMesh[] = [];
  for (const r of regions) {
    regionByKey.set(`${r.rx}_${r.rz}`, r);
    const yTop = 60;
    const pts = [
      new Vector3(r.minX, yTop, r.minZ),
      new Vector3(r.maxX, yTop, r.minZ),
      new Vector3(r.maxX, yTop, r.maxZ),
      new Vector3(r.minX, yTop, r.maxZ),
      new Vector3(r.minX, yTop, r.minZ),
    ];
    const line = MeshBuilder.CreateLines(`border_${r.rx}_${r.rz}`, { points: pts }, scene);
    line.color = new Color3(0.95, 0.78, 0.32);
    line.isPickable = false;
    borderLines.push(line);
  }

  let bordersVisible = true;
  const gridBtn = document.getElementById("p1iGridBtn")!;
  gridBtn.addEventListener("click", () => {
    bordersVisible = !bordersVisible;
    borderLines.forEach((l) => (l.isVisible = bordersVisible));
    gridBtn.textContent = bordersVisible ? "Borders: ON" : "Borders: OFF";
    gridBtn.classList.toggle("active", bordersVisible);
  });

  // Load player Warrior for boundary walking & ground collision test
  const sampleGroundY = (x: number, z: number): number => worldLoader.sampleGroundY(x, z);
  const warriorRes = await SceneLoader.ImportMeshAsync("", "/assets/", "chinaman_warrior.glb", scene);
  const warriorRoot = warriorRes.meshes[0];
  warriorRoot.position = new Vector3(960, Math.max(sampleGroundY(960, 960), -33.0), 960);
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
  warriorAnim.setState("IDLE", 1.0, true);

  const playerCtrl = new CharacterController(warriorRoot, warriorAnim, collision, sampleGroundY, {
    walkSpeed: 35,
    runSpeed: 75,
  });
  window.addEventListener("keydown", (e) => playerCtrl.setKeyDown(e.key));
  window.addEventListener("keyup", (e) => playerCtrl.setKeyUp(e.key));
  window.addEventListener("blur", () => playerCtrl.clearInputs());

  cameraCtrl.snapBehindCharacter(warriorRoot.position, warriorRoot.rotation.y, 85);

  // Validate original Mangyang / BigEyeGhost / Gyo spawn coordinates against expanded terrain
  const spawnLoader = new SpawnDataLoader();
  const spawnManifest = await spawnLoader.load("/assets/jangan_sample_spawns.json");
  const spawnCoords = new Map<string, Vector3>();
  const spawnSummary: string[] = [];
  for (const ent of spawnManifest.entities) {
    if (ent.kind === "MONSTER") {
      const groundY = sampleGroundY(ent.worldPos.x, ent.worldPos.z);
      spawnCoords.set(ent.key, new Vector3(ent.worldPos.x, groundY, ent.worldPos.z));
      const marker = MeshBuilder.CreateCylinder(`spawn_${ent.key}`, { diameter: 14, height: 40, tessellation: 16 }, scene);
      marker.position = new Vector3(ent.worldPos.x, groundY + 20, ent.worldPos.z);
      marker.isPickable = false;
      spawnSummary.push(
        `${ent.displayName} (${ent.sourceRegion.X},${ent.sourceRegion.Z}): world=(${ent.worldPos.x.toFixed(0)}, ${ent.worldPos.z.toFixed(0)}) terrainY=${groundY.toFixed(2)}`
      );
    }
  }
  p1iSpawns.textContent = spawnSummary.join(" | ");

  const warpPlayer = (x: number, z: number, radius = 95) => {
    const isPlaza = Math.abs(x - 1008.3) < 350 && Math.abs(z - 842.0) < 350;
    const y = isPlaza ? Math.max(sampleGroundY(x, z), -33.0) : sampleGroundY(x, z);
    warriorRoot.position.set(x, y, z);
    worldLoader.updateStreaming(x, z);
    cameraCtrl.setGameplayZoomLimits(false);
    cameraCtrl.snapBehindCharacter(warriorRoot.position, warriorRoot.rotation.y, radius);
  };

  document.querySelectorAll<HTMLButtonElement>("[data-warp]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.warp!;
      if (k === "center") warpPlayer(960, 960, 95);
      else if (k === "mangyang") {
        const p = spawnCoords.get("mob_ch_mangnyang");
        if (p) warpPlayer(p.x, p.z, 110);
      } else if (k === "bigeye") {
        const p = spawnCoords.get("mob_ch_bigeyeghost");
        if (p) warpPlayer(p.x, p.z, 110);
      } else if (k === "gyo") {
        const p = spawnCoords.get("mob_ch_gyo");
        if (p) warpPlayer(p.x, p.z, 110);
      } else if (k === "west") warpPlayer(-100, 960, 120);
      else if (k === "east") warpPlayer(2880, 960, 120);
      else if (k === "sw") warpPlayer(-960, -960, 120);
      else if (k === "se") warpPlayer(2880, -960, 120);
      else if (k === "seam") warpPlayer(-200, 20, 95);
      else if (k === "wide") {
        cameraCtrl.setFollowEnabled(false);
        cameraCtrl.setGameplayZoomLimits(false);
        worldLoader.updateStreaming(960, 960);
        cameraCtrl.focusPoint(new Vector3(960, 0, 960), 5400, -Math.PI / 4, Math.PI / 3.2);
      }
    });
  });

  p1iStatus.textContent = `Expanded Jangan Ready (${regions.length}/11 regions, Errors: ${stats.errors.length})`;
  p1iCounts.textContent =
    `Regions: ${stats.terrainRegionsLoaded}/11 | Models: ${stats.loadedModels}/${stats.totalModels} | ` +
    `Instances: ${stats.placedInstances} | NVM Edges: ${collision.getEdgeCount()} | AABBs: ${collision.getBoxCount()}`;

  scene.onBeforeRenderObservable.add(() => {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
    const moved = playerCtrl.update(dt, camera, scene, true);
    if (moved) {
      worldLoader.updateStreaming(warriorRoot.position.x, warriorRoot.position.z);
      cameraCtrl.setFollowEnabled(true);
    }
    cameraCtrl.update(dt, warriorRoot.position, scene, true);

    const rx = 168 + Math.floor(warriorRoot.position.x / 1920);
    const rz = 97 + Math.floor(warriorRoot.position.z / 1920);
    const reg = regionByKey.get(`${rx}_${rz}`);
    p1iRegionInfo.textContent =
      `Region (${rx},${rz}) wRegionID=${(rz << 8) | rx} [${reg?.areaName ?? "Outside"}] | ` +
      `Pos (${warriorRoot.position.x.toFixed(1)}, ${warriorRoot.position.y.toFixed(1)}, ${warriorRoot.position.z.toFixed(1)})`;
  });

  setInterval(() => {
    p1iPerf.textContent = `FPS: ${engine.getFps().toFixed(0)} | Draw Calls: ${instrumentation.drawCallsCounter.current} | Active Meshes: ${scene.getActiveMeshes().length}`;
  }, 300);

  engine.runRenderLoop(() => {
    scene.render();
  });
  window.addEventListener("resize", () => engine.resize());
}
