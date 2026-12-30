import { AbstractMesh, Color3, Scene, SceneLoader, StandardMaterial, Texture } from "@babylonjs/core";

export function worldToRegion(wx: number, wz: number): { rx: number; rz: number; wRegionID: number; key: string } {
  const rx = 168 + Math.floor(wx / 1920);
  const rz = 97 + Math.floor(wz / 1920);
  return { rx, rz, wRegionID: (rz << 8) | rx, key: `${rx}_${rz}` };
}

export interface JanganHeightmap {
  originX: number;
  originZ: number;
  cellSize: number;
  nx: number;
  nz: number;
  heights: number[];
}

interface TerrainRegionEntry {
  rx: number;
  rz: number;
  centerX: number;
  centerZ: number;
  mesh: AbstractMesh;
}

export interface RegionManifestEntry {
  rx: number;
  rz: number;
  wRegionID: number;
  areaName: string;
  centerX: number;
  centerZ: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  terrainGlbUrl: string;
  terrainTexUrl: string;
  heightmapUrl: string;
  objectsUrl: string;
  collisionUrl: string;
  objectModels: number;
  objectInstances: number;
  nvmEdges: number;
}

/**
 * Loads Jangan terrain regions (monolithic 6-region or per-region 11+ regions),
 * provides fast heightmap sampling, and supports distance-based region LOD.
 */
export class TerrainLoader {
  public heightmap: JanganHeightmap | null = null;
  private regionHeightmaps = new Map<string, JanganHeightmap>();
  private loadedKeys = new Set<string>();
  private loadingKeys = new Set<string>();
  private regions: TerrainRegionEntry[] = [];
  public loadedCount = 0;

  public getLoadedRegionCount(): number {
    return this.loadedKeys.size;
  }

  public getLoadedRegionKeys(): string[] {
    return Array.from(this.loadedKeys);
  }

  public unloadRegion(key: string): void {
    if (!this.loadedKeys.has(key)) return;
    this.loadedKeys.delete(key);
    this.regionHeightmaps.delete(key);
    const remaining: TerrainRegionEntry[] = [];
    for (const r of this.regions) {
      if (`${r.rx}_${r.rz}` === key) {
        r.mesh.material?.dispose(true, true);
        r.mesh.dispose(false, true);
        this.loadedCount = Math.max(0, this.loadedCount - 1);
      } else {
        remaining.push(r);
      }
    }
    this.regions = remaining;
  }

  public async syncStreamingRegions(
    scene: Scene,
    allRegions: RegionManifestEntry[],
    playerX: number,
    playerZ: number,
    loadRadius = 3200,
    unloadRadius = 4800,
    errors: string[] = []
  ): Promise<RegionManifestEntry[]> {
    const toLoad: RegionManifestEntry[] = [];
    const loadSq = loadRadius * loadRadius;
    const unloadSq = unloadRadius * unloadRadius;

    for (const entry of allRegions) {
      const key = `${entry.rx}_${entry.rz}`;
      const dx = entry.centerX - playerX;
      const dz = entry.centerZ - playerZ;
      const d2 = dx * dx + dz * dz;
      if (d2 <= loadSq && !this.loadedKeys.has(key) && !this.loadingKeys.has(key)) {
        toLoad.push(entry);
      } else if (d2 > unloadSq && this.loadedKeys.has(key)) {
        this.unloadRegion(key);
      }
    }

    if (toLoad.length > 0) {
      await this.loadRegions(scene, toLoad, errors);
    }
    this.updateVisibility(playerX, playerZ, loadRadius);
    return toLoad;
  }

  private sampleFromHeightmap(hm: JanganHeightmap, wx: number, wz: number): number {
    const fx = (wx - hm.originX) / hm.cellSize;
    const fz = (wz - hm.originZ) / hm.cellSize;
    const ix = Math.max(0, Math.min(hm.nx - 2, Math.floor(fx)));
    const iz = Math.max(0, Math.min(hm.nz - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - ix));
    const tz = Math.max(0, Math.min(1, fz - iz));
    const h00 = hm.heights[iz * hm.nx + ix];
    const h10 = hm.heights[iz * hm.nx + ix + 1];
    const h01 = hm.heights[(iz + 1) * hm.nx + ix];
    const h11 = hm.heights[(iz + 1) * hm.nx + ix + 1];
    return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
  }

  public sampleGroundY(wx: number, wz: number): number {
    const { key } = worldToRegion(wx, wz);
    const regHm = this.regionHeightmaps.get(key);
    if (regHm) {
      return this.sampleFromHeightmap(regHm, wx, wz);
    }
    if (!this.heightmap) return 0;
    return this.sampleFromHeightmap(this.heightmap, wx, wz);
  }

