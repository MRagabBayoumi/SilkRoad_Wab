import { Scene } from "@babylonjs/core";
import { setupJanganAtmosphere, setupJanganWaterEffects } from "./AtmosphereSystem";
import { CollisionSystem } from "./CollisionSystem";
import { ObjectLoader, type JanganObjectInstance, type JanganObjectManifest } from "./ObjectLoader";
import { TerrainLoader, type JanganHeightmap } from "./TerrainLoader";

export { setupJanganAtmosphere, setupJanganWaterEffects };
export type { JanganHeightmap, JanganObjectInstance, JanganObjectManifest };

export interface JanganLoadStats {
  terrainRegionsLoaded: number;
  totalModels: number;
  loadedModels: number;
  failedModels: number;
  manifestFailedModels: number;
  totalInstances: number;
  placedInstances: number;
  errors: string[];
}

export interface JanganLoadOptions {
  pickableObjects?: boolean;
  collisionSystem?: CollisionSystem;
  onProgress?: (pct: number, text: string, stats: JanganLoadStats) => void;
}

/**
 * Facade orchestrating independent TerrainLoader, ObjectLoader (ThinInstances + InstancedMesh),
 * AtmosphereSystem (sky, lighting, water/fountain), and distance-based streaming.
 */
export class JanganWorldLoader {
  private readonly terrain = new TerrainLoader();
  private readonly objects = new ObjectLoader();
  public stats: JanganLoadStats = {
    terrainRegionsLoaded: 0,
    totalModels: 0,
    loadedModels: 0,
    failedModels: 0,
    manifestFailedModels: 0,
    totalInstances: 0,
    placedInstances: 0,
    errors: [],
  };

  public sampleGroundY(wx: number, wz: number): number {
    return this.terrain.sampleGroundY(wx, wz);
  }

  public updateStreaming(playerX: number, playerZ: number): void {
    this.terrain.updateVisibility(playerX, playerZ);
    this.objects.updateStreaming(playerX, playerZ);
  }

  public async loadWorld(scene: Scene, options: JanganLoadOptions = {}): Promise<JanganLoadStats> {
    const pickableObjects = options.pickableObjects ?? false;
    const report = (pct: number, msg: string) => options.onProgress?.(pct, msg, { ...this.stats });

    report(8, "Loading Jangan 6-region terrain & heightmap...");
    this.stats.terrainRegionsLoaded = await this.terrain.load(scene, this.stats.errors);

    const plazaY = Math.max(this.sampleGroundY(1008.3, 842.0), -33.0);
    setupJanganWaterEffects(scene, 1008.3, plazaY, 842.0);

    report(20, "Loading Jangan objects & ThinInstances...");
    const objRes = await this.objects.load(
      scene,
      {
        pickableObjects,
        collisionSystem: options.collisionSystem,
        onModelLoaded: (r) => {
          this.stats.totalModels = r.totalModels;
          this.stats.loadedModels = r.loadedModels;
          this.stats.failedModels = r.failedModels;
          this.stats.manifestFailedModels = r.manifestFailedModels;
          this.stats.totalInstances = r.totalInstances;
          this.stats.placedInstances = r.placedInstances;
          const pct = 20 + Math.round((r.loadedModels / Math.max(1, r.totalModels)) * 80);
          report(pct, `Loading Jangan: ${r.loadedModels}/${r.totalModels} models (${r.placedInstances} placed)...`);
        },
      },
      this.stats.errors
    );

    this.stats.totalModels = objRes.totalModels;
    this.stats.loadedModels = objRes.loadedModels;
    this.stats.failedModels = objRes.failedModels;
    this.stats.manifestFailedModels = objRes.manifestFailedModels;
    this.stats.totalInstances = objRes.totalInstances;
    this.stats.placedInstances = objRes.placedInstances;

    report(100, `Jangan Ready (${this.stats.loadedModels}/${this.stats.totalModels} models, ${this.stats.placedInstances} instances)`);
    return this.stats;
  }
}
