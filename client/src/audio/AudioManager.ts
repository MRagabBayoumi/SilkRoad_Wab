/**
 * Reusable AudioManager for Silkroad Web.
 * Uses only original extracted assets from /assets/audio/ and respects browser autoplay policies.
 */
export class AudioManager {
  private readonly bgm: HTMLAudioElement | null;
  private readonly swingSfx: HTMLAudioElement;
  private readonly hitSfx: HTMLAudioElement;
  private readonly impactSfx: HTMLAudioElement;
  private muted = false;

  constructor(bgmElement?: HTMLAudioElement | null) {
    this.bgm = bgmElement ?? null;
    if (this.bgm) {
      this.bgm.volume = 0.42;
    }
    this.swingSfx = new Audio("/assets/audio/spear_swing.wav");
    this.swingSfx.volume = 0.5;
    this.hitSfx = new Audio("/assets/audio/stoneghost_hit.wav");
    this.hitSfx.volume = 0.52;
    this.impactSfx = new Audio("/assets/audio/hit_impact.wav");
    this.impactSfx.volume = 0.45;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.bgm) {
      this.bgm.muted = mute;
      if (!mute && this.bgm.paused) {
        this.bgm.play().catch(() => {});
      }
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public unlockAndPlayBgm(): void {
    if (!this.bgm || this.muted) return;
    if (this.bgm.paused) {
      this.bgm.play().catch(() => {});
    }
  }

  public playAttack(): void {
    if (this.muted) return;
    this.swingSfx.currentTime = 0;
    this.swingSfx.play().catch(() => {});
  }

  public playHit(): void {
    if (this.muted) return;
    this.hitSfx.currentTime = 0;
    this.hitSfx.play().catch(() => {});
  }

  public playFootstep(isRunning: boolean): void {
    if (this.muted) return;
    // Subtle soft step cadence using extracted hit_impact at very low gain
    const step = this.impactSfx.cloneNode() as HTMLAudioElement;
    step.volume = isRunning ? 0.08 : 0.045;
    step.playbackRate = isRunning ? 1.45 : 1.15;
    step.play().catch(() => {});
  }
}
