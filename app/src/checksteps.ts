// The guided check of a headset EarShotMixer has no table for: its steps, and what is said about the
// result. The listening and the learning are in learned.rs; the page is HeadsetCheck.tsx.

import type { CheckEvent, CheckFindings } from "./api";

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
  { id: "chargerIn", title: "Plug the charger in", hint: "Leave the headset on if it lets you. Some switch themselves off on the cable.", done: "It is plugged in", seconds: 20 },
  { id: "chargerOut", title: "Unplug the charger", hint: "Then the check is done.", done: "It is unplugged", seconds: 20 },
];

/** After the button there is still something to hear: a headset can take seconds to connect. */
export const LISTEN_ON = 8;
export const GET_READY = 5;

export function eventWords(e: CheckEvent): string {
  if (e.kind === "message") return "The receiver sent a new message";
  if (e.kind === "listed") return e.listed ? "Windows lists the headset again" : "Windows stopped listing the headset";
  return e.silent ? "The microphone went completely silent" : "The microphone gives a signal again";
}

export interface CheckResult {
  title: string;
  state: "Found" | "Unsure" | "Not found" | "Skipped" | "Not checked";
  detail: string;
}

/** What the check can and can't say. Nothing here may sound surer than what was seen. */
export function checkResults(f: CheckFindings): CheckResult[] {
  const { receiver, steps } = f.recording;
  const said = steps.some((s) => s.events.some((e) => e.kind === "message"));
  const listing = steps.some((s) => s.events.some((e) => e.kind === "listed")) ? "Windows dropped it from its device list, but not every time it was off" : "Windows kept listing it while it was off";
  const power: CheckResult = f.windowsFollows
    ? { title: "Switched on and off", state: "Found", detail: "Windows drops it from its device list while it is off. EarShotMixer already follows that, so there is nothing to turn on." }
    : f.rule
      ? { title: "Switched on and off", state: "Found", detail: "The receiver sent the same message both times you switched it off, and said when it was back." }
      : {
          title: "Switched on and off",
          state: f.micFollows ? "Unsure" : "Not found",
          detail: f.micFollows
            ? "Only the microphone went silent both times. A muted microphone looks the same, so this isn't used."
            : !receiver.length
              ? `It has no USB receiver EarShotMixer can listen to. ${listing}.`
              : steps.some((s) => s.overflow)
                ? "Its receiver talks without a pause. That was too much to find a sign in."
                : said
                  ? "The receiver sent messages, but none that fit every time you switched it off and on."
                  : `The receiver sent nothing by itself. ${listing}.`,
        };
  const plugged = steps.some((s) => s.id === "chargerOut"); // skipping ends the check in the step before
  return [
    power,
    {
      title: "Charging",
      state: !plugged ? "Skipped" : f.charger ? "Unsure" : "Not found",
      detail: !plugged ? "You skipped the charger." : f.charger ? "A message came with the charger and at no other time. Once isn't certain enough to use." : "Nothing came that belonged to the charger.",
    },
    { title: "Battery percent", state: "Not checked", detail: "One check sees only one level, so it can't tell what a number means. Many headsets give it only when asked, and EarShotMixer doesn't send commands it doesn't know." },
  ];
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
    row("Learned", f.rule ? `off ${messageHex(f.rule.off.bytes)}, on ${messageHex(f.rule.on.bytes)}...` : "nothing"),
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
