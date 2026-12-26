// What an AI agent can do in EarShotMixer, spoken as MCP (JSON-RPC). The Rust side (`agent.rs`) is
// only the HTTP door; every message lands here, next to the state the tools change, so an agent's
// edit goes down the same path as a click in the UI.

import type { Band, Kind, Compressor, MicPitch, Preset } from "./api";
import { isBroadcast } from "./devices.ts";
import { COMPRESSOR_LIMITS, DEFAULT_COMPRESSOR, reservedName } from "./store.ts";
import { toDb } from "./micsetup.ts";
import { DB_RANGE, F_MAX, F_MIN, clamp, combine, frequencies, peakDb, totalGainDb } from "./eqmath.ts";

/** What the tools need from the app. */
export interface AgentHost {
  state(): {
    running: boolean;
    bypass: boolean;
    /** Level is "Loud": presets and the correction play without their preamp cut, a limiter keeps the peaks in. */
    loud: boolean;
    /** False: the app is still on unreadable settings it had no room to copy, so nothing is saved. */
    saves: boolean;
    /** `noiseRemoval`: Chat's, 0 to 1, missing is off. `sampleRate`: its device's; noise removal only runs at 48000. */
    channels: { key: string; label: string; presetName: string; preset: Preset; compressor?: Compressor; noiseRemoval?: number; sampleRate: number; volume: number; muted: boolean }[];
    /** `presets`: the preset each channel loads whenever this output starts playing, by channel key. */
    output: {
      name: string;
      correction: { name: string; preset: Preset } | null;
      spatial: boolean | null;
      presets: Record<string, string>;
      earTest: { date: string; correction: string | null; points: { hz: number; deviationDb: number; limited: boolean }[] } | null;
      /** The fader over everything EarShotMixer plays: its position, 0 to 1. */
      volume: number;
      muted: boolean;
    } | null;
    /** The EarShotMixer device apps play into. `spatial`: Windows spatial sound is on for it; null: unknown. */
    device: { name: string; spatial: boolean | null } | null;
    /** A headset EarShotMixer has a plugin for, while it is connected. */
    headset: { model: string; settings: Record<string, string>; battery: string | null } | null;
    /** Every headset whose battery or power switch is followed, off ones and learned ones too. */
    headsets: { name: string; status: string }[];
    presets: string[];
    /** Apps that are open, and closed ones with a rule. `preset`: what the app loads into its channel while it is open. */
    apps: { name: string; open: boolean; channel: string; preset: string | null }[];
    /** A blind comparison the person is running. Which preset is 1 stays hidden until it ends. */
    comparison: { channel: string; playing: 1 | 2; revealed: boolean } | null;
  };
  /** Opens the ear test on the person's screen. They run it; the result lands on the output. */
  openEarTest(): void;
  /** Opens the channel page with a blind A/B of the two, level matched, in a random order. */
  startComparison(channel: string, a: { name: string; preset: Preset }, b: { name: string; preset: Preset }): void;
  /** Ends it, loading 1 or 2 when given. Null: there was none. */
  endComparison(keep: 1 | 2 | null): { one: string; two: string; kept: string | null } | null;
  /** A built-in or saved preset by name, without loading it. */
  preset(name: string): Preset | null;
  /** Keeps a curve in the user's presets under that name. Touches no channel. */
  saveCurve(name: string, preset: Preset): void;
  /** Makes the playing output load this preset into the channel whenever it starts playing. Null removes the rule. */
  setDevicePreset(channel: string, name: string | null): void;
  /** Makes an app load this preset into its channel while it is open. Null removes the rule. */
  setAppPreset(app: string, name: string | null): void;
  /** Replaces a channel's sound. */
  setSound(channel: string, name: string, preset: Preset): void;
  setCompressor(channel: string, compressor: Compressor): void;
  /** The Chat channel's noise removal, 0 to 1. */
  setChatNoiseRemoval(strength: number): void;
  /** Loads a saved or built-in preset. False: there is none by that name. */
  usePreset(channel: string, name: string): boolean;
  /** Keeps the channel's current sound in the library under that name. */
  savePreset(channel: string, name: string): void;
  /** dBFS per log-spaced band (20 Hz to 20 kHz) of the mix right now, or of one channel before or after its own EQ. Null: silence. */
  spectrum(bands: number, channel?: { key: string; afterEq: boolean }): Promise<number[] | null>;
  /** Peak of the whole mix right before the limiter since the last call, linear: over 1 is over full scale. */
  mixPeak(): Promise<number>;
  searchHeadphones(query: string): Promise<string[]>;
  /** Null removes the correction. False: no measurement by that name. */
  useCorrection(name: string | null): Promise<boolean>;
  /** The microphone path. `cable`: VB-CABLE is installed, so there is one. */
  mic(): Promise<{ cable: boolean; on: boolean; running: boolean; error: string | null; device: string | null; devices: string[]; strength: number; volumeDb: number; pitch: MicPitch; compressor: Compressor; eq: Preset }>;
  setMic(change: MicChange): void;
  /** dBFS per log-spaced band of the voice as it leaves (noise removed, effects and EQ applied). Null while the mic is off. */
  micSpectrum(bands: number): Promise<number[] | null>;
  /** As `mixPeak`, of the voice. */
  micPeak(): Promise<number>;
}

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"]; // keep in step with agent.rs
const KINDS: Record<string, Kind> = { peak: "peak", low_shelf: "lowShelf", high_shelf: "highShelf" };
const KIND_NAMES = Object.fromEntries(Object.entries(KINDS).map(([name, kind]) => [kind, name]));
const MAX_BANDS = 20;
const LISTEN_BANDS = 30; // about third-octave

