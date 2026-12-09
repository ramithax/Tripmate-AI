/*
 * A hero that is one continuous camera move, driven by the scroll: inside a
 * private jet's cabin, towards the big round window, through the glass into
 * cloud, out to the aircraft and back until it is small in a wide sky.
 *
 * The film never plays. The scroll picks a frame of the 24 fps source and
 * the decoder is asked for it once per new frame. Titles come out of focus
 * like film titles; "Every mile planned for you." rises from behind the
 * fuselage, clipped along the aircraft's measured top edge. At the end the
 * final scene holds at full viewport size and scrolls naturally into the
 * rest of the page. Narrow screens get their own cut of the film, and the
 * crop follows the action. Sound is off until asked for, then mixed from
 * filtered noise in the browser, following where the camera is. Under
 * reduced motion the film is two held frames.
 *
 * Fonts: Hanken Grotesk and Instrument Serif italic.
 */

import { Fragment, useEffect, useRef, useState, type RefObject } from "react";
import { ArrowDown, Volume2, VolumeX, type LucideIcon } from "lucide-react";
import { smoothScrollTo } from "@/lib/smooth-scroll";

/* One requestAnimationFrame loop for the whole page.

   Every animated part (the film, each section) registers a scene. A scene
   is only ticked while an IntersectionObserver says it is near the
   viewport. Each tick reads all geometry first and only then writes, so
   no write ever forces a layout for the next read. When no scene asks for
   another frame the loop sleeps until the page scrolls, resizes or a scene
   kicks it. */

type Scene = {
  /** Read geometry. Called for every active scene before any write. */
  read?: () => void;
  /** Write styles. Return true to be called again next frame. */
  write: (now: number, dt: number) => boolean;
  /** Told when the scene comes near the viewport or leaves it. */
  onActive?: (active: boolean) => void;
};

type Entry = { scene: Scene; active: boolean };

const entries = new Set<Entry>();

let raf = 0;

let last = 0;

let listening = false;

function tick(now: number) {
  raf = 0;
  const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
  last = now;
  let again = false;
  for (const e of entries) if (e.active) e.scene.read?.();
  for (const e of entries) if (e.active && e.scene.write(now, dt)) again = true;
  if (again) raf = requestAnimationFrame(tick);
  else last = 0;
}

function wake() {
  if (raf) return;
  for (const e of entries) {
    if (e.active) {
      raf = requestAnimationFrame(tick);
      return;
    }
  }
}

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("scroll", wake, { passive: true });
  window.addEventListener("resize", wake);
}

/** Registers a scene, active while `el` is within `margin` of the viewport. */
function addScene(el: Element, scene: Scene, margin = "50% 0px"): () => void {
  listen();
  const entry: Entry = { scene, active: false };
  entries.add(entry);
  const io = new IntersectionObserver(
    ([e]) => {
      entry.active = !!e?.isIntersecting;
      scene.onActive?.(entry.active);
      if (entry.active) wake();
    },
    { rootMargin: margin },
  );
  io.observe(el);
  return () => {
    io.disconnect();
    entries.delete(entry);
  };
}

/* Style writes only when the value changes. */
const cache = new WeakMap<HTMLElement | SVGElement, Record<string, string>>();

function put(el: HTMLElement | SVGElement, prop: string, value: string) {
  let c = cache.get(el);
  if (!c) cache.set(el, (c = {}));
  if (c[prop] === value) return;
  c[prop] = value;
  el.style.setProperty(prop, value);
}

/* Time-based smoothing: the same feel at 60 Hz and 120 Hz. */
function follow(current: number, target: number, dt: number, tau: number) {
  const next = current + (target - current) * (1 - Math.exp(-dt / tau));
  return Math.abs(target - next) < 2e-5 ? target : next;
}

/* Static film grain: generated once, one texel per device pixel, never
   animated. Plain alpha (no blend mode), so the compositor only stacks it
   over the video layer and nothing is repainted per frame. */
function grainTile(size = 128, strength = 9): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < size * size; i++) {
    const v = Math.random() < 0.5 ? 0 : 255;
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
    d[i * 4 + 3] = Math.random() * strength; // 9: ≤ 3.5 %, ~1.8 % on average
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL("image/png");
}

/* Top edge of the aircraft in the film, measured frame by frame from the
   source (scripted edge scan against the sky, 3-column median). Used to
   clip the rising brand reveal so it emerges from behind the fuselage.
   Values are fractions of the frame (0 = top). */

const SIL_X = [
  0.3, 0.325, 0.35, 0.375, 0.4, 0.425, 0.45, 0.475, 0.5, 0.525, 0.55, 0.575, 0.6, 0.625, 0.65,
  0.675, 0.7, 0.725, 0.75, 0.775, 0.8, 0.825, 0.85, 0.875, 0.9, 0.925, 0.95,
];

const SIL_T0 = 11.25;

const SIL_DT = 0.125;

