import { useEffect, useLayoutEffect, useRef, useState } from "react";
import appIcon from "../src-tauri/icons/128x128.png";
import type { QuickApi } from "./api";
import { iconPath, railItems } from "./deviceicons";
import type { QuickRow, QuickState } from "./tray";
import { batteryBeside, batteryInFull, isOff } from "./headset";
import { BatteryChip, DeviceIconSvg } from "./views";

/**
 * The quick controls: the flyout over the tray icon, and with `widget` the same thing on the desktop, where it can be
 * dragged. A window of its own that decides nothing: the main window sends the state, and a click goes back as an id
 * that `trayPick` reads.
 */
export default function Quick(p: { api: QuickApi; widget: boolean }) {
  const { api } = p;
  const [state, setState] = useState<QuickState | null>(null);
  const [list, setList] = useState<"output" | "mic" | null>(null); // the open "+N": one at a time, so the window stays short
  const box = useRef<HTMLDivElement>(null);
  const size = useRef("");
  useEffect(() => {
    const stop = api.subscribe(setState);
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [api]);
  // The window takes the size of what is in it. Read after every render: a hidden window gets no resize events.
  useLayoutEffect(() => {
    const rect = box.current!.getBoundingClientRect();
    const [width, height] = [Math.ceil(rect.width), Math.ceil(rect.height)]; // text is a fraction of a pixel wide
    if (!state || size.current === `${width}x${height}`) return;
    size.current = `${width}x${height}`;
    api.fit(width, height);
  });
  /** Closes the open list, with the focus back on its "+N". */
  const shut = () => {
    box.current!.querySelector<HTMLElement>("[aria-expanded=true]")?.focus();
    setList(null);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && (list ? shut() : api.close());
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [api, list]);
  // The flyout closes when it loses the focus, and opens again without the list.
  useEffect(() => {
    if (p.widget) return;
    const blur = () => setList(null);
    window.addEventListener("blur", blur);
    return () => window.removeEventListener("blur", blur);
  }, [p.widget]);
  const row = (kind: "output" | "mic", label: string, pick: string) => (
    <Row
      label={label}
      row={state![kind]}
      open={list === kind}
      onOpen={() => setList(list === kind ? null : kind)}
      onPick={(id) => {
        api.pick(`${pick}:${id}`);
        shut();
      }}
    />
  );
  // On is what the user chose; "live" is only said when the mic is.
  const mic = !state?.micOn ? "Mic off" : state.mic.state === "active" ? "Mic live" : state.mic.word;

  return (
    <div ref={box} className="quick" data-tauri-drag-region={p.widget ? "deep" : undefined}>
      <div className="quick-head">
        <img src={appIcon} alt="" />
        <b>EarShotMixer</b>
        <button className="icon-button" onClick={api.openApp} aria-label="Open EarShotMixer" title="Open EarShotMixer">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={GEAR} />
          </svg>
        </button>
      </div>
      {state && (
        <div className="quick-body">
          {row("output", "Output", "output")}
          {row("mic", "Mic", "usemic")}
          <button
            className={`quick-mic${mic === "Mic live" ? " is-live" : state.micOn === false || state.mic.state === "fault" ? " is-off" : ""}`}
            role="switch"
            aria-checked={state.micOn ?? false}
            title={state.micOn === null ? "No microphone set up" : state.micOn ? "Click to turn the mic off" : "Click to turn the mic on"}
            disabled={state.micOn === null}
            onClick={() => api.pick("mic")}
          >
            <i className="quick-dot" aria-hidden="true" />
            <svg className="device-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d={state.micOn ? iconPath("deskmic") : `${iconPath("deskmic")}M2 2l12 12`} />
            </svg>
            {mic}
          </button>
        </div>
      )}
    </div>
  );
}

const GEAR =
  "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z";

/**
 * Two devices at most as icons, the one in use always among them, and the rest behind "+N": a list of all of them by name.
 * What is wrong is in the tooltips. The one in use has a mark in the corner, not only its colour.
 */
function Row(p: { label: string; row: QuickRow; open: boolean; onOpen(): void; onPick(id: string): void }) {
  const { row } = p;
  const rail = railItems(row.devices, row.current, 2, 2);
  const all = `All ${p.label === "Mic" ? "microphones" : "outputs"}`;
  const look = (d: QuickRow["devices"][number]) => {
    const current = d.id === row.current;
    const fault = current && row.state === "fault";
    const active = current && row.state === "active";
    const says = (name: string) => [d.online ? name : `${name} (offline)`, current && row.word, current && row.note, d.battery && d.battery.kind !== "off" && `Battery: ${batteryInFull(d.battery)}`].filter(Boolean).join(". ");
    return { fault, active, button: { "aria-pressed": active, "aria-label": says(d.name), title: says(d.fullName), disabled: !d.online && !fault, onClick: () => p.onPick(d.id) } };
  };
  const beside = p.label === "Output" ? batteryBeside(row.devices, row.current) : null; // the mic's is the same battery
  const off = isOff(row.devices, row.current);
  return (
    <div role="group" aria-label={p.label}>
      <span className="quick-label">
        {p.label}
        {beside && <BatteryChip battery={beside.battery} device={beside.device.name} />}
      </span>
      <div className="quick-tiles">
        {rail.shown.map((d) => {
          const { fault, button } = look(d);
          return (
            <button key={d.id} className={`quick-tile${fault ? " is-fault" : ""}${off && d.id === row.current ? " is-selected" : ""}`} data-icon={d.icon} {...button}>
              <DeviceIconSvg icon={d.icon} battery={d.battery} />
            </button>
          );
        })}
        {rail.more > 0 && (
          <button className="quick-tile" aria-label={`+${rail.more}, ${all.toLowerCase()}`} aria-expanded={p.open} title={all} onClick={p.onOpen}>
            +{rail.more}
          </button>
        )}
        {!row.devices.length && <small className="quick-none">Not set up</small>}
      </div>
      {p.open && rail.more > 0 && (
        <div className="quick-list" role="group" aria-label={all}>
          {row.devices.map((d) => {
            const { fault, active, button } = look(d);
            return (
              <button key={d.id} className={`rail-item${fault ? " is-fault" : ""}`} {...button}>
                <DeviceIconSvg icon={d.icon} battery={d.battery} />
                <span className="row-title">{d.name}</span>
                <small>{fault ? "!" : active ? "\u2713" : d.online ? "" : "Offline"}</small>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
