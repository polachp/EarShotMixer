import type { Compressor, LearnedRule, MicPitch, Preset } from "./api";
import { BUILTIN } from "./builtin.ts";
import { isBroadcast, sameDevice } from "./devices.ts";
import type { EarPoint } from "./eartest.ts";
import type { DeviceIcon } from "./deviceicons.ts";
import type { BatteryAlerts } from "./headset.ts";
import type { HotkeyKeys } from "./hotkeys.ts";
import { DEFAULT_SCREEN } from "./screen.ts";
import type { ScreenSettings } from "./screen.ts";

export interface NamedPreset {
  name: string;
  preset: Preset;
  /** What a built-in one does, in a few words. */
  about?: string;
}

/** One of the user's real outputs. The only EQ that belongs to it is the one that fixes the device itself. */
export interface SavedOutput {
  id: string;
  name: string;
  /** Headphone correction (AutoEq). */
  correction?: Correction | null;
  /** Optional rules: a preset name per channel key, loaded whenever this output starts playing. */
  presets?: Record<string, string>;
  /** The last ear test on this output: when, with which correction on, and what it found. */
  earTest?: { date: string; correction: string | null; points: EarPoint[] };
  /** Picked in Devices; missing (or unknown) means a guess from the name. */
  icon?: DeviceIcon;
}

/** Several people measured the same model: `source` and `path` say which measurement this is. Missing before 2026-12-22. */
export type Correction = NamedPreset & { source?: string; path?: string };

/** The microphone path: which mic, whether it runs, and whether its background noise is removed. */
export interface SavedMic {
  /** The mics to use, most preferred first. Names as last listed, so a re-detected headset (new id, "8-" for "7-") is found again. */
  list: { id: string; name: string; icon?: DeviceIcon }[];
  /** One pinned by hand, ahead of the order, until it is unpinned. */
  chosen: string | null;
  /** Move to the next mic when one goes away. Off: only the first is ever used. */
  autoSwitch: boolean;
  on: boolean;
  /** Whether background noise is removed; off keeps the strength. */
  denoise: boolean;
  /** How much background noise is removed, 0 to 1. */
  strength: number;
  /** The mic's volume in dB, -12 to +12. Windows' slider on the virtual mic is held at 100 %. */
  volumeDb: number;
  pitch: MicPitch;
  compressor: Compressor;
  /** The threshold and ratio the voice setup set when Keep was pressed last, so the slider can say "Your voice". Missing before issue #22. */
  voice?: { thresholdDb: number; ratio: number };
  eq: Preset;
}

/** A fader and its Mute. Volume is the slider position, 0 to 1. */
export interface Fader {
  volume: number;
  muted: boolean;
}

/** A channel: its mixer settings and its sound, the curve the editor edits. */
export interface SavedChannel extends Fader {
  presetName: string;
  preset: Preset;
  /** Missing: never touched, so off. Belongs to the channel: loading a preset leaves it alone. */
  compressor?: Compressor;
  /** Chat only: RNNoise on the others' voices, 0 to 1. Missing: off. Belongs to the channel like the compressor. */
  noiseRemoval?: number;
  /** An agent set this curve and nobody has saved it. */
  agent?: true;
}

/** Where the desktop widget was left on one monitor: from the monitor's corner, in pixels at 100 % scaling. */
export interface WidgetPlace { monitor: string; x: number; y: number }

/** The places with this one as the latest, one per monitor. */
export const keepPlace = (places: WidgetPlace[], place: WidgetPlace) => [...places.filter((p) => p.monitor !== place.monitor), place];