  public async loadRegions(scene: Scene, entries: RegionManifestEntry[], errors: string[]): Promise<number> {
    await Promise.all(
      entries.map(async (entry) => {
        const key = `${entry.rx}_${entry.rz}`;
        if (this.loadedKeys.has(key)) return;
        this.loadedKeys.add(key);

        try {
          const hmRes = await fetch(entry.heightmapUrl);
          if (hmRes.ok) {
            this.regionHeightmaps.set(key, await hmRes.json());
          } else {
            errors.push(`${entry.heightmapUrl} HTTP ${hmRes.status}`);
          }
        } catch (err) {
          errors.push(`${entry.heightmapUrl}: ${err}`);
        }

        try {
          const lastSlash = entry.terrainGlbUrl.lastIndexOf("/");
          const rootUrl = entry.terrainGlbUrl.slice(0, lastSlash + 1);
          const fileName = entry.terrainGlbUrl.slice(lastSlash + 1);
          const res = await SceneLoader.ImportMeshAsync("", rootUrl, fileName, scene);
          // Neutralize glTF __root__ (-X, +Y, +Z) transform so terrain stays in exact vSRO world coords
          const gltfRoot = res.meshes[0];
          if (gltfRoot) {
            gltfRoot.rotationQuaternion = null;
            gltfRoot.rotation.set(0, 0, 0);
            gltfRoot.scaling.set(1, 1, 1);
            gltfRoot.computeWorldMatrix(true);
          }
          for (const m of res.meshes) {
            if (m.getTotalVertices() <= 0) continue;
            const mat = new StandardMaterial(`terrainMat_${key}`, scene);
            const tex = new Texture(entry.terrainTexUrl, scene, false, false);
            tex.anisotropicFilteringLevel = 8;
            mat.diffuseTexture = tex;
            mat.specularColor = new Color3(0.06, 0.05, 0.04);
            mat.roughness = 0.95;
            mat.backFaceCulling = false;
            m.material = mat;
            m.receiveShadows = true;
            m.isPickable = true;
            m.computeWorldMatrix(true);
            m.freezeWorldMatrix();
            this.loadedCount++;
            this.regions.push({
              rx: entry.rx,
              rz: entry.rz,
              centerX: entry.centerX,
              centerZ: entry.centerZ,
              mesh: m,
            });
          }
        } catch (err) {
          errors.push(`${entry.terrainGlbUrl}: ${err}`);
        }
      })
    );
    return this.loadedCount;
  }

  public async load(scene: Scene, errors: string[]): Promise<number> {
    try {
      const hmRes = await fetch("/assets/jangan_heightmap.json");
      if (hmRes.ok) {
        this.heightmap = await hmRes.json();
      } else {
        errors.push(`jangan_heightmap.json HTTP ${hmRes.status}`);
      }
    } catch (err) {
      errors.push(`jangan_heightmap.json: ${err}`);
    }

    const terrainRes = await SceneLoader.ImportMeshAsync("", "/assets/", "jangan_terrain.glb", scene);
    const fallbackMat = new StandardMaterial("janganTerrainFallbackMat", scene);
    fallbackMat.diffuseColor = new Color3(0.45, 0.42, 0.34);

    for (const m of terrainRes.meshes) {
      if (m.getTotalVertices() <= 0) continue;
      const match = m.name.match(/terrain_(\d+)_(\d+)/);
      if (match) {
        const rx = Number(match[1]);
        const rz = Number(match[2]);
        const mat = new StandardMaterial(`terrainMat_${rx}_${rz}`, scene);
        const tex = new Texture(`/assets/terrain/terrain_${rx}_${rz}.png`, scene, false, false);
        tex.anisotropicFilteringLevel = 8;
        mat.diffuseTexture = tex;
        mat.specularColor = new Color3(0.06, 0.05, 0.04);
        mat.roughness = 0.95;
        m.material = mat;
        m.receiveShadows = true;
        this.loadedCount++;
        this.regions.push({
          rx,
          rz,
          centerX: (rx - 168) * 1920 + 960,
          centerZ: (rz - 97) * 1920 + 960,
          mesh: m,
        });
      } else {
        m.material = fallbackMat;
      }
      m.isPickable = true;
      m.freezeWorldMatrix();
    }

    return this.loadedCount;
  }

  public updateVisibility(playerX: number, playerZ: number, maxDist = 4200): void {
    for (const r of this.regions) {
      const dx = r.centerX - playerX;
      const dz = r.centerZ - playerZ;
      r.mesh.setEnabled(dx * dx + dz * dz <= maxDist * maxDist);
    }
  }
}
