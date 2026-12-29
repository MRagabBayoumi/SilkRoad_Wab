import { AnimationGroup, Observer } from "@babylonjs/core";

export type AnimationState = "IDLE" | "WALK" | "RUN" | "ATTACK" | "HIT" | "DIE";

const STATE_TO_CLIP: Record<AnimationState, string> = {
  IDLE: "stand",
  WALK: "walk",
  RUN: "run",
  ATTACK: "attack",
  HIT: "hit",
  DIE: "die",
};

const LOOPING_STATES = new Set<AnimationState>(["IDLE", "WALK", "RUN"]);

export interface AnimationControllerOptions {
  blendingSpeed?: number;
  baseWalkSpeed?: number;
  baseRunSpeed?: number;
  onMissingClip?: (state: AnimationState, clipName: string) => void;
}

/**
 * Reusable Babylon.js AnimationController decoupled from UI and networking.
 * Manages smooth blending, loop vs one-shot playback, locomotion speed sync,
 * and explicit handling of missing clips without fake procedural fallbacks.
 */
export class AnimationController {
  private readonly groups = new Map<string, AnimationGroup>();
  private readonly blendingSpeed: number;
  private readonly baseWalkSpeed: number;
  private readonly baseRunSpeed: number;
  private readonly onMissingClip?: (state: AnimationState, clipName: string) => void;

  private currentState: AnimationState | null = null;
  private activeGroup: AnimationGroup | null = null;
  private endObserver: Observer<AnimationGroup> | null = null;
  private lockedOneShot = false;

  constructor(animationGroups: AnimationGroup[], options: AnimationControllerOptions = {}) {
    this.blendingSpeed = options.blendingSpeed ?? 0.14;
    this.baseWalkSpeed = options.baseWalkSpeed ?? 35;
    this.baseRunSpeed = options.baseRunSpeed ?? 75;
    this.onMissingClip = options.onMissingClip;

    for (const group of animationGroups) {
      const key = group.name.toLowerCase();
      group.stop();
      for (const ta of group.targetedAnimations) {
        ta.animation.enableBlending = true;
        ta.animation.blendingSpeed = this.blendingSpeed;
      }
      this.groups.set(key, group);
    }
  }

  public getState(): AnimationState | null {
    return this.currentState;
  }

  public getAvailableClips(): string[] {
    return Array.from(this.groups.keys());
  }

  public hasClip(state: AnimationState): boolean {
    return this.groups.has(STATE_TO_CLIP[state]);
  }

  public isOneShotLocked(): boolean {
    return this.lockedOneShot;
  }

  /**
   * Transition to a target animation state with blending.
   * Avoids resetting if already playing the requested looping state.
   */
  public setState(nextState: AnimationState, speedRatio = 1.0, forceRestart = false): boolean {
    const clipName = STATE_TO_CLIP[nextState];
    const nextGroup = this.groups.get(clipName);
    if (!nextGroup) {
      this.onMissingClip?.(nextState, clipName);
      return false;
    }

    if (this.currentState === "DIE" && nextState !== "IDLE" && !forceRestart) {
      return false;
    }

    if (this.lockedOneShot && LOOPING_STATES.has(nextState) && !forceRestart) {
      return false;
    }

    if (this.currentState === nextState && !forceRestart) {
      if (this.activeGroup) {
        this.activeGroup.speedRatio = speedRatio;
      }
      return true;
    }

    // Detach previous one-shot observer
    if (this.activeGroup && this.endObserver) {
      this.activeGroup.onAnimationGroupEndObservable.remove(this.endObserver);
      this.endObserver = null;
    }

    // Stop other groups while keeping Babylon's per-animation blending active
    for (const g of this.groups.values()) {
      if (g !== nextGroup && g.isPlaying) {
        g.stop();
      }
    }

    const loop = LOOPING_STATES.has(nextState);
    this.lockedOneShot = !loop;
    this.currentState = nextState;
    this.activeGroup = nextGroup;

    if (!loop) {
      this.endObserver = nextGroup.onAnimationGroupEndObservable.addOnce(() => {
        this.endObserver = null;
        this.lockedOneShot = false;
        if (nextState === "DIE") {
          // Hold final death pose
          nextGroup.pause();
        } else {
          this.setState("IDLE", 1.0, true);
        }
      });
    }

    nextGroup.start(loop, speedRatio);
    return true;
  }

  /**
   * Synchronize WALK / RUN state and playback speedRatio with actual movement speed.
   */
  public updateLocomotion(actualSpeed: number, walkThreshold = 45): void {
    if (this.lockedOneShot || this.currentState === "DIE") return;
    if (actualSpeed <= 0.5) {
      this.setState("IDLE", 1.0);
      return;
    }
    if (actualSpeed <= walkThreshold && this.hasClip("WALK")) {
      const ratio = Math.max(0.6, Math.min(1.6, actualSpeed / this.baseWalkSpeed));
      this.setState("WALK", ratio);
    } else {
      const ratio = Math.max(0.6, Math.min(1.8, actualSpeed / this.baseRunSpeed));
      this.setState("RUN", ratio);
    }
  }

  public dispose(): void {
    if (this.activeGroup && this.endObserver) {
      this.activeGroup.onAnimationGroupEndObservable.remove(this.endObserver);
    }
    for (const g of this.groups.values()) {
      g.stop();
    }
    this.groups.clear();
  }
}
