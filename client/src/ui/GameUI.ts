import { CombatTarget } from "../combat/CombatSystem";

/**
 * Manages Silkroad HUD bars, toggleable windows (C, I, K, Q, M),
 * minimap rendering, and pointer isolation so UI panels never hijack camera controls.
 */
export class GameUI {
  private readonly hpFill = document.querySelector<HTMLElement>(".bar-fill.hp")!;
  private readonly mpFill = document.querySelector<HTMLElement>(".bar-fill.mp")!;
  private readonly xpFill = document.querySelector<HTMLElement>(".bar-fill.xp")!;
  private readonly barVals = document.querySelectorAll<HTMLElement>(".bar-val");
  private readonly targetFrame = document.getElementById("targetFrame")!;
  private readonly targetName = document.getElementById("targetName");
  private readonly targetLv = document.getElementById("targetLv");
  private readonly targetHpFill = document.getElementById("targetHpFill")!;
  private readonly targetHpText = document.getElementById("targetHpText")!;

  private readonly minimapPanel = document.getElementById("minimapPanel")!;
  private readonly minimapRegionLabel = document.getElementById("minimapRegionLabel");
  private readonly minimapToggleBtn = document.getElementById("minimapToggleBtn")!;
  private readonly minimapCanvas = document.getElementById("minimapCanvas") as HTMLCanvasElement;
  private readonly minimapCoords = document.getElementById("minimapCoords")!;
  private readonly minimapCtx = this.minimapCanvas.getContext("2d");

  private hpPotionCount = 12;
  private lastRegionLabel = "";

