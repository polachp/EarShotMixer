import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import appIcon from "../src-tauri/icons/128x128.png";
import type { About, AgentApi, CheckApi, HeadsetApi, LearnedHeadset, HeadsetFeatures, HeadsetState, AppsApi, AutoEqApi, Device, EngineApi, HotkeyApi, InfoApi, LogApi, LogEntry, MicApi, MicSnapshot, Preset, SetupApi, StartupApi, Status, TrayApi, WindowApi } from "./api";
import { quickRow, trayPick } from "./tray";
import type { QuickState } from "./tray";
import { hotkeysWith } from "./hotkeys";
import { unchanged } from "./api";
import { iconOf } from "./deviceicons";
import { adoptRenamed, balanceLeft, balancePull, deviceOnline, hasBalance as balanceExists, findVirtualDevice, hardwareName, isBroadcast, isCable, isCableInput, isCableUnnamed, isOldName, isVirtualDevice, lostNames, pickMic, shortName, virtualChannels } from "./devices";
import { batteryBeside, batteryInFull, batteryOf, inDeviceName, isOff, lowBattery } from "./headset";
import { BUILTIN } from "./builtin";
import { createAgent } from "./agent";
import { shareLevels } from "./headroom";
import { HeadsetCheck } from "./HeadsetCheck";
import { useScreen } from "./screen";
import type { AgentHost } from "./agent";
import { DEFAULT_CHANNEL, DEFAULT_COMPRESSOR, FLAT, changeOutputs, dropRules, editedName, followApps, followOutput, openNow, freeName, keepPlace, keepUnsaved, onThisPc, plannedNoiseRemoval, pushUndo } from "./store";
import type { NamedPreset, Saved, SavedMic, SavedOutput, SettingsStore, UndoStep } from "./store";
import { levelMatch, skippedText } from "./eqmath";
import { checkedToday, isNewer } from "./updates";
import { BatteryChip, BlindTest, Devices, EarTest, Equalizer, Log, Mic, Mixer, Plugins, PresetPicker, Settings, Setup, StatusBlock, channelColor } from "./views";

/** Game and Media on the headset display: "GAME + MEDIA" is 96 px in its bold 13 px, beside "CHAT" (35 px) on 124 px it would overlap (measured in Chromium, 2026-12-24). */
const DISPLAY_LEFT = "Rest";

/** "channel" is the EQ page of the channel in `editingKey`: its sound, its presets, its switches. */
type View = "mixer" | "channel" | "devices" | "ear" | "check" | "mic" | "plugins" | "settings" | "log" | "setup";

/** The pages without a channel colour get a drawing in its place, so every row in the rail starts with something to find it by. */
const NAV_ICONS = {
  mixer: "M3.5 2v5M3.5 10v4M8 2v2M8 7v7M12.5 2v7M12.5 12v2M1.75 8.5h3.5M6.25 5.5h3.5M10.75 10.5h3.5",
  devices: "M2.5 11V8a5.5 5.5 0 0 1 11 0v3M2.5 9.5h2v4h-2zM11.5 9.5h2v4h-2z",
  plugins: "M5.5 2v3.5M10.5 2v3.5M3.5 5.5h9V8a4.5 4.5 0 0 1-9 0zM8 12.5V15",
  settings: "M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4",
};

const TITLES: Partial<Record<View, string>> = { mixer: "Mixer", devices: "Devices", ear: "Ear test", mic: "Mic", plugins: "Plugins", settings: "Settings", log: "Log", setup: "Set up EarShotMixer" };
/** Pages reached from Settings keep it lit in the sidebar. */
const UNDER_SETTINGS = new Set<View>(["log"]);

interface AppProps {
  engine: EngineApi;
  win: WindowApi;
  log: LogApi;
  startup: StartupApi;
  setup: SetupApi;
  info: InfoApi;
  hotkeys: HotkeyApi;
  apps: AppsApi;
  agent: AgentApi;
  headset: HeadsetApi;
  mic: MicApi;
  tray: TrayApi;
  check: CheckApi;
  autoEq: AutoEqApi;
  settings: SettingsStore;
  /** A development build sits next to the installed app, so it must not start playing by itself. */
  autoStart: boolean;
}

/** An import replaces everything saved, so the app starts over from it, on the page the user was on. */
export default function App(p: AppProps) {
  const [last, setLast] = useState<{ run: number; file?: string }>({ run: 0 });
  return <Main key={last.run} {...p} imported={last.file} onImported={(file) => setLast({ run: last.run + 1, file })} />;
}

