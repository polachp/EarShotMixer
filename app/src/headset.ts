// What a headset's battery looks like in the UI: the same mark in the sidebar, the device rows, the Mixer and the quick
// controls, for a headset with a table and for one the guided check learned to read.
import type { LearnedHeadset } from "./api";

/** At or below this the battery is low: the chip turns amber, whatever Windows notifies at. */
const LOW_PERCENT = 20;

/** The levels Windows can notify at, highest first, and what the notification is called. */
export const ALERT_LEVELS = [
  { percent: 20, title: "Headset battery is low" },
  { percent: 10, title: "Headset battery is very low" },
  { percent: 5, title: "Headset battery is almost empty" },
];
/** The levels picked per headset, by its `name`. Missing: this one. */
export type BatteryAlerts = Record<string, number[]>;
export const DEFAULT_ALERTS = [20];

/** At which readings the levels really warn, for a headset that tells its battery in `steps` equal steps. */
export function alertSteps(steps: number): string {
  const readings = Array.from({ length: steps + 1 }, (_, i) => Math.round(((steps - i) / steps) * 100));
  const warnsAt = (percent: number) => readings.find((r) => r <= percent)!;
  const last = readings.slice(readings.findIndex((r) => r <= ALERT_LEVELS[0].percent) - 1);
  const warns = [...new Set(ALERT_LEVELS.map((l) => warnsAt(l.percent)))].map((reading) => {
    const levels = ALERT_LEVELS.map((l) => l.percent).filter((percent) => warnsAt(percent) === reading);
    return `${levels.map((l) => `${l} %`).join(" and ")} ${levels.length > 1 ? "warn together" : "warns"} at ${reading} %`;
  });
  return `This headset reports its battery in steps: ${last.map((r) => `${r} %`).join(", ")}. ${warns.join("; ")}.`;
}

/** `percent` while charging: null for a headset that only knows its voltage, which is the charger's then. */
export type Battery = { kind: "level"; percent: number; low: boolean } | { kind: "charging"; percent: number | null } | { kind: "off" };

/** What Windows calls the headset's output and mic holds this part of the model's name. */
export const inDeviceName = (model: string): string => model.replace(/ Wireless$/, "");

const percentOf = (h: LearnedHeadset) => (h.battery === null ? null : Math.round(h.battery * 100));

/** The battery of the device with this full Windows name. Null: no headset we follow, or it hasn't said. */
export function batteryOf(headsets: LearnedHeadset[], device: string): Battery | null {
  const h = headsets.find((h) => device.includes(h.name));
  if (!h) return null;
  const percent = percentOf(h);
  if (h.online === false) return { kind: "off" };
  if (h.charging) return { kind: "charging", percent };
  return percent === null ? null : { kind: "level", percent, low: percent <= LOW_PERCENT };
}

export const batteryWords = (b: Battery): string => (b.kind === "off" ? "Off" : b.percent === null ? "Charging" : `${b.percent} %`);

/** The same in full, for tooltips and screen readers: there "low" and "charging" are words. */
export const batteryInFull = (b: Battery): string => `${batteryWords(b)}${b.kind === "charging" && b.percent !== null ? ", charging" : ""}${b.kind === "level" && b.low ? ", low" : ""}`;
export const batteryLabel = (device: string, b: Battery | null | undefined): string =>
  !b ? device : b.kind === "off" ? `${device} is switched off` : `${device}, battery: ${batteryInFull(b)}`;

/** Whether the device in use, or the one that would be, is a headset that is switched off. */
export const isOff = (devices: { id: string; battery?: Battery | null }[], current: string | null | undefined): boolean => devices.some((d) => d.id === current && d.battery?.kind === "off");

/** The battery to show beside the device in use: its own, or that of a headset in the same list that is off, which is why something else is in use. */
export function batteryBeside<D extends { id: string; battery?: Battery | null }>(devices: D[], current: string | null | undefined): { device: D; battery: Battery } | null {
  const device = devices.find((d) => d.id === current && d.battery) ?? devices.find((d) => d.battery?.kind === "off");
  return device ? { device, battery: device.battery! } : null;
}

/**
 * Which headsets to warn about now and at which level, and the lowest level each has been warned at. Each level once per
 * discharge, and only the lowest of several passed at once: until the headset was seen charging. Charging while it is off
 * may never be seen, so a battery that is half full again counts too.
 */
export function lowBattery(told: Record<string, number>, headsets: LearnedHeadset[], alerts: BatteryAlerts): { told: Record<string, number>; tell: { headset: LearnedHeadset; title: string }[] } {
  const next = { ...told };
  const tell: { headset: LearnedHeadset; title: string }[] = [];
  for (const h of headsets) {
    if (h.online === false) continue; // one that is off may still give its last level, or 0
    if (h.charging || (h.battery !== null && h.battery >= 0.5)) delete next[h.name];
    const percent = percentOf(h);
    if (percent === null || h.charging) continue;
    const level = [...ALERT_LEVELS].reverse().find((l) => percent <= l.percent && (alerts[h.name] ?? DEFAULT_ALERTS).includes(l.percent));
    if (!level || level.percent >= (next[h.name] ?? Infinity)) continue;
    next[h.name] = level.percent;
    tell.push({ headset: h, title: level.title });
  }
  return { told: next, tell };
}
