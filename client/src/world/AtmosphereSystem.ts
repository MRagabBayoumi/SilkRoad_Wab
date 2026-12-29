import {
  Camera,
  Color3,
  Color4,
  DirectionalLight,
  HemisphericLight,
  ImageProcessingConfiguration,
  MeshBuilder,
  ParticleSystem,
  PointLight,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Texture,
  Vector3,
} from "@babylonjs/core";

export interface AtmosphereHandle {
  shadowGen: ShadowGenerator;
  dispose: () => void;
}

/**
 * Configures Silkroad daytime sky dome, sun/hemisphere lighting, shadows,
 * ACES filmic post-processing, and Jangan fountain/water effects.
 */
export function setupJanganAtmosphere(scene: Scene, camera: Camera): AtmosphereHandle {
  scene.clearColor = new Color4(0.36, 0.66, 0.94, 1.0);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.00014;
  scene.fogColor = new Color3(0.68, 0.82, 0.94);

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

  const hemi = new HemisphericLight("hemiLight", new Vector3(0, 1, 0), scene);
  hemi.intensity = 1.0;
  hemi.diffuse = new Color3(0.96, 0.98, 1.0);
  hemi.groundColor = new Color3(0.48, 0.42, 0.32);

  const sun = new DirectionalLight("sunLight", new Vector3(-0.55, -0.82, -0.42), scene);
  sun.position = new Vector3(1350, 720, 1280);
  sun.intensity = 1.65;
  sun.diffuse = new Color3(1.0, 0.93, 0.78);
  sun.specular = new Color3(1.0, 0.96, 0.85);

  const shadowGen = new ShadowGenerator(1024, sun);
  shadowGen.usePercentageCloserFiltering = true;
  shadowGen.filteringQuality = ShadowGenerator.QUALITY_LOW;
  shadowGen.bias = 0.001;
  shadowGen.normalBias = 0.05;
  shadowGen.darkness = 0.38;

  // Lightweight built-in ACES tone mapping (avoids multi-pass DefaultRenderingPipeline overhead)
  scene.imageProcessingConfiguration.toneMappingEnabled = true;
  scene.imageProcessingConfiguration.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  scene.imageProcessingConfiguration.exposure = 1.12;
  scene.imageProcessingConfiguration.contrast = 1.15;

  return {
    shadowGen,
    dispose: () => {
      shadowGen.dispose();
    },
  };
}

/**
 * Adds authentic Silkroad water surface & mist spray around Jangan's Dragon Fountain
 * and surrounding Jangan canal/moat trenches using extracted water101.png.
 */
export function setupJanganWaterEffects(scene: Scene, dragonX = 1008.3, groundY = -33.0, dragonZ = 842.0): void {
  // Animated fountain basin water surface inside the octagonal dragon railing
  const waterDisc = MeshBuilder.CreateDisc("dragonBasinWater", { radius: 60, tessellation: 32 }, scene);
  waterDisc.rotation.x = Math.PI / 2;
  waterDisc.position = new Vector3(dragonX, groundY + 0.35, dragonZ);
  const waterMat = new StandardMaterial("janganWaterMat", scene);
  const waterTex = new Texture("/assets/water101.png", scene, false, false);
  waterTex.uScale = 4;
  waterTex.vScale = 4;
  waterMat.diffuseTexture = waterTex;
  waterMat.alpha = 0.78;
  waterMat.specularColor = new Color3(0.45, 0.55, 0.65);
  waterMat.emissiveColor = new Color3(0.08, 0.16, 0.22);
  waterDisc.material = waterMat;
  waterDisc.isPickable = false;

  scene.onBeforeRenderObservable.add(() => {
    const dt = scene.getEngine().getDeltaTime() * 0.00004;
    waterTex.uOffset = (waterTex.uOffset + dt) % 1;
    waterTex.vOffset = (waterTex.vOffset + dt * 0.7) % 1;
  });

  // Fine fountain mist particles (natural spray without oversized white orbs)
  const mistCanvas = document.createElement("canvas");
  mistCanvas.width = 64;
  mistCanvas.height = 64;
  const mctx = mistCanvas.getContext("2d")!;
  const grad = mctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, "rgba(220, 244, 255, 0.34)");
  grad.addColorStop(0.5, "rgba(185, 224, 245, 0.14)");
  grad.addColorStop(1, "rgba(180, 220, 245, 0.0)");
  mctx.fillStyle = grad;
  mctx.fillRect(0, 0, 64, 64);

  const spray = new ParticleSystem("dragonFountainSpray", 70, scene);
  spray.particleTexture = new Texture(mistCanvas.toDataURL("image/png"), scene);
  spray.emitter = new Vector3(dragonX, groundY + 4, dragonZ);
  spray.minEmitBox = new Vector3(-16, 0, -16);
  spray.maxEmitBox = new Vector3(16, 3, 16);
  spray.color1 = new Color4(0.88, 0.96, 1.0, 0.22);
  spray.color2 = new Color4(0.72, 0.88, 0.98, 0.12);
  spray.colorDead = new Color4(0.85, 0.95, 1.0, 0.0);
  spray.minSize = 1.0;
  spray.maxSize = 2.6;
  spray.minLifeTime = 0.55;
  spray.maxLifeTime = 1.05;
  spray.emitRate = 28;
  spray.direction1 = new Vector3(-4, 8, -4);
  spray.direction2 = new Vector3(4, 14, 4);
  spray.gravity = new Vector3(0, -14, 0);
  spray.start();

  const warmGlow = new PointLight("dragonWarmGlow", new Vector3(dragonX, groundY + 42, dragonZ), scene);
  warmGlow.diffuse = new Color3(1.0, 0.84, 0.46);
  warmGlow.intensity = 1.05;
  warmGlow.range = 160;
}