const INSTRUCTIONS = `EarShotMixer is a system-wide equalizer for Windows. Audio is split into channels (Game, and optionally Media and Chat); each channel has its own sound: a parametric EQ that runs after Windows spatial sound (Dolby Atmos, DTS). The output device carries a separate headphone correction (AutoEq measurements).
You cannot hear. Ask what the person listens on and what bothers them, call get_state first, and use listen while their game or music is playing to see where the energy actually is. If they name their headphones and no correction is set, offer search_headphones and use_headphone_correction before shaping the sound: a sound curve on uncorrected headphones is guesswork.
Tune with few, broad bands (Q 0.7 to 2) and changes of 1 to 4 dB; cut before you boost. Leave preamp_db out and EarShotMixer keeps the curve's loudest point at 0 dB so the EQ adds no overshoot (unless get_state says the level is loud: then preamp cuts are skipped and a limiter catches the peaks, so keep boosts small). Every change is audible at once, so tell the person what you changed and ask what they hear. A curve the person tuned by hand and never saved is kept in the presets as "(before agent)" when you replace it. Your own unsaved curve is not kept when you replace it, so save_preset the ones worth coming back to. To work out or store curves without the person hearing them, use preview_eq, get_preset and save_preset with bands: none of them touch the live sound. loudest_point_db is always worked out from the EQ curve alone; peak_before_limiter_db, from listen and listen_mic, is measured on what really plays, and over 0 means the limiter has to turn it down. listen with a channel and stage shows that channel alone before or after its own EQ. To settle between two curves, use compare_presets: a blind, level-matched A/B the person runs, because louder nearly always sounds better. ear_test gives a rough response of the headset on this person's ears; read it before shaping a correction, and offer to open it if there is none. If they use more than one output (a headset and speakers), set_device_preset makes an output load its own preset whenever it starts playing. If a sound is meant for one game, save it as a preset and tie it to that game with set_app_preset: it loads when the game opens and the channel goes back when the game closes.
The microphone is separate: a real mic, RNNoise noise removal (strength 0 to 1), a pitch shifter, a compressor, a mic EQ, then a virtual microphone ("EarShotMixer Mic") that Discord and games record from. get_mic shows it; listen_mic measures the voice as it leaves, so ask the person to speak normally while you listen, and to stay silent for a second measurement if you want to see what noise removal leaves. For a voice, cut below 80 Hz, tame 200 to 400 Hz if it is boomy, and add 2 to 3 dB around 3 kHz for clarity; never boost above 8 kHz on a cheap mic, that is hiss. For a deeper voice, shift the pitch by -50 to -200 cents before boosting bass, and put 2 to 3 dB back around 3 kHz if words get hard to make out. The compressor raises whatever noise is left by its makeup, so set the noise removal first.
The Chat channel has its own noise removal, for the other people's voices coming in (set_chat_noise_removal, off by default). It is not the mic's: that one cleans the person's own voice on the way out (set_mic).`;

const UNSAVED = "Nothing is being saved: the old settings can't be read and there was no room to copy them. Changes and presets last until EarShotMixer closes.";

const channelArg = { type: "string", description: 'Channel key or label from get_state, e.g. "main" or "Game".' };
const bandsArg = {
  type: "array",
  items: {
    type: "object",
    required: ["type", "fc", "gain_db"],
    properties: {
      type: { type: "string", enum: Object.keys(KINDS) },
      fc: { type: "number", description: `Hz, ${F_MIN} to ${F_MAX}.` },
      gain_db: { type: "number", description: `-${DB_RANGE} to ${DB_RANGE}.` },
      q: { type: "number", description: "0.1 to 10. Default 1.41 for a peak, 0.71 for a shelf. A shelf above 0.71 overshoots: it grows a resonant bump next to fc." },
    },
  },
};

type MicChange = { strength?: number; volumeDb?: number; pitch?: MicPitch; compressor?: Compressor; eq?: Preset };
/** An effect's numbers under the agent's names: where they go, their range (as in effects.rs) and what they mean. */
type EffectArgs = Record<string, { key: string; min: number; max: number; description: string }>;
const PITCH_ARGS: EffectArgs = {
  cents: { key: "cents", min: -300, max: 300, description: "Hundredths of a semitone, negative is deeper. -50 is a little deeper, 0 does nothing." },
};
const limit = (key: keyof typeof COMPRESSOR_LIMITS, description: string) => ({ key, min: COMPRESSOR_LIMITS[key][0], max: COMPRESSOR_LIMITS[key][1], description });
const COMPRESSOR_ARGS: EffectArgs = {
  threshold_db: limit("thresholdDb", "dBFS of the peaks above which the sound is turned down. With ratio it is \"Soften loud sounds\" in the app; on its own it is Sensitivity under Advanced, without the minus."),
  ratio: limit("ratio", "With threshold_db it is \"Soften loud sounds\" in the app; on its own it is Ratio under Advanced. 3 to 4 for speech, 10 the firmest there is."),
  attack_ms: limit("attackMs", "Called Reaction (Attack) in the app, under Advanced."),
  release_ms: limit("releaseMs", "Called Recovery (Release) in the app, under Advanced."),
  makeup_db: limit("makeupDb", "Called Boost in the app. Added after compressing."),
};
const effectArg = (args: EffectArgs) => ({
  type: "object",
  properties: {
    on: { type: "boolean" },
    ...Object.fromEntries(Object.entries(args).map(([name, { min, max, description }]) => [name, { type: "number", minimum: min, maximum: max, ...(description && { description }) }])),
  },
});

