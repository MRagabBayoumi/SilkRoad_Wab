import {
  AbstractEngine,
  ArcRotateCamera,
  PointerEventTypes,
  Scene,
  SceneInstrumentation,
  Vector3,
} from "@babylonjs/core";
import { JanganObjectInstance, JanganWorldLoader, setupJanganAtmosphere } from "./JanganWorldLoader";

type JanganViewKey = "aerial" | "entrance" | "plaza" | "buildings" | "street" | "terrain";

/**
 * Dedicated Phase 1B Visual Validation Scene (?test=jangan).
 * Runs offline without any vSRO server connection.
 * Provides free camera (WASD + Orbit + Zoom), preset viewpoints, asset stats,
 * object coordinate inspection on click, and error reporting.
 */
export async function runJanganTestScene(canvas: HTMLCanvasElement, engine: AbstractEngine): Promise<void> {
  document.getElementById("loginScreen")?.classList.add("hidden");
  document.getElementById("hud")?.classList.add("hidden");
  document.getElementById("loadingOverlay")?.classList.add("hidden");

  const scene = new Scene(engine);
  const camera = new ArcRotateCamera("janganTestCam", -Math.PI / 3.85, Math.PI / 2.75, 520, new Vector3(960, 40, 960), scene);
  camera.attachControl(canvas, true);
  camera.minZ = 1;
  camera.maxZ = 18000;
  camera.wheelDeltaPercentage = 0.03;
  camera.lowerRadiusLimit = 10;
  camera.upperRadiusLimit = 6000;
  camera.upperBetaLimit = Math.PI / 2.02;

  setupJanganAtmosphere(scene, camera);
  const instrumentation = new SceneInstrumentation(scene);
  instrumentation.captureFrameTime = false;

  // Overlay HUD for ?test=jangan
  const panel = document.createElement("div");
  panel.id = "janganTestPanel";
  panel.style.cssText =
    "position:fixed;top:12px;left:12px;z-index:9999;max-width:440px;background:rgba(16,14,11,0.92);border:1px solid #c9a252;padding:10px 14px;border-radius:6px;color:#f3e2bc;font-family:Segoe UI,sans-serif;font-size:12px;box-shadow:0 6px 20px rgba(0,0,0,0.65);";
  panel.innerHTML = `
    <div style="font-weight:700;color:#ffd97d;margin-bottom:4px">Phase 1B — Jangan World Reconstruction (?test=jangan)</div>
    <div id="jStatus" style="color:#e0cfa9;margin-bottom:6px">Initializing...</div>
    <div id="jCounts" style="color:#bfa674;margin-bottom:6px">Terrain: -- | Models: -- | Instances: -- | Missing: --</div>
    <div id="jPerf" style="color:#9ad1ff;margin-bottom:8px">FPS: -- | Draw Calls: -- | Meshes: --</div>
    <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px">
      <button data-jview="aerial" class="sro-btn">Aerial</button>
      <button data-jview="entrance" class="sro-btn">Entrance</button>
      <button data-jview="plaza" class="sro-btn">Central Plaza</button>
      <button data-jview="buildings" class="sro-btn">Buildings</button>
      <button data-jview="street" class="sro-btn">Street</button>
      <button data-jview="terrain" class="sro-btn">Terrain</button>
    </div>
    <div id="jInspect" style="padding:6px 8px;background:rgba(0,0,0,0.35);border:1px solid #59492c;border-radius:4px;font-size:11px;color:#ffe3a3">
      Click any building/object to inspect its ID, .bsr, and (X, Y, Z) coordinates. WASD + Drag + Scroll to fly.
    </div>
    <div id="jErrors" style="margin-top:6px;color:#ff8a8a;font-size:11px;max-height:70px;overflow:auto"></div>
  `;
  document.body.appendChild(panel);

  const jStatus = document.getElementById("jStatus")!;
  const jCounts = document.getElementById("jCounts")!;
  const jPerf = document.getElementById("jPerf")!;
  const jInspect = document.getElementById("jInspect")!;
  const jErrors = document.getElementById("jErrors")!;

  const loader = new JanganWorldLoader();
  const stats = await loader.loadWorld(scene, {
    pickableObjects: true,
    onProgress: (pct, text, st) => {
      jStatus.textContent = `[${pct}%] ${text}`;
      jCounts.textContent = `Terrain: ${st.terrainRegionsLoaded}/6 | Models: ${st.loadedModels}/${st.totalModels} | Instances: ${st.placedInstances}/${st.totalInstances} | Failed: ${st.failedModels} (Manifest skipped: ${st.manifestFailedModels})`;
    },
  });

  if (stats.errors.length > 0) {
    jErrors.textContent = `Errors (${stats.errors.length}): ${stats.errors.slice(0, 5).join(" | ")}`;
  } else {
    jErrors.style.color = "#8ce08a";
    jErrors.textContent = "Errors: 0";
  }

  const plazaY = Math.max(loader.sampleGroundY(960, 960), -33.0);
  const views: Record<JanganViewKey, { target: Vector3; alpha: number; beta: number; radius: number }> = {
    aerial: { target: new Vector3(960, plazaY + 40, 960), alpha: -Math.PI / 3.5, beta: Math.PI / 3.6, radius: 1650 },
    entrance: { target: new Vector3(860, Math.max(loader.sampleGroundY(860, -155), -33.0) + 45, -155), alpha: -Math.PI / 2, beta: Math.PI / 2.6, radius: 260 },
    plaza: { target: new Vector3(960, plazaY + 24, 960), alpha: -Math.PI / 3.85, beta: Math.PI / 2.75, radius: 260 },
    buildings: { target: new Vector3(720, Math.max(loader.sampleGroundY(720, 1220), -33.0) + 35, 1220), alpha: -Math.PI / 4, beta: Math.PI / 2.6, radius: 320 },
    street: { target: new Vector3(960, plazaY + 18, 760), alpha: -Math.PI / 2, beta: Math.PI / 2.35, radius: 120 },
    terrain: { target: new Vector3(-600, loader.sampleGroundY(-600, 600) + 40, 600), alpha: -Math.PI / 3, beta: Math.PI / 3.2, radius: 1200 },
  };

  const applyView = (key: JanganViewKey) => {
    const v = views[key];
    camera.setTarget(v.target.clone());
    camera.alpha = v.alpha;
    camera.beta = v.beta;
    camera.radius = v.radius;
  };
  applyView("aerial");

  panel.querySelectorAll<HTMLButtonElement>("[data-jview]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyView(btn.dataset.jview as JanganViewKey);
    });
  });

  // Free camera WASD movement
  const keys = new Set<string>();
  window.addEventListener("keydown", (e) => keys.add(e.key.toLowerCase()));
  window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));

  scene.onBeforeRenderObservable.add(() => {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
    const spd = (keys.has("shift") ? 650 : 220) * dt;
    const fwd = camera.getForwardRay().direction.clone();
    fwd.y = 0;
    if (fwd.lengthSquared() > 1e-6) fwd.normalize();
    const right = Vector3.Cross(Vector3.Up(), fwd).normalize();
    if (keys.has("w") || keys.has("arrowup")) camera.target.addInPlace(fwd.scale(spd));
    if (keys.has("s") || keys.has("arrowdown")) camera.target.subtractInPlace(fwd.scale(spd));
    if (keys.has("d") || keys.has("arrowright")) camera.target.addInPlace(right.scale(spd));
    if (keys.has("a") || keys.has("arrowleft")) camera.target.subtractInPlace(right.scale(spd));
  });

  // Object click inspection
  scene.onPointerObservable.add((pi) => {
    if (pi.type === PointerEventTypes.POINTERUP && pi.event.button === 0) {
      const pick = scene.pick(scene.pointerX, scene.pointerY);
      if (pick && pick.hit && pick.pickedMesh) {
        const meta = pick.pickedMesh.metadata as JanganObjectInstance | undefined;
        if (meta && meta.bsr) {
          jInspect.textContent = `Object #${meta.objId} | ${meta.bsr} | Region (${meta.region}) | Pos (${meta.x}, ${meta.y}, ${meta.z}) | θ=${meta.theta}`;
        } else if (pick.pickedPoint) {
          jInspect.textContent = `Terrain ${pick.pickedMesh.name} | Point (${pick.pickedPoint.x.toFixed(1)}, ${pick.pickedPoint.y.toFixed(1)}, ${pick.pickedPoint.z.toFixed(1)})`;
        }
      }
    }
  });

  setInterval(() => {
    jPerf.textContent = `FPS: ${engine.getFps().toFixed(0)} | Draw Calls: ${instrumentation.drawCallsCounter.current} | Active Meshes: ${scene.getActiveMeshes().length}`;
  }, 300);

  engine.runRenderLoop(() => scene.render());
  window.addEventListener("resize", () => engine.resize());
}
