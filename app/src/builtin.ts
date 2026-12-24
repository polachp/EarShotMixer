import type { Band } from "./api";
import type { NamedPreset } from "./store";

const pk = (fc: number, gainDb: number, q = 1.41): Band => ({ kind: "peak", fc, gainDb, q });
const ls = (fc: number, gainDb: number): Band => ({ kind: "lowShelf", fc, gainDb, q: 0.71 });
const hs = (fc: number, gainDb: number): Band => ({ kind: "highShelf", fc, gainDb, q: 0.71 });

/**
 * Presets that ship with the app: general-purpose starting points, written for EarShotMixer. They shape
 * the sound rather than correct a headphone, so they work on top of any headphone correction; a
 * particular model is the correction's job (Devices, "Find yours"). Each preamp cancels that preset's
 * loudest point.
 */
export const BUILTIN: NamedPreset[] = [
  // Less rumble to mask them, more of the 2-5 kHz range where footsteps and reloads live.
  { name: "Footsteps", about: "less rumble, clearer steps", preset: { preampDb: -4.7, bands: [ls(110, -4), pk(250, -2, 1), pk(2500, 4, 1.2), pk(4500, 3, 1.5), hs(9000, 1.5)] } },
  { name: "Bass boost", about: "more low end", preset: { preampDb: -6, bands: [ls(90, 6), pk(250, -1.5, 1)] } },
  // Thins out the boxy low mids and lifts consonants, for calls, streams and dialogue.
  { name: "Voice clarity", about: "clearer speech", preset: { preampDb: -3.5, bands: [ls(120, -3), pk(300, -2, 1), pk(3000, 3.5, 1), hs(8000, 1)] } },
  // Ears lose bass and treble first at low volume; this puts some back.
  { name: "Late night", about: "fuller at low volume", preset: { preampDb: -4, bands: [ls(80, 4), pk(1000, -1, 0.8), hs(8000, 3)] } },
];