export const FLAT: Preset = { preampDb: 0, bands: [] };
/** Off, but set to something you can hear when it is switched on. */
export const DEFAULT_PITCH: MicPitch = { on: false, cents: -50 };
/** "Soften loud sounds" at 50 % (micsetup.ts) and Boost +5 dB; effects.rs holds the same numbers. */
export const DEFAULT_COMPRESSOR: Compressor = { on: false, thresholdDb: -24, ratio: 2.5, attackMs: 5, releaseMs: 120, makeupDb: 5 };
/** The defaults until issue #22. */
const OLD_DEFAULT_COMPRESSOR: Compressor = { on: false, thresholdDb: -24, ratio: 4, attackMs: 5, releaseMs: 120, makeupDb: 6 };
/** The compressor's ranges, the same for the mic and every channel: the sliders, the agent and the voice setup take them from here; effects.rs holds the same numbers. */
export const COMPRESSOR_LIMITS: Record<Exclude<keyof Compressor, "on">, readonly [number, number]> = {
  thresholdDb: [-40, 0],
  ratio: [1, 10],
  attackMs: [0.1, 100],
  releaseMs: [10, 1000],
  makeupDb: [0, 10],
};

/** A compressor with every number inside COMPRESSOR_LIMITS. */
export const clampCompressor = (c: Compressor): Compressor =>
  ({ ...c, ...Object.fromEntries(Object.entries(COMPRESSOR_LIMITS).map(([key, [lo, hi]]) => [key, Math.min(hi, Math.max(lo, c[key as keyof typeof COMPRESSOR_LIMITS]))])) });

/**
 * A saved compressor as it loads. Clamped, for settings saved while the ranges were wider (issue #6). And one that is
 * off with exactly the old defaults gets the new ones (issue #22), so nobody sees "Custom" without having set anything;
 * one that is on keeps its numbers and sounds as it did.
 */
const loadCompressor = (c: Compressor): Compressor =>
  (Object.keys(OLD_DEFAULT_COMPRESSOR) as (keyof Compressor)[]).every((key) => c[key] === OLD_DEFAULT_COMPRESSOR[key]) ? DEFAULT_COMPRESSOR : clampCompressor(c);

/** loadCompressor on the mic's compressor and each channel's that has one. */
export function loadCompressors<T extends { mic: { compressor: Compressor }; channels: Record<string, { compressor?: Compressor }> }>(saved: T): T {
  const channels = Object.fromEntries(Object.entries(saved.channels).map(([key, c]) => [key, c.compressor ? { ...c, compressor: loadCompressor(c.compressor) } : c]));
  return { ...saved, mic: { ...saved.mic, compressor: loadCompressor(saved.mic.compressor) }, channels };
}
/** The noise removal a channel's plan carries: Chat's saved strength, missing (settings from before issue #20) is off; every other channel none. */
export const plannedNoiseRemoval = (key: string, c: SavedChannel | undefined) => (key === "chat" ? (c?.noiseRemoval ?? 0) : 0);

export const DEFAULT_CHANNEL: SavedChannel = { volume: 1, muted: false, presetName: "Flat", preset: FLAT };

