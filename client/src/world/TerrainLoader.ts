import { AbstractMesh, Color3, Scene, SceneLoader, StandardMaterial, Texture } from "@babylonjs/core";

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

/**
 * Loads the 6 Jangan terrain regions (jangan_terrain.glb + 2048x2048 baked PNGs),
 * provides fast heightmap sampling, and supports distance-based region LOD.
 */
export class TerrainLoader {
  public heightmap: JanganHeightmap | null = null;
  private regions: TerrainRegionEntry[] = [];
  public loadedCount = 0;

  public sampleGroundY(wx: number, wz: number): number {
    const hm = this.heightmap;
    if (!hm) return 0;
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
