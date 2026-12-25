import type { Device } from "./api";

// EarShotMixer only works through a virtual device apps can play into: the FxSound driver it
// installs. Found by name so nobody has to pick it.
const VIRTUAL = /fxsound/i;

/** Something apps play into, not something you can listen on. */
export const isVirtualDevice = (device: Device): boolean => VIRTUAL.test(device.name);

/** An end of VB-CABLE, the virtual microphone, under VB-Audio's name ("CABLE Input") or ours ("EarShotMixer Mic"). */
export const isCable = (device: Device): boolean => /vb-audio virtual cable/i.test(device.name);

/** The end the cleaned-up mic goes into (Mic page). Not an output to listen on, not a channel. Its 16-channel twin is hidden by setup. */
export const isCableInput = (device: Device): boolean => isCable(device) && !/16ch/i.test(device.name);

/** Still under VB-Audio's names, or FreeSeries's: setup hasn't named the cable yet. */
export const isCableUnnamed = (device: Device): boolean => /^(cable|freeseries) /i.test(device.name);

/** Ours by name: "EarShotMixer Media (...)", or "FreeSeries Media (...)" until the app renames it (issue #21). */
const OURS = "(?:earshotmixer|freeseries)";
export const isOurName = (name: string): boolean => new RegExp(`^${OURS} `, "i").test(name);
/** Named when the app was FreeSeries: the app renames it. */
export const isOldName = (name: string): boolean => /^freeseries /i.test(name);

/**
 * Instances of our driver back under Windows' default name ("Speakers (FxSound ...)") while another one
 * still has ours: a reboot has been seen to reset some of them. Only then, so a lone FxSound device nobody named is left alone.
 */
export const lostNames = (devices: Device[]): Device[] =>
  devices.some((d) => isVirtualDevice(d) && isOurName(d.name)) ? devices.filter((d) => isVirtualDevice(d) && !isOurName(d.name)) : [];

// With more than one instance of the driver installed (channels), the main one is the endpoint
// setup named plain "EarShotMixer"; "EarShotMixer Media" and the like are not what apps play into by default.
const MAIN = new RegExp(`^${OURS} \\(`, "i");

export const findVirtualDevice = (devices: Device[]): Device | undefined =>
  devices.find((d) => MAIN.test(d.name)) ?? devices.find((d) => VIRTUAL.test(d.name) && !isOurName(d.name));

const MARKS = /\s*(?:\((?:R|TM|C)\)|[®™©])/gi;
const VENDOR = /^(?:logitech|logi|steelseries|razer|corsair|hyperx|sennheiser|epos|jabra|sony|bose|jbl|asus|turtle beach|astro|elgato)\s+/i;
/** What is left says nothing about the model: "Wireless Headset", "USB Audio". */
const NO_MODEL = /^(?:(?:wireless|bluetooth|gaming|stereo|usb|digital|audio|sound|device|headset|headphones?|earphones?|earbuds|speakers?|microphone|mic|webcam|dongle|receiver)\s*)*$/i;

const shorten = (name: string): string => {
  const [, before, inside] = name.match(/^(.*?) ?\((?:\d+- )?(.+)\)$/) ?? [];
  const own = (!inside ? name : before && /high definition audio|display audio/i.test(inside) ? before : inside).replace(MARKS, "");
  const model = own.replace(VENDOR, "").replace(/\s+gaming headset$/i, "");
  return NO_MODEL.test(model) ? own : model;
};

/**
 * "Headset Earphone (Logitech G535 Gaming Headset)" -> "G535": the bracketed part tells devices apart, and in it the
 * model. Except over HDMI and DisplayPort, where it is the graphics driver and the part before it is the monitor.
 * `among`: the devices listed with it; when two would read the same, both keep their Windows name.
 * For showing only: match and search with the full name, and give it in the tooltip.
 */
export const shortName = (name: string, among: { name: string }[] = []): string => {
  const short = shorten(name);
  return among.some((d) => d.name !== name && shorten(d.name) === short) ? name.replace(MARKS, "") : short;
};

/**
 * "Headset Earphone (3- Logitech G535 Gaming Headset)" -> "Logitech G535 Gaming Headset": what a headset's output and
 * its microphone have in common. Whole, unlike `shortName`, because it is looked for in other full names.
 */
export const hardwareName = (name: string): string => name.match(/\((?:\d+- )?(.+)\)$/)?.[1] ?? name;

/** NVIDIA Broadcast has already removed the noise: RNNoise on top only adds its own artefacts. */
export const isBroadcast = (name: string | undefined): boolean => !!name?.includes("NVIDIA Broadcast");

/**
 * The microphone to use: the pinned one, then the list in order, the first that is there. `away`: the
 * model of a headset that is switched off, whose mic Windows lists all the same. With none there it is
 * the preferred one, which the mic path keeps trying and reports on.
 */
export function pickMic(mic: { list: { id: string; name: string }[]; chosen: string | null; autoSwitch: boolean }, listed: Device[], away: string | null): string | null {
  const ordered = [...mic.list.filter((m) => m.id === mic.chosen), ...mic.list.filter((m) => m.id !== mic.chosen)];
  const here = (id: string) => listed.some((d) => d.id === id && !(away && d.name.includes(away)));
  return ((mic.autoSwitch && ordered.find((m) => here(m.id))) || ordered[0])?.id ?? null;
}

