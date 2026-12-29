import { AbstractMesh, Vector3 } from "@babylonjs/core";
import { AnimationController } from "../animation/AnimationController";
import { LoadedEntityAsset } from "./EntityAssetLoader";
import { isInsideJanganTerrainBounds, SampleSpawnRecord } from "./SpawnDataLoader";

/**
 * Stationary NPC controller backed by verified vSRO 1.188 spawn data.
 * Plays only animation clips that actually exist on the NPC GLB.
 */
export class NPCController {
  public readonly record: SampleSpawnRecord;
  public readonly root: AbstractMesh;
  public readonly anim: AnimationController;

  constructor(
    record: SampleSpawnRecord,
    asset: LoadedEntityAsset,
    sampleGroundY: (x: number, z: number) => number
  ) {
    this.record = record;
    this.root = asset.root;

    const { x, y, z } = record.worldPos;
    const groundedY = isInsideJanganTerrainBounds(x, z)
      ? Math.max(sampleGroundY(x, z), y)
      : y;

    this.root.position = new Vector3(x, groundedY, z);
    this.root.rotation = new Vector3(0, record.yawRad, 0);

    this.anim = new AnimationController(asset.animationGroups, {
      blendingSpeed: 0.14,
      onMissingClip: (st, clip) =>
        console.warn(`[NPC:${record.codename}] Missing clip '${clip}' for state ${st}`),
    });

    if (this.anim.hasClip("IDLE")) {
      this.anim.setState("IDLE", 1.0, true);
    }
  }

  public dispose(): void {
    this.anim.dispose();
  }
}