/** An effect with an agent's changes in it: checked, clamped, switched on unless told otherwise. */
function toEffect<T extends MicPitch | Compressor>(name: string, now: T, raw: unknown, args: EffectArgs): T {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ToolError(`${name} must be an object`);
  const next: Record<string, unknown> = { ...now, on: true };
  for (const [key, value] of Object.entries(raw)) {
    if (key === "on") {
      if (typeof value !== "boolean") throw new ToolError(`${name}.${key} must be true or false`);
      next[key] = value;
    } else if (args[key]) {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new ToolError(`${name}.${key} must be a number`);
      next[args[key].key] = tidy(clamp(value, args[key].min, args[key].max));
    } else throw new ToolError(`${name} has no "${key}". It has: on, ${Object.keys(args).join(", ")}`);
  }
  return next as unknown as T;
}

/** An effect under the agent's names. */
const effect = (now: MicPitch | Compressor, args: EffectArgs) => ({
  on: now.on,
  ...Object.fromEntries(Object.entries(args).map(([name, { key }]) => [name, (now as unknown as Record<string, number>)[key]])),
});

/** A fader position in dB, gains being its square. */
const volumeDb = (f: { volume: number; muted: boolean }) => (f.muted || f.volume <= 0 ? "muted" : tidy(round(40 * Math.log10(f.volume))));

const CURVE_ONLY = "loudest_point_db is the highest point of the EQ curve only, without the compressor, the volumes, the other channels or how loud the content is: listen measures what really reaches the limiter.";

