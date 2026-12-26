import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { About, LearnedHeadset, HeadsetFeatures, HeadsetState, AppsApi, AudioApp, AutoEqApi, AutoEqEntry, Band, Device, HotkeyAction, Kind, LogEntry, Compressor, MicPitch, MicSnapshot, Preset, SetupApi, StartupApi, Status } from "./api";
import { unchanged } from "./api";
import EqGraph from "./EqGraph";
import { DB_RANGE, F_MAX, F_MIN, clamp, combine, formatDb, formatHz, formatPreset, frequencies, parseValue, peakDb, totalGainDb } from "./eqmath";
import { EXTRA_CHANNELS, balanceLeft, balancePull, balanceWords, deviceOnline, hasBalance, pullWords, isBroadcast, isCable, isCableInput, isOurName, isVirtualDevice, shortName, straysInto } from "./devices";
import { DEVICE_ICONS, fitLabels, iconOf, iconPath, railItems } from "./deviceicons";
import type { DeviceIcon, DeviceKind } from "./deviceicons";
import { ALERT_LEVELS, DEFAULT_ALERTS, alertSteps, batteryLabel, batteryOf, batteryWords, inDeviceName } from "./headset";
import type { Battery, BatteryAlerts } from "./headset";
import type { ExtraChannel } from "./devices";
import { EAR_BANDS, REFERENCE_DB, answer, earPreset, startEar } from "./eartest";
import type { EarAnswer, EarPoint } from "./eartest";
import { COMPRESSOR_LIMITS, DEFAULT_COMPRESSOR, DEFAULT_PITCH, exportSettings, freeName, importSettings, reservedName, settingsSummary } from "./store";
import { CLIP_DB, SOFTEN_DEFAULT, STEPS, correct, curve, outOfOrder, quietLevel, overNow, soften, softenAt, softenLabel, softenPercent, toDb, tune, voiceLevel, volumeBelow } from "./micsetup";
import type { Levels, Over, Soften, Tuned } from "./micsetup";
import type { Correction, Fader, NamedPreset, Saved, SavedChannel, SavedMic, SavedOutput } from "./store";
import type { ScreenMode, ScreenSettings } from "./screen";
import { eqIsWhy, holdLevels } from "./headroom";
import type { LevelsNow } from "./headroom";
import { shortcutOf } from "./hotkeys";
import type { Hotkey } from "./hotkeys";

const KINDS: { kind: Kind; label: string }[] = [
  { kind: "lowShelf", label: "Low shelf" },
  { kind: "peak", label: "Peak" },
  { kind: "highShelf", label: "High shelf" },
];

/** A band-table cell: reads like the graph's readout ("+4.0 dB", "2.5 kHz"), edits as a plain number. */
function NumberCell(p: { label: string; value: number; min: number; max: number; step: number; format(v: number): string; onFocus?(): void; onChange(v: number): void; title?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const before = useRef(p.value); // what Escape goes back to
  const set = (v: number) => p.onChange(Number(clamp(v, p.min, p.max).toFixed(2)));
  return (
    <input
      className="cell"
      type="text"
      inputMode="decimal"
      aria-label={p.label}
      title={p.title}
      value={draft ?? p.format(p.value)}
      onFocus={(e) => {
        before.current = p.value;
        setDraft(String(p.value));
        p.onFocus?.();
        const el = e.target;
        requestAnimationFrame(() => el.select());
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        const v = parseValue(e.target.value);
        if (v !== null) set(v);
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        // Both stay in the field, so the keyboard keeps its place. Enter shows what was understood.
        if (e.key === "Enter" || e.key === "Escape") {
          const el = e.currentTarget;
          if (e.key === "Escape" && p.value !== before.current) p.onChange(before.current);
          if (e.key === "Enter") before.current = p.value;
          setDraft(null);
          requestAnimationFrame(() => el.select());
        }
        if (e.key.toLowerCase() === "z" && e.ctrlKey) setDraft(null); // the undo below changes the value under it
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const next = Math.round((p.value + (e.key === "ArrowUp" ? 1 : -1) * p.step * (e.shiftKey ? 10 : 1)) / p.step) * p.step;
        set(next);
        setDraft(String(Number(clamp(next, p.min, p.max).toFixed(2))));
      }}
    />
  );
}

/** The button just used is about to disappear with its row: the keyboard goes on to the next one, or to `fallback`. */
function focusNext(list: Element | null, fallback: string) {
  requestAnimationFrame(() => ((list?.isConnected && list.querySelector<HTMLElement>("button")) || document.querySelector<HTMLElement>(fallback))?.focus());
}

const MORPH_MS = 360;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixLog = (a: number, b: number, t: number) => Math.exp(mix(Math.log(a), Math.log(b), t));

/** Blend between two presets. A band that exists on one side only grows from, or shrinks to, 0 dB. */
function blend(from: Preset, to: Preset, t: number): Preset {
  const count = Math.max(from.bands.length, to.bands.length);
  const bands = Array.from({ length: count }, (_, i): Band => {
    const a = from.bands[i] ?? { ...to.bands[i], gainDb: 0 };
    const b = to.bands[i] ?? { ...from.bands[i], gainDb: 0 };
    return { kind: b.kind, fc: mixLog(a.fc, b.fc, t), gainDb: mix(a.gainDb, b.gainDb, t), q: mixLog(a.q, b.q, t) };
  });
  return { preampDb: mix(from.preampDb, to.preampDb, t), bands };
}

/**
 * What the graph draws. Follows `preset` instantly while the user edits, but when `key` changes
 * (another preset or another output was loaded) the curve travels there, so the change is visible.
 */
function useMorph(preset: Preset, key: string): { shown: Preset; morphing: boolean } {
  const [shown, setShown] = useState(preset);
  const [morphing, setMorphing] = useState(false);
  const state = useRef({ key, shown: preset });
  state.current.shown = shown;

  useEffect(() => {
    const still = key === state.current.key || matchMedia("(prefers-reduced-motion: reduce)").matches;
    state.current.key = key;
    if (still) {
      setShown(preset);
      return;
    }
    const from = state.current.shown;
    const began = performance.now();
    let frame = 0;
    setMorphing(true);
    const step = (now: number) => {
      const t = Math.min(1, (now - began) / MORPH_MS);
      if (t < 1) {
        setShown(blend(from, preset, 1 - 2 ** (-10 * t))); // exponential ease-out
        frame = requestAnimationFrame(step);
      } else {
        setShown(preset);
        setMorphing(false);
      }
    };
    frame = requestAnimationFrame(step);
    // A hidden window (EarShotMixer lives in the tray) gets no animation frames, and the engine can
    // switch outputs while it's hidden. The timer makes sure the morph always ends.
    const deadline = setTimeout(() => {
      cancelAnimationFrame(frame);
      setShown(preset);
      setMorphing(false);
    }, MORPH_MS + 80);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(deadline);
      setMorphing(false);
    };
  }, [preset, key]);

  return { shown, morphing };
}

/** The middle (on a log scale) of the widest stretch of spectrum that has no band yet. */
function emptiestFrequency(bands: Band[]): number {
  const marks = [F_MIN, ...bands.map((b) => b.fc).sort((a, b) => a - b), F_MAX];
  let best = { ratio: 0, fc: 1000 };
  for (let i = 1; i < marks.length; i++) {
    const ratio = marks[i] / marks[i - 1];
    if (ratio > best.ratio) best = { ratio, fc: Math.round(Math.sqrt(marks[i] * marks[i - 1])) };
  }
  return bands.length ? best.fc : 1000;
}

const KEYS: Record<string, EarAnswer> = { "1": "quieter", "2": "same", "3": "louder" };

/** How a band came out, in words a person can act on. */
const earWords = (p: EarPoint) =>
  p.limited ? (p.deviationDb > 0 ? "very weak: never matched" : "very strong: never matched") : Math.abs(p.deviationDb) < 1 ? "as expected" : `${formatDb(Math.abs(p.deviationDb)).replace(/^\+/, "")} ${p.deviationDb > 0 ? "weak" : "strong"}`;

/**
 * The ear test: the headset plays a 1 kHz reference band, then a band under test, every two seconds;
 * the person answers until they sound the same. Everything else is silent while it runs.
 */