export interface Saved {
  /** Only set when the virtual device couldn't be found by name and the user picked one. */
  source: string | null;
  /** Most preferred first. */
  outputs: SavedOutput[];
  /** Outputs taken off the list that had something set up, so adding one again brings it back. */
  removed: SavedOutput[];
  running: boolean;
  /** Move between outputs by itself. Off: only the first output is ever used. */
  autoSwitch: boolean;
  /** An output the user picked to play on now, ahead of the order, until they hand it back. */
  chosen: string | null;
  /** Global keyboard shortcuts for bypass and switching the sound preset. */
  hotkeys: boolean;
  /** The keys picked for a shortcut in Settings; missing is its default (hotkeys.ts). */
  hotkeyKeys: HotkeyKeys;
  /** The desktop widget, and where it was left, the latest last. */
  widget: { on: boolean; places: WidgetPlace[] };
  /** Mixer settings by channel key ("main", "chat", ...). */
  channels: Record<string, SavedChannel>;
  /** Game and Media against Chat, -1 to 1: towards +1 Game and Media get quieter, towards -1 Chat (devices.ts). */
  balance: number;
  /** The volume of everything EarShotMixer plays, on every output. */
  outputFader: Fader;
  bypass: boolean;
  /** Play presets at full level, without their headroom cut; the limiter keeps the peaks in. */
  loud: boolean;
  library: NamedPreset[];
  /** Which channel an app belongs on, by app name. Apps on the main channel aren't listed: that is where everything plays anyway. */
  assignments: Record<string, string>;
  /** A preset per app name, loaded into the app's channel while the app is open. */
  appPresets: Record<string, string>;
  /** The apps whose preset is loaded right now, per channel, and what to go back to when they close. */
  held: Record<string, Hold[]>;
  /** The headset's ChatMix dial sets the balance. */
  dial: boolean;
  /** Show the balance on the headset's display while the dial turns. */
  display: boolean;
  /** What the headset's display shows the rest of the time, and how it is kept from burning in. */
  screen: ScreenSettings;
  /** The user's choices for a headset's settings, by "model:key". Headsets don't report them, so they are sent again whenever the headset appears. */
  headsetSettings: Record<string, number>;
  /** How headsets without a table say they were switched off and on, from the guided check. */
  learned: LearnedRule[];
  /** The headsets whose offer of a check was hidden, by `hardwareName`. Taking one off the list of outputs forgets it. */
  checkHidden: string[];
  /** The battery levels Windows notifies at, by the headset's name. */
  batteryAlerts: BatteryAlerts;
  /** The headsets whose low battery was said and that haven't been charged since, with the lowest level said (`lowBattery`). */
  lowTold: Record<string, number>;
  /** Let an AI agent in through the local MCP endpoint. The token is made the first time this is switched on. */
  agent: boolean;
  agentToken: string;
  mic: SavedMic;
  /** Looking for a new version: by itself once a day (only when switched on), when GitHub last answered (ms, 0 is never) and the version it named. */
  updates: { auto: boolean; checked: number; latest: string | null };
  /** Settings that couldn't be read, until the user dismisses the notice about them. */
  unreadable: Unreadable | null;
}

/** Where the unreadable settings are. Not copied: they are still in their own place, and nothing is saved over them. */
export interface Unreadable { key: string; copied: boolean }

export interface SettingsStore {
  load(): Saved;
  /** False: nothing was saved, because it would be over unreadable settings that couldn't be copied. */
  save(saved: Saved): boolean;
  /** The unreadable settings as they were stored. */
  text(unreadable: Unreadable): string;
}

const EMPTY: Saved = { source: null, outputs: [], removed: [], running: false, autoSwitch: true, chosen: null, hotkeys: true, hotkeyKeys: {}, widget: { on: false, places: [] }, channels: {}, balance: 0, outputFader: { volume: 1, muted: false }, bypass: false, loud: false, library: [], assignments: {}, appPresets: {}, held: {}, dial: true, display: true, screen: DEFAULT_SCREEN, headsetSettings: {}, learned: [], checkHidden: [], batteryAlerts: {}, lowTold: {}, agent: false, agentToken: "", mic: { list: [], chosen: null, autoSwitch: true, on: false, denoise: true, strength: 1, volumeDb: 0, pitch: DEFAULT_PITCH, compressor: DEFAULT_COMPRESSOR, eq: FLAT }, updates: { auto: false, checked: 0, latest: null }, unreadable: null };

/** 0.1.x stored a single route with one global preset. */
function fromRoute(raw: Record<string, any>): Record<string, any> {
  if (raw.outputs || !raw.route) return raw;
  return { bypass: raw.bypass, library: raw.library, running: true, outputs: [{ id: raw.route.to, name: "", presetName: raw.presetName ?? "Flat", preset: raw.preset }] };
}

/**
 * Until 0.2.0 the sound preset sat on the output, and a channel could name a second one that ran
 * in series with it: two curves and two preamps, 10 dB quieter than anyone meant. The sound now
 * belongs to the channel alone. A channel that had picked its own keeps it; otherwise the main
 * channel inherits what the first output was playing.
 */
