import "./style.css";
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DefaultRenderingPipeline,
  DirectionalLight,
  Engine,
  HemisphericLight,
  ImageProcessingConfiguration,
  MeshBuilder,
  Matrix,
  ParticleSystem,
  PointLight,
  Ray,
  Scene,
  SceneInstrumentation,
  SceneLoader,
  ShadowGenerator,
  StandardMaterial,
  PBRMaterial,
  Texture,
  Vector3,
  WebGPUEngine,
  AbstractEngine,
  AbstractMesh,
  PointerEventTypes,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";

type FocusTarget = "terrain" | "warrior" | "stoneghost";

async function createEngine(canvas: HTMLCanvasElement): Promise<{ engine: AbstractEngine; mode: string }> {
  const params = new URLSearchParams(window.location.search);
  if (params.get("webgpu") === "1" && (await WebGPUEngine.IsSupportedAsync)) {
    const webgpu = new WebGPUEngine(canvas, { antialias: true });
    await webgpu.initAsync();
    return { engine: webgpu, mode: "WebGPU" };
  }
  const gl = new Engine(canvas, true, { preserveDrawingBuffer: false, stencil: true });
  return { engine: gl, mode: gl.webGLVersion >= 2 ? "WebGL2" : "WebGL1" };
}

async function main() {
  const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
  const loadingOverlay = document.getElementById("loadingOverlay")!;
  const loadingStatus = document.getElementById("loadingStatus")!;
  const rendererTag = document.getElementById("rendererTag")!;
  const fpsVal = document.getElementById("fpsVal")!;
  const dcVal = document.getElementById("dcVal")!;
  const meshVal = document.getElementById("meshVal")!;
  const loginScreen = document.getElementById("loginScreen")!;
  const hud = document.getElementById("hud")!;
  const connectBtn = document.getElementById("connectBtn") as HTMLButtonElement;
  const logoutBtn = document.getElementById("logoutBtn") as HTMLButtonElement;
  const openServerListBtn = document.getElementById("openServerListBtn") as HTMLButtonElement;
  const closeServerListBtn = document.getElementById("closeServerListBtn") as HTMLButtonElement;
  const serverListModal = document.getElementById("serverListModal")!;
  const loginProgressFill = document.getElementById("loginProgressFill")!;
  const loginStatusText = document.getElementById("loginStatusText")!;
  const bgMusic = document.getElementById("bgMusic") as HTMLAudioElement;
  const loginMuteBtn = document.getElementById("loginMuteBtn") as HTMLButtonElement;
  const hudMuteBtn = document.getElementById("hudMuteBtn") as HTMLButtonElement;

  let isLoggedIn = false;
  let musicMuted = false;
  bgMusic.volume = 0.45;
  const updateMuteBtns = () => {
    const label = musicMuted ? "🔇 Muted" : "🔊 Music";
    loginMuteBtn.textContent = label;
    hudMuteBtn.textContent = label;
  };
  const toggleMusic = () => {
    musicMuted = !musicMuted;
    bgMusic.muted = musicMuted;
    if (!musicMuted && bgMusic.paused) {
      bgMusic.play().catch(() => {});
    }
    updateMuteBtns();
  };
  loginMuteBtn.addEventListener("click", toggleMusic);
  hudMuteBtn.addEventListener("click", toggleMusic);
  openServerListBtn.addEventListener("click", () => serverListModal.classList.remove("hidden"));
  closeServerListBtn.addEventListener("click", () => serverListModal.classList.add("hidden"));
  connectBtn.addEventListener("click", () => {
    isLoggedIn = true;
    loginScreen.classList.add("hidden");
    hud.classList.remove("hidden");
    if (!musicMuted && bgMusic.paused) {
      bgMusic.play().catch(() => {});
    }
  });
  logoutBtn.addEventListener("click", () => {
    isLoggedIn = false;
    hud.classList.add("hidden");
    loginScreen.classList.remove("hidden");
  });

  const setProgress = (pct: number, text: string) => {
    loadingStatus.textContent = text;
    loginStatusText.textContent = text;
    loginProgressFill.style.width = `${Math.max(5, Math.min(100, pct))}%`;
  };

  // Phase 6: Connect to WebSocket Gateway (auto-falls back to local simulation if offline)
  let gwSocket: WebSocket | null = null;
  let gwMode = "SIMULATION";
  try {
    gwSocket = new WebSocket("ws://127.0.0.1:8090/ws");
    gwSocket.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.type === "welcome") {
          gwMode = msg.mode;
          const srvEl = document.getElementById("selectedServer");
          if (srvEl) {
            srvEl.textContent = msg.gatewayOnline ? "Nile SRO · LIVE vSRO" : "Nile SRO · Local Sim";
          }
        }
      } catch {
        // ignore malformed frame
      }
    };
    gwSocket.onerror = () => {
      gwMode = "SIMULATION";
    };
  } catch {
    gwMode = "SIMULATION";
  }
  void gwMode;

  const { engine, mode } = await createEngine(canvas);
  rendererTag.textContent = mode;

  const scene = new Scene(engine);
  scene.skipPointerMovePicking = true;
  // Bright Silkroad daytime sky & soft horizon haze (matching Jangan reference)
  scene.clearColor = new Color4(0.36, 0.66, 0.94, 1.0);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.00014;
  scene.fogColor = new Color3(0.68, 0.82, 0.94);

  // Silkroad sky dome using extracted Map.pk2/skybox/cloud1.ddj
  const skyDome = MeshBuilder.CreateSphere("skyDome", { diameter: 14000, segments: 24, sideOrientation: 1 }, scene);
  const skyMat = new StandardMaterial("skyDomeMat", scene);
  skyMat.backFaceCulling = false;
  skyMat.disableLighting = true;
  skyMat.fogEnabled = false;
  skyMat.emissiveColor = new Color3(0.46, 0.75, 0.98);
  const skyTex = new Texture("/assets/sky_clouds.png", scene, false, false);
  skyTex.uScale = 3.0;
  skyTex.vScale = 1.5;
  skyMat.emissiveTexture = skyTex;
  skyDome.material = skyMat;
  skyDome.isPickable = false;
  skyDome.infiniteDistance = true;

  const camera = new ArcRotateCamera(
    "mainCamera",
    -Math.PI / 3.85,
    Math.PI / 2.75,
    490,
    new Vector3(960, 40, 960),
    scene
  );
  camera.attachControl(canvas, true);
  camera.minZ = 1;
  camera.maxZ = 18000;
  camera.wheelDeltaPercentage = 0.02;
  camera.lowerRadiusLimit = 12;
  camera.upperRadiusLimit = 4500;
  camera.upperBetaLimit = Math.PI / 2.04;

  const hemi = new HemisphericLight("hemiLight", new Vector3(0, 1, 0), scene);
  hemi.intensity = 1.0;
  hemi.diffuse = new Color3(0.96, 0.98, 1.0);
  hemi.groundColor = new Color3(0.48, 0.42, 0.32);

  const sun = new DirectionalLight("sunLight", new Vector3(-0.55, -0.82, -0.42), scene);
  sun.position = new Vector3(1350, 720, 1280);
  sun.intensity = 1.65;
  sun.diffuse = new Color3(1.0, 0.93, 0.78);
  sun.specular = new Color3(1.0, 0.96, 0.85);

  // Soft real-time sunlight shadows (tuned 1024x1024 PCF for great look + high FPS)
  const shadowGen = new ShadowGenerator(1024, sun);
  shadowGen.usePercentageCloserFiltering = true;
  shadowGen.filteringQuality = ShadowGenerator.QUALITY_LOW;
  shadowGen.bias = 0.001;
  shadowGen.normalBias = 0.05;
  shadowGen.darkness = 0.38;

  // Post-processing pipeline: FXAA + subtle golden Bloom + ACES filmic color grading
  const pipeline = new DefaultRenderingPipeline("sroPipeline", true, scene, [camera]);
  pipeline.fxaaEnabled = true;
  pipeline.bloomEnabled = true;
  pipeline.bloomThreshold = 0.80;
  pipeline.bloomWeight = 0.20;
  pipeline.bloomKernel = 32;
  pipeline.imageProcessingEnabled = true;
  pipeline.imageProcessing.toneMappingEnabled = true;
  pipeline.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  pipeline.imageProcessing.exposure = 1.12;
  pipeline.imageProcessing.contrast = 1.2;
  pipeline.sharpenEnabled = true;
  pipeline.sharpen.edgeAmount = 0.2;

  const instrumentation = new SceneInstrumentation(scene);
  instrumentation.captureFrameTime = false;

  const anchors: Record<FocusTarget, { target: Vector3; radius: number }> = {
    terrain: { target: new Vector3(960, 40, 960), radius: 1400 },
    warrior: { target: new Vector3(960, 20, 960), radius: 45 },
    stoneghost: { target: new Vector3(1010, 20, 960), radius: 55 },
  };

  try {
    loadingStatus.textContent = "Loading Jangan Terrain (jangan_terrain.glb)...";
    const terrainRes = await SceneLoader.ImportMeshAsync("", "/assets/", "jangan_terrain.glb", scene);
    const fallbackTerrainMat = new StandardMaterial("janganTerrainFallbackMat", scene);
    fallbackTerrainMat.diffuseColor = new Color3(0.45, 0.42, 0.34);
    fallbackTerrainMat.specularColor = new Color3(0.05, 0.05, 0.05);
    terrainRes.meshes.forEach((m: AbstractMesh) => {
      if (m.getTotalVertices() > 0) {
        const match = m.name.match(/terrain_(\d+)_(\d+)/);
        if (match) {
          const rx = match[1];
          const rz = match[2];
          const mat = new StandardMaterial(`terrainMat_${rx}_${rz}`, scene);
          const tex = new Texture(`/assets/terrain/terrain_${rx}_${rz}.png`, scene, false, false);
          tex.anisotropicFilteringLevel = 8;
          mat.diffuseTexture = tex;
          mat.specularColor = new Color3(0.06, 0.05, 0.04);
          mat.roughness = 0.95;
          m.material = mat;
          m.receiveShadows = true;
        } else {
          m.material = fallbackTerrainMat;
        }
        m.isPickable = true;
        m.freezeWorldMatrix();
      }
    });

    // Sample exact terrain height at (x, z) via raycast (with bounding-box fallback)
    const sampleGroundY = (x: number, z: number): number => {
      scene.render();
      const ray = new Ray(new Vector3(x, 1000, z), new Vector3(0, -1, 0), 2000);
      const hit = scene.pickWithRay(ray, (m) => m.name.includes("terrain_"));
      if (hit && hit.hit && hit.pickedPoint) {
        return hit.pickedPoint.y;
      }
      const centerMesh = terrainRes.meshes.find((m) => m.name.includes("terrain_168_97"));
      if (centerMesh) {
        const bb = centerMesh.getBoundingInfo().boundingBox;
        return (bb.minimumWorld.y + bb.maximumWorld.y) * 0.5;
      }
      return 0;
    };

    const warriorGroundY = sampleGroundY(960, 960);
    const ghostGroundY = sampleGroundY(1010, 960);

    loadingStatus.textContent = "Loading Chinaman Warrior (chinaman_warrior.glb)...";
    const warriorRes = await SceneLoader.ImportMeshAsync("", "/assets/", "chinaman_warrior.glb", scene);
    const warriorRoot = warriorRes.meshes[0];
    warriorRoot.position = new Vector3(960, warriorGroundY, 960);
    warriorRoot.rotationQuaternion = null;
    warriorRoot.rotation = new Vector3(0, 0, 0);
    anchors.warrior = { target: new Vector3(960, warriorGroundY + 10, 960), radius: 42 };

    // Wire real Silkroad .ban AnimationGroups (stand, walk, run, attack)
    warriorRes.meshes.forEach((m) => {
      if (m.getTotalVertices() > 0) shadowGen.addShadowCaster(m, false);
    });
    const warriorAnims = new Map(warriorRes.animationGroups.map((g) => [g.name.toLowerCase(), g]));

    // Equip real Degree 8 Chinese Spear (res/item/china/weapon/spear_08.bsr) on Bip01 R Hand
    try {
      const spearRes = await SceneLoader.ImportMeshAsync("", "/assets/", "ch_spear.glb", scene);
      const rHandNode = warriorRes.transformNodes.find((n) => n.name === "Bip01 R Hand");
      const spearRoot = spearRes.meshes[0];
      if (rHandNode) {
        spearRoot.parent = rHandNode;
        spearRoot.position = new Vector3(0.4, 0.0, 0.0);
        spearRoot.rotationQuaternion = null;
        spearRoot.rotation = new Vector3(Math.PI, Math.PI / 2, Math.PI / 2);
      } else {
        spearRoot.parent = warriorRoot;
        spearRoot.position = new Vector3(2.2, 8.5, 1.0);
      }
      spearRes.meshes.forEach((m) => {
        if (m.getTotalVertices() > 0) {
          shadowGen.addShadowCaster(m, false);
          if (m.material instanceof PBRMaterial) {
            m.material.metallic = 0.65;
            m.material.roughness = 0.3;
          }
        }
      });
    } catch (ex) {
      console.warn("Could not equip ch_spear.glb:", ex);
    }
    let activeWarriorAnim = "";
    const playWarriorAnim = (name: string, loop = true) => {
      if (activeWarriorAnim === name) return;
      const next = warriorAnims.get(name);
      if (!next) return;
      warriorAnims.forEach((g) => g.stop());
      next.start(loop);
      activeWarriorAnim = name;
    };
    playWarriorAnim("stand", true);

    // Phase 3 Audio SFX (extracted from Data.pk2/prim/snd/) + Soft Glow Particle Burst
    const spearSwingSfx = new Audio("/assets/audio/spear_swing.wav");
    spearSwingSfx.volume = 0.5;
    const hitSfx = new Audio("/assets/audio/stoneghost_hit.wav");
    hitSfx.volume = 0.55;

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
    const glowTexUrl = glowCanvas.toDataURL("image/png");

    const spawnSkillBurst = (origin: Vector3) => {
      const burst = new ParticleSystem("skillPierceBurst", 90, scene);
      burst.particleTexture = new Texture(glowTexUrl, scene);
      burst.emitter = origin.clone();
      burst.minEmitBox = new Vector3(-3, -2, -3);
      burst.maxEmitBox = new Vector3(3, 2, 3);
      burst.color1 = new Color4(0.85, 0.96, 1.0, 1.0);
      burst.color2 = new Color4(0.25, 0.72, 1.0, 0.9);
      burst.colorDead = new Color4(0.1, 0.45, 1.0, 0.0);
      burst.minSize = 3.0;
      burst.maxSize = 8.5;
      burst.minLifeTime = 0.25;
      burst.maxLifeTime = 0.55;
      burst.manualEmitCount = 65;
      burst.direction1 = new Vector3(-14, 6, -14);
      burst.direction2 = new Vector3(14, 18, 14);
      burst.gravity = new Vector3(0, -10, 0);
      burst.disposeOnStop = true;
      burst.start();
      setTimeout(() => burst.stop(), 400);
    };

    const triggerWarriorAttack = (slotEl?: HTMLElement, skillPower = 1.0) => {
      if (slotEl && slotEl.classList.contains("cooldown")) return;
      // Consume MP gently
      if (playerMp < 120) return;
      playerMp = Math.max(0, playerMp - Math.round(120 * skillPower));
      updatePlayerBars();

      if (slotEl) {
        slotEl.classList.add("cooldown");
        setTimeout(() => slotEl.classList.remove("cooldown"), 900);
      }

      const atk = warriorAnims.get("attack");
      if (atk) {
        warriorAnims.forEach((g) => g.stop());
        activeWarriorAnim = "attack";
        atk.onAnimationGroupEndObservable.addOnce(() => {
          activeWarriorAnim = "";
          playWarriorAnim("stand", true);
        });
        atk.start(false);
      }
      if (!musicMuted) {
        spearSwingSfx.currentTime = 0;
        spearSwingSfx.play().catch(() => {});
      }
      const fwd = new Vector3(Math.sin(warriorRoot.rotation.y), 0, Math.cos(warriorRoot.rotation.y));
      const impactPos = ghostAlive && Vector3.Distance(warriorRoot.position, ghostRoot.position) < 110
        ? ghostRoot.position.add(new Vector3(0, 14, 0))
        : warriorRoot.position.add(new Vector3(0, 10, 0)).add(fwd.scale(14));
      spawnSkillBurst(impactPos);

      // Apply combat damage to Stone Ghost if within range and alive
      if (ghostAlive && Vector3.Distance(warriorRoot.position, ghostRoot.position) < 110) {
        setTargetSelected(true);
        const isCrit = Math.random() < 0.28;
        const dmg = Math.round((1150 + Math.random() * 550) * skillPower * (isCrit ? 1.85 : 1.0));
        ghostHp = Math.max(0, ghostHp - dmg);
        updateTargetHud();
        spawnFloatingText(
          ghostRoot.position.add(new Vector3(0, 24, 0)),
          isCrit ? `CRIT ${dmg.toLocaleString()}!` : dmg.toLocaleString(),
          isCrit ? "crit" : (skillPower > 1.0 ? "cold" : "normal")
        );
        if (!musicMuted) {
          setTimeout(() => {
            hitSfx.currentTime = 0;
            hitSfx.play().catch(() => {});
          }, 180);
        }
        if (ghostHp <= 0) {
          ghostAlive = false;
          ghostRoot.setEnabled(false);
          targetRing.isVisible = false;
          playerXp = Math.min(99.9, playerXp + 6.4);
          updatePlayerBars();
          spawnFloatingText(warriorRoot.position.add(new Vector3(0, 22, 0)), "+6.4% XP", "xp");
          setTimeout(() => {
            ghostHp = GHOST_MAX_HP;
            ghostAlive = true;
            ghostRoot.setEnabled(true);
            updateTargetHud();
          }, 4000);
        }
      }
    };

    // --- Phase 4 Combat State: Player Stats, Target Frame, Floating Damage ---
    const targetFrame = document.getElementById("targetFrame")!;
    const targetHpFill = document.getElementById("targetHpFill")!;
    const targetHpText = document.getElementById("targetHpText")!;
    const targetCloseBtn = document.getElementById("targetCloseBtn")!;
    const floatingDamageLayer = document.getElementById("floatingDamageLayer")!;
    const mpFill = document.querySelector<HTMLElement>(".bar-fill.mp")!;
    const xpFill = document.querySelector<HTMLElement>(".bar-fill.xp")!;
    const barVals = document.querySelectorAll<HTMLElement>(".bar-val");

    let playerMp = 6240;
    const PLAYER_MAX_MP = 8000;
    let playerXp = 44.2;
    const GHOST_MAX_HP = 6500;
    let ghostHp = GHOST_MAX_HP;
    let ghostAlive = true;
    let targetSelected = false;

    const targetRing = MeshBuilder.CreateTorus("targetSelectRing", { diameter: 28, thickness: 1.0, tessellation: 28 }, scene);
    const tRingMat = new StandardMaterial("targetRingMat", scene);
    tRingMat.emissiveColor = new Color3(1.0, 0.25, 0.2);
    tRingMat.disableLighting = true;
    tRingMat.alpha = 0.9;
    targetRing.material = tRingMat;
    targetRing.isPickable = false;
    targetRing.isVisible = false;

    const updatePlayerBars = () => {
      mpFill.style.width = `${(playerMp / PLAYER_MAX_MP) * 100}%`;
      xpFill.style.width = `${playerXp}%`;
      if (barVals[1]) barVals[1].textContent = `${playerMp.toLocaleString()} / ${PLAYER_MAX_MP.toLocaleString()}`;
      if (barVals[2]) barVals[2].textContent = `${playerXp.toFixed(1)}%`;
    };
    const updateTargetHud = () => {
      targetHpFill.style.width = `${(ghostHp / GHOST_MAX_HP) * 100}%`;
      targetHpText.textContent = `${ghostHp.toLocaleString()} / ${GHOST_MAX_HP.toLocaleString()}`;
    };
    const setTargetSelected = (sel: boolean) => {
      targetSelected = sel && ghostAlive;
      targetFrame.classList.toggle("hidden", !targetSelected);
      targetRing.isVisible = targetSelected;
      if (targetSelected) {
        targetRing.position = new Vector3(ghostRoot.position.x, ghostRoot.position.y + 0.8, ghostRoot.position.z);
        updateTargetHud();
      }
    };
    targetCloseBtn.addEventListener("click", () => setTargetSelected(false));

    const spawnFloatingText = (worldPos: Vector3, text: string, kind: "normal" | "crit" | "cold" | "xp") => {
      const proj = Vector3.Project(
        worldPos,
        Matrix.Identity(),
        scene.getTransformMatrix(),
        camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight())
      );
      const el = document.createElement("div");
      el.className = `dmg-pop ${kind}`;
      el.textContent = text;
      el.style.left = `${proj.x}px`;
      el.style.top = `${proj.y}px`;
      floatingDamageLayer.appendChild(el);
      setTimeout(() => el.remove(), 1150);
    };

    // Gentle passive MP regen
    setInterval(() => {
      if (playerMp < PLAYER_MAX_MP) {
        playerMp = Math.min(PLAYER_MAX_MP, playerMp + 160);
        updatePlayerBars();
      }
    }, 1000);

    let ghostMeshSet = new Set<AbstractMesh>();

    loadingStatus.textContent = "Loading Stone Ghost (stoneghost.glb)...";
    const ghostRes = await SceneLoader.ImportMeshAsync("", "/assets/", "stoneghost.glb", scene);
    const ghostRoot = ghostRes.meshes[0];
    ghostRoot.position = new Vector3(1010, ghostGroundY, 960);
    anchors.stoneghost = { target: new Vector3(1010, ghostGroundY + 14, 960), radius: 52 };
    const ghostStand = ghostRes.animationGroups.find((g) => g.name.toLowerCase() === "stand");
    if (ghostStand) ghostStand.start(true);
    ghostRes.meshes.forEach((m) => {
      if (m.getTotalVertices() > 0) {
        shadowGen.addShadowCaster(m, false);
        m.isPickable = true;
      }
    });
    ghostMeshSet = new Set(ghostRes.meshes);

    // Keep groundY alias for initial terrain camera target
    const groundY = warriorGroundY;

    // Regex matching foliage / cutout materials in Jangan object GLBs
    const ALPHA_MAT_RE = /alpha|leaf|leaves|tree|grass|plant|vine|flower|branch|weed|bush|bamboo|reed|foliage|canopy|fern|moss|petal|ivy/i;

    // Ground click-to-move marker ring
    const clickRing = MeshBuilder.CreateTorus("clickMoveRing", { diameter: 14, thickness: 0.7, tessellation: 24 }, scene);
    const ringMat = new StandardMaterial("clickRingMat", scene);
    ringMat.emissiveColor = new Color3(1.0, 0.85, 0.28);
    ringMat.disableLighting = true;
    ringMat.alpha = 0.85;
    clickRing.material = ringMat;
    clickRing.isPickable = false;
    clickRing.isVisible = false;

    // Load reverse-engineered Jangan world objects (.o2 + object.ifo)
    loadingStatus.textContent = "Loading Jangan buildings & props (jangan_objects.json)...";
    const objManifestRes = await fetch("/assets/jangan_objects.json");
    if (objManifestRes.ok) {
      interface ObjInstance {
        objId: number;
        bsr: string;
        x: number;
        y: number;
        z: number;
        theta: number;
        region: string;
      }
      interface ObjManifest {
        totalModels: number;
        totalInstances: number;
        models: Record<string, { url: string; bsr: string; sizeBytes: number }>;
        instances: ObjInstance[];
      }
      const objManifest: ObjManifest = await objManifestRes.json();
      const byObjId = new Map<number, ObjInstance[]>();
      for (const inst of objManifest.instances) {
        let list = byObjId.get(inst.objId);
        if (!list) {
          list = [];
          byObjId.set(inst.objId, list);
        }
        list.push(inst);
      }

      const entries = Array.from(byObjId.entries());
      // Phase 5 Zone Streaming: prioritize core Jangan plaza (168,97) models first!
      entries.sort(([, listA], [, listB]) => {
        const aCore = listA.some((i) => i.region === "168,97") ? 0 : 1;
        const bCore = listB.some((i) => i.region === "168,97") ? 0 : 1;
        return aCore - bCore;
      });
      let loadedModels = 0;
      let placedCount = 0;
      const BATCH_SIZE = 10;

      for (let i = 0; i < entries.length; i += BATCH_SIZE) {
        const batch = entries.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async ([objId, instances]) => {
            const meta = objManifest.models[String(objId)];
            if (!meta) return;
            try {
              const container = await SceneLoader.LoadAssetContainerAsync(
                "/assets/objects/",
                `${objId}.glb`,
                scene
              );
              const isFoliageBsr = ALPHA_MAT_RE.test(meta.bsr);
              // Enable alpha cutout on foliage / alpha-masked textures & enhance metal/gold sheen
              const isGoldOrDragon = /dragon|gold|bronze|bell|statue|emblem/i.test(meta.bsr);
              for (const mat of container.materials) {
                if (mat instanceof PBRMaterial) {
                  if (mat.albedoTexture) {
                    mat.albedoTexture.anisotropicFilteringLevel = 8;
                  }
                  if (mat.albedoTexture && (isFoliageBsr || ALPHA_MAT_RE.test(mat.name))) {
                    mat.albedoTexture.hasAlpha = true;
                    mat.useAlphaFromAlbedoTexture = true;
                    mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
                    mat.alphaCutOff = 0.42;
                    mat.backFaceCulling = false;
                  } else if (isGoldOrDragon || /gold|bronze|metal/i.test(mat.name)) {
                    mat.metallic = 0.72;
                    mat.roughness = 0.28;
                  } else {
                    mat.roughness = 0.76;
                    mat.metallic = 0.04;
                  }
                  mat.freeze();
                }
              }
              for (const inst of instances) {
                const clone = container.instantiateModelsToScene(
                  (name) => `o2_${objId}_${name}`,
                  false
                );
                // Authentic dragon fountain mist (no artificial flat cyan disc — uses real stone basin)
                if (/dragon/i.test(meta.bsr) && Vector3.Distance(new Vector3(inst.x, inst.y, inst.z), new Vector3(960, groundY, 960)) < 260) {
                  const mistCanvas = document.createElement("canvas");
                  mistCanvas.width = 64;
                  mistCanvas.height = 64;
                  const mctx = mistCanvas.getContext("2d")!;
                  const grad = mctx.createRadialGradient(32, 32, 2, 32, 32, 30);
                  grad.addColorStop(0, "rgba(235, 248, 255, 0.72)");
                  grad.addColorStop(0.5, "rgba(195, 228, 245, 0.28)");
                  grad.addColorStop(1, "rgba(180, 220, 245, 0.0)");
                  mctx.fillStyle = grad;
                  mctx.fillRect(0, 0, 64, 64);

                  const spray = new ParticleSystem("dragonSpray", 80, scene);
                  spray.particleTexture = new Texture(mistCanvas.toDataURL("image/png"), scene);
                  spray.emitter = new Vector3(inst.x, groundY + 14, inst.z);
                  spray.minEmitBox = new Vector3(-8, 0, -8);
                  spray.maxEmitBox = new Vector3(8, 3, 8);
                  spray.color1 = new Color4(0.92, 0.97, 1.0, 0.35);
                  spray.color2 = new Color4(0.75, 0.9, 1.0, 0.18);
                  spray.colorDead = new Color4(0.85, 0.95, 1.0, 0.0);
                  spray.minSize = 4.0;
                  spray.maxSize = 9.0;
                  spray.minLifeTime = 0.7;
                  spray.maxLifeTime = 1.4;
                  spray.emitRate = 28;
                  spray.direction1 = new Vector3(-6, 18, -6);
                  spray.direction2 = new Vector3(6, 26, 6);
                  spray.gravity = new Vector3(0, -24, 0);
                  spray.start();

                  const warmGlow = new PointLight("dragonWarmGlow", new Vector3(inst.x, groundY + 42, inst.z), scene);
                  warmGlow.diffuse = new Color3(1.0, 0.84, 0.46);
                  warmGlow.intensity = 1.05;
                  warmGlow.range = 160;
                }
                for (const root of clone.rootNodes) {
                  if ("position" in root && root.position) {
                    const node = root as AbstractMesh;
                    node.position = new Vector3(inst.x, inst.y, inst.z);
                    node.rotationQuaternion = null;
                    node.rotation = new Vector3(0, -inst.theta, 0);
                    node.freezeWorldMatrix();
                    node.isPickable = false;
                    node.doNotSyncBoundingInfo = true;
                  }
                  if ("getChildMeshes" in root) {
                    for (const child of (root as AbstractMesh).getChildMeshes()) {
                      child.freezeWorldMatrix();
                      child.isPickable = false;
                      child.doNotSyncBoundingInfo = true;
                    }
                  }
                }
                placedCount++;
              }
              loadedModels++;
            } catch (ex) {
              console.warn(`Failed to load object ${objId} (${meta.bsr}):`, ex);
            }
          })
        );
        setProgress(
          15 + Math.round((loadedModels / Math.max(1, entries.length)) * 80),
          `Streaming Jangan: ${loadedModels}/${entries.length} models (${placedCount} placed)...`
        );
      }
    }

    anchors.terrain = { target: new Vector3(960, groundY + 26, 960), radius: 490 };
    camera.alpha = -Math.PI / 3.85;
    camera.beta = Math.PI / 2.75;
    camera.setTarget(anchors.terrain.target);
    camera.radius = anchors.terrain.radius;

    // --- Phase 2 NavMesh Collision Loader (JMXVNVM 1000) ---
    interface CollisionData {
      bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
      circles: Array<{ name: string; x: number; z: number; r: number }>;
      edges: Array<[number, number, number, number]>;
    }
    let collision: CollisionData | null = null;
    try {
      const colRes = await fetch("/assets/jangan_collision.json");
      if (colRes.ok) {
        collision = await colRes.json();
      }
    } catch (ex) {
      console.warn("Could not load jangan_collision.json:", ex);
    }

    const resolveCollision = (x: number, z: number, radius = 6.0): { x: number; z: number; blocked: boolean } => {
      if (!collision) return { x, z, blocked: false };
      let rx = Math.max(collision.bounds.minX + radius, Math.min(collision.bounds.maxX - radius, x));
      let rz = Math.max(collision.bounds.minZ + radius, Math.min(collision.bounds.maxZ - radius, z));
      let blocked = rx !== x || rz !== z;

      // Push out of circular obstacles (e.g., Golden Dragon pedestal)
      for (const c of collision.circles) {
        const dx = rx - c.x;
        const dz = rz - c.z;
        const minDist = c.r + radius;
        const d2 = dx * dx + dz * dz;
        if (d2 < minDist * minDist && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          rx = c.x + (dx / d) * minDist;
          rz = c.z + (dz / d) * minDist;
          blocked = true;
        }
      }

      // Push out of blocked NavMesh 2D line segments (wall sliding)
      const r2 = radius * radius;
      for (const [x1, z1, x2, z2] of collision.edges) {
        const sx = x2 - x1;
        const sz = z2 - z1;
        const len2 = sx * sx + sz * sz;
        if (len2 < 1e-4) continue;
        let t = ((rx - x1) * sx + (rz - z1) * sz) / len2;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const cx = x1 + t * sx;
        const cz = z1 + t * sz;
        const dx = rx - cx;
        const dz = rz - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 < r2 && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          rx = cx + (dx / d) * radius;
          rz = cz + (dz / d) * radius;
          blocked = true;
        }
      }
      return { x: rx, z: rz, blocked };
    };

    // --- Phase 3 Character Controller: WASD / Arrows + Click-to-Move ---
    const keys = new Set<string>();
    window.addEventListener("keydown", (e) => {
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
        keys.add(k);
      } else if (k === " " || k === "1") {
        triggerWarriorAttack();
      }
    });
    window.addEventListener("keyup", (e) => {
      keys.delete(e.key.toLowerCase());
    });

    let moveTarget: Vector3 | null = null;
    let followPlayer = false;
    let walkPhase = 0;
    const MOVE_SPEED = 75; // units/sec
    const sampleYFast = (x: number, z: number): number => {
      const ray = new Ray(new Vector3(x, 600, z), new Vector3(0, -1, 0), 1200);
      const hit = scene.pickWithRay(ray, (m) => m.name.includes("terrain_"));
      return hit && hit.hit && hit.pickedPoint ? hit.pickedPoint.y : warriorRoot.position.y;
    };

    scene.onPointerObservable.add((pi) => {
      if (pi.type === PointerEventTypes.POINTERDOWN && pi.event.button === 0) {
        // Store pointer down position to distinguish click from orbit drag
        (scene as unknown as { _downX?: number; _downY?: number })._downX = pi.event.clientX;
        (scene as unknown as { _downX?: number; _downY?: number })._downY = pi.event.clientY;
      } else if (pi.type === PointerEventTypes.POINTERUP && pi.event.button === 0) {
        const s = scene as unknown as { _downX?: number; _downY?: number };
        const dx = Math.abs(pi.event.clientX - (s._downX ?? pi.event.clientX));
        const dy = Math.abs(pi.event.clientY - (s._downY ?? pi.event.clientY));
        if (dx < 5 && dy < 5) {
          const mobPick = scene.pick(scene.pointerX, scene.pointerY, (m) => ghostMeshSet.has(m));
          if (mobPick && mobPick.hit && ghostAlive) {
            setTargetSelected(true);
            return;
          }
          const pick = scene.pick(scene.pointerX, scene.pointerY, (m) => m.name.includes("terrain_"));
          if (pick && pick.hit && pick.pickedPoint) {
            moveTarget = pick.pickedPoint.clone();
            clickRing.position = new Vector3(moveTarget.x, moveTarget.y + 0.6, moveTarget.z);
            clickRing.isVisible = true;
            followPlayer = true;
          }
        }
      }
    });

    scene.onBeforeRenderObservable.add(() => {
      const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
      let moveDir = Vector3.Zero();

      // Camera-relative WASD / Arrow movement
      const camFwd = camera.getForwardRay().direction.clone();
      camFwd.y = 0;
      if (camFwd.lengthSquared() > 1e-6) camFwd.normalize();
      const camRight = Vector3.Cross(Vector3.Up(), camFwd).normalize();

      if (keys.has("w") || keys.has("arrowup")) moveDir.addInPlace(camFwd);
      if (keys.has("s") || keys.has("arrowdown")) moveDir.subtractInPlace(camFwd);
      if (keys.has("d") || keys.has("arrowright")) moveDir.addInPlace(camRight);
      if (keys.has("a") || keys.has("arrowleft")) moveDir.subtractInPlace(camRight);

      let moving = false;
      if (moveDir.lengthSquared() > 0.001) {
        moveDir.normalize();
        moveTarget = null;
        clickRing.isVisible = false;
        followPlayer = true;
        moving = true;
      } else if (moveTarget) {
        const toTarget = moveTarget.subtract(warriorRoot.position);
        toTarget.y = 0;
        const dist = toTarget.length();
        if (dist > 3.5) {
          moveDir = toTarget.scale(1 / dist);
          moving = true;
        } else {
          moveTarget = null;
          clickRing.isVisible = false;
        }
      }

      if (moving) {
        const rawX = warriorRoot.position.x + moveDir.x * MOVE_SPEED * dt;
        const rawZ = warriorRoot.position.z + moveDir.z * MOVE_SPEED * dt;
        const solved = resolveCollision(rawX, rawZ, 7.0);
        const nextX = solved.x;
        const nextZ = solved.z;
        const groundAt = sampleYFast(nextX, nextZ);
        if (warriorAnims.has("run")) {
          playWarriorAnim("run", true);
          warriorRoot.position.set(nextX, groundAt, nextZ);
        } else {
          walkPhase += dt * 12;
          warriorRoot.position.set(nextX, groundAt + Math.abs(Math.sin(walkPhase)) * 0.9, nextZ);
        }
        warriorRoot.rotation.y = Math.atan2(moveDir.x, moveDir.z);
        anchors.warrior.target.set(nextX, groundAt + 10, nextZ);
        if (followPlayer) {
          camera.setTarget(Vector3.Lerp(camera.target, anchors.warrior.target, 0.08));
        }
      } else if (activeWarriorAnim !== "attack") {
        if (warriorAnims.has("stand")) {
          playWarriorAnim("stand", true);
        } else {
          walkPhase += dt * 2.2;
          warriorRoot.scaling.y = 1.0 + Math.sin(walkPhase) * 0.012;
        }
      }

      // Gentle cinematic camera orbit while on the Login screen (like play.srweb.online)
      if (!isLoggedIn && !moving) {
        camera.alpha += dt * 0.08;
      }

      // Subtle pulse on click-to-move ring
      if (clickRing.isVisible) {
        const s = 1.0 + Math.sin(performance.now() * 0.008) * 0.12;
        clickRing.scaling.set(s, 1, s);
      }
    });

    setProgress(100, "World ready — click Connect to enter Jangan!");
    loadingOverlay.classList.add("hidden");

    // Clickable skill bar slots trigger Warrior attack animation + SFX + VFX + Damage + Cooldown
    document.querySelectorAll<HTMLElement>(".slot").forEach((slot, idx) => {
      slot.addEventListener("click", () => {
        triggerWarriorAttack(slot, idx === 0 ? 1.0 : 1.25);
      });
    });
  } catch (err) {
    loadingStatus.textContent = `Load error: ${err instanceof Error ? err.message : String(err)}`;
    console.error(err);
  }

  // Focus preset buttons
  document.querySelectorAll<HTMLButtonElement>("[data-focus]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-focus]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const key = btn.dataset.focus as FocusTarget;
      const preset = anchors[key];
      if (key === "terrain") {
        camera.alpha = -Math.PI / 3.85;
        camera.beta = Math.PI / 2.75;
      }
      camera.setTarget(preset.target);
      camera.radius = preset.radius;
    });
  });

  // Update HUD telemetry every 300ms
  setInterval(() => {
    fpsVal.textContent = engine.getFps().toFixed(0);
    dcVal.textContent = String(instrumentation.drawCallsCounter.current);
    meshVal.textContent = String(scene.getActiveMeshes().length);
  }, 300);

  engine.runRenderLoop(() => {
    scene.render();
  });

  window.addEventListener("resize", () => {
    engine.resize();
  });
}

main();