export const TOOLS = [
  {
    name: "get_state",
    title: "Read the current setup",
    description: `Channels with their sound (bands, preamp, loudest point of the curve), compressor, Chat's noise removal and volume; the output device, the volume over everything EarShotMixer plays (volume_db; the Windows volume comes on top and is not shown), its headphone correction and whether Windows spatial sound (Atmos, DTS, Sonic) is on for it and for the EarShotMixer device; the connected headset and what EarShotMixer set on it; the battery of every headset it can follow, or that it is switched off; whether the level is Headroom or Loud; the names of all presets. ${CURVE_ONLY}`,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "listen",
    title: "Measure what is playing",
    description: `Averages the spectrum of what is playing for a few seconds and returns dBFS in ${LISTEN_BANDS} bands from 20 Hz to 20 kHz. Without channel: the whole mix, after every EQ and the headphone correction. It then also returns peak_before_limiter_db, the highest peak of the mix right before the limiter, in dBFS: over 0 went over full scale and the limiter turned it down, because of the EQ, a compressor's makeup or several loud channels together. With channel: that channel alone, before or after its own EQ (stage), so you can see what the EQ did to it, without that peak. It shows what the content is doing, not how the headphones sound. Returns an error when nothing is playing.`,
    inputSchema: {
      type: "object",
      properties: {
        seconds: { type: "number", minimum: 1, maximum: 10, description: "How long to listen. Default 4." },
        channel: channelArg,
        stage: { type: "string", enum: ["before_eq", "after_eq"], description: "With channel. Default after_eq." },
      },
    },
  },
  {
    name: "set_eq",
    title: "Set a channel's sound",
    description: `Replaces the channel's parametric EQ. Applies at once. At most ${MAX_BANDS} bands; values outside the limits are clamped. Returns the curve as applied and its loudest point. ${CURVE_ONLY}`,
    inputSchema: {
      type: "object",
      required: ["channel", "bands"],
      properties: {
        channel: channelArg,
        name: { type: "string", description: 'Shown in the UI, e.g. "Footsteps for Valorant". Default "Agent".' },
        preamp_db: { type: "number", description: "Leave out to have EarShotMixer cancel the loudest boost, which is what you want unless you have a reason." },
        bands: bandsArg,
      },
    },
  },
  {
    name: "preview_eq",
    title: "Work out a curve without applying it",
    description: `Takes bands like set_eq and returns the curve they make (dB at ${LISTEN_BANDS} frequencies, the same ones listen uses), the preamp EarShotMixer would pick and the loudest point. Changes nothing anyone hears. With channel, the loudest point includes the output's headphone correction and the Loud level. ${CURVE_ONLY}`,
    inputSchema: { type: "object", required: ["bands"], properties: { channel: channelArg, preamp_db: { type: "number" }, bands: bandsArg } },
  },
  {
    name: "get_preset",
    title: "Read a preset without loading it",
    description: `The bands, preamp and curve of a built-in or saved preset (names in get_state). Changes nothing. ${CURVE_ONLY}`,
    inputSchema: { type: "object", required: ["name"], properties: { name: { type: "string" } } },
  },
  {
    name: "use_preset",
    title: "Load a preset into a channel",
    description: 'Loads a built-in or saved preset by name (see get_state). "Flat" removes the EQ.',
    inputSchema: { type: "object", required: ["channel", "name"], properties: { channel: channelArg, name: { type: "string" } } },
  },
  {
    name: "ear_test",
    title: "The person's ear test",
    description: "A rough frequency response of the headset on this person's ears (pads, fit and all), from a test they run themselves: noise bands against a 1 kHz reference, matched by ear, compared with ISO 226 at 60 phon. Returns the last result for the output that is playing: per band, how many dB more (weak) or less (strong) than a typical ear they needed. Two runs differ by a few dB; trust differences of 3 dB or more. open: true puts the test on their screen to run (two or three minutes, everything else silent); call again afterwards for the result.",
    inputSchema: { type: "object", properties: { open: { type: "boolean", description: "Put the test on the person's screen. Default false: just read the last result." } } },
  },
  {
    name: "compare_presets",
    title: "Blind A/B of two presets",
    description: "Opens a blind comparison on the person's screen: the two presets play as 1 and 2 in a random order, the louder one turned down so both are equally loud (louder nearly always sounds better, so an unmatched comparison misleads). The person swaps with one button or Space. You don't learn which is which either. Ask them which number they prefer, then call end_comparison. Their own sound comes back when it ends without keeping one.",
    inputSchema: { type: "object", required: ["channel", "a", "b"], properties: { channel: channelArg, a: { type: "string", description: 'A preset from get_state, or "Flat".' }, b: { type: "string" } } },
  },
  {
    name: "end_comparison",
    title: "End the blind A/B",
    description: "Ends the comparison and says which preset was 1 and which was 2. keep 1 or 2 loads that one into the channel at its own level; null keeps the sound the channel had before.",
    inputSchema: { type: "object", required: ["keep"], properties: { keep: { type: ["integer", "null"], enum: [1, 2, null] } } },
  },
  {
    name: "set_device_preset",
    title: "Tie a preset to the output that is playing",
    description: 'Optional rule: whenever the output that is playing now starts playing again (the person switches back to it), the channel loads this preset. Use it when the person has different gear with different sounds, e.g. a headset and speakers. Does not change what plays now; use use_preset for that. name null removes the rule. Channels without a rule keep whatever is loaded. get_state shows the rules under output.presets.',
    inputSchema: { type: "object", required: ["channel", "name"], properties: { channel: channelArg, name: { type: ["string", "null"], description: 'A preset from get_state, "Flat", or null to remove the rule.' } } },
  },
  {
    name: "set_app_preset",
    title: "Tie a preset to a game or app",
    description: "Rule: while this app is open, the channel it plays into loads this preset; when it closes, the channel goes back to the sound it had before, unless the person picked something else meanwhile. If the app is open now, the preset loads now. With several such apps open on one channel, the one opened last wins. name null removes the rule and changes nothing anyone hears. get_state lists the apps and their rules under apps.",
    inputSchema: { type: "object", required: ["app", "name"], properties: { app: { type: "string", description: "An app name from get_state. An app shows up there once it is open and has made sound." }, name: { type: ["string", "null"], description: 'A preset from get_state, "Flat", or null to remove the rule.' } } },
  },
  {
    name: "save_preset",
    title: "Save a channel's sound as a preset",
    description: "Keeps a sound in the user's presets under this name, replacing a saved preset of the same name. With bands: saves that curve and changes nothing anyone hears. Without: saves the channel's current sound.",
    inputSchema: { type: "object", required: ["name"], properties: { name: { type: "string" }, channel: channelArg, preamp_db: { type: "number", description: "With bands. Leave out to cancel the loudest boost." }, bands: bandsArg } },
  },
  {
    name: "search_headphones",
    title: "Find a headphone correction",
    description: "Searches the AutoEq measurement database by model name. Returns up to 20 exact names for use_headphone_correction.",
    inputSchema: { type: "object", required: ["query"], properties: { query: { type: "string", description: 'e.g. "Arctis Nova Pro"' } } },
  },
  {
    name: "use_headphone_correction",
    title: "Set the output's headphone correction",
    description: "Downloads and applies the AutoEq correction with exactly this name to the current output device. It assumes the headset's own EQ is off. Leave name out to remove the correction.",
    inputSchema: { type: "object", properties: { name: { type: "string" } } },
  },
  {
    name: "set_compressor",
    title: "Set a channel's compressor",
    description: "The compressor, called \"Loudness equalization (compressor)\" in the app. Evens out loud and quiet on one channel (Game, Media or Chat), before its EQ: quiet sounds come up by the makeup, loud ones are held down. Each channel has its own. Give only the values to change; that switches it on, on: false switches it off. Applies at once. The mic's compressor is in set_mic.",
    inputSchema: { type: "object", required: ["channel"], properties: { channel: channelArg, ...effectArg(COMPRESSOR_ARGS).properties } },
  },
  {
    name: "set_chat_noise_removal",
    title: "Set the Chat channel's noise removal",
    description:
      `RNNoise on what comes in on the Chat channel: fans, keys and hum from the other people in a call, before Chat's compressor and EQ. Called "Remove background noise" on the Chat page. 0 is off (the default, the sound untouched), 1 removes all it can. It can also dull music, stream sound and anything else on Chat, and adds 10 ms there while it is on. Someone with Krisp on is already clean. Only works when the EarShotMixer Chat device runs at 48 kHz. Not the mic's noise removal, which is in set_mic.`,
    inputSchema: { type: "object", required: ["strength"], properties: { strength: { type: "number", minimum: 0, maximum: 1 } } },
  },
  {
    name: "get_mic",
    title: "Read the microphone setup",
    description: "Whether the virtual microphone exists (VB-CABLE) and runs, which microphone feeds it, the noise removal strength, the mic volume, the pitch shifter, the compressor and the mic EQ. loudest_point_db is the EQ curve's highest point plus the mic volume, not the level of the voice: a voice sits well below full scale, so a value over 0 does not mean it clips. listen_mic measures that, as peak_before_limiter_db.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "listen_mic",
    title: "Measure the voice",
    description: `Averages the spectrum of the voice as it leaves (noise removed, pitch, compressor and EQ applied) for a few seconds: dBFS in ${LISTEN_BANDS} bands from 20 Hz to 20 kHz and the overall level, plus peak_before_limiter_db, the voice's highest peak right before the limiter in dBFS: over 0 went over full scale and will sound distorted, so lower volume_db in set_mic. Ask the person to speak while you listen. Returns an error when the mic is off.`,
    inputSchema: { type: "object", properties: { seconds: { type: "number", minimum: 1, maximum: 10, description: "How long to listen. Default 4." } } },
  },
  {
    name: "set_mic",
    title: "Set noise removal, volume, pitch, compressor and the mic EQ",
    description: `Changes the person's own microphone: the noise removal strength on their voice (0 none, 1 all RNNoise can; for the others' voices on the Chat channel use set_chat_noise_removal), the mic volume, the pitch shifter and the compressor (\"Loudness equalization (compressor)\" in the app; give only the values to change; that switches it on, on: false switches it off), and/or replaces the mic EQ (at most ${MAX_BANDS} bands, clamped like set_eq; an empty list removes it). Applies at once. Leave out what should stay. The loudest_point_db it returns is the EQ curve's highest point plus the mic volume, not the voice: listen_mic measures that.`,
    inputSchema: {
      type: "object",
      properties: {
        strength: { type: "number", minimum: 0, maximum: 1 },
        pitch: effectArg(PITCH_ARGS),
        compressor: effectArg(COMPRESSOR_ARGS),
        volume_db: { type: "number", minimum: -12, maximum: 12, description: "Mic volume in the app, 0 is normal. The mic EQ has no preamp: when listen_mic's peak_before_limiter_db is over 0, lower this." },
        bands: bandsArg,
      },
    },
  },
];

