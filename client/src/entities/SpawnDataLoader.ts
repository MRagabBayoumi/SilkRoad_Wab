export interface SampleSpawnRecord {
  key: string;
  objId: number;
  codename: string;
  displayName: string;
  kind: "NPC" | "MONSTER";
  level: number;
  maxHp: number;
  glbUrl: string;
  bsr: string;
  bsk: string;
  animations: string[];
  sourceRegion: { wRegionID: number; X: number; Z: number; areaName: string };
  localPos: { x: number; y: number; z: number };
  worldPos: { x: number; y: number; z: number };
  yawRad: number;
  hiveId: number;
  maxTotalCount: number;
  validation: {
    file: string;
    sizeBytes: number;
    meshes: number;
    materials: number;
    images: number;
    skins: number;
    bones: number;
    animations: string[];
  };
}

export interface SampleSpawnsManifest {
  phase: string;
  entities: SampleSpawnRecord[];
}

export function isInsideJanganTerrainBounds(wx: number, wz: number): boolean {
  return wx >= -1920 && wx <= 3840 && wz >= 0 && wz <= 3840;
}

export class SpawnDataLoader {
  public async load(url = "/assets/jangan_sample_spawns.json"): Promise<SampleSpawnsManifest> {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to load sample spawn manifest: ${res.status} ${res.statusText}`);
    }
    return (await res.json()) as SampleSpawnsManifest;
  }
}
