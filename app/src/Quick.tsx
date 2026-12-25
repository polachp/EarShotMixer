import { useEffect, useLayoutEffect, useRef, useState } from "react";
import appIcon from "../src-tauri/icons/128x128.png";
import type { QuickApi } from "./api";
import type { QuickRow, QuickState } from "./tray";
import { DeviceIconSvg } from "./views";

/**
 * The quick controls: the flyout over the tray icon, and with `widget` a smaller one on the desktop. A window of its
 * own that decides nothing: the main window sends the state, and a click goes back as an id that `trayPick` reads.
 */
export default function Quick(p: { api: QuickApi; widget: boolean }) {
  const { api } = p;
  const [state, setState] = useState<QuickState | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const size = useRef("");
  useEffect(() => {
    const stop = api.subscribe(setState);
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [api]);
  // The window takes the size of what is in it. Read after every render: a hidden window gets no resize events.
  useLayoutEffect(() => {
    const { offsetWidth, offsetHeight } = box.current!;
    if (!state || size.current === `${offsetWidth}x${offsetHeight}`) return;
    size.current = `${offsetWidth}x${offsetHeight}`;
    api.fit(offsetWidth, offsetHeight);
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && api.close();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [api]);

  const rows = state && (
    <div className="quick-rows">
      <Row label="Output" icon="speaker" row={state.output} onPick={(id) => api.pick(`output:${id}`)} />
      <Row label="Mic" icon="deskmic" row={state.mic} onPick={(id) => api.pick(`usemic:${id}`)} />
    </div>
  );
  const open = (text?: string) => (
    <button className={text ? "button" : "quick-app"} onClick={api.openApp} aria-label="Open EarShotMixer" title="Open EarShotMixer">
      <img src={appIcon} alt="" />
      {text}
    </button>
  );

  if (p.widget)
    return (
      <div ref={box} className="quick quick-mini" data-tauri-drag-region="deep">
        <svg className="grip" viewBox="0 0 10 16" aria-hidden="true">
          <path d="M3 3h.01M7 3h.01M3 8h.01M7 8h.01M3 13h.01M7 13h.01" />
        </svg>
        {open()}
        {rows}
      </div>
    );

  return (
    <div ref={box} className="quick">
      {rows}
      <div className="quick-foot">
        {open("Open")}
        <button
          className="button"
          aria-haspopup="menu"
          title="Game preset, EQ, audio processing, Quit"
          onClick={(e) => {
            const at = e.currentTarget.getBoundingClientRect();
            api.menu(at.left, at.bottom + 4);
          }}
        >
          More
        </button>
      </div>
    </div>
  );
}

/** Devices as icons. Names, and what is wrong, are in the tooltips. The one in use has a mark in the corner, not only its colour. */
function Row(p: { label: string; icon: "speaker" | "deskmic"; row: QuickRow; onPick(id: string): void }) {
  const { row } = p;
  return (
    <div className="quick-row" role="group" aria-label={p.label}>
      <span className="quick-label" title={p.label}>
        <span>{p.label}</span>
        <DeviceIconSvg icon={p.icon} />
      </span>
      <div className="quick-tiles">
        {row.devices.map((d) => {
          const current = d.id === row.current;
          const fault = current && row.state === "fault";
          const says = [d.online ? d.name : `${d.name} (offline)`, current && row.word, current && row.note].filter(Boolean).join(". ");
          return (
            <button key={d.id} className={`quick-tile${fault ? " is-fault" : ""}`} data-icon={d.icon} aria-label={says} aria-pressed={current && row.state === "active"} title={says} disabled={!d.online && !fault} onClick={() => p.onPick(d.id)}>
              <DeviceIconSvg icon={d.icon} />
            </button>
          );
        })}
        {!row.devices.length && <small className="quick-none">Not set up</small>}
      </div>
    </div>
  );
}
