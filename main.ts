// The entry for make.fun's "Sum up 4 December's world news in one image": a poster the program draws itself,
// with no network and nothing installed. It writes /output/entry.png (or $MAKEFUN_OUTPUT_DIR/entry.png locally).
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SIZE = 1024;
const MARGIN = 40;

type Colour = [number, number, number];

const INK: Colour = [9, 14, 24];
const CARD: Colour = [20, 29, 43];
const EDGE: Colour = [38, 52, 74];
const PAPER: Colour = [240, 245, 252];
const MUTED: Colour = [139, 157, 183];
const RED: Colour = [224, 64, 55];
const AMBER: Colour = [246, 170, 46];
const CYAN: Colour = [74, 190, 220];
const GREEN: Colour = [92, 198, 130];
const VIOLET: Colour = [158, 138, 244];

// ---------------------------------------------------------------- the raster

/** An RGBA8 image drawn on directly, one pixel at a time. */
class Canvas {
  width: number;
  height: number;
  data: Uint8Array;

  constructor(width: number, height: number, ground: Colour) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      this.data[i * 4] = ground[0];
      this.data[i * 4 + 1] = ground[1];
      this.data[i * 4 + 2] = ground[2];
      this.data[i * 4 + 3] = 255;
    }
  }

  point(x: number, y: number, c: Colour): void {
    const px = Math.round(x);
    const py = Math.round(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return;
    const at = (py * this.width + px) * 4;
    this.data[at] = c[0];
    this.data[at + 1] = c[1];
    this.data[at + 2] = c[2];
    this.data[at + 3] = 255;
  }

  rect(x: number, y: number, w: number, h: number, c: Colour): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    for (let py = y0; py < y1; py += 1) for (let px = x0; px < x1; px += 1) this.point(px, py, c);
  }

  /** A rectangle with its four corners rounded off, drawn as the body plus four filled quarter circles. */
  roundRect(x: number, y: number, w: number, h: number, r: number, c: Colour): void {
    const radius = Math.max(0, Math.min(r, Math.min(w, h) / 2));
    this.rect(x + radius, y, w - radius * 2, h, c);
    this.rect(x, y + radius, radius, h - radius * 2, c);
    this.rect(x + w - radius, y + radius, radius, h - radius * 2, c);
    for (const [cx, cy] of [
      [x + radius, y + radius],
      [x + w - radius, y + radius],
      [x + radius, y + h - radius],
      [x + w - radius, y + h - radius],
    ]) {
      for (let py = Math.floor(cy - radius); py <= cy + radius; py += 1) {
        for (let px = Math.floor(cx - radius); px <= cx + radius; px += 1) {
          const dx = px - cx;
          const dy = py - cy;
          if (dx * dx + dy * dy <= radius * radius) this.point(px, py, c);
        }
      }
    }
  }

  circle(cx: number, cy: number, r: number, c: Colour): void {
    for (let py = Math.floor(cy - r); py <= cy + r; py += 1) {
      for (let px = Math.floor(cx - r); px <= cx + r; px += 1) {
        const dx = px - cx;
        const dy = py - cy;
        if (dx * dx + dy * dy <= r * r) this.point(px, py, c);
      }
    }
  }

  /** The band of an annulus between two angles in degrees, 0 at three o'clock and turning clockwise. */
  ring(cx: number, cy: number, r: number, thickness: number, c: Colour, from = 0, to = 360): void {
    const inner = Math.max(0, r - thickness / 2);
    const outer = r + thickness / 2;
    for (let py = Math.floor(cy - outer); py <= cy + outer; py += 1) {
      for (let px = Math.floor(cx - outer); px <= cx + outer; px += 1) {
        const dx = px - cx;
        const dy = py - cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < inner || d > outer) continue;
        let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (angle < 0) angle += 360;
        const inside = from <= to ? angle >= from && angle <= to : angle >= from || angle <= to;
        if (inside) this.point(px, py, c);
      }
    }
  }

  /** A filled polygon: each scanline filled between its first and last edge crossing. */
  poly(points: number[][], c: Colour): void {
    let top = Infinity;
    let bottom = -Infinity;
    for (const p of points) {
      top = Math.min(top, p[1] as number);
      bottom = Math.max(bottom, p[1] as number);
    }
    for (let py = Math.floor(top); py <= Math.ceil(bottom); py += 1) {
      const hits: number[] = [];
      for (let i = 0; i < points.length; i += 1) {
        const a = points[i] as number[];
        const b = points[(i + 1) % points.length] as number[];
        const ay = a[1] as number;
        const by = b[1] as number;
        if (ay === by) continue;
        if ((py >= Math.min(ay, by) && py < Math.max(ay, by))) {
          const t = (py - ay) / (by - ay);
          hits.push((a[0] as number) + t * ((b[0] as number) - (a[0] as number)));
        }
      }
      hits.sort((p, q) => p - q);
      for (let i = 0; i + 1 < hits.length; i += 2) {
        this.rect(hits[i] as number, py, (hits[i + 1] as number) - (hits[i] as number) + 1, 1, c);
      }
    }
  }

  /** A straight stroke of the given thickness, drawn as overlapping discs. */
  stroke(x1: number, y1: number, x2: number, y2: number, thickness: number, c: Colour): void {
    const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1));
    for (let i = 0; i <= steps; i += 1) {
      const t = steps === 0 ? 0 : i / steps;
      this.circle(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, thickness / 2, c);
    }
  }
}