const SIL_Y: number[][] = [
  [
    0.315, 0.307, 0.304, 0.304, 0.311, 0.322, 0.322, 0.322, 0.319, 0.315, 0.315, 0.311, 0.311,
    0.307, 0.304, 0.304, 0.3, 0.3, 0.289, 0.289, 0.289, 0.289, 0.285, 0.278, 0.278, 0.281, 0.281,
  ], // 11.250 s
  [
    0.33, 0.322, 0.322, 0.322, 0.337, 0.337, 0.337, 0.333, 0.33, 0.33, 0.326, 0.322, 0.322, 0.319,
    0.315, 0.311, 0.311, 0.304, 0.304, 0.304, 0.296, 0.296, 0.296, 0.296, 0.296, 0.293, 0.293,
  ], // 11.375 s
  [
    0.341, 0.333, 0.333, 0.333, 0.348, 0.348, 0.344, 0.341, 0.341, 0.337, 0.333, 0.333, 0.33, 0.326,
    0.326, 0.319, 0.315, 0.315, 0.311, 0.311, 0.307, 0.307, 0.307, 0.304, 0.304, 0.304, 0.304,
  ], // 11.500 s
  [
    0.352, 0.344, 0.344, 0.344, 0.356, 0.356, 0.356, 0.352, 0.348, 0.348, 0.344, 0.341, 0.337,
    0.333, 0.326, 0.33, 0.326, 0.326, 0.322, 0.319, 0.319, 0.319, 0.315, 0.315, 0.319, 0.322, 0.333,
  ], // 11.625 s
  [
    0.367, 0.359, 0.356, 0.356, 0.367, 0.367, 0.363, 0.363, 0.359, 0.356, 0.352, 0.348, 0.348,
    0.344, 0.341, 0.337, 0.337, 0.333, 0.333, 0.33, 0.33, 0.33, 0.33, 0.333, 0.344, 0.363, 0.389,
  ], // 11.750 s
  [
    0.378, 0.367, 0.367, 0.367, 0.378, 0.378, 0.374, 0.37, 0.367, 0.363, 0.363, 0.359, 0.348, 0.348,
    0.348, 0.344, 0.341, 0.341, 0.341, 0.337, 0.337, 0.341, 0.348, 0.363, 0.389, 0.426, 0.441,
  ], // 11.875 s
  [
    0.389, 0.378, 0.378, 0.381, 0.385, 0.385, 0.381, 0.378, 0.374, 0.374, 0.37, 0.363, 0.363, 0.363,
    0.359, 0.356, 0.352, 0.348, 0.348, 0.348, 0.352, 0.363, 0.381, 0.411, 0.437, 0.459, 0.493,
  ], // 12.000 s
  [
    0.4, 0.389, 0.385, 0.385, 0.393, 0.393, 0.389, 0.385, 0.385, 0.381, 0.378, 0.374, 0.367, 0.367,
    0.363, 0.363, 0.359, 0.359, 0.359, 0.363, 0.37, 0.396, 0.426, 0.448, 0.481, 0.663, 0.685,
  ], // 12.125 s
  [
    0.411, 0.4, 0.393, 0.393, 0.4, 0.4, 0.396, 0.393, 0.389, 0.385, 0.381, 0.378, 0.378, 0.374,
    0.37, 0.37, 0.367, 0.367, 0.374, 0.378, 0.404, 0.441, 0.456, 0.481, 0.67, 0.67, 0.696,
  ], // 12.250 s
  [
    0.419, 0.411, 0.404, 0.404, 0.411, 0.411, 0.407, 0.404, 0.4, 0.396, 0.385, 0.381, 0.385, 0.381,
    0.381, 0.378, 0.378, 0.378, 0.389, 0.415, 0.444, 0.47, 0.507, 0.681, 0.681, 0.681, 0.681,
  ], // 12.375 s
  [
    0.426, 0.422, 0.411, 0.411, 0.415, 0.415, 0.411, 0.411, 0.407, 0.404, 0.4, 0.393, 0.393, 0.389,
    0.389, 0.389, 0.389, 0.393, 0.411, 0.452, 0.467, 0.504, 0.67, 0.689, 0.689, 0.689, 0.704,
  ], // 12.500 s
  [
    0.43, 0.43, 0.419, 0.419, 0.422, 0.422, 0.419, 0.415, 0.411, 0.407, 0.407, 0.404, 0.396, 0.396,
    0.393, 0.393, 0.396, 0.407, 0.437, 0.463, 0.5, 0.674, 0.693, 0.693, 0.7, 0.7, 0.7,
  ], // 12.625 s
  [
    0.437, 0.43, 0.426, 0.426, 0.426, 0.426, 0.426, 0.422, 0.419, 0.415, 0.411, 0.407, 0.404, 0.404,
    0.4, 0.4, 0.404, 0.426, 0.459, 0.485, 0.704, 0.707, 0.707, 0.707, 0.707, 0.707, 0.707,
  ], // 12.750 s
  [
    0.441, 0.437, 0.433, 0.43, 0.43, 0.43, 0.43, 0.426, 0.422, 0.419, 0.415, 0.407, 0.407, 0.407,
    0.407, 0.407, 0.419, 0.448, 0.474, 0.504, 0.711, 0.715, 0.711, 0.711, 0.711, 0.711, 0.715,
  ], // 12.875 s
  [
    0.441, 0.441, 0.441, 0.433, 0.433, 0.433, 0.433, 0.43, 0.426, 0.419, 0.419, 0.419, 0.415, 0.411,
    0.411, 0.415, 0.433, 0.463, 0.489, 0.693, 0.711, 0.711, 0.711, 0.715, 0.715, 0.719, 0.719,
  ], // 13.000 s
  [
    0.444, 0.444, 0.444, 0.437, 0.437, 0.437, 0.437, 0.433, 0.43, 0.419, 0.419, 0.419, 0.419, 0.415,
    0.415, 0.422, 0.448, 0.478, 0.507, 0.696, 0.711, 0.722, 0.722, 0.722, 0.722, 0.722, 0.722,
  ], // 13.125 s
  [
    0.444, 0.444, 0.444, 0.441, 0.441, 0.441, 0.437, 0.433, 0.433, 0.422, 0.419, 0.419, 0.419,
    0.419, 0.419, 0.43, 0.463, 0.489, 0.7, 0.715, 0.726, 0.73, 0.73, 0.73, 0.726, 0.726, 0.726,
  ], // 13.250 s
  [
    0.448, 0.448, 0.448, 0.441, 0.441, 0.441, 0.441, 0.437, 0.433, 0.426, 0.426, 0.426, 0.422,
    0.422, 0.422, 0.444, 0.474, 0.704, 0.719, 0.719, 0.73, 0.73, 0.733, 0.711, 0.73, 0.73, 0.73,
  ], // 13.375 s
  [
    0.378, 0.378, 0.444, 0.444, 0.444, 0.441, 0.441, 0.437, 0.433, 0.43, 0.426, 0.426, 0.422, 0.422,
    0.43, 0.456, 0.485, 0.707, 0.707, 0.707, 0.73, 0.73, 0.733, 0.726, 0.73, 0.73, 0.733,
  ], // 13.500 s
  [
    0.363, 0.363, 0.448, 0.448, 0.448, 0.444, 0.444, 0.441, 0.437, 0.433, 0.43, 0.426, 0.426, 0.426,
    0.433, 0.467, 0.496, 0.719, 0.719, 0.719, 0.715, 0.726, 0.726, 0.726, 0.73, 0.73, 0.733,
  ], // 13.625 s
  [
    0.367, 0.367, 0.448, 0.448, 0.448, 0.444, 0.444, 0.441, 0.437, 0.433, 0.433, 0.43, 0.426, 0.426,
    0.444, 0.474, 0.722, 0.722, 0.719, 0.719, 0.711, 0.73, 0.73, 0.73, 0.737, 0.737, 0.737,
  ], // 13.750 s
  [
    0.367, 0.367, 0.452, 0.452, 0.448, 0.444, 0.444, 0.441, 0.437, 0.437, 0.433, 0.43, 0.43, 0.43,
    0.452, 0.481, 0.722, 0.722, 0.719, 0.719, 0.711, 0.733, 0.733, 0.733, 0.737, 0.737, 0.737,
  ], // 13.875 s
  [
    0.37, 0.37, 0.452, 0.452, 0.448, 0.444, 0.444, 0.444, 0.441, 0.437, 0.433, 0.43, 0.43, 0.433,
    0.459, 0.489, 0.722, 0.722, 0.719, 0.719, 0.719, 0.726, 0.741, 0.741, 0.741, 0.737, 0.741,
  ], // 14.000 s
  [
    0.37, 0.37, 0.452, 0.452, 0.452, 0.448, 0.448, 0.444, 0.441, 0.437, 0.433, 0.433, 0.433, 0.437,
    0.467, 0.715, 0.722, 0.722, 0.715, 0.715, 0.715, 0.726, 0.737, 0.737, 0.726, 0.726, 0.737,
  ], // 14.125 s
  [
    0.374, 0.374, 0.452, 0.452, 0.452, 0.448, 0.448, 0.444, 0.441, 0.437, 0.433, 0.433, 0.433,
    0.444, 0.474, 0.715, 0.715, 0.715, 0.715, 0.715, 0.715, 0.719, 0.737, 0.737, 0.726, 0.726,
    0.737,
  ], // 14.250 s
  [
    0.374, 0.374, 0.456, 0.456, 0.452, 0.448, 0.448, 0.444, 0.441, 0.437, 0.437, 0.433, 0.433,
    0.452, 0.485, 0.707, 0.726, 0.726, 0.715, 0.715, 0.73, 0.73, 0.722, 0.722, 0.722, 0.726, 0.741,
  ], // 14.375 s
  [
    0.378, 0.378, 0.381, 0.448, 0.452, 0.448, 0.448, 0.448, 0.444, 0.441, 0.437, 0.437, 0.437,
    0.463, 0.493, 0.7, 0.73, 0.733, 0.73, 0.73, 0.73, 0.741, 0.741, 0.744, 0.722, 0.741, 0.741,
  ], // 14.500 s
  [
    0.378, 0.378, 0.452, 0.452, 0.452, 0.452, 0.452, 0.448, 0.444, 0.441, 0.437, 0.437, 0.441,
    0.467, 0.696, 0.707, 0.715, 0.73, 0.715, 0.73, 0.73, 0.741, 0.741, 0.722, 0.719, 0.719, 0.737,
  ], // 14.625 s
  [
    0.381, 0.381, 0.452, 0.452, 0.452, 0.452, 0.452, 0.448, 0.444, 0.441, 0.437, 0.437, 0.444,
    0.474, 0.685, 0.696, 0.715, 0.73, 0.715, 0.73, 0.73, 0.741, 0.741, 0.737, 0.722, 0.722, 0.737,
  ], // 14.750 s
];