export function migrate(stored: Record<string, any>): Partial<Saved> {
  const raw = fromRoute(stored);
  const old: Record<string, any>[] = raw.outputs ?? [];
  if (!old.some((o) => "preset" in o) && !Object.values<Record<string, any>>(raw.channels ?? {}).some((c) => !c.preset)) return raw;
  const named = [...BUILTIN, ...(raw.library ?? [])] as NamedPreset[];
  const channels: Record<string, SavedChannel> = {};
  for (const [key, c] of Object.entries<Record<string, any>>({ main: {}, ...raw.channels })) {
    const picked = named.find((n) => n.name === c.presetName);
    const sound =
      c.preset ? { presetName: c.presetName ?? "Flat", preset: c.preset }
      : picked ? { presetName: picked.name, preset: picked.preset }
      : key === "main" && old[0]?.preset ? { presetName: old[0].presetName ?? "Flat", preset: old[0].preset }
      : DEFAULT_CHANNEL;
    channels[key] = { volume: c.volume ?? 1, muted: c.muted ?? false, presetName: sound.presetName, preset: sound.preset };
  }
  return { ...raw, channels, outputs: old.map((o) => ({ id: o.id, name: o.name, correction: o.correction })) };
}

/** What a channel's preset is called once its curve is `next`: a hand-made change shows, from Flat too. */
export const editedName = (was: string, next: Preset) => (!next.bands.length && !next.preampDb ? "Flat" : was.endsWith(" (edited)") ? was : `${was} (edited)`);

/** Before 2026-12-19 a curve drawn on Flat was still called Flat, so nothing knew there was something to lose. */
export const nameCustomFlat = (channels: Record<string, SavedChannel>) =>
  Object.fromEntries(Object.entries(channels).map(([key, c]) => [key, c.presetName === "Flat" ? { ...c, presetName: editedName("Flat", c.preset) } : c]));

/** Names a preset of one's own can't have: a lookup by name finds the built-in first, and "(edited)" means unsaved. */
export const reservedName = (name: string) => / \(edited\)$/.test(name) || ["Flat", ...BUILTIN.map((n) => n.name)].some((n) => n.toLowerCase() === name.toLowerCase());

/** `name`, or "name 2", "name 3" when it is taken. */
export function freeName(library: NamedPreset[], name: string): string {
  let free = name;
  for (let i = 2; reservedName(free) || library.some((n) => n.name === free); i++) free = `${name.replace(/ \(edited\)$/, "")} ${i}`;
  return free;
}

/** A sound to go back to. */
export type UndoStep = { sound: Pick<SavedChannel, "presetName" | "preset" | "agent">; at: number; load: boolean };
const GESTURE_MS = 700;

/**
 * The undo steps with the sound from before a change added. Edits that follow each other within a moment (a drag, a
 * held arrow key) are one step, back to where it began. Loading a preset is always a step of its own.
 */
export function pushUndo(steps: UndoStep[], sound: UndoStep["sound"], now: number, load = false): UndoStep[] {
  const last = steps[steps.length - 1];
  if (last && !load && !last.load && now - last.at < GESTURE_MS) return [...steps.slice(0, -1), { ...last, at: now }];
  return [...steps.slice(-99), { sound: { presetName: sound.presetName, preset: sound.preset, agent: sound.agent }, at: now, load }];
}

/** The list of outputs after the user changed it. What a removed one had set up is kept, and comes back with it. */
export function changeOutputs(old: SavedOutput[], next: SavedOutput[], removed: SavedOutput[]): { outputs: SavedOutput[]; removed: SavedOutput[] } {
  const gone = old.filter((o) => !next.some((n) => n.id === o.id) && (o.correction || o.earTest || o.icon || Object.keys(o.presets ?? {}).length > 0));
  let kept = [...removed.filter((r) => !gone.some((g) => sameDevice(g.name, r.name))), ...gone];
  const outputs = next.map((n) => {
    const before = old.some((o) => o.id === n.id) ? undefined : (kept.find((r) => r.id === n.id) ?? kept.find((r) => sameDevice(r.name, n.name)));
    if (!before) return n;
    kept = kept.filter((r) => r !== before);
    return { ...before, id: n.id, name: n.name };
  });
  return { outputs, removed: kept };
}

