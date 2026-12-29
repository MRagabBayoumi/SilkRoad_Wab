import "./style.css";
import {
  ArcRotateCamera,
  Color3,
  Color4,
  Engine,
  MeshBuilder,
  Matrix,
  ParticleSystem,
  Ray,
  Scene,
  SceneInstrumentation,
  SceneLoader,
  StandardMaterial,
  Texture,
  Vector3,
  WebGPUEngine,
  AbstractEngine,
  AbstractMesh,
  PointerEventTypes,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";
import { AnimationController } from "./animation/AnimationController";
import { attachWeaponToBone, CHINESE_SPEAR_ATTACHMENT } from "./equipment/WeaponAttachment";
import { GatewayClient } from "./network/GatewayClient";
import { JanganWorldLoader, setupJanganAtmosphere } from "./world/JanganWorldLoader";
import { CollisionSystem } from "./world/CollisionSystem";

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
  const gwClient = new GatewayClient("ws://127.0.0.1:8090/ws", {
    onWelcome: (_mode, gatewayOnline) => {
      const srvEl = document.getElementById("selectedServer");
      if (srvEl) srvEl.textContent = gatewayOnline ? "Nile SRO · LIVE vSRO" : "Nile SRO · Local Sim";
    },
    onLoginOk: (_mode, charName) => {
      const nameEl = document.querySelector(".char-name");
      if (nameEl) nameEl.innerHTML = `${charName} <span class="lv">Lv. 80</span>`;
      isLoggedIn = true;
      loginScreen.classList.add("hidden");
      hud.classList.remove("hidden");
      if (!musicMuted && bgMusic.paused) bgMusic.play().catch(() => {});
    },
  });
  gwClient.connect();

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
  });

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

  const scene = new Scene(engine);
  scene.skipPointerMovePicking = true;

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

  const { shadowGen } = setupJanganAtmosphere(scene, camera);

  const instrumentation = new SceneInstrumentation(scene);
  instrumentation.captureFrameTime = false;

  const anchors: Record<FocusTarget, { target: Vector3; radius: number }> = {
    terrain: { target: new Vector3(960, 40, 960), radius: 1400 },
    warrior: { target: new Vector3(960, 20, 960), radius: 45 },
    stoneghost: { target: new Vector3(1010, 20, 960), radius: 55 },
  };

  try {
    const collisionSystem = new CollisionSystem();
    await collisionSystem.load("/assets/jangan_collision.json");

    const worldLoader = new JanganWorldLoader();
    await worldLoader.loadWorld(scene, {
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
    warriorRoot.position = new Vector3(960, warriorGroundY, 960);
    warriorRoot.rotationQuaternion = null;
    warriorRoot.rotation = new Vector3(0, 0, 0);
    anchors.warrior = { target: new Vector3(960, warriorGroundY + 10, 960), radius: 42 };

    // Wire real Silkroad .ban AnimationGroups via AnimationController
    warriorRes.meshes.forEach((m) => {
      if (m.getTotalVertices() > 0) shadowGen.addShadowCaster(m, false);
    });
    const warriorAnim = new AnimationController(warriorRes.animationGroups, {
      blendingSpeed: 0.14,
      baseWalkSpeed: 35,
      baseRunSpeed: 75,
      onMissingClip: (st, clip) => console.warn(`[Warrior] Missing clip '${clip}' for state ${st}`),
    });

    // Equip real Degree 8 Chinese Spear (res/item/china/weapon/spear_08.bsr) on Bip01 R Hand
    try {
      const spearRes = await SceneLoader.ImportMeshAsync("", "/assets/", "ch_spear.glb", scene);
      attachWeaponToBone(spearRes.meshes, warriorRes.transformNodes, CHINESE_SPEAR_ATTACHMENT, shadowGen);
    } catch (ex) {
      console.warn("Could not equip ch_spear.glb:", ex);
    }
    warriorAnim.setState("IDLE");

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

      warriorAnim.setState("ATTACK", 1.0, true);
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
          ghostAnim.setState("DIE", 1.0, true);
          targetRing.isVisible = false;
          playerXp = Math.min(99.9, playerXp + 6.4);
          updatePlayerBars();
          spawnFloatingText(warriorRoot.position.add(new Vector3(0, 22, 0)), "+6.4% XP", "xp");
          setTimeout(() => {
            ghostHp = GHOST_MAX_HP;
            ghostAlive = true;
            ghostRoot.setEnabled(true);
            ghostAnim.setState("IDLE", 1.0, true);
            updateTargetHud();
          }, 4000);
        } else {
          ghostAnim.setState("HIT", 1.0, true);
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
    ghostMeshSet = new Set(ghostRes.meshes);

    // Keep groundY alias for initial terrain camera target
    const groundY = warriorGroundY;

    // Ground click-to-move marker ring
    const clickRing = MeshBuilder.CreateTorus("clickMoveRing", { diameter: 14, thickness: 0.7, tessellation: 24 }, scene);
    const ringMat = new StandardMaterial("clickRingMat", scene);
    ringMat.emissiveColor = new Color3(1.0, 0.85, 0.28);
    ringMat.disableLighting = true;
    ringMat.alpha = 0.85;
    clickRing.material = ringMat;
    clickRing.isPickable = false;
    clickRing.isVisible = false;

    anchors.terrain = { target: new Vector3(960, groundY + 26, 960), radius: 490 };
    camera.alpha = -Math.PI / 3.85;
    camera.beta = Math.PI / 2.75;
    camera.setTarget(anchors.terrain.target);
    camera.radius = anchors.terrain.radius;

    const resolveCollision = (x: number, z: number, radius = 6.0, y = 0) => collisionSystem.resolve(x, z, radius, y);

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
    const RUN_SPEED = 75;
    const WALK_SPEED = 35;
    let walkToggle = false;
    window.addEventListener("keydown", (e) => {
      if (e.key === "Shift") walkToggle = true;
    });
    window.addEventListener("keyup", (e) => {
      if (e.key === "Shift") walkToggle = false;
    });
    const sampleYFast = (x: number, z: number): number => {
      const terrainY = worldLoader.sampleGroundY(x, z);
      const ray = new Ray(new Vector3(x, 200, z), new Vector3(0, -1, 0), 400);
      const hit = scene.pickWithRay(ray, (m) => (m.metadata as { objId?: number } | undefined)?.objId === 587);
      if (hit && hit.hit && hit.pickedPoint) {
        return Math.max(terrainY, hit.pickedPoint.y);
      }
      return terrainY;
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
        const activeSpeed = walkToggle ? WALK_SPEED : RUN_SPEED;
        const rawX = warriorRoot.position.x + moveDir.x * activeSpeed * dt;
        const rawZ = warriorRoot.position.z + moveDir.z * activeSpeed * dt;
        const solved = resolveCollision(rawX, rawZ, 6.0, warriorRoot.position.y);
        const nextX = solved.x;
        const nextZ = solved.z;
        const groundAt = sampleYFast(nextX, nextZ);
        warriorRoot.position.set(nextX, groundAt, nextZ);
        warriorAnim.updateLocomotion(activeSpeed);
        worldLoader.updateStreaming(nextX, nextZ);
        gwClient.sendMoveSync(nextX, groundAt, nextZ);
        warriorRoot.rotation.y = Math.atan2(moveDir.x, moveDir.z);
        anchors.warrior.target.set(nextX, groundAt + 10, nextZ);
        if (followPlayer) {
          camera.setTarget(Vector3.Lerp(camera.target, anchors.warrior.target, 0.08));
        }
      } else {
        warriorAnim.updateLocomotion(0);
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
