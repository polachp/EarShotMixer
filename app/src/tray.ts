// The tray icon's right-click menu, and what the quick controls (Quick.tsx) show: the same switches as the
// pages, for when the window is away. A click in either comes back as an id that `trayPick` reads.
import type { RailDevice } from "./views";

/** One entry. `items` makes a submenu, `checked` a check item, a label of "-" a separator. */
export interface TrayItem {
  id: string;
  label: string;
  checked?: boolean;
  items?: TrayItem[];
}

export interface TrayState {
  outputs: { id: string; name: string }[];
  /** The output in use, or the one that would be. */
  listening?: string;
  sounds: string[];
  /** The main channel's preset, "(edited)" and all. */
  sound: string;
  bypass: boolean;
  running: boolean;
  /** The mics to choose from, in order, and the one in use. */
  mics: { id: string; name: string }[];
  micInUse?: string | null;
  /** null when there is no cable or no microphone picked: nothing to switch on. */
  micOn: boolean | null;
}

/** The items between Open and Quit. A click comes back as the id; `trayPick` reads it. */
export function trayMenu(s: TrayState): TrayItem[] {
  const items: TrayItem[] = [];
  if (s.outputs.length) items.push({ id: "outputs", label: "Play on", items: s.outputs.map((o) => ({ id: `output:${o.id}`, label: o.name, checked: o.id === s.listening })) });
  if (s.sounds.length) items.push({ id: "sounds", label: "Game preset", items: s.sounds.map((n) => ({ id: `sound:${n}`, label: n, checked: n === s.sound.replace(/ \(edited\)$/, "") })) });
  items.push({ id: "bypass", label: "EQ on", checked: !s.bypass });
  if (s.micOn !== null && s.mics.length > 1) items.push({ id: "mics", label: "Talk into", items: s.mics.map((m) => ({ id: `usemic:${m.id}`, label: m.name, checked: m.id === s.micInUse })) });
  if (s.micOn !== null) items.push({ id: "mic", label: "Mic on", checked: s.micOn });
  items.push({ id: "running", label: "Audio processing", checked: s.running });
  return items;
}

/** One half of the quick controls: the devices as tiles, and the one in use (or that would be) by name. */
export interface QuickRow {
  devices: RailDevice[];
  current: string | null;
  name: string;
  /** "active" marks the current tile; "fault" says `word` in red. */
  state: "active" | "fault" | "idle";
  word: string;
  /** What went wrong, or which device is missing. */
  note: string | null;
  /** Picked by hand, ahead of the order. */
  pinned: boolean;
}

export interface QuickState {
  output: QuickRow;
  mic: QuickRow;
  /** As in TrayState: null when there is nothing to switch on. */
  micOn: boolean | null;
}

/** `chosen` and then the order say which device should be in use; when that one is offline, the row says so. */
export function quickRow(devices: RailDevice[], current: string | null | undefined, chosen: string | null, now: { state: QuickRow["state"]; word: string; error?: string | null }): QuickRow {
  const device = devices.find((d) => d.id === current);
  if (!device) return { devices, current: null, name: "Not set up", state: "idle", word: "", note: null, pinned: false };
  const pin = devices.find((d) => d.id === chosen);
  const wanted = pin ?? devices[0];
  const missing = now.state === "active" && wanted !== device && !wanted.online ? `${wanted.name} is offline` : null;
  return { devices, current: device.id, name: device.name, state: now.state, word: now.word, note: now.error ?? missing, pinned: !!pin && devices.length > 1 };
}

/** "output:wasapi:{...}" is kind "output", value "wasapi:{...}": only the first colon splits. */
export function trayPick(id: string): [kind: string, value: string] {
  const at = id.indexOf(":");
  return at < 0 ? [id, ""] : [id.slice(0, at), id.slice(at + 1)];
}