/** Top edge (frame fraction) at source time t for every SIL_X column. */
function silhouetteAt(t: number, out: number[] = []): number[] {
  const f = Math.min(SIL_Y.length - 1, Math.max(0, (t - SIL_T0) / SIL_DT));
  const i = Math.min(SIL_Y.length - 2, Math.floor(f));
  const k = f - i;
  const a = SIL_Y[i];
  const b = SIL_Y[i + 1];
  for (let j = 0; j < SIL_X.length; j++) out[j] = a[j] + (b[j] - a[j]) * k;
  return out;
}

const FPS = 24;

/* Held a frame short of the end: seeking onto the very last frame fires
   `ended` in some browsers and they then show frame 0. */
const LAST_FRAME = 365;

const HOLD_TIME = (LAST_FRAME + 0.5) / FPS; // 15.229 s

/* Scroll progress (0..1) → source seconds. The points are joined by a
   monotone cubic, so speed changes are curves, never corners, and the film
   can never run backwards while the page goes forwards. */
const DRIVE: ReadonlyArray<readonly [number, number]> = [
  [0.0, 0.0], //    cold open, first frame, title standing
  [0.04, 0.5], //   the title lifts as the cabin starts to drift
  [0.12, 2.5], //   cabin, calm
  [0.22, 5.2], //   window approach
  [0.3, 7.3], //    through the glass into cloud
  [0.35, 8.55], //  whiteout
  [0.42, 10.35], // the aircraft comes out of the cloud, very close
  [0.47, 11.2], //  clear, still very close
  [0.57, 12.7], //  the long pull-back …
  [0.66, 14.1], //  … sky taking over
  [0.71, 14.95], // the wide frame, slowing
  [0.74, 15.18], // almost still
  [0.76, HOLD_TIME], // animation finishes here
  [1.0, HOLD_TIME], //  calm full-screen pause before scrolling down
];

/* Text beats, in scroll progress. `in` is the entrance, `out` the exit
   (always about 1.5× the entrance). Long stretches have no text at all. */
type BeatId = "cold" | "inside" | "final" | "brand";

type Beat = {
  in: readonly [number, number];
  out?: readonly [number, number];
  /** Rises from behind the aircraft silhouette and stays clipped to it. */
  rise?: boolean;
};

const BEATS: Record<BeatId, Beat> = {
  // On screen from load (time-based intro); leaves as the cabin starts moving.
  cold: { in: [-1, 0], out: [0.02, 0.055] },
  // A small label once inside, then nothing.
  inside: { in: [0.065, 0.095], out: [0.12, 0.155] },
  // Appears as the camera pulls back into open sky, then holds during the pause.
  final: { in: [0.54, 0.64] },
  // Big TripMateAI reveal rising from behind the plane at the end of the animation.
  brand: { in: [0.58, 0.74], rise: true },
};

/* Word and letter stagger inside a line, in progress units. */
const WORD_STAGGER = 0.0055;

const CHAR_STAGGER = 0.0011;

/* Rising depth (fraction of the film's height) for the behind-plane reveal. */
const RISE = { depth: 0.16 };

/* Delay between lines of one block, in progress units. */
const STAGGER = 0.0085;

/* The final frame keeps easing back by a hair so it never looks frozen:
   the film sits 1.8 % large throughout and settles to 1.0 over the hold,
   which continues the pull-back instead of reversing it. */
const SETTLE_SCALE = 0.018;

const SETTLE_RANGE: readonly [number, number] = [0.61, 0.76];

/* Narrow (portrait) screens see about a quarter of the frame's width, so
   the crop follows the action: the window first, then the aircraft. Source
   seconds → horizontal focus in the frame (0 = left edge, 1 = right). */
const FOCUS_X: ReadonlyArray<readonly [number, number]> = [
  [0.0, 0.7],
  [1.5, 0.68],
  [3.0, 0.63],
  [4.5, 0.57],
  [5.75, 0.52],
  [7.3, 0.5],
  [9.0, 0.5],
  [10.4, 0.47],
  [11.5, 0.5],
  [13.25, 0.51],
  /* The wide frame: a phone cannot hold the whole aircraft, so it keeps
     the nose and the sky ahead of it, not the tail. */
  [15.3, 0.53],
];

const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);

const easeOut = (u: number) => 1 - Math.pow(1 - u, 3);

const smooth = (u: number) => u * u * (3 - 2 * u);

/* Monotone cubic Hermite interpolation (Fritsch–Carlson). */
function monotoneCurve(
  points: ReadonlyArray<readonly [number, number]>,
  endSlopeZero = false,
): (x: number) => number {
  const n = points.length;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m: number[] = new Array(n);
  m[0] = d[0];
  m[n - 1] = endSlopeZero ? 0 : d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * m[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * m[i + 1]
    );
  };
}