class ToolError extends Error {}

const seconds = (args: Record<string, unknown>) => clamp(typeof args.seconds === "number" && Number.isFinite(args.seconds) ? args.seconds : 4, 1, 10);

/** Power-averages a spectrum for `seconds`, and keeps the highest of `peak`. Null: it never had anything. */
async function average(spectrum: (bands: number) => Promise<number[] | null>, seconds: number, peak?: () => Promise<number>) {
  const power = new Array<number>(LISTEN_BANDS).fill(0);
  let frames = 0;
  let highest = 0;
  await peak?.(); // the first reading reaches back to before we listened
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    const now = await spectrum(LISTEN_BANDS);
    if (now) {
      now.forEach((db, i) => (power[i] += 10 ** (db / 10)));
      frames++;
    }
    await new Promise((r) => setTimeout(r, 100));
    if (peak) highest = Math.max(highest, await peak());
  }
  if (!frames) return null;
  const db = (p: number) => tidy(round(10 * Math.log10(p / frames)));
  return { bands: frequencies(LISTEN_BANDS).map((hz, i) => ({ hz: Math.round(hz), db: db(power[i]) })), levelDb: db(power.reduce((a, b) => a + b, 0)), peakDb: tidy(round(toDb(highest))) };
}

const round = (v: number, step = 0.1) => Math.round(v / step) * step;
const tidy = (v: number) => Number(v.toFixed(2));

/** An agent's bands as a preset: checked, clamped, with a preamp that keeps the loudest point at 0 dB unless told otherwise. */
export function toPreset(args: Record<string, unknown>): Preset {
  if (!Array.isArray(args.bands)) throw new ToolError("bands must be an array");
  if (args.bands.length > MAX_BANDS) throw new ToolError(`at most ${MAX_BANDS} bands, got ${args.bands.length}`);
  const bands = args.bands.map((raw: Record<string, unknown>, i): Band => {
    const kind = KINDS[String(raw?.type)];
    if (!kind) throw new ToolError(`band ${i + 1}: type must be one of ${Object.keys(KINDS).join(", ")}`);
    const number = (key: string, fallback?: number) => {
      const value = raw[key] ?? fallback;
      if (typeof value !== "number" || !Number.isFinite(value)) throw new ToolError(`band ${i + 1}: ${key} must be a number`);
      return value;
    };
    return { kind, fc: Math.round(clamp(number("fc"), F_MIN, F_MAX)), gainDb: tidy(clamp(number("gain_db"), -DB_RANGE, DB_RANGE)), q: tidy(clamp(number("q", kind === "peak" ? 1.41 : 0.71), 0.1, 10)) };
  });
  if (args.preamp_db !== undefined && (typeof args.preamp_db !== "number" || !Number.isFinite(args.preamp_db))) throw new ToolError("preamp_db must be a number");
  const preampDb = args.preamp_db === undefined ? -Math.max(0, peakDb({ preampDb: 0, bands })) : clamp(args.preamp_db as number, -DB_RANGE, DB_RANGE);
  return { preampDb: tidy(round(preampDb)), bands };
}

/** A curve at the listen frequencies, preamp included, so it reads like what is heard. */
const curve = (preset: Preset) => frequencies(LISTEN_BANDS).map((hz) => ({ hz: Math.round(hz), db: tidy(round(totalGainDb(preset, hz))) }));

const describe = (preset: Preset) => ({
  preamp_db: preset.preampDb,
  bands: preset.bands.map((b) => ({ type: KIND_NAMES[b.kind], fc: b.fc, gain_db: b.gainDb, q: b.q })),
});

/** What get_state and set_chat_noise_removal say about Chat's noise removal: at another rate than 48 kHz it does nothing, whatever is saved. */
const chatNoiseRemoval = (c: { noiseRemoval?: number; sampleRate: number }) =>
  c.sampleRate === 48000
    ? { noise_removal_strength: c.noiseRemoval ?? 0 }
    : { noise_removal_strength: 0, note: `Noise removal needs the EarShotMixer Chat device at 48 kHz in Windows; it runs at ${c.sampleRate} Hz. ${c.noiseRemoval ? `${c.noiseRemoval} is saved for when it does.` : ""}`.trim() };

