import { Scene } from "@babylonjs/core";
import { setupJanganAtmosphere, setupJanganWaterEffects } from "./AtmosphereSystem";
import { CollisionSystem } from "./CollisionSystem";
import { ObjectLoader, type JanganObjectInstance, type JanganObjectManifest } from "./ObjectLoader";
import { TerrainLoader, worldToRegion, type JanganHeightmap, type RegionManifestEntry } from "./TerrainLoader";

export { setupJanganAtmosphere, setupJanganWaterEffects, worldToRegion };
export type { JanganHeightmap, JanganObjectInstance, JanganObjectManifest, RegionManifestEntry };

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
  private streamRegions: RegionManifestEntry[] = [];
  private lastSyncX = Number.NaN;
  private lastSyncZ = Number.NaN;
  private syncInFlight = false;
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

  public async loadExpandedWorld(
    scene: Scene,
    manifestUrl = "/assets/regions/regions_manifest.json",
    options: JanganLoadOptions = {}
  ): Promise<{ regions: RegionManifestEntry[]; stats: JanganLoadStats }> {
    const pickableObjects = options.pickableObjects ?? false;
    const report = (pct: number, msg: string) => options.onProgress?.(pct, msg, { ...this.stats });

    report(5, "Loading expanded Jangan region manifest...");
    const res = await fetch(manifestUrl);
    if (!res.ok) {
      throw new Error(`Failed to fetch ${manifestUrl}: HTTP ${res.status}`);
    }
    const manifest = (await res.json()) as { regions: RegionManifestEntry[] };
    const regions = manifest.regions;

    report(15, `Loading ${regions.length} per-region terrains & heightmaps...`);
    this.stats.terrainRegionsLoaded = await this.terrain.loadRegions(scene, regions, this.stats.errors);

    const plazaY = Math.max(this.sampleGroundY(1008.3, 842.0), -33.0);
    setupJanganWaterEffects(scene, 1008.3, plazaY, 842.0);

    if (options.collisionSystem) {
      await options.collisionSystem.loadRegionCollisions(regions.map((r) => r.collisionUrl));
    }

    report(30, "Loading expanded region objects & ThinInstances...");
    const objRes = await this.objects.loadRegions(
      scene,
      regions.map((r) => r.objectsUrl),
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
          const pct = 30 + Math.round((r.loadedModels / Math.max(1, r.totalModels)) * 70);
          report(pct, `Loading Expanded Jangan: ${r.loadedModels}/${r.totalModels} models (${r.placedInstances} placed)...`);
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

    report(100, `Expanded Jangan Ready (${regions.length} regions, ${this.stats.loadedModels}/${this.stats.totalModels} models, ${this.stats.placedInstances} instances)`);
    return { regions, stats: this.stats };
  }

  public getLoadedRegionKeys(): string[] {
    return this.terrain.getLoadedRegionKeys();
  }

  public getLoadedRegionCount(): number {
    return this.terrain.getLoadedRegionCount();
  }

  public getRegionAt(wx: number, wz: number): { rx: number; rz: number; wRegionID: number; areaName: string } {
    const { rx, rz, wRegionID } = worldToRegion(wx, wz);
    const found = this.streamRegions.find((r) => r.rx === rx && r.rz === rz);
    return {
      rx,
      rz,
      wRegionID,
      areaName: found?.areaName ?? "JANGAN",
    };
  }

  public async initStreamingWorld(
    scene: Scene,
    manifestUrl = "/assets/regions/regions_manifest.json",
    initialX = 960,
    initialZ = 960,
    options: JanganLoadOptions = {}
  ): Promise<RegionManifestEntry[]> {
    const report = (pct: number, msg: string) => options.onProgress?.(pct, msg, { ...this.stats });
    report(10, "Loading Jangan region manifest...");
    const res = await fetch(manifestUrl);
    if (!res.ok) throw new Error(`Failed to fetch ${manifestUrl}: HTTP ${res.status}`);
    const manifest = (await res.json()) as { regions: RegionManifestEntry[] };
    this.streamRegions = manifest.regions;

    report(30, "Streaming nearby Jangan regions...");
    await this.syncStreaming(scene, initialX, initialZ, options, true);

    const plazaY = Math.max(this.sampleGroundY(1008.3, 842.0), -33.0);
    setupJanganWaterEffects(scene, 1008.3, plazaY, 842.0);
    report(100, `World ready (${this.getLoadedRegionCount()}/${this.streamRegions.length} regions streamed)`);
    return this.streamRegions;
  }

  public async syncStreaming(
    scene: Scene,
    playerX: number,
    playerZ: number,
    options: JanganLoadOptions = {},
    force = false
  ): Promise<void> {
    if (this.streamRegions.length === 0 || this.syncInFlight) return;
    if (!force && Number.isFinite(this.lastSyncX)) {
      const dx = playerX - this.lastSyncX;
      const dz = playerZ - this.lastSyncZ;
      if (dx * dx + dz * dz < 140 * 140) {
        this.terrain.updateVisibility(playerX, playerZ, 2150);
        this.objects.updateStreaming(playerX, playerZ, 2000);
        return;
      }
    }
    this.syncInFlight = true;
    this.lastSyncX = playerX;
    this.lastSyncZ = playerZ;
    try {
      const newlyLoaded = await this.terrain.syncStreamingRegions(
        scene,
        this.streamRegions,
        playerX,
        playerZ,
        2150,
        3400,
        this.stats.errors
      );
      if (options.collisionSystem && newlyLoaded.length > 0) {
        await options.collisionSystem.loadRegionCollisions(newlyLoaded.map((r) => r.collisionUrl));
      }
      await this.objects.syncStreamingRegions(
        scene,
        this.streamRegions,
        playerX,
        playerZ,
        {
          loadRadius: 2150,
          unloadRadius: 3400,
          pickableObjects: options.pickableObjects ?? false,
          collisionSystem: options.collisionSystem,
        },
        this.stats.errors
      );
      this.stats.terrainRegionsLoaded = this.terrain.getLoadedRegionCount();
    } finally {
      this.syncInFlight = false;
    }
  }
}
