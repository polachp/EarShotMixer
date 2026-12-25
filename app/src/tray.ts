// What the quick controls (Quick.tsx) show, and their "More" menu with the rest: the same switches as the pages,
// for when the window is away. A click in either comes back as an id that `trayPick` reads.
import type { RailDevice } from "./views";

/** One entry. `items` makes a submenu, `checked` a check item, a label of "-" a separator. */
export interface TrayItem {
  id: string;
  label: string;
  checked?: boolean;
  items?: TrayItem[];
}

export interface TrayState {
  sounds: string[];
  /** The main channel's preset, "(edited)" and all. */
  sound: string;
  bypass: boolean;
  running: boolean;
}

/** The "More" menu, above Quit. A click comes back as the id; `trayPick` reads it. */
export function trayMenu(s: TrayState): TrayItem[] {
  const items: TrayItem[] = [];
  if (s.sounds.length) items.push({ id: "sounds", label: "Game preset", items: s.sounds.map((n) => ({ id: `sound:${n}`, label: n, checked: n === s.sound.replace(/ \(edited\)$/, "") })) });
  items.push({ id: "bypass", label: "EQ and headphone correction (all channels)", checked: !s.bypass });
  // The same as Stop and Start in Devices: the engine stops, Windows plays by itself, the mic goes on.
  items.push({ id: "running", label: "Sound through EarShotMixer (off: straight to your output)", checked: s.running });
  return items;
}

/** One row of the quick controls: the devices as icons, and the one in use (or that would be). */
export interface QuickRow {
  devices: RailDevice[];
  current: string | null;
  /** "active" marks the current one, "fault" marks it in red. */
  state: "active" | "fault" | "idle";
  /** The state in a word, and what went wrong or which device is missing: for the tooltip. */
  word: string;
  note: string | null;
}

export interface QuickState {
  output: QuickRow;
  mic: QuickRow;
}

/** `chosen` and then the order say which device should be in use; when that one is offline, the row says so. */
export function quickRow(devices: RailDevice[], current: string | null | undefined, chosen: string | null, now: { state: QuickRow["state"]; word: string; error?: string | null }): QuickRow {
  const wanted = devices.find((d) => d.id === chosen) ?? devices[0];
  const missing = now.state === "active" && wanted && wanted.id !== current && !wanted.online ? `${wanted.name} is offline` : null;
  return { devices, current: current ?? null, state: now.state, word: now.word, note: now.error ?? missing };
}

/** "output:wasapi:{...}" is kind "output", value "wasapi:{...}": only the first colon splits. */
export function trayPick(id: string): [kind: string, value: string] {
  const at = id.indexOf(":");
  return at < 0 ? [id, ""] : [id.slice(0, at), id.slice(at + 1)];
}
