import { useSyncExternalStore } from "react";

const HOURS_PER_SECOND = 4;

/**
 * The forecast hour shown on screen. It lives outside React state because it changes on every
 * frame while dragging or playing, and only the playhead, the clock and the map need to know.
 */
class ForecastClock {
  hour = 0;
  playing = false;
  private max = 48;
  private frame = 0;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  reset(max: number) {
    this.max = max;
    this.pause();
    this.set(0);
  }

  set(hour: number) {
    this.hour = Math.min(this.max, Math.max(0, hour));
    this.emit();
  }

  /** Jumps to a whole hour, stopping playback: what a key press or a released drag means. */
  moveTo(hour: number) {
    this.pause();
    this.set(Math.round(hour));
  }

  toggle() {
    if (this.playing) {
      this.pause();
      this.set(Math.round(this.hour));
    } else this.play();
  }

  pause() {
    cancelAnimationFrame(this.frame);
    if (!this.playing) return;
    this.playing = false;
    this.emit();
  }

  private play() {
    if (this.hour >= this.max) this.hour = 0;
    this.playing = true;
    let previous = performance.now();
    const step = (now: number) => {
      const next = this.hour + ((now - previous) / 1000) * HOURS_PER_SECOND;
      previous = now;
      if (next >= this.max) {
        this.pause();
        this.set(this.max);
        return;
      }
      this.set(next);
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
    this.emit();
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }
}

export const clock = new ForecastClock();

/** Re-renders only when the selected value changes, so a label can follow whole hours alone. */
export function useClock<T extends number | boolean>(select: (clock: ForecastClock) => T): T {
  return useSyncExternalStore(clock.subscribe, () => select(clock));
}
