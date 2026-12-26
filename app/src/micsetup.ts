// Sets the mic's compressor from the person's own voice: a stretch of silence, a whisper, normal
// talk and a raised voice, each measured at the compressor's input. Even but not flat: a whisper
// stays a little quieter than talk and a raised voice a little louder. Everything in dB.

import type { Compressor } from "./api";
import { COMPRESSOR_LIMITS, DEFAULT_COMPRESSOR } from "./store.ts";

// The three targets are a first guess, not yet checked against real voices (issue #2).
/** Whisper to raised voice, after the compressor. */
export const SPREAD_DB = 9;
/** Where the peaks of normal talk land, dBFS. */
export const TALK_DB = -13;
/** The room's noise, once lifted, at most this, dBFS. */
export const NOISE_DB = -50;

/** Mirrors KNEE_DB in effects.rs. */
const KNEE_DB = 6;
const [MIN_THRESHOLD_DB, MAX_MAKEUP_DB] = [COMPRESSOR_LIMITS.thresholdDb[0], COMPRESSOR_LIMITS.makeupDb[1]];
/** The mic volume slider's range. */
const [MIN_VOLUME_DB, MAX_VOLUME_DB] = [-12, 12];
/** Makeup and mic volume together. */
const MAX_GAIN_DB = MAX_MAKEUP_DB + MAX_VOLUME_DB;
/** The threshold the setup goes up to: above it, talk itself would barely be compressed. */
const MAX_THRESHOLD_DB = -6;
/** A sample counts as voice this far above the silence. */
export const ABOVE_QUIET_DB = 6;
/** Half a second of voice, at one sample per 50 ms. */
export const MIN_SAMPLES = 10;
/** Whisper, talk and raised voice have to be at least this far apart. */
export const MIN_STEP_DB = 3;
/** A raised voice this loud at the input is close to clipping before EarShotMixer sees it. */
export const CLIP_DB = -1;
/** The check step leaves talk alone between these, dBFS, the meter's "Good". */
export const GOOD_DB: [number, number] = [-18, -6];
const MAX_CORRECTION_DB = 6;

export type Take = "quiet" | "whisper" | "talk" | "loud" | "check";
export const STEPS: { take: Take; say: string; line?: string; seconds: number }[] = [
  { take: "quiet", say: "Stay silent", seconds: 3 },
  { take: "whisper", say: "Whisper", line: "I'm whispering so nobody else in the room wakes up.", seconds: 6 },
  { take: "talk", say: "Talk as you normally do", line: "This is how I sound when I talk to my team.", seconds: 6 },
  { take: "loud", say: "Raise your voice", line: "Behind you, on the left, get out of there now!", seconds: 6 },
  { take: "check", say: "Talk normally again", line: "One more time, the way I usually talk.", seconds: 4 },
];