export interface VirtualChannel {
  /** Stable key settings are stored under: "main", "media", "chat". */
  key: string;
  /** What the user calls it. The main device is where games go. */
  label: string;
  device: Device;
}

/** The channels a user can add, in the order they are shown. Either can come first. */
export type ExtraChannel = "media" | "chat";
export const EXTRA_CHANNELS: { key: ExtraChannel; label: string }[] = [{ key: "media", label: "Media" }, { key: "chat", label: "Chat" }];

/**
 * The balance answers one question: more of the people, or more of everything else? Chat on one side,
 * Game (with Media when it exists) on the other, and only while there is a Chat channel. -1 to +1: towards
 * +1 Game and Media get quieter, towards -1 Chat does; nothing is ever turned up. These are the one place
 * the volume, the Mixer, the channels' footers and the headset's display take it from.
 */
export const hasBalance = (keys: string[]) => keys.includes("chat");

/** What the left side is called: "Game + Media", or "Game" without Media. */
export const balanceLeft = (keys: string[]) => (keys.includes("media") ? "Game + Media" : "Game");

/** How far the balance pulls a channel's fader down, 0 to 1 (its position is multiplied by 1 minus this). */
export function balancePull(keys: string[], balance: number, key: string): number {
  if (!hasBalance(keys)) return 0;
  if (key === "chat") return Math.max(0, -balance);
  return key === "main" || key === "media" ? Math.max(0, balance) : 0;
}

/** The pull in dB, gains being the square of the fader: 40 log10(1 - pull). -Infinity is silent. */
export const pullDb = (pull: number) => 40 * Math.log10(1 - Math.min(1, pull));

/** What a pull does to one side, in words. */
export const pullWords = (pull: number) => (pull <= 0 ? "Normal" : pull >= 1 ? "Silent" : `${Math.round(-pullDb(pull))} dB quieter`);

/** The balance in one sentence, for the slider's screen reader text, rounded to whole dB. */
export function balanceWords(keys: string[], balance: number): string {
  if (!hasBalance(keys) || balance === 0) return "Nothing is turned down";
  const chat = balance < 0;
  const who = chat ? "Chat is" : keys.includes("media") ? "Game and Media are" : "Game is";
  const pull = Math.abs(balance);
  return `${who} ${pull >= 1 ? "silent" : pullWords(pull)}`;
}

/** The channels that exist on this PC: one per EarShotMixer virtual device, Game, Media, Chat, then any other. */
export function virtualChannels(devices: Device[]): VirtualChannel[] {
  const rank = (key: string) => ["media", "chat"].indexOf(key) >>> 0; // unknown ones last
  const main = findVirtualDevice(devices);
  if (!main) return [];
  const extras = devices
    .filter((d) => d.id !== main.id && isVirtualDevice(d))
    .map((device) => {
      const label = device.name.match(new RegExp(`^${OURS} (\\w+) \\(`, "i"))?.[1];
      return { key: label?.toLowerCase() ?? device.id, label: label ?? shortName(device.name), device };
    })
    .sort((a, b) => rank(a.key) - rank(b.key)); // Windows lists them in no useful order
  return [{ key: "main", label: extras.length ? "Game" : "Everything", device: main }, ...extras];
}

/**
 * A saved output whose id Windows no longer lists, while a device of the same name is listed and
 * not saved yet, is that device under a new id: an HDMI or DisplayPort monitor gets a fresh endpoint
 * every time the GPU re-detects it. Returns the same array when nothing moved.
 */
/** The same device under Windows' re-detection counter: "Microphone (7- Arctis ...)" and "Microphone (8- Arctis ...)". */
export const sameDevice = (a: string, b: string): boolean => a.replace(/\(\d+- /, "(") === b.replace(/\(\d+- /, "(");

/** A saved device is online when Windows lists it, unless it is the headset's mic or output while the headset is off (Windows still lists those). */
export function deviceOnline(item: { id: string }, devices: { id: string; name: string }[], headsetAway: string | null): boolean {
  const here = devices.find((d) => d.id === item.id);
  return !!here && !(headsetAway && here.name.includes(headsetAway));
}

export function adoptRenamed<T extends { id: string; name: string }>(outputs: T[], devices: Device[]): T[] {
  const saved = new Set(outputs.map((o) => o.id));
  let moved = false;
  const next = outputs.map((o) => {
    if (saved.has(o.id) && devices.some((d) => d.id === o.id)) return o;
    const same = devices.find((d) => sameDevice(d.name, o.name) && !saved.has(d.id) && !isVirtualDevice(d));
    if (!same) return o;
    moved = true;
    saved.add(same.id);
    return { ...o, id: same.id, name: same.name };
  });
  return moved ? next : outputs;
}

/**
 * The channel an app plays into although it sits in another one (`own`): it picked that device in its
 * own settings, which beats the pin. Only our channels count, because a recorder listening to real
 * speakers looks the same to Windows as an app playing into them.
 */
export function straysInto<C extends { deviceId: string }>(name: string, apps: { name: string; playing: string[] }[], channels: C[], own: C): C | undefined {
  const on = new Set(apps.filter((a) => a.name === name).flatMap((a) => a.playing));
  return on.has(own.deviceId) ? undefined : channels.find((c) => on.has(c.deviceId));
}
