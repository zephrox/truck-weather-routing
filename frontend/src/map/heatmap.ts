import { LEVELS } from "../lib/risk";
import type { Corridor } from "../types";

/** How strongly each level tints the map. Low stays faint so trouble stands out. */
const OPACITY = [0.2, 0.42, 0.54, 0.6, 0.68, 0.34];
const UNKNOWN_DIGIT = 9;

const PALETTE = LEVELS.map(({ color }, i) => {
  const value = Number.parseInt(color.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255, Math.round(OPACITY[i] * 255)];
});

/**
 * Draws the corridor for any moment of the forecast onto a small canvas, one pixel per cell.
 * The graphics card stretches and smooths it, so a frame costs well under a millisecond.
 */
export class HeatmapPainter {
  readonly canvas = document.createElement("canvas");
  private readonly context: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly cells: Uint32Array;
  private readonly hours: Uint8Array[];

  constructor(corridor: Corridor) {
    this.canvas.width = corridor.columns;
    this.canvas.height = corridor.rows;
    this.context = this.canvas.getContext("2d") as CanvasRenderingContext2D;
    this.image = this.context.createImageData(corridor.columns, corridor.rows);
    this.cells = expandRuns(corridor.runs);
    this.hours = corridor.hours.map(decodeHour);
  }

  /** Between two whole hours the colours are blended, which keeps a drag fluid. */
  paint(hour: number) {
    const last = this.hours.length - 1;
    const before = Math.min(last, Math.max(0, Math.floor(hour)));
    const from = this.hours[before];
    const to = this.hours[Math.min(last, before + 1)];
    const share = Math.min(1, Math.max(0, hour - before));
    const pixels = this.image.data;
    for (let i = 0; i < this.cells.length; i++) {
      const a = PALETTE[from[i]];
      const b = PALETTE[to[i]];
      const offset = this.cells[i] * 4;
      pixels[offset] = a[0] + (b[0] - a[0]) * share;
      pixels[offset + 1] = a[1] + (b[1] - a[1]) * share;
      pixels[offset + 2] = a[2] + (b[2] - a[2]) * share;
      pixels[offset + 3] = a[3] + (b[3] - a[3]) * share;
    }
    this.context.putImageData(this.image, 0, 0);
  }
}

export function expandRuns(runs: number[]): Uint32Array {
  let total = 0;
  for (let i = 1; i < runs.length; i += 2) total += runs[i];
  const cells = new Uint32Array(total);
  let next = 0;
  for (let i = 0; i < runs.length; i += 2) {
    for (let k = 0; k < runs[i + 1]; k++) cells[next++] = runs[i] + k;
  }
  return cells;
}

/** Digits 0 to 4 are levels; 9 is unknown, the last entry of the palette. */
function decodeHour(text: string): Uint8Array {
  const levels = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const digit = text.charCodeAt(i) - 48;
    levels[i] = digit === UNKNOWN_DIGIT ? 5 : digit;
  }
  return levels;
}
