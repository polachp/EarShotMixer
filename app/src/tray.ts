// What the quick controls (Quick.tsx) show: the same state as the pages, for when the window is away. A click there
// comes back as an id that `trayPick` reads.
import type { RailDevice } from "./views";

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
  /** null when there is no cable or no microphone picked: nothing to switch on. */
  micOn: boolean | null;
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