/** The outputs without the rules that load a preset which is being deleted. */
export const dropRules = (outputs: SavedOutput[], name: string): SavedOutput[] =>
  outputs.map((o) => (Object.values(o.presets ?? {}).includes(name) ? { ...o, presets: Object.fromEntries(Object.entries(o.presets!).filter(([, n]) => n !== name)) } : o));

/** Until 2026-12-19 a preset could be saved as "Footsteps" and then never be found behind the built-in one. */
export const ownNames = (library: NamedPreset[]) => library.map((n) => (reservedName(n.name) ? { ...n, name: freeName(library, n.name) } : n));

/**
 * The library with a channel's unsaved curve added, for when something else is about to load over it.
 * Takes a free name, so it never overwrites. The same library when there is nothing to keep.
 * An agent's curve is kept too, except from the agent itself: it tunes in many small steps.
 */
export function keepUnsaved(library: NamedPreset[], channel: SavedChannel, why: string): NamedPreset[] {
  const same = JSON.stringify(channel.preset);
  const unsaved = channel.presetName.endsWith(" (edited)") || (channel.agent && why !== "before agent");
  if (!unsaved || library.some((n) => JSON.stringify(n.preset) === same)) return library;
  const base = channel.presetName.replace(/ \(edited\)$/, "").replace(new RegExp(` \\(${why}( \\d+)?\\)$`), "");
  let name = `${base} (${why})`;
  for (let i = 2; library.some((n) => n.name === name); i++) name = `${base} (${why} ${i})`;
  return [...library, { name, preset: channel.preset }];
}

const baseName = (presetName: string) => presetName.replace(/ \(edited\)$/, "");
type Find = (name: string) => Preset | null;
const presetFor = (name: string | undefined, find: Find) => (name === "Flat" ? FLAT : name === undefined ? null : find(name));

/**
 * The channels after an output with rules starts playing, and the library with the unsaved curves
 * that had to be kept first. Null: nothing changes. A channel already on the rule's preset, edited or not,
 * is left alone, and a rule naming a preset that is gone is skipped. While an app's preset is on a channel
 * it stays, and the output's becomes the sound to go back to.
 */
export function followOutput(channels: Record<string, SavedChannel>, rules: Record<string, string> | undefined, find: Find, library: NamedPreset[], held: Record<string, Hold[]> = {}): { channels: Record<string, SavedChannel>; library: NamedPreset[]; held: Record<string, Hold[]> } | null {
  const next = { ...channels };
  const holds = { ...held };
  let changed = false;
  for (const [key, name] of Object.entries(rules ?? {})) {
    const channel = channels[key] ?? DEFAULT_CHANNEL;
    const stack = held[key] ?? [];
    const under = stack.length > 0 && baseName(channel.presetName) === stack[stack.length - 1].preset;
    const sound = under ? { ...channel, agent: undefined, ...stack[0].before } : channel;
    const preset = presetFor(name, find);
    if (!preset || baseName(sound.presetName) === name) continue;
    library = keepUnsaved(library, sound, "before switching output");
    if (under) holds[key] = [{ ...stack[0], before: { presetName: name, preset } }, ...stack.slice(1)];
    else next[key] = { ...channel, agent: undefined, presetName: name, preset }; // the compressor and noise removal stay
    changed = true;
  }
  return changed ? { channels: next, library, held: holds } : null;
}

/** An open app whose preset was loaded into a channel, and the sound that was there before it. */
export interface Hold {
  app: string;
  preset: string;
  before: UndoStep["sound"];
}

/**
 * The channels after apps with a preset of their own opened or closed. Opening one loads its preset, closing it
 * brings back the sound from before, unless something else was picked meanwhile. With several open on a channel
 * the one opened last wins. `held` lists them per channel in that order, and is saved: a game that closes while
 * EarShotMixer is off still gives its channel back. Null: nothing changes.
 */
