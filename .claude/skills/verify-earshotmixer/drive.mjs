// Drives a web UI the way a person does: headless Chrome, real mouse and key events.
// No dependencies. Copied from the setup-repo skill; fill in journeys.mjs, not this file.
//
//   node drive.mjs journeys [name...]          run the checks in journeys.mjs, exit 1 on a failure
//   node drive.mjs run <step> [<step>...]      run your own steps, e.g.  run "go /" "click button::Save" "shot saved"
//   JOBS=1  journeys at a time (default: half the CPU threads, 8 at most)
//   SCALE=2  pixels per CSS pixel in the PNGs (default 1)
//   WIDTH=390 HEIGHT=844  viewport (default: app.size, else 1440x900)     OUT=<dir>  where PNGs go
//
// Steps (a selector may end in ::text to pick the element containing that text):
//   go <path> | click <sel> | dblclick <sel> | rclick <sel> | hover <sel> | drag <sel> >> <sel>
//   type <text> | key <Name or Ctrl+Name> | shot <name> | wheel <sel> >> <deltaY>  (a real wheel notch, which can scroll the page)
//   size <width>x<height>  (of the viewport, from here on) | wait <ms> | value <sel> >> <text>  (what a field holds)
//   pick <sel> >> <option>  (in a select) | call <js>  (a hook the mock puts on window)
//   see <sel> | gone <sel> | inview <sel>   (each waits up to 4 s, then fails)
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, journeys } from "./journeys.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const width = Number(process.env.WIDTH ?? app.size?.[0] ?? 1440);
const height = Number(process.env.HEIGHT ?? app.size?.[1] ?? 900);
const scale = Number(process.env.SCALE ?? 1);
const out = process.env.OUT ?? mkdtempSync(join(tmpdir(), "verify-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const [mode, ...args] = process.argv.slice(2);
const unknown = mode === "journeys" ? args.filter((n) => !journeys[n]) : [];
if (!["journeys", "run"].includes(mode) || (mode === "run" && !args.length) || unknown.length) {
  console.error(unknown.length ? `no journey: ${unknown.join(", ")}. Have: ${Object.keys(journeys).join(", ")}` : "usage: node drive.mjs journeys [name...] | run <step>...");
  process.exit(2);
}
mkdirSync(out, { recursive: true });

// Starts a dev server and waits for it to print its address. Stops only what it started.
const serve = (command, cwd = root) => new Promise((resolve, reject) => {
  const p = spawn(command, { cwd, shell: true, env: { ...process.env, BROWSER: "none", NO_COLOR: "1", FORCE_COLOR: "0" } });
  const stop = () => process.platform === "win32" ? spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" }) : p.kill();
  let log = "";
  const timer = setTimeout(() => { stop(); reject(new Error(`no address from "${command}" in 60 s:\n${log}`)); }, 60_000);
  const read = (chunk) => {
    log += chunk;
    const url = log.replace(/\x1b\[[0-9;]*m/g, "").match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+/)?.[0];
    if (url) { clearTimeout(timer); resolve({ url, stop }); }
  };
  p.stdout.on("data", read);
  p.stderr.on("data", read);
  p.on("exit", (code) => { clearTimeout(timer); reject(new Error(`"${command}" exited (${code}):\n${log}`)); });
});
const server = await app.start({ root, serve });
const base = server.url.replace(/\/$/, "");

const profile = mkdtempSync(join(tmpdir(), "verify-chrome-"));
const chrome = spawn(process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  ["--headless=new", "--mute-audio", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    // Pages run side by side: none of them may be slowed down for being in the background.
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "about:blank"], { stdio: "ignore" });
let browser = null;
for (let i = 0; i < 75 && !browser; i++) {
  try {
    const port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0];
    browser = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json());
  } catch { await sleep(200); }
}
if (!browser) { console.error("Chrome did not start"); chrome.kill(); await server.stop(); process.exit(1); }

const ws = new WebSocket(browser.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
const pages = new Map(); // sessionId -> that page's errors
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  const errors = pages.get(m.sessionId);
  if (m.method === "Runtime.exceptionThrown") errors?.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors?.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
});
const command = (method, params = {}, sessionId) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params, sessionId })); });

