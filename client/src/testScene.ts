import {
  AbstractEngine,
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  HemisphericLight,
  MeshBuilder,
  Scene,
  SceneLoader,
  StandardMaterial,
  Vector3,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";
import { AnimationController, AnimationState } from "./animation/AnimationController";
import { attachWeaponToBone, CHINESE_SPEAR_ATTACHMENT } from "./equipment/WeaponAttachment";

/**
 * Dedicated Phase 1A visual validation scene (?test=phase1a).
 * Displays the Chinese Warrior (with spear) and Stone Ghost side by side
 * with direct state buttons for IDLE, WALK, RUN, ATTACK, HIT, DIE.
 */
export async function runPhase1ATestScene(canvas: HTMLCanvasElement, engine: AbstractEngine): Promise<void> {
  document.getElementById("loginScreen")?.classList.add("hidden");
  document.getElementById("hud")?.classList.add("hidden");

  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.14, 0.17, 0.22, 1.0);

  const camera = new ArcRotateCamera("testCam", -Math.PI / 2.4, Math.PI / 2.6, 56, new Vector3(12, 10, 0), scene);
  camera.attachControl(canvas, true);
  camera.minZ = 0.5;

  const hemi = new HemisphericLight("testHemi", new Vector3(0, 1, 0), scene);
  hemi.intensity = 1.0;
  const sun = new DirectionalLight("testSun", new Vector3(-0.5, -1, -0.4), scene);
  sun.intensity = 1.4;

  const ground = MeshBuilder.CreateGround("testGround", { width: 120, height: 120 }, scene);
  const gMat = new StandardMaterial("testGroundMat", scene);
  gMat.diffuseColor = new Color3(0.28, 0.30, 0.24);
  gMat.specularColor = new Color3(0.05, 0.05, 0.05);
  ground.material = gMat;

  const warriorRes = await SceneLoader.ImportMeshAsync("", "/assets/", "chinaman_warrior.glb", scene);
  warriorRes.meshes[0].position = new Vector3(0, 0, 0);
  const spearRes = await SceneLoader.ImportMeshAsync("", "/assets/", "ch_spear.glb", scene);
  const spearAttached = attachWeaponToBone(spearRes.meshes, warriorRes.transformNodes, CHINESE_SPEAR_ATTACHMENT);
  const warriorAnim = new AnimationController(warriorRes.animationGroups);
  warriorAnim.setState("IDLE");

  const ghostRes = await SceneLoader.ImportMeshAsync("", "/assets/", "stoneghost.glb", scene);
  ghostRes.meshes[0].position = new Vector3(26, 0, 0);
  const ghostAnim = new AnimationController(ghostRes.animationGroups);
  ghostAnim.setState("IDLE");

  // Minimal floating test bar
  const bar = document.createElement("div");
  bar.id = "phase1aTestBar";
  bar.style.cssText =
    "position:fixed;top:12px;left:12px;z-index:9999;background:rgba(15,15,20,0.92);border:1px solid #c9a252;padding:10px 14px;border-radius:6px;color:#f3e2bc;font-family:Segoe UI,sans-serif;font-size:12px;";
  bar.innerHTML = `
    <div style="font-weight:700;margin-bottom:6px;color:#ffd97d">Phase 1A Animation Validation · Spear=${spearAttached ? "OK" : "FAIL"}</div>
    <div id="p1aInfo" style="margin-bottom:8px;color:#cbb994">
      Warrior clips: ${warriorAnim.getAvailableClips().join(", ")} | Ghost clips: ${ghostAnim.getAvailableClips().join(", ")}
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      ${(["IDLE", "WALK", "RUN", "ATTACK", "HIT", "DIE"] as AnimationState[])
        .map((st) => `<button data-p1a="${st}" style="padding:4px 10px;background:#2f2416;color:#ffe3a3;border:1px solid #9c7a3c;cursor:pointer">${st}</button>`)
        .join("")}
    </div>
  `;
  document.body.appendChild(bar);

  bar.querySelectorAll<HTMLButtonElement>("[data-p1a]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const st = btn.dataset.p1a as AnimationState;
      warriorAnim.setState(st, 1.0, true);
      ghostAnim.setState(st, 1.0, true);
    });
  });

  engine.runRenderLoop(() => scene.render());
  window.addEventListener("resize", () => engine.resize());
}
