import type { HotkeyAction } from "./api";

// The global shortcuts. They work while a game has the keyboard. Ctrl+Shift+F-keys on purpose: Ctrl+Alt is
// AltGr on most European layouts, and plain F-keys belong to the game. The names double as what Rust parses.

export interface Hotkey {
  action: HotkeyAction;
  label: string;
  keys: string;
  /** Its keys can be changed in Settings. */
  custom?: true;
}

const HOTKEYS: Hotkey[] = [
  { action: "next-sound", label: "Next Game preset", keys: "Ctrl+Shift+F10" },
  { action: "previous-sound", label: "Previous Game preset", keys: "Ctrl+Shift+F9" },
  { action: "bypass", label: "EQ on / off", keys: "Ctrl+Shift+F11" },
  { action: "mic", label: "Mic on / off", keys: "Ctrl+Shift+F8", custom: true },
  { action: "quick", label: "Quick controls", keys: "Ctrl+Shift+F7", custom: true },
];

/** Keys the user picked, by action. */
export type HotkeyKeys = Partial<Record<HotkeyAction, string>>;

export const hotkeysWith = (picked: HotkeyKeys): Hotkey[] => HOTKEYS.map((h) => ({ ...h, keys: (h.custom && picked[h.action]) || h.keys }));

/**
 * The shortcut in a key press: Ctrl or Alt with a letter, a digit or an F-key. Null for anything else, which
 * would take a key away from typing or games. `keyCode` and not `code`: it is the key Windows registers, so
 * Z on a Czech keyboard stays Z.
 */
export function shortcutOf(e: { ctrlKey: boolean; altKey: boolean; shiftKey: boolean; keyCode: number }): string | null {
  const k = e.keyCode;
  const key = (k >= 65 && k <= 90) || (k >= 48 && k <= 57) ? String.fromCharCode(k) : k >= 112 && k <= 135 ? `F${k - 111}` : null;
  if (!key || !(e.ctrlKey || e.altKey)) return null;
  return [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", key].filter(Boolean).join("+");
}