// ---------------------------------------------------------------- the lettering

const GLYPH_PIXELS: Record<string, number[]> = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1e],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ',': [0x00, 0x00, 0x00, 0x00, 0x0c, 0x04, 0x08],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  ';': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x04, 0x08],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  "'": [0x04, 0x04, 0x08, 0x00, 0x00, 0x00, 0x00],
  '/': [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  '%': [0x19, 0x1a, 0x02, 0x04, 0x08, 0x0b, 0x13],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '!': [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  '?': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x00, 0x04],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  '°': [0x0c, 0x12, 0x12, 0x0c, 0x00, 0x00, 0x00],
  '$': [0x04, 0x0f, 0x14, 0x0e, 0x05, 0x1e, 0x04],
  '·': [0x00, 0x00, 0x0c, 0x0c, 0x00, 0x00, 0x00],
  '=': [0x00, 0x00, 0x1f, 0x00, 0x1f, 0x00, 0x00],
  '&': [0x0c, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0d],
};

const CELL = 6; // five columns of glyph plus one of space

function textWidth(text: string, scale: number, tracking = 0): number {
  return text.length * (CELL * scale + tracking) - tracking - scale;
}

function drawText(c: Canvas, text: string, x: number, y: number, scale: number, colour: Colour, tracking = 0): number {
  let pen = x;
  for (const raw of text) {
    const ch = raw.toUpperCase();
    const rows = GLYPH_PIXELS[ch];
    if (rows) {
      for (let row = 0; row < 7; row += 1) {
        const bits = rows[row] as number;
        let column = 0;
        while (column < 5) {
          if ((bits >> (4 - column)) & 1) {
            let run = 1;
            while (column + run < 5 && ((bits >> (4 - (column + run))) & 1)) run += 1;
            c.rect(pen + column * scale, y + row * scale, run * scale, scale, colour);
            column += run;
          } else {
            column += 1;
          }
        }
      }
    }
    pen += CELL * scale + tracking;
  }
  return pen - tracking;
}

function drawCentred(c: Canvas, text: string, cx: number, y: number, scale: number, colour: Colour, tracking = 0): void {
  drawText(c, text, cx - textWidth(text, scale, tracking) / 2, y, scale, colour, tracking);
}