  constructor(onUseHpPotion: () => boolean) {
    // Isolate pointer/wheel events on all .sro-panel elements from the Babylon canvas
    document.querySelectorAll<HTMLElement>(".sro-panel").forEach((panel) => {
      panel.addEventListener("pointerdown", (e) => e.stopPropagation());
      panel.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
    });

    // Window toggle buttons
    document.querySelectorAll<HTMLButtonElement>("[data-win]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const winId = btn.dataset.win!;
        this.toggleWindow(winId);
      });
    });

    // Close buttons inside windows
    document.querySelectorAll<HTMLButtonElement>("[data-close-win]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const winId = btn.dataset.closeWin!;
        this.setWindowVisible(winId, false);
      });
    });

    // Minimap toggle & close
    this.minimapToggleBtn.addEventListener("click", () => this.toggleMinimap());
    document.getElementById("minimapCloseBtn")?.addEventListener("click", () => this.setMinimapVisible(false));

    // HP Potion click in inventory
    const potionCell = document.getElementById("hpPotionCell");
    const potionQty = document.getElementById("hpPotionQty");
    potionCell?.addEventListener("click", () => {
      if (this.hpPotionCount > 0 && onUseHpPotion()) {
        this.hpPotionCount -= 1;
        if (potionQty) potionQty.textContent = String(this.hpPotionCount);
      }
    });
  }

  public toggleWindow(winId: string): void {
    const el = document.getElementById(winId);
    if (!el) return;
    this.setWindowVisible(winId, el.classList.contains("hidden"));
  }

  public setWindowVisible(winId: string, visible: boolean): void {
    const el = document.getElementById(winId);
    if (!el) return;
    el.classList.toggle("hidden", !visible);
    const btn = document.querySelector<HTMLButtonElement>(`[data-win="${winId}"]`);
    btn?.classList.toggle("active", visible);
  }

  public toggleMinimap(): void {
    this.setMinimapVisible(this.minimapPanel.classList.contains("hidden"));
  }

  public setMinimapVisible(visible: boolean): void {
    this.minimapPanel.classList.toggle("hidden", !visible);
    this.minimapToggleBtn.classList.toggle("active", visible);
  }

  public handleShortcut(key: string): boolean {
    const k = key.toLowerCase();
    if (k === "c") {
      this.toggleWindow("charWindow");
      return true;
    }
    if (k === "i") {
      this.toggleWindow("invWindow");
      return true;
    }
    if (k === "k") {
      this.toggleWindow("skillWindow");
      return true;
    }
    if (k === "q") {
      this.toggleWindow("questWindow");
      return true;
    }
    if (k === "m") {
      this.toggleMinimap();
      return true;
    }
    return false;
  }

  public updatePlayerStats(hp: number, maxHp: number, mp: number, maxMp: number, xp: number): void {
    this.hpFill.style.width = `${(hp / maxHp) * 100}%`;
    this.mpFill.style.width = `${(mp / maxMp) * 100}%`;
    this.xpFill.style.width = `${xp}%`;
    if (this.barVals[0]) this.barVals[0].textContent = `${hp.toLocaleString()} / ${maxHp.toLocaleString()}`;
    if (this.barVals[1]) this.barVals[1].textContent = `${mp.toLocaleString()} / ${maxMp.toLocaleString()}`;
    if (this.barVals[2]) this.barVals[2].textContent = `${xp.toFixed(1)}%`;
  }

  public updateTarget(target: CombatTarget | null): void {
    if (!target || !target.alive) {
      this.targetFrame.classList.add("hidden");
      return;
    }
    this.targetFrame.classList.remove("hidden");
    if (this.targetName) this.targetName.textContent = target.name;
    if (this.targetLv) this.targetLv.textContent = `Lv. ${target.level}`;
    this.targetHpFill.style.width = `${(target.hp / target.maxHp) * 100}%`;
    this.targetHpText.textContent = `${target.hp.toLocaleString()} / ${target.maxHp.toLocaleString()}`;
  }

  public updateMinimap(
    playerX: number,
    playerZ: number,
    playerYaw: number,
    ghostX: number,
    ghostZ: number,
    region?: { rx: number; rz: number; areaName?: string }
  ): void {
    if (region && this.minimapRegionLabel) {
      const title = region.areaName?.startsWith("Town_Jangan") ? "JANGAN" : (region.areaName?.replace(/_/g, " ") || "JANGAN");
      const nextLabel = `${title} · (${region.rx}, ${region.rz})`;
      if (nextLabel !== this.lastRegionLabel) {
        this.lastRegionLabel = nextLabel;
        this.minimapRegionLabel.textContent = nextLabel;
      }
    }
    this.minimapCoords.textContent = `X: ${Math.round(playerX)} · Z: ${Math.round(playerZ)}`;
    const ctx = this.minimapCtx;
    if (!ctx || this.minimapPanel.classList.contains("hidden")) return;

    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle grid
    ctx.strokeStyle = "rgba(180, 145, 80, 0.16)";
    ctx.lineWidth = 1;
    for (let gx = 28; gx < w; gx += 28) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }
    for (let gy = 25; gy < h; gy += 25) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    const scale = 0.08; // world units -> minimap px
    const toMap = (wx: number, wz: number): [number, number] => [
      w / 2 + (wx - playerX) * scale,
      h / 2 - (wz - playerZ) * scale,
    ];

    // Dragon Fountain Plaza landmark (1008.3, 842.0)
    const [dx, dz] = toMap(1008.3, 842.0);
    ctx.beginPath();
    ctx.arc(dx, dz, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(75, 195, 225, 0.35)";
    ctx.fill();
    ctx.strokeStyle = "#d9b05b";
    ctx.stroke();

    // Stone Ghost marker
    const [mx, mz] = toMap(ghostX, ghostZ);
    ctx.beginPath();
    ctx.arc(mx, mz, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = "#ff5a4a";
    ctx.fill();

    // Player arrow at center
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(playerYaw);
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.2, 4.5);
    ctx.lineTo(0, 2);
    ctx.lineTo(-4.2, 4.5);
    ctx.closePath();
    ctx.fillStyle = "#ffd966";
    ctx.fill();
    ctx.restore();
  }
}
