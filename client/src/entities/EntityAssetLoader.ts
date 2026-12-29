import {
  AbstractMesh,
  AnimationGroup,
  Scene,
  SceneLoader,
  ShadowGenerator,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";

export interface LoadedEntityAsset {
  root: AbstractMesh;
  meshes: AbstractMesh[];
  animationGroups: AnimationGroup[];
}

/**
 * Loads original converted entity GLBs (/assets/entities/*.glb) cleanly,
 * configures shadow casting, and returns isolated mesh/animation handles.
 */
export class EntityAssetLoader {
  public async loadEntity(
    scene: Scene,
    glbUrl: string,
    shadowGen?: ShadowGenerator
  ): Promise<LoadedEntityAsset> {
    const lastSlash = glbUrl.lastIndexOf("/");
    const rootUrl = lastSlash >= 0 ? glbUrl.slice(0, lastSlash + 1) : "/";
    const fileName = lastSlash >= 0 ? glbUrl.slice(lastSlash + 1) : glbUrl;

    const res = await SceneLoader.ImportMeshAsync("", rootUrl, fileName, scene);
    const root = res.meshes[0];
    root.rotationQuaternion = null;

    for (const m of res.meshes) {
      if (m.getTotalVertices() > 0 && shadowGen) {
        shadowGen.addShadowCaster(m, false);
      }
    }

    return {
      root,
      meshes: res.meshes,
      animationGroups: res.animationGroups,
    };
  }
}
