// What a headset's battery looks like in the UI: the same mark in the sidebar, the device rows, the Mixer and the quick
// controls, for a headset with a table and for one the guided check learned to read.
import type { LearnedHeadset } from "./api";

/** At or below this the battery is low: the chip turns amber and Windows shows one notification. */
const LOW_PERCENT = 20;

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
 * Which headsets to warn about now, and the ones that have been warned about. Once per discharge: until the headset was
 * seen charging. Charging while it is off may never be seen, so a battery that is half full again counts too.
 */
export function lowBattery(told: string[], headsets: LearnedHeadset[]): { told: string[]; tell: LearnedHeadset[] } {
  const on = headsets.filter((h) => h.online !== false); // one that is off may still give its last level, or 0
  const charged = (h: LearnedHeadset) => h.charging === true || (h.battery !== null && h.battery >= 0.5);
  const still = told.filter((name) => !on.some((h) => h.name === name && charged(h)));
  const tell = on.filter((h) => h.battery !== null && percentOf(h)! <= LOW_PERCENT && !h.charging && !still.includes(h.name));
  return { told: [...still, ...tell.map((h) => h.name)], tell };
}