/* Piecewise-linear lookup, for sound levels. */
function linearCurve(points: ReadonlyArray<readonly [number, number]>) {
  return (x: number) => {
    if (x <= points[0][0]) return points[0][1];
    for (let i = 0; i < points.length - 1; i++) {
      const [x0, y0] = points[i];
      const [x1, y1] = points[i + 1];
      if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
    return points[points.length - 1][1];
  };
}

const driveTime = monotoneCurve(DRIVE, true);

const focusX = monotoneCurve(FOCUS_X);

/* Ambient flight soundscape mixed from where the camera is in the film. */

type LayerId = "cabin" | "windowAir" | "wind" | "engine";

const SOUND_FILES: Record<LayerId, string | null> = {
  cabin: null,
  windowAir: null,
  wind: null,
  engine: null,
};

const MASTER = 0.6;

/* Levels against source time (seconds). */
const MIX = {
  cabin: linearCurve([
    [0, 0.9],
    [4.5, 0.9],
    [6.4, 0.5],
    [7.5, 0.12],
    [8.5, 0],
  ]),
  windowAir: linearCurve([
    [0, 0],
    [2.8, 0.04],
    [5.0, 0.3],
    [6.5, 0.75],
    [7.5, 1],
    [8.5, 0.75],
    [10.4, 0.25],
    [12, 0.12],
    [15.3, 0.08],
  ]),
  wind: linearCurve([
    [0, 0],
    [6.6, 0],
    [7.6, 0.3],
    [9.0, 0.7],
    [11, 0.85],
    [15.3, 0.95],
  ]),
  engine: linearCurve([
    [0, 0.22],
    [5.5, 0.22],
    [7.3, 0.12],
    [8.6, 0.45],
    [10.4, 1],
    [11.2, 0.95],
    [13, 0.6],
    [15.3, 0.32],
  ]),
};

/* Engine low-pass (Hz): through the hull, then close, then far. */
const ENGINE_TONE = linearCurve([
  [0, 320],
  [5.5, 420],
  [7.3, 600],
  [8.6, 2500],
  [10.4, 7000],
  [11.2, 6000],
  [13, 2400],
  [15.3, 1100],
]);

/* Low-pass on everything outside (Hz): the cloud closes it down briefly. */
const PRESSURE = linearCurve([
  [0, 16000],
  [7.0, 16000],
  [7.6, 1100],
  [8.4, 800],
  [9.2, 5000],
  [10.0, 16000],
]);

type Layer = {
  gain: GainNode;
  source?: AudioBufferSourceNode;
  synth?: boolean;
};

class AirSound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private outside!: BiquadFilterNode;
  private engineTone!: BiquadFilterNode;
  private layers = {} as Record<LayerId, Layer>;
  private last = new Map<AudioParam, number>();
  private on = false;
  private audible = true;
  private t = 0;
  private suspendTimer = 0;

  get enabled() {
    return this.on;
  }

  /** Call from a click/tap handler (iOS needs the gesture). */
  async enable(t = this.t) {
    this.t = t;
    this.on = true;
    window.clearTimeout(this.suspendTimer);
    if (!this.ctx) this.build();
    const ctx = this.ctx!;
    this.update(t);
    this.applyMaster(0.9);
    if (ctx.state !== "running") await ctx.resume().catch(() => { });
  }

  disable() {
    this.on = false;
    this.applyMaster(0.18);
    window.clearTimeout(this.suspendTimer);
    this.suspendTimer = window.setTimeout(() => {
      if (!this.on) this.ctx?.suspend().catch(() => { });
    }, 900);
  }

  /** Off-screen or hidden tab: fade out without forgetting the switch. */
  setAudible(audible: boolean) {
    if (this.audible === audible) return;
    this.audible = audible;
    if (!this.ctx) return;
    if (audible && this.on) this.ctx.resume().catch(() => { });
    this.applyMaster(audible ? 0.6 : 0.15);
  }

  /** Source time of the frame on screen. Cheap; call every frame. */
  update(t: number) {
    this.t = t;
    if (!this.ctx || !this.on) return;
    for (const id of Object.keys(MIX) as LayerId[]) this.set(this.layers[id].gain.gain, MIX[id](t));
    this.set(this.engineTone.frequency, ENGINE_TONE(t), 0.2);
    this.set(this.outside.frequency, PRESSURE(t), 0.1);
  }

  dispose() {
    window.clearTimeout(this.suspendTimer);
    this.ctx?.close().catch(() => { });
    this.ctx = null;
  }

  private build() {
    const AC: typeof AudioContext =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

    this.outside = ctx.createBiquadFilter();
    this.outside.type = "lowpass";
    this.outside.Q.value = 0.5;
    this.outside.frequency.value = PRESSURE(this.t);
    this.outside.connect(this.master);

    this.engineTone = ctx.createBiquadFilter();
    this.engineTone.type = "lowpass";
    this.engineTone.Q.value = 0.4;
    this.engineTone.frequency.value = ENGINE_TONE(this.t);
    this.engineTone.connect(this.outside);

    const route: Record<LayerId, AudioNode> = {
      cabin: this.master,
      windowAir: this.outside,
      wind: this.outside,
      engine: this.engineTone,
    };
    for (const id of Object.keys(MIX) as LayerId[]) {
      const gain = ctx.createGain();
      gain.gain.value = MIX[id](this.t);
      gain.connect(route[id]);
      this.layers[id] = { gain };
      void this.load(id);
    }
  }

  private async load(id: LayerId) {
    const ctx = this.ctx!;
    let buffer: AudioBuffer | null = null;
    const file = SOUND_FILES[id];
    if (file)
      try {
        const res = await fetch(file);
        const type = res.headers.get("content-type") ?? "";
        if (res.ok && !type.includes("text/html")) {
          buffer = await ctx.decodeAudioData(await res.arrayBuffer());
        }
      } catch {
        buffer = null;
      }
    if (!this.ctx) return;
    const layer = this.layers[id];
    let input: AudioNode = layer.gain;
    if (!buffer) {
      const stand = synthStandIn(ctx, id);
      buffer = stand.buffer;
      input = stand.chain(layer.gain);
      layer.synth = true;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(input);
    src.start(0, Math.random() * Math.max(0, buffer.duration - 0.1));
    layer.source = src;
  }

  private applyMaster(tau: number) {
    if (!this.ctx) return;
    const target = this.on && this.audible ? MASTER : 0;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setTargetAtTime(target, this.ctx.currentTime, tau);
  }

  private set(param: AudioParam, value: number, tau = 0.12) {
    const prev = this.last.get(param);
    if (prev !== undefined && Math.abs(prev - value) < Math.max(1e-3, Math.abs(value) * 0.004))
      return;
    this.last.set(param, value);
    param.setTargetAtTime(value, this.ctx!.currentTime, tau);
  }
}

function synthStandIn(ctx: AudioContext, id: LayerId) {
  const seconds = 6;
  const brown = id === "cabin" || id === "engine";
  const buffer = loopableNoise(ctx, seconds, brown ? "brown" : "pink");
  const chain = (out: AudioNode): AudioNode => {
    const makeup = ctx.createGain();
    makeup.connect(out);
    const f = ctx.createBiquadFilter();
    f.connect(makeup);
    if (id === "cabin") {
      f.type = "lowpass";
      f.frequency.value = 190;
      f.Q.value = 0.7;
      makeup.gain.value = 1.3;
    } else if (id === "windowAir") {
      f.type = "bandpass";
      f.frequency.value = 1400;
      f.Q.value = 0.5;
      makeup.gain.value = 0.45;
    } else if (id === "wind") {
      f.type = "bandpass";
      f.frequency.value = 420;
      f.Q.value = 0.35;
      makeup.gain.value = 1.0;
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = 0.09;
      depth.gain.value = 160;
      lfo.connect(depth).connect(f.frequency);
      lfo.start();
    } else {
      f.type = "highpass";
      f.frequency.value = 45;
      f.Q.value = 0.5;
      makeup.gain.value = 1.2;
    }
    return f;
  };
  return { buffer, chain };
}

function loopableNoise(ctx: AudioContext, seconds: number, colour: "brown" | "pink") {
  const rate = ctx.sampleRate;
  const len = Math.floor(seconds * rate);
  const fade = Math.floor(0.4 * rate);
  const raw = new Float32Array(len + fade);
  let b0 = 0,
    b1 = 0,
    b2 = 0,
    b3 = 0,
    b4 = 0,
    b5 = 0,
    b6 = 0,
    last = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = Math.random() * 2 - 1;
    if (colour === "brown") {
      last = (last + 0.02 * w) / 1.02;
      raw[i] = last * 3.2;
    } else {
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  }
  const buffer = ctx.createBuffer(1, len, rate);
  const out = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) out[i] = raw[i];
  for (let i = 0; i < fade; i++) {
    const a = (i / fade) * (Math.PI / 2);
    out[i] = raw[i] * Math.sin(a) + raw[len + i] * Math.cos(a);
  }
  return buffer;
}