async function call(host: AgentHost, name: string, args: Record<string, unknown>): Promise<unknown> {
  const state = host.state();
  const channel = () => {
    const wanted = String(args.channel ?? "").toLowerCase();
    const found = state.channels.find((c) => c.key === wanted || c.label.toLowerCase() === wanted);
    if (!found) throw new ToolError(`no channel "${args.channel}". There ${state.channels.length === 1 ? "is" : "are"}: ${state.channels.map((c) => `${c.key} (${c.label})`).join(", ")}`);
    return found;
  };
  const text = (key: string) => {
    const value = args[key];
    if (typeof value !== "string" || !value.trim()) throw new ToolError(`${key} must be a non-empty string`);
    return value.trim().slice(0, 80);
  };
  const ownName = () => {
    const name = text("name");
    if (reservedName(name)) throw new ToolError(`"${name}" is a built-in preset's name (or ends in "(edited)"), so it could not be found again. Use another, like "${name.replace(/ \(edited\)$/, "")}, tuned".`);
    return name;
  };
  // What reaches the output is the correction with the sound on top, so that is what may clip.
  const played = (preset: Preset): Preset => (state.loud ? { ...preset, preampDb: Math.max(0, preset.preampDb) } : preset); // as Eq::set_loud in eq.rs
  const headroom = (sound: Preset) => tidy(round(peakDb(combine(state.output?.correction ? played(state.output.correction.preset) : undefined, played(sound)))));

  const unsaved = !state.saves && { warning: UNSAVED };

  // Windows says spatial sound is on, not which one (Atmos, DTS or Sonic).
  const spatial = (on: boolean | null) => (on === null ? "unknown" : on ? "on (Atmos, DTS or Windows Sonic: Windows doesn't say which)" : "off");

  switch (name) {
    case "preview_eq": {
      const preset = toPreset(args);
      if (args.channel !== undefined) channel(); // a wrong name is an error, not a silent "no correction"
      const loudest = args.channel === undefined ? tidy(round(peakDb(preset))) : headroom(preset);
      return { ...describe(preset), loudest_point_db: loudest, curve: curve(preset), note: "Nothing was applied." };
    }
    case "get_preset": {
      const wanted = text("name");
      const preset = wanted === "Flat" ? { preampDb: 0, bands: [] } : host.preset(wanted);
      if (!preset) throw new ToolError(`no preset "${wanted}". There are: Flat, ${state.presets.join(", ")}`);
      return { name: wanted, ...describe(preset), loudest_point_db: tidy(round(peakDb(preset))), curve: curve(preset) };
    }
    case "get_state":
      return {
        audio: state.running ? (state.bypass ? "running, but the user has the EQ bypassed" : "running") : "stopped: nobody hears changes until audio is started",
        level: state.loud ? "loud: preamp cuts are skipped and a limiter turns the loudest moments down" : "headroom: channels are turned down by their preamp to make room for the boosts",
        ...unsaved,
        channels: state.channels.map((c) => ({
          key: c.key,
          label: c.label,
          sound: c.presetName,
          ...describe(c.preset),
          loudest_point_db: headroom(c.preset),
          compressor: effect(c.compressor ?? DEFAULT_COMPRESSOR, COMPRESSOR_ARGS),
          ...(c.key === "chat" && chatNoiseRemoval(c)),
          volume_db: volumeDb(c),
        })),
        output: state.output ? { device: state.output.name, volume_db: volumeDb(state.output), headphone_correction: state.output.correction?.name ?? null, spatial_sound: spatial(state.output.spatial), presets: state.output.presets } : null,
        earshotmixer_device: state.device ? { device: state.device.name, spatial_sound: spatial(state.device.spatial) } : null,
        headset: state.headset
          ? { model: state.headset.model, battery: state.headset.battery, set_by_earshotmixer: state.headset.settings, own_eq: "unknown: EarShotMixer can't read the headset's onboard EQ. Ask the person whether it is flat; with a correction on top it should be." }
          : null,
        headsets: state.headsets,
        presets: ["Flat", ...state.presets],
        apps: state.apps,
        comparison: state.comparison && { ...state.comparison, note: "Blind: which preset is which is told when it ends." },
      };
    case "listen": {
      if (!state.running) throw new ToolError("audio is stopped, there is nothing to measure");
      if (args.stage !== undefined && args.stage !== "before_eq" && args.stage !== "after_eq") throw new ToolError('stage must be "before_eq" or "after_eq"');
      if (args.stage !== undefined && args.channel === undefined) throw new ToolError("stage needs a channel; without one, listen measures the whole mix");
      const one = args.channel === undefined ? undefined : { key: channel().key, label: channel().label, afterEq: args.stage !== "before_eq" };
      const averaged = await average((bands) => host.spectrum(bands, one && { key: one.key, afterEq: one.afterEq }), seconds(args), one ? undefined : host.mixPeak);
      if (!averaged) throw new ToolError(`nothing is playing${one ? ` on ${one.label}` : ""}. Ask the person to start their game or music, then listen again.`);
      const note = one
        ? `dBFS of ${one.label} alone, ${one.afterEq ? "after its EQ" : "before its EQ"}, before its volume, the headphone correction and the limiter.`
        : "dBFS of the whole mix after EQ, before the output volume. Shows the content, not the headphones.";
      return { seconds: seconds(args), ...(one && { channel: one.key, stage: one.afterEq ? "after_eq" : "before_eq" }), note, ...(!one && { peak_before_limiter_db: averaged.peakDb }), bands: averaged.bands };
    }
    case "set_chat_noise_removal": {
      const chat = state.channels.find((c) => c.key === "chat");
      if (!chat) throw new ToolError("there is no Chat channel. The Mixer page can add one.");
      if (typeof args.strength !== "number" || !Number.isFinite(args.strength)) throw new ToolError("strength must be a number from 0 to 1");
      const strength = tidy(clamp(args.strength, 0, 1));
      host.setChatNoiseRemoval(strength);
      return { channel: "chat", ...chatNoiseRemoval({ ...chat, noiseRemoval: strength }) };
    }
    case "set_compressor": {
      const { channel: _, ...values } = args;
      if (!Object.keys(values).length) throw new ToolError(`nothing to change: give on and/or ${Object.keys(COMPRESSOR_ARGS).join(", ")}`);
      const next = toEffect("compressor", channel().compressor ?? DEFAULT_COMPRESSOR, values, COMPRESSOR_ARGS);
      host.setCompressor(channel().key, next);
      return { channel: channel().key, compressor: effect(next, COMPRESSOR_ARGS) };
    }
    case "get_mic": {
      const mic = await host.mic();
      if (!mic.cable) return { virtual_microphone: "not available: VB-CABLE is not installed. The Mic page explains how to get it." };
      return {
        virtual_microphone: !mic.on ? "off: switch it on in the Mic page" : mic.error ? `failing: ${mic.error}` : mic.running ? "running: apps record from EarShotMixer Mic" : "starting",
        microphone: mic.device,
        microphones: mic.devices,
        noise_removal_strength: mic.strength,
        volume_db: mic.volumeDb,
        pitch: effect(mic.pitch, PITCH_ARGS),
        compressor: effect(mic.compressor, COMPRESSOR_ARGS),
        eq: describe(mic.eq),
        loudest_point_db: tidy(round(peakDb(mic.eq) + mic.volumeDb)),
      };
    }
    case "listen_mic": {
      const mic = await host.mic();
      if (!mic.cable || !mic.on || !mic.running) throw new ToolError("the mic is off (see get_mic), there is nothing to measure");
      const averaged = await average(host.micSpectrum, seconds(args), host.micPeak);
      if (!averaged) throw new ToolError("the mic went quiet or off while listening");
      return { seconds: seconds(args), note: "dBFS of the voice as it leaves: noise removed, pitch, compressor and EQ applied.", level_db: averaged.levelDb, peak_before_limiter_db: averaged.peakDb, bands: averaged.bands };
    }
    case "set_mic": {
      const mic = await host.mic();
      if (!mic.cable) throw new ToolError("VB-CABLE is not installed, there is no mic path to set");
      const change: MicChange = {};
      if (args.strength !== undefined) {
        if (typeof args.strength !== "number" || !Number.isFinite(args.strength)) throw new ToolError("strength must be a number from 0 to 1");
        change.strength = tidy(clamp(args.strength, 0, 1));
      }
      if (args.volume_db !== undefined) {
        if (typeof args.volume_db !== "number" || !Number.isFinite(args.volume_db)) throw new ToolError("volume_db must be a number from -12 to 12");
        change.volumeDb = tidy(round(clamp(args.volume_db, -12, 12)));
      }
      if (args.preamp_db !== undefined) throw new ToolError("the mic EQ has no preamp, use volume_db");
      if (args.pitch !== undefined) change.pitch = toEffect("pitch", mic.pitch, args.pitch, PITCH_ARGS);
      if (args.compressor !== undefined) change.compressor = toEffect("compressor", mic.compressor, args.compressor, COMPRESSOR_ARGS);
      if (args.bands !== undefined) change.eq = toPreset({ ...args, preamp_db: 0 });
      if (!Object.keys(change).length) throw new ToolError("nothing to change: give strength, volume_db, pitch, compressor and/or bands");
      host.setMic(change);
      const eq = change.eq ?? mic.eq;
      const now = { volume_db: change.volumeDb ?? mic.volumeDb, pitch: effect(change.pitch ?? mic.pitch, PITCH_ARGS), compressor: effect(change.compressor ?? mic.compressor, COMPRESSOR_ARGS), eq: describe(eq), loudest_point_db: tidy(round(peakDb(eq) + (change.volumeDb ?? mic.volumeDb))) };
      if (change.strength && isBroadcast(mic.device ?? undefined)) return { noise_removal_strength: 0, note: "Saved for the other mics. NVIDIA Broadcast already removes the noise, so EarShotMixer leaves this one alone.", ...now };
      return { noise_removal_strength: change.strength ?? mic.strength, ...now };
    }
    case "set_eq": {
      const preset = toPreset(args);
      host.setSound(channel().key, args.name === undefined ? "Agent" : ownName(), preset);
      const loudest = headroom(preset);
      return { applied: describe(preset), loudest_point_db: loudest, ...(loudest > 0.5 && { warning: `the curve's loudest point is ${loudest} dB over 0${state.output?.correction ? " together with the headphone correction" : ""}: content near full scale there reaches the limiter (listen measures it). To be safe, ${state.loud ? "use smaller boosts: the level is Loud, so preamp_db can't turn it down" : "lower preamp_db"}` }) };
    }
    case "ear_test": {
      if (!state.output) throw new ToolError("no output is set up yet");
      if (args.open === true) {
        if (!state.running) throw new ToolError("audio is stopped: the test plays through the output, so ask the person to start audio first");
        host.openEarTest();
      }
      const last = state.output.earTest;
      return {
        output: state.output.name,
        ...(args.open === true && { opened: "The test is on the person's screen. Ask them to run it, then call ear_test again for the result." }),
        last_run: last
          ? {
              date: last.date,
              with_correction: last.correction ?? "none",
              bands: last.points.map((p) => ({ hz: p.hz, vs_typical_db: p.deviationDb, ...(p.limited && { note: "never matched: at least this far off" }) })),
              reading: "vs_typical_db > 0: they needed more of that band than a typical ear (the headset is weak there on them); < 0: strong.",
            }
          : null,
      };
    }
    case "compare_presets": {
      const key = channel().key;
      const [a, b] = [text("a"), text("b")].map((name) => {
        const preset = name === "Flat" ? { preampDb: 0, bands: [] } : host.preset(name);
        if (!preset) throw new ToolError(`no preset "${name}". There are: Flat, ${state.presets.join(", ")}`);
        return { name, preset };
      });
      if (a.name === b.name) throw new ToolError("a and b are the same preset");
      host.startComparison(key, a, b);
      return { started: `${a.name} and ${b.name} on ${channel().label}, as 1 and 2 in a random order, equally loud`, note: state.running ? "Ask which number they prefer, then call end_comparison." : "Audio is stopped: ask the person to start it, or they hear nothing." };
    }
    case "end_comparison": {
      if (args.keep !== null && args.keep !== 1 && args.keep !== 2) throw new ToolError("keep must be 1, 2 or null");
      const ended = host.endComparison(args.keep);
      if (!ended) throw new ToolError("no comparison is running");
      return { "1": ended.one, "2": ended.two, kept: ended.kept ?? "neither: the channel's own sound is back" };
    }
    case "set_device_preset": {
      const key = channel().key;
      if (!state.running || !state.output) throw new ToolError("audio is stopped: a rule belongs to the output that is playing. Ask the person to start audio first.");
      const wanted = args.name === null ? null : text("name");
      if (wanted !== null && wanted !== "Flat" && !host.preset(wanted)) throw new ToolError(`no preset "${wanted}". There are: Flat, ${state.presets.join(", ")}`);
      host.setDevicePreset(key, wanted);
      return wanted === null ? { removed: `${state.output.name} no longer changes ${channel().label}` } : { rule: `${channel().label} loads ${wanted} whenever ${state.output.name} starts playing`, note: "Nothing changed for now." };
    }
    case "set_app_preset": {
      const app = state.apps.find((a) => a.name.toLowerCase() === text("app").toLowerCase());
      if (!app) throw new ToolError(`no app "${args.app}". ${state.apps.length ? `There are: ${state.apps.map((a) => a.name).join(", ")}. ` : ""}An app shows up once it is open and has made sound while EarShotMixer plays.`);
      const wanted = args.name === null ? null : text("name");
      if (wanted !== null && wanted !== "Flat" && !host.preset(wanted)) throw new ToolError(`no preset "${wanted}". There are: Flat, ${state.presets.join(", ")}`);
      host.setAppPreset(app.name, wanted);
      return wanted === null ? { removed: `${app.name} no longer changes ${app.channel}` } : { rule: `${app.channel} loads ${wanted} while ${app.name} is open`, loaded_now: app.open };
    }
    case "use_preset":
      if (!host.usePreset(channel().key, text("name"))) throw new ToolError(`no preset "${args.name}". There are: Flat, ${state.presets.join(", ")}`);
      return { loaded: text("name"), into: channel().label };
    case "save_preset": {
      if (args.bands !== undefined) {
        const preset = toPreset(args);
        host.saveCurve(ownName(), preset);
        return { saved: text("name"), ...describe(preset), applied: false, ...unsaved };
      }
      host.savePreset(channel().key, ownName());
      return { saved: text("name"), from: channel().label, ...unsaved };
    }
    case "search_headphones":
      return { matches: await host.searchHeadphones(text("query")) };
    case "use_headphone_correction": {
      if (!state.output) throw new ToolError("the user has not added an output device yet (Devices page)");
      const wanted = args.name === undefined || args.name === null ? null : text("name");
      if (!(await host.useCorrection(wanted))) throw new ToolError(`no measurement called "${wanted}". Use search_headphones for the exact name.`);
      return { output: state.output.name, headphone_correction: wanted };
    }
    default:
      return undefined;
  }
}

