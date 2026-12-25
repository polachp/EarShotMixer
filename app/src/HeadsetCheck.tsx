import { useEffect, useRef, useState } from "react";
import type { CheckApi, CheckEvent, CheckFindings, LearnedRule } from "./api";
import { unchanged } from "./api";
import { CHECK_STEPS, GET_READY, LISTEN_ON, checkReport, checkResults, eventWords } from "./checksteps";

/** A short tone on the device Windows plays to. A headset that is off can't play it, which the first page says. */
function beep(audio: AudioContext, hz: number) {
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = hz;
  volume.gain.setValueAtTime(0.12, audio.currentTime);
  volume.gain.linearRampToValueAtTime(0, audio.currentTime + 0.25); // a hard stop would click
  tone.connect(volume).connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + 0.25);
}

const seconds = (at: number) => `${Math.round(at)} s`;

/**
 * Walks the user through switching a headset off and on while EarShotMixer listens, says what it
 * could and couldn't tell, and offers to use it. The result leaves the PC only if they send it.
 */
export function HeadsetCheck(p: {
  check: CheckApi;
  name: string;
  /** What the full names of its output and microphone share (`hardwareName`). */
  hardware: string;
  /** The output to check, and the headset's microphone if it has one. */
  output: string;
  mic: () => Promise<string | null>;
  version: () => Promise<string>;
  /** It has a plugin, so the result is for looking at and for a report: a rule for it is never followed. */
  hasPlugin: boolean;
  /** What an earlier check learned about it and is in use. */
  used: LearnedRule | undefined;
  onUse(rule: LearnedRule): void;
  onClose(): void;
}) {
  const [run, setRun] = useState<{ at: number; from: number; until: number; pressed: boolean } | null>(null);
  const [now, setNow] = useState(0);
  const [events, setEvents] = useState<CheckEvent[]>([]);
  /** What each finished step showed. */
  const [past, setPast] = useState<string[]>([]);
  const [findings, setFindings] = useState<CheckFindings>();
  const [report, setReport] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  /** A step is over and the next hasn't begun. */
  const ending = useRef(false);
  const audio = useRef<AudioContext | null>(null);
  const current = useRef<HTMLLIElement>(null);
  const page = useRef<HTMLDivElement>(null);

  // Leaving the page ends the check: nothing listens that nobody is looking at.
  useEffect(
    () => () => {
      void p.check.stop().catch(() => {});
      void audio.current?.close();
      audio.current = null;
    },
    [p.check],
  );

  const fail = (e: unknown) => {
    setError(String(e));
    setRun(null);
    setBusy(false);
    void p.check.stop().catch(() => {});
  };
  const begin = async (at: number) => {
    const from = performance.now() / 1000;
    setNow(from);
    setEvents([]);
    setRun({ at, from, until: from + CHECK_STEPS[at].seconds, pressed: false });
    if (audio.current) beep(audio.current, 880);
    await p.check.step(CHECK_STEPS[at].id);
  };
  const start = async () => {
    setBusy(true);
    setError(undefined);
    setFindings(undefined);
    setPast([]);
    try {
      audio.current ??= new AudioContext();
      await p.check.start(p.output, p.hardware, await p.mic());
      await begin(0);
      setBusy(false);
    } catch (e) {
      fail(e);
    }
  };
  const finish = async () => {
    setRun(null);
    setBusy(true);
    try {
      if (audio.current) beep(audio.current, 1320);
      setFindings(await p.check.finish());
      setBusy(false);
    } catch (e) {
      fail(e);
    }
  };

  useEffect(() => {
    if (!run) return;
    const clock = setInterval(() => setNow(performance.now() / 1000), 200);
    const look = setInterval(() => p.check.live().then((seen) => setEvents(unchanged(seen)), () => {}), 400);
    return () => {
      clearInterval(clock);
      clearInterval(look);
    };
  }, [p.check, run]);
  useEffect(() => {
    if (!run || now < run.until || ending.current) return;
    ending.current = true;
    const next = async () => {
      const seen = await p.check.live(); // the last poll can be older than the last thing that happened
      setPast((old) => [...old, run.at === 0 ? "What this headset does by itself." : seen.length ? seen.map((e) => `${eventWords(e)} after ${seconds(e.at)}.`).join(" ") : "Nothing changed."]);
      await (run.at + 1 < CHECK_STEPS.length ? begin(run.at + 1) : finish());
    };
    next().catch(fail).finally(() => (ending.current = false));
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => void current.current?.scrollIntoView({ block: "nearest" }), [run?.at, run?.pressed]);
  // Another page in the same place: from the top, and the keyboard starts here too.
  const stage = report !== undefined ? "report" : findings ? "result" : run ? "run" : "start";
  useEffect(() => {
    void page.current?.scrollTo(0, 0);
    page.current?.focus();
  }, [stage]);

  const close = (
    <button className="button button-quiet" onClick={p.onClose}>
      Close
    </button>
  );

  if (report !== undefined)
    return (
      <div className="page" ref={page} tabIndex={-1}>
        <h2>Report for the developers</h2>
        <p className="hint">
          Read it before you send it. It holds the headset's name as Windows shows it and the messages from its receiver. EarShotMixer adds no serial
          numbers, other devices or sound, but a message can hold an ID we don't recognise.
        </p>
        <pre className="check-report" tabIndex={0} aria-label="The report">
          {report}
        </pre>
        <div className="actions actions-tight">
          <button
            className="button button-primary"
            onClick={() =>
              navigator.clipboard
                .writeText(report)
                .then(() => (setCopied(true), setError(undefined), p.check.openIssue()))
                .catch((e) => setError(String(e)))
            }
          >
            Copy and open GitHub
          </button>
          <button className="button button-quiet" onClick={() => setReport(undefined)}>
            Back
          </button>
          {copied && (
            <span className="hint" role="status">
              Copied. Paste it into the issue.
            </span>
          )}
        </div>
        {error && <p className="notice notice-below">{error}</p>}
        <p className="hint hint-below">This opens an empty issue in your browser. You paste the report and submit it. That needs a GitHub account, and issues are public.</p>
      </div>
    );

  if (findings) {
    const results = checkResults(findings);
    const found = results.some((r) => r.state === "Detected");
    const inUse = !!p.used && JSON.stringify(p.used) === JSON.stringify(findings.rule);
    const canUse = !!findings.rule && !p.hasPlugin && !inUse;
    return (
      <div className="page" ref={page} tabIndex={-1}>
        <h2>{found ? `What ${p.name} tells` : "Nothing EarShotMixer can use"}</h2>
        <ul className="group">
          {results.map((r) => (
            <li key={r.title} className="row">
              <span className={`status-dot${r.state === "Detected" ? " is-running" : ""}`} aria-hidden="true" />
              <span className="row-title">
                {r.title}
                <small>{r.detail}</small>
                {r.gives && !p.hasPlugin && <small className="check-gives">{r.gives}</small>}
              </span>
              <span className="row-detail">{r.state}</span>
            </li>
          ))}
        </ul>
        <p className="hint hint-below">
          {p.hasPlugin
            ? "EarShotMixer has a plugin for this headset, so there is nothing to turn on here."
            : !found
              ? "Sound, EQ and the mic work as before. To move the sound, click another device in the sidebar. A report can still help: some headsets answer only when asked in their own way, and a developer can look for that."
              : !findings.rule
                ? "Nothing is shown for the rest."
                : inUse
                  ? "In use. You can stop using it in Plugins."
                  : p.used
                    ? "This differs from the earlier check, which is still in use. Using this one replaces it."
                    : "EarShotMixer turns on only what was detected. Nothing is shown for the rest. You can stop using it in Plugins."}
          {results.some((r) => r.state === "Not compatible") && " A missed step also ends as Not compatible: if you missed one, check again."}
          {p.used && !findings.rule && " What the earlier check detected stays in use."}
        </p>
        <div className="actions actions-tight">
          {canUse && (
            <button className="button button-primary" onClick={() => p.onUse(findings.rule!)}>
              Use what was detected
            </button>
          )}
          <button className={`button${found && !p.hasPlugin ? "" : " button-primary"}`} onClick={() => p.version().then((version) => setReport(checkReport(p.hardware, version, findings)))}>
            Prepare a report
          </button>
          <button className="button button-quiet" onClick={start} disabled={busy}>
            Check again
          </button>
          {close}
        </div>
        {error && <p className="notice notice-below">{error}</p>}
      </div>
    );
  }

  if (!run)
    return (
      <div className="page" ref={page} tabIndex={-1}>
        {p.hasPlugin && (
          <p className="notice notice-above">
            EarShotMixer has a plugin for this headset. You can still run the check and send the report, but nothing is turned on from the result.
          </p>
        )}
        <p className="hint">
          You switch the headset off and on twice and, if you can, plug its charger in and out twice. EarShotMixer watches what changes. It takes about 3 minutes,
          less with the button in each step. Start with the headset switched on and its charger unplugged.
        </p>
        <h2>What it watches</h2>
        <ul className="group">
          <li className="row">
            <span className="row-title">
              The headset's receiver
              <small>It is only listened to. Nothing is sent to it.</small>
            </span>
          </li>
          <li className="row">
            <span className="row-title">
              The Windows device list
              <small>Some headsets disappear from it when they are off.</small>
            </span>
          </li>
          <li className="row">
            <span className="row-title">
              The headset's microphone level
              <small>Only the level is measured, no sound is kept. Windows shows the microphone as in use, and a Bluetooth headset may sound worse meanwhile.</small>
            </span>
          </li>
        </ul>
        <p className="hint hint-below">
          Each step starts with a beep. You won't hear it in a headset that is off, so keep an eye on this page. The result stays on this PC unless you send it
          yourself.
        </p>
        <div className="actions actions-tight">
          <button className="button button-primary" onClick={start} disabled={busy}>
            {busy ? "One moment…" : "Start"}
          </button>
          <button className="button button-quiet" onClick={p.onClose}>
            Cancel
          </button>
        </div>
        {error && <p className="notice notice-below">{error}</p>}
      </div>
    );

  const left = Math.max(0, run.until - now);
  const next = CHECK_STEPS[run.at + 1];
  return (
    <div className="page" ref={page} tabIndex={-1}>
      <ol className="steps">
        {CHECK_STEPS.map((s, i) => {
          const done = i < run.at;
          return (
            <li key={s.id} ref={i === run.at ? current : undefined} className={`step${done ? " is-done" : ""}${i > run.at ? " is-next" : ""}`} aria-current={i === run.at ? "step" : undefined}>
              <span className="step-mark" aria-hidden="true">
                {done && <svg viewBox="0 0 12 12"><path d="M2.5 6.5 5 9l4.5-5.5" /></svg>}
              </span>
              {i !== run.at ? (
                <div>
                  <h3>
                    {s.title}
                    {done && <span className="visually-hidden"> (done)</span>}
                  </h3>
                  {done && <p className="hint">{past[i]}</p>}
                </div>
              ) : (
                <div className="check-now">
                  <div className="check-head">
                    <h3 role="status">{s.title}</h3>
                    <span className="check-count" role="timer" aria-label={`${Math.ceil(left)} seconds left`}>
                      {Math.ceil(left)}
                      <small> s</small>
                    </span>
                  </div>
                  <div className="check-bar" aria-hidden="true">
                    <i style={{ width: `${Math.min(100, ((now - run.from) / (run.until - run.from)) * 100)}%` }} />
                  </div>
                  {left <= GET_READY ? (
                    <p className="check-ready">
                      <b>Get ready</b> {next ? `${next.title} in ${Math.ceil(left)} s` : `Done in ${Math.ceil(left)} s`}
                    </p>
                  ) : (
                    <p className="hint">{run.pressed ? "Noted. Listening a few seconds more." : s.hint}</p>
                  )}
                  <ul className="check-seen">
                    {events.length === 0 && <li>Nothing has changed yet</li>}
                    {events.map((e, n) => (
                      <li key={n}>
                        <span>{seconds(e.at)}</span>
                        {eventWords(e)}
                      </li>
                    ))}
                  </ul>
                  <div className="actions actions-tight">
                    {s.done && (
                      <button
                        className="button button-primary"
                        disabled={run.pressed}
                        onClick={() => {
                          const pressed = performance.now() / 1000;
                          setRun({ ...run, pressed: true, until: pressed + LISTEN_ON });
                          p.check.pressed().catch(fail);
                        }}
                      >
                        {s.done}
                      </button>
                    )}
                    {s.id === "in1" && (
                      <button className="button" onClick={finish}>
                        Skip the charger
                      </button>
                    )}
                    {s.done && (
                      <button className="button button-quiet" onClick={() => begin(run.at).catch(fail)}>
                        Restart this step
                      </button>
                    )}
                    <button className="button button-quiet" onClick={p.onClose}>
                      Stop the check
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
