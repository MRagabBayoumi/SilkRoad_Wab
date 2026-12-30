export interface CollisionData {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  circles: Array<{ name: string; x: number; z: number; r: number }>;
  edges: Array<[number, number, number, number]>;
}

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
  regionKey?: string;
}

/**
 * Loads NavMesh 2D collision boundaries and dynamically registered building/wall
 * AABB colliders, resolving smooth sliding collision for character movement.
 */
export class CollisionSystem {
  private data: CollisionData | null = null;
  private boxes: BoxCollider[] = [];
  private loadedUrls = new Set<string>();

  public async load(url = "/assets/jangan_collision.json"): Promise<void> {
    try {
      const res = await fetch(url);
      if (res.ok) {
        this.data = await res.json();
        // Replace placeholder (960,960) dragon circle with actual Jangan plaza dragon coordinates
        if (this.data?.circles) {
          this.data.circles = this.data.circles.map((c) =>
            c.name === "jangan_dragon_statue" ? { ...c, x: 1008.3, z: 842.0, r: 86.0 } : c
          );
        }
      }
    } catch (ex) {
      console.warn("Could not load collision data:", ex);
    }
  }

  public async loadRegionCollisions(urls: string[]): Promise<number> {
    if (!this.data) {
      this.data = {
        bounds: { minX: -1920, maxX: 5760, minZ: -1920, maxZ: 5760 },
        circles: [{ name: "jangan_dragon_statue", x: 1008.3, z: 842.0, r: 86.0 }],
        edges: [],
      };
    }
    let added = 0;
    await Promise.all(
      urls.map(async (url) => {
        if (this.loadedUrls.has(url)) return;
        this.loadedUrls.add(url);
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const col = (await res.json()) as { edges?: Array<[number, number, number, number]> };
          if (col.edges && this.data) {
            const isOnSeam = (v: number) => {
              const m = ((v % 1920) + 1920) % 1920;
              return m < 1.0 || m > 1919.0;
            };
            const interiorEdges = col.edges.filter(
              ([x1, z1, x2, z2]) => !(isOnSeam(x1) && isOnSeam(x2)) && !(isOnSeam(z1) && isOnSeam(z2))
            );
            this.data.edges.push(...interiorEdges);
            added += interiorEdges.length;
          }
        } catch (ex) {
          console.warn(`Could not load region collision ${url}:`, ex);
        }
      })
    );
    return added;
  }

  public getEdgeCount(): number {
    return this.data?.edges.length ?? 0;
  }

  public addBox(box: BoxCollider): void {
    this.boxes.push(box);
  }

  public removeRegion(regionKey: string): void {
    this.boxes = this.boxes.filter((b) => b.regionKey !== regionKey);
  }

  public getBoxCount(): number {
    return this.boxes.length;
  }

  public resolve(x: number, z: number, radius = 6.0, playerY = 0): { x: number; z: number; blocked: boolean } {
    let rx = x;
    let rz = z;
    let blocked = false;

    const collision = this.data;
    if (collision) {
      const cx = Math.max(collision.bounds.minX + radius, Math.min(collision.bounds.maxX - radius, rx));
      const cz = Math.max(collision.bounds.minZ + radius, Math.min(collision.bounds.maxZ - radius, rz));
      if (cx !== rx || cz !== rz) {
        rx = cx;
        rz = cz;
        blocked = true;
      }

      for (const c of collision.circles) {
        const dx = rx - c.x;
        const dz = rz - c.z;
        const minDist = c.r + radius;
        const d2 = dx * dx + dz * dz;
        if (d2 < minDist * minDist && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          rx = c.x + (dx / d) * minDist;
          rz = c.z + (dz / d) * minDist;
          blocked = true;
        }
      }

      const r2 = radius * radius;
      for (const [x1, z1, x2, z2] of collision.edges) {
        const sx = x2 - x1;
        const sz = z2 - z1;
        const len2 = sx * sx + sz * sz;
        if (len2 < 1e-4) continue;
        let t = ((rx - x1) * sx + (rz - z1) * sz) / len2;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const px = x1 + t * sx;
        const pz = z1 + t * sz;
        const dx = rx - px;
        const dz = rz - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 < r2 && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          rx = px + (dx / d) * radius;
          rz = pz + (dz / d) * radius;
          blocked = true;
        }
      }
    }

    // Resolve against solid building/wall/pillar AABB colliders at player's height band
    for (const b of this.boxes) {
      if (b.maxY < playerY + 2.0 || b.minY > playerY + 16.0) continue;
      const closestX = Math.max(b.minX, Math.min(b.maxX, rx));
      const closestZ = Math.max(b.minZ, Math.min(b.maxZ, rz));
      const dx = rx - closestX;
      const dz = rz - closestZ;
      const d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) {
        if (d2 > 1e-6) {
          const d = Math.sqrt(d2);
          rx = closestX + (dx / d) * radius;
          rz = closestZ + (dz / d) * radius;
        } else {
          // Inside AABB: push out along shallowest axis
          const dl = Math.abs(rx - b.minX);
          const dr = Math.abs(b.maxX - rx);
          const db = Math.abs(rz - b.minZ);
          const dt = Math.abs(b.maxZ - rz);
          const m = Math.min(dl, dr, db, dt);
          if (m === dl) rx = b.minX - radius;
          else if (m === dr) rx = b.maxX + radius;
          else if (m === db) rz = b.minZ - radius;
          else rz = b.maxZ + radius;
        }
        blocked = true;
      }
    }

    return { x: rx, z: rz, blocked };
  }
}