/** The words of `text` broken into lines that fit `maxWidth` pixels at `scale`. */
function wrap(text: string, maxWidth: number, scale: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line === '' ? word : `${line} ${word}`;
    if (textWidth(next, scale) <= maxWidth || line === '') line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

// ---------------------------------------------------------------- pictograms

function iconJet(c: Canvas, x: number, y: number, s: number): void {
  const at = (u: number, v: number): number[] => [x + u * s, y + v * s];
  c.ring(x + s * 0.42, y + s * 0.56, s * 0.36, 3, EDGE, 150, 300);
  c.ring(x + s * 0.42, y + s * 0.56, s * 0.47, 3, EDGE, 165, 285);
  c.poly(
    [
      at(0.06, 0.5),
      at(0.34, 0.44),
      at(0.56, 0.16),
      at(0.68, 0.16),
      at(0.66, 0.42),
      at(0.92, 0.47),
      at(0.92, 0.56),
      at(0.62, 0.6),
      at(0.52, 0.86),
      at(0.42, 0.86),
      at(0.46, 0.6),
      at(0.06, 0.58),
    ],
    PAPER,
  );
  c.poly([at(0.16, 0.2), at(0.22, 0.06), at(0.3, 0.2), at(0.26, 0.34), at(0.18, 0.34)], AMBER);
  c.poly([at(0.3, 0.3), at(0.34, 0.16), at(0.42, 0.28), at(0.38, 0.42), at(0.3, 0.42)], RED);
}

function iconCandle(c: Canvas, x: number, y: number, s: number): void {
  c.rect(x + s * 0.4, y + s * 0.42, s * 0.2, s * 0.46, [200, 210, 228]);
  c.rect(x + s * 0.4, y + s * 0.42, s * 0.2, s * 0.07, [150, 164, 186]);
  c.poly(
    [
      [x + s * 0.5, y + s * 0.1],
      [x + s * 0.61, y + s * 0.29],
      [x + s * 0.5, y + s * 0.38],
      [x + s * 0.39, y + s * 0.29],
    ],
    AMBER,
  );
  c.poly(
    [
      [x + s * 0.5, y + s * 0.2],
      [x + s * 0.55, y + s * 0.3],
      [x + s * 0.5, y + s * 0.34],
      [x + s * 0.45, y + s * 0.3],
    ],
    PAPER,
  );
  c.stroke(x + s * 0.5, y + s * 0.1, x + s * 0.5, y + s * 0.04, 3, AMBER);
}

/** A burning barricade: the simplest mark a riot reads as, even at a thumbnail's size. */
function iconFlame(c: Canvas, x: number, y: number, s: number): void {
  const at = (u: number, v: number): number[] => [x + u * s, y + v * s];
  c.poly(
    [
      at(0.5, 0.04),
      at(0.68, 0.32),
      at(0.6, 0.42),
      at(0.74, 0.54),
      at(0.7, 0.74),
      at(0.5, 0.84),
      at(0.3, 0.74),
      at(0.26, 0.54),
      at(0.4, 0.42),
      at(0.32, 0.32),
    ],
    RED,
  );
  c.poly([at(0.5, 0.36), at(0.58, 0.5), at(0.56, 0.66), at(0.5, 0.74), at(0.44, 0.66), at(0.42, 0.5)], AMBER);
  c.rect(x + s * 0.12, y + s * 0.86, s * 0.76, s * 0.06, [120, 134, 156]);
}

function iconTrefoil(c: Canvas, x: number, y: number, s: number): void {
  const cx = x + s * 0.5;
  const cy = y + s * 0.5;
  for (let blade = 0; blade < 3; blade += 1) {
    const start = -20 + blade * 120;
    c.ring(cx, cy, s * 0.34, s * 0.22, AMBER, start, start + 55);
  }
  c.circle(cx, cy, s * 0.12, AMBER);
  c.circle(cx, cy, s * 0.05, INK);
}

function iconChart(c: Canvas, x: number, y: number, s: number): void {
  const bars = [0.72, 0.56, 0.36, 0.2];
  bars.forEach((height, i) => {
    c.rect(x + s * (0.1 + i * 0.2), y + s * 0.9 - s * height, s * 0.12, s * height, CYAN);
  });
  c.stroke(x + s * 0.14, y + s * 0.28, x + s * 0.78, y + s * 0.62, 6, RED);
  c.poly(
    [
      [x + s * 0.5, y + s * 0.5],
      [x + s * 0.86, y + s * 0.62],
      [x + s * 0.6, y + s * 0.76],
    ],
    RED,
  );
}

function iconBoat(c: Canvas, x: number, y: number, s: number): void {
  c.poly(
    [
      [x + s * 0.18, y + s * 0.56],
      [x + s * 0.9, y + s * 0.56],
      [x + s * 0.72, y + s * 0.76],
      [x + s * 0.34, y + s * 0.76],
    ],
    [166, 180, 200],
  );
  c.rect(x + s * 0.44, y + s * 0.38, s * 0.06, s * 0.18, [166, 180, 200]);
  c.poly(
    [
      [x + s * 0.5, y + s * 0.3],
      [x + s * 0.5, y + s * 0.54],
      [x + s * 0.68, y + s * 0.54],
    ],
    CYAN,
  );
  for (let i = 0; i < 3; i += 1) {
    const wy = y + s * (0.84 + i * 0.06);
    const half = s * (0.32 - i * 0.05);
    c.stroke(x + s * 0.5 - half, wy, x + s * 0.5 + half, wy, 4, i === 0 ? CYAN : [52, 104, 138]);
  }
}

function iconTrain(c: Canvas, x: number, y: number, s: number): void {
  c.roundRect(x + s * 0.16, y + s * 0.12, s * 0.68, s * 0.54, s * 0.12, [176, 190, 210]);
  c.rect(x + s * 0.26, y + s * 0.24, s * 0.2, s * 0.16, INK);
  c.rect(x + s * 0.54, y + s * 0.24, s * 0.2, s * 0.16, INK);
  c.circle(x + s * 0.32, y + s * 0.78, s * 0.08, VIOLET);
  c.circle(x + s * 0.68, y + s * 0.78, s * 0.08, VIOLET);
  c.stroke(x + s * 0.2, y + s * 0.92, x + s * 0.8, y + s * 0.92, 3, [110, 124, 146]);
}

/** A medical cross and a heartbeat: a hospital, on the day its oxygen ran short. */
function iconPulse(c: Canvas, x: number, y: number, s: number): void {
  c.rect(x + s * 0.2, y + s * 0.06, s * 0.16, s * 0.42, CYAN);
  c.rect(x + s * 0.05, y + s * 0.18, s * 0.46, s * 0.16, CYAN);
  const beats = [
    [0.04, 0.78],
    [0.28, 0.78],
    [0.4, 0.52],
    [0.54, 0.96],
    [0.68, 0.78],
    [0.98, 0.78],
  ];
  for (let i = 0; i + 1 < beats.length; i += 1) {
    const a = beats[i] as number[];
    const b = beats[i + 1] as number[];
    c.stroke(x + (a[0] as number) * s, y + (a[1] as number) * s, x + (b[0] as number) * s, y + (b[1] as number) * s, 3, CYAN);
  }
}

/** A roadblock: crossed timbers on a base, what a blocked street looks like from a distance. */
function iconBarrier(c: Canvas, x: number, y: number, s: number): void {
  c.stroke(x + s * 0.16, y + s * 0.1, x + s * 0.62, y + s * 0.7, 7, RED);
  c.stroke(x + s * 0.62, y + s * 0.1, x + s * 0.16, y + s * 0.7, 7, RED);
  c.rect(x + s * 0.1, y + s * 0.74, s * 0.58, s * 0.1, RED);
  c.rect(x + s * 0.72, y + s * 0.2, s * 0.18, s * 0.64, [120, 134, 156]);
}

/** An arrow climbing: a rate lifted, a price index on the way up. */
function iconArrowUp(c: Canvas, x: number, y: number, s: number): void {
  c.poly(
    [
      [x + s * 0.5, y + s * 0.04],
      [x + s * 0.84, y + s * 0.42],
      [x + s * 0.62, y + s * 0.42],
      [x + s * 0.62, y + s * 0.66],
      [x + s * 0.38, y + s * 0.66],
      [x + s * 0.38, y + s * 0.42],
      [x + s * 0.16, y + s * 0.42],
    ],
    AMBER,
  );
  c.rect(x + s * 0.38, y + s * 0.72, s * 0.24, s * 0.07, AMBER);
  c.rect(x + s * 0.38, y + s * 0.85, s * 0.24, s * 0.07, AMBER);
}

/** A gavel and its block: a courtroom, on a day of sentences. */
function iconGavel(c: Canvas, x: number, y: number, s: number): void {
  c.roundRect(x + s * 0.1, y + s * 0.18, s * 0.5, s * 0.26, 4, [186, 200, 220]);
  c.rect(x + s * 0.32, y + s * 0.44, s * 0.1, s * 0.3, [186, 200, 220]);
  c.rect(x + s * 0.06, y + s * 0.8, s * 0.6, s * 0.1, [120, 134, 156]);
  c.stroke(x + s * 0.7, y + s * 0.2, x + s * 0.9, y + s * 0.5, 3, AMBER);
}

function iconHeat(c: Canvas, x: number, y: number, s: number): void {
  const cx = x + s * 0.36;
  const cy = y + s * 0.42;
  c.circle(cx, cy, s * 0.18, AMBER);
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4;
    c.stroke(cx + Math.cos(a) * s * 0.25, cy + Math.sin(a) * s * 0.25, cx + Math.cos(a) * s * 0.35, cy + Math.sin(a) * s * 0.35, 4, AMBER);
  }
  const tx = x + s * 0.74;
  c.roundRect(tx, y + s * 0.16, s * 0.14, s * 0.56, s * 0.07, [180, 194, 214]);
  c.circle(tx + s * 0.07, y + s * 0.76, s * 0.12, RED);
  c.rect(tx + s * 0.045, y + s * 0.4, s * 0.05, s * 0.34, RED);
}