function Main(p: AppProps & { /** The file these settings were just imported from. */ imported?: string; onImported(file: string): void }) {
  const { engine, settings } = p;
  const [saved] = useState(() => settings.load());
  const [view, setView] = useState<View>(p.imported ? "settings" : saved.outputs.length ? "mixer" : "devices");
  const [imported, setImported] = useState(p.imported);
  useEffect(() => void (view !== "settings" && setImported(undefined)), [view]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [source, setSource] = useState<string | null>(saved.source);
  const [outputs, setOutputs] = useState<SavedOutput[]>(saved.outputs);
  const [running, setRunning] = useState(saved.running && p.autoStart);
  const [autoSwitch, setAutoSwitch] = useState(saved.autoSwitch);
  const [chosenOutput, setChosenOutput] = useState<string | null>(saved.chosen ?? null);
  // A development build must not open a second mic path next to the installed app's.
  const [mic, setMicSettings] = useState<SavedMic>({ ...saved.mic, on: saved.mic.on && p.autoStart });
  const [micStatus, setMicStatus] = useState<MicSnapshot>({ running: false, error: null });
  const [mics, setMics] = useState<Device[]>([]);
  const [hotkeysOn, setHotkeysOn] = useState(saved.hotkeys);
  const [hotkeyKeys, setHotkeyKeys] = useState(saved.hotkeyKeys);
  /** New keys are being pressed in Settings: the shortcuts are off meanwhile, or Windows would keep the presses. */
  const [recording, setRecording] = useState(false);
  const [widget, setWidget] = useState(saved.widget);
  const [mixer, setMixer] = useState(saved.channels);
  const [balance, setBalance] = useState(saved.balance);
  const [editingKey, setEditingKey] = useState("main");
  /** The channel whose preset menu is open. */
  const [pickerOpen, setPickerOpen] = useState<string | null>(null);
  // A blind A/B on one channel: two presets in a random order, the louder one turned down to match.
  // The channel's own sound is untouched underneath, so ending the test without keeping one puts it back.
  const [comparison, setComparison] = useState<{ channel: string; presets: [NamedPreset, NamedPreset]; playing: 0 | 1; revealed: boolean } | null>(null);
  useEffect(() => void (view !== "channel" && view !== "mixer" && setPickerOpen(null)), [view]);
  // Leaving the channel ends its test: a way in has a way out, and nothing keeps playing a preset nobody sees.
  useEffect(() => setComparison((c) => (c && (view !== "channel" || c.channel !== editingKey) ? null : c)), [view, editingKey]);
  // Which output's correction the Devices page should open with, when another page sends people there.
  const [openCorrection, setOpenCorrection] = useState<string>();
  const [refused, setRefused] = useState<string[]>([]);
  const [outputFader, setOutputFader] = useState(saved.outputFader);
  const unmuteOutput = outputFader.muted ? () => setOutputFader({ ...outputFader, muted: false }) : undefined;
  const outputGain = outputFader.muted ? 0 : outputFader.volume ** 2; // squared as the channels' (gainOf)
  useEffect(() => void engine.setVolume(outputGain).catch(() => {}), [engine, outputGain]);
  const [bypass, setBypass] = useState(saved.bypass);
  const [loud, setLoud] = useState(saved.loud);
  // A blind test always plays through the EQ: bypassed, its two presets would sound the same.
  const testing = comparison !== null;
  useEffect(() => void engine.setBypass(bypass && !testing), [engine, bypass, testing]);
  const eqOff = bypass && !testing;
  const toggleBypass = () => !testing && setBypass(!bypass);
  const [library, setLibrary] = useState(saved.library);
  const [removed, setRemoved] = useState(saved.removed);
  // Where each channel's sound (and the mic's EQ) was before the last changes. For this run of the app only.
  const [undoSteps, setUndoSteps] = useState<Record<string, UndoStep[]>>({});
  const remember = (key: string, before: UndoStep["sound"], load = false) => setUndoSteps((old) => ({ ...old, [key]: pushUndo(old[key] ?? [], before, Date.now(), load) }));
  /** The last preset deleted or replaced, and how to have it back. */
  const [lost, setLost] = useState<{ text: string; restore(): void } | null>(null);
  const [assignments, setAssignments] = useState(saved.assignments);
  const [appPresets, setAppPresets] = useState(saved.appPresets);
  const [held, setHeld] = useState(saved.held);
  /** The apps with an audio session, by name. Null: audio is stopped, so nobody is looking. */
  const [openApps, setOpenApps] = useState<string[] | null>(null);
  const [dialOn, setDialOn] = useState(saved.dial);
  const [headset, setHeadset] = useState<HeadsetState>();
  const [features, setFeatures] = useState<HeadsetFeatures | null>(null);
  const [displayOn, setDisplayOn] = useState(saved.display);
  const [screen, setScreen] = useState(saved.screen);
  const [headsetSettings, setHeadsetSettings] = useState(saved.headsetSettings);
  // Headsets the guided check learned to read, and what they say.
  const [learned, setLearned] = useState(saved.learned);
  const [heard, setHeard] = useState<LearnedHeadset[]>([]);
  const [checkHidden, setCheckHidden] = useState(saved.checkHidden);
  const [batteryAlerts, setBatteryAlerts] = useState(saved.batteryAlerts);
  const [lowTold, setLowTold] = useState(saved.lowTold);
  /** The output being checked, and the page the check was opened from. */
  const [checking, setChecking] = useState<{ id: string; name: string; hardware: string; from: View } | null>(null);
  /** The headsets with a plugin, by part of their output's name. */
  const [withPlugin, setWithPlugin] = useState<string[]>([]);
  useEffect(() => void p.check.plugins().then(setWithPlugin, () => {}), [p.check]);
  const hasPlugin = (name: string) => withPlugin.some((w) => name.includes(w));
  const [agentOn, setAgentOn] = useState(saved.agent);
  const [agentToken, setAgentToken] = useState(saved.agentToken);
  const [updates, setUpdates] = useState(saved.updates);
  const [updateCheck, setUpdateCheck] = useState<"checking" | "failed" | null>(null);
  const [about, setAbout] = useState<About>();
  const [agentUrl, setAgentUrl] = useState<string | null>(null);
  const [agentError, setAgentError] = useState<string>();
  const [unreadable, setUnreadable] = useState(saved.unreadable);
  /** What became of "Copy the old settings". */
  const [oldCopied, setOldCopied] = useState<"Copied" | "Couldn't copy">();
  const [status, setStatus] = useState<Status>({ state: "stopped" });
  const [entries, setEntries] = useState<(LogEntry & { time: string })[]>([]);

  // Subscribed for the whole life of the app, so the Log page has history whenever it is opened.
  useEffect(() => {
    const stop = p.log.subscribe((entry) =>
      setEntries((old) => [...old.slice(-499), { ...entry, time: new Date().toLocaleTimeString([], { hour12: false }) }]),
    );
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.log]);

  useEffect(() => {
    engine.setLoud(saved.loud);
    engine.listOutputs().then((found) => {
      setDevices(found);
      // Nothing to play into yet: this PC hasn't been set up (unless the user picked their own virtual cable).
      if (!findVirtualDevice(found) && !saved.source && !p.imported) setView("setup");
    });
    const poll = setInterval(() => engine.snapshot().then((s) => setStatus(unchanged(s.status))), 1000);
    return () => clearInterval(poll);
  }, [engine]);

  const now: Saved = { source, outputs, removed, running, autoSwitch, chosen: chosenOutput, hotkeys: hotkeysOn, hotkeyKeys, widget, channels: mixer, balance, outputFader, bypass, loud, library, assignments, appPresets, held, dial: dialOn, display: displayOn, screen, headsetSettings, learned, checkHidden, batteryAlerts, lowTold, agent: agentOn, agentToken, mic, updates, unreadable };
  useEffect(
    () => void settings.save(now),
    [source, outputs, removed, running, autoSwitch, chosenOutput, hotkeysOn, hotkeyKeys, widget, mixer, balance, outputFader, bypass, loud, library, assignments, appPresets, held, dialOn, displayOn, screen, headsetSettings, learned, checkHidden, batteryAlerts, lowTold, agentOn, agentToken, mic, updates, unreadable],
  );

  // The mic path follows its settings; the backend keeps it open and reopens it by itself.
  // A monitor comes back from a restart under a new endpoint id; the saved entry follows it.
  useEffect(() => {
    const moved = adoptRenamed(outputs, devices);
    if (moved === outputs) return;
    setOutputs(moved);
    const was = outputs.findIndex((o) => o.id === chosenOutput);
    if (was >= 0 && moved[was].id !== chosenOutput) setChosenOutput(moved[was].id);
  }, [devices]); // eslint-disable-line react-hooks/exhaustive-deps
  const cable = devices.find(isCableInput);
  // A cable still under VB-Audio's names gets ours: "EarShotMixer Mic" to pick, "EarShotMixer Mic Feed - do not pick" the other end.
  // Devices named while the app was FreeSeries get today's names too (issue #21), and so do channels a reboot put back to "Speakers". No prompt either way.
  const unnamed = [...devices.filter((d) => (isCableInput(d) && isCableUnnamed(d)) || (isVirtualDevice(d) && isOldName(d.name))), ...lostNames(devices)].map((d) => d.name).join("|");
  useEffect(() => {
    if (!unnamed) return;
    p.setup.nameDevice().then(() => {
      engine.listOutputs().then(setDevices, () => {});
      p.mic.listMics().then(setMics, () => {});
    }, () => {});
  }, [p.setup, p.mic, engine, unnamed]);
  // "Hear yourself" plays on the output in use, or the first one when the engine is not running.
  const listening = status.state === "running" ? status.output : (outputs.find((o) => o.id === chosenOutput) ?? outputs[0])?.id;
  // "Test mic": the voice played back on the output in use. Never saved, and it stops when you leave
  // the Mic page, switch the mic off or close the window to the tray (minimizing leaves it on).
  const [micTesting, setMicTesting] = useState(false);
  const monitor = micTesting ? listening ?? null : null;
  useEffect(() => {
    if (view !== "mic" || !mic.on) setMicTesting(false);
  }, [view, mic.on]);
  useEffect(() => {
    const off = p.win.onHidden(() => setMicTesting(false));
    return () => void off.then((unsubscribe) => unsubscribe());
  }, [p.win]);
  useEffect(() => {
    const stop = p.check.subscribe(setHeard);
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.check]);
  useEffect(() => void p.check.setLearned(learned).then(setHeard, () => {}), [p.check, learned]);
  // Every headset that says something about itself: the one with a table first, then the ones a check learned to read.
  const headsets = useMemo(() => [...(headset?.model ? [{ name: inDeviceName(headset.model), online: headset.online, charging: headset.charging, battery: headset.battery }] : []), ...heard], [headset, heard]);
  // Looking for a new version goes online, so only when asked to: the button, or the daily check once it is switched on.
  const checkForUpdate = useCallback(() => {
    setUpdateCheck("checking");
    p.info.latestVersion().then(
      (latest) => {
        setUpdates((old) => ({ ...old, latest, checked: Date.now() }));
        setUpdateCheck(null);
      },
      () => setUpdateCheck("failed"),
    );
  }, [p.info]);
  useEffect(() => {
    if (!updates.auto) return;
    const look = () => checkedToday(updates.checked, Date.now()) || checkForUpdate();
    look();
    const poll = setInterval(look, 3600_000); // also the retry when there was no network
    return () => clearInterval(poll);
  }, [updates.auto, updates.checked, checkForUpdate]);
  useEffect(() => void p.info.about().then(setAbout, () => {}), [p.info]);
  const newVersion = about && updates.latest && isNewer(updates.latest, about.version) ? updates.latest : null;
  const toldLow = useRef(lowTold);
  useEffect(() => {
    const { told, tell } = lowBattery(toldLow.current, headsets, batteryAlerts);
    if (JSON.stringify(told) === JSON.stringify(toldLow.current)) return;
    toldLow.current = told;
    setLowTold(told);
    for (const { headset: h, title } of tell) p.info.notify(title, `${shortName(h.name)} has ${Math.round(h.battery! * 100)} % left.`).catch(() => {});
  }, [p.info, headsets, batteryAlerts]);
  // shortcut: one headset that is off at a time, make it a list when someone has two that say so (the engine already follows each)
  const headsetAway = headsets.find((h) => h.online === false)?.name ?? null;
  // Switched on again: the sidebar says "Back on" for a moment.
  const [backOn, setBackOn] = useState<string | null>(null);
  const wasAway = useRef<string | null>(null);
  useEffect(() => {
    if (wasAway.current && !headsetAway) setBackOn(wasAway.current);
    wasAway.current = headsetAway;
    const over = setTimeout(() => setBackOn(null), 6000);
    return () => clearTimeout(over);
  }, [headsetAway]);
  const micInUse = pickMic(mic, mics, headsetAway);
  const micName = mics.find((d) => d.id === micInUse)?.name ?? mic.list.find((m) => m.id === micInUse)?.name;
  const strength = isBroadcast(micName) || !mic.denoise ? 0 : mic.strength;
  useEffect(() => {
    const route = mic.on && micInUse && cable ? { from: micInUse, into: cable.id, monitor } : null;
    p.mic.setMic(route).catch((e) => setMicStatus({ running: false, error: String(e) }));
  }, [p.mic, mic.on, micInUse, cable?.id, monitor]);
  // The headset re-detected over USB comes back as a new mic ("8-" for "7-"); the old id stays
  // listed by Windows as unplugged and fails to open for ever. Follow it by name, and re-list the
  // mics whenever the path reports an error so that happens without a restart.
  useEffect(() => {
    const found = mics.filter((d) => !isCable(d));
    const list = adoptRenamed(mic.list, found).map((m) => {
      const name = found.find((d) => d.id === m.id)?.name;
      return name && name !== m.name ? { ...m, name } : m;
    });
    if (list.every((m, i) => m === mic.list[i])) return;
    const was = mic.list.findIndex((m) => m.id === mic.chosen);
    setMicSettings((m) => ({ ...m, list, chosen: was < 0 ? m.chosen : list[was].id }));
  }, [mics]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (micStatus.error) p.mic.listMics().then(setMics, () => {});
  }, [p.mic, micStatus.error]);
  useEffect(() => void p.mic.setStrength(strength).catch(() => {}), [p.mic, strength]);
  useEffect(() => void p.mic.setVolume(mic.volumeDb).catch(() => {}), [p.mic, mic.volumeDb]);
  useEffect(() => void p.mic.setPitch(mic.pitch).catch(() => {}), [p.mic, mic.pitch]);
  useEffect(() => void p.mic.setCompressor(mic.compressor).catch(() => {}), [p.mic, mic.compressor]);
  useEffect(() => void p.mic.setEq(mic.eq).catch(() => {}), [p.mic, mic.eq]);
  useEffect(() => {
    if (!mic.on) return;
    const check = () => p.mic.snapshot().then((s) => setMicStatus(unchanged(s)), () => {});
    check();
    const poll = setInterval(check, 1000);
    return () => clearInterval(poll);
  }, [p.mic, mic.on]);
  // At the start too, on or off: which mics are there decides which one is used, and the quick controls show them.
  const onMicPage = view === "mic";
  useEffect(() => void p.mic.listMics().then(setMics, () => {}), [p.mic, onMicPage, mic.on]);
  const hotkeys = hotkeysWith(hotkeyKeys);
  const hotkeysKey = JSON.stringify(hotkeysOn && !recording ? hotkeys.map((h) => [h.action, h.keys]) : []);
  useEffect(() => void p.hotkeys.set(JSON.parse(hotkeysKey)).then(setRefused, () => {}), [p.hotkeys, hotkeysKey]);

  // The virtual device is found by name; `source` only matters when that fails and the user picked one.
  const virtual = findVirtualDevice(devices)?.id ?? source;

  // Every channel owns its sound; an output only carries the correction for the device itself.
  // A plan whose devices are unchanged retunes the running session, so editing a curve is just a new plan.
  // One channel per EarShotMixer virtual device. A manually picked cable (no EarShotMixer device) is one channel too.
  const found = virtualChannels(devices);
  const channels = found.length ? found : virtual ? [{ key: "main", label: "Everything", device: devices.find((d) => d.id === virtual) ?? { id: virtual, name: "", channels: 2, sampleRate: 48000 } }] : [];
  const channelKeys = channels.map((c) => c.key);
  // Sliders are positions; gains are their square, which is closer to how loudness is heard.
  const gainOf = (key: string) => {
    const c = mixer[key] ?? DEFAULT_CHANNEL;
    // The balance only ever turns one side down; without a Chat channel a saved balance does nothing.
    return c.muted ? 0 : (c.volume * (1 - balancePull(channelKeys, balance, key))) ** 2;
  };
  const sounds = [...BUILTIN, ...library];
  // What the hotkeys and the rules choose from.
  const loadable: NamedPreset[] = [{ name: "Flat", preset: FLAT }, ...sounds];
  const matchDb = comparison ? levelMatch(comparison.presets[0].preset, comparison.presets[1].preset, loud) : null;
  const plannedChannels = channels.map((c) => {
    const testing = comparison?.channel === c.key ? comparison : null;
    return {
      id: c.key,
      from: c.device.id,
      volume: gainOf(c.key) * (testing && matchDb ? 10 ** (matchDb[testing.playing] / 20) : 1),
      preset: testing ? testing.presets[testing.playing].preset : (mixer[c.key] ?? DEFAULT_CHANNEL).preset,
      compressor: mixer[c.key]?.compressor ?? DEFAULT_COMPRESSOR,
      noiseRemoval: plannedNoiseRemoval(c.key, mixer[c.key]),
    };
  });

  // With switching off the engine only ever hears about the first output, so it can't move.
  // The output picked by hand goes first; the order still stands behind it, so audio has somewhere to go when it switches off.
  const ordered = [...outputs.filter((o) => o.id === chosenOutput), ...outputs.filter((o) => o.id !== chosenOutput)];
  const planned = autoSwitch ? ordered : ordered.slice(0, 1);
  const latest = useRef({ planned, plannedChannels });
  latest.current = { planned, plannedChannels };
  const activeNow = status.state === "running" ? status.output : undefined;
  // Off the first output or the first mic, or the mic failing: Windows may have re-detected the device under a new
  // id, which only a fresh list shows. Looked for every 5 s until it is back, not only on a change
  // of error (2026-11-16 council: the first error came before the new id was listed, then none).
  const searching = (running && !!ordered[0] && activeNow !== ordered[0].id) || (mic.on && (!!micStatus.error || (mic.autoSwitch && micInUse !== (mic.chosen ?? mic.list[0]?.id))));
  const relist = useCallback(() => {
    engine.listOutputs().then((d) => setDevices(unchanged(d)), () => {});
    p.mic.listMics().then((m) => setMics(unchanged(m)), () => {});
  }, [engine, p.mic]);
  // The desktop widget shows which devices are offline all day, so with it on they are looked at now and then too.
  const lookEvery = searching ? 5000 : widget.on ? 30000 : null;
  useEffect(() => {
    if (!lookEvery) return;
    const look = setInterval(relist, lookEvery);
    return () => clearInterval(look);
  }, [lookEvery, relist]);
  // The pages that list the devices follow what is plugged in and out while they are open; in the tray nobody looks at them.
  const listing = view === "devices" || view === "mic" || view === "plugins";
  useEffect(() => {
    if (!listing) return;
    relist();
    const look = setInterval(() => document.hidden || relist(), 5000);
    return () => clearInterval(look);
  }, [listing, relist]);
  const idle = planned.filter((o) => o.id !== activeNow).map((o) => o.correction?.preset);
  const shape = running && plannedChannels.length && planned.length ? `${JSON.stringify(plannedChannels)}|${planned.map((o) => o.id).join("|")}|${JSON.stringify(idle)}` : null;
  useEffect(() => {
    const now = latest.current;
    engine.setPlan(shape ? { channels: now.plannedChannels, outputs: now.planned.map((o) => ({ id: o.id, preset: o.correction?.preset ?? FLAT })) } : null);
  }, [engine, shape]);

  // Windows keeps an app pinned to a channel's device whether EarShotMixer runs or not, and without the
  // engine that device is a dead end. So quitting hands every app back to the Windows default
  // (`release_apps` in lib.rs), and this puts them where they belong whenever audio is running:
  // apps that were there before the quit, and apps that start later.
  const placing = useRef({ assignments, channels, adopted: false, placed: new Set<number>() });
  placing.current.assignments = assignments;
  placing.current.channels = channels;
  const audioOn = status.state === "running";
  const seenApps = useRef<Record<string, number>>({});
  useEffect(() => {
    if (!audioOn) return setOpenApps(null);
    let live = true;
    const place = async () => {
      const found = await p.apps.list().catch(() => null);
      if (!found || !live) return; // no answer is not the same as every app having closed
      seenApps.current = openNow(seenApps.current, found.map((a) => a.name));
      setOpenApps(unchanged<string[] | null>(Object.keys(seenApps.current)));
      const now = placing.current;
      const extra = now.channels.slice(1);
      // Pins from before EarShotMixer kept track (or made in Windows' own volume mixer) are taken over once.
      if (!now.adopted && found.length) {
        now.adopted = true;
        const adopted = Object.fromEntries(found.flatMap((a) => (extra.find((c) => c.device.id === a.device) && !now.assignments[a.name] ? [[a.name, extra.find((c) => c.device.id === a.device)!.key]] : [])));
        if (Object.keys(adopted).length) setAssignments((old) => ({ ...adopted, ...old }));
      }
      for (const app of found) {
        const target = extra.find((c) => c.key === now.assignments[app.name])?.device.id;
        // Once per process even if it looks right: pins made before 2026-12-21 miss the communications role.
        if (target && (app.device !== target || !now.placed.has(app.pid))) p.apps.assign(app.pid, target).then(() => now.placed.add(app.pid), () => {}); // not ready yet: the next round tries again
      }
    };
    place();
    const poll = setInterval(place, 5000);
    return () => {
      live = false;
      clearInterval(poll);
    };
  }, [p.apps, audioOn]);

  // The headset's own dial is the balance, for as long as there is a Chat channel to balance against.
  const hasBalance = balanceExists(channelKeys);
  useEffect(() => void p.headset.setDial(dialOn && hasBalance).catch(() => {}), [p.headset, dialOn, hasBalance]);
  useEffect(() => {
    p.headset.state().then(setHeadset, () => {});
    const stop = p.headset.subscribe(setHeadset);
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.headset]);
  // A headset appeared (or another one): learn what it can do, and send it the user's choices again, since it doesn't report them.
  const model = headset?.model ?? null;
  const chosen = useRef(headsetSettings);
  chosen.current = headsetSettings;
  useEffect(() => {
    if (!model) return setFeatures(null);
    p.headset.features().then((found) => {
      setFeatures(found);
      for (const s of found?.settings ?? []) {
        const value = chosen.current[`${found!.model}:${s.key}`];
        if (value !== undefined) p.headset.set(s.key, value).catch(() => {});
      }
    }, () => {});
  }, [p.headset, model]);

  const [dialGame, dialChat] = headset?.dial ?? [null, null];
  useEffect(() => {
    if (dialGame === null || dialChat === null || !dialOn) return;
    const turned = dialChat - dialGame; // both sides full in the middle; turning it takes one side down
    setBalance(Math.abs(turned) < 0.03 ? 0 : turned);
  }, [dialGame, dialChat, dialOn]);

  useScreen({
    headset: p.headset,
    idle: p.info.idleSeconds,
    features,
    state: headset,
    settings: screen,
    balance: dialOn && displayOn && hasBalance ? { value: balance, left: balanceLeft(channelKeys) === "Game" ? "Game" : DISPLAY_LEFT, right: "Chat" } : null,
    sound: (mixer.main ?? DEFAULT_CHANNEL).presetName,
  });

  // Stable identities: the graph restarts its analyser loop when these change.
  // Nothing is playing, so there is nothing to analyse: say so without asking the engine
  // 30 times a second. The graph clears itself when it is handed null.
  const spectrum = useCallback(() => (audioOn ? engine.spectrum(96) : Promise.resolve(null)), [engine, audioOn]);
  // Each for the page that is open and for the agent, who may listen at the same time.
  const [pageLevels, agentLevels] = useMemo(() => shareLevels(engine.levels, 2), [engine]);
  const [pageVoice, agentVoice] = useMemo(() => shareLevels(async () => ({ peak: await p.mic.level() }), 2).map((read) => async () => (await read()).peak), [p.mic]);
  const setAnalysing = useCallback((on: boolean) => void engine.setAnalysing(on), [engine]);
  const micLive = mic.on && micStatus.running; // the status is not asked for while the mic is off, so it goes stale
  const micSpectrum = useCallback(() => (micLive ? p.mic.spectrum(96) : Promise.resolve(null)), [p.mic, micLive]);
  const setMicAnalysing = useCallback((on: boolean) => void p.mic.setAnalysing(on).catch(() => {}), [p.mic]);

  const fullNameOf = (id: string) => devices.find((d) => d.id === id)?.name ?? outputs.find((o) => o.id === id)?.name ?? "Unknown device";
  const nameOf = (id: string) => shortName(fullNameOf(id), devices);
  // The output whose correction is shown and changed: the one that is playing, or the preferred one while stopped.
  const activeId = status.state === "running" ? status.output : undefined;
  const editing = outputs.find((o) => o.id === activeId) ?? outputs[0];
  // The channel whose page is open.
  const editingChannel = channels.find((c) => c.key === editingKey) ?? channels[0];
  const sound = (editingChannel && mixer[editingChannel.key]) ?? DEFAULT_CHANNEL;
  // The hotkeys and the tray work without a window, so they always mean the game's preset, whatever page was open last.
  const mainSound = (channels[0] && mixer[channels[0].key]) ?? DEFAULT_CHANNEL;

  // A new object whenever something that shapes the mix changes: what was measured before it no longer counts.
  const correction = editing?.correction?.preset;
  const mixSettings = useMemo(() => ({}), [mixer, balance, correction, activeId, loud, bypass]);

  /** An edit to the curve on the page. */
  const applyPreset = (next: Preset) => {
    if (!editingChannel) return;
    remember(editingChannel.key, sound);
    setMixer({ ...mixer, [editingChannel.key]: { ...sound, preset: next, presetName: editedName(sound.presetName, next) } });
  };
  /** Takes the last change to a channel's sound, or to the mic's EQ, back. */
  const undo = (key: string) => {
    const steps = undoSteps[key] ?? [];
    const last = steps[steps.length - 1];
    if (!last) return;
    setUndoSteps({ ...undoSteps, [key]: steps.slice(0, -1) });
    if (key === "mic") setMicSettings((m) => ({ ...m, eq: last.sound.preset }));
    else setMixer((old) => ({ ...old, [key]: { ...(old[key] ?? DEFAULT_CHANNEL), ...last.sound } }));
  };

  /** Loads a whole preset over a channel's sound, from anywhere. A curve tuned by hand and never saved goes into the presets first. */
  const loadPreset = (key: string, { name, preset }: NamedPreset, why = "unsaved", agent?: true) => {
    setLibrary((old) => keepUnsaved(old, mixer[key] ?? DEFAULT_CHANNEL, why));
    remember(key, mixer[key] ?? DEFAULT_CHANNEL, true);
    setMixer((old) => ({ ...old, [key]: { ...(old[key] ?? DEFAULT_CHANNEL), presetName: name, preset, agent } }));
  };
  const viewRef = useRef(view);
  viewRef.current = view;
  const analyserOff = useRef(0);
  const micAnalyserOff = useRef(0);

  const startComparison = (channel: string, a: NamedPreset, b: NamedPreset) => {
    const presets: [NamedPreset, NamedPreset] = Math.random() < 0.5 ? [a, b] : [b, a];
    setPickerOpen(null);
    setEditingKey(channel);
    setView("channel");
    setComparison({ channel, presets, playing: 0, revealed: false });
  };
  /** Ends the test. `keep`: load that one (1 or 2, as the person heard it) into the channel. */
  const endComparison = (keep: 0 | 1 | null) => {
    if (!comparison) return null;
    const result = { one: comparison.presets[0].name, two: comparison.presets[1].name, kept: keep === null ? null : comparison.presets[keep].name };
    if (keep !== null) {
      loadPreset(comparison.channel, comparison.presets[keep]);
      setBypass(false); // the sound they chose is the sound they get, even if the EQ was off before the test
    }
    setComparison(null);
    return result;
  };

  /** The preset a channel loads whenever this output starts playing. Null removes the rule. */
  const setRule = (outputId: string, key: string, name: string | null) =>
    setOutputs((old) =>
      old.map((o) => {
        if (o.id !== outputId) return o;
        const { [key]: _, ...rest } = o.presets ?? {};
        return { ...o, presets: name === null ? rest : { ...rest, [key]: name } };
      }),
    );

  const findPreset = (name: string) => sounds.find((n) => n.name === name)?.preset ?? null;
  /** Takes over the channels a rule changed. Undo takes that back like any other load. */
  const follow = (next: { channels: typeof mixer; library: NamedPreset[]; held: typeof held }) => {
    for (const key of Object.keys(next.channels)) if (next.channels[key] !== mixer[key]) remember(key, mixer[key] ?? DEFAULT_CHANNEL, true);
    setMixer(next.channels);
    setLibrary(next.library);
    setHeld(next.held);
  };

  // Presets that follow the output: when another output starts playing, its rules load their presets.
  // Only on a real change of output, so a reconnect to the same one doesn't undo an edit.
  const followed = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!activeId || activeId === followed.current) return;
    followed.current = activeId;
    const result = followOutput(mixer, outputs.find((o) => o.id === activeId)?.presets, findPreset, library, held);
    if (result) follow(result);
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Everything plays into the first channel unless it was put on another one that exists. */
  const channelOfApp = (app: string) => channels.slice(1).find((c) => c.key === assignments[app])?.key ?? "main";
  /** The preset an app loads into its channel while it is open. Null removes the rule. */
  const setAppRule = (app: string, name: string | null) => setAppPresets(({ [app]: _, ...rest }) => (name === null ? rest : { ...rest, [app]: name }));
  // Presets that follow an app. Not during a blind test: they load when it ends.
  const layout = channels.map((c) => c.key).join();
  useEffect(() => {
    if (!openApps || testing || !layout) return;
    const result = followApps(mixer, held, openApps, appPresets, channelOfApp, findPreset, library);
    if (result) follow(result);
  }, [openApps, appPresets, assignments, testing, layout]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyCorrection = (outputId: string, correction: SavedOutput["correction"]) => {
    setOutputs(outputs.map((o) => (o.id === outputId ? { ...o, correction } : o)));
    if (outputId === activeId) engine.setPreset(correction?.preset ?? FLAT);
  };

  // Shortcuts arrive while a game has the screen, so they act on the latest state without the
  // subscription being torn down and rebuilt on every render.
  const toggleMic = () => cable && micInUse && setMicSettings((m) => ({ ...m, on: !m.on }));
  const onHotkey = useRef<(action: string) => void>(() => {});
  onHotkey.current = (action) => {
    if (action === "bypass") toggleBypass();
    else if (action === "mic") toggleMic();
    else if (channels[0] && !testing) {
      const at = loadable.findIndex((n) => n.name === mainSound.presetName.replace(/ \(edited\)$/, "")); // -1: an agent's curve, "next" starts at Flat
      loadPreset(channels[0].key, loadable[action === "next-sound" ? (at + 1) % loadable.length : (Math.max(at, 0) + loadable.length - 1) % loadable.length]);
    }
  };
  useEffect(() => {
    const stop = p.hotkeys.subscribe((action) => onHotkey.current(action));
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.hotkeys]);

  const outputRail = outputs.map((o) => ({ id: o.id, name: nameOf(o.id), fullName: fullNameOf(o.id), icon: iconOf({ name: fullNameOf(o.id), icon: o.icon }, "output"), online: deviceOnline(o, devices, headsetAway), battery: batteryOf(headsets, fullNameOf(o.id)) }));
  const micRail = mic.list.map((m) => {
    const name = mics.find((d) => d.id === m.id)?.name ?? m.name;
    return { id: m.id, name: shortName(name, mics), fullName: name, icon: iconOf({ name, icon: m.icon }, "mic"), online: deviceOnline(m, mics.filter((d) => !isCable(d)), headsetAway), battery: batteryOf(headsets, name) };
  });
  // Nowhere to move to, or not allowed to: the headset stays the one in use, and nothing is heard there.
  const outputOff = status.state !== "stopped" && isOff(outputRail, listening);
  const micOff = mic.on && isOff(micRail, micInUse);

  // The quick controls, over the tray icon and on the desktop, show the same state as the pages and act through the same setters.
  const quick: QuickState = {
    output: quickRow(virtual ? outputRail : [], listening, chosenOutput, outputOff ? { state: "idle", word: "Headset off" } : status.state === "running" ? { state: "active", word: "Active" } : status.state === "reconnecting" ? { state: "fault", word: "No sound", error: status.error } : { state: "idle", word: "Stopped" }),
    mic: quickRow(cable ? micRail : [], micInUse, mic.chosen, !mic.on ? { state: "idle", word: "Off" } : micOff ? { state: "idle", word: "Headset off" } : micStatus.error ? { state: "fault", word: "Mic failed", error: micStatus.error } : micLive ? { state: "active", word: "Active" } : { state: "idle", word: "Mic starting" }),
    micOn: cable && micInUse ? mic.on : null,
  };
  const quickKey = JSON.stringify(quick);
  useEffect(() => void p.tray.setQuick(JSON.parse(quickKey)).catch(() => {}), [p.tray, quickKey]);
  const places = useRef(widget.places);
  places.current = widget.places;
  useEffect(() => void p.tray.setWidget(widget.on, places.current).catch(() => {}), [p.tray, widget.on]);
  useEffect(() => {
    const stop = p.tray.onWidgetMoved((place) => setWidget((w) => ({ ...w, places: keepPlace(w.places, place) })));
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.tray]);
  const onTray = useRef<(id: string) => void>(() => {});
  onTray.current = (id) => {
    const [kind, value] = trayPick(id);
    if (kind === "hello") {
      p.tray.setQuick(quick).catch(() => {});
      relist();
    } else if (kind === "output") setChosenOutput(value);
    else if (kind === "usemic") setMicSettings((m) => ({ ...m, chosen: value }));
    else if (kind === "mic") toggleMic();
  };
  useEffect(() => {
    const stop = p.tray.subscribe((id) => onTray.current(id));
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.tray]);

  // An agent's tools act on whatever the state is when they are called, through the same setters as the UI.
  const agentHost = useRef<AgentHost>(null!);
  agentHost.current = {
    state: () => ({
      running: activeId !== undefined,
      bypass,
      loud,
      saves: saved.unreadable?.copied !== false, // as loaded: dismissing the notice makes no room
      channels: channels.map((c) => ({ key: c.key, label: c.label, sampleRate: c.device.sampleRate, ...(mixer[c.key] ?? DEFAULT_CHANNEL) })),
      output: editing ? { name: fullNameOf(editing.id), correction: editing.correction ?? null, spatial: devices.find((d) => d.id === editing.id)?.spatial ?? null, presets: editing.presets ?? {}, earTest: editing.earTest ?? null, ...outputFader } : null,
      device: findVirtualDevice(devices) ? { name: findVirtualDevice(devices)!.name, spatial: findVirtualDevice(devices)!.spatial ?? null } : null,
      headset:
        features && headset?.online
          ? {
              model: features.model,
              battery: headset.charging ? "charging" : headset.battery === null ? null : `${Math.round(headset.battery * 100)} %`,
              settings: Object.fromEntries(
                features.settings.flatMap((s) => {
                  const value = headsetSettings[`${features.model}:${s.key}`];
                  return value === undefined ? [] : [[s.label, s.names[value - s.min] ?? String(value)]];
                }),
              ),
            }
          : null,
      headsets: headsets.flatMap((h) => {
        const battery = batteryOf([h], h.name);
        return battery ? [{ name: h.name, status: batteryInFull(battery) }] : [];
      }),
      presets: sounds.map((n) => n.name),
      apps: [...new Set([...(openApps ?? []), ...Object.keys(appPresets)])].map((app) => ({ name: app, open: openApps?.includes(app) ?? false, channel: channels.find((c) => c.key === channelOfApp(app))?.label ?? "", preset: appPresets[app] ?? null })),
      comparison: comparison && { channel: comparison.channel, playing: comparison.playing ? 2 : 1, revealed: comparison.revealed },
    }),
    preset: findPreset,
    startComparison,
    openEarTest: () => setView("ear"),
    endComparison: (keep) => endComparison(keep === null ? null : keep === 1 ? 0 : 1),
    setDevicePreset: (key, name) => activeId && setRule(activeId, key, name),
    setAppPreset: setAppRule,
    saveCurve: (name, preset) => setLibrary((old) => [...old.filter((n) => n.name !== name), { name, preset }]),
    setSound: (key, name, preset) => loadPreset(key, { name, preset }, "before agent", true),
    setCompressor: (key, compressor) => setMixer((old) => ({ ...old, [key]: { ...(old[key] ?? DEFAULT_CHANNEL), compressor } })),
    setChatNoiseRemoval: (noiseRemoval) => setMixer((old) => ({ ...old, chat: { ...(old.chat ?? DEFAULT_CHANNEL), noiseRemoval } })),
    usePreset: (key, name) => {
      const named = loadable.find((n) => n.name === name);
      if (named) loadPreset(key, named, "before agent");
      return !!named;
    },
    savePreset: (key, name) => {
      const channel = mixer[key] ?? DEFAULT_CHANNEL;
      setLibrary([...library.filter((n) => n.name !== name), { name, preset: channel.preset }]);
      setMixer({ ...mixer, [key]: { ...channel, presetName: name, agent: undefined } });
    },
    // The analyser only runs while someone looks at it; a channel page keeps it on for itself.
    spectrum: async (bands, channel) => {
      engine.setAnalysing(true);
      clearTimeout(analyserOff.current);
      analyserOff.current = window.setTimeout(() => viewRef.current !== "channel" && engine.setAnalysing(false), 1500);
      return channel ? engine.channelSpectrum(channel.key, channel.afterEq, bands) : engine.spectrum(bands);
    },
    mixPeak: async () => (await agentLevels()).unlimited ?? 0,
    micPeak: agentVoice,
    searchHeadphones: async (query) => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return (await p.autoEq.index()).filter((e) => words.every((w) => e.name.toLowerCase().includes(w))).slice(0, 20).map((e) => e.name);
    },
    useCorrection: async (name) => {
      if (!editing) return false;
      if (name === null) return applyCorrection(editing.id, null), true;
      const entry = (await p.autoEq.index()).find((e) => e.name === name);
      if (entry) applyCorrection(editing.id, { name: entry.name, source: entry.source, path: entry.path, preset: (await engine.parsePreset(await p.autoEq.fetchPreset(entry))).preset });
      return !!entry;
    },
    mic: async () => {
      const list = (await p.mic.listMics().catch(() => [])).filter((d) => !isCable(d));
      return { cable: !!cable, on: mic.on, running: micStatus.running, error: micStatus.error, device: list.find((d) => d.id === micInUse)?.name ?? null, devices: list.map((d) => d.name), strength, volumeDb: mic.volumeDb, pitch: mic.pitch, compressor: mic.compressor, eq: mic.eq };
    },
    // Strength 0 is the switch off; the slider keeps its place for when it is switched on again.
    setMic: ({ strength, ...change }) => setMicSettings((m) => ({ ...m, ...change, ...(strength !== undefined && { denoise: strength > 0, strength: strength || m.strength }) })),
    micSpectrum: async (bands) => {
      p.mic.setAnalysing(true);
      clearTimeout(micAnalyserOff.current);
      micAnalyserOff.current = window.setTimeout(() => viewRef.current !== "mic" && p.mic.setAnalysing(false), 1500);
      return p.mic.spectrum(bands);
    },
  };
  useEffect(() => {
    const version = p.info.about().then((a) => a.version, () => "unknown");
    const answer = async (message: string) => createAgent(agentHost.current, await version)(message);
    const stop = p.agent.subscribe(answer);
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.agent, p.info]);
  useEffect(() => {
    setAgentError(undefined);
    p.agent.setEnabled(agentOn && !!agentToken, agentToken).then(setAgentUrl, (e) => (setAgentUrl(null), setAgentError(String(e))));
  }, [p.agent, agentOn, agentToken]);

  // Headsets nobody can read yet: the Devices page says what that means and offers the check.
  const unread = outputs.filter((o) => {
    const name = devices.find((d) => d.id === o.id)?.name;
    const known = [...headsets.map((h) => h.name), ...learned.map((l) => l.outputName)];
    return headset && name && ["headset", "headphones", "earbuds"].includes(iconOf({ name, icon: o.icon }, "output")) && !known.some((k) => name.includes(k)) && !checkHidden.includes(hardwareName(name));
  });
  /** The headset's battery beside what is playing, or that it is off while something else plays. */
  const battery = batteryBeside(outputRail, activeId ?? editing?.id);
  const statusHead = outputOff ? "Headset off" : status.state === "running" ? (eqOff ? "Playing, EQ off" : backOn && fullNameOf(status.output).includes(backOn) ? "Back on" : "Playing on") : status.state === "reconnecting" ? "Reconnecting" : "Playback stopped";
  const statusLine = outputOff ? nameOf(listening!) : status.state === "running" ? nameOf(status.output) : status.state === "reconnecting" ? status.error : !virtual ? "Finish setup" : outputs.length ? "Press Start in Devices" : "Pick your outputs to start";
  const micState = !mic.on ? "off" : micOff ? "headset off" : micStatus.error ? "error" : "on";
  const openChannel = (key: string) => {
    setEditingKey(key);
    setView("channel");
  };
  const toDevices = () => {
    setOpenCorrection(editing?.id);
    setView("devices");
  };
  /** The preset menu of a channel: the same one on its page and, as `strip`, in the Mixer. */
  const presetPicker = (channel: { key: string; label: string }, strip = false) => {
    const { key } = channel;
    const sound = mixer[key] ?? DEFAULT_CHANNEL;
    return (
      <PresetPicker
        label={channel.label}
        strip={strip}
        open={pickerOpen === key}
        onOpen={(open) => setPickerOpen(open ? key : null)}
        builtin={BUILTIN}
        library={library}
        current={sound.presetName}
        sound={sound.preset}
        onLoad={(named) => loadPreset(key, named)}
        onFlat={() => loadPreset(key, { name: "Flat", preset: FLAT })}
        onImport={async (name, text) => {
          const { preset, skipped } = await engine.parsePreset(text);
          const named = { name: freeName(library, name), preset };
          loadPreset(key, named);
          setLibrary((old) => [...old, named]); // a file someone went to get is theirs to keep
          return skippedText(named.name, skipped);
        }}
        onSave={(name) => {
          const old = library.find((n) => n.name === name);
          // Saving an edit under its own name is what was asked for; only another sound's name takes something away.
          if (old && sound.presetName.replace(/ \(edited\)$/, "") !== name)
            setLost({
              text: `Replaced “${name}”.`,
              restore: () => {
                setLibrary((now) => now.map((n) => (n.name === name ? old : n)));
                setMixer((now) => ({ ...now, [key]: { ...now[key], presetName: sound.presetName, preset: sound.preset } }));
              },
            });
          else setLost(null);
          setLibrary([...library.filter((n) => n.name !== name), { name, preset: sound.preset }]);
          setMixer({ ...mixer, [key]: { ...sound, presetName: name, agent: undefined } });
        }}
        onDelete={(name) => {
          const old = library.find((n) => n.name === name);
          if (!old) return;
          const at = library.indexOf(old);
          const rules = outputs;
          const appRules = appPresets;
          setLibrary(library.filter((n) => n !== old));
          setOutputs(dropRules(outputs, name));
          setRemoved(dropRules(removed, name));
          setAppPresets(Object.fromEntries(Object.entries(appPresets).filter(([, n]) => n !== name)));
          setLost({
            text: `Deleted “${name}”.`,
            restore: () => {
              setLibrary((now) => [...now.slice(0, at), old, ...now.slice(at)]);
              setOutputs((now) => now.map((o) => ({ ...o, presets: rules.find((r) => r.id === o.id)?.presets ?? o.presets })));
              setAppPresets((now) => ({ ...appRules, ...now }));
              setHeld(held); // a game open now still goes back to the sound from before it
            },
          });
        }}
        lost={lost}
        onLost={(back) => {
          if (back) lost?.restore();
          setLost(null);
        }}
        onDevices={toDevices}
        device={activeId ? { name: nameOf(activeId), rule: outputs.find((o) => o.id === activeId)?.presets?.[key] ?? null } : null}
        onRule={(name) => activeId && setRule(activeId, key, name)}
        apps={{
          open: openApps && openApps.filter((app) => channelOfApp(app) === key),
          rules: Object.entries(appPresets).filter(([app]) => channelOfApp(app) === key),
        }}
        onAppRule={setAppRule}
        onCompare={(a, b) => startComparison(key, a, b)}
      />
    );
  };

  const navButton = (to: View, label: React.ReactNode, extra?: { current?: boolean; detail?: string; /** An amber dot, and what it is about. */ alert?: string; color?: string; icon?: keyof typeof NAV_ICONS; onClick?(): void }) => (
    <button
      key={typeof label === "string" ? label : to}
      className="nav"
      aria-current={(extra?.current ?? view === to) ? "page" : undefined}
      onClick={extra?.onClick ?? (() => setView(to))}
    >
      {extra?.icon && (
        <svg className="nav-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d={NAV_ICONS[extra.icon]} />
        </svg>
      )}
      {extra?.color && <i className="swatch" style={{ background: extra.color }} aria-hidden="true" />}
      <span className="nav-label">{label}</span>
      {extra?.detail && <small>{extra.detail}</small>}
      {extra?.alert && <i className="status-dot is-update" role="img" aria-label={extra.alert} title={extra.alert} />}
    </button>
  );

  return (
    <div className="window">
      <aside className="sidebar">
        <h1 className="brand" data-tauri-drag-region>
          <img src={appIcon} alt="" data-tauri-drag-region />
          <span data-tauri-drag-region>
            EarShotMixer
            {import.meta.env.DEV && <small>dev</small>}
          </span>
        </h1>
        <nav className="nav-primary" aria-label="Pages">
          {navButton("mixer", "Mixer", { icon: "mixer" })}
          {channels.map((c) =>
            navButton("channel", c.label, {
              current: view === "channel" && c === editingChannel,
              detail: mixer[c.key]?.muted ? "Muted" : eqOff ? "EQ off" : (mixer[c.key] ?? DEFAULT_CHANNEL).presetName.replace(/ \(edited\)$/, "*"),
              color: channelColor(c.key),
              onClick: () => openChannel(c.key),
            }),
          )}
          {navButton("mic", "Mic", { detail: !cable ? undefined : micState !== "on" ? micState : micStatus.running ? shortName(micName ?? "on", mics) : "starting", color: channelColor("mic") })}
          <span className="nav-rule" aria-hidden="true" />
          {navButton("devices", "Devices", { icon: "devices", current: view === "devices" || view === "ear" || (view === "check" && checking?.from === "devices") })}
          {navButton("plugins", "Plugins", { icon: "plugins", current: view === "plugins" || (view === "check" && checking?.from === "plugins") })}
        </nav>
        <nav className="nav-secondary" aria-label="App">
          {navButton("settings", "Settings", { icon: "settings", alert: newVersion ? `EarShotMixer ${newVersion} is out` : undefined, current: view === "settings" || UNDER_SETTINGS.has(view) })}
        </nav>
        {/* A click on an icon pins that device, as "Play here", "Use this" and the tray do; with one there is no order to overrule. */}
        <StatusBlock
          title={outputOff ? fullNameOf(listening!) : status.state === "running" ? fullNameOf(status.output) : statusLine}
          onOpen={() => setView(virtual ? "devices" : "setup")}
          devices={virtual ? outputRail : null}
          active={listening}
          activeWord="Playing"
          live={status.state === "running" && !outputOff}
          what="Outputs"
          onPick={(id) => outputs.length > 1 && setChosenOutput(id)}
        >
          <span className="cap">
            <span className={`status-dot is-${outputOff ? "stopped" : status.state === "running" && eqOff ? "bypassed" : status.state}`} />
            {statusHead}
            {status.state === "running" && battery && battery.battery.kind !== "off" && <BatteryChip battery={battery.battery} device={battery.device.name} />}
          </span>
          <b className={status.state === "running" || outputOff ? "status-device" : undefined}>{statusLine}</b>
          {status.state === "running" && !outputOff && battery?.battery.kind === "off" && <BatteryChip battery={battery.battery} device={battery.device.name} away />}
        </StatusBlock>
        {/* The voice has a state of its own: it goes out whether or not anything is playing. */}
        {mic.on && cable && (
          <StatusBlock
            className={micStatus.error && !micOff ? "status-alert" : undefined}
            title={micOff ? `${micName} is switched off` : micStatus.error ?? `Going out as EarShotMixer Mic: ${micName}`}
            onOpen={() => setView("mic")}
            devices={micRail}
            active={micInUse}
            activeWord="In use"
            live={micLive && !micStatus.error && !micOff}
            what="Microphones"
            onPick={(id) => mic.list.length > 1 && setMicSettings((m) => ({ ...m, chosen: id }))}
          >
            <span className="cap">
              <span className={`status-dot is-${micOff ? "stopped" : micLive && !micStatus.error ? "running" : "reconnecting"}`} />
              {micOff ? "Headset off" : micStatus.error ? "Mic failed" : micLive ? "Mic live" : "Mic starting"}
            </span>
            {micStatus.error && !micOff ? <small>{micStatus.error}</small> : <b className="status-device">{shortName(micName ?? "", mics)}</b>}
          </StatusBlock>
        )}
      </aside>

      <main className="main">
        <header className="toolbar" data-tauri-drag-region>
          <h2 className="toolbar-title" data-tauri-drag-region>
            {view === "channel" && editingChannel ? (
              <>
                <i className="swatch" style={{ background: channelColor(editingChannel.key) }} aria-hidden="true" />
                {editingChannel.label}
              </>
            ) : view === "check" && checking ? (
              `Check ${checking.name}`
            ) : (
              TITLES[view]
            )}
          </h2>
          {/* Nothing here during a blind test: a preset, bypass or level change would spoil it. */}
          {view === "channel" && editingChannel && !comparison && (
            <>
              {presetPicker(editingChannel)}
              <span className="toolbar-scope">All channels</span>
              <div className="segmented" role="radiogroup" aria-label="EQ, every channel" title="Every channel: the EQ and the headphone correction">
                {[false, true].map((off) => (
                  <button
                    key={String(off)}
                    role="radio"
                    aria-checked={bypass === off}
                    onClick={() => setBypass(off)}
                  >
                    {off ? "EQ off" : "EQ on"}
                  </button>
                ))}
              </div>
              <div className="segmented" role="radiogroup" aria-label="Level, every channel">
                {[false, true].map((on) => (
                  <button
                    key={String(on)}
                    role="radio"
                    aria-checked={loud === on}
                    title={on ? "Every channel: full level, a limiter turns the loudest moments down" : "Every channel: turned down by its preamp to make room for the boosts"}
                    onClick={() => {
                      setLoud(on);
                      engine.setLoud(on);
                    }}
                  >
                    {on ? "Loud" : "Headroom"}
                  </button>
                ))}
              </div>
            </>
          )}
          {view === "mic" && cable && (
            <label className="toolbar-switch">
              <span className={`cap${micState === "on" && micStatus.running ? " is-live" : ""}`}>
                {micState === "on" && micStatus.running && <i className="swatch" style={{ background: channelColor("mic") }} aria-hidden="true" />}
                {micState === "on" && micStatus.running ? "Live in EarShotMixer Mic" : micState === "headset off" ? "Headset off" : micState === "error" ? "Mic failed" : micState === "on" ? "Starting" : "Mic off"}
              </span>
              <input type="checkbox" role="switch" className="switch" aria-label="Mic on" checked={mic.on} disabled={!micInUse} onChange={(e) => setMicSettings((m) => ({ ...m, on: e.target.checked }))} />
            </label>
          )}
          <div className="window-controls">
            <button onClick={p.win.minimize} aria-label="Minimize">
              <svg viewBox="0 0 10 10"><path d="M1 5h8" /></svg>
            </button>
            <button onClick={p.win.toggleMaximize} aria-label="Maximize">
              <svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" /></svg>
            </button>
            <button className="is-close" onClick={p.win.close} aria-label="Close to tray" title="Close to tray. Audio keeps running.">
              <svg viewBox="0 0 10 10"><path d="M1.5 1.5l7 7m0-7l-7 7" /></svg>
            </button>
          </div>
        </header>

        {unreadable && (
          <p className="notice" role="status">
            {unreadable.copied
              ? "Your saved settings couldn't be read, so EarShotMixer started with new ones. A copy of the old ones is kept."
              : "Your saved settings couldn't be read, and there was no room to keep a copy. They are left as they are, so changes you make now won't be saved."}
            <button className="link" onClick={() => navigator.clipboard.writeText(settings.text(unreadable)).then(() => setOldCopied("Copied"), () => setOldCopied("Couldn't copy"))}>
              {oldCopied ?? "Copy the old settings"}
            </button>
            <button className="link" onClick={() => setUnreadable(null)}>
              Dismiss
            </button>
          </p>
        )}

        {view === "channel" &&
          (editing && editingChannel && comparison?.channel === editingChannel.key && matchDb ? (
            <BlindTest
              names={[comparison.presets[0].name, comparison.presets[1].name]}
              matchDb={matchDb}
              playing={comparison.playing}
              revealed={comparison.revealed}
              playingAudio={audioOn}
              silent={outputGain === 0 ? "Output" : gainOf(editingChannel.key) === 0 ? editingChannel.label : null}
              onUnmute={outputGain === 0 ? unmuteOutput : sound.muted ? () => setMixer({ ...mixer, [editingChannel.key]: { ...sound, muted: false } }) : undefined}
              accent={channelColor(editingChannel.key)}
              onPlay={(playing) => setComparison({ ...comparison, playing })}
              onReveal={() => setComparison({ ...comparison, revealed: true })}
              onEnd={(keep) => {
                endComparison(keep);
                setTimeout(() => document.querySelector<HTMLElement>(".preset-trigger")?.focus()); // the button pressed is gone
              }}
            />
          ) : editing && editingChannel ? (
            <Equalizer
              preset={sound.preset}
              correction={editing.correction?.preset}
              bypass={bypass}
              accent={channelColor(editingChannel.key)}
              morphKey={`${editingChannel.key}|${sound.presetName.replace(/ \(edited\)$/, "")}`}
              onPreset={applyPreset}
              onUndo={undoSteps[editingChannel.key]?.length ? () => undo(editingChannel.key) : null}
              muted={unmuteOutput ? { label: "Output", unmute: unmuteOutput } : sound.muted ? { label: editingChannel.label, unmute: () => setMixer({ ...mixer, [editingChannel.key]: { ...sound, muted: false } }) } : undefined}
              spectrum={spectrum}
              onAnalysing={setAnalysing}
              onBrowsePresets={() => setPickerOpen(editingChannel.key)}
              loud={loud}
              onLoud={() => {
                setLoud(true);
                engine.setLoud(true);
              }}
              onEqOn={() => setBypass(false)}
              compressor={{
                settings: sound.compressor ?? DEFAULT_COMPRESSOR,
                playing: activeId !== undefined,
                reduction: () => engine.channelReduction(editingChannel.key),
                onChange: (compressor) => setMixer({ ...mixer, [editingChannel.key]: { ...sound, compressor } }),
              }}
              mix={{ channel: editingChannel.key, playing: activeId !== undefined, levels: pageLevels, settings: mixSettings }}
              noiseRemoval={
                editingChannel.key === "chat"
                  ? { strength: sound.noiseRemoval ?? 0, at48k: editingChannel.device.sampleRate === 48000, onChange: (noiseRemoval) => setMixer({ ...mixer, chat: { ...sound, noiseRemoval } }) }
                  : undefined
              }
            />
          ) : (
            <div className="page">
              <p className="hint">Add the headphones or speakers you listen on, then come back to tune them.</p>
              <div className="actions">
                <button className="button button-primary" onClick={() => setView("devices")}>
                  Open Devices
                </button>
              </div>
            </div>
          ))}
        {view === "mixer" && (
          <Mixer
            apps={p.apps}
            levels={pageLevels}
            output={editing && { name: nameOf(activeId ?? editing.id), fullName: fullNameOf(activeId ?? editing.id), correction: editing.correction ?? null, playing: activeId !== undefined }}
            battery={battery}
            micMuted={!!headset?.online && !!headset.micMuted && battery?.device.id === (activeId ?? editing?.id)}
            channels={channels.map((c) => ({ key: c.key, label: c.label, deviceId: c.device.id, device: c.device.name.replace(/ \(.*\)$/, ""), ...(mixer[c.key] ?? DEFAULT_CHANNEL) }))} // the name to look for in an app's device list
            balance={balance}
            outputFader={outputFader}
            onOutputFader={setOutputFader}
            bypass={bypass}
            onEqOn={() => setBypass(false)}
            setup={p.setup}
            onBalance={setBalance}
            onChannel={(key, next) => setMixer({ ...mixer, [key]: next })}
            onAssign={(name, key) => setAssignments(({ [name]: _, ...rest }) => (key === "main" ? rest : { ...rest, [name]: key }))}
            onEdit={openChannel}
            presetPicker={(channel) => presetPicker(channel, true)}
            appPresets={appPresets}
            onOutput={toDevices}
            onRefresh={() => engine.listOutputs().then(setDevices)}
          />
        )}
        {view === "plugins" && (
          <Plugins
            headset={features}
            state={headset}
            channels={channels}
            hasChat={hasBalance}
            dial={dialOn}
            onDial={setDialOn}
            display={displayOn}
            onDisplay={setDisplayOn}
            screen={screen}
            onScreen={setScreen}
            learned={heard.map((h) => {
              const rule = learned.find((l) => l.outputName === h.name);
              return { ...h, tellsBattery: !!rule?.battery, tells: [rule?.power && "off and on", rule?.charging && "charging", rule?.battery && "battery level"].filter(Boolean).join(", ") };
            })}
            onForget={(name) => setLearned(learned.filter((l) => l.outputName !== name))}
            detectable={devices
              .filter((d) => d.id !== virtual && !isVirtualDevice(d) && !isCable(d))
              .map((d) => ({
                id: d.id,
                name: nameOf(d.id),
                hardware: hardwareName(d.name),
                icon: iconOf({ name: d.name, icon: outputs.find((o) => o.id === d.id)?.icon }, "output"),
                state: hasPlugin(d.name) ? "Has a plugin" : learned.some((l) => d.name.includes(l.outputName)) ? "Learned" : "",
              }))}
            onDetect={(device) => {
              setChecking({ ...device, from: "plugins" });
              setView("check");
            }}
            batteryAlerts={batteryAlerts}
            onBatteryAlerts={setBatteryAlerts}
            headsetSettings={headsetSettings}
            onHeadsetSetting={(key, value) => {
              if (!features) return;
              setHeadsetSettings({ ...headsetSettings, [`${features.model}:${key}`]: value });
              p.headset.set(key, value).catch(() => {});
            }}
          />
        )}
        {view === "settings" && (
          <Settings
            startup={p.startup}
            about={about}
            updates={{ auto: updates.auto, check: updateCheck, newVersion, upToDate: !newVersion && checkedToday(updates.checked, Date.now()) }}
            onAutoUpdates={(auto) => setUpdates({ ...updates, auto })}
            onCheckForUpdate={checkForUpdate}
            onOpenRelease={() => void p.info.openRelease().catch(() => {})}
            problems={entries.filter((e) => e.level !== "info").length}
            hotkeysOn={hotkeysOn}
            hotkeys={hotkeys}
            refusedHotkeys={refused}
            onHotkeys={setHotkeysOn}
            onRecording={setRecording}
            onHotkey={(action, keys) => setHotkeyKeys({ ...hotkeyKeys, [action]: keys })}
            widget={widget.on}
            onWidget={(on) => setWidget({ ...widget, on })}
            agent={{ on: agentOn, url: agentUrl, token: agentToken, error: agentError }}
            onAgent={(on) => {
              if (on && !agentToken) setAgentToken(crypto.randomUUID().replace(/-/g, ""));
              setAgentOn(on);
            }}
            settings={now}
            imported={imported}
            onImport={async (next, file) => {
              // An app the file puts on no channel is let go first: a pin still there would be taken over as if the user had made it.
              const open = await p.apps.list().catch(() => []);
              await Promise.allSettled(open.filter((a) => assignments[a.name] && !next.assignments[a.name]).map((a) => p.apps.assign(a.pid, null)));
              if (!settings.save(onThisPc(next, now))) throw new Error("the old ones can't be read, and there is no room to keep a copy of them");
              p.onImported(file);
            }}
            onExport={p.info.saveExport}
            onOpenDownloads={() => void p.info.openDownloads().catch(() => {})}
            onQuit={p.win.quit}
            onSetup={() => setView("setup")}
            onLog={() => setView("log")}
            onOpenLogFolder={p.log.openFolder}
          />
        )}
        {view === "setup" && (
          <Setup
            setup={p.setup}
            detected={findVirtualDevice(devices)}
            hasOutputs={outputs.length > 0}
            onRefresh={() => engine.listOutputs().then(setDevices)}
            onDone={() => setView("devices")}
          />
        )}
        {view === "log" && <Log entries={entries} onOpenFolder={p.log.openFolder} onBack={() => setView("settings")} />}
        {view === "mic" && (
          <Mic
            mics={mics}
            cable={cable}
            mic={mic}
            inUse={micInUse}
            headsets={headsets}
            headsetAway={headsetAway}
            status={micStatus}
            level={pageVoice}
            inputLevel={p.mic.inputLevel}
            reduction={p.mic.reduction}
            onMic={(next) => {
              if (next.eq !== mic.eq) remember("mic", { presetName: "", preset: mic.eq });
              setMicSettings(next);
            }}
            onUndoEq={undoSteps.mic?.length ? () => undo("mic") : null}
            listenOn={listening ? nameOf(listening) : null}
            testing={micTesting}
            onTesting={setMicTesting}
            onRefresh={() => {
              engine.listOutputs().then(setDevices);
              p.mic.listMics().then(setMics, () => {});
            }}
            onCableSite={p.mic.openCableSite}
            spectrum={micSpectrum}
            onAnalysing={setMicAnalysing}
          />
        )}
        {view === "devices" && (
          <Devices
            devices={devices}
            detected={findVirtualDevice(devices)}
            source={source}
            outputs={outputs}
            activeId={activeId}
            running={running}
            autoSwitch={autoSwitch}
            onAutoSwitch={setAutoSwitch}
            chosen={chosenOutput}
            onChoose={setChosenOutput}
            headsets={headsets}
            headsetAway={headsetAway}
            status={status}
            onSource={setSource}
            onOutputs={(next) => {
              const change = changeOutputs(outputs, next, removed);
              setOutputs(change.outputs);
              setRemoved(change.removed);
              setCheckHidden(checkHidden.filter((name) => next.some((o) => hardwareName(o.name) === name)));
              if (next.length === 0) setRunning(false); // nothing left to play on
            }}
            onRunning={(next) => {
              setRunning(next);
              if (next) setView("mixer"); // just started: see it play
            }}
            onSetup={() => setView("setup")}
            setup={p.setup}
            autoEq={p.autoEq}
            onCorrection={applyCorrection}
            onLoadAutoEq={async (id, entry) => applyCorrection(id, { name: entry.name, source: entry.source, path: entry.path, preset: (await engine.parsePreset(await p.autoEq.fetchPreset(entry))).preset })}
            openCorrection={openCorrection}
            onRule={(id, key) => setRule(id, key, null)}
            onEarTest={() => setView("ear")}
            unread={unread.map((o) => ({ id: o.id, name: nameOf(o.id), hardware: hardwareName(fullNameOf(o.id)) }))}
            onCheck={(headset) => {
              setChecking({ ...headset, from: "devices" });
              setView("check");
            }}
            onHideCheck={(headset) => setCheckHidden([...checkHidden, headset.hardware])}
          />
        )}
        {view === "check" && checking && (
          <HeadsetCheck
            check={p.check}
            name={checking.name}
            hardware={checking.hardware}
            output={checking.id}
            mic={() => p.mic.listMics().then((found) => found.find((d) => d.name.includes(checking.hardware))?.id ?? null, () => null)}
            version={() => p.info.about().then((a) => `${a.version} (${a.commit})`)}
            hasPlugin={hasPlugin(checking.hardware)}
            used={learned.find((l) => l.outputName === checking.hardware)}
            onUse={(rule) => setLearned([...learned.filter((l) => l.outputName !== rule.outputName), rule])}
            onClose={() => setView(checking.from)}
          />
        )}
        {view === "ear" && editing && (
          <EarTest
            key={editing.id} // another output took over: its test starts from scratch
            device={nameOf(editing.id)}
            playing={activeId === editing.id}
            silent={outputGain === 0}
            correction={bypass ? null : (editing.correction?.name ?? null)}
            last={editing.earTest ?? null}
            onTone={(tone) => void engine.setProbe(tone).catch(() => {})}
            onDone={(points) => {
              const date = new Date().toISOString().slice(0, 10);
              const correction = bypass ? null : (editing.correction?.name ?? null);
              setOutputs((old) => old.map((o) => (o.id === editing.id ? { ...o, earTest: { date, correction, points } } : o)));
            }}
            onSave={(name, preset) => setLibrary((old) => [...old.filter((n) => n.name !== name), { name, preset }])}
            onBack={() => setView("devices")}
            channel={editingChannel ? { label: editingChannel.label, preset: sound.presetName } : null}
            onPresets={() => {
              setView("channel");
              setPickerOpen(editingChannel?.key ?? null);
            }}
          />
        )}
      </main>
    </div>
  );
}