export function followApps(
  channels: Record<string, SavedChannel>,
  held: Record<string, Hold[]>,
  open: string[],
  rules: Record<string, string>,
  channelOf: (app: string) => string,
  find: Find,
  library: NamedPreset[],
): { channels: Record<string, SavedChannel>; held: Record<string, Hold[]>; library: NamedPreset[] } | null {
  const next = { ...channels };
  const holds: Record<string, Hold[]> = {};
  let changed = false;
  for (const key of new Set([...Object.keys(held), ...open.map(channelOf)])) {
    let channel = channels[key] ?? DEFAULT_CHANNEL;
    const load = (sound: Hold["before"], why: string) => {
      library = keepUnsaved(library, channel, why);
      channel = { ...channel, agent: undefined, ...sound }; // the compressor and noise removal stay
    };
    const here = open.filter((app) => channelOf(app) === key);
    const stack = [...(held[key] ?? [])];
    for (let i = stack.length - 1; i >= 0; i--) {
      const hold = stack[i];
      const above = stack[i + 1];
      const now = above ? above.before : channel;
      const inEffect = baseName(now.presetName) === hold.preset;
      const preset = presetFor(rules[hold.app], find);
      const isOpen = here.includes(hold.app);
      if (isOpen && preset && rules[hold.app] === hold.preset) continue;
      changed = true;
      if (isOpen && preset) {
        // Its rule names another preset now.
        const sound = { presetName: rules[hold.app], preset };
        if (above && inEffect) stack[i + 1] = { ...above, before: sound };
        else if (!above && baseName(channel.presetName) !== sound.presetName) load(sound, "before app opened");
        stack[i] = { ...hold, preset: sound.presetName };
        continue;
      }
      // Closed, or moved to another channel. An app that only lost its rule leaves the sound as it is.
      if (!isOpen && inEffect && baseName(hold.before.presetName) !== hold.preset) {
        if (above) stack[i + 1] = { ...above, before: hold.before };
        else load(hold.before, "before app closed");
      }
      stack.splice(i, 1);
    }
    for (const app of here) {
      const preset = presetFor(rules[app], find);
      if (!preset || stack.some((h) => h.app === app)) continue;
      changed = true;
      stack.push({ app, preset: rules[app], before: { presetName: channel.presetName, preset: channel.preset, agent: channel.agent } });
      if (baseName(channel.presetName) !== rules[app]) load({ presetName: rules[app], preset }, "before app opened");
    }
    if (stack.length) holds[key] = stack;
    if (channel !== (channels[key] ?? DEFAULT_CHANNEL)) next[key] = channel;
  }
  return changed ? { channels: next, held: holds, library } : null;
}

/**
 * Which apps count as open, with how often each was missed: listed now, or missing from the last look only.
 * A game drops its audio for a moment when the device changes, and that isn't closing it.
 */
export function openNow(seen: Record<string, number>, listed: string[]): Record<string, number> {
  const missed = Object.entries(seen).flatMap(([app, times]) => (times < 1 && !listed.includes(app) ? [[app, times + 1] as const] : []));
  return Object.fromEntries([...missed, ...listed.map((app) => [app, 0] as const)]);
}

/** Mic settings from older versions. 0.3.x had a switch for the noise, and until 2026-12-19 there was one mic, not a list. */
export function migrateMic(raw: Record<string, any>): Partial<SavedMic> {
  // `monitor` ("Hear yourself") was saved until issue #11; "Test mic" now always starts off.
  const { suppress, device, deviceName, monitor: _, ...mic } = raw;
  if (suppress !== undefined) mic.strength = suppress ? 1 : 0;
  if (!mic.list && isBroadcast(deviceName) && mic.strength === 0) mic.strength = 1; // set by us for that mic, not by the person
  // Until issue #71 the noise removal had no switch, 0 was off; and the mic EQ had a preamp, the same gain as the mic volume beside it.
  if (mic.denoise === undefined && mic.strength === 0) Object.assign(mic, { denoise: false, strength: 1 });
  if (mic.eq?.preampDb) {
    mic.volumeDb = Math.round(Math.min(12, Math.max(-12, (mic.volumeDb ?? 0) + mic.eq.preampDb)) * 10) / 10;
    mic.eq = { ...mic.eq, preampDb: 0 };
  }
  if (mic.list) return mic;
  return { ...mic, list: device ? [{ id: device, name: deviceName ?? "" }] : [] };
}