// ---------------------------------------------------------------- the picture

/** One story of the day: where it was, what happened, and the pictogram beside it. */
interface Story {
  tag: string;
  lines: string[];
  accent: Colour;
  icon: (c: Canvas, x: number, y: number, s: number) => void;
}

const LEAD: Story = {
  tag: 'MIDDLE EAST · IRAN WAR · STRAIT OF HORMUZ',
  lines: ['US F-16 DOWNED', 'OVER STRAIT OF HORMUZ'],
  accent: RED,
  icon: iconJet,
};

const STORIES: Story[] = [
  {
    tag: 'EUROPE · UKRAINE',
    lines: ['KYIV MOURNS 13', 'KILLED IN TWO DAYS', 'OF RUSSIAN STRIKES'],
    accent: CYAN,
    icon: iconCandle,
  },
  {
    tag: 'EUROPE · RUSSIA',
    lines: ['5 DIE AT SAROV', 'NUCLEAR CENTRE', 'IN AN ACCIDENT'],
    accent: CYAN,
    icon: iconTrefoil,
  },
  {
    tag: 'EUROPE · ITALY',
    lines: ['24-HOUR STRIKE', 'HALTS TRAINS AND', 'FLIGHTS NATIONWIDE'],
    accent: CYAN,
    icon: iconTrain,
  },
  {
    tag: 'EUROPE · AUSTRIA',
    lines: ['MILITARY SERVICE', 'EXTENDED TO', 'NINE MONTHS'],
    accent: CYAN,
    icon: iconBarrier,
  },
  {
    tag: 'MIDDLE EAST · GAZA',
    lines: ['HOSPITALS CUT', 'OXYGEN AS FUEL', 'RUNS SHORT'],
    accent: RED,
    icon: iconPulse,
  },
  {
    tag: 'LEBANON · BEIRUT',
    lines: ['BEIRUT ROADS', 'BLOCKED OVER', 'HEZBOLLAH ARMS'],
    accent: RED,
    icon: iconBarrier,
  },
  {
    tag: 'ASIA · INDONESIA',
    lines: ['PAPUA RIOTS KILL', '62; 11,000 FLEE', 'THE VIOLENCE'],
    accent: AMBER,
    icon: iconFlame,
  },
  {
    tag: 'ASIA · INDIA',
    lines: ['RBI HIKES RATE', 'TO 6.00% AS', 'INFLATION BITES'],
    accent: AMBER,
    icon: iconArrowUp,
  },
  {
    tag: 'ASIA · SOUTH KOREA',
    lines: ["YOON'S SENTENCE", 'CUT TO 23 YEARS'],
    accent: AMBER,
    icon: iconGavel,
  },
  {
    tag: 'ASIA · HONG KONG',
    lines: ['LIFE TERMS FOR', 'THREE OVER CHOI', 'MURDER'],
    accent: AMBER,
    icon: iconGavel,
  },
  {
    tag: 'AMERICAS · USA',
    lines: ['PAYROLLS FALL', '6,000; JOBLESS', 'RATE 4.0%'],
    accent: VIOLET,
    icon: iconChart,
  },
  {
    tag: 'AMERICAS · USA',
    lines: ['BOLTON GETS SIX', 'MONTHS AND A', '$2M FINE'],
    accent: VIOLET,
    icon: iconGavel,
  },
  {
    tag: 'AMERICAS · CUBA',
    lines: ['PLANE DROPS', 'LEAFLETS OVER', 'HAVANA'],
    accent: VIOLET,
    icon: iconJet,
  },
  {
    tag: 'AFRICA · AT SEA',
    lines: ['23 DROWN OFF', 'TUNISIA; 100', 'MISSING AT SEA'],
    accent: GREEN,
    icon: iconBoat,
  },
  {
    tag: 'WORLD · MARKETS',
    lines: ['AI STOCKS SLIDE:', 'KOSPI -5%,', 'NASDAQ -2.4%'],
    accent: RED,
    icon: iconChart,
  },
  {
    tag: 'OCEANIA · SYDNEY',
    lines: ['SYDNEY HITS', '41.7°C; FIRE BANS', 'DECLARED'],
    accent: GREEN,
    icon: iconHeat,
  },
  {
    tag: 'ASIA · KAMCHATKA',
    lines: ['SHIVELUCH ASH', 'REACHES 10 KM'],
    accent: AMBER,
    icon: iconHeat,
  },
  {
    tag: 'AMERICAS · USA',
    lines: ['TRUMP SIGNS', 'PERMITTING LAW,', 'EYES KEYSTONE XL'],
    accent: VIOLET,
    icon: iconBarrier,
  },
];