/* Line icons at a light stroke, in the colour of the text. */
function Icon({
  icon: Glyph,
  size = 16,
  className,
}: {
  icon: LucideIcon;
  size?: number;
  className?: string;
}) {
  return (
    <Glyph
      size={size}
      strokeWidth={1.25}
      className={className ? `icon ${className}` : "icon"}
      aria-hidden="true"
      focusable="false"
    />
  );
}

const VIDEO_SRC = "/film.mp4";

const TAU = 0.075; // s — smooth scroll damping for even frame pacing

const BRIGHT_FROM = 5.3;

type Word = { el: HTMLElement; k: number; n: number; char: boolean; t0: number; dur: number };

type Line = { el: HTMLElement; j: number; delay: number; rise: boolean; words: Word[] };

function CharterFilm() {
  const runRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const grainRef = useRef<HTMLDivElement>(null);
  const cueRef = useRef<HTMLButtonElement>(null);
  const soundBtnRef = useRef<HTMLButtonElement>(null);
  const soundRef = useRef<AirSound | null>(null);
  const timeRef = useRef(0);
  const [soundOn, setSoundOn] = useState(false);
  const geometry = useFilmVars(stageRef, wake);

  useEffect(() => {
    const run = runRef.current;
    const stage = stageRef.current;
    const v = videoRef.current;
    const grain = grainRef.current;
    const cue = cueRef.current;
    const soundBtn = soundBtnRef.current;
    if (!run || !stage || !v || !grain || !cue || !soundBtn) return;

    const dpr = Math.min(3, window.devicePixelRatio || 1);
    grain.style.backgroundImage = `url(${grainTile(128)})`;
    grain.style.backgroundSize = `${128 / dpr}px ${128 / dpr}px`;

    v.muted = true;
    v.defaultMuted = true;
    v.setAttribute("muted", "");
    v.setAttribute("playsinline", "");
    v.setAttribute("webkit-playsinline", "");

    // Preload the local /film.mp4 into an in-memory Blob URL so seeking and
    // playback never stall on HTTP range requests.
    let blobUrl = "";
    const ac = new AbortController();
    fetch(VIDEO_SRC, { signal: ac.signal })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || disposed) return;
        blobUrl = URL.createObjectURL(blob);
        const savedTime = v.currentTime || 0;
        const wasPlaying = allowPlay && !v.paused;
        v.src = blobUrl;
        v.load();
        const restore = () => {
          v.removeEventListener("loadedmetadata", restore);
          if (disposed) return;
          if (savedTime > 0) v.currentTime = savedTime;
          requested = -1;
          if (wasPlaying) void v.play().catch(() => { });
          wake();
        };
        v.addEventListener("loadedmetadata", restore);
      })
      .catch(() => {
        // Keep streaming /film.mp4 directly if Blob preload is aborted or fails
      });

    const beats = [...stage.querySelectorAll<HTMLElement>("[data-beat]")].map((el) => {
      let clock = 0;
      const lines: Line[] = [...el.querySelectorAll<HTMLElement>("[data-l]")].map((line, j) => {
        const spans = [...line.querySelectorAll<HTMLElement>("[data-w]")];
        const words = spans.map((w, k) => {
          const char = w.classList.contains("air-c");
          const word = { el: w, k, n: spans.length, char, t0: clock, dur: char ? 550 : 900 };
          clock += char ? 25 : 80;
          return word;
        });
        clock += 120;
        return {
          el: line,
          j,
          delay: line.dataset.delay ? Number(line.dataset.delay) : j,
          rise: line.hasAttribute("data-rise"),
          words,
        };
      });
      return { el, id: el.dataset.beat as BeatId, lines };
    });
    const brandBeat = beats.find((b) => b.id === "brand");
    const sil: number[] = [];

    let disposed = false;
    let cur = 0;
    let first = true;
    let requested = -1;
    let allowPlay = false;
    let playPending = false;
    let playBlocked = false;
    const introStart = performance.now();
    let rect = run.getBoundingClientRect();
    let brandBox = brandBeat
      ? { x: brandBeat.el.offsetLeft, y: brandBeat.el.offsetTop, w: brandBeat.el.offsetWidth }
      : { x: 0, y: 0, w: 0 };
    let lastBoxW = -1;
    let lastBoxH = -1;
    let filmActive = false;

    let woken = false;
    const wakeVideo = () => {
      playBlocked = false;
      if (woken) return;
      const attempt = v.play();
      if (!attempt) return;
      attempt
        .then(() => {
          if (!allowPlay) v.pause();
          if (disposed) return;
          woken = true;
          requested = -1;
          wake();
        })
        .catch(() => {
          playBlocked = true;
          if (!allowPlay) v.pause();
        });
    };
    const onPlaying = () => {
      if (!allowPlay) v.pause();
    };

    const read = () => {
      rect = run.getBoundingClientRect();
      if (brandBeat) {
        const g = geometry.current;
        if (g.w !== lastBoxW || g.h !== lastBoxH) {
          lastBoxW = g.w;
          lastBoxH = g.h;
          const d = brandBeat.el;
          brandBox = { x: d.offsetLeft, y: d.offsetTop, w: d.offsetWidth };
        }
      }
    };

    const write = (now: number, dt: number) => {
      const g = geometry.current;
      const span = Math.max(1, rect.height - g.h);
      const target = clamp(-rect.top / span);
      if (first) {
        cur = target;
        first = false;
      }
      cur = follow(cur, target, dt, TAU);
      const p = cur;
      const t = driveTime(p);
      timeRef.current = t;

      // ——— hybrid forward playback + frame seek ———
      // Playing forward at matched playbackRate uses sequential hardware
      // decoding (60 fps) instead of expensive keyframe-based currentTime seeks.
      const idx = Math.min(LAST_FRAME, Math.max(0, Math.floor(t * FPS)));
      const diff = t - v.currentTime;

      if (v.currentTime >= HOLD_TIME && t >= HOLD_TIME - 0.02) {
        allowPlay = false;
        if (!v.paused) v.pause();
      } else if (
        woken &&
        !playBlocked &&
        v.readyState >= 2 &&
        diff > 0.025 &&
        diff <= 2.4
      ) {
        allowPlay = true;
        const rate = clamp(diff / 0.14, 0.25, 4.0);
        if (Math.abs(v.playbackRate - rate) > 0.06) v.playbackRate = rate;
        if (v.paused && !v.seeking && !playPending) {
          playPending = true;
          v.play()
            .then(() => {
              playPending = false;
            })
            .catch(() => {
              playPending = false;
              playBlocked = true;
              allowPlay = false;
            });
        }
        requested = idx;
      } else if (diff >= -0.14 && diff <= 0.025) {
        // Pause on small 1–3 frame overshoots instead of triggering a backward
        // keyframe seek mid-scroll.
        allowPlay = false;
        if (!v.paused) v.pause();
      } else {
        allowPlay = false;
        if (!v.paused) v.pause();
        if (v.readyState >= 1 && !v.seeking && idx !== requested) {
          v.currentTime = (idx + 0.5) / FPS;
          requested = idx;
        }
      }

      const aspect = g.w / Math.max(1, g.h);
      const followCrop = clamp((1.3 - aspect) / 0.45);
      const room = (g.fw - g.w) / 2;
      const pan = followCrop * clamp((0.5 - focusX(t)) * g.fw, -room, room);
      const settle = smooth(clamp((p - SETTLE_RANGE[0]) / (SETTLE_RANGE[1] - SETTLE_RANGE[0])));
      const scale = 1 + SETTLE_SCALE * (1 - settle);
      const filmTransform = `translate3d(${(-g.fw / 2 + pan).toFixed(1)}px, ${(-g.fh / 2).toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
      put(v, "transform", filmTransform);
      put(stage, "clip-path", "none");

      const since = now - introStart;
      let introLeft = false;
      for (const b of beats) {
        const beat = BEATS[b.id];
        let visible = 0;
        for (const line of b.lines) {
          if (line.rise && beat.rise) {
            const [a, z] = beat.in;
            const e = easeOut(clamp((p - a) / (z - a)));
            visible = Math.max(visible, e);
            put(line.el, "opacity", Math.min(1, e * 4).toFixed(3));
            put(
              line.el,
              "transform",
              `translate3d(0, ${((1 - e) * RISE.depth * g.fh).toFixed(2)}px, 0)`,
            );
            continue;
          }
          for (const w of line.words) {
            let e: number;
            if (b.id === "cold") {
              e = easeOutQuart(clamp((since - w.t0) / w.dur));
              if (e < 1) introLeft = true;
            } else {
              const [a, z] = beat.in;
              const lineStart = line.delay * STAGGER;
              const step = w.char ? CHAR_STAGGER : WORD_STAGGER;
              e = easeOutQuart(clamp((p - a - lineStart - w.k * step) / (z - a)));
            }
            visible = Math.max(visible, e);
            cine(w, e);
          }
        }
        const x = beat.out
          ? smooth(clamp((p - beat.out[0]) / (beat.out[1] - beat.out[0])))
          : 0;
        const op = 1 - x;
        put(b.el, "opacity", op.toFixed(3));
        put(
          b.el,
          "transform",
          x < 0.001
            ? "none"
            : `translate3d(0, ${(-x * 10).toFixed(2)}px, 0) scale(${(1 + 0.015 * x).toFixed(4)})`,
        );
        const blur = Math.round(x * 12) / 2;
        put(b.el, "filter", blur < 0.4 || op < 0.01 ? "none" : `blur(${blur.toFixed(1)}px)`);
        put(b.el, "visibility", op < 0.003 || visible < 0.003 ? "hidden" : "visible");
        if (beat.rise) {
          put(b.el, "clip-path", visible > 0.003 ? behindAircraft(t, g, pan, scale) : "none");
        }
      }
      const cueIn = easeOut(clamp((since - 2200) / 1400));
      if (cueIn < 1) introLeft = true;
      const cueOut = smooth(clamp((p - 0.004) / 0.022));
      const startCue = cueIn * (1 - cueOut);
      const endCue = smooth(clamp((p - 0.76) / 0.06));
      const cueOp = Math.max(startCue, endCue) * 0.8;
      put(cue, "opacity", cueOp.toFixed(3));
      put(cue, "color", t >= BRIGHT_FROM ? "var(--air-ink)" : "var(--air-type)");
      put(cue, "pointer-events", endCue > 0.2 ? "auto" : "none");
      put(soundBtn, "color", t >= BRIGHT_FROM ? "var(--air-ink)" : "var(--air-type)");
      put(soundBtn, "opacity", "1");
      put(soundBtn, "visibility", "visible");

      soundRef.current?.update(t);
      soundRef.current?.setAudible(filmActive && !document.hidden);

      const waitingOnSeek = v.readyState >= 1 && idx !== requested && !v.seeking && !allowPlay;
      return cur !== target || waitingOnSeek || introLeft || !v.paused;
    };

    const behindAircraft = (
      t: number,
      g: { w: number; h: number; fw: number; fh: number },
      pan: number,
      scale: number,
    ) => {
      silhouetteAt(t, sil);
      const pts: string[] = [];
      let yFirst = 0;
      let yLast = 0;
      for (let i = SIL_X.length - 1; i >= 0; i--) {
        const x = g.w / 2 + pan + (SIL_X[i] - 0.5) * g.fw * scale - brandBox.x;
        const y = g.h / 2 + (sil[i] - 0.5) * g.fh * scale - brandBox.y - 2;
        if (i === SIL_X.length - 1) yLast = y;
        if (i === 0) yFirst = y;
        pts.push(`${x.toFixed(1)}px ${y.toFixed(1)}px`);
      }
      const far = 4000;
      return `polygon(${-far}px ${-far}px, ${brandBox.w + far}px ${-far}px, ${brandBox.w + far}px ${yLast.toFixed(1)}px, ${pts.join(", ")}, ${-far}px ${yFirst.toFixed(1)}px)`;
    };

    const removeScene = addScene(run, {
      read,
      write,
      onActive: (on) => {
        filmActive = on;
        if (!on) soundRef.current?.setAudible(false);
      },
    });
    const onVisibility = () => {
      if (document.hidden) soundRef.current?.setAudible(false);
      else wake();
    };

    const onSeeked = () => wake();
    const onMeta = () => {
      requested = -1;
      wake();
    };
    const onError = () => console.warn(`Could not load ${v.currentSrc || VIDEO_SRC}.`);
    v.addEventListener("seeked", onSeeked);
    v.addEventListener("playing", onPlaying);
    v.addEventListener("loadedmetadata", onMeta);
    v.addEventListener("loadeddata", onMeta);
    v.addEventListener("error", onError);
    window.addEventListener("touchend", wakeVideo, { passive: true });
    window.addEventListener("pointerup", wakeVideo, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    wakeVideo();

    return () => {
      disposed = true;
      ac.abort();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      removeScene();
      v.removeEventListener("seeked", onSeeked);
      v.removeEventListener("playing", onPlaying);
      v.removeEventListener("loadedmetadata", onMeta);
      v.removeEventListener("loadeddata", onMeta);
      v.removeEventListener("error", onError);
      window.removeEventListener("touchend", wakeVideo);
      window.removeEventListener("pointerup", wakeVideo);
      document.removeEventListener("visibilitychange", onVisibility);
      soundRef.current?.dispose();
      soundRef.current = null;
    };
  }, [geometry]);

  const toggleSound = () => {
    const s = (soundRef.current ??= new AirSound());
    if (s.enabled) {
      s.disable();
      setSoundOn(false);
    } else {
      void s.enable(timeRef.current);
      setSoundOn(true);
    }
    document.documentElement.dataset.sound = s.enabled ? "on" : "off";
  };

  const scrollToContent = () => {
    const run = runRef.current;
    if (!run) return;
    const top = run.getBoundingClientRect().top + window.scrollY + run.offsetHeight;
    smoothScrollTo(top);
  };

  return (
    <section className="air-run" ref={runRef} aria-label="TripMate AI, intelligent travel planning">
      <div className="air-stage" ref={stageRef}>
        <video
          ref={videoRef}
          className="air-film"
          src={VIDEO_SRC}
          muted
          playsInline
          disablePictureInPicture
          disableRemotePlayback
          preload="auto"
          tabIndex={-1}
          aria-hidden="true"
        />
        <div className="air-grain" ref={grainRef} aria-hidden="true" />

        <div className="air-copy">
          <div className="air-beat air-cold" data-beat="cold">
            <Label text="TripMate AI" />
            <h1 className="air-head air-head--cold">
              <span data-l>
                <Split text="A smarter" />
              </span>
              <span data-l>
                <Split text="way to travel." />
              </span>
            </h1>
          </div>

          <div className="air-beat air-inside" data-beat="inside">
            <Label text="Depart" />
          </div>

          <div className="air-beat air-brand" data-beat="brand">
            <span className="air-brand-word" data-l data-rise>
              TripMateAI<span className="accent"></span>
            </span>
          </div>


          <button
            type="button"
            className="air-cue"
            ref={cueRef}
            onClick={scrollToContent}
            aria-label="Scroll down to TripMate AI"
          >
            <Icon icon={ArrowDown} size={14} />
            Scroll
          </button>
        </div>

        <button
          ref={soundBtnRef}
          type="button"
          className="air-sound"
          aria-pressed={soundOn}
          onClick={toggleSound}
        >
          <Icon icon={soundOn ? Volume2 : VolumeX} size={18} />
          {soundOn ? "Sound on" : "Sound"}
        </button>
      </div>
    </section>
  );
}

function cine(w: Word, e: number) {
  const inv = 1 - e;
  const mid = (w.n - 1) / 2;
  const dx = (w.k - mid) * (w.char ? 0.14 : 0.18) * inv;
  const dy = w.char ? 0 : 0.28 * inv;
  put(w.el, "opacity", Math.pow(e, 1.25).toFixed(3));
  put(
    w.el,
    "transform",
    inv < 0.001 ? "none" : `translate3d(${dx.toFixed(3)}em, ${dy.toFixed(3)}em, 0)`,
  );
  if (w.char) {
    put(w.el, "filter", "none");
    return;
  }
  const blur = Math.round(inv * 12) / 2;
  put(w.el, "filter", blur < 0.4 ? "none" : `blur(${blur.toFixed(1)}px)`);
}

const easeOutQuart = (u: number) => 1 - Math.pow(1 - u, 4);

function Split({ text }: { text: string }) {
  const words = text.split(" ");
  return (
    <>
      {words.map((w, i) => {
        const accent = w.length > 2 && w.startsWith("*") && w.endsWith("*");
        return (
          <Fragment key={i}>
            <span className={`air-w${accent ? " accent" : ""}`} data-w>
              {accent ? w.slice(1, -1) : w}
            </span>
            {i < words.length - 1 ? " " : null}
          </Fragment>
        );
      })}
    </>
  );
}

function Label({ text }: { text: string }) {
  return (
    <p className="air-label" data-l>
      <span className="air-sr">{text}</span>
      <span aria-hidden="true">
        {[...text].map((c, i) => (
          <span key={i} className="air-c" data-w>
            {c === " " ? "\u00a0" : c}
          </span>
        ))}
      </span>
    </p>
  );
}

function CharterStill() {
  const openRef = useRef<HTMLElement>(null);
  const endRef = useRef<HTMLElement>(null);
  useFilmVars(openRef);
  useFilmVars(endRef);
  return (
    <>
      <section className="air-still" ref={openRef}>
        <video
          className="air-still-img air-still-img--cabin"
          src={`${VIDEO_SRC}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          aria-hidden="true"
        />
        <div className="air-copy">
          <div className="air-beat air-cold">
            <p className="air-label">TripMate AI</p>
            <h1 className="air-head air-head--cold">
              <span>A smarter</span>
              <span>way to travel.</span>
            </h1>
          </div>
        </div>
      </section>
      <section className="air-still" ref={endRef}>
        <video
          className="air-still-img air-still-img--wide"
          src={`${VIDEO_SRC}#t=15.22`}
          muted
          playsInline
          preload="metadata"
          aria-hidden="true"
        />
        <div className="air-copy">
          <div className="air-beat air-final">
            <p className="air-label">TripMate AI</p>
            <h2 className="air-head air-head--big">
              <span>The world awaits</span>
              <span>
                your next <br className="air-mbr" />
                journey.
              </span>
            </h2>
            <p className="air-note">AI flights, stays, and itineraries in one place.</p>
          </div>
        </div>
      </section>
    </>
  );
}