/**
 * Until issue #4 the balance set Game against Media or Chat, as `balanceWith` said. Now it is always Chat:
 * a balance that was meant for Media would quietly turn Chat down, so it goes back to the middle. Runs on
 * every load, since `migrate` returns early for settings of the current shape.
 */
export function dropBalanceWith<T extends Record<string, any>>(raw: T): Omit<T, "balanceWith"> {
  const { balanceWith, ...rest } = raw;
  return balanceWith === "media" ? { ...rest, balance: 0 } : rest;
}

/** Built in until issue #18: they were tuned for one headset, and the app is meant to suit any. */
const RETIRED = ["PSense Game", "PSense Media"];

/**
 * Settings that use a retired preset, as when a preset of one's own is deleted: a channel keeps its curve
 * as an unsaved "(edited)" one, and the rules that load it go. A preset of one's own with the same name is
 * left alone, rules and all. Runs on every load; a second run changes nothing.
 */
export function dropRetired<T extends Record<string, any>>(raw: T): T {
  const gone = RETIRED.filter((name) => !(raw.library ?? []).some((n: NamedPreset) => n.name === name));
  if (!gone.length) return raw;
  const unsave = <S extends { presetName: string }>(s: S): S => (gone.includes(s.presetName) ? { ...s, presetName: `${s.presetName} (edited)` } : s);
  const drop = (outputs: SavedOutput[] | undefined) => outputs && gone.reduce(dropRules, outputs);
  const out: Record<string, any> = { ...raw };
  if (raw.channels) out.channels = Object.fromEntries(Object.entries(raw.channels as Record<string, SavedChannel>).map(([key, c]) => [key, unsave(c)]));
  // `preset` stays: it is compared with the channel's name without "(edited)".
  if (raw.held) out.held = Object.fromEntries(Object.entries(raw.held as Record<string, Hold[]>).map(([key, stack]) => [key, stack.map((h) => ({ ...h, before: unsave(h.before) }))]));
  if (raw.outputs) out.outputs = drop(raw.outputs);
  if (raw.removed) out.removed = drop(raw.removed);
  if (raw.appPresets) out.appPresets = Object.fromEntries(Object.entries(raw.appPresets as Record<string, string>).filter(([, name]) => !gone.includes(name)));
  return out as T;
}

/** Copies unreadable settings to a key of their own. An earlier copy is never replaced, and loading twice makes one copy. */
function setAside(key: string): Unreadable {
  try {
    const raw = localStorage.getItem(key)!;
    let copy = `${key}.unreadable`;
    for (let i = 2; ![null, raw].includes(localStorage.getItem(copy)); i++) copy = `${key}.unreadable.${i}`;
    localStorage.setItem(copy, raw);
    return { key: copy, copied: true };
  } catch {
    return { key, copied: false }; // storage is full
  }
}

/** Stored settings of any version, as they are now. */
function current(stored: Record<string, any>): Saved {
  const raw = dropRetired(dropBalanceWith(migrate(stored)));
  const mic = { ...EMPTY.mic, ...migrateMic(raw.mic ?? {}) };
  // Before issue #82 there was only the 20 % level, and a list of names.
  if (Array.isArray(raw.lowTold)) raw.lowTold = Object.fromEntries(raw.lowTold.map((name) => [name, 20]));
  return loadCompressors({ ...EMPTY, ...raw, mic, channels: nameCustomFlat(raw.channels ?? {}), library: ownNames(raw.library ?? []) });
}

/** What belongs to this PC and is neither exported nor replaced by an import: a cable picked by hand, whether audio runs, the agent's way in, whose token is a secret, whether it may look for new versions online, and where unreadable settings were put. */
const PER_PC = ["source", "running", "agent", "agentToken", "updates", "unreadable"] as const;