function drawHeader(c: Canvas): void {
  c.rect(0, 0, SIZE, 8, RED);
  drawText(c, 'ONE DAY IN WORLD NEWS', MARGIN, 38, 2, MUTED, 3);
  drawText(c, '4 DECEMBER 2026', MARGIN, 62, 6, PAPER);
  const label = 'FRIDAY';
  const pillWidth = textWidth(label, 2, 3) + 32;
  c.roundRect(SIZE - MARGIN - pillWidth, 40, pillWidth, 36, 18, RED);
  drawText(c, label, SIZE - MARGIN - pillWidth + 16, 50, 2, PAPER, 3);
  c.rect(MARGIN, 126, SIZE - MARGIN * 2, 2, EDGE);
}

function drawLead(c: Canvas, top: number, height: number): void {
  c.roundRect(MARGIN, top, SIZE - MARGIN * 2, height, 20, CARD);
  c.roundRect(MARGIN + 14, top + 20, 7, height - 40, 3, LEAD.accent);

  const iconSize = 88;
  const iconX = MARGIN + 30;
  const iconY = top + (height - iconSize) / 2;
  LEAD.icon(c, iconX, iconY, iconSize);

  const textX = iconX + iconSize + 30;
  drawText(c, LEAD.tag, textX, top + 12, 2, [242, 140, 132], 2);
  let lineY = top + 34;
  for (const line of LEAD.lines) {
    drawText(c, line, textX, lineY, 4, PAPER);
    lineY += 34;
  }
  const subtitle = wrap('PILOT RESCUED BY A DRONE BOAT; TANKERS ON EDGE', SIZE - MARGIN - textX - 24, 2);
  let subY = lineY + 2;
  for (const line of subtitle) {
    drawText(c, line, textX, subY, 2, MUTED, 1);
    subY += 20;
  }
}

