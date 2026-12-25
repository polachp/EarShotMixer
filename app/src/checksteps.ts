// The guided check of a headset EarShotMixer has no table for: its steps, and what is said about the
// result. The listening and the learning are in learned.rs; the page is HeadsetCheck.tsx.

import type { CheckEvent, CheckFindings, LearnedHeadset } from "./api";

export interface CheckStep {
  /** As learned.rs knows it. */
  id: string;
  title: string;
  hint: string;
  /** The button that says it is done. None: there is nothing to do. */
  done?: string;
  seconds: number;
}

export const CHECK_STEPS: CheckStep[] = [
  { id: "normal", title: "Leave it on", hint: "Don't touch the headset yet. This shows what it does by itself.", seconds: 10 },
  { id: "off1", title: "Switch the headset off", hint: "Press the button when its light goes out. Leave it off until the next step.", done: "It is off", seconds: 20 },
  { id: "on1", title: "Switch it on", hint: "Press the button when it is connected again.", done: "It is on", seconds: 20 },
  { id: "off2", title: "Switch it off again", hint: "The same once more: only what happens both times counts.", done: "It is off", seconds: 20 },
  { id: "on2", title: "Switch it on again", hint: "Press the button when it is connected again.", done: "It is on", seconds: 20 },
  { id: "in1", title: "Plug the charger in", hint: "Leave the headset on if it lets you. Some switch themselves off on the cable.", done: "It is plugged in", seconds: 20 },
  { id: "out1", title: "Unplug the charger", hint: "Press the button when the cable is out.", done: "It is unplugged", seconds: 20 },
  { id: "in2", title: "Plug it in again", hint: "The same once more: only what happens both times counts.", done: "It is plugged in", seconds: 20 },
  { id: "out2", title: "Unplug it again", hint: "Then the check is done.", done: "It is unplugged", seconds: 20 },
];

/** After the button there is still something to hear: a headset can take seconds to connect. */
export const LISTEN_ON = 8;
export const GET_READY = 5;

export function eventWords(e: CheckEvent): string {
  if (e.kind === "message") return "The receiver sent a new message";
  if (e.kind === "listed") return e.listed ? "Windows lists the headset again" : "Windows stopped listing the headset";
  return e.silent ? "The microphone went completely silent" : "The microphone gives a signal again";
}

/** One thing a headset may tell. Each is looked for, and used, on its own. */
export interface CheckResult {
  title: string;
  state: "Detected" | "Not detected" | "Skipped";
  detail: string;
  /** What EarShotMixer does with it. Only for what was detected. */
  gives?: string;
}

/** What the check can and can't say. Nothing here may sound surer than what was seen. */
export function checkResults(f: CheckFindings): CheckResult[] {
  const { receiver, steps, levels } = f.recording;
  const said = steps.some((s) => s.events.some((e) => e.kind === "message"));
  const flood = steps.some((s) => s.overflow) ? "Its receiver talks without a pause. That was too much to find a sign in." : null;
  const deaf = receiver.length ? null : "It has no USB receiver EarShotMixer can listen to.";
  const listing = steps.some((s) => s.events.some((e) => e.kind === "listed")) ? "Windows dropped it from its device list, but not every time it was off" : "Windows kept listing it while it was off";
  const found = (title: string, detail: string, gives: string): CheckResult => ({ title, state: "Detected", detail, gives });
  const missing = (title: string, detail: string): CheckResult => ({ title, state: "Not detected", detail });
  const power = "Switched off and on";
  const move = "Sound and mic move to your next device when it is off, and back when it is on.";
  return [
    f.windowsFollows
      ? found(power, "Windows drops it from its device list while it is off.", `${move} This already works, there is nothing to turn on.`)
      : f.rule?.power
        ? found(power, "The receiver sent the same message both times you switched it off, and said when it was back.", move)
        : missing(
            power,
            f.micFollows
              ? "Only the microphone went silent both times. A muted microphone looks the same, so this isn't used."
              : deaf
                ? `${deaf} ${listing}.`
                : (flood ?? (said ? "The receiver sent messages, but none that fit every time you switched it off and on." : `The receiver sent nothing by itself. ${listing}.`)),
          ),
    f.rule?.charging
      ? found("Charging", "The receiver said so both times the charger went in and out.", "A charging mark by the headset's name.")
      : !steps.some((s) => s.id === "out2") // skipping ends the check before it
        ? { title: "Charging", state: "Skipped", detail: "You skipped the charger." }
        : missing("Charging", deaf ?? flood ?? "The receiver sent nothing that fit the charger both times it went in and out."),
    f.rule?.battery
      ? found("Battery level", "The receiver sends it in a field meant for that.", "The level by the headset's name, and one notification at 20 %.")
      : missing(
          "Battery level",
          deaf ?? (levels.length ? "The receiver has a field for it, but sent nothing in it during the check." : "The receiver has no standard field for it. It may give the level only when asked, and EarShotMixer doesn't send commands it doesn't know."),
        ),
  ];
}

