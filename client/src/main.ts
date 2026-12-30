import "./style.css";
import {
  AbstractEngine,
  AbstractMesh,
  Color3,
  Engine,
  MeshBuilder,
  PointerEventTypes,
  Scene,
  SceneInstrumentation,
  SceneLoader,
  StandardMaterial,
  Vector3,
  WebGPUEngine,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";
import { AnimationController } from "./animation/AnimationController";
import { AudioManager } from "./audio/AudioManager";
import { CameraController } from "./camera/CameraController";
import { CombatSystem, type CombatTarget } from "./combat/CombatSystem";
import { EntityAssetLoader } from "./entities/EntityAssetLoader";
import { MonsterController } from "./entities/MonsterController";
import { NPCController } from "./entities/NPCController";
import { SpawnDataLoader } from "./entities/SpawnDataLoader";
import { attachWeaponToBone, CHINESE_SPEAR_ATTACHMENT } from "./equipment/WeaponAttachment";
import { GatewayClient } from "./network/GatewayClient";
import { CharacterController } from "./player/CharacterController";
import { GameUI } from "./ui/GameUI";
import { CollisionSystem } from "./world/CollisionSystem";
import { JanganWorldLoader, setupJanganAtmosphere } from "./world/JanganWorldLoader";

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

  const audio = new AudioManager(bgMusic);
  let isLoggedIn = false;

  const updateMuteBtns = () => {
    const label = audio.isMuted() ? "🔇 Muted" : "🔊 Music";
    loginMuteBtn.textContent = label;
    hudMuteBtn.textContent = label;
  };
  const toggleMusic = () => {
    audio.toggleMute();
    updateMuteBtns();
  };
  loginMuteBtn.addEventListener("click", toggleMusic);
  hudMuteBtn.addEventListener("click", toggleMusic);
  openServerListBtn.addEventListener("click", () => serverListModal.classList.remove("hidden"));
  closeServerListBtn.addEventListener("click", () => serverListModal.classList.add("hidden"));

  const setProgress = (pct: number, text: string) => {
    loadingStatus.textContent = text;
    loginStatusText.textContent = text;
    loginProgressFill.style.width = `${Math.max(5, Math.min(100, pct))}%`;
  };

  const { engine, mode } = await createEngine(canvas);
  rendererTag.textContent = mode;

  const testParam = new URLSearchParams(window.location.search).get("test");
  if (testParam === "phase1a") {
    const { runPhase1ATestScene } = await import("./testScene");
    await runPhase1ATestScene(canvas, engine);
    return;
  }
  if (testParam === "jangan") {
    const { runJanganTestScene } = await import("./world/janganTestScene");
    await runJanganTestScene(canvas, engine);
    return;
  }
  if (testParam === "phase1g") {
    const { runPhase1GTestScene } = await import("./entities/phase1gTestScene");
    await runPhase1GTestScene(canvas, engine);
    return;
  }
  if (testParam === "phase1i") {
    const { runPhase1ITestScene } = await import("./world/phase1iTestScene");
    await runPhase1ITestScene(canvas, engine);
    return;
  }

  const scene = new Scene(engine);
  scene.skipPointerMovePicking = true;

  const worldLoader = new JanganWorldLoader();
  const cameraCtrl = new CameraController(scene, canvas, {
    defaultRadius: 490,
    minRadius: 16,
    maxRadius: 3500,
    followLerp: 0.2,
    targetOffsetY: 11,
    sampleGroundY: (x, z) => worldLoader.sampleGroundY(x, z),
  });
  const camera = cameraCtrl.camera;
  const { shadowGen } = setupJanganAtmosphere(scene, camera);

  const instrumentation = new SceneInstrumentation(scene);
  instrumentation.captureFrameTime = false;

  const anchors: Record<FocusTarget, { target: Vector3; radius: number }> = {
    terrain: { target: new Vector3(960, 40, 960), radius: 950 },
    warrior: { target: new Vector3(960, 20, 960), radius: 62 },
    stoneghost: { target: new Vector3(1010, 20, 960), radius: 64 },
  };

  let warriorRootRef: AbstractMesh | null = null;
  let onLoginEnterWorld: (() => void) | null = null;

  const charSelectScreen = document.getElementById("charSelectScreen");
  const charListContainer = document.getElementById("charListContainer");
  const charSelectStatus = document.getElementById("charSelectStatus");
  const enterWorldBtn = document.getElementById("enterWorldBtn") as HTMLButtonElement | null;
  const charSelectBackBtn = document.getElementById("charSelectBackBtn") as HTMLButtonElement | null;
  let selectedCharName = "";

  const enterGameWorld = (charName: string, level: number) => {
    const nameEl = document.querySelector(".char-name");
    if (nameEl) nameEl.innerHTML = `${charName} <span class="lv">Lv. ${level}</span>`;
    isLoggedIn = true;
    loginScreen.classList.add("hidden");
    charSelectScreen?.classList.add("hidden");
    hud.classList.remove("hidden");
    audio.unlockAndPlayBgm();
    onLoginEnterWorld?.();
  };

  const gwClient = new GatewayClient("ws://127.0.0.1:8090/ws", {
    onWelcome: (_gwMode, gatewayOnline) => {
      const srvEl = document.getElementById("selectedServer");
      if (srvEl) srvEl.textContent = gatewayOnline ? "Nile SRO · LIVE vSRO" : "Nile SRO · Local Sim";
    },
    onGatewayHandoff: (agentHost, agentPort) => {
      loginStatusText.textContent = `Connecting to AgentServer (${agentHost}:${agentPort})...`;
    },
    onCharList: (characters) => {
      loginScreen.classList.add("hidden");
      charSelectScreen?.classList.remove("hidden");
      selectedCharName = characters[0]?.name || "";
      if (enterWorldBtn) enterWorldBtn.disabled = characters.length === 0;
      if (charSelectStatus) {
        charSelectStatus.textContent =
          characters.length > 0
            ? `Loaded ${characters.length} character(s) from AgentServer (0xB007).`
            : "No characters found on this account (0xB007).";
      }
      if (charListContainer) {
        charListContainer.innerHTML = "";
        characters.forEach((ch, idx) => {
          const card = document.createElement("div");
          card.className = `char-card${idx === 0 ? " selected" : ""}`;
          card.innerHTML = `<span class="char-card-name">${ch.name}</span><span class="char-card-meta">Lv. ${ch.level} · HP ${ch.hp} / MP ${ch.mp}</span>`;
          card.addEventListener("click", () => {
            selectedCharName = ch.name;
            charListContainer.querySelectorAll(".char-card").forEach((el) => el.classList.remove("selected"));
            card.classList.add("selected");
            if (enterWorldBtn) enterWorldBtn.disabled = false;
          });
          charListContainer.appendChild(card);
        });
      }
    },
    onWorldEnter: (ch) => {
      enterGameWorld(ch.name, ch.level);
    },
    onLoginOk: (_gwMode, charName) => {
      enterGameWorld(charName, 80);
    },
    onLoginError: (msg) => {
      loginStatusText.textContent = msg;
    },
    onAgentError: (msg) => {
      loginStatusText.textContent = msg;
      if (charSelectStatus) charSelectStatus.textContent = msg;
    },
  });
  gwClient.connect();

  enterWorldBtn?.addEventListener("click", () => {
    if (!selectedCharName) return;
    if (charSelectStatus) charSelectStatus.textContent = `Requesting world entry for ${selectedCharName} (0x7001)...`;
    gwClient.selectCharacter(selectedCharName);
  });

  charSelectBackBtn?.addEventListener("click", () => {
    charSelectScreen?.classList.add("hidden");
    loginScreen.classList.remove("hidden");
  });

  connectBtn.addEventListener("click", () => {
    const idInput = document.getElementById("loginId") as HTMLInputElement | null;
    const pwInput = document.getElementById("loginPw") as HTMLInputElement | null;
    const srvEl = document.getElementById("selectedServer");
    gwClient.sendLogin(
      idInput?.value.trim() || "Glaive_Master",
      pwInput?.value || "",
      srvEl?.textContent || "Nile SRO"
    );
  });

  logoutBtn.addEventListener("click", () => {
    isLoggedIn = false;
    hud.classList.add("hidden");
    loginScreen.classList.remove("hidden");
    cameraCtrl.setFollowEnabled(false);
    cameraCtrl.setGameplayZoomLimits(false);
    cameraCtrl.focusPoint(anchors.terrain.target, 490, -Math.PI / 3.85, Math.PI / 2.75);
  });

  const isPhase1JTest = testParam === "phase1j" || testParam === "phase1k";

  try {
    const collisionSystem = new CollisionSystem();
    await worldLoader.initStreamingWorld(scene, "/assets/regions/regions_manifest.json", 960, 960, {
      pickableObjects: false,
      collisionSystem,
      onProgress: (pct, text) => setProgress(pct, text),
    });

    const sampleGroundY = (x: number, z: number): number => worldLoader.sampleGroundY(x, z);
    const warriorGroundY = Math.max(sampleGroundY(960, 960), -33.0);
    const ghostGroundY = Math.max(sampleGroundY(1010, 960), -33.0);

    loadingStatus.textContent = "Loading Chinaman Warrior (chinaman_warrior.glb)...";
    const warriorRes = await SceneLoader.ImportMeshAsync("", "/assets/", "chinaman_warrior.glb", scene);
    const warriorRoot = warriorRes.meshes[0];
    warriorRootRef = warriorRoot;
    warriorRoot.position = new Vector3(960, warriorGroundY, 960);
    warriorRoot.rotationQuaternion = null;
    warriorRoot.rotation = new Vector3(0, 0, 0);
    anchors.warrior = { target: new Vector3(960, warriorGroundY + 11, 960), radius: 62 };

    warriorRes.meshes.forEach((m) => {
      if (m.getTotalVertices() > 0) shadowGen.addShadowCaster(m, false);
    });
    const warriorAnim = new AnimationController(warriorRes.animationGroups, {
      blendingSpeed: 0.14,
      baseWalkSpeed: 35,
      baseRunSpeed: 75,
      onMissingClip: (st, clip) => console.warn(`[Warrior] Missing clip '${clip}' for state ${st}`),
    });

    try {
      const spearRes = await SceneLoader.ImportMeshAsync("", "/assets/", "ch_spear.glb", scene);
      attachWeaponToBone(spearRes.meshes, warriorRes.transformNodes, CHINESE_SPEAR_ATTACHMENT, shadowGen);
    } catch (ex) {
      console.warn("Could not equip ch_spear.glb:", ex);
    }
    warriorAnim.setState("IDLE");

    loadingStatus.textContent = "Loading Stone Ghost (stoneghost.glb)...";
    const ghostRes = await SceneLoader.ImportMeshAsync("", "/assets/", "stoneghost.glb", scene);
    const ghostRoot = ghostRes.meshes[0];
    ghostRoot.position = new Vector3(1010, ghostGroundY, 960);
    anchors.stoneghost = { target: new Vector3(1010, ghostGroundY + 14, 960), radius: 64 };
    const ghostAnim = new AnimationController(ghostRes.animationGroups, {
      blendingSpeed: 0.14,
      onMissingClip: (st, clip) => console.warn(`[StoneGhost] Missing clip '${clip}' for state ${st}`),
    });
    ghostAnim.setState("IDLE");
    ghostRes.meshes.forEach((m) => {
      if (m.getTotalVertices() > 0) {
        shadowGen.addShadowCaster(m, false);
        m.isPickable = true;
      }
    });

    const ghostTarget: CombatTarget = {
      name: "Stone Ghost",
      level: 14,
      root: ghostRoot,
      anim: ghostAnim,
      meshes: new Set(ghostRes.meshes),
      hp: 6500,
      maxHp: 6500,
      alive: true,
    };

    const playerCtrl = new CharacterController(warriorRoot, warriorAnim, collisionSystem, sampleGroundY, {
      walkSpeed: 35,
      runSpeed: 75,
      onStep: (isRunning) => audio.playFootstep(isRunning),
    });

    const floatingDamageLayer = document.getElementById("floatingDamageLayer")!;
    let ui: GameUI;

    const combat = new CombatSystem(
      scene,
      engine,
      cameraCtrl,
      playerCtrl,
      warriorAnim,
      audio,
      ghostTarget,
      floatingDamageLayer,
      {
        onPlayerStatsChanged: (hp, maxHp, mp, maxMp, xp) => ui.updatePlayerStats(hp, maxHp, mp, maxMp, xp),
        onTargetChanged: (tgt) => ui.updateTarget(tgt),
      }
    );

    ui = new GameUI(() => combat.useHealthPotion());
    ui.updatePlayerStats(combat.playerHp, combat.playerMaxHp, combat.playerMp, combat.playerMaxMp, combat.playerXp);
    document.getElementById("targetCloseBtn")?.addEventListener("click", () => combat.setTargetSelected(false));

    // Phase 1J: Integrate original Phase 1G entities (Warehouse NPC + Mangyang + BigEyeGhost + Gyo)
    const spawnLoader = new SpawnDataLoader();
    const entityLoader = new EntityAssetLoader();
    const npcs: NPCController[] = [];
    const monsters: MonsterController[] = [];
    const loadedEntityKeys = new Set<string>(["mob_ch_stoneghost"]);

    try {
      const sampleSpawns = await spawnLoader.load("/assets/jangan_sample_spawns.json");
      for (const rec of sampleSpawns.entities) {
        if (loadedEntityKeys.has(rec.key)) continue;
        loadedEntityKeys.add(rec.key);
        const asset = await entityLoader.loadEntity(scene, rec.glbUrl, shadowGen);
        if (rec.kind === "NPC") {
          npcs.push(new NPCController(rec, asset, sampleGroundY));
        } else {
          const mob = new MonsterController(rec, asset, collisionSystem, sampleGroundY);
          monsters.push(mob);
          for (const m of asset.meshes) {
            if (m.getTotalVertices() > 0) m.isPickable = true;
          }
          combat.addTarget({
            name: rec.displayName,
            level: rec.level,
            root: mob.root,
            anim: mob.anim,
            meshes: mob.meshes,
            hp: mob.maxHp,
            maxHp: mob.maxHp,
            alive: true,
          });
        }
      }
    } catch (ex) {
      console.warn("Could not load sample spawn entities:", ex);
    }

    onLoginEnterWorld = () => {
      cameraCtrl.setGameplayZoomLimits(true);
      cameraCtrl.snapBehindCharacter(warriorRoot.position, warriorRoot.rotation.y, 62);
    };

    let p1jPanel: HTMLDivElement | null = null;
    if (isPhase1JTest) {
      isLoggedIn = true;
      loginScreen.classList.add("hidden");
      hud.classList.remove("hidden");
      onLoginEnterWorld();

      p1jPanel = document.createElement("div");
      p1jPanel.id = "phase1jPanel";
      p1jPanel.style.cssText =
        "position:fixed;bottom:14px;left:14px;z-index:9999;background:rgba(16,14,11,0.9);border:1px solid #c9a252;padding:8px 12px;border-radius:6px;color:#f3e2bc;font-family:Segoe UI,sans-serif;font-size:11px;line-height:1.5;";
      document.body.appendChild(p1jPanel);
    }

    // Click-to-move visual marker
    const clickRing = MeshBuilder.CreateTorus("clickMoveRing", { diameter: 14, thickness: 0.7, tessellation: 24 }, scene);
    const ringMat = new StandardMaterial("clickRingMat", scene);
    ringMat.emissiveColor = new Color3(1.0, 0.85, 0.28);
    ringMat.disableLighting = true;
    ringMat.alpha = 0.85;
    clickRing.material = ringMat;
    clickRing.isPickable = false;
    clickRing.isVisible = false;

    anchors.terrain = { target: new Vector3(960, warriorGroundY + 26, 960), radius: 490 };
    cameraCtrl.focusPoint(anchors.terrain.target, 490, -Math.PI / 3.85, Math.PI / 2.75);

    // Keyboard input (ignores typing inside inputs)
    window.addEventListener("keydown", (e) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (!isLoggedIn) return;

      const k = e.key.toLowerCase();
      if (ui.handleShortcut(k)) return;
      if (k === " " || k === "1") {
        combat.triggerAttack(document.querySelectorAll<HTMLElement>(".slot")[0], 1.0);
        return;
      }
      if (/^[2-9]$/.test(k) || k === "0") {
        const idx = k === "0" ? 9 : Number(k) - 1;
        const slot = document.querySelectorAll<HTMLElement>(".slot")[idx];
        combat.triggerAttack(slot, 1.25);
        return;
      }
      if (k === "escape") {
        combat.setTargetSelected(false);
        return;
      }
      playerCtrl.setKeyDown(e.key);
    });
    window.addEventListener("keyup", (e) => playerCtrl.setKeyUp(e.key));
    window.addEventListener("blur", () => playerCtrl.clearInputs());

    // Pointer click: target selection or click-to-move
    scene.onPointerObservable.add((pi) => {
      if (!isLoggedIn) return;
      if (pi.type === PointerEventTypes.POINTERDOWN && pi.event.button === 0) {
        (scene as unknown as { _downX?: number; _downY?: number })._downX = pi.event.clientX;
        (scene as unknown as { _downX?: number; _downY?: number })._downY = pi.event.clientY;
      } else if (pi.type === PointerEventTypes.POINTERUP && pi.event.button === 0) {
        const s = scene as unknown as { _downX?: number; _downY?: number };
        const dx = Math.abs(pi.event.clientX - (s._downX ?? pi.event.clientX));
        const dy = Math.abs(pi.event.clientY - (s._downY ?? pi.event.clientY));
        if (dx < 5 && dy < 5) {
          const mobPick = scene.pick(scene.pointerX, scene.pointerY, (m) => combat.isTargetMesh(m));
          if (mobPick && mobPick.hit && mobPick.pickedMesh) {
            combat.selectTargetByMesh(mobPick.pickedMesh);
            return;
          }
          const pick = scene.pick(
            scene.pointerX,
            scene.pointerY,
            (m) => m.name.includes("terrain_") || (m.metadata as { objId?: number } | undefined)?.objId === 587
          );
          if (pick && pick.hit && pick.pickedPoint) {
            playerCtrl.setMoveTarget(pick.pickedPoint);
            clickRing.position.set(pick.pickedPoint.x, pick.pickedPoint.y + 0.6, pick.pickedPoint.z);
            clickRing.isVisible = true;
            cameraCtrl.setFollowEnabled(true);
          }
        }
      }
    });

    let lastMinimapMs = 0;
    // Main simulation loop
    scene.onBeforeRenderObservable.add(() => {
      const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
      const moved = playerCtrl.update(dt, camera, scene, isLoggedIn);
      if (moved) {
        void worldLoader.syncStreaming(scene, warriorRoot.position.x, warriorRoot.position.z, {
          pickableObjects: false,
          collisionSystem,
        });
        gwClient.sendMoveSync(warriorRoot.position.x, warriorRoot.position.y, warriorRoot.position.z);
        cameraCtrl.setFollowEnabled(true);
      }
      if (isLoggedIn) {
        for (const mob of monsters) {
          mob.update(dt, warriorRoot.position);
        }
      }
      if (!playerCtrl.getMoveTarget() && clickRing.isVisible) {
        clickRing.isVisible = false;
      }
      cameraCtrl.update(dt, warriorRoot.position, scene, isLoggedIn);

      if (clickRing.isVisible) {
        const s = 1.0 + Math.sin(performance.now() * 0.008) * 0.12;
        clickRing.scaling.set(s, 1, s);
      }
      const nowMs = performance.now();
      if (isLoggedIn && nowMs - lastMinimapMs >= 100) {
        lastMinimapMs = nowMs;
        const reg = worldLoader.getRegionAt(warriorRoot.position.x, warriorRoot.position.z);
        ui.updateMinimap(
          warriorRoot.position.x,
          warriorRoot.position.z,
          warriorRoot.rotation.y,
          ghostRoot.position.x,
          ghostRoot.position.z,
          reg
        );
        if (p1jPanel) {
          const memMb = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
            ? `${((performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1048576).toFixed(1)} MB`
            : "N/A";
          p1jPanel.textContent =
            `Phase 1K | Region: (${reg.rx},${reg.rz}) ID=${reg.wRegionID} | Loaded: ${worldLoader.getLoadedRegionCount()} [${worldLoader.getLoadedRegionKeys().join(",")}] | ` +
            `Active Meshes: ${scene.getActiveMeshes().length} | DC: ${dcVal.textContent} | FPS: ${fpsVal.textContent} | ` +
            `Entities: ${1 + npcs.length + monsters.length + 1} | AABBs: ${collisionSystem.getBoxCount()} | Heap: ${memMb}`;
        }
      }
    });

    setProgress(100, "World ready — click Connect to enter Jangan!");
    loadingOverlay.classList.add("hidden");

    document.querySelectorAll<HTMLElement>(".slot").forEach((slot, idx) => {
      slot.addEventListener("click", () => {
        if (!isLoggedIn) return;
        combat.triggerAttack(slot, idx === 0 ? 1.0 : 1.25);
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
      if (key === "warrior" && warriorRootRef) {
        cameraCtrl.setGameplayZoomLimits(true);
        cameraCtrl.snapBehindCharacter(warriorRootRef.position, warriorRootRef.rotation.y, 62);
      } else if (key === "terrain") {
        cameraCtrl.setFollowEnabled(false);
        cameraCtrl.setGameplayZoomLimits(false);
        cameraCtrl.focusPoint(anchors.terrain.target, anchors.terrain.radius, -Math.PI / 3.85, Math.PI / 2.75);
      } else {
        cameraCtrl.setFollowEnabled(false);
        cameraCtrl.setGameplayZoomLimits(false);
        cameraCtrl.focusPoint(anchors[key].target, anchors[key].radius);
      }
    });
  });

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
