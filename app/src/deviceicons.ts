// An icon per output and microphone, picked in Devices and Mic and shown in the sidebar, where one
// click switches to that device. Line art on a 16 x 16 grid, drawn with the stroke (styles.css).

export type DeviceIcon = "headset" | "headphones" | "earbuds" | "speaker" | "speakers" | "soundbar" | "monitor" | "laptop" | "deskmic" | "studiomic" | "webcam" | "interface";

export const DEVICE_ICONS: { key: DeviceIcon; name: string; d: string }[] = [
  { key: "headset", name: "Headset", d: "M2.5 9.5V8a5.5 5.5 0 0 1 11 0v4a2 2 0 0 1-2 2H8.5M2.5 8.5h2v4h-2zM11.5 8.5h2v4h-2z" },
  { key: "headphones", name: "Headphones", d: "M2.5 11V8a5.5 5.5 0 0 1 11 0v3M2.5 9.5h2v4h-2zM11.5 9.5h2v4h-2z" },
  { key: "earbuds", name: "Earbuds", d: "M6.5 4.5a2.2 2.2 0 1 0-2.7 2.1V13.5h1.7V6.5a2.2 2.2 0 0 0 1-2zM9.5 4.5a2.2 2.2 0 1 1 2.7 2.1V13.5h-1.7V6.5a2.2 2.2 0 0 1-1-2z" },
  { key: "speaker", name: "Speaker", d: "M3.8 1.5h8.4v13H3.8zM8 4.3h.01M8 7a2.7 2.7 0 1 0 0 5.4A2.7 2.7 0 0 0 8 7z" },
  { key: "speakers", name: "Two speakers", d: "M1.5 3h5v10h-5zM9.5 3h5v10h-5zM4 5.4h.01M12 5.4h.01M4 7.8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM12 7.8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z" },
  { key: "soundbar", name: "Soundbar", d: "M1 6h14v4H1zM3.5 8h.01M6 8h4M12.5 8h.01M3.5 10v2M12.5 10v2" },
  { key: "monitor", name: "Monitor or TV", d: "M1.5 2.5h13v8.5h-13zM8 11v2.5M5 13.5h6" },
  { key: "laptop", name: "Laptop", d: "M3 3.5h10V10H3zM1.2 12.5h13.6" },
  { key: "deskmic", name: "Desk mic", d: "M8 1.5a2 2 0 0 0-2 2v3a2 2 0 0 0 4 0v-3a2 2 0 0 0-2-2zM3.8 6.3a4.2 4.2 0 0 0 8.4 0M8 10.5V14M5.5 14h5" },
  { key: "studiomic", name: "Mic on an arm", d: "M9 3h4.5v5.2a2.25 2.25 0 0 1-4.5 0zM9 6h4.5M9 4.5 3.2 2v12M1.2 14h4" },
  { key: "webcam", name: "Webcam", d: "M8 1.8a4.6 4.6 0 1 0 0 9.2 4.6 4.6 0 0 0 0-9.2zM8 4.9a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM8 11v2.7M4.5 13.7h7" },
  { key: "interface", name: "Audio interface", d: "M1.5 4.5h13v7h-13zM5 6.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zM9.3 8h.01M12 8h.01" },
];

const GUESSES: [string[], DeviceIcon][] = [
  [["webcam", "camera", "brio", "facecam"], "webcam"],
  [["airpods", "buds", "earbuds"], "earbuds"],
  [["headset", "arctis", "hands-free"], "headset"],
  [["headphone", "earphone", "sluchátka"], "headphones"],
  [["soundbar"], "soundbar"],
  [["nvidia", "display audio", "hdmi", "displayport"], "monitor"],
  [["focusrite", "scarlett", "audio interface"], "interface"],
];

export type DeviceKind = "output" | "mic";

/** A guess from the whole Windows name (not `shortName`: "Headphones (…)" is in the part it drops). The first match wins. */
export function guessIcon(name: string, kind: DeviceKind): DeviceIcon {
  const lower = name.toLowerCase();
  return GUESSES.find(([words]) => words.some((w) => lower.includes(w)))?.[1] ?? (kind === "output" ? "speakers" : "deskmic");
}

const isIcon = (v: unknown): v is DeviceIcon => DEVICE_ICONS.some((i) => i.key === v);

/** The icon picked, or the guess when none was (or the saved one is unknown). The guess is never saved. */
export const iconOf = (device: { name: string; icon?: unknown }, kind: DeviceKind): DeviceIcon => (isIcon(device.icon) ? device.icon : guessIcon(device.name, kind));

/** How many labels of these widths fit on one line of `room` px, 12 px apart, with 28 px kept for a "+N" when not all do. At least one. */
export function fitLabels(widths: number[], room: number): number {
  const upTo = (n: number) => widths.slice(0, n).reduce((sum, w) => sum + w, 0) + 12 * (n - 1);
  if (upTo(widths.length) <= room) return widths.length;
  let fit = widths.length - 1;
  while (fit > 1 && upTo(fit) + 28 > room) fit--;
  return Math.max(1, fit);
}

/** The path of an icon. */
export const iconPath = (icon: DeviceIcon) => DEVICE_ICONS.find((i) => i.key === icon)!.d;

/**
 * What a row of icons shows, in the saved order (not pinned-first, or the buttons would jump after
 * each click). Up to `fit` are all there; from there on, the first `keep` and a "+N", with the one in use in
 * place of the last when it isn't among them, so it is always on show. The sidebar has room for four, or
 * three and the "+N"; the quick controls show two.
 */
export function railItems<T extends { id: string }>(items: T[], active: string | null | undefined, fit = 4, keep = 3): { shown: T[]; more: number } {
  if (items.length <= fit) return { shown: items, more: 0 };
  const shown = items.slice(0, keep);
  const current = items.find((i) => i.id === active);
  if (current && !shown.includes(current)) shown[keep - 1] = current;
  return { shown, more: items.length - keep };
}
