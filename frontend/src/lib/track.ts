import type { Level, Route, Track } from "../types";

/** Reads one column of a track at a position in another, e.g. miles at a number of seconds. */
export function interpolate(at: number, from: number[], to: number[]): number {
  if (at <= from[0]) return to[0];
  const last = from.length - 1;
  if (at >= from[last]) return to[last];
  let low = 0;
  let high = last;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (from[middle] <= at) low = middle;
    else high = middle;
  }
  const span = from[high] - from[low];
  return span ? to[low] + ((at - from[low]) / span) * (to[high] - to[low]) : to[low];
}

function pointAt(track: Track, value: number, axis: number[]): [number, number] {
  let high = axis.findIndex((v) => v >= value);
  if (high <= 0) high = value <= axis[0] ? 1 : axis.length - 1;
  const low = high - 1;
  const span = axis[high] - axis[low];
  const share = span ? Math.min(1, Math.max(0, (value - axis[low]) / span)) : 0;
  const [a, b] = [track.coordinates[low], track.coordinates[high]];
  return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
}

export const positionAtMile = (track: Track, mile: number) => pointAt(track, mile, track.miles);
export const positionAtTime = (track: Track, seconds: number) =>
  pointAt(track, seconds, track.seconds);

/** The part of the line between two miles, including the cut points themselves. */
export function sliceTrack(track: Track, start: number, end: number): [number, number][] {
  const inside = track.coordinates.filter((_, i) => track.miles[i] > start && track.miles[i] < end);
  return [positionAtMile(track, start), ...inside, positionAtMile(track, end)];
}

export interface Stretch {
  level: Level;
  startMile: number;
  endMile: number;
}

/** Neighbouring checkpoints at the same level, joined into one stretch of road. */
export function stretches(route: Route): Stretch[] {
  const joined: Stretch[] = [];
  for (const checkpoint of route.checkpoints) {
    const previous = joined.at(-1);
    if (previous?.level === checkpoint.level) previous.endMile = checkpoint.end_mile;
    else {
      joined.push({
        level: checkpoint.level,
        startMile: checkpoint.start_mile,
        endMile: checkpoint.end_mile,
      });
    }
  }
  return joined;
}