export interface Levels { quiet: number; whisper: number; talk: number; loud: number }
export interface Tuned {
  compressor: Compressor;
  volumeDb: number;
  /** The most makeup and mic volume may add together before the room's noise passes NOISE_DB. */
  gainMaxDb: number;
  /** Talk needed more lift than it got, so a whisper stays quiet: because the room's noise would come up too, or because makeup and mic volume can't give more (MAX_GAIN_DB). Null: it got all it needed. */
  limited: "noise" | "range" | null;
  /** Where the three voices land, dBFS, with the settings as rounded. */
  out: { whisper: number; talk: number; loud: number };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const half = (v: number) => Math.round(v * 2) / 2;

/** The nearest-rank percentile, `p` from 0 to 1. */
export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

/** dB of a linear peak, with a floor so a silent sample isn't -Infinity. */
export const toDb = (peak: number) => 20 * Math.log10(Math.max(peak, 1e-6));

/** The most the voice went over full scale lately, and when it last did. */
export interface Over { db: number; at: number }
/** How long that is remembered, ms: long enough to read the notice and click its link after talking. */
export const OVER_MS = 10_000;
/** `held` after one more peak, linear and before the limiter. */
export function overNow(held: Over | null, peak: number, now: number): Over | null {
  const current = held && now - held.at < OVER_MS ? held : null;
  const db = toDb(peak);
  return db > 0.05 ? { db: Math.max(db, current?.db ?? 0), at: now } : current;
}
/** The Mic volume that keeps the same voice clear of the limiter, which starts at -1 dBFS. The volume and the EQ come after the compressor, so dB for dB. */
export const volumeBelow = (volumeDb: number, overDb: number) => Math.max(MIN_VOLUME_DB, Math.floor((volumeDb - overDb - 1) * 2 + 0.01) / 2);

/** The silence: its 90th percentile, so a single click doesn't count but the room's hum does. */
export const quietLevel = (samples: number[]) => percentile(samples, 0.9);

/** A voice: the 80th percentile of the samples at least ABOVE_QUIET_DB over the silence. Null: too few of them, nobody was heard. */
export function voiceLevel(samples: number[], quiet: number): number | null {
  const voice = samples.filter((x) => x >= quiet + ABOVE_QUIET_DB);
  return voice.length < MIN_SAMPLES ? null : percentile(voice, 0.8);
}

/** A level after the compressor, before its makeup: the same soft knee as Compressor::wanted. */
export function curve(x: number, thresholdDb: number, ratio: number): number {
  const over = x - thresholdDb;
  const slope = 1 - 1 / ratio;
  if (over <= -KNEE_DB / 2) return x;
  if (over < KNEE_DB / 2) return x - (slope * (over + KNEE_DB / 2) ** 2) / (2 * KNEE_DB);
  return x - slope * over;
}

/** Which take to say again when the three are not each MIN_STEP_DB apart, or null when they are. */
export function outOfOrder(l: Levels): "whisper" | "loud" | null {
  if (l.talk - l.whisper < MIN_STEP_DB) return "whisper";
  if (l.loud - l.talk < MIN_STEP_DB) return "loud";
  return null;
}

/** The formula from issue #2 as written; only the results are rounded, to the sliders' steps. */
export function tune(l: Levels): Tuned {
  const ratio = clamp((l.loud - l.whisper) / SPREAD_DB, 1.5, 8);
  const slope = 1 - 1 / ratio;
  const gainMaxDb = clamp(NOISE_DB - l.quiet, 0, MAX_GAIN_DB);
  // Clamped before it is compared, or the comparison counts a lift the real threshold doesn't need.
  let threshold = clamp(Math.max(l.whisper - 3, l.quiet + ABOVE_QUIET_DB), MIN_THRESHOLD_DB, MAX_THRESHOLD_DB);
  const short = TALK_DB - curve(l.talk, threshold, ratio) > gainMaxDb;
  // Not the whole lift: compress down to where the gain that is allowed reaches TALK_DB.
  if (short) threshold = l.talk - Math.max(0, (l.talk + gainMaxDb - TALK_DB) / slope);
  threshold = clamp(threshold, MIN_THRESHOLD_DB, MAX_THRESHOLD_DB);
  const gain = clamp(TALK_DB - curve(l.talk, threshold, ratio), 0, gainMaxDb);
  const makeup = half(Math.min(MAX_MAKEUP_DB, gain));
  const volumeDb = half(Math.min(MAX_VOLUME_DB, gain - makeup));
  const [thresholdDb, rounded] = [Math.round(threshold), Number(ratio.toFixed(1))];
  const at = (x: number) => curve(x, thresholdDb, rounded) + makeup + volumeDb;
  return {
    compressor: { ...DEFAULT_COMPRESSOR, on: true, thresholdDb, ratio: rounded, makeupDb: makeup },
    volumeDb,
    gainMaxDb,
    limited: !short ? null : NOISE_DB - l.quiet < MAX_GAIN_DB ? "noise" : "range",
    out: { whisper: at(l.whisper), talk: at(l.talk), loud: at(l.loud) },
  };
}

/**
 * The one correction after the check step, which measures the real output (EQ and all). Talk outside
 * GOOD_DB moves toward TALK_DB by at most MAX_CORRECTION_DB, never past `gainMaxDb`: makeup first,
 * then the mic volume. Null: talk is already fine.
 */
export function correct(t: { makeupDb: number; volumeDb: number; gainMaxDb: number }, talkOutDb: number): { makeupDb: number; volumeDb: number } | null {
  if (talkOutDb >= GOOD_DB[0] && talkOutDb <= GOOD_DB[1]) return null;
  const now = t.makeupDb + t.volumeDb;
  const total = clamp(now + clamp(TALK_DB - talkOutDb, -MAX_CORRECTION_DB, MAX_CORRECTION_DB), MIN_VOLUME_DB, Math.max(now, t.gainMaxDb));
  const makeupDb = half(clamp(total, 0, MAX_MAKEUP_DB));
  return { makeupDb, volumeDb: half(clamp(total - makeupDb, MIN_VOLUME_DB, MAX_VOLUME_DB)) };
}

// "Soften loud sounds" (issue #22): one slider for the threshold and the ratio together, the rest stays as it is.
// The numbers are a guess nobody has checked by ear yet: they live here and nowhere else.
/** A threshold and ratio, the two numbers the slider moves. */
export type Soften = { thresholdDb: number; ratio: number };
/** The slider's steps, 0 to 1 by 0.05. */
export const SOFTEN_STEPS = Array.from({ length: 21 }, (_, i) => i / 20);
/** Where the slider rests by default and on a double-click. */
export const SOFTEN_DEFAULT = 0.5;
/** The threshold and ratio for a slider position `a`, 0 (nothing is turned down) to 1. */
export const soften = (a: number): Soften => ({ thresholdDb: -Math.round(18 + 12 * a), ratio: Number((1 + 3 * a).toFixed(1)) });
/** Turned down most alike at this level, when the pair is no step: a loud sound, as in the explainer. */
const LOUD_DB = -6;

/**
 * Where the slider stands for a threshold and ratio. `exact`: they are one of its steps. Otherwise the
 * step that turns a LOUD_DB sound down most alike, the lower one on a tie; showing it changes nothing.
 */
export function softenAt(c: Soften): { a: number; exact: boolean } {
  const exact = SOFTEN_STEPS.find((a) => soften(a).thresholdDb === c.thresholdDb && soften(a).ratio === c.ratio);
  if (exact !== undefined) return { a: exact, exact: true };
  const off = (a: number) => Math.abs(curve(LOUD_DB, soften(a).thresholdDb, soften(a).ratio) - curve(LOUD_DB, c.thresholdDb, c.ratio));
  return { a: SOFTEN_STEPS.reduce((best, a) => (off(a) < off(best) ? a : best)), exact: false };
}

/** A slider position as it reads: "Off" at nothing, else the percentage. */
export const softenPercent = (a: number) => (a === 0 ? "Off" : `${Math.round(a * 100)} %`);

/** What the slider reads for a compressor: "Your voice" for the pair the voice setup last kept (the mic's `voice`), a step's percentage, or "Custom". */
export function softenLabel(c: Soften, voice?: Soften): string {
  if (voice && voice.thresholdDb === c.thresholdDb && voice.ratio === c.ratio) return "Your voice";
  const at = softenAt(c);
  return at.exact ? softenPercent(at.a) : "Custom";
}