// A page in a browser context of its own: fresh storage, nothing shared with the journeys beside it.
const openPage = async () => {
  const { browserContextId } = (await command("Target.createBrowserContext")).result;
  const { targetId } = (await command("Target.createTarget", { url: "about:blank", browserContextId, width, height })).result;
  const { sessionId } = (await command("Target.attachToTarget", { targetId, flatten: true })).result;
  const errors = [];
  pages.set(sessionId, errors);
  const send = (method, params) => command(method, params, sessionId);
  const js = async (expression) => {
    const { result } = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result?.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result?.result?.value;
  };

  // The box of the first VISIBLE match, or null. `scroll` brings it into view first.
  const box = (target, scroll) => {
    const [sel, text] = target.split("::").map((s) => s.trim());
    return js(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getBoundingClientRect().width > 0 && (e.textContent ?? "").includes(${JSON.stringify(text ?? "")}));
      if (!el) return null;
      if (${!!scroll}) el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, r: r.right, b: r.bottom };
    })()`);
  };
  const until = async (what, test) => {
    for (let i = 0; i < 40; i++) { if (await test()) return; await sleep(100); }
    throw new Error(what);
  };
  const find = async (sel) => {
    await until(`not on screen: ${sel}`, () => box(sel));
    await box(sel, true);
    await sleep(120); // let a scroll or an opening animation settle before aiming
    return box(sel);
  };
  const mouse = (type, p, more = {}) => send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, ...more });
  const press = async (p, button) => {
    await mouse("mouseMoved", p);
    await mouse("mousePressed", p, { button, buttons: button === "right" ? 2 : 1, clickCount: 1 });
    await mouse("mouseReleased", p, { button, clickCount: 1 });
  };
  const CODES = { Enter: 13, Escape: 27, Tab: 9, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Backspace: 8 };

  const steps = {
    async go(path) {
      await send("Page.navigate", { url: base + path });
      const ready = app.ready ?? "body *";
      await until(`nothing rendered at ${path} (${ready})`, () => js(`document.readyState === "complete" && !!document.querySelector(${JSON.stringify(ready)})`));
      await sleep(500);
    },
    click: async (sel) => press(await find(sel), "left"),
    rclick: async (sel) => press(await find(sel), "right"),
    async dblclick(sel) {
      const p = await find(sel);
      await press(p, "left");
      await mouse("mousePressed", p, { button: "left", buttons: 1, clickCount: 2 });
      await mouse("mouseReleased", p, { button: "left", clickCount: 2 });
    },
    hover: async (sel) => { const p = await find(sel); await mouse("mouseMoved", { x: p.x - 3, y: p.y }); await mouse("mouseMoved", p); },
    async drag(arg) {
      const [from, to] = arg.split(">>").map((s) => s.trim());
      const a = await find(from), b = await box(to);
      if (!b) throw new Error(`not on screen: ${to}`);
      await mouse("mouseMoved", a);
      await mouse("mousePressed", a, { button: "left", buttons: 1, clickCount: 1 });
      for (let i = 1; i <= 12; i++) {
        await mouse("mouseMoved", { x: a.x + ((b.x - a.x) * i) / 12, y: a.y + ((b.y - a.y) * i) / 12 }, { button: "left", buttons: 1 });
        await sleep(16);
      }
      await mouse("mouseReleased", b, { button: "left", clickCount: 1 });
    },
    async wheel(arg) {
      const [sel, dy] = arg.split(">>").map((s) => s.trim());
      const p = await find(sel);
      await mouse("mouseMoved", p);
      await mouse("mouseWheel", p, { deltaX: 0, deltaY: Number(dy) });
    },
    type: (text) => send("Input.insertText", { text }),
    async key(combo) {
      const parts = combo.split("+"), key = parts.pop();
      const modifiers = (parts.includes("Alt") && 1) + (parts.includes("Ctrl") && 2) + (parts.includes("Shift") && 8);
      const p = { key, modifiers, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: CODES[key] ?? key.toUpperCase().charCodeAt(0) };
      await send("Input.dispatchKeyEvent", { type: key.length === 1 || key === "Enter" ? "keyDown" : "rawKeyDown", ...p, ...(key.length === 1 && !modifiers ? { text: key } : key === "Enter" ? { text: "\r" } : {}) });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...p });
    },
    async shot(name) {
      await sleep(350);
      const { result } = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(out, `${name}.png`), Buffer.from(result.data, "base64"));
    },
    async size(wxh) {
      const [w, h] = wxh.split("x").map(Number);
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: scale, mobile: false });
    },
    wait: (ms) => sleep(Number(ms)),
    async value(arg) {
      const [sel, want] = arg.split(">>").map((s) => s.trim());
      const now = () => js(`document.querySelector(${JSON.stringify(sel)})?.value`);
      for (let i = 0; i < 40; i++) { if ((await now()) === want) return; await sleep(100); }
      throw new Error(`${sel} holds "${await now()}", not "${want}"`);
    },
    async pick(arg) {
      const [sel, want] = arg.split(">>").map((s) => s.trim());
      await find(sel);
      const ok = await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const o = [...el.options].find((o) => o.text === ${JSON.stringify(want)}); if (!o) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, o.value); el.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
      if (!ok) throw new Error(`no option "${want}" in ${sel}`);
    },
    call: (code) => js(code),
    see: (sel) => until(`never appeared: ${sel}`, () => box(sel)),
    gone: (sel) => until(`still there: ${sel}`, async () => !(await box(sel))),
    inview: (sel) => until(`not fully inside the ${width}x${height} window: ${sel}`, async () => {
      const r = await box(sel);
      return r && r.l >= 0 && r.t >= 0 && r.r <= width && r.b <= height;
    }),
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: width < 600 });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true }); // every page has the focus, as if it were the only one
  return { steps, errors, close: () => command("Target.disposeBrowserContext", { browserContextId }) };
};

const list = mode === "run" ? { run: args } : Object.fromEntries((args.length ? args : Object.keys(journeys)).map((n) => [n, journeys[n]]));
let failed = 0;
const runJourney = async ([name, plan]) => {
  const { steps, errors, close } = await openPage();
  let at = "";
  try {
    for (at of plan) {
      const [verb, ...rest] = at.split(" ");
      if (!steps[verb]) throw new Error(`unknown step "${verb}"`);
      await steps[verb](rest.join(" "));
    }
    at = "page errors";
    if (errors.length) throw new Error(errors.join("\n"));
    console.log(`PASS ${name}`);
  } catch (e) {
    failed++;
    await steps.shot(`FAIL-${name}`).catch(() => {});
    console.log(`FAIL ${name}\n  at: ${at}\n  ${e.message}${errors.length ? `\n  page errors: ${errors.join("; ").slice(0, 600)}` : ""}`);
  }
  await close();
};
// The longest first, so none of them is left running alone at the end. A step takes about 150 ms.
const length = ([, plan]) => plan.reduce((ms, step) => ms + 150 + (Number(step.match(/^wait (\d+)$/)?.[1]) || 0), 0);
const queue = Object.entries(list).sort((a, b) => length(b) - length(a));
const jobs = Number(process.env.JOBS) || Math.min(8, Math.ceil(availableParallelism() / 2));
// One page first: the dev server builds the app on its first load, too slowly for every page at once to wait for.
const first = await openPage();
await first.steps.go("/").catch(() => {}); // a real failure shows up in every journey
await first.close();
await Promise.all(Array.from({ length: jobs }, async () => { while (queue.length) await runJourney(queue.shift()); }));
console.log(`${Object.keys(list).length - failed} passed, ${failed} failed. Screenshots: ${out}`);

await command("Browser.close");
ws.close();
await new Promise((r) => (chrome.exitCode !== null ? r() : chrome.once("exit", r)));
try { rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows can hold a profile file a moment longer */ }
await server.stop();
process.exit(failed ? 1 : 0);