/** Answers one JSON-RPC message. Null: it was a notification, there is nothing to say. */
export function createAgent(host: AgentHost, version: string): (message: string) => Promise<string | null> {
  return async (message) => {
    let request: { id?: unknown; method?: unknown; params?: Record<string, any> };
    try {
      request = JSON.parse(message);
    } catch {
      return JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
    if (Array.isArray(request) || typeof request?.method !== "string") return JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
    if (request.id === undefined || request.id === null) return null;
    const result = (value: unknown) => JSON.stringify({ jsonrpc: "2.0", id: request.id, result: value });
    const error = (code: number, text: string) => JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code, message: text } });

    switch (request.method) {
      case "initialize": {
        const asked = request.params?.protocolVersion;
        return result({ protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: "earshotmixer", title: "EarShotMixer", version }, instructions: INSTRUCTIONS });
      }
      case "ping":
        return result({});
      case "tools/list":
        return result({ tools: TOOLS });
      case "tools/call": {
        const name = request.params?.name;
        if (!TOOLS.some((t) => t.name === name)) return error(-32602, `Unknown tool: ${name}`);
        try {
          return result({ content: [{ type: "text", text: JSON.stringify(await call(host, name, request.params?.arguments ?? {})) }], isError: false });
        } catch (e) {
          // The agent can fix a bad argument, so it gets to read why; anything else is ours.
          return result({ content: [{ type: "text", text: e instanceof ToolError ? e.message : `EarShotMixer failed: ${e instanceof Error ? e.message : e}` }], isError: true });
        }
      }
      default:
        return error(-32601, `Method not found: ${request.method}`);
    }
  };
}