/** All settings as the text of a file (issue #60). */
export function exportSettings(saved: Saved): string {
  const settings: Partial<Saved> = { ...saved };
  for (const key of PER_PC) delete settings[key];
  return JSON.stringify({ app: "EarShotMixer", settings }, null, 2);
}

/** Whether a value has the fields and types of the example. An array's one item is the example for each of its items; null stands for a text or null. */
const isLike = (value: any, example: any): boolean =>
  example === null ? value === null || typeof value === "string"
  : Array.isArray(example) ? Array.isArray(value) && value.every((v) => !example.length || isLike(v, example[0]))
  : typeof example === "object" ? !!value && typeof value === "object" && !Array.isArray(value) && Object.entries(example).every(([key, e]) => isLike(value[key], e))
  : typeof value === typeof example;

/** The settings in an exported file. Throws when it is something else, or damaged: what gets past here is loaded at every start. */
export function importSettings(text: string): Saved {
  const file = JSON.parse(text);
  if (file?.app !== "EarShotMixer" || !isLike(file.settings, {})) throw new Error("not a settings file");
  const next = current(file.settings);
  const preset = { preampDb: 0, bands: [{ kind: "", fc: 0, gainDb: 0, q: 0 }] };
  const named = { name: "", preset };
  const device = { id: "", name: "" };
  const all = (values: object, example: unknown) => isLike(Object.values(values).filter((v) => v != null), [example]);
  const devices = [...next.outputs, ...next.removed];
  const fine =
    isLike(next, { ...EMPTY, outputs: [device], removed: [device], library: [named], screen: {}, mic: { ...EMPTY.mic, list: [device], eq: preset } }) &&
    all(devices.map((d) => d.correction), named) &&
    all(devices.map((d) => d.presets), {}) &&
    all(devices.map((d) => d.earTest), { date: "", points: [{}] }) &&
    all(next.channels, { ...DEFAULT_CHANNEL, preset }) &&
    all(Object.values(next.channels).map((c) => c.compressor), DEFAULT_COMPRESSOR) &&
    all(next.held, [{ app: "", preset: "", before: { presetName: "", preset } }]) &&
    all(next.batteryAlerts, [0]) &&
    all(next.lowTold, 0) &&
    all(next.assignments, "") &&
    all(next.appPresets, "");
  if (!fine) throw new Error("damaged settings");
  return next;
}

/** Imported settings with what belongs to this PC left as it is. Devices get this PC's ids by name (`adoptRenamed`). */
export const onThisPc = (next: Saved, now: Saved): Saved => ({ ...next, ...Object.fromEntries(PER_PC.map((key) => [key, now[key]])) });

/** What settings hold, for the question before an import. */
export function settingsSummary(s: Saved): string {
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  const rules = new Set([...Object.keys(s.assignments), ...Object.keys(s.appPresets)]).size;
  const corrections = [...s.outputs, ...s.removed].filter((o) => o.correction).length;
  return `${count(s.library.length, "preset")}, ${count(corrections, "headphone correction")}, ${count(rules, "app rule")}, ${count(s.outputs.length, "output")} and ${count(s.mic.list.length, "mic")}.`;
}

export function localSettings(key = "freeseries"): SettingsStore {
  let readOnly = false;
  return {
    load() {
      try {
        const stored = JSON.parse(localStorage.getItem(key) ?? "{}");
        if (typeof stored !== "object" || Array.isArray(stored)) throw new Error("not settings");
        return current(stored);
      } catch {
        // Unreadable settings start fresh rather than block the app, but the first save must not be the end of them.
        const unreadable = setAside(key);
        readOnly = !unreadable.copied;
        return { ...EMPTY, unreadable };
      }
    },
    save: (saved) => {
      if (!readOnly) localStorage.setItem(key, JSON.stringify(saved));
      return !readOnly;
    },
    text: (unreadable) => localStorage.getItem(unreadable.key) ?? "",
  };
}