type Geometry = { w: number; h: number; fw: number; fh: number };

function useFilmVars(ref: RefObject<HTMLElement | null>, onChange?: () => void) {
  const geometry = useRef<Geometry>({ w: 1, h: 1, fw: 1, fh: 1 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const write = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      const fw = Math.max(w, (h * 16) / 9);
      const fh = Math.max(h, (w * 9) / 16);
      geometry.current = { w, h, fw, fh };
      el.style.setProperty("--fw", `${fw}px`);
      el.style.setProperty("--fh", `${fh}px`);
      el.style.setProperty("--fl", `${(w - fw) / 2}px`);
      el.style.setProperty("--ft", `${(h - fh) / 2}px`);
      onChange?.();
    };
    write();
    const ro = new ResizeObserver(write);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, onChange]);
  return geometry;
}

function useStill() {
  const [still, setStill] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setStill(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return still;
}

export function CabinToSkyFilmHero() {
  const still = useStill();
  return (
    <div className="ctsf">
      <style>{CSS}</style>
      {still ? <CharterStill /> : <CharterFilm />}
    </div>
  );
}

const CSS = `
.ctsf {
  --air-paper: #eef0f2; /*  cool off-white */
  --air-pearl: #f5f6f5; /*  pearl white */
  --air-cloud: #dde1e4; /*  cloud grey */
  --air-silver: #a8afb5; /* brushed silver */
  --air-sky: #c9d6e1; /*    pale blue */
  --air-ink: #1c2228; /*    graphite — only where white cannot be read */
  --air-ink-soft: rgb(28 34 40 / 0.7);
  --air-type: #ffffff; /*   type over the film */
  --air-type-soft: rgb(255 255 255 / 0.84);
  --air-lift: 0 0 1px rgb(16 24 34 / 0.12), 0 1px 3px rgb(16 24 34 / 0.1),
    0 6px 34px rgb(16 24 34 / 0.2);

  --g: clamp(24px, 3.3vw, 56px);
  --top: clamp(20px, 3.2svh, 34px);
  --toolbar: calc(100lvh - 100svh);

  font-family: "Hanken Grotesk", system-ui, sans-serif;
  line-height: normal;
  color: var(--air-ink);
  background: var(--air-paper);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  font-synthesis: none;
  text-rendering: optimizeLegibility;
}

.ctsf :where(img, video, svg) {
  display: inline;
  max-width: none;
  vertical-align: baseline;
}

.ctsf .air-run {
  position: relative;
  height: 380svh;
}

.ctsf .air-stage {
  position: sticky;
  top: 0;
  height: 100vh;
  height: 100lvh;
  overflow: hidden;
  background: var(--air-cloud);
  contain: layout paint;
  isolation: isolate;
}

.ctsf .air-film {
  position: absolute;
  left: 50%;
  top: 50%;
  width: var(--fw, 100%);
  height: var(--fh, 100%);
  object-fit: cover;
  transform: translate(-50%, -50%);
  transform-origin: 50% 50%;
  will-change: transform;
  pointer-events: none;
  background: transparent;
}

.ctsf .air-grain {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-repeat: repeat;
  image-rendering: pixelated;
  transform: translateZ(0);
}

.ctsf .air-copy {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  color: var(--air-type);
}

.ctsf .air-beat {
  position: absolute;
  margin: 0;
  opacity: 0;
  visibility: hidden;
  will-change: transform, opacity;
}

.ctsf .air-beat [data-l] {
  display: block;
}

.ctsf .air-beat [data-w] {
  display: inline-block;
  opacity: 0;
  will-change: transform, opacity;
}

.ctsf .air-beat [data-rise] {
  opacity: 0;
  will-change: transform;
}

.ctsf .air-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.ctsf .air-label {
  margin: 0 0 clamp(14px, 1.7svh, 22px);
  font-size: 11px;
  font-weight: 520;
  line-height: 1;
  letter-spacing: 0.17em;
  text-transform: uppercase;
  color: var(--air-type-soft);
  text-shadow: var(--air-lift);
}

.ctsf .air-head {
  margin: 0;
  font-weight: 450;
  line-height: 1.02;
  letter-spacing: -0.045em;
  white-space: nowrap;
  text-shadow: var(--air-lift);
}

.ctsf .air-head > span {
  display: block;
}

.ctsf .air-head--cold {
  font-size: min(calc(var(--fw) * 0.03), 5.8svh);
}

.ctsf .air-head--big {
  font-size: min(calc(var(--fw) * 0.042), 7.4svh);
}

.ctsf .air-note {
  margin: clamp(18px, 2.4svh, 28px) 0 0;
  font-size: 13px;
  font-weight: 420;
  line-height: 1.45;
  letter-spacing: 0.005em;
  color: var(--air-type-soft);
  text-shadow: var(--air-lift);
}

.ctsf .air-mbr {
  display: none;
}

.ctsf .air-cold,
.ctsf .air-inside {
  left: max(var(--g), calc(var(--fl) + var(--fw) * 0.105));
  top: max(calc(var(--top) + 64px), calc(var(--ft) + var(--fh) * 0.17));
}

.ctsf .air-inside {
  top: max(calc(var(--top) + 64px), calc(var(--ft) + var(--fh) * 0.25));
}

.ctsf .air-brand {
  left: calc(var(--fl) + var(--fw) * 0.34);
  top: calc(var(--ft) + var(--fh) * 0.28);
}

.ctsf .air-brand-word {
  font-size: min(calc(var(--fw) * 0.082), 13.5svh);
  font-weight: 600;
  line-height: 0.92;
  letter-spacing: -0.045em;
  white-space: nowrap;
  color: rgb(28 34 40 / 0.88);
  text-shadow: 0 2px 24px rgb(255 255 255 / 0.35);
}

.ctsf .air-brand-word .accent {
  font-weight: 400;
  margin-left: 0.04em;
}

.ctsf .air-final {
  left: max(var(--g), calc(var(--fl) + var(--fw) * 0.06));
  top: max(calc(var(--top) + 48px), calc(var(--ft) + var(--fh) * 0.085));
  color: var(--air-ink);
}

.ctsf .air-final .air-label,
.ctsf .air-final .air-note {
  color: var(--air-ink-soft);
  text-shadow: 0 1px 16px rgb(255 255 255 / 0.4);
}

.ctsf .air-final .air-head {
  text-shadow: 0 1px 20px rgb(255 255 255 / 0.35);
}

.ctsf .air-cue {
  position: absolute;
  left: var(--g);
  bottom: calc(var(--toolbar) + var(--top));
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 10px;
  font-weight: 560;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: color 700ms ease;
}

.ctsf .air-sound {
  position: absolute;
  z-index: 3;
  bottom: calc(var(--toolbar) + var(--top) - 10px);
  right: calc(var(--g) - 10px);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px;
  border: 0;
  background: none;
  color: var(--air-type);
  font: inherit;
  font-size: 11px;
  font-weight: 520;
  line-height: 1;
  letter-spacing: 0.17em;
  text-transform: uppercase;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: color 700ms ease;
}

.ctsf .air-sound .icon {
  flex: none;
}

.ctsf .air-sound:focus-visible {
  outline: 1px solid currentColor;
  outline-offset: 2px;
}

@media (max-width: 640px), (max-aspect-ratio: 4/5) {
  .ctsf {
    --g: 22px;
  }

  .ctsf .air-run {
    height: 280svh;
  }

  .ctsf .air-head--cold {
    font-size: clamp(28px, 8.6vw, 42px);
  }

  .ctsf .air-head--big {
    font-size: clamp(30px, 9.4vw, 46px);
  }

  .ctsf .air-label {
    font-size: 10px;
  }

  .ctsf .air-cold,
  .ctsf .air-inside {
    left: var(--g);
    top: auto;
    bottom: calc(var(--toolbar) + env(safe-area-inset-bottom, 0px) + 9svh);
  }

  .ctsf .air-brand {
    left: 3%;
    width: 97%;
    text-align: center;
    top: calc(var(--ft) + var(--fh) * 0.31);
  }

  .ctsf .air-brand-word {
    font-size: clamp(42px, 13.5vw, 84px);
  }

  .ctsf .air-final {
    left: var(--g);
    top: calc(env(safe-area-inset-top, 0px) + 10svh);
  }

  .ctsf .air-beat .air-note {
    display: none;
  }

  .ctsf .air-mbr {
    display: inline;
  }

  .ctsf .air-cue {
    bottom: calc(var(--toolbar) + env(safe-area-inset-bottom, 0px) + 4.5svh);
  }

  .ctsf .air-sound {
    bottom: calc(var(--toolbar) + env(safe-area-inset-bottom, 0px) + 4.5svh - 10px);
  }
}

.ctsf .air-still {
  position: relative;
  height: 100svh;
  min-height: 540px;
  overflow: hidden;
  background: var(--air-cloud);
}

.ctsf .air-still-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ctsf .air-still .air-beat,
.ctsf .air-still .air-beat > *,
.ctsf .air-still .air-head > span {
  opacity: 1;
  visibility: visible;
}

@media (max-width: 640px), (max-aspect-ratio: 4/5) {
  .ctsf .air-still-img--cabin {
    object-position: 77% 50%;
  }
  .ctsf .air-still-img--wide {
    object-position: 48% 50%;
  }
}

.ctsf .accent {
  font-family: "Instrument Serif", Georgia, serif;
  font-style: italic;
  font-weight: 400;
  font-size: 1.1em;
  line-height: 0.9;
  letter-spacing: -0.01em;
}
`;

export default CabinToSkyFilmHero;