export const LOW_BATTERY = 0.2;

/**
 * Which learned headsets to warn about now, and the ones that have been warned about. Once per
 * discharge: a level that wavers around 20 % says nothing new until the headset has been charged.
 */
export function lowBattery(told: string[], heard: LearnedHeadset[]): { told: string[]; tell: LearnedHeadset[] } {
  const charged = (h: LearnedHeadset) => h.charging === true || (h.battery !== null && h.battery > LOW_BATTERY + 0.1);
  const still = told.filter((name) => !heard.some((h) => h.name === name && charged(h)));
  const tell = heard.filter((h) => h.battery !== null && h.battery <= LOW_BATTERY && !h.charging && !still.includes(h.name));
  return { told: [...still, ...tell.map((h) => h.name)], tell };
}

const hex = (n: number, digits: number) => n.toString(16).padStart(digits, "0");
/** Without the zeros at the end, which only fill the message up. */
export function messageHex(bytes: number[]): string {
  let end = bytes.length;
  while (end > 1 && bytes[end - 1] === 0) end--;
  return bytes.slice(0, end).map((b) => hex(b, 2)).join(" ") + (end < bytes.length ? ` (then zeros, ${bytes.length} bytes)` : "");
}

/** GitHub takes 65,536 characters in an issue. */
const MOST_LINES = 60;

/** The report, as the person reads it before sending it anywhere. */
export function checkReport(name: string, version: string, f: CheckFindings): string {
  const { receiver, mic, steps } = f.recording;
  const row = (label: string, text: string) => `${label.padEnd(14)}${text}`;
  const usb = receiver[0]?.from.match(/^vid_(....)&pid_(....)/);
  const part = (from: string) => from.replace(/^vid_....&pid_....&?/, "") || "-";
  const lines = [
    row("Headset", name),
    row("EarShotMixer", version),
    row("USB", usb ? `vendor ${usb[1]}, product ${usb[2]}` : "no receiver to listen to"),
    ...receiver.map((c) => row("Interface", `${part(c.from)}, usage page ${hex(c.usagePage, 4)}, usage ${hex(c.usage, 4)}`)),
    row("Windows", f.windowsFollows ? "not listed while off" : "no clear sign"),
    row("Microphone", !mic ? "not measured" : f.micFollows ? "silent while off" : "no clear sign"),
    row("On and off", f.rule?.power ? `off ${messageHex(f.rule.power.off.bytes)}, on ${messageHex(f.rule.power.on.bytes)}...` : "not learned"),
    row("Charging", f.rule?.charging ? `${messageHex(f.rule.charging.kind.bytes)}..., byte ${f.rule.charging.at} is ${hex(f.rule.charging.value, 2)}` : "not learned"),
    row("Battery", f.rule?.battery ? `byte ${f.rule.battery.at}, ${f.rule.battery.min} to ${f.rule.battery.max}` : f.recording.levels.length ? "declared, not sent" : "not declared"),
  ];
  for (const s of steps) {
    lines.push("", `${s.id}${s.pressed === null ? "" : `, pressed at ${s.pressed.toFixed(1)} s`}${s.overflow ? ", cut short: too many messages" : ""}`);
    if (!s.events.length) lines.push("  nothing");
    for (const e of s.events.slice(0, MOST_LINES)) {
      const what = e.kind === "message" ? `${part(e.from)}  ${messageHex(e.bytes)}${e.times > 1 ? `  x${e.times}` : ""}` : eventWords(e);
      lines.push(`${e.at.toFixed(1).padStart(6)} s  ${what}`);
    }
    if (s.events.length > MOST_LINES) lines.push(`  and ${s.events.length - MOST_LINES} more`);
  }
  return lines.join("\n");
}