export function EarTest(p: {
  device: string;
  /** False: audio isn't playing on this output, so nothing can be heard. */
  playing: boolean;
  /** The Output is muted or all the way down in the Mixer. */
  silent: boolean;
  correction: string | null;
  last: { date: string; correction: string | null; points: EarPoint[] } | null;
  onTone(tone: { hz: number; db: number; referenceDb: number } | null): void;
  onDone(points: EarPoint[]): void;
  onSave(name: string, preset: Preset): void;
  onBack(): void;
  /** The channel a saved result would go on, and what it has now. */
  channel: { label: string; preset: string } | null;
  /** Open that channel's preset menu. */
  onPresets(): void;
}) {
  const [test, setTest] = useState<ReturnType<typeof startEar> | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const running = test !== null && test.band < EAR_BANDS.length;
  const tone = running ? `${EAR_BANDS[test.band]}|${test.db}` : null;
  const onTone = useRef(p.onTone);
  onTone.current = p.onTone;
  useEffect(() => {
    if (!running) return;
    onTone.current({ hz: EAR_BANDS[test.band], db: test.db, referenceDb: REFERENCE_DB });
  }, [tone]); // eslint-disable-line react-hooks/exhaustive-deps
  // Whatever ends the test (an answer, Stop, leaving the page) gives the audio back.
  useEffect(() => void (!running && onTone.current(null)), [running]);
  useEffect(() => () => onTone.current(null), []);
  // The output stopped halfway: the rest would be answered in silence.
  useEffect(() => void (!p.playing && setTest((t) => (t && t.band < EAR_BANDS.length ? null : t))), [p.playing]);
  const reply = useRef((_: EarAnswer) => {});
  reply.current = (heard) => {
    if (!test || !running) return;
    const next = answer(test, heard);
    setTest(next);
    if (next.band >= EAR_BANDS.length) p.onDone(next.points);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => KEYS[e.key] && !(e.target as HTMLElement).closest("input, select, textarea") && reply.current(KEYS[e.key]);
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  const points = test && !running ? test.points : p.last?.points;
  const name = `Ear test, ${p.device}`;
  const fix = earPreset(points ?? []);
  const start = () => {
    setSaved(null);
    setTest(startEar());
  };
  return (
    <div className="page ear">
      {running ? (
        <section className="ear-run" aria-live="polite">
          <p className="cap">
            Band {test.band + 1} of {EAR_BANDS.length} · {formatHz(EAR_BANDS[test.band])}
          </p>
          <div className="ear-progress" aria-hidden="true">
            {EAR_BANDS.map((hz, i) => (
              <i key={hz} className={i < test.band ? "is-done" : i === test.band ? "is-now" : ""} />
            ))}
          </div>
          <p className="ear-question">Was the second sound quieter, the same, or louder than the first?</p>
          <div className="ear-answers">
            {(["quieter", "same", "louder"] as const).map((heard, i) => (
              <button key={heard} className="button" onClick={() => reply.current(heard)}>
                {heard === "same" ? "About the same" : `Second was ${heard}`}
                <kbd>{i + 1}</kbd>
              </button>
            ))}
          </div>
          <p className="hint">The pair repeats every two seconds, so take your time. It plays again from the first sound after each answer.</p>
          <div className="actions">
            <button className="button" onClick={() => setTest(null)}>
              Stop
            </button>
          </div>
        </section>
      ) : (
        <>
          {points && (
            <>
              <h2>{test ? "What it found" : `Last run, ${p.last?.date}`}</h2>
              <p className="hint">
                {!fix.bands.length
                  ? "Nothing stands out: the headset sounds even on your ears, so there is nothing to fix."
                  : saved
                    ? `Saved as "${saved}". It plays once you pick it on a channel${p.channel ? `, where it replaces ${p.channel.label}'s ${p.channel.preset}` : ""}.`
                    : "Weak means you needed more of that band than a typical ear does. A preset made from this fills the dips and tames the peaks, at most 6 dB each."}
              </p>
              <div className="actions actions-tight">
                {fix.bands.length > 0 &&
                  (saved && p.channel ? (
                    <button className="button button-primary" onClick={p.onPresets}>
                      Open {p.channel.label} presets
                    </button>
                  ) : (
                    <button className="button button-primary" disabled={!!saved} onClick={() => (p.onSave(name, fix), setSaved(name))}>
                      Save as a preset
                    </button>
                  ))}
                <button className="button" disabled={!p.playing || p.silent} onClick={start}>
                  Run again
                </button>
                <button className="button button-quiet" onClick={p.onBack}>
                  Back to Devices
                </button>
              </div>
              <ul className="group group-below">
                {points.map((point) => (
                  <li key={point.hz} className="row row-short">
                    <span className="row-title">{formatHz(point.hz)}</span>
                    <span className={`row-detail${Math.abs(point.deviationDb) >= 3 || point.limited ? " is-strong" : ""}`}>{earWords(point)}</span>
                  </li>
                ))}
              </ul>
              <h2>About the test</h2>
            </>
          )}
          <p className="hint">
            The headset plays two bursts of noise: a reference, then a higher or lower band. You say whether the second was quieter, the same or
            louder, until they match. Eight bands, two or three minutes. It measures your headset on your ears, pads and all, against how a typical
            ear hears. Rough by nature: two runs differ by a few dB.
          </p>
          {!p.playing ? (
            <p className="notice">Audio isn't playing on {p.device}. Start it in Devices, then come back.</p>
          ) : p.silent ? (
            <p className="notice">The Output is muted or turned all the way down in the Mixer. Turn it up, then come back.</p>
          ) : (
            <p className="hint">
              Everything else goes quiet while it runs. Set the volume where you usually listen; the reference is soft, so turn it up if you can
              barely hear it. {p.correction ? `${p.correction} stays on, so this measures what is left after it.` : "No headphone correction is on."}
            </p>
          )}
          {!points && (
            <div className="actions">
              <button className="button button-primary" disabled={!p.playing || p.silent} onClick={start}>
                Start the test
              </button>
              <button className="button button-quiet" onClick={p.onBack}>
                Back to Devices
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** A blind A/B in place of the editor: the curve would give away which is which. */
export function BlindTest(p: {
  names: [string, string];
  /** dB each one is turned by to match the other. */
  matchDb: [number, number];
  playing: 0 | 1;
  revealed: boolean;
  /** False: audio is stopped, so nothing can be heard. */
  playingAudio: boolean;
  /** The channel's name when it is muted or all the way down, so neither can be heard. */
  silent: string | null;
  /** Missing: it isn't muted. */
  onUnmute?(): void;
  accent: string;
  onPlay(i: 0 | 1): void;
  onReveal(): void;
  onEnd(keep: 0 | 1 | null): void;
}) {
  const swap = useRef(() => {});
  swap.current = () => p.onPlay(p.playing ? 0 : 1);
  useEffect(() => {
    // Space swaps from anywhere on the page, the two cards included. On any other button it clicks that button.
    const key = (e: KeyboardEvent) => {
      const at = (e.target as HTMLElement).closest("button, input, select, textarea");
      if (e.key !== " " || (at && !at.matches(".blind-choice"))) return;
      e.preventDefault();
      swap.current();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const turned = (db: number) => (db < -0.05 ? `turned down ${formatDb(-db).replace(/^\+/, "")} to match` : "at its own level");
  return (
    <div className="page blind" style={{ "--accent": p.accent } as React.CSSProperties}>
      <section className="blind-panel" aria-label="Blind comparison">
        <div className="blind-choices" role="radiogroup" aria-label="Playing">
          {([0, 1] as const).map((i) => (
            <button key={i} role="radio" aria-checked={p.playing === i} className="blind-choice" onClick={() => p.onPlay(i)}>
              <span className="blind-number">{i + 1}</span>
              <span className="blind-name">{p.revealed ? p.names[i] : p.playing !== i ? "\u00a0" : p.silent || !p.playingAudio ? "No sound" : "Playing"}</span>
              {p.revealed && <span className="blind-detail">{turned(p.matchDb[i])}</span>}
            </button>
          ))}
        </div>
        <button className="button button-primary blind-swap" autoFocus onClick={() => swap.current()}>
          Swap to {p.playing ? 1 : 2}
          <kbd>Space</kbd>
        </button>
        <p className="hint">
          {p.playingAudio && p.silent ? (
            p.onUnmute ? (
              <>
                {p.silent} is muted, so neither one can be heard.{" "}
                <button className="link" onClick={p.onUnmute}>
                  Unmute it
                </button>
              </>
            ) : (
              `${p.silent} is turned all the way down in the Mixer, so neither one can be heard.`
            )
          ) : p.playingAudio
            ? "Both play at the same loudness. Listen to the same passage on each and pick the one you'd keep."
            : "Audio is stopped, so neither one can be heard. Start it in Devices."}
        </p>
        <div className="actions">
          <button className="button" onClick={() => p.onEnd(0)}>
            Keep 1
          </button>
          <button className="button" onClick={() => p.onEnd(1)}>
            Keep 2
          </button>
          <button className="button" onClick={() => p.onEnd(null)}>
            Keep neither
          </button>
          {!p.revealed && (
            <button className="button button-quiet" onClick={p.onReveal}>
              Show names
            </button>
          )}
        </div>
        <p className="hint">Keeping one loads it at its own level and shows you which it was. Keeping neither puts your sound back.</p>
      </section>
    </div>
  );
}

const GRAPH_HELP: [string, string][] = [
  ["Add", "Double-click empty space"],
  ["Move", "Drag"],
  ["Width", "Scroll over a point"],
  ["Type", "Right-click a point"],
  ["Remove", "Double-click a point"],
];

export function Equalizer(p: {
  preset: Preset;
  /** The headphone correction under this sound preset, drawn for reference. Not editable here. */
  correction: Preset | undefined;
  bypass: boolean;
  /** The channel's colour. */
  accent: string;
  morphKey: string;
  spectrum(): Promise<number[] | null>;
  onAnalysing(on: boolean): void;
  onPreset(preset: Preset): void;
  /** Takes the last change back. Null: there is nothing to take back. */
  onUndo: (() => void) | null;
  /** The channel is muted in the Mixer, which this page would otherwise not show. */
  muted?: { label: string; unmute(): void };
  /** Without it (the mic EQ) there is nothing to browse. */
  onBrowsePresets?(): void;
  /** Loud plays presets without their negative preamp. Left out for the mic, which has no such switch. */
  loud?: boolean;
  onLoud?(): void;
  onEqOn?(): void;
  /** The mic's: Mic volume is the gain right before the bands, so it stands in for the preamp. `over`: how far the voice itself just went over full scale, in dB. */
  volume?: { db: number; over: number; onChange(db: number): void };
  /** The channel's own, which runs before this EQ. The mic has its controls elsewhere on its page. */
  compressor?: Parameters<typeof CompressorStrip>[0];
  /** The channel's place in the mix, for the notice about full scale. `settings`: a new object whenever something that shapes the mix changes. */
  mix?: { channel: string; playing: boolean; levels(): Promise<LevelsNow>; settings: unknown };
  /** Chat's noise removal; left out on every other channel. */
  noiseRemoval?: { strength: number; at48k: boolean; onChange(strength: number): void };
}) {
  const { preset, onPreset } = p;
  // The engine only taps the audio for the analyser while this page is up.
  useEffect(() => {
    p.onAnalysing(true);
    return () => p.onAnalysing(false);
  }, [p.onAnalysing]);
  const onUndo = useRef(p.onUndo);
  onUndo.current = p.onUndo;
  useEffect(() => {
    // Ctrl+Z anywhere on the page, except where text is typed that has an undo of its own.
    const key = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z" || (e.target as HTMLElement).closest(".text")) return;
      e.preventDefault();
      onUndo.current?.();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const [selected, setSelected] = useState<number | null>(null);
  // The table waits under a closed Advanced: closed on every start, never saved, and a point picked on the graph doesn't open it.
  const [advanced, setAdvanced] = useState(false);
  const { shown, morphing } = useMorph(preset, p.morphKey);
  useEffect(() => setSelected(null), [p.morphKey]);

  const setBand = (i: number, b: Band) => onPreset({ ...preset, bands: preset.bands.map((old, j) => (j === i ? b : old)) });
  const add = (b: Band) => {
    onPreset({ ...preset, bands: [...preset.bands, b] });
    setSelected(preset.bands.length);
  };
  const remove = (i: number) => {
    onPreset({ ...preset, bands: preset.bands.filter((_, j) => j !== i) });
    setSelected(null);
  };
  // Only for the hint that the preamp makes room for the boosts: whether the mix really goes over full scale is measured.
  const peak = useMemo(() => peakDb(combine(p.correction, preset)), [preset, p.correction]);
  // Not in Loud: it counts on the limiter, and the engine skips the preamp cut the link would make.
  const over = useMixOver(p.mix, !p.loud && !p.bypass);
  const lowerPreamp = over && Math.max(-DB_RANGE, Math.round((preset.preampDb - over.db - 1) * 10) / 10); // 1 dB more, to where the limiter starts

  // With more bands than fit, the one picked on the graph comes into view. Sideways only: the page stays put.
  const columns = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const at = columns.current;
    const th = at?.querySelector<HTMLElement>("th.is-selected");
    if (!at || !th) return;
    const [left, right] = [th.offsetLeft - 14, th.offsetLeft + th.offsetWidth + 14];
    if (left < at.scrollLeft) at.scrollLeft = left;
    else if (right > at.scrollLeft + at.clientWidth) at.scrollLeft = right - at.clientWidth;
  }, [selected, advanced]);

  const col = (i: number) => (selected === i ? "is-selected" : undefined);
  const cell = (i: number, what: string, value: number, min: number, max: number, step: number, format: (v: number) => string, set: (v: number) => void) => (
    <td key={i} className={col(i)}>
      <NumberCell label={`Band ${i + 1} ${what}`} value={value} min={min} max={max} step={step} format={format} onFocus={() => setSelected(i)} onChange={set} />
    </td>
  );
  const empty = preset.bands.length === 0;

  return (
    <div className="eq" style={{ "--accent-channel": p.accent } as React.CSSProperties}>
      <div className="eq-card">
      <div className="eq-stage">
        <EqGraph
          preset={morphing ? shown : preset}
          base={p.correction}
          selected={selected}
          bypass={p.bypass}
          accent={p.accent}
          interactive={!morphing}
          spectrum={p.spectrum}
          onSelect={setSelected}
          onChange={setBand}
          onRemove={remove}
          onAdd={add}
        />
        {preset.bands.length === 0 && !morphing && (
          <p className="graph-empty">
            <span className="cap">Flat · double-click the graph to add a band</span>
            {p.onBrowsePresets && (
              <button className="link" onClick={p.onBrowsePresets}>
                Choose a preset
              </button>
            )}
          </p>
        )}
      </div>

      <div className="eq-foot">
        <details
          className="fold eq-advanced"
          open={advanced}
          onToggle={(e) => {
            setAdvanced(e.currentTarget.open);
            showOpened(e);
          }}
        >
          <summary>
            Advanced
            {!advanced && preset.preampDb !== 0 && (
              <span className="eq-preamp" title="Turns everything down (or up) before the bands">
                Preamp {formatDb(preset.preampDb)}
              </span>
            )}
          </summary>
          <div className="bands">
            <div className="bands-scroll" hidden={empty} ref={columns}>
            <table>
              <thead>
                <tr>
                  <th scope="row" className="cap">Band</th>
                  {preset.bands.map((_, i) => (
                    <th key={i} scope="col" className={col(i)}>
                      <span className="band-head">
                        <button className="band-pick" onClick={() => setSelected(i)} aria-pressed={selected === i} aria-label={`Select band ${i + 1}`}>
                          {i + 1}
                        </button>
                        <button className="icon-button is-danger" onClick={() => remove(i)} aria-label={`Remove band ${i + 1}`} title="Remove band">
                          <svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg>
                        </button>
                      </span>
                    </th>
                  ))}
                  <th className="bands-spacer" aria-hidden="true" />
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row" className="cap">Type</th>
                  {preset.bands.map((b, i) => (
                    <td key={i} className={col(i)}>
                      <select className="cell" value={b.kind} aria-label={`Band ${i + 1} type`} onFocus={() => setSelected(i)} onChange={(e) => setBand(i, { ...b, kind: e.target.value as Kind })}>
                        {KINDS.map((k) => (
                          <option key={k.kind} value={k.kind}>
                            {k.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  ))}
                  <td className="bands-spacer" />
                </tr>
                <tr>
                  <th scope="row" className="cap">Freq</th>
                  {preset.bands.map((b, i) => cell(i, "frequency", b.fc, F_MIN, F_MAX, 1, formatHz, (fc) => setBand(i, { ...b, fc })))}
                  <td className="bands-spacer" />
                </tr>
                <tr>
                  <th scope="row" className="cap">Gain</th>
                  {preset.bands.map((b, i) => cell(i, "gain", b.gainDb, -DB_RANGE, DB_RANGE, 0.1, formatDb, (gainDb) => setBand(i, { ...b, gainDb })))}
                  <td className="bands-spacer" />
                </tr>
                <tr>
                  <th scope="row" className="cap" title="How narrow the band is: higher touches less around it">Q</th>
                  {preset.bands.map((b, i) => cell(i, "width (Q)", b.q, 0.1, 10, 0.01, (q) => q.toFixed(2), (q) => setBand(i, { ...b, q })))}
                  <td className="bands-spacer" />
                </tr>
              </tbody>
            </table>
            </div>
            {/* Outside the scrolling columns: these are about the whole curve and stay in reach with ten bands. */}
            <div className="bands-side">
              <div className="bands-actions">
              <button className="button" onClick={() => add({ kind: "peak", fc: emptiestFrequency(preset.bands), gainDb: 0, q: 1.41 })}>
                Add band
              </button>
              </div>
              {!p.volume && <div className="bands-preamp">
                <span className="cap" title="Turns everything down (or up) before the bands">Preamp</span>
                <NumberCell label="Preamp" title="Turns everything down (or up) before the bands" value={preset.preampDb} min={-DB_RANGE} max={DB_RANGE} step={0.1} format={formatDb} onChange={(preampDb) => onPreset({ ...preset, preampDb })} />
              </div>}
            </div>
          </div>
        </details>
        {/* Outside the fold: both stay in reach whether it is open or not. */}
        <div className="eq-foot-actions">
          <InfoTip label="How to use the graph">
            <ul className="info-rows eq-info">
              {GRAPH_HELP.map(([what, how]) => (
                <li key={what}>
                  <b>{what}</b>
                  <span>{how}</span>
                </li>
              ))}
            </ul>
          </InfoTip>
          <button className="button" disabled={!p.onUndo} onClick={() => p.onUndo?.()} title="Undo the last change (Ctrl+Z)">
            Undo
          </button>
        </div>
      </div>
      </div>

      {/* Always takes its row, so the graph doesn't resize under the pointer mid-drag. */}
      <div className="eq-notice">
        {p.muted ? (
          <p className="notice">
            {p.muted.label} is muted, so nothing here can be heard.
            <button className="link" onClick={p.muted.unmute}>
              Unmute it
            </button>
          </p>
        ) : p.bypass ? (
          <p className="notice">
            The EQ is off for every channel, headphone correction included.
            <button className="link" onClick={p.onEqOn}>
              Turn it on
            </button>
          </p>
        ) : over ? (
          <p className="notice">
            The sound peaked {formatDb(over.db)} above full scale. The limiter catches it, but loud passages will sound squashed.
            {!over.eq ? (
              ` The EQ isn't the main reason: lower ${p.compressor?.settings.on && p.compressor.settings.makeupDb > 0 ? "Boost below or " : ""}a channel's volume in the Mixer.`
            ) : lowerPreamp! < preset.preampDb && (
              <button className="link" onClick={() => onPreset({ ...preset, preampDb: lowerPreamp! })}>
                Lower preamp to {formatDb(lowerPreamp!)}
              </button>
            )}
          </p>
        ) : p.onLoud && !p.loud && preset.preampDb <= -1 && peak <= 0.05 ? (
          <p className="hint eq-level">
            Plays {formatDb(-preset.preampDb).replace(/^\+/, "")} quieter so the boosts don't distort. Turn your volume up, or{" "}
            <button className="link" onClick={p.onLoud}>
              switch every channel to Loud
            </button>
            .
          </p>
        ) : p.volume ? (
          // Measured, not read off the curve: a voice is far below full scale, and the compressor is before the bands.
          p.volume.over > 0 && (
            <p className="notice">
              Your voice peaked {formatDb(p.volume.over)} above full scale. The limiter catches it, but loud passages will sound distorted.
              {p.volume.db > -12 && (
                <button className="link" onClick={() => p.volume!.onChange(volumeBelow(p.volume!.db, p.volume!.over))}>
                  Lower Mic volume to {formatMicVolume(volumeBelow(p.volume.db, p.volume.over))}
                </button>
              )}
            </p>
          )
        ) : null}
      </div>

      {/* Chat's: RNNoise on the others' voices, before the compressor (issue #20). It runs at 48 kHz only; at another rate it reads Off and the saved strength waits. */}
      {p.noiseRemoval && (
        <SliderStrip
          title={NOISE_REMOVAL}
          caption={p.noiseRemoval.at48k ? "Fans, keys and hum from the others. Can also dull music and stream sound" : "Needs EarShotMixer Chat at 48 kHz in Windows"}
          disabled={!p.noiseRemoval.at48k}
          value={p.noiseRemoval.at48k ? p.noiseRemoval.strength : 0}
          min={0}
          max={1}
          step={0.05}
          reset={0}
          format={formatStrength}
          onChange={p.noiseRemoval.onChange}
        />
      )}
      {p.compressor && <CompressorStrip {...p.compressor} />}
    </div>
  );
}

/**
 * The channel's presets, opened from its toolbar: pick one, save the current sound, import, copy.
 * A popover rather than a page, so choosing a sound never takes you away from the curve it changes.
 */
export function PresetPicker(p: {
  /** The channel it belongs to. */
  label: string;
  /** In a Mixer strip: a plain button there, and a menu that floats over the strips. */
  strip: boolean;
  open: boolean;
  onOpen(open: boolean): void;
  builtin: NamedPreset[];
  library: NamedPreset[];
  current: string;
  sound: Preset;
  onLoad(named: NamedPreset): void;
  onFlat(): void;
  /** Resolves to what to tell the person about filters that were left out, or null. */
  onImport(name: string, text: string): Promise<string | null>;
  onSave(name: string): void;
  onDelete(name: string): void;
  /** The preset just deleted or replaced. `onLost(true)` brings it back, `onLost(false)` lets it go. */
  lost: { text: string } | null;
  onLost(back: boolean): void;
  onDevices(): void;
  /** The output that is playing and the preset this channel loads whenever it plays. Null: audio is stopped. */
  device: { name: string; rule: string | null } | null;
  onRule(name: string | null): void;
  /** The apps on this channel: the open ones (null: audio is stopped), and app and preset of each rule. */
  apps: { open: string[] | null; rules: [app: string, preset: string][] };
  onAppRule(app: string, name: string | null): void;
  onCompare(a: NamedPreset, b: NamedPreset): void;
}) {
  const [name, setName] = useState("");
  const all: NamedPreset[] = [{ name: "Flat", preset: { preampDb: 0, bands: [] } }, ...p.builtin, ...p.library];
  const firstPick = all.find((n) => n.name === p.current.replace(/ \(edited\)$/, ""))?.name ?? "Flat";
  const [pair, setPair] = useState<[string, string]>([firstPick, all.find((n) => n.name !== firstPick)!.name]);
  const [error, setError] = useState<string>();
  const errorNote = useRef<HTMLParagraphElement>(null);
  // It stands last in a menu that scrolls, below the fold otherwise.
  useEffect(() => void errorNote.current?.scrollIntoView({ block: "nearest" }), [error]);
  const [copied, setCopied] = useState(false);
  const [app, setApp] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // In the Mixer it hangs from a narrow strip that scrolls and clips, so it is placed on the window instead.
  useLayoutEffect(() => {
    if (!p.open || !p.strip) return;
    const place = () => {
      const from = trigger.current!.getBoundingClientRect();
      const style = box.current!.style;
      style.left = `${Math.max(12, Math.min(from.left, window.innerWidth - box.current!.offsetWidth - 12))}px`;
      style.top = `${from.bottom + 6}px`;
      style.maxHeight = `${window.innerHeight - from.bottom - 18}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [p.open, p.strip]);
  const close = (refocus = true) => {
    p.onOpen(false);
    p.onLost(false);
    if (refocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!p.open) return;
    setError(undefined);
    setPair([firstPick, all.find((n) => n.name !== firstPick)!.name]);
    (box.current?.querySelector<HTMLElement>(".preset-row.is-current") ?? box.current?.querySelector<HTMLElement>(".preset-row"))?.focus();
    const outside = (e: PointerEvent) => box.current?.contains(e.target as Node) || trigger.current?.contains(e.target as Node) || close(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [p.open]); // eslint-disable-line react-hooks/exhaustive-deps

  const taken = reservedName(name.trim());
  // "hd600 WARM" is the one they already have, not a second preset beside it.
  const existing = p.library.find((n) => n.name.toLowerCase() === name.trim().toLowerCase());
  const base = p.current.replace(/ \(edited\)$/, "");
  const editedOwn = p.current !== base && p.library.some((n) => n.name === base);
  const flat = p.current === "Flat";
  /** What is loaded is a preset as it was saved, so a rule can name it. */
  const saved = p.current === base && (flat || [...p.builtin, ...p.library].some((n) => n.name === base));
  const addable = (p.apps.open ?? []).filter((name) => !p.apps.rules.some(([ruled, preset]) => ruled === name && preset === base));
  const onFlat = p.current.replace(/ \(edited\)$/, "") === "Flat";
  const row = (named: NamedPreset, removable: boolean) => {
    const current = p.current.replace(/ \(edited\)$/, "") === named.name;
    return (
      <li key={named.name} className="preset-item">
        <button
          className={`preset-row${current ? " is-current" : ""}`}
          aria-current={current || undefined}
          onClick={() => {
            p.onLoad(named);
            close();
          }}
        >
          <span className="row-title">{named.name}</span>
          <span className="row-detail">
            {current && p.current.endsWith(" (edited)") ? "edited" : named.about ?? `${named.preset.bands.length} ${named.preset.bands.length === 1 ? "band" : "bands"}`}
          </span>
        </button>
        {removable && (
          <button className="icon-button is-danger" onClick={() => p.onDelete(named.name)} aria-label={`Delete ${named.name}`} title="Delete">
            <svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg>
          </button>
        )}
      </li>
    );
  };

  return (
    <div className={`picker-anchor${p.strip ? " is-strip" : ""}`}>
      <button ref={trigger} className="button preset-trigger" aria-label={p.strip ? `Preset for ${p.label}: ${p.current}` : undefined} aria-haspopup="dialog" aria-expanded={p.open} onClick={() => p.onOpen(!p.open)}>
        {!p.strip && <span className="preset-trigger-label">Preset</span>}
        <span className="preset-trigger-name">{p.current}</span>
        <svg className="chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
      </button>
      {p.open && (
        // Tabbing out closes it: left open it would cover the page the keyboard is now on.
        <div ref={box} className="popover" role="dialog" aria-label={`Presets for ${p.label}`} onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && e.relatedTarget !== trigger.current && close(false)}>
          <h3 className="cap">Built in</h3>
          <ul className="preset-list">
            <li className="preset-item">
              <button
                className={`preset-row${onFlat ? " is-current" : ""}`}
                aria-current={onFlat || undefined}
                onClick={() => {
                  p.onFlat();
                  close();
                }}
              >
                <span className="row-title">Flat</span>
                <span className="row-detail">{onFlat && !flat ? "edited" : "no change"}</span>
              </button>
            </li>
            {p.builtin.map((named) => row(named, false))}
          </ul>
          <h3 className="cap">Yours</h3>
          {p.library.length > 0 ? <ul className="preset-list">{p.library.map((named) => row(named, true))}</ul> : <p className="hint">Nothing saved yet. Tune a curve, then name it below.</p>}
          {p.lost && (
            <p className="notice" role="status">
              {p.lost.text}
              <button key={p.lost.text} className="link" autoFocus onClick={() => (p.onLost(true), trigger.current?.focus())}>
                Undo
              </button>
            </p>
          )}
          {editedOwn && (
            <button className="button" onClick={() => p.onSave(base)}>
              Save changes to “{base}”
            </button>
          )}
          <form
            className="row-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim() || taken) return;
              p.onSave(existing?.name ?? name.trim());
              setName("");
            }}
          >
            <input className="text" placeholder={editedOwn ? "Or save it under a new name" : "Name the current sound"} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} aria-label="Preset name" />
            <button className="button" disabled={!name.trim() || taken}>
              {existing ? "Replace" : "Save"}
            </button>
          </form>
          {existing && (
            <p className="hint" role="status">
              You already have “{existing.name}”. This puts the current sound in its place.
            </p>
          )}
          {taken && (
            <p className="hint" role="status">
              That name belongs to a built-in preset. Add a word, like “{freeName(p.library, `My ${name.trim().replace(/ \(edited\)$/, "")}`)}”.
            </p>
          )}
          <h3 className="cap">When an app opens</h3>
          {p.apps.rules.length > 0 && (
            <ul className="app-rules">
              {p.apps.rules.map(([app, preset]) => (
                <li key={app}>
                  <span className="row-title" title={app}>{app}</span>
                  <span className="row-detail" title={preset}>loads {preset}</span>
                  <button type="button" className="icon-button is-danger" onClick={() => p.onAppRule(app, null)} aria-label={`Stop loading ${preset} for ${app}`} title="Stop loading it">
                    <svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {addable.length > 0 && saved && (
            <form
              className="app-rule-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (addable.includes(app)) p.onAppRule(app, base);
                setApp("");
              }}
            >
              <select aria-label={`App that loads ${base}`} value={addable.includes(app) ? app : ""} onChange={(e) => setApp(e.target.value)}>
                <option value="" disabled>
                  Choose an app
                </option>
                {addable.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
              <button className="button" disabled={!addable.includes(app)}>
                Load {base}
              </button>
            </form>
          )}
          <p className="hint">
            {!saved
              ? "Save this sound as a preset first: an app loads a saved preset."
              : !p.apps.open
                ? "Start audio to pick an app."
                : addable.length > 0 || p.apps.rules.length > 0
                  ? `Closing the app brings back the sound ${p.label} had before.`
                  : `Open the game first. Apps on ${p.label} show up here once they make sound.`}
          </p>
          <h3 className="cap">On this device</h3>
          {!p.device ? (
            <p className="hint">Start audio to give the device it plays on a preset of its own.</p>
          ) : (
            (() => {
              const on = p.device.rule === base;
              return (
                <>
                  <label className={`device-rule${!saved && !on ? " is-disabled" : ""}`}>
                    <span className="row-title">
                      Load {base} whenever {p.device.name} plays
                    </span>
                    <input type="checkbox" role="switch" className="switch" checked={on} disabled={!saved && !on} onChange={(e) => p.onRule(e.target.checked ? base : null)} />
                  </label>
                  <p className="hint">
                    {p.device.rule && !on ? (
                      <>
                        {p.device.name} loads {p.device.rule} now. Switching this on replaces it, or{" "}
                        <button className="link" onClick={() => p.onRule(null)}>
                          stop loading it
                        </button>
                        .
                      </>
                    ) : on && !saved ? (
                      "Your edit stays until another preset loads."
                    ) : saved ? (
                      "To give another device its own preset, press Play here on it in Devices, then come back."
                    ) : (
                      "Save this sound as a preset first: a device loads a saved preset."
                    )}
                  </p>
                </>
              );
            })()
          )}
          <details className="fold">
            <summary>Compare two presets blind</summary>
          <form
            className="compare-form"
            onSubmit={(e) => {
              e.preventDefault();
              const [a, b] = pair.map((n) => all.find((x) => x.name === n));
              if (a && b && a !== b) p.onCompare(a, b);
            }}
          >
            {[0, 1].map((i) => (
              <select key={i} aria-label={i ? "Second preset" : "First preset"} value={pair[i]} onChange={(e) => setPair(i ? [pair[0], e.target.value] : [e.target.value, pair[1]])}>
                {all.map((n) => (
                  <option key={n.name}>{n.name}</option>
                ))}
              </select>
            ))}
            <button className="button" disabled={pair[0] === pair[1]}>
              Start
            </button>
          </form>
          {p.current.endsWith(" (edited)") && <p className="hint">Your unsaved edit isn't in these lists. Save it above to compare it.</p>}
          <p className="hint">Plays the two as 1 and 2 in a random order, at the same loudness, so the louder one can't win by being louder.</p>
          </details>
          <details className="fold">
            <summary>Import or copy</summary>
          <div className="popover-actions">
            <label className="button">
              Import file
              <input
                type="file"
                accept=".txt,text/plain"
                className="visually-hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = ""; // so picking the same file again still fires
                  if (!file) return;
                  setError(undefined);
                  file.text().then((text) => p.onImport(file.name.replace(/(\s*ParametricEQ)?\.txt$/i, ""), text)).then((skipped) => (skipped ? setError(skipped) : close()), (err) => setError(String(err.message ?? err)));
                }}
              />
            </label>
            <button
              className="button"
              onClick={() => navigator.clipboard.writeText(formatPreset(p.sound)).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)), (err) => setError(String(err.message ?? err)))}
            >
              {copied ? "Copied" : "Copy as text"}
            </button>
          </div>
          <p className="hint">
            Files and text in Equalizer APO format, the one Peace and AutoEq use. Your headphones' own correction lives in{" "}
            <button
              className="link"
              onClick={() => {
                close(false);
                p.onDevices();
              }}
            >
              Devices
            </button>
            .
          </p>
          </details>
          {error && <p className="notice" role="status" ref={errorNote}>{error}</p>}
        </div>
      )}
    </div>
  );
}

/** The AutoEq search: measured corrections for a headphone model, one of which the output can carry. */
function CorrectionPicker(p: { autoEq: AutoEqApi; current: Correction | null; /** The headset's own name, to start from. */ model: string; onPick(entry: AutoEqEntry): Promise<void> }) {
  const [query, setQuery] = useState(p.model);
  const [index, setIndex] = useState<AutoEqEntry[]>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState<string>();
  useEffect(() => {
    if (query.trim().length < 2 || index) return;
    p.autoEq.index().then(setIndex, (e) => setError(String(e.message ?? e)));
  }, [query, index, p.autoEq]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const results = useMemo(
    () => (index && query.trim().length >= 2 ? index.filter((e) => words.every((w) => e.name.toLowerCase().includes(w))).slice(0, 40) : []),
    [index, query],
  );
  return (
    <div className="picker">
      <input className="text text-search" type="search" autoFocus placeholder="Search by model, e.g. AirPods Pro" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search headphones" />
      <p className="hint">Pick the model you wear, not one you like the sound of. If the headset has its own EQ, switch it off or the two stack.</p>
      {error && <p className="notice">{error}</p>}
      {query.trim().length >= 2 && !index && !error && <p className="hint">Loading the headphone list…</p>}
      {index && query.trim().length >= 2 && results.length === 0 && <p className="hint">No model matches “{query}”. Try fewer words.</p>}
      {results.length > 0 && (
        <ul className="group">
          {results.map((entry) => (
            <li key={entry.path} className={`row${p.current?.path === entry.path ? " is-current" : ""}`}>
              <svg className="check" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.5 5 9l4.5-5.5" /></svg>
              <span className="row-title">{entry.name}</span>
              <span className="row-detail">{entry.source}</span>
              {p.current?.path === entry.path && loading !== entry.path ? (
                <span className="row-state">In use</span>
              ) : (
                <button
                  className="link"
                  disabled={loading === entry.path}
                  onClick={() => {
                    setLoading(entry.path);
                    setError(undefined);
                    p.onPick(entry)
                      .catch((e) => setError(`Couldn't download that correction (${e.message ?? e}). Check your connection and try again.`))
                      .finally(() => setLoading(undefined));
                  }}
                >
                  {loading === entry.path ? "Loading…" : "Use"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A headset's battery: the mark and the figure, amber when low, a bolt while charging, struck out when off.
 * `away`: it stands under another device, so it says whose it is.
 */
export function BatteryChip(p: { battery: Battery; device: string; away?: boolean }) {
  const b = p.battery;
  const words = batteryWords(b);
  const title = batteryLabel(p.device, b);
  return (
    <span className={`battery is-${b.kind}${b.kind === "level" && b.low ? " is-low" : ""}${p.away ? " battery-away" : ""}`} role="img" aria-label={title} title={title}>
      <svg viewBox="0 0 20 12" aria-hidden="true">
        <path d="M3 1.5h12A1.5 1.5 0 0 1 16.5 3v6a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 9V3A1.5 1.5 0 0 1 3 1.5zM18.5 4.5v3" />
        {b.kind === "level" && <rect x="3.5" y="3.5" width={Math.max(1, (b.percent / 100) * 11)} height="5" rx="0.5" />}
        {b.kind === "charging" && <path className="battery-bolt" d="M9.8 2.8 6.6 6.5h4.8L8.2 9.2" />}
        {b.kind === "off" && <path d="M5.5 8.5l7-5" />}
      </svg>
      <span>{p.away ? `${p.device} is off` : words}</span>
    </span>
  );
}

/**
 * A device's icon, line art from deviceicons.ts. Under a headset's a bar as long as its battery is full, or a bolt while
 * it charges; struck out when it is off. The words are in the label of the button around it.
 */
export function DeviceIconSvg(p: { icon: DeviceIcon; battery?: Battery | null }) {
  const b = p.battery;
  const icon = (
    <svg className="device-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={b?.kind === "off" ? `${iconPath(p.icon)}M2 2l12 12` : iconPath(p.icon)} />
    </svg>
  );
  if (!b || b.kind === "off") return icon;
  return (
    <span className="device-mark">
      {icon}
      <span className={`battery-bar is-${b.kind}${b.kind === "level" && b.low ? " is-low" : ""}`} aria-hidden="true">
        {b.kind === "level" ? (
          <i style={{ width: `${b.percent}%` }} />
        ) : (
          <svg viewBox="0 0 8 9">
            <path d="M5 0 1 5.2h2.4L2.6 9 7 3.6H4.4z" />
          </svg>
        )}
      </span>
    </span>
  );
}

/**
 * A small panel hung from a button: Escape and a click outside close it and give the focus back to
 * the button, as in PresetPicker. `open` false renders nothing.
 */
function usePopover(open: boolean, onClose: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    (box.current?.querySelector<HTMLElement>("[aria-pressed=true], button:not(:disabled)") ?? box.current)?.focus();
    const shut = (refocus: boolean) => {
      close.current();
      if (refocus) trigger.current?.focus();
    };
    const outside = (e: PointerEvent) => box.current?.contains(e.target as Node) || trigger.current?.contains(e.target as Node) || shut(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), shut(true));
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);
  /** Close after a pick, focus back on the button. */
  const done = () => {
    close.current();
    trigger.current?.focus();
  };
  return { box, trigger, done };
}

/** The icon button in a DeviceOrder row, and its 6 x 2 grid of icons. */
function IconPick(p: { name: string; icon: DeviceIcon; battery: Battery | null; open: boolean; onOpen(open: boolean): void; onPick(icon: DeviceIcon): void }) {
  const { box, trigger, done } = usePopover(p.open, () => p.onOpen(false));
  return (
    <span className="icon-pick">
      <button ref={trigger} className="device-button" data-icon={p.icon} aria-label={`Change the icon of ${p.name}`} aria-expanded={p.open} title="Change the icon" onClick={() => p.onOpen(!p.open)}>
        <DeviceIconSvg icon={p.icon} battery={p.battery} />
      </button>
      {p.open && (
        // Not part of the row's drag: a press in here must not start moving the row.
        <div ref={box} className="icon-grid" role="group" aria-label={`Icon for ${p.name}`} draggable onDragStart={(e) => (e.preventDefault(), e.stopPropagation())}>
          {DEVICE_ICONS.map((i) => (
            <button
              key={i.key}
              className="device-button"
              data-icon={i.key}
              aria-label={i.name}
              aria-pressed={i.key === p.icon}
              title={i.name}
              onClick={() => {
                p.onPick(i.key);
                done();
              }}
            >
              <DeviceIconSvg icon={i.key} />
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

/** One device as the sidebar sees it. */
export interface RailDevice {
  id: string;
  name: string;
  fullName: string;
  icon: DeviceIcon;
  online: boolean;
  /** The headset's, on its output and its mic. */
  battery?: Battery | null;
}

/**
 * A status block at the foot of the sidebar: the state and the device name (a click opens the page),
 * and under it a row of icons that switches to another device in one click, without leaving the page.
 */
export function StatusBlock(p: {
  className?: string;
  title: string;
  onOpen(): void;
  children: React.ReactNode;
  /** The device row; none without devices. */
  devices: RailDevice[] | null;
  active: string | null | undefined;
  /** "Playing" or "In use". */
  activeWord: string;
  /** The active device is playing or recording right now: its button goes green, like the active row in Devices. */
  live: boolean;
  /** What the row switches, for the "+N" list's label. */
  what: string;
  onPick(id: string): void;
}) {
  const [more, setMore] = useState(false);
  const { box, trigger, done } = usePopover(more, () => setMore(false));
  const rail = p.devices && p.devices.length > 0 ? railItems(p.devices, p.active) : null;
  const stateWord = (d: RailDevice) => (d.battery?.kind === "off" ? "Off" : d.id === p.active ? p.activeWord : d.online ? "" : "Offline");
  const button = (d: RailDevice) => (
    <button
      key={d.id}
      className="device-button"
      data-icon={d.icon}
      aria-label={batteryLabel(d.name, d.battery)}
      aria-pressed={d.id === p.active}
      title={d.online || d.battery ? batteryLabel(d.fullName, d.battery) : `${d.fullName} (offline)`}
      disabled={!d.online}
      onClick={() => p.onPick(d.id)}
    >
      <DeviceIconSvg icon={d.icon} battery={d.battery} />
    </button>
  );
  return (
    <div className="status-block">
      <button className={`status${p.className ? ` ${p.className}` : ""}`} onClick={p.onOpen} title={p.title}>
        {p.children}
      </button>
      {rail && (
        <div className={`rail${p.live ? " is-live" : ""}`} role="group" aria-label={p.what}>
          {rail.shown.map(button)}
          {rail.more > 0 && (
            <button ref={trigger} className="device-button device-more" aria-label={`${rail.more} more`} aria-expanded={more} title={`All ${p.what.toLowerCase()}`} onClick={() => setMore(!more)}>
              +{rail.more}
            </button>
          )}
          {more && (
            <div ref={box} className="rail-list" role="group" aria-label={`All ${p.what.toLowerCase()}`}>
              {p.devices!.map((d) => (
                <button
                  key={d.id}
                  className="rail-item"
                  aria-label={[batteryLabel(d.name, d.battery), stateWord(d)].filter(Boolean).join(", ")}
                  aria-pressed={d.id === p.active}
                  disabled={!d.online}
                  onClick={() => {
                    p.onPick(d.id);
                    done();
                  }}
                >
                  <DeviceIconSvg icon={d.icon} battery={d.battery} />
                  <span className="row-title" title={d.fullName}>{d.name}</span>
                  <small>{stateWord(d)}</small>
                </button>
              ))}
              <button
                className="rail-item rail-manage"
                onClick={() => {
                  done();
                  p.onOpen();
                }}
              >
                Order and icons
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The presets an output loads when it starts playing, as small labels in their channel's colour, "+N" for
 * those that don't fit. A click lists them, each with Remove.
 */
function PresetLabels(p: { device: string; presets: Record<string, string>; onRemove(channel: string): void }) {
  const [open, setOpen] = useState(false);
  const { box, trigger } = usePopover(open, () => setOpen(false));
  const line = useRef<HTMLDivElement>(null);
  const loads = Object.entries(p.presets).map(([key, name]) => ({ key, name, channel: key === "main" ? "Game" : key[0].toUpperCase() + key.slice(1) }));
  const [fit, setFit] = useState(loads.length);
  useLayoutEffect(() => {
    // The labels past the fit are only hidden, so every width can be read at any time.
    const measure = () => setFit(fitLabels([...trigger.current!.querySelectorAll<HTMLElement>(".preset-label")].map((e) => e.offsetWidth), line.current!.clientWidth));
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(line.current!);
    return () => resized.disconnect();
  }, [p.presets, trigger]);
  const all = loads.map((l) => `${l.name} on ${l.channel}`).join(", ");
  const swatch = (key: string) => <i className="swatch" style={{ background: channelColor(key) }} aria-hidden="true" />;
  return (
    <div ref={line} className="preset-labels">
      <button ref={trigger} aria-expanded={open} aria-label={`${p.device} loads ${all}`} title={`Loads ${all}`} onClick={() => setOpen(!open)}>
        {loads.map((l, i) => (
          <span key={l.key} className={`preset-label${i >= fit ? " is-cut" : ""}`}>
            {swatch(l.key)}
            <span>{l.name}</span>
          </span>
        ))}
        {loads.length > fit && <span>+{loads.length - fit}</span>}
      </button>
      {open && (
        // Not part of the row's drag, like the icon grid.
        <div ref={box} className="preset-loads" role="group" aria-label={`Presets ${p.device} loads`} draggable onDragStart={(e) => (e.preventDefault(), e.stopPropagation())}>
          <span className="cap">When this device starts playing</span>
          <ul>
            {loads.map((l) => (
              <li key={l.key}>
                {swatch(l.key)}
                <span className="row-title" title={l.name}>
                  {l.channel} loads {l.name}
                </span>
                <button
                  className="link"
                  aria-label={`Remove ${l.name} on ${l.channel}`}
                  onClick={(e) => {
                    focusNext(e.currentTarget.closest(loads.length > 1 ? ".preset-loads" : ".row"), ".page button");
                    p.onRemove(l.key);
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Under a DeviceOrder while a device is picked by hand: the way back to the order. */
function FollowOrder(p: { onClick(): void }) {
  return (
    <button className="link follow-order" onClick={() => (focusNext(document.querySelector(".page ol.group"), ".page button"), p.onClick())} title="Stop using this one whatever the order says">
      Follow the order
    </button>
  );
}

/**
 * Devices in order of preference, for what you listen on and what you talk into: drag a row or use its
 * arrows, pin one to use it whatever the order says, pick its icon, remove it.
 */
function DeviceOrder<T extends { id: string; name: string; icon?: DeviceIcon }>(p: {
  items: T[];
  kind: DeviceKind;
  /** The full Windows name; the row shows it shortened. */
  nameOf(item: T): string;
  /** The headsets we follow: their devices show their battery. */
  headsets: LearnedHeadset[];
  /** Every device listed, so two never get the same short name. */
  devices: Device[];
  stateOf(item: T): "active" | "online" | "offline";
  onItems(items: T[]): void;
  chosen: string | null;
  /** The one in use, or that would be: a headset that is off says so there. */
  selected: string | null | undefined;
  /** Greyed: it won't be used, because switching is off. */
  unused(item: T): boolean;
  /** The button that pins another. */
  use: string;
  useTitle: string;
  canUse: boolean;
  onUse(item: T): void;
  /** The row's second line, after the headset's battery. Every row is as tall with it as without. */
  detail?(item: T, name: string): React.ReactNode;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const move = (from: number, to: number) => {
    const next = [...p.items];
    next.splice(to, 0, ...next.splice(from, 1));
    p.onItems(next);
  };
  return (
    <ol className="group" onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setOver(null)}>
      {p.items.map((o, i) => {
        const fullName = p.nameOf(o);
        const battery = batteryOf(p.headsets, fullName);
        // Windows still lists a headset that is off, and the mic can be open on it: nothing is heard there.
        const state = battery?.kind === "off" ? "offline" : p.stateOf(o);
        const selectedOff = battery?.kind === "off" && o.id === p.selected;
        const word = { active: "Active", online: "Online", offline: "Offline" }[state];
        const name = shortName(fullName, p.devices);
        const detail = p.detail?.(o, name);
        return (
          <li
            key={o.id}
            className={`row row-device row-draggable${drag === i ? " is-dragging" : ""}${over === i && drag !== null && drag !== i ? (drag < i ? " is-over-below" : " is-over-above") : ""}${state === "active" ? " is-active" : ""}${selectedOff ? " is-selected" : ""}${p.unused(o) ? " is-unused" : ""}`}
            draggable={picking !== o.id}
            onDragStart={(e) => {
              setDrag(i);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", o.id);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              setOver(i);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (drag !== null && drag !== i) move(drag, i);
            }}
            onDragEnd={() => {
              setDrag(null);
              setOver(null);
            }}
          >
            <svg className="grip" viewBox="0 0 10 16" aria-hidden="true">
              <path d="M3 3h.01M7 3h.01M3 8h.01M7 8h.01M3 13h.01M7 13h.01" />
            </svg>
            <span className="row-order">{i + 1}</span>
            <span className={`status-dot is-${state === "active" ? "running" : state}`} role="img" aria-label={word} title={word} />
            <IconPick
              name={name}
              icon={iconOf(o, p.kind)}
              battery={battery}
              open={picking === o.id}
              onOpen={(open) => setPicking(open ? o.id : null)}
              onPick={(icon) => p.onItems(p.items.map((x) => (x.id === o.id ? { ...x, icon } : x)))}
            />
            <div className="device-text">
              <span className="row-title" title={fullName}>{name}</span>
              {(battery || detail) && (
                <div className="device-line">
                  {battery && <BatteryChip battery={battery} device={name} />}
                  {detail}
                </div>
              )}
            </div>
            {state === "active" && (
              <span className="badge badge-active">
                <DeviceIconSvg icon={p.kind === "mic" ? "deskmic" : "speaker"} />
                {word}
              </span>
            )}
            {selectedOff && <span className="badge">Headset off</span>}
            {o.id !== p.chosen && state === "online" && p.canUse && (
              <button className="link" onClick={() => (focusNext(null, ".follow-order"), p.onUse(o))} title={p.useTitle}>
                {p.use}
              </button>
            )}
            <button className="icon-button" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move ${name} up`} title="Prefer this one more">
              <svg viewBox="0 0 12 12"><path d="M2.5 7.5 6 4l3.5 3.5" /></svg>
            </button>
            <button className="icon-button" onClick={() => move(i, i + 1)} disabled={i === p.items.length - 1} aria-label={`Move ${name} down`} title="Prefer this one less">
              <svg viewBox="0 0 12 12"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
            </button>
            <button className="icon-button is-danger" onClick={() => p.onItems(p.items.filter((x) => x.id !== o.id))} aria-label={`Remove ${name}`} title="Remove">
              <svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function Devices(p: {
  devices: Device[];
  detected: Device | undefined;
  source: string | null;
  outputs: SavedOutput[];
  activeId: string | undefined;
  running: boolean;
  autoSwitch: boolean;
  /** The output picked by hand to play on now, ahead of the order. */
  chosen: string | null;
  onChoose(id: string | null): void;
  headsets: LearnedHeadset[];
  /** The headset's model name while it says it is switched off: its output stays listed by Windows, but nothing plays there. */
  headsetAway: string | null;
  status: Status;
  onAutoSwitch(enabled: boolean): void;
  onSource(id: string): void;
  onOutputs(outputs: SavedOutput[]): void;
  onRunning(running: boolean): void;
  onSetup(): void;
  setup: SetupApi;
  autoEq: AutoEqApi;
  onCorrection(outputId: string, correction: NamedPreset | null): void;
  onLoadAutoEq(outputId: string, entry: AutoEqEntry): Promise<void>;
  /** Open the correction picker for this output on arrival (the Mixer's output strip sends people here). */
  openCorrection?: string;
  /** Stop loading a preset into this channel when the output starts playing. */
  onRule(outputId: string, channel: string): void;
  onEarTest(): void;
  /** The headsets in the list that EarShotMixer can't read. */
  unread: { id: string; name: string; hardware: string }[];
  onCheck(headset: { id: string; name: string; hardware: string }): void;
  onHideCheck(headset: { hardware: string }): void;
}) {
  const virtual = p.detected?.id ?? p.source;
  // The output whose correction is open for picking, if any.
  const [picking, setPicking] = useState<string | null>(p.openCorrection ?? null);
  // Which device Windows plays to can change behind our back, so it is asked again every few seconds.
  const [defaultId, setDefaultId] = useState<string | null>();
  useEffect(() => {
    const check = () => p.setup.defaultOutput().then(setDefaultId, () => {});
    check();
    const poll = setInterval(check, 3000);
    return () => clearInterval(poll);
  }, [p.setup]);
  const extras = p.devices.filter((d) => isVirtualDevice(d) && d.id !== virtual && isOurName(d.name)).map((d) => d.name.replace(/ \(.*\)$/, ""));
  const chosen = new Set(p.outputs.map((o) => o.id));
  const nameOf = (o: SavedOutput) => p.devices.find((d) => d.id === o.id)?.name ?? o.name;
  const online = (o: SavedOutput) => deviceOnline(o, p.devices, p.headsetAway);
  // Spatial sound on the EarShotMixer device and on an output too: everything goes through it twice.
  const doubled = p.devices.find((d) => d.id === virtual)?.spatial ? p.devices.filter((d) => chosen.has(d.id) && d.spatial).map((d) => shortName(d.name, p.devices)) : [];
  const available = p.devices.filter((d) => d.id !== virtual && !chosen.has(d.id) && !isVirtualDevice(d) && !isCableInput(d));
  // With switching off only the first output (or the one picked by hand) ever plays.
  const pinned = p.chosen && chosen.has(p.chosen) ? p.chosen : null;
  const first = pinned ?? p.outputs[0]?.id;
  const shownName = (id: string) => shortName(nameOf(p.outputs.find((o) => o.id === id)!), p.devices);
  // The correction belongs to what you listen on: the output playing, else the one that would.
  const corrected = p.outputs.find((o) => o.id === (picking ?? p.activeId ?? first));

  return (
    <div className="page">
      <h2>Your Windows output</h2>
      {p.detected ? (
        <>
          <ul className="group">
            <li className="row">
              <span className="row-title">{p.detected.name.replace(/ \(.*\)$/, "")}</span>
              {defaultId === undefined ? null : defaultId === p.detected.id ? (
                <span className="badge">Default</span>
              ) : p.status.state === "stopped" ? (
                // Stopped, Windows plays straight to the user's own output. Start takes the default back only if
                // EarShotMixer had it before, so this doesn't promise it: on a new PC it is setup's second step.
                <span className="row-detail">Not in use while audio is stopped</span>
              ) : (
                <>
                  <span className="row-detail">Not your default yet</span>
                  <button className="link" onClick={p.setup.openSoundSettings}>
                    Open Sound settings
                  </button>
                </>
              )}
            </li>
          </ul>
          <p className="hint hint-below">
            Everything plays into this device and EarShotMixer passes it on to what you listen on. Turn spatial sound on for it if you use Atmos or DTS.
            Quit in Settings gives Windows back the output it had before.
            {extras.length > 0 && ` ${extras.join(" and ")} ${extras.length === 1 ? "is a channel" : "are channels"} for the Mixer, not a default to pick.`}
          </p>
        </>
      ) : (
        <>
          <p className="notice">
            The EarShotMixer audio device isn't installed, so there's nothing for your apps to play into yet.
            <button className="link" onClick={p.onSetup}>
              Set it up
            </button>
          </p>
          <p className="hint hint-below">Already use another virtual cable? Pick it here.</p>
          <ul className="group" role="radiogroup" aria-label="Virtual device">
            {p.devices.map((d) => (
              <li key={d.id}>
                <label className="row row-choice">
                  <input type="radio" name="source" checked={p.source === d.id} disabled={chosen.has(d.id)} onChange={() => p.onSource(d.id)} />
                  <span className="row-title">{d.name}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2>You listen on</h2>
      {p.outputs.length > 0 && (
        <DeviceOrder
          items={p.outputs}
          kind="output"
          nameOf={nameOf}
          devices={p.devices}
          headsets={p.headsets}
          stateOf={(o) => (o.id === p.activeId ? "active" : online(o) ? "online" : "offline")}
          onItems={p.onOutputs}
          chosen={p.chosen}
          selected={p.running ? (p.activeId ?? first) : null}
          unused={(o) => !p.autoSwitch && o.id !== first}
          use="Play here"
          useTitle="Play on this one now, whatever the order says"
          canUse={p.running || !!virtual}
          onUse={(o) => {
            if (p.outputs.length > 1) p.onChoose(o.id); // with one output there is no order to overrule
            if (!p.running) p.onRunning(true);
          }}
          detail={(o, name) => o.presets && Object.keys(o.presets).length > 0 && <PresetLabels device={name} presets={o.presets} onRemove={(key) => p.onRule(o.id, key)} />}
        />
      )}
      <p className="hint hint-below">
        {p.outputs.length === 0
          ? "Add the headphones and speakers you use."
          : p.autoSwitch
            ? pinned
              ? `You picked ${shownName(pinned)} by hand.`
              : "In your order of preference: audio plays on the highest one that is online and moves when that changes."
            : `Only ${shownName(first!)} plays. It never switches by itself.`}
        {pinned && <> <FollowOrder onClick={() => p.onChoose(null)} /></>}
      </p>
      {p.unread.map((h) => (
        <p key={h.id} className="hint">
          EarShotMixer doesn't know whether {h.name} says when it is switched off. If it doesn't, sound stays on it until you pick another device.{" "}
          <button className="link" onClick={() => p.onCheck(h)}>
            Detect its features
          </button>{" "}
          <button className="link" onClick={() => p.onHideCheck(h)} aria-label={`Hide this for ${h.name}`}>
            Hide
          </button>
        </p>
      ))}
      {!p.running ? (
        <div className="actions actions-tight">
          <button className="button button-primary" disabled={!virtual || p.outputs.length === 0} onClick={() => p.onRunning(true)}>
            Start
          </button>
        </div>
      ) : (
        p.status.state === "reconnecting" && <p className="hint">{p.status.error}</p>
      )}
      {doubled.length > 0 && (
        <p className="notice">
          Spatial sound is also switched on for {doubled.join(" and ")}. Sound that was already made spatial on the EarShotMixer device goes
          through it a second time there, and comes out hollow. Set Spatial sound to Off for {doubled.length === 1 ? "it" : "them"}.
          <button className="link" onClick={p.setup.openSoundSettings}>
            Open Sound settings
          </button>
        </p>
      )}
      {p.outputs.length > 1 && (
        <>
          <ul className="group group-below">
            <li>
              <label className="row">
                <span className="row-title">Switch outputs automatically</span>
                <input type="checkbox" role="switch" className="switch" checked={p.autoSwitch} onChange={(e) => p.onAutoSwitch(e.target.checked)} />
              </label>
            </li>
          </ul>
          <p className="hint hint-below">Also when a supported headset is switched off, and back when it is on again.</p>
        </>
      )}
      {available.length > 0 && (
        <ul className="group group-below">
          {available.map((d) => (
            <li key={d.id} className="row">
              <span className="row-title" title={d.name}>{shortName(d.name, p.devices)}</span>
              <button className="link" onClick={(e) => (focusNext(e.currentTarget.closest("ul"), ".page .button-primary"), p.onOutputs([...p.outputs, { id: d.id, name: d.name }]))}>
                Add
              </button>
            </li>
          ))}
        </ul>
      )}

      {corrected && (
        <>
          <h2>Headphone correction</h2>
          <ul className="group">
            <li className="row">
              <span className="row-title" title={nameOf(corrected)}>{shownName(corrected.id)}</span>
              <span className="row-detail">{corrected.correction ? [corrected.correction.name, corrected.correction.source].filter(Boolean).join(", measured by ") : "None"}</span>
              {corrected.correction && (
                <button className="link link-danger" onClick={() => p.onCorrection(corrected.id, null)}>
                  Remove
                </button>
              )}
              <button className="link" onClick={() => setPicking(picking ? null : corrected.id)}>
                {picking ? "Done" : corrected.correction ? "Change" : "Find yours"}
              </button>
            </li>
            <li className="row">
              <span className="row-title">Ear test</span>
              <span className="row-detail">{corrected.earTest ? `Last run ${corrected.earTest.date}` : "Not run yet"}</span>
              {corrected.id === p.activeId ? (
                <button className="link" onClick={p.onEarTest}>
                  {corrected.earTest ? "Open" : "Start"}
                </button>
              ) : (
                <span className="row-detail">Start audio to run it</span>
              )}
            </li>
          </ul>
          {picking ? (
            <CorrectionPicker key={corrected.id} autoEq={p.autoEq} model={/^head(phones|set)/i.test(nameOf(corrected)) ? shortName(nameOf(corrected)) : ""} current={corrected.correction ?? null} onPick={(entry) => p.onLoadAutoEq(corrected.id, entry)} />
          ) : (
            <p className="hint hint-below">
              Every headphone model has its own bumps. A correction, measured by the AutoEq project, cancels them so games sound the way they
              were mixed. Your sound presets sit on top. The ear test makes a preset instead: loading it replaces the one a channel has.
            </p>
          )}
        </>
      )}

    </div>
  );
}

export function Log(p: { entries: (LogEntry & { time: string })[]; onOpenFolder(): void; onBack(): void }) {
  const problems = p.entries.filter((e) => e.level !== "info").length;
  return (
    <div className="page page-wide">
      <div className="actions actions-top">
        <p className="hint">
          {p.entries.length === 0
            ? "Nothing logged yet. Engine events show up here as they happen."
            : problems === 0
              ? "No glitches or errors since the app started."
              : `${problems} ${problems === 1 ? "problem" : "problems"} since the app started. The full history is in the log files.`}
        </p>
        <span className="actions-end">
          <button className="button button-quiet" onClick={p.onBack}>
            Back to Settings
          </button>
          <button className="button" onClick={p.onOpenFolder}>
            Open log folder
          </button>
        </span>
      </div>
      {p.entries.length > 0 && (
        <ol className="group log">
          {p.entries.map((e, i) => (
            <li key={i} className={`log-line is-${e.level}`}>
              <time>{e.time}</time>
              <span>{e.message}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Export and import of all settings (issue #60). Picking a file changes nothing until "Replace settings". */
function SettingsFile(p: Pick<Parameters<typeof Settings>[0], "settings" | "imported" | "onImport" | "onExport" | "onOpenDownloads">) {
  const [picked, setPicked] = useState<{ file: string; next: Saved } | null>(null);
  const [error, setError] = useState<string>();
  /** The name the last export got. Shown until the next export or import. */
  const [exported, setExported] = useState<string>();
  const field = useRef<HTMLInputElement>(null);
  const { box, trigger, done } = usePopover(picked !== null, () => setPicked(null));
  useEffect(() => void box.current?.scrollIntoView({ block: "nearest" }), [box, picked]);
  // After an import the app has started over: back to where the button was pressed.
  useEffect(() => void (p.imported && (trigger.current?.focus({ preventScroll: true }), trigger.current?.scrollIntoView({ block: "center" }))), [p.imported, trigger]);
  const save = () => {
    setError(undefined);
    // Swedish dates are 2026-12-25
    p.onExport(`EarShotMixer settings ${new Date().toLocaleDateString("sv")}.json`, exportSettings(p.settings)).then(setExported, (e) => {
      setExported(undefined);
      setPicked(null);
      setError(`Couldn't save the settings to Downloads (${e.message ?? e}).`);
    });
  };
  const savedAs = exported && (
    <>
      Saved to Downloads as {exported}.{" "}
      {/* Same key as "Export it first": one becomes the other in place and keeps the focus. */}
      <button key="link" className="link" onClick={p.onOpenDownloads}>
        Open folder
      </button>
    </>
  );
  return (
    <>
      <h2>Export and import</h2>
      <ul className="group">
        <li className="row">
          <span className="row-title">
            All settings in one file
            <small>Presets, corrections, app rules, devices and mic</small>
          </span>
          <span className="picker-anchor">
            <button ref={trigger} className="button" aria-haspopup="dialog" aria-expanded={picked !== null} onClick={() => field.current?.click()}>
              Import
            </button>
            <input
              ref={field}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ""; // so picking the same file again still fires
                if (!file) return;
                setError(undefined);
                setExported(undefined);
                file.text().then((text) => setPicked({ file: file.name, next: importSettings(text) })).catch(() => {
                  setPicked(null);
                  setError(`“${file.name}” isn't an EarShotMixer settings file, or it is damaged. Nothing was changed.`);
                });
              }}
            />
            {picked && (
              <div ref={box} className="popover import-confirm" role="dialog" aria-label="Replace all settings?">
                <h3>Replace all settings?</h3>
                <p className="hint">{picked.file}</p>
                <p>{settingsSummary(picked.next)}</p>
                <p className="hint" role="status">
                  {savedAs || (
                    <>
                      What you have now is not kept.{" "}
                      <button key="link" className="link" onClick={save}>
                        Export it first
                      </button>
                    </>
                  )}
                </p>
                <div className="popover-actions">
                  <button className="button button-quiet" onClick={done}>
                    Cancel
                  </button>
                  <button
                    className="button button-primary"
                    onClick={() =>
                      p.onImport(picked.next, picked.file).catch((e) => {
                        done();
                        setError(`Couldn't save the imported settings (${e.message ?? e}). Nothing was changed.`);
                      })
                    }
                  >
                    Replace settings
                  </button>
                </div>
              </div>
            )}
          </span>
          <button className="button" onClick={save}>
            Export
          </button>
        </li>
      </ul>
      {savedAs && !picked && <p className="hint hint-below" role="status">{savedAs}</p>}
      {p.imported && !error && !exported && <p className="hint hint-below" role="status">Imported {p.imported}.</p>}
      <p className="hint hint-below">For a new PC, or to keep a copy. The key AI agents connect with stays out of the file.</p>
      {error && <p className="notice" role="alert">{error}</p>}
    </>
  );
}

export function Settings(p: {
  startup: StartupApi;
  about: About | undefined;
  updates: { auto: boolean; check: "checking" | "failed" | null; newVersion: string | null; upToDate: boolean };
  onAutoUpdates(on: boolean): void;
  onCheckForUpdate(): void;
  onOpenRelease(): void;
  problems: number;
  hotkeysOn: boolean;
  hotkeys: Hotkey[];
  refusedHotkeys: string[];
  onHotkeys(enabled: boolean): void;
  /** While new keys are pressed the shortcuts must be off. */
  onRecording(on: boolean): void;
  onHotkey(action: HotkeyAction, keys: string): void;
  widget: boolean;
  onWidget(on: boolean): void;
  agent: { on: boolean; url: string | null; token: string; error: string | undefined };
  onAgent(enabled: boolean): void;
  settings: Saved;
  /** The file the settings were just imported from. */
  imported: string | undefined;
  onImport(next: Saved, file: string): Promise<void>;
  /** Saves the file to Downloads. Resolves to the name it got. */
  onExport(name: string, text: string): Promise<string>;
  onOpenDownloads(): void;
  onQuit(): void;
  onSetup(): void;
  onLog(): void;
  onOpenLogFolder(): void;
}) {
  const [enabled, setEnabled] = useState(false);
  const { about, updates } = p;
  const updateState = updates.check === "failed" ? "Could not check with GitHub" : updates.check === null && updates.upToDate ? "Up to date" : "";
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  /** The shortcut whose new keys are awaited, and why the last press wasn't taken. */
  const [recording, setRecording] = useState<HotkeyAction | null>(null);
  const [clash, setClash] = useState<string>();
  const record = (action: HotkeyAction | null) => {
    setClash(undefined);
    setRecording(action);
  };
  const { onRecording } = p;
  useEffect(() => {
    onRecording(recording !== null);
    return () => onRecording(false);
  }, [onRecording, recording]);
  const connect = p.agent.url && `claude mcp add --transport http earshotmixer ${p.agent.url} --header "Authorization: Bearer ${p.agent.token}"`;
  useEffect(() => {
    p.startup.startsWithWindows().then(setEnabled, (e) => setError(String(e)));
  }, [p.startup]);

  return (
    <div className="page">
      <h2>Startup</h2>
      <ul className="group">
        <li>
          <label className="row">
            <span className="row-title">Start with Windows</span>
            <input
              type="checkbox"
              role="switch"
              className="switch"
              checked={enabled}
              onChange={(e) => {
                const next = e.target.checked;
                setError(undefined);
                p.startup.setStartsWithWindows(next).then(() => setEnabled(next), (err) => setError(String(err)));
              }}
            />
          </label>
        </li>
      </ul>
      <p className="hint hint-below">Starts in the tray and picks up your devices and EQ from last time, so your audio works before you open anything.</p>
      {error && <p className="notice">{error}</p>}

      <h2>Closing and quitting</h2>
      <ul className="group">
        <li className="row">
          <span className="row-title">Closing the window leaves your audio running, in the tray</span>
          <button className="button" onClick={p.onQuit}>
            Quit EarShotMixer
          </button>
        </li>
      </ul>
      <p className="hint hint-below">
        Quit ends EarShotMixer: sound goes straight to your output and EarShotMixer Mic falls silent. While it runs, left-click the tray icon for this window,
        right-click it for the quick controls: your outputs and microphones as icons, and the mic switch.
      </p>

      <h2>Keyboard shortcuts</h2>
      <ul className="group">
        <li>
          <label className="row">
            <span className="row-title">Work in any app, including games</span>
            <input type="checkbox" role="switch" className="switch" checked={p.hotkeysOn} onChange={(e) => p.onHotkeys(e.target.checked)} />
          </label>
        </li>
        {p.hotkeys.map((h) => (
          <li key={h.action} className={`row${p.hotkeysOn ? "" : " is-unused"}`}>
            <span className="row-title">{h.label}</span>
            {p.refusedHotkeys.includes(h.keys) && <span className="row-detail">Taken by another app</span>}
            <button
              className="link"
              aria-label={recording === h.action ? "Cancel" : `Change the keys for ${h.label}`}
              onClick={() => record(recording === h.action ? null : h.action)}
              onBlur={() => record(null)}
              onKeyDown={(e) => {
                if (recording !== h.action || e.key === "Tab") return;
                e.preventDefault();
                if (e.key === "Escape") return record(null);
                const keys = shortcutOf(e);
                if (!keys) return;
                const other = p.hotkeys.find((o) => o.keys === keys && o !== h);
                if (other) return setClash(`${keys} is already “${other.label}”. Press other keys.`);
                p.onHotkey(h.action, keys);
                record(null);
              }}
            >
              {recording === h.action ? "Cancel" : "Change"}
            </button>
            <kbd>{recording === h.action ? "Press the new keys" : h.keys}</kbd>
          </li>
        ))}
      </ul>
      <p className="hint hint-below">New keys need Ctrl or Alt, with a letter, a digit or an F-key.</p>
      {clash && <p className="notice" role="alert">{clash}</p>}

      <h2>Desktop widget</h2>
      <ul className="group">
        <li>
          <label className="row">
            <span className="row-title">Show desktop widget</span>
            <input type="checkbox" role="switch" className="switch" checked={p.widget} onChange={(e) => p.onWidget(e.target.checked)} />
          </label>
        </li>
      </ul>
      <p className="hint hint-below">
        The quick controls on the desktop, below your other windows: your outputs and microphones as icons, and the mic switch. Point at one for its name. Drag it by any free spot; each monitor remembers its place.
      </p>

      <h2>AI agents</h2>
      <ul className="group">
        <li>
          <label className="row">
            <span className="row-title">Let an agent tune your sound</span>
            <input type="checkbox" role="switch" className="switch" checked={p.agent.on} onChange={(e) => p.onAgent(e.target.checked)} />
          </label>
        </li>
        {connect && (
          <li className="row">
            <span className="row-title">Connect Claude Code</span>
            <button className="button" onClick={() => navigator.clipboard.writeText(connect).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)))}>
              {copied ? "Copied" : "Copy command"}
            </button>
          </li>
        )}
      </ul>
      {p.agent.url && (
        <p className="hint hint-below">
          Any other MCP client: <span className="row-selectable">{p.agent.url}</span> with the header <span className="row-selectable">Authorization: Bearer {p.agent.token}</span>
        </p>
      )}
      <p className="hint hint-below">
        Tell an agent what bothers you and it tunes the EQ with you: it reads your setup, measures what is playing and how your mic sounds, changes the EQ and mic settings and
        looks up your headphones' correction. It can't install anything or touch other apps, and only programs on this PC with the token can
        connect. What it replaces is kept in your presets as “(before agent)”.
      </p>
      {p.agent.error && <p className="notice">{p.agent.error}</p>}

      <h2>Audio device</h2>
      <ul className="group">
        <li className="row">
          <span className="row-title">Install or repair the EarShotMixer audio device</span>
          <button className="button" onClick={p.onSetup}>
            Open setup
          </button>
        </li>
      </ul>

      <SettingsFile settings={p.settings} imported={p.imported} onImport={p.onImport} onExport={p.onExport} onOpenDownloads={p.onOpenDownloads} />

      <h2>Removing EarShotMixer</h2>
      <p className="hint">
        Quit first (above, under Closing and quitting): Windows gets back the output it had before. Then uninstall EarShotMixer under Installed apps in Windows Settings. The audio device
        stays until you remove it too: in Device Manager, under Sound, video and game controllers, uninstall each “FxSound Audio Enhancer”. That is the driver behind
        the EarShotMixer device and its channels.
      </p>

      <h2>Log</h2>
      <ul className="group">
        <li className="row">
          <span className="row-title">{p.problems === 0 ? "No glitches or errors since the app started" : `${p.problems} ${p.problems === 1 ? "problem" : "problems"} since the app started`}</span>
          <button className="link" onClick={p.onOpenLogFolder}>
            Open folder
          </button>
          <button className="button" onClick={p.onLog}>
            View log
          </button>
        </li>
      </ul>

      <h2>Updates</h2>
      {updates.newVersion && about && (
        <p className="notice notice-above" role="status">
          EarShotMixer {updates.newVersion} is out. You have {about.version}.
          <button className="link" onClick={p.onOpenRelease}>
            Open release page
          </button>
        </p>
      )}
      <ul className="group">
        <li className="row">
          <span className="row-title">
            Version
            <small className="row-selectable">{about ? `${about.version} (${about.commit})${about.dev ? ", development build" : ""}` : ""}</small>
          </span>
          <span className="row-detail" role="status">{updateState}</span>
          <button className="button" disabled={updates.check === "checking"} onClick={p.onCheckForUpdate}>
            {updates.check === "checking" ? "Checking" : updates.check === "failed" ? "Try again" : "Check for updates"}
          </button>
        </li>
        <li>
          <label className="row">
            <span className="row-title">Check automatically once a day</span>
            <input type="checkbox" role="switch" className="switch" checked={updates.auto} onChange={(e) => p.onAutoUpdates(e.target.checked)} />
          </label>
        </li>
      </ul>
      <p className="hint hint-below">
        A check asks GitHub for the latest version and sends nothing about you or your setup. GitHub sees your IP address, as with any download. Nothing is installed by itself.
      </p>

      <h2>About</h2>
      <ul className="group">
        <li className="row">
          <span className="row-title">License</span>
          <span className="row-detail">Free software, AGPL-3.0</span>
        </li>
      </ul>
      <p className="hint hint-below">
        No account and no telemetry. EarShotMixer only goes online to fetch a headphone preset when you search for one, and to look for a new version when you press the button or switch the daily check on.
      </p>
    </div>
  );
}

export function Setup(p: { setup: SetupApi; detected: Device | undefined; hasOutputs: boolean; onRefresh(): void; onDone(): void }) {
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string>();
  const [defaultId, setDefaultId] = useState<string | null>(null);

  // If Windows refuses the second step, the user does it in Windows' own settings: watch for it rather than ask.
  useEffect(() => {
    const check = () => p.setup.defaultOutput().then(setDefaultId, () => {});
    check();
    const poll = setInterval(check, 1500);
    return () => clearInterval(poll);
  }, [p.setup]);

  const installed = p.detected !== undefined;
  const isDefault = installed && defaultId === p.detected!.id;
  const install = () => {
    setInstalling(true);
    setError(undefined);
    p.setup
      .installDevice()
      .then(
        async () => {
          await p.setup.makeDefault().catch(() => {}); // refused: the second step says what to do
          await p.setup.defaultOutput().then(setDefaultId, () => {});
          p.onRefresh();
        },
        (e) => setError(String(e)),
      )
      .finally(() => setInstalling(false));
  };

  const step = (done: boolean, title: string, body: React.ReactNode) => (
    <li className={`step${done ? " is-done" : ""}`}>
      <span className="step-mark" aria-hidden="true">
        {done && <svg viewBox="0 0 12 12"><path d="M2.5 6.5 5 9l4.5-5.5" /></svg>}
      </span>
      <div>
        <h3>
          {title}
          {done && <span className="visually-hidden"> (done)</span>}
        </h3>
        {body}
      </div>
    </li>
  );

  return (
    <div className="page">
      <p className="hint">
        EarShotMixer sits between your apps and your headphones. Three steps get it there; the first one is the only one that needs your
        permission.
      </p>
      <ol className="steps">
        {step(
          installed,
          "Install the EarShotMixer audio device",
          <>
            <p className="hint">
              Your apps play into this device, and EarShotMixer passes the sound on to your headphones with your EQ applied. It's a driver signed
              by Microsoft, so Windows will ask for permission once.
            </p>
            {installed ? (
              <p className="step-state">Installed as {p.detected!.name}</p>
            ) : (
              <button className="button button-primary" onClick={install} disabled={installing}>
                {installing ? "Waiting for Windows…" : "Install"}
              </button>
            )}
            {error && <p className="notice">{error}</p>}
          </>,
        )}
        {step(
          isDefault,
          "Make it your default output",
          <>
            <p className="hint">
              Happens by itself after step 1. Windows then plays everything into EarShotMixer, and sound pauses until you press Start in step 3.
              From then on EarShotMixer gives the default back when it stops and takes it again when it starts.
            </p>
            {isDefault ? (
              <p className="step-state">Windows is playing into EarShotMixer</p>
            ) : (
              installed &&
              !installing && (
                <p className="notice" role="alert">
                  <span>
                    Windows didn't change the default output. Choose EarShotMixer under Output in Sound settings; this page notices when you've
                    done it.
                  </span>
                  <button className="link" onClick={() => p.setup.openSoundSettings()}>
                    Open Sound settings
                  </button>
                </p>
              )
            )}
          </>,
        )}
        {step(
          p.hasOutputs,
          "Choose what you listen on and press Start",
          <>
            <p className="hint">
              Add your headphones in Devices, then press Start there. For surround in games, turn spatial sound on for the EarShotMixer device
              and off for your headphones, so it's only applied once. Dolby Atmos and DTS Headphone:X work if you own them; Windows Sonic
              for Headphones is built in and free.
            </p>
            <button className={`button${isDefault && !p.hasOutputs ? " button-primary" : ""}`} onClick={p.onDone} disabled={!installed}>
              Open Devices
            </button>
          </>,
        )}
      </ol>
    </div>
  );
}

const CHANNEL_COLORS: Record<string, string> = { main: "#ff6a3d", media: "#3dd6ff", chat: "#c3ff3d", mic: "#b48cff" };
export const channelColor = (key: string) => CHANNEL_COLORS[key] ?? "#f2f2f2";
const METER_FLOOR_DB = -60;
const THUMB_FREQS = frequencies(56);

/** Fader position (0 to 1) as the gain it stands for. The engine squares the position. */
const faderDb = (position: number) => (position <= 0 ? "−∞ dB" : formatDb(40 * Math.log10(position)));

// Icons are fetched once per executable and turned into an image the browser can cache.
const iconCache = new Map<string, Promise<string | null>>();
function iconUrl(apps: AppsApi, path: string): Promise<string | null> {
  if (!iconCache.has(path)) {
    iconCache.set(
      path,
      apps.icon(path).then(
        (icon) => {
          if (!icon) return null;
          const canvas = Object.assign(document.createElement("canvas"), { width: icon.width, height: icon.height });
          canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(icon.rgba), icon.width, icon.height), 0, 0);
          return canvas.toDataURL();
        },
        () => null,
      ),
    );
  }
  return iconCache.get(path)!;
}

function AppIcon(p: { apps: AppsApi; name: string; path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    iconUrl(p.apps, p.path).then((u) => live && setUrl(u));
    return () => void (live = false);
  }, [p.apps, p.path]);
  return url ? <img className="app-icon" src={url} alt="" draggable={false} /> : <span className="app-icon app-icon-letter" aria-hidden="true">{p.name[0]?.toUpperCase()}</span>;
}

/** The channel's EQ as a small curve: enough to tell "flat" from "footsteps" at a glance. */
function EqThumb(p: { preset: Preset | undefined }) {
  const d = THUMB_FREQS.map((hz, i) => {
    const db = p.preset ? clamp(totalGainDb({ ...p.preset, preampDb: 0 }, hz), -12, 12) : 0;
    return `${i ? "L" : "M"}${((i / (THUMB_FREQS.length - 1)) * 100).toFixed(1)},${(18 - (db / 12) * 15).toFixed(1)}`;
  }).join("");
  return (
    <svg className="eq-thumb" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
      <path className="eq-thumb-zero" d="M0,18H100" />
      <path className="eq-thumb-fill" d={`${d}L100,18L0,18Z`} />
      <path className="eq-thumb-line" d={d} />
    </svg>
  );
}

type Strip = { key: string; label: string; deviceId: string; device: string } & SavedChannel;

/** Every slider goes back on a double-click, and its tooltip says so in these words. */
const resetTip = (to: string, detail?: string) => `${detail ? `${detail}. ` : ""}Double-click to reset (${to})`;

/**
 * Puts several sliders back the way they ship; a single one has only its double-click. Render it only while one of them is changed.
 * A click takes it away, so it hands the focus to the first field of the panel around it (`data-reset-scope`).
 */
export function ResetButton(p: { label: string; onReset(): void }) {
  return (
    <button
      className="link link-quiet"
      aria-label={p.label}
      title="Reset to default"
      onClick={(e) => {
        const scope = e.currentTarget.closest("[data-reset-scope]");
        p.onReset();
        scope?.querySelector<HTMLElement>("input")?.focus();
      }}
    >
      Reset
    </button>
  );
}

/** Where a value from -1 to 1 sits along a range input whose 16 px thumb travels 8 px in from each end. */
const along = (v: number) => `calc(8px + ${(v + 1) / 2} * (100% - 16px))`;
/** The Mixer's balance: Game (and Media) against Chat. Each side says under its name how much quieter it is. */
function Balance(p: { keys: string[]; balance: number; onBalance(balance: number): void }) {
  const left = balanceLeft(p.keys);
  const leftColor = left === "Game" ? channelColor("main") : "var(--ink)"; // two channels share the fill, so it has neither's colour
  const from = Math.min(0, p.balance);
  const inHue = (name: string, key: string) => <span style={{ color: channelColor(key) }}>{name}</span>;
  const side = (name: React.ReactNode, pull: number) => (
    <span className="balance-side">
      <span>{name}</span>
      <small className={pull > 0 ? "is-down" : undefined}>{pullWords(pull)}</small>
    </span>
  );
  return (
    <section className="crossfade" aria-label="Balance">
      <b>Balance</b>
      {side(<>{inHue("Game", "main")}{left !== "Game" && <> + {inHue("Media", "media")}</>}</>, p.balance)}
      <div className="balance-track">
        <span className="balance-rail" aria-hidden="true" />
        <span
          className="balance-fill"
          aria-hidden="true"
          style={{ left: along(from), width: `calc(${Math.abs(p.balance) / 2} * (100% - 16px))`, background: p.balance > 0 ? channelColor("chat") : leftColor }}
        />
        <span className="balance-mid" aria-hidden="true" />
        <input
          type="range"
          min={-1}
          max={1}
          step={0.05} // coarse enough that the middle is easy to hit, so it needs no snapping the arrow keys would stick in
          value={p.balance}
          onChange={(e) => p.onBalance(e.target.valueAsNumber)}
          onDoubleClick={() => p.onBalance(0)}
          aria-label={`${left.replace(" + ", " and ")} against Chat balance`}
          aria-valuetext={balanceWords(p.keys, p.balance)}
          title={resetTip("Even", "Towards one side, the other gets quieter")}
        />
      </div>
      {side(inHue("Chat", "chat"), -p.balance)}
    </section>
  );
}

/** What the balance does to a channel, under its level: "6 dB quieter", "Silent", or a blank that keeps the line. */
const balanceLine = (pull: number) => (pull <= 0 ? "\u00a0" : pullWords(pull));

/** The mixing console: a strip per channel with its EQ, its apps, a fader and a live meter. */
export function Mixer(p: {
  apps: AppsApi;
  levels(): Promise<Record<string, number>>;
  channels: Strip[];
  output: { name: string; fullName: string; correction: NamedPreset | null; playing: boolean } | undefined;
  /** The battery of the output's headset, or of one that is off while something else plays. */
  battery: { device: RailDevice; battery: Battery } | null;
  /** The output's headset is on and its mic is muted. */
  micMuted: boolean;
  /** Game and Media against Chat, -1 to 1 (devices.ts). */
  balance: number;
  /** The volume of everything EarShotMixer plays. */
  outputFader: Fader;
  onOutputFader(next: Fader): void;
  /** The EQ is off everywhere. */
  bypass: boolean;
  onEqOn(): void;
  setup: SetupApi;
  onBalance(balance: number): void;
  onChannel(key: string, next: SavedChannel): void;
  /** Open that channel's page. */
  onEdit(key: string): void;
  /** That channel's preset menu, opening in place. */
  presetPicker(channel: { key: string; label: string }): React.ReactNode;
  /** The preset an app loads while it is open, by app name. */
  appPresets: Record<string, string>;
  /** Open the output's headphone correction in Devices. */
  onOutput(): void;
  /** The user moved an app: remembered, so it can be put back after EarShotMixer was closed. */
  onAssign(app: string, key: string): void;
  onRefresh(): void;
}) {
  const [apps, setApps] = useState<AudioApp[]>([]);
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState<ExtraChannel | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // An app moved with the arrow keys is drawn anew in its other column: the focus follows it there.
  const follow = useRef<string | null>(null);
  useEffect(() => {
    if (follow.current) document.querySelector<HTMLElement>(`.app[data-app="${CSS.escape(follow.current)}"]`)?.focus();
    follow.current = null;
  }, [apps]);

  const refresh = () => p.apps.list().then((a) => setApps(unchanged(a)), (e) => setError(String(e)));
  useEffect(() => {
    refresh();
    const poll = setInterval(refresh, 3000); // apps come and go
    return () => clearInterval(poll);
  }, [p.apps]);

  // Meters move 20 times a second, so they are painted straight onto their elements, outside React.
  // Driven by animation frames: they stop by themselves while the window sits in the tray.
  const meters = useRef(new Map<string, HTMLElement>());
  const playing = p.output?.playing ?? false;
  useEffect(() => {
    // Nothing is going through the engine, so there is nothing to meter: the bars fall back to
    // the empty state the stylesheet gives them rather than ask 20 times a second for silence.
    if (!playing) {
      for (const bar of meters.current.values()) {
        bar.style.removeProperty("clip-path");
        bar.classList.remove("is-hot");
      }
      return;
    }
    const shown = new Map<string, number>();
    let frame = 0;
    let last = 0;
    let waiting = false;
    let live = true;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      if (waiting || now - last < 50) return;
      last = now;
      waiting = true;
      p.levels()
        .then((levels) => {
          if (!live) return;
          for (const [key, bar] of meters.current) {
            const db = Math.max(METER_FLOOR_DB, 20 * Math.log10(Math.max(levels[key] ?? 0, 1e-6)));
            const held = Math.max(db, (shown.get(key) ?? METER_FLOOR_DB) - 2.2); // rises at once, falls ~44 dB/s
            shown.set(key, held);
            bar.style.clipPath = `inset(${(held / METER_FLOOR_DB) * 100}% 0 0 0)`; // hide the part of the scale above the level
            bar.classList.toggle("is-hot", held > -1);
          }
        }, () => {})
        .finally(() => (waiting = false));
    };
    frame = requestAnimationFrame(loop);
    return () => {
      live = false;
      cancelAnimationFrame(frame);
    };
  }, [p.levels, playing]);
  const meter = (key: string) => (
    <>
      <span className="meter-scale" aria-hidden="true">
        {[0, -12, -24, -36, -48].map((db) => (
          <span key={db} style={{ top: `${(db / METER_FLOOR_DB) * 100}%` }}>
            {db === 0 ? "0" : `−${-db}`}
          </span>
        ))}
      </span>
      <span className="meter" aria-hidden="true">
        <span className="meter-bar" ref={(el) => void (el ? meters.current.set(key, el) : meters.current.delete(key))} />
      </span>
    </>
  );
  /** The lower half of a strip: meter and fader, then the level, a line under it and Mute. */
  const fader = (key: string, label: string, f: Fader, onChange: (next: Fader) => void, line: string) => (
    <>
      <div className="strip-fader">
        {meter(key)}
        <input
          type="range"
          className="fader"
          min={0}
          max={1}
          step={0.01}
          value={f.volume}
          onChange={(e) => onChange({ volume: e.target.valueAsNumber, muted: f.muted })}
          onDoubleClick={() => onChange({ volume: 1, muted: f.muted })}
          aria-label={`${label} volume`}
          title={resetTip(faderDb(1))}
        />
      </div>
      <div className="strip-foot">
        <div className="strip-level">
          <output>{f.muted ? "Muted" : faderDb(f.volume)}</output>
          <small className="strip-balance">{line}</small>
        </div>
        <button className="mute" aria-pressed={f.muted} onClick={() => onChange({ volume: f.volume, muted: !f.muted })} aria-label={`Mute ${label}`}>
          Mute
        </button>
      </div>
    </>
  );

  if (p.channels.length === 0) {
    return (
      <div className="page">
        <p className="hint">The mixer shows up once the EarShotMixer audio device is installed.</p>
      </div>
    );
  }

  // Discord, browsers and games are several processes each: the user thinks in apps, so they move together.
  const names = [...new Set(apps.map((a) => a.name))];
  const main = p.channels[0];
  const stripOf = (name: string) => {
    const pinned = apps.find((a) => a.name === name && a.device)?.device;
    return p.channels.find((c) => c.deviceId === pinned) ?? main; // unpinned, or pinned elsewhere: it plays with everything else
  };
  const move = (name: string, to: Strip) => {
    setError(undefined);
    p.onAssign(name, to.key);
    // The main channel is the Windows default device: moving an app there means un-pinning it.
    Promise.all(apps.filter((a) => a.name === name).map((a) => p.apps.assign(a.pid, to === main ? null : to.deviceId)))
      .catch((e) => setError(String(e)))
      .then(refresh);
  };
  const addChannel = (channel: ExtraChannel) => {
    setAdding(channel);
    setError(undefined);
    p.setup
      .addChannelDevice(channel)
      .then(p.onRefresh, (e) => setError(String(e)))
      .finally(() => setAdding(null));
  };
  const keys = p.channels.map((c) => c.key);
  // A column keeps its place whether its channel exists yet or not.
  const slot = (key: string) => ({ main: 0, media: 1, chat: 2 })[key] ?? 3;
  const missing = EXTRA_CHANNELS.filter(({ key }) => !p.channels.some((c) => c.key === key));

  return (
    <div className={`console${p.bypass ? " is-bypassed" : ""}`}>
      {p.bypass && (
        <p className="notice">
          The EQ is off for every channel, headphone correction included.
          <button className="link" onClick={p.onEqOn}>
            Turn it on
          </button>
        </p>
      )}
      <div className="mix">
        <div className="mix-channels">
          <div className="strips">
            {p.channels.map((strip) => {
              const { key, label, device, deviceId: _, ...c } = strip;
              const mine = names.filter((name) => stripOf(name) === strip);
              return (
                <section
                  key={key}
                  className={`strip-col${c.muted ? " is-muted" : ""}${over === key && dragging && stripOf(dragging) !== strip ? " is-over" : ""}`}
                  style={{ "--channel": channelColor(key), order: slot(key) } as React.CSSProperties}
                  aria-label={`${label} channel`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setOver(key);
                  }}
                  onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setOver(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragging && stripOf(dragging) !== strip) move(dragging, strip);
                    setDragging(null);
                    setOver(null);
                  }}
                >
                  <h2 className="strip-plate">
                    <i className="swatch" aria-hidden="true" />
                    {label}
                    <small>{device}</small>
                  </h2>
                  <div className="strip-eq">
                    <button className="eq-thumb-button" onClick={() => p.onEdit(key)} title={`Edit the ${label} EQ`} aria-label={`Edit the ${label} EQ`}>
                      <EqThumb preset={c.preset} />
                    </button>
                    {p.presetPicker(strip)}
                  </div>

                  <ul className="strip-apps">
                    {mine.map((name) => {
                      const stray = straysInto(name, apps, p.channels, strip);
                      return (
                      <li
                        key={name}
                        data-app={name}
                        className={`app${stray ? " is-stray" : ""}${p.appPresets[name] ? " has-preset" : ""}${dragging === name ? " is-dragging" : ""}`}
                        draggable
                        // The same move without a mouse: focus the app, then left or right.
                        tabIndex={0}
                        aria-label={`${name}, in ${label}. ${stray ? `but playing into ${stray.label}. ` : ""}Arrow keys move it to another channel.`}
                        onKeyDown={(e) => {
                          const to = p.channels[p.channels.indexOf(strip) + (e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0)];
                          if (!to || to === strip) return;
                          follow.current = name;
                          move(name, to);
                        }}
                        onDragStart={(e) => {
                          setDragging(name);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", name);
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOver(null);
                        }}
                      >
                        <AppIcon apps={p.apps} name={name} path={apps.find((a) => a.name === name)!.path} />
                        <span className="app-name" title={name}>{name}</span>
                        {p.channels.length > 1 && (
                          <svg className="grip" viewBox="0 0 10 16" aria-hidden="true">
                            <path d="M3 3h.01M7 3h.01M3 8h.01M7 8h.01M3 13h.01M7 13h.01" />
                          </svg>
                        )}
                        {p.appPresets[name] && <small className="app-preset" title={`${label} loads ${p.appPresets[name]} while ${name} is open`}>Loads {p.appPresets[name]}</small>}
                        {stray && (
                          <small className="app-stray">
                            Playing into {stray.label}. Set the output to Default in the app's own settings, then it follows the Mixer.
                          </small>
                        )}
                      </li>
                      );
                    })}
                    {mine.length === 0 && <li className="strip-apps-empty">{p.channels.length > 1 ? "Drop apps here" : "Apps playing sound show up here"}</li>}
                  </ul>

                  {/* Always there, so the foot doesn't jump while the balance moves. */}
                  {fader(key, label, c, (next) => p.onChannel(key, { ...c, ...next }), balanceLine(c.muted ? 0 : balancePull(keys, p.balance, key)))}
                </section>
              );
            })}

            {missing.map(({ key, label }) => (
              <section key={key} className="strip-col strip-add" style={{ order: slot(key) }} aria-label={`Add a ${label} channel`}>
                <h2 className="strip-plate">
                  <i className="swatch swatch-empty" style={{ "--channel": channelColor(key) } as React.CSSProperties} aria-hidden="true" />
                  {label}
                  <small>Not set up</small>
                </h2>
                <p className="hint">
                  {key === "media" ? "Music and video get their own volume and EQ." : "Discord gets its own volume and EQ."} Windows asks for permission once. Then drag {key === "media" ? "your music app" : "Discord"} here.
                </p>
                <button className="button" onClick={() => addChannel(key)} disabled={adding !== null}>
                  {adding === key ? "Waiting for Windows…" : `Add ${label} channel`}
                </button>
              </section>
            ))}
          </div>
          {hasBalance(keys) && <Balance keys={keys} balance={p.balance} onBalance={p.onBalance} />}
        </div>

        {p.output && (
          <section className={`strip-col strip-out${p.outputFader.muted ? " is-muted" : ""}`} aria-label="Output">
            <h2 className="strip-plate">
              {p.output.playing ? "Output" : "Stopped"}
              <small title={p.output.fullName}>{p.output.name}</small>
              {(p.battery || p.micMuted) && (
                <small>
                  {p.battery && <BatteryChip battery={p.battery.battery} device={p.battery.device.name} away={p.battery.battery.kind === "off" && p.battery.device.name !== p.output.name} />}
                  {p.battery && p.micMuted && ", "}
                  {p.micMuted && "mic muted"}
                </small>
              )}
            </h2>
            <div className="strip-eq">
              <button className="eq-thumb-button" onClick={p.onOutput} title="The headphone correction for this output. Change it in Devices." aria-label="Headphone correction">
                <EqThumb preset={p.output.correction?.preset} />
              </button>
              <span className="strip-correction">{p.output.correction ? p.output.correction.name : "No correction"}</span>
            </div>
            {/* Apps go into a channel, the channels go into the Output: the same place in the strip. */}
            <ul className="strip-in" aria-label="Channels in the Output">
              {p.channels.map((c) => (
                <li key={c.key} className={c.muted ? "is-off" : undefined} style={{ "--channel": channelColor(c.key) } as React.CSSProperties}>
                  <i className={`swatch${c.muted ? " swatch-empty" : ""}`} aria-hidden="true" />
                  <span>{c.label}</span>
                  <small>{c.muted ? "Muted" : faderDb(c.volume * (1 - balancePull(keys, p.balance, c.key)))}</small>
                </li>
              ))}
            </ul>
            {fader("out", "Output", p.outputFader, p.onOutputFader, "All channels")}
          </section>
        )}
      </div>
      {error && <p className="notice">{error}</p>}
    </div>
  );
}

const SCREEN_MODES: { mode: ScreenMode; label: string; detail: string }[] = [
  { mode: "stock", label: "The headset's own screen", detail: "EarShotMixer only draws on it while you turn the dial." },
  { mode: "ours", label: "EarShotMixer screen", detail: "The time, the battery and the sound you have on." },
  { mode: "off", label: "Dark", detail: "Nothing, until you turn a knob." },
];

/** The row with the battery levels Windows notifies at, for one headset. */
function AlertsRow(p: { name: string; alerts: BatteryAlerts; onAlerts(next: BatteryAlerts): void }) {
  const picked = p.alerts[p.name] ?? DEFAULT_ALERTS;
  return (
    <li className="row">
      <span className="row-title">Windows notification at</span>
      <span className="alert-levels" role="group" aria-label={`${shortName(p.name)}: Windows notification at`}>
        {ALERT_LEVELS.map(({ percent }) => (
          <label key={percent}>
            <input type="checkbox" className="checkbox" checked={picked.includes(percent)} onChange={(e) => p.onAlerts({ ...p.alerts, [p.name]: e.target.checked ? [...picked, percent] : picked.filter((l) => l !== percent) })} />
            {percent} %
          </label>
        ))}
      </span>
    </li>
  );
}

/** An output the guided check can be started for. `state`: "Has a plugin", "Learned" or nothing. */
export interface Detectable { id: string; name: string; hardware: string; icon: DeviceIcon; state: string }

/** Starts the guided check for any output: a headset EarShotMixer doesn't recognise, or one to check again. */
function DetectFeatures(p: { devices: Detectable[]; onDetect(device: Detectable): void }) {
  const [open, setOpen] = useState(false);
  const { box, trigger } = usePopover(open, () => setOpen(false));
  return (
    <>
      <h2>Headset not listed?</h2>
      <div className="actions actions-tight detect">
        <button ref={trigger} className="button" aria-expanded={open} disabled={p.devices.length === 0} onClick={() => setOpen(!open)}>
          Detect headset features
        </button>
        <span className="hint">Finds out whether a headset reports its battery, charging and when it is switched off.</span>
        {open && (
          <div ref={box} className="rail-list" role="group" aria-label="Device to check">
            {p.devices.map((d) => (
              <button key={d.id} className="rail-item" onClick={() => p.onDetect(d)}>
                <DeviceIconSvg icon={d.icon} />
                <span className="row-title">{d.name}</span>
                <small>{d.state}</small>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/**
 * Plugins are what EarShotMixer knows about particular hardware. One shows up here while its device
 * is plugged in, and its page is built from what that device's table says it can do.
 */
export function Plugins(p: {
  headset: HeadsetFeatures | null;
  state: HeadsetState | undefined;
  channels: { key: string; label: string }[];
  /** The channel the dial sets against Game. None: there is only one channel. */
  /** The dial sets the balance, which needs a Chat channel. */
  hasChat: boolean;
  dial: boolean;
  onDial(enabled: boolean): void;
  display: boolean;
  onDisplay(enabled: boolean): void;
  screen: ScreenSettings;
  onScreen(next: ScreenSettings): void;
  /** The user's choices, by "model:key". */
  headsetSettings: Record<string, number>;
  onHeadsetSetting(key: string, value: number): void;
  batteryAlerts: BatteryAlerts;
  onBatteryAlerts(next: BatteryAlerts): void;
  /** Headsets the guided check learned to read. */
  learned: (LearnedHeadset & { tells: string; tellsBattery: boolean })[];
  onForget(name: string): void;
  /** Every output a check can be started for. */
  detectable: Detectable[];
  onDetect(device: Detectable): void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const detect = <DetectFeatures devices={p.detectable} onDetect={p.onDetect} />;
  const learned = p.learned.length > 0 && (
    <>
      <h2>Learned from a check</h2>
      <ul className="group">
        {p.learned.map((l) => {
          const battery = batteryOf([l], l.name);
          return (
          <Fragment key={l.name}>
          <li className="row">
            <span className="row-title" title={l.name}>
              {shortName(l.name)}
              <small>Tells: {l.tells}</small>
            </span>
            {battery && battery.kind !== "off" && <BatteryChip battery={battery} device={shortName(l.name)} />}
            {l.online !== null ? (
              <span className="row-detail">{l.online ? "Switched on" : "Switched off"}</span>
            ) : (
              l.charging === null && l.battery === null && <span className="row-detail">Not heard from yet</span>
            )}
            <button className="link link-danger" onClick={() => p.onForget(l.name)}>
              Stop using
            </button>
          </li>
          {l.tellsBattery && <AlertsRow name={l.name} alerts={p.batteryAlerts} onAlerts={p.onBatteryAlerts} />}
          </Fragment>
          );
        })}
      </ul>
      <p className="hint hint-below">
        EarShotMixer uses only what the check detected. It listens and never asks, so after a start it knows nothing until the headset says something: one
        that was already off counts as on.
      </p>
    </>
  );
  if (!p.headset && learned)
    return (
      <div className="page">
        {detect}
        {learned}
      </div>
    );
  if (!p.headset) {
    return (
      <div className="page">
        <p className="hint">Nothing EarShotMixer has a plugin for is plugged in right now.</p>
        {detect}
      </div>
    );
  }
  const status = [
    p.state?.online === false ? "Headset switched off" : p.state?.online ? "Connected" : null,
    p.state?.online && p.state.charging ? "charging" : null,
    p.state?.online && p.state.battery !== null ? `battery ${Math.round(p.state.battery * 100)}%` : null,
    p.state?.online && p.state.micMuted ? "mic muted" : null,
  ].filter(Boolean).join(", ");

  if (open !== p.headset.model) {
    return (
      <div className="page">
        <p className="hint">Extras for the hardware you have plugged in. A plugin appears by itself when its device does.</p>
        <ul className="group">
          <li>
            <button className="row row-link" onClick={() => setOpen(p.headset!.model)}>
              <span className="row-title">{p.headset.model}</span>
              <span className="row-detail">{status}</span>
              <svg className="chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg>
            </button>
          </li>
        </ul>
        <p className="hint hint-below">
          Each plugin is a small table describing a device, written by someone who owns it and shipped with EarShotMixer.
        </p>
        {detect}
        {learned}
      </div>
    );
  }

  return (
    <div className="page">
      <div className="actions actions-tight">
        <button className="link" autoFocus onClick={() => setOpen(null)}>
          All plugins
        </button>
      </div>
      <h2>{p.headset.model}</h2>
      <p className="hint">{status}</p>
      {/* shortcut: every table so far has a battery, hide this for one that doesn't */}
      <h2>Low battery</h2>
      <ul className="group">
        <AlertsRow name={inDeviceName(p.headset.model)} alerts={p.batteryAlerts} onAlerts={p.onBatteryAlerts} />
      </ul>
      {p.headset.batterySteps && <p className="hint hint-below">{alertSteps(p.headset.batterySteps).replace(/ %/g, "\u00a0%")}</p>}
      {p.headset.dial || p.headset.settings.length > 0 ? (
        <>
          <h2>Controls</h2>
          <ul className="group">
            {p.headset.dial && (
              <li>
                <label className="row">
                  <span className="row-title">The ChatMix dial sets the Mixer's balance</span>
                  <input type="checkbox" role="switch" className="switch" checked={p.dial} onChange={(e) => p.onDial(e.target.checked)} />
                </label>
              </li>
            )}
            {p.headset.dial && p.headset.display && (
              <li>
                <label className={`row${p.dial ? "" : " is-unused"}`}>
                  <span className="row-title">Show the balance on its display while the dial turns</span>
                  <input type="checkbox" role="switch" className="switch" checked={p.display} disabled={!p.dial} onChange={(e) => p.onDisplay(e.target.checked)} />
                </label>
              </li>
            )}
            {p.headset.settings.map((s) => {
              const value = p.headsetSettings[`${p.headset!.model}:${s.key}`];
              return (
                <li key={s.key}>
                  <label className="row">
                    <span className="row-title">{s.label}</span>
                    <select value={value ?? ""} onChange={(e) => p.onHeadsetSetting(s.key, Number(e.target.value))}>
                      {/* The headset doesn't say what it is set to, so until the user picks, we don't pretend to know. */}
                      {value === undefined && <option value="">As it is</option>}
                      {Array.from({ length: s.max - s.min + 1 }, (_, i) => (
                        <option key={i} value={s.min + i}>
                          {s.names[i] ?? s.min + i}
                        </option>
                      ))}
                    </select>
                  </label>
                </li>
              );
            })}
          </ul>
          {p.headset.dial && (
            <p className="hint hint-below">
              {!p.hasChat && "The dial needs a Chat channel: add it in the Mixer. "}The slider in the Mixer makes the same balance. SteelSeries GG wants the dial for itself, so close it if the dial
              doesn't respond.
            </p>
          )}
        </>
      ) : (
        <p className="hint hint-below">The headset tells EarShotMixer its battery and when it is switched off, so the sound can move to your next device.</p>
      )}

      {p.headset.display && (
        <>
          <h2>Display</h2>
          <ul className="group" role="radiogroup" aria-label="What the display shows">
            {SCREEN_MODES.map((m) => (
              <li key={m.mode}>
                <label className="row row-choice">
                  <input type="radio" name="screen" checked={p.screen.mode === m.mode} onChange={() => p.onScreen({ ...p.screen, mode: m.mode })} />
                  <span className="row-title">{m.label}</span>
                  <span className="row-detail">{m.detail}</span>
                </label>
              </li>
            ))}
          </ul>
          <h2>Burn-in protection</h2>
          <ul className="group">
            <li>
              <label className={`row${p.screen.mode === "ours" ? "" : " is-unused"}`}>
                <span className="row-title">Move the EarShotMixer screen by a pixel every minute</span>
                <input type="checkbox" role="switch" className="switch" checked={p.screen.shift} onChange={(e) => p.onScreen({ ...p.screen, shift: e.target.checked })} />
              </label>
            </li>
            <li>
              <label className={`row${p.screen.mode === "ours" ? "" : " is-unused"}`}>
                <span className="row-title">Go dark when you are away from the PC</span>
                <select value={p.screen.idleMinutes} onChange={(e) => p.onScreen({ ...p.screen, idleMinutes: Number(e.target.value) })}>
                  {[1, 2, 5, 10, 30].map((m) => (
                    <option key={m} value={m}>{`After ${m} min`}</option>
                  ))}
                  <option value={0}>Never</option>
                </select>
              </label>
            </li>
          </ul>
          <p className="hint hint-below">
            An OLED keeps a ghost of whatever sits still on it for months. EarShotMixer can only protect the screen while it is the one drawing:
            with the headset's own screen selected, that is up to the headset. The dial and the volume knob show up on the EarShotMixer screen;
            anything else you do on the headset gives it its own screen back for ten seconds, so its menu stays usable.
          </p>
        </>
      )}
    </div>
  );
}

/** The mic's two sliders with a middle say the direction in words, not with a sign. */
const formatCents = (v: number) => (v === 0 ? "Normal" : `${Math.abs(v)} ${v > 0 ? "higher" : "lower"}`);
const formatMicVolume = (db: number) => (db === 0 ? "Normal" : `${Math.abs(db)} dB ${db > 0 ? "louder" : "quieter"}`);

type CompressorNumber = Exclude<keyof Compressor, "on">;
/** `text`: what the value reads, when it isn't `format(value)`. */
type Slider = { title: string; detail?: string; value: number; text?: string; min: number; max: number; step?: number; log?: boolean; negate?: boolean; reset: number; format(v: number): string; onChange(v: number): void };
/**
 * The compressor's own numbers, the same on the Mic page and on a channel's. In the app it is "Loudness
 * equalization (compressor)": in front are "Soften loud sounds" (threshold and ratio together, see micsetup.ts)
 * and Boost; the others sit in a closed "Advanced". The names say what a slider does (issue #8), the saved keys
 * stay. `detail` is the tooltip.
 */
const COMPRESSOR_SLIDERS: (Omit<Slider, "value" | "reset" | "onChange"> & { key: CompressorNumber })[] = [
  // The threshold without its minus: further right, quieter sounds are turned down too.
  { key: "thresholdDb", title: "Sensitivity", detail: "Higher also turns down quieter sounds", min: -COMPRESSOR_LIMITS.thresholdDb[1], max: -COMPRESSOR_LIMITS.thresholdDb[0], step: 1, negate: true, format: (v) => `${v} dB` },
  { key: "ratio", title: "Ratio", detail: "How firmly loud parts are turned down", min: COMPRESSOR_LIMITS.ratio[0], max: COMPRESSOR_LIMITS.ratio[1], log: true, format: (v) => `${v}:1` },
  { key: "attackMs", title: "Reaction (Attack)", detail: "How fast it turns down", min: COMPRESSOR_LIMITS.attackMs[0], max: COMPRESSOR_LIMITS.attackMs[1], log: true, format: (v) => `${v} ms` },
  { key: "releaseMs", title: "Recovery (Release)", detail: "How fast it lets go", min: COMPRESSOR_LIMITS.releaseMs[0], max: COMPRESSOR_LIMITS.releaseMs[1], log: true, format: (v) => `${v} ms` },
  { key: "makeupDb", title: "Boost", detail: "Makes everything louder", min: COMPRESSOR_LIMITS.makeupDb[0], max: COMPRESSOR_LIMITS.makeupDb[1], step: 0.5, format: formatDb },
];
const LOUDNESS = "Loudness equalization (compressor)";
const SOFTEN_TITLE = "Soften loud sounds";

/** The sliders for a compressor: "Soften loud sounds" and Boost in front, the four others for Advanced. `voice`: the mic's pair from the voice setup. */
function compressorSliders(c: Compressor, onChange: (c: Compressor) => void, voice?: Soften): { main: Slider[]; advanced: Slider[] } {
  const number = ({ key, ...s }: (typeof COMPRESSOR_SLIDERS)[number]): Slider => ({ ...s, value: c[key], reset: DEFAULT_COMPRESSOR[key], onChange: (v) => onChange({ ...c, [key]: v }) });
  // Moving it sets only the threshold and ratio; Boost, Reaction and Recovery stay.
  const softenSlider: Slider = {
    title: SOFTEN_TITLE,
    detail: "Makes loud sounds quieter",
    value: Math.round(softenAt(c).a * 100),
    text: softenLabel(c, voice),
    min: 0,
    max: 100,
    step: 5,
    reset: SOFTEN_DEFAULT * 100,
    format: (v) => softenPercent(v / 100),
    onChange: (v) => onChange({ ...c, ...soften(v / 100) }),
  };
  const [boost, ...advanced] = [COMPRESSOR_SLIDERS[4], ...COMPRESSOR_SLIDERS.slice(0, 4)].map(number);
  return { main: [softenSlider, boost], advanced };
}
/** An Advanced that opens past the window's edge comes into view, so its sliders aren't below the fold. */
const showOpened = (e: React.SyntheticEvent<HTMLDetailsElement>) => void (e.currentTarget.open && e.currentTarget.scrollIntoView({ block: "nearest" }));
/** "Advanced (changed)" when the threshold and ratio are no step of "Soften loud sounds", or Reaction or Recovery isn't at its default, so a hidden setting doesn't surprise. */
const advancedTitle = (c: Compressor) => `Advanced${!softenAt(c).exact || c.attackMs !== DEFAULT_COMPRESSOR.attackMs || c.releaseMs !== DEFAULT_COMPRESSOR.releaseMs ? " (changed)" : ""}`;
/** Whole dB with its sign: "+5 dB", "−6 dB", "0 dB". */
const formatWholeDb = (db: number) => `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db)} dB`;
/** What a compressor is doing now, from how far it turns the sound down. */
const nowDb = (reduction: number) => `Now ${formatWholeDb(-Math.round(reduction))}`;
const shown = (s: Slider) => s.text ?? s.format(s.negate ? 0 - s.value : s.value);

/** `log`: equal steps multiply the value, which is rounded to two digits. `negate`: shown and moved without the value's minus. */
function EffectSlider(p: Slider & { id?: string; disabled?: boolean }) {
  const sign = (v: number) => (p.negate ? 0 - v : v);
  const to = (v: number) => (p.log ? Math.log(v / p.min) / Math.log(p.max / p.min) : v);
  const from = (v: number) => (p.log ? Number((p.min * (p.max / p.min) ** v).toPrecision(2)) : v);
  return (
    <input
      id={p.id}
      type="range"
      className={p.min === -p.max ? "has-middle" : undefined}
      disabled={p.disabled}
      min={to(p.min)}
      max={to(p.max)}
      step={p.log ? 0.01 : p.step}
      value={to(sign(p.value))}
      aria-valuetext={shown(p)}
      onChange={(e) => p.onChange(sign(from(e.target.valueAsNumber)))}
      onDoubleClick={() => p.onChange(p.reset)}
      title={resetTip(p.format(sign(p.reset)), p.detail)}
    />
  );
}

/** A slider under its name and value; what it does is in the tooltip, over its name and over the slider. */
function SliderCell(p: Slider) {
  return (
    <label>
      <span className="cap" title={p.detail}>
        {p.title}
      </span>
      <output>{shown(p)}</output>
      <EffectSlider {...p} />
    </label>
  );
}

/** An effect with a switch, under the EQ of a channel or the mic: its head, and its sliders while it is on. */
function EffectStrip(p: {
  title: string;
  info?: React.ReactNode;
  state: string;
  on: boolean;
  /** Null hides the switch and Reset: something else (the voice setup) has the settings. */
  onSwitch: ((on: boolean) => void) | null;
  resetLabel: string;
  atDefaults: boolean;
  onReset(): void;
  children?: React.ReactNode;
}) {
  const switchId = useId();
  return (
    <section className="effect" aria-label={p.title} data-reset-scope>
      {/* Reset and the "i" sit outside the labels, so a click on them never switches the effect. */}
      <div className="effect-head">
        <label htmlFor={switchId}>
          <b>{p.title}</b>
        </label>
        {p.info && <InfoTip label={`About ${p.title}`}>{p.info}</InfoTip>}
        <label htmlFor={switchId} className="effect-state" title={p.state}>
          <small>{p.state}</small>
        </label>
        {p.onSwitch && p.on && !p.atDefaults && <ResetButton label={p.resetLabel} onReset={p.onReset} />}
        {p.onSwitch && <input id={switchId} type="checkbox" role="switch" className="switch" checked={p.on} onChange={(e) => p.onSwitch!(e.target.checked)} />}
      </div>
      {p.children}
    </section>
  );
}

/** An effect that is one slider: one row. With `onSwitch` it ends in a switch; off keeps the slider where it was. */
function SliderStrip({ on = true, onSwitch, ...p }: Slider & { caption: string; disabled?: boolean; on?: boolean; onSwitch?(on: boolean): void }) {
  const id = useId();
  return (
    <section className="effect-row" aria-label={p.title}>
      <label htmlFor={id}>
        <b>{p.title}</b>
      </label>
      <label htmlFor={id} className="effect-row-caption" title={p.caption}>
        <small>{p.caption}</small>
      </label>
      <EffectSlider {...p} id={id} disabled={p.disabled || !on} />
      <output htmlFor={id}>{on ? shown(p) : "Off"}</output>
      {onSwitch && <input type="checkbox" role="switch" className="switch" aria-label={`${p.title} on`} checked={on} disabled={p.disabled} onChange={(e) => onSwitch(e.target.checked)} />}
    </section>
  );
}

/**
 * A round "i" after a heading, with a popover that explains it. It opens on hover, on a click (which keeps it open)
 * and from the keyboard; moving off it (unless clicked), Escape or a click elsewhere closes it. Its Escape is its own,
 * so it never also cancels the voice setup. It sits in the top layer, so a scrolled page or the window's edge can't cut it.
 */
export function InfoTip(p: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState<false | "hover" | "pinned">(false);
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const el = tip.current;
    if (!el) return;
    if (!open) return void (el.matches(":popover-open") && el.hidePopover());
    if (!el.matches(":popover-open")) el.showPopover();
    // Under the button, or over it when there is no room below; never past the window's edge.
    const place = () => {
      const b = button.current!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const top = b.bottom + 6 + r.height <= innerHeight - 8 ? b.bottom + 6 : Math.max(8, b.top - 6 - r.height);
      el.style.top = `${top}px`;
      el.style.left = `${clamp(b.left + b.width / 2 - r.width / 2, 8, innerWidth - r.width - 8)}px`;
    };
    place();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // caught on the way down at window, so nothing further on hears it
      setOpen(false);
    };
    const away = (e: PointerEvent) => !button.current?.contains(e.target as Node) && !el.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="info-button"
        aria-label={p.label}
        aria-expanded={!!open}
        aria-controls={id}
        onClick={() => setOpen((o) => (o === "pinned" ? false : "pinned"))}
        onPointerEnter={() => setOpen((o) => o || "hover")}
        onPointerLeave={() => setOpen((o) => (o === "hover" ? false : o))}
      >
        i
      </button>
      <div ref={tip} id={id} popover="manual" role="tooltip" className="info-tip">
        {p.children}
      </div>
    </>
  );
}

/** The explainer's content: a quiet and a loud sound before (grey) and after (white), at the settings as they are. */
function LoudnessExplainer(p: { settings: Compressor; mic?: boolean }) {
  const { settings: c } = p;
  const rows: [string, number][] = p.mic ? [["Whisper", -38], ["Shouting", -6]] : [["Footsteps", -38], ["Explosions", -6]];
  const width = (db: number) => `${clamp((db + 60) / 60, 0, 1) * 100}%`; // -60 to 0 dBFS
  return (
    <>
      <p>{p.mic ? "Turns down your loud voice." : "Turns down loud sounds."} Boost then makes everything louder.</p>
      <ul className="info-rows">
        {rows.map(([name, x]) => {
          const change = c.on ? Math.round(curve(x, c.thresholdDb, c.ratio) + c.makeupDb - x) : 0;
          return (
            <li key={name}>
              <span>{name}</span>
              <span className="info-bars" aria-hidden="true">
                <i style={{ width: width(x) }} />
                <b style={{ width: width(x + change) }} />
              </span>
              <output>{formatWholeDb(change)}</output>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** How far a compressor turns the sound down, in dB, held for a moment so it can be read. */
function useReduction(read: () => Promise<number>, active: boolean) {
  const latest = useRef(read);
  latest.current = read;
  const [reduction, setReduction] = useState(0);
  useEffect(() => {
    if (!active) return void setReduction(0);
    const poll = setInterval(() => latest.current().then((v) => setReduction((held) => Math.max(v, held * 0.8)), () => {}), 100);
    return () => clearInterval(poll);
  }, [active]);
  return reduction;
}

/** How far the mix just went over full scale and whether this channel's EQ is why. Null: it didn't, or nobody asks. */
function useMixOver(mix: Parameters<typeof Equalizer>[0]["mix"], wanted: boolean) {
  const [over, setOver] = useState<(Over & { eq: boolean }) | null>(null);
  const active = wanted && !!mix?.playing;
  const { levels, channel, settings } = mix ?? {};
  useEffect(() => {
    // A new setting makes the old peak meaningless; readings from before it are still on their way for a moment.
    setOver(null);
    if (!active || !levels || !channel) return;
    const settled = performance.now() + 200;
    let held: LevelsNow = {};
    let last = 0;
    let waiting = false;
    let live = true;
    // Driven by animation frames like the Mixer's meters: it stops by itself while the window sits in the tray.
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      if (waiting || now - last < 50) return;
      last = now;
      waiting = true;
      levels()
        .then((read) => {
          const at = performance.now();
          if (!live || at < settled || read.unlimited === undefined) return;
          held = holdLevels(held, read);
          const eq = eqIsWhy(held, channel);
          setOver((old) => {
            const next = overNow(old, read.unlimited, at);
            return next === old ? old : next && { ...next, eq: old?.db === next.db ? old.eq : eq };
          });
        }, () => {})
        .finally(() => (waiting = false));
    };
    let frame = requestAnimationFrame(loop);
    return () => {
      live = false;
      cancelAnimationFrame(frame);
    };
  }, [active, levels, channel, settings]);
  return over;
}

/** The compressor's numbers at their defaults (on or off doesn't count): no Reset. */
const compressorAtDefaults = (c: Compressor) => COMPRESSOR_SLIDERS.every(({ key }) => c[key] === DEFAULT_COMPRESSOR[key]);
/** Reset puts the numbers back and leaves the switch alone, so the effect keeps running. */
const resetCompressor = (c: Compressor): Compressor => ({ ...DEFAULT_COMPRESSOR, on: c.on });

/** The compressor, on a channel's page and on the Mic page. */
function CompressorStrip(p: {
  settings: Compressor;
  playing: boolean;
  reduction(): Promise<number>;
  onChange(settings: Compressor): void;
  /** The mic's: worded for a voice, with the voice setup, which takes the sliders' place while it runs. */
  mic?: { voice?: Soften; setup: React.ReactNode; onSetUp(): void };
}) {
  const { settings, mic } = p;
  const reduction = useReduction(p.reduction, p.playing && settings.on);
  const sliders = compressorSliders(settings, p.onChange, mic?.voice);
  const idle = mic ? "Quiet voice easier to hear, loud voice softer" : "Quiet sounds easier to hear, loud ones softer";
  return (
    <EffectStrip
      title={LOUDNESS}
      info={<LoudnessExplainer settings={settings} mic={!!mic} />}
      state={!settings.on ? idle : p.playing ? nowDb(reduction) : mic ? "Works while the mic is on" : "Works while something plays"}
      on={settings.on}
      onSwitch={mic?.setup ? null : (on) => p.onChange({ ...settings, on })}
      resetLabel={`Reset ${LOUDNESS}`}
      atDefaults={compressorAtDefaults(settings)}
      onReset={() => p.onChange(resetCompressor(settings))}
    >
      {mic?.setup}
      {settings.on && !mic?.setup && (
        <>
          <div className="effect-sliders">{sliders.main.map((s) => <SliderCell key={s.title} {...s} />)}</div>
          <details className="fold effect-advanced" onToggle={showOpened}>
            <summary>{advancedTitle(settings)}</summary>
            <div className="effect-sliders effect-sliders-four">{sliders.advanced.map((s) => <SliderCell key={s.title} {...s} />)}</div>
          </details>
        </>
      )}
      {mic && !mic.setup && (
        <div className="effect-setup">
          <span>
            Set it by your voice <small>From four short takes of your voice</small>
          </span>
          {/* Works with the compressor off too: the setup switches it on. */}
          <button className="button" disabled={!p.playing} onClick={mic.onSetUp} title={p.playing ? "Soften loud sounds, boost and mic volume, from four short takes of your voice" : "Switch the mic on first"}>
            Tune to my voice
          </button>
        </div>
      )}
    </EffectStrip>
  );
}

const NOISE_REMOVAL = "Remove background noise";
const formatStrength = (v: number) => (v === 0 ? "Off" : `${Math.round(v * 100)} %`);

/**
 * Sets the mic's compressor from the person's own voice (micsetup.ts does the arithmetic). Each take
 * starts on a button. Nothing changes until the four takes are in; from then on, closing it any way
 * but Keep (Undo, Escape, leaving the page, the mic stopping or changing) puts back the compressor
 * and the mic volume as they were when it opened. Noise removal, pitch and EQ are left as they are.
 */
function VoiceSetup(p: {
  mic: SavedMic;
  inputLevel(): Promise<number>;
  /** The page's own poll of the outgoing level hands each reading here while set: two pollers would split the peaks. */
  outputTap: { current: ((peak: number) => void) | null };
  onMic(mic: SavedMic): void;
  onClose(): void;
}) {
  const [step, setStep] = useState(0);
  const [listening, setListening] = useState(false);
  const [left, setLeft] = useState(0);
  const [db, setDb] = useState(METER_FLOOR_DB);
  const [message, setMessage] = useState<string | null>(null);
  const [result, setResult] = useState<{ tuned: Tuned; makeupDb: number; volumeDb: number; talkOut: number; clipped: boolean } | null>(null);
  const latest = useRef(p);
  latest.current = p;
  const original = useRef({ compressor: p.mic.compressor, volumeDb: p.mic.volumeDb });
  const levels = useRef<Partial<Levels>>({});
  const tuned = useRef<Tuned | null>(null);
  const clipped = useRef(false);
  const applied = useRef(false);
  const kept = useRef(false);
  const apply = (compressor: Compressor, volumeDb: number) => {
    applied.current = true;
    latest.current.onMic({ ...latest.current.mic, compressor, volumeDb });
  };
  // However it closes: unless kept, what it applied goes back. (StrictMode's extra cleanup comes before anything is applied.)
  useEffect(
    () => () => {
      if (applied.current && !kept.current) latest.current.onMic({ ...latest.current.mic, ...original.current });
    },
    [],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && latest.current.onClose();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  // It opens under the fold of a short window and grows at the end: keep its buttons on screen.
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => void box.current?.scrollIntoView({ block: "nearest" }), [step, message, result]);

  const { take, say, line, seconds } = STEPS[step];
  const finish = (samples: number[]) => {
    setListening(false);
    setDb(METER_FLOOR_DB);
    const l = levels.current;
    if (take === "quiet") {
      l.quiet = quietLevel(samples);
      return setStep(1);
    }
    const notHeard = (extra: string) => setMessage(`We didn't hear you. ${extra}`);
    if (take === "check") {
      const t = tuned.current!;
      const talkOut = voiceLevel(samples, l.quiet! + t.compressor.makeupDb + t.volumeDb);
      if (talkOut === null) return notHeard("Talk the way you did a moment ago, then try again.");
      const fix = correct({ makeupDb: t.compressor.makeupDb, volumeDb: t.volumeDb, gainMaxDb: t.gainMaxDb }, talkOut);
      const makeupDb = fix?.makeupDb ?? t.compressor.makeupDb;
      const volumeDb = fix?.volumeDb ?? t.volumeDb;
      if (fix) apply({ ...t.compressor, makeupDb }, volumeDb);
      const moved = makeupDb + volumeDb - t.compressor.makeupDb - t.volumeDb;
      return setResult({ tuned: t, makeupDb, volumeDb, talkOut: talkOut + moved, clipped: clipped.current });
    }
    const level = voiceLevel(samples, l.quiet!);
    if (level === null)
      return notHeard(
        take === "whisper" && latest.current.mic.denoise
          ? "Noise removal can take a whisper for noise: turn Remove background noise down a little, then try again."
          : "Try again, a little closer to the microphone.",
      );
    l[take] = level;
    if (take === "loud") clipped.current = Math.max(...samples) > CLIP_DB;
    if (take !== "loud") return setStep(step + 1);
    const wrong = outOfOrder(l as Levels);
    if (wrong) {
      setMessage(
        wrong === "whisper"
          ? "Your whisper came out nearly as loud as your normal voice. Whisper again, as softly as you would at night."
          : "Your raised voice came out hardly louder than your normal one. Raise it again, as if calling across a room.",
      );
      return setStep(STEPS.findIndex((s) => s.take === wrong));
    }
    tuned.current = tune(l as Levels);
    apply(tuned.current.compressor, tuned.current.volumeDb);
    setStep(step + 1);
  };
  const done = useRef(finish);
  done.current = finish;

  useEffect(() => {
    if (!listening) return;
    const samples: number[] = [];
    let over = false;
    const heard = (peak: number) => {
      if (over) return;
      const level = toDb(peak);
      samples.push(level);
      setDb(Math.max(METER_FLOOR_DB, level));
    };
    const started = performance.now();
    const output = take === "check";
    if (output) latest.current.outputTap.current = heard;
    const poll = output ? undefined : setInterval(() => latest.current.inputLevel().then(heard, () => {}), 50);
    const tick = setInterval(() => {
      const gone = (performance.now() - started) / 1000;
      setLeft(Math.max(0, Math.ceil(seconds - gone)));
      if (gone >= seconds && !over) {
        over = true;
        done.current(samples);
      }
    }, 100);
    setLeft(seconds);
    return () => {
      over = true;
      clearInterval(poll);
      clearInterval(tick);
      if (output) latest.current.outputTap.current = null;
    };
  }, [listening, take, seconds]);

  if (result) {
    const t = result.tuned;
    const rows: [string, string][] = [
      [SOFTEN_TITLE, "Your voice"],
      ["Boost", formatDb(result.makeupDb)],
      ["Mic volume", formatMicVolume(result.volumeDb)],
    ];
    return (
      <section ref={box} className="voice-setup" aria-label="Tune to my voice" aria-live="polite">
        <p className="cap">Your voice, measured</p>
        <ul className="group">
          {rows.map(([title, value]) => (
            <li key={title} className="row row-short">
              <span className="row-title">{title}</span>
              <output>{value}</output>
            </li>
          ))}
        </ul>
        <p className="hint">Your normal voice now peaks around {Math.round(result.talkOut)} dBFS. A whisper comes out a little quieter, a raised voice a little louder.</p>
        {t.limited === "noise" && <p className="notice">Your room is noisy enough that lifting a whisper would lift the noise with it, so whispers stay quiet.</p>}
        {t.limited === "range" && <p className="notice">Your voice is quiet, so whispers stay quieter than they could. Turn the microphone up in Windows (Sound settings, your microphone, Input volume), then run this again.</p>}
        {result.clipped && <p className="notice">Your raised voice nearly clipped before EarShotMixer got it. Turn the microphone down in Windows (Sound settings, your microphone, Input volume), then run this again.</p>}
        <div className="actions actions-tight">
          <button
            className="button button-primary"
            onClick={() => {
              kept.current = true;
              const { thresholdDb, ratio } = latest.current.mic.compressor;
              p.onMic({ ...latest.current.mic, voice: { thresholdDb, ratio } }); // so the slider says "Your voice"
              p.onClose();
            }}
          >
            Keep
          </button>
          <button className="link link-quiet" title="Back to how it was before the setup" onClick={p.onClose}>
            Undo
          </button>
        </div>
      </section>
    );
  }
  return (
    <section ref={box} className="voice-setup" aria-label="Tune to my voice" aria-live="polite">
      <div className="voice-setup-head">
        <p className="cap">
          Step {step + 1} of {STEPS.length}
        </p>
        <div className="ear-progress" aria-hidden="true">
          {STEPS.map((s, i) => (
            <i key={s.take} className={i < step ? "is-done" : i === step ? "is-now" : ""} />
          ))}
        </div>
      </div>
      <p className="voice-setup-say">{say}</p>
      {line && <p className="voice-setup-line">“{line}”</p>}
      {take === "quiet" && !listening && <p className="hint">So EarShotMixer hears your room on its own: fans, hum, whatever is always there.</p>}
      {take === "check" && !listening && <p className="hint">The new settings are on. This checks how you come out, mic EQ and all.</p>}
      <span className="meter meter-wide" role="meter" aria-label="Level now" aria-valuemin={METER_FLOOR_DB} aria-valuemax={0} aria-valuenow={Math.round(db)}>
        <span className="meter-bar" style={{ clipPath: `inset(0 ${(db / METER_FLOOR_DB) * 100}% 0 0)` }} />
      </span>
      {message && !listening && <p className="notice">{message}</p>}
      <div className="actions actions-tight">
        {listening ? (
          <span className="voice-setup-left" role="timer">
            {left} s
          </span>
        ) : (
          <button
            className="button button-primary"
            onClick={() => {
              setMessage(null);
              setListening(true);
            }}
          >
            {message ? "Try again" : take === "quiet" ? "Start" : "Go"}
          </button>
        )}
        <button className="button button-quiet" onClick={p.onClose} title="Esc">
          Cancel
        </button>
      </div>
    </section>
  );
}

/** Where the voice goes: a real microphone, background noise removed, into VB-CABLE, which apps see as a microphone. */
export function Mic(p: {
  mics: Device[];
  /** VB-CABLE's input, when the cable is installed. */
  cable: Device | undefined;
  mic: SavedMic;
  /** The one the mic path uses, or would: first in the list that is there. */
  inUse: string | null;
  headsets: LearnedHeadset[];
  /** The headset's model name while it is switched off: Windows still lists its mic. */
  headsetAway: string | null;
  status: MicSnapshot;
  level(): Promise<number>;
  /** The voice at the compressor's input since the last call, for the voice setup. */
  inputLevel(): Promise<number>;
  /** How far the compressor turned the voice down since the last call, in dB. */
  reduction(): Promise<number>;
  onMic(mic: SavedMic): void;
  onRefresh(): void;
  onCableSite(): void;
  /** The outgoing voice, for the Mic EQ's analyser. */
  spectrum(): Promise<number[] | null>;
  onAnalysing(on: boolean): void;
  onUndoEq: (() => void) | null;
  /** Where "Test mic" plays the voice. Null: there is no output yet. */
  listenOn: string | null;
  testing: boolean;
  onTesting(on: boolean): void;
}) {
  const [checked, setChecked] = useState(false);
  const mics = p.mics.filter((d) => !isCable(d)); // the cable's own output is what apps listen to, not a mic to clean
  const nameOf = (m: { id: string; name: string }) => mics.find((d) => d.id === m.id)?.name ?? m.name;
  const online = (m: { id: string; name: string }) => deviceOnline(m, mics, p.headsetAway);
  const available = mics.filter((d) => !p.mic.list.some((m) => m.id === d.id));
  const running = p.mic.on && p.status.running && !p.status.error;
  const [peak, setPeak] = useState(0);
  const outputTap = useRef<((peak: number) => void) | null>(null);
  useEffect(() => {
    if (!running) return void setPeak(0);
    const poll = setInterval(
      () =>
        p.level().then((v) => {
          outputTap.current?.(v);
          setPeak((held) => Math.max(v, held * 0.8));
          const now = performance.now();
          if (now >= settled.current) setOver((held) => overNow(held, v, now));
        }, () => {}),
      50,
    );
    return () => clearInterval(poll);
  }, [p.level, running]);
  // A new setting or mic makes the old peak meaningless; readings from before it are still on their way for a moment.
  const [over, setOver] = useState<Over | null>(null);
  const settled = useRef(0);
  useEffect(() => {
    settled.current = performance.now() + 200;
    setOver(null);
  }, [p.mic.eq, p.mic.volumeDb, p.mic.compressor, p.mic.pitch, p.mic.denoise, p.mic.strength, p.inUse, running]);
  // The voice setup ends (and puts back what it changed) when the mic stops or another one takes over.
  const [settingUp, setSettingUp] = useState(false);
  useEffect(() => setSettingUp(false), [running, p.inUse]);
  const db = Math.min(0, Math.max(METER_FLOOR_DB, toDb(peak))); // what leaves is never over 0: the limiter
  const { pitch, compressor } = p.mic;
  const setPitch = (change: Partial<MicPitch>) => p.onMic({ ...p.mic, pitch: { ...pitch, ...change } });

  if (!p.cable) {
    return (
      <div className="page">
        <h2>Virtual microphone</h2>
        <p className="hint">
          EarShotMixer cleans up your microphone and hands the result to Discord, Teams and your games as a microphone of its own. That needs a virtual audio cable: VB-CABLE, by VB-Audio Software,
          from www.vb-cable.com. VB-CABLE is donationware; all participations are welcome.
        </p>
        <div className="actions">
          <button className="button button-primary" onClick={p.onCableSite}>
            Get VB-CABLE
          </button>
          <button className="button" onClick={() => (setChecked(true), p.onRefresh())}>
            Check again
          </button>
        </div>
        <p className="hint hint-below" role="status">{checked ? "Not there yet. After installing it, Windows has to restart before it shows up." : "Install it, restart Windows, then come back here."}</p>
      </div>
    );
  }
  const pinned = p.mic.list.find((m) => m.id === p.mic.chosen);
  const broadcast = isBroadcast(mics.find((d) => d.id === p.inUse)?.name);
  const canTest = running && !!p.listenOn;
  const testLine = !p.mic.on ? "Switch the mic on first" : p.status.error ? "Mic failed" : !p.status.running ? "Starting" : !p.listenOn ? "Add your headphones in Devices first" : p.testing ? `On ${p.listenOn}` : "With all effects and EQ";
  return (
    <div className="page page-mic">
      <h2>You talk into</h2>
      {p.mic.list.length > 0 && (
        <DeviceOrder
          items={p.mic.list}
          kind="mic"
          nameOf={(m) => nameOf(m) || "Unknown microphone"}
          devices={mics}
          headsets={p.headsets}
          stateOf={(m) => (m.id === p.inUse && running ? "active" : online(m) ? "online" : "offline")}
          onItems={(list) => p.onMic({ ...p.mic, list, chosen: list.some((m) => m.id === p.mic.chosen) ? p.mic.chosen : null, on: p.mic.on && list.length > 0 })}
          chosen={p.mic.chosen}
          selected={p.mic.on ? p.inUse : null}
          unused={(m) => !p.mic.autoSwitch && m.id !== p.inUse}
          use="Use this"
          useTitle="Talk into this one now, whatever the order says"
          canUse={p.mic.list.length > 1}
          onUse={(m) => p.onMic({ ...p.mic, chosen: m.id })}
        />
      )}
      <p className="hint hint-below">
        {p.mic.list.length === 0
          ? "Add the microphone you talk into."
          : pinned && p.mic.autoSwitch
            ? `You picked ${shortName(nameOf(pinned), mics)} by hand.`
            : p.mic.list.length === 1
            ? available.length > 0 && "Add a second one to fall back on when this one is off or unplugged."
            : p.mic.autoSwitch
              ? "In your order of preference. When one is switched off or unplugged, the next one goes live by itself."
              : `Only ${shortName(nameOf(pinned ?? p.mic.list[0]), mics)} is used. It never switches by itself.`}
        {pinned && <> <FollowOrder onClick={() => p.onMic({ ...p.mic, chosen: null })} /></>}
      </p>
      {p.mic.list.length > 1 && (
        <>
          <ul className="group group-below">
            <li>
              <label className="row">
                <span className="row-title">Switch microphones automatically</span>
                <input type="checkbox" role="switch" className="switch" checked={p.mic.autoSwitch} onChange={(e) => p.onMic({ ...p.mic, autoSwitch: e.target.checked })} />
              </label>
            </li>
          </ul>
          <p className="hint hint-below">Also when a supported headset is switched off, and back when it is on again.</p>
        </>
      )}
      {available.length > 0 && (
        <ul className="group group-below">
          {available.map((d) => (
            <li key={d.id} className="row">
              <span className="row-title" title={d.name}>{shortName(d.name, mics)}</span>
              <button className="link" onClick={(e) => (focusNext(e.currentTarget.closest("ul"), '[aria-label="Mic on"]'), p.onMic({ ...p.mic, list: [...p.mic.list, { id: d.id, name: d.name }] }))}>
                Add
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Stays in view under the toolbar while the page scrolls, so the level and the test are there while tuning below. */}
      <div className="mic-test-dock">
        <section className={`mic-test${p.testing ? " is-testing" : ""}`} aria-label="Mic test">
          <button className={`button mic-test-button${p.testing ? " is-on" : " button-primary"}`} disabled={!canTest} onClick={() => p.onTesting(!p.testing)} title={p.testing ? "About 0.1 s late" : undefined}>
            {p.testing ? "Stop testing" : "Test mic"}
          </button>
          <span className="mic-test-text">
            <b>{p.testing ? "You hear yourself" : "Hear how you sound"}</b>
            <small title={testLine}>{testLine}</small>
          </span>
          <span className="level-meter">
            <span className="meter meter-wide" role="meter" aria-label="Mic level" aria-valuemin={METER_FLOOR_DB} aria-valuemax={0} aria-valuenow={Math.round(db)}>
              <span className="meter-bar" style={{ clipPath: `inset(0 ${(db / METER_FLOOR_DB) * 100}% 0 0)` }} />
            </span>
            {/* Where the peaks of normal speech belong: -18 to -6 dBFS. */}
            <span className="mic-target" aria-hidden="true">
              <i>Good</i>
            </span>
          </span>
          <output>{running ? (db <= METER_FLOOR_DB ? "Silent" : `${Math.round(db)} dBFS`.replace("-", "−")) : "Off"}</output>
        </section>
      </div>

      {p.mic.on && p.status.error && <p className="notice notice-below">{p.status.error}</p>}
      <p className="hint hint-below mic-hint">
        {running ? (
          <>
            Talk normally: the loudest parts should reach “Good”. In Discord, Teams and your games, pick <strong>EarShotMixer Mic</strong> as the microphone. “EarShotMixer Mic Feed” is the cable's other end, not a microphone.
          </>
        ) : p.inUse ? (
          "While this is off, apps that use EarShotMixer Mic hear silence. Switch it on at the top, or pick your real microphone in the app."
        ) : (
          "Add the microphone you talk into first."
        )}
      </p>

      <Equalizer volume={{ db: p.mic.volumeDb, over: over?.db ?? 0, onChange: (volumeDb) => p.onMic({ ...p.mic, volumeDb }) }} preset={p.mic.eq} correction={undefined} bypass={false} accent={channelColor("mic")} morphKey="mic" spectrum={p.spectrum} onAnalysing={p.onAnalysing} onUndo={p.onUndoEq} onPreset={(eq) => p.onMic({ ...p.mic, eq })} />

      <SliderStrip title="Mic volume" caption="Use this, not Windows' slider" value={p.mic.volumeDb} min={-12} max={12} step={0.5} reset={0} format={formatMicVolume} onChange={(volumeDb) => p.onMic({ ...p.mic, volumeDb })} />
      <SliderStrip
        title={NOISE_REMOVAL}
        caption={broadcast ? "NVIDIA Broadcast already does this" : "Fans, keys and room hum"}
        disabled={broadcast}
        on={!broadcast && p.mic.denoise}
        onSwitch={(denoise) => p.onMic({ ...p.mic, denoise })}
        value={p.mic.strength}
        min={0.05} // nothing removed is the switch
        max={1}
        step={0.05}
        reset={1}
        format={formatStrength}
        onChange={(strength) => p.onMic({ ...p.mic, strength })}
      />
      <SliderStrip title="Pitch" caption="Lower also sounds bigger. Adds about 10 ms" detail="In cents, hundredths of a semitone" on={pitch.on} onSwitch={(on) => setPitch({ on })} value={pitch.cents} min={-300} max={300} step={5} reset={DEFAULT_PITCH.cents} format={formatCents} onChange={(cents) => setPitch({ cents })} />
      <CompressorStrip
        settings={compressor}
        playing={running}
        reduction={p.reduction}
        onChange={(c) => p.onMic({ ...p.mic, compressor: c })}
        mic={{
          voice: p.mic.voice,
          setup: settingUp && <VoiceSetup mic={p.mic} inputLevel={p.inputLevel} outputTap={outputTap} onMic={p.onMic} onClose={() => setSettingUp(false)} />,
          onSetUp: () => setSettingUp(true),
        }}
      />
      <p className="hint">The virtual microphone is VB-CABLE by VB-Audio Software, www.vb-cable.com. VB-CABLE is donationware; all participations are welcome.</p>
    </div>
  );
}