function drawCard(c: Canvas, story: Story, x: number, y: number, w: number, h: number): void {
  c.roundRect(x, y, w, h, 14, CARD);
  c.roundRect(x + 12, y + 14, 5, h - 28, 2, story.accent);

  const iconSize = 24;
  story.icon(c, x + w - iconSize - 14, y + 6, iconSize);

  drawText(c, story.tag, x + 22, y + 8, 2, story.accent, 1);
  let lineY = y + 34;
  for (const line of story.lines.slice(0, 3)) {
    drawText(c, line, x + 22, lineY, 2, PAPER);
    lineY += 19;
  }
}

function drawPicture(): Canvas {
  const c = new Canvas(SIZE, SIZE, INK);
  drawHeader(c);

  const leadTop = 118;
  const leadHeight = 128;
  drawLead(c, leadTop, leadHeight);

  const gridTop = leadTop + leadHeight + 8;
  const gap = 6;
  const cardWidth = (SIZE - MARGIN * 2 - gap * 2) / 3;
  const cardHeight = 116;
  STORIES.forEach((story, i) => {
    const column = i % 3;
    const row = Math.floor(i / 3);
    drawCard(c, story, MARGIN + column * (cardWidth + gap), gridTop + row * (cardHeight + gap), cardWidth, cardHeight);
  });

  drawCentred(c, 'SOURCES: AP · REUTERS · BBC · NEWS.MAKE.FUN', SIZE / 2, SIZE - 26, 2, [92, 106, 126], 2);
  return c;
}

// ---------------------------------------------------------------- the file

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[n] = value;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function chunk(type: string, body: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

/** The image as a whole PNG: signature, IHDR, one IDAT of every filtered row, IEND. */
function encodePng(c: Canvas): Buffer {
  const rows = Buffer.alloc((c.width * 4 + 1) * c.height);
  for (let y = 0; y < c.height; y += 1) {
    const at = y * (c.width * 4 + 1);
    rows[at] = 0;
    Buffer.from(c.data.buffer, y * c.width * 4, c.width * 4).copy(rows, at + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(c.width, 0);
  header.writeUInt32BE(c.height, 4);
  header[8] = 8; // bits per channel
  header[9] = 6; // truecolour with alpha
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const picture = encodePng(drawPicture());
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, 'entry.png'), picture);
console.error(`entry.png: ${picture.length} bytes, ${SIZE}x${SIZE}`);
