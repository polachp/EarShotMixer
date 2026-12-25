import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { QuickApi } from "./api";
import type { QuickRow, QuickState } from "./tray";
import { DeviceIconSvg, channelColor } from "./views";

/**
 * The quick controls: the flyout over the tray icon, and with `widget` the same thing on the desktop. A window
 * of its own that decides nothing: the main window sends the state, and a click goes back as a tray menu id.
 */
export default function Quick(p: { api: QuickApi; widget: boolean }) {
  const { api } = p;
  const [state, setState] = useState<QuickState | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  useEffect(() => {
    const stop = api.subscribe(setState);
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [api]);
  // The window takes the height of what is in it. Read after every render: a hidden window gets no resize events.
  useLayoutEffect(() => {
    if (!state || box.current!.offsetHeight === height.current) return;
    height.current = box.current!.offsetHeight;
    api.fit(height.current);
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && api.close();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [api]);

  return (
    <div ref={box} className="quick" data-tauri-drag-region={p.widget ? "deep" : undefined}>
      {state && (
        <>
          <Row label="Playing on" icon="speaker" row={state.output} onPick={(id) => api.pick(`output:${id}`)} />
          <Row label="You talk into" color={channelColor("mic")} icon="deskmic" row={state.mic} onPick={(id) => api.pick(`usemic:${id}`)} />
          <div className="quick-foot">
            <label className="quick-mic">
              Mic
              <input type="checkbox" role="switch" className="switch" aria-label="Mic on" checked={state.micOn ?? false} disabled={state.micOn === null} onChange={() => api.pick("mic")} />
            </label>
            <button className="quick-open" onClick={api.openApp} aria-label="Open EarShotMixer" title="Open EarShotMixer">
              <svg className="device-icon" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M6 3H3v10h10v-3M9 3h4v4M13 3 7.5 8.5" />
              </svg>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Row(p: { label: string; color?: string; icon: "speaker" | "deskmic"; row: QuickRow; /** An empty id: follow the order again. */ onPick(id: string): void }) {
  const { row } = p;
  const active = row.state === "active";
  return (
    <section className="quick-row" aria-label={p.label}>
      <div className="quick-cap">
        <span className="cap">
          {p.color && <i className="swatch" style={{ background: p.color }} aria-hidden="true" />}
          {p.label}
        </span>
        {row.pinned && (
          <button className="link" onClick={() => p.onPick("")} title="Stop using this one whatever the order says">
            Follow the order
          </button>
        )}
      </div>
      {row.devices.length > 0 && (
        <div className="quick-tiles">
          {row.devices.map((d) => (
            <button
              key={d.id}
              className="quick-tile"
              data-icon={d.icon}
              aria-label={d.online ? d.name : `${d.name} (offline)`}
              aria-pressed={active && d.id === row.current}
              title={d.online ? d.name : `${d.name} (offline)`}
              disabled={!d.online}
              onClick={() => p.onPick(d.id)}
            >
              <DeviceIconSvg icon={d.icon} />
            </button>
          ))}
        </div>
      )}
      <div className="quick-name" role="status">
        <b title={row.name}>{row.name}</b>
        {active ? (
          <span className="badge badge-active">
            <DeviceIconSvg icon={p.icon} />
            {row.word}
          </span>
        ) : (
          <small className={row.state === "fault" ? "is-fault" : undefined}>{row.word}</small>
        )}
      </div>
      {row.note && (
        <small className="quick-note" title={row.note}>
          {row.note}
        </small>
      )}
    </section>
  );
}
