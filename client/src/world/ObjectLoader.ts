import {
  AbstractMesh,
  Matrix,
  Mesh,
  PBRMaterial,
  Quaternion,
  Scene,
  SceneLoader,
  TransformNode,
  Vector3,
} from "@babylonjs/core";
import { CollisionSystem } from "./CollisionSystem";

export interface JanganObjectInstance {
  objId: number;
  bsr: string;
  x: number;
  y: number;
  z: number;
  theta: number;
  region: string;
}

export interface JanganObjectManifest {
  phase: string;
  regions: string[];
  totalModels: number;
  totalInstances: number;
  failedModels: number;
  models: Record<string, { url: string; bsr: string; sizeBytes: number }>;
  instances: JanganObjectInstance[];
}

export interface ObjectLoadResult {
  totalModels: number;
  loadedModels: number;
  failedModels: number;
  manifestFailedModels: number;
  totalInstances: number;
  placedInstances: number;
}

const ALPHA_MAT_RE =
  /alpha|leaf|leaves|tree|grass|plant|vine|flower|branch|weed|bush|bamboo|reed|foliage|canopy|fern|moss|petal|ivy/i;

/**
 * Loads Jangan static world objects (.o2 + object.ifo) using GPU ThinInstances
 * for repeated models (trees, lanterns, walls, props) to keep Draw Calls < 250,
 * while preserving walkable plaza meshes and AABB colliders.
 */
export class ObjectLoader {
  private regionNodes = new Map<string, AbstractMesh[]>();

  public async load(
    scene: Scene,
    options: {
      pickableObjects: boolean;
      collisionSystem?: CollisionSystem;
      onModelLoaded?: (res: ObjectLoadResult) => void;
    },
    errors: string[]
  ): Promise<ObjectLoadResult> {
    const result: ObjectLoadResult = {
      totalModels: 0,
      loadedModels: 0,
      failedModels: 0,
      manifestFailedModels: 0,
      totalInstances: 0,
      placedInstances: 0,
    };

    const objRes = await fetch("/assets/jangan_objects.json");
    if (!objRes.ok) {
      errors.push(`jangan_objects.json HTTP ${objRes.status}`);
      return result;
    }

    const manifest: JanganObjectManifest = await objRes.json();
    result.totalModels = manifest.totalModels;
    result.totalInstances = manifest.totalInstances;
    result.manifestFailedModels = manifest.failedModels;

    const byObjId = new Map<number, JanganObjectInstance[]>();
    for (const inst of manifest.instances) {
      let list = byObjId.get(inst.objId);
      if (!list) {
        list = [];
        byObjId.set(inst.objId, list);
      }
      list.push(inst);
    }

    // Priority streaming: load core Jangan plaza (168,97) models first
    const entries = Array.from(byObjId.entries()).sort(([, a], [, b]) => {
      const aCore = a.some((i) => i.region === "168,97") ? 0 : 1;
      const bCore = b.some((i) => i.region === "168,97") ? 0 : 1;
      return aCore - bCore;
    });

    const BATCH_SIZE = 10;
    const { pickableObjects, collisionSystem } = options;

    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
      const batch = entries.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async ([objId, instances]) => {
          const meta = manifest.models[String(objId)];
          if (!meta) return;
          try {
            const container = await SceneLoader.LoadAssetContainerAsync("/assets/objects/", `${objId}.glb`, scene);
            const isFoliage = ALPHA_MAT_RE.test(meta.bsr);
            const isGold = /dragon|gold|bronze|bell|statue|emblem/i.test(meta.bsr);
            const isWalkableFloor = objId === 587;

            for (const mat of container.materials) {
              if (mat instanceof PBRMaterial) {
                if (mat.albedoTexture) mat.albedoTexture.anisotropicFilteringLevel = 8;
                if (mat.albedoTexture && (isFoliage || ALPHA_MAT_RE.test(mat.name))) {
                  mat.albedoTexture.hasAlpha = true;
                  mat.useAlphaFromAlbedoTexture = true;
                  mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
                  mat.alphaCutOff = 0.42;
                  mat.backFaceCulling = false;
                } else if (isGold || /gold|bronze|metal/i.test(mat.name)) {
                  mat.metallic = 0.72;
                  mat.roughness = 0.28;
                } else {
                  mat.roughness = 0.76;
                  mat.metallic = 0.04;
                }
                mat.freeze();
              }
            }

            container.addAllToScene();
            const masterRoot = container.rootNodes[0] as TransformNode | undefined;
            const masterMeshes = container.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
            const rootRotQ = masterRoot?.rotationQuaternion ? masterRoot.rotationQuaternion.clone() : Quaternion.Identity();
            const rootScale = masterRoot?.scaling ? masterRoot.scaling.clone() : Vector3.One();

            // Use ThinInstances for repeated non-walkable models when picking individual instances isn't required
            const useThin = instances.length > 1 && !isWalkableFloor && !pickableObjects;

            if (useThin && masterRoot) {
              masterRoot.position.set(0, 0, 0);
              masterRoot.rotationQuaternion = null;
              masterRoot.rotation.set(0, 0, 0);
              masterRoot.scaling.set(1, 1, 1);

              const rootGltfMat = Matrix.Compose(rootScale, rootRotQ, Vector3.Zero());

              for (const m of masterMeshes) {
                const localMat = Matrix.Compose(
                  m.scaling.clone(),
                  m.rotationQuaternion ? m.rotationQuaternion.clone() : Quaternion.FromEulerVector(m.rotation),
                  m.position.clone()
                );
                const gltfToMesh = localMat.multiply(rootGltfMat);

                m.position.set(0, 0, 0);
                m.rotationQuaternion = null;
                m.rotation.set(0, 0, 0);
                m.scaling.set(1, 1, 1);
                m.isPickable = false;

                const matrices = new Float32Array(instances.length * 16);
                const localBb = m.getBoundingInfo().boundingBox;
                const skipCol = isFoliage || /floor|road|bridge|stair|step|grass|weed|flower|roof/i.test(m.name);

                for (let idx = 0; idx < instances.length; idx++) {
                  const inst = instances[idx];
                  const worldInstMat = Matrix.Compose(
                    Vector3.One(),
                    Quaternion.RotationYawPitchRoll(-inst.theta, 0, 0),
                    new Vector3(inst.x, inst.y, inst.z)
                  );
                  const finalMat = gltfToMesh.multiply(worldInstMat);
                  finalMat.copyToArray(matrices, idx * 16);

                  if (collisionSystem && !skipCol) {
                    const minW = Vector3.TransformCoordinates(localBb.minimum, finalMat);
                    const maxW = Vector3.TransformCoordinates(localBb.maximum, finalMat);
                    const loX = Math.min(minW.x, maxW.x), hiX = Math.max(minW.x, maxW.x);
                    const loY = Math.min(minW.y, maxW.y), hiY = Math.max(minW.y, maxW.y);
                    const loZ = Math.min(minW.z, maxW.z), hiZ = Math.max(minW.z, maxW.z);
                    if (hiY - loY >= 3.0 && hiX - loX >= 1.5 && hiZ - loZ >= 1.5 && hiX - loX < 260 && hiZ - loZ < 260) {
                      collisionSystem.addBox({ minX: loX, maxX: hiX, minZ: loZ, maxZ: hiZ, minY: loY, maxY: hiY });
                    }
                  }
                }

                m.thinInstanceSetBuffer("matrix", matrices, 16, true);
                m.thinInstanceRefreshBoundingInfo(true);
                m.doNotSyncBoundingInfo = true;
                m.freezeWorldMatrix();
              }
              result.placedInstances += instances.length;
            } else {
              // Standard InstancedMesh path (supports per-instance picking & walkable floor raycasting)
              for (let idx = 0; idx < instances.length; idx++) {
                const inst = instances[idx];
                const targetList = this.regionNodes.get(inst.region) ?? [];
                if (!this.regionNodes.has(inst.region)) this.regionNodes.set(inst.region, targetList);

                if (idx === 0 && masterRoot) {
                  const wrapper = new TransformNode(`o2_${objId}_0`, scene);
                  wrapper.position = new Vector3(inst.x, inst.y, inst.z);
                  wrapper.rotation = new Vector3(0, -inst.theta, 0);
                  masterRoot.parent = wrapper;
                  wrapper.freezeWorldMatrix();
                  masterRoot.freezeWorldMatrix();
                  for (const m of masterMeshes) {
                    m.metadata = inst;
                    m.isPickable = pickableObjects || isWalkableFloor;
                    m.computeWorldMatrix(true);
                    m.refreshBoundingInfo({});
                    if (!isWalkableFloor && collisionSystem && !isFoliage && !/floor|road|bridge|stair|step|grass|weed|flower|roof/i.test(m.name)) {
                      const bb = m.getBoundingInfo().boundingBox;
                      const sx = bb.maximumWorld.x - bb.minimumWorld.x;
                      const sy = bb.maximumWorld.y - bb.minimumWorld.y;
                      const sz = bb.maximumWorld.z - bb.minimumWorld.z;
                      if (sy >= 3.0 && sx >= 1.5 && sz >= 1.5 && sx < 260 && sz < 260) {
                        collisionSystem.addBox({
                          minX: bb.minimumWorld.x, maxX: bb.maximumWorld.x,
                          minZ: bb.minimumWorld.z, maxZ: bb.maximumWorld.z,
                          minY: bb.minimumWorld.y, maxY: bb.maximumWorld.y,
                        });
                      }
                    }
                    if (!isWalkableFloor) m.doNotSyncBoundingInfo = true;
                    m.freezeWorldMatrix();
                    targetList.push(m);
                  }
                } else {
                  const wrapper = new TransformNode(`o2_${objId}_${idx}`, scene);
                  wrapper.position = new Vector3(inst.x, inst.y, inst.z);
                  wrapper.rotation = new Vector3(0, -inst.theta, 0);
                  const anchor = new TransformNode(`o2_${objId}_${idx}_a`, scene);
                  anchor.parent = wrapper;
                  anchor.rotationQuaternion = rootRotQ.clone();
                  anchor.scaling = rootScale.clone();
                  wrapper.freezeWorldMatrix();
                  anchor.freezeWorldMatrix();

                  for (let mi = 0; mi < masterMeshes.length; mi++) {
                    const src = masterMeshes[mi];
                    const im = src.createInstance(`o2_${objId}_${idx}_m${mi}`);
                    im.parent = anchor;
                    im.position = src.position.clone();
                    im.rotationQuaternion = src.rotationQuaternion ? src.rotationQuaternion.clone() : null;
                    if (!im.rotationQuaternion) im.rotation = src.rotation.clone();
                    im.scaling = src.scaling.clone();
                    im.metadata = inst;
                    im.isPickable = pickableObjects || isWalkableFloor;
                    im.computeWorldMatrix(true);
                    im.refreshBoundingInfo({});
                    if (!isWalkableFloor && collisionSystem && !isFoliage && !/floor|road|bridge|stair|step|grass|weed|flower|roof/i.test(im.name)) {
                      const bb = im.getBoundingInfo().boundingBox;
                      const sx = bb.maximumWorld.x - bb.minimumWorld.x;
                      const sy = bb.maximumWorld.y - bb.minimumWorld.y;
                      const sz = bb.maximumWorld.z - bb.minimumWorld.z;
                      if (sy >= 3.0 && sx >= 1.5 && sz >= 1.5 && sx < 260 && sz < 260) {
                        collisionSystem.addBox({
                          minX: bb.minimumWorld.x, maxX: bb.maximumWorld.x,
                          minZ: bb.minimumWorld.z, maxZ: bb.maximumWorld.z,
                          minY: bb.minimumWorld.y, maxY: bb.maximumWorld.y,
                        });
                      }
                    }
                    if (!isWalkableFloor) im.doNotSyncBoundingInfo = true;
                    im.freezeWorldMatrix();
                    targetList.push(im);
                  }
                }
                result.placedInstances++;
              }
            }

            result.loadedModels++;
          } catch (ex) {
            result.failedModels++;
            errors.push(`objId ${objId} (${meta.bsr}): ${ex instanceof Error ? ex.message : String(ex)}`);
          }
        })
      );
      options.onModelLoaded?.({ ...result });
    }

    return result;
  }

  public updateStreaming(playerX: number, playerZ: number, maxRegionDist = 3600): void {
    for (const [regionKey, meshes] of this.regionNodes.entries()) {
      const [rxStr, rzStr] = regionKey.split(",");
      const rx = Number(rxStr);
      const rz = Number(rzStr);
      if (!Number.isFinite(rx) || !Number.isFinite(rz)) continue;
      const cx = (rx - 168) * 1920 + 960;
      const cz = (rz - 97) * 1920 + 960;
      const visible = (cx - playerX) ** 2 + (cz - playerZ) ** 2 <= maxRegionDist ** 2;
      for (const m of meshes) {
        if (m.isEnabled() !== visible) m.setEnabled(visible);
      }
    }
  }
}
