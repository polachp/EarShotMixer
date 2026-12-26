export const app = {
  // The UI alone: main.tsx picks the mock backends outside Tauri, so no audio is touched.
  // Vite's configured port 1420 is strict and `tauri dev` uses it, so take a free one.
  start: ({ root, serve }) => serve("npx vite --port 0 --strictPort false", `${root}app`),
  ready: "button.nav, .quick-tile", // the app, or the quick controls' own window
  size: [1040, 700], // tauri.conf.json
};

// A fresh profile lands on Devices. Add the first two outputs and start.
// With one virtual device the channel is called "Everything"; it becomes "Game" once Media exists.
const playing = ["go /", "click button.link::Add", "click button.link::Add", "click button.button-primary::Start", "see button.status::Playing on"];
const micOn = [...playing, "click button.nav::Mic", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarShotMixer Mic"];

// Two mics, the first one live; and the Arctis first in both lists.
const twoMics = [...playing, "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarShotMixer Mic"];
const headsetFirst = [...twoMics, "click button.nav::Devices", "click button.link::Add", "click button[aria-label=\"Move Arctis Nova Pro Wireless up\"]", "click button[aria-label=\"Move Arctis Nova Pro Wireless up\"]", "see button.status::Arctis Nova Pro Wireless"];

// The quick controls with that many outputs and mics set up, the first of each in use (?eight: eight of each are there).
const quickWith = (n) => ["go /?eight", ...Array(n).fill("click button.link::Add"), "click button.button-primary::Start", "see button.status::Playing on", "click button.nav::Mic", ...Array(n).fill("click button.link::Add"), "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarShotMixer Mic", "go /?flyout&eight", "see .quick-mic::Mic live"];
// The buttons of each row, the window's size against the panel's, and nothing wider than the panel.
const quickRows = (rows) => ["call document.body.dataset.rows = [...document.querySelectorAll('.quick-tiles')].map((r) => [...r.children].map((b) => b.textContent.trim() || 'icon').join()).join('|')", `see body[data-rows="${rows}"]`,
  "call document.body.dataset.fits = (() => { const q = document.querySelector('.quick'), r = q.getBoundingClientRect(); return document.body.dataset.fit === `${Math.ceil(r.width)}x${Math.ceil(r.height)}` && r.width < 160 && r.height < 205 && q.scrollWidth <= q.clientWidth; })()", "see body[data-fits=true]"];

// Settings from before issue #18: PSense Game on the channel and in the first output's rule.
const psenseSeed = `(() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.channels = { ...s.channels, main: { volume: 1, muted: false, presetName: "PSense Game", preset: { preampDb: -4.5, bands: [{ kind: "peak", fc: 62, gainDb: 4.5, q: 1.41 }] } } }; s.outputs[0].presets = { main: "PSense Game" }; localStorage.setItem("freeseries", JSON.stringify(s)); })()`;

// Puts a preset file with these lines into the Import field of the open preset menu.
const importFile = (name, ...lines) => `call (() => { const files = new DataTransfer(); files.items.add(new File([${JSON.stringify(lines.join("\n"))}], ${JSON.stringify(name)}, { type: "text/plain" })); const field = document.querySelector(".popover input[type=file]"); field.files = files.files; field.dispatchEvent(new Event("change", { bubbles: true })); })()`;

// Puts a file with this text (a js expression) into the Import field of Settings.
const importSettings = (name, text) => `call (() => { const files = new DataTransfer(); files.items.add(new File([${text}], ${JSON.stringify(name)}, { type: "application/json" })); const field = document.querySelector(".page input[type=file]"); field.files = files.files; field.dispatchEvent(new Event("change", { bubbles: true })); })()`;

// Presets the first output loads, and the heights of the device rows (with the 1 px between them) on <body>.
const loads = (presets) => `(() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.outputs[0].presets = ${JSON.stringify(presets)}; localStorage.setItem("freeseries", JSON.stringify(s)); })()`;
const rowHeights = "call document.body.dataset.rows = [...document.querySelectorAll('.row-device')].map((r) => Math.round(r.getBoundingClientRect().height)).join()";

// Three bands on the mic EQ, the last low in the far right corner of the graph.
const micBands = `(() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.mic.eq = { preampDb: 0, bands: [{ kind: "peak", fc: 120, gainDb: -3, q: 1.41 }, { kind: "peak", fc: 3000, gainDb: 3, q: 1.41 }, { kind: "highShelf", fc: 16000, gainDb: -11, q: 0.71 }] }; localStorage.setItem("freeseries", JSON.stringify(s)); })()`;
// Going live wraps the hint above the graph onto a second line: wait for it, or a click lands 19 px off.
const micEq = [...micOn, `call ${micBands}`, "go /", "click button.nav::Mic", "see .toolbar-switch::Live in EarShotMixer Mic", "see .handle[aria-label=\"Band 3\"]"];
// Where the page is scrolled, kept on <body> to compare after a wheel notch.
const keepScroll = "call document.body.dataset.scroll = document.querySelector('.page').scrollTop";
const scrolled = (how) => `call document.body.dataset.scrolled = String(document.querySelector('.page').scrollTop ${how} Number(document.body.dataset.scroll))`;

// One band added, dragged, narrowed and made a high shelf on the graph, with Advanced shut all along.
const graphOnly = ["dblclick .graph .grid-zero", "see .handle[aria-label=\"Band 1\"]", "drag .handle[aria-label=\"Band 1\"] >> .graph .tick::5k", "see .handle[aria-label=\"Band 1\"][aria-valuetext*=\"−18.0 dB\"]",
  "wheel .handle[aria-label=\"Band 1\"] >> -100", "see .handle[aria-label=\"Band 1\"][aria-valuetext$=\"Q 1.55\"]",
  "rclick .handle[aria-label=\"Band 1\"]", "click [role=menu] button::High shelf", "gone [role=menu]", "see .eq-advanced:not([open])"];
const tableShows = ["value select[aria-label=\"Band 1 type\"] >> highShelf", "see input[aria-label=\"Band 1 gain\"]", "value input[aria-label=\"Band 1 gain\"] >> −18.0 dB", "value input[aria-label=\"Band 1 width (Q)\"] >> 1.55"];
const removeAndUndo = ["wait 800", "rclick .handle[aria-label=\"Band 1\"]", "click [role=menu] button::Remove", "gone .handle", "click .eq-foot-actions button::Undo", "see .handle[aria-label=\"Band 1\"][aria-valuetext$=\"Q 1.55\"]"];
// Ten bands from 30 Hz up, for a table wider than its box. `set` puts P where it belongs.
const tenBands = (set) => `(() => { const s = JSON.parse(localStorage.getItem("freeseries")); const P = { preampDb: -2, bands: [30, 60, 120, 250, 500, 1000, 2000, 4000, 8000, 16000].map((fc, i) => ({ kind: "peak", fc, gainDb: i % 2 ? 2 : -2, q: 1.41 })) }; ${set}; localStorage.setItem("freeseries", JSON.stringify(s)); })()`;
const columnShown = "call (() => { const box = document.querySelector('.bands-scroll').getBoundingClientRect(); const th = document.querySelector('.bands th.is-selected').getBoundingClientRect(); document.body.dataset.column = box.width > 0 && th.left >= box.left && th.right <= box.right + 0.5 ? 'yes' : JSON.stringify([box.left, box.right, th.left, th.right]); })()";

// The headset check on the X200 of `?x200`. A step runs 20 s, so the page's clock is moved on instead of waited for.
const later = (seconds) => `call ((t) => (performance.now = () => t() + ${seconds * 1000}))(performance.now.bind(performance))`;
const checking = (kind = "") => [`go /?x200${kind}`, "click .group-below li:last-child button.link::Add", "see .hint::EarShotMixer doesn't know whether Wireless Headset X200"];
const didIt = (button) => [`click .check-now button::${button}`, "see .check-now button:disabled", later(9)];
const offAndOn = [later(11), "see .check-now h3::Switch the headset off", ...didIt("It is off"), "see .check-now h3::Switch it on", ...didIt("It is on"), "see .check-now h3::Switch it off again", ...didIt("It is off"), "see .check-now h3::Switch it on again", ...didIt("It is on"), "see .check-now h3::Plug the charger in"];
const charger = ["see .check-now h3::Plug the charger in", ...didIt("It is plugged in"), "see .check-now h3::Unplug the charger", ...didIt("It is unplugged"), "see .check-now h3::Plug it in again", ...didIt("It is plugged in"), "see .check-now h3::Unplug it again", ...didIt("It is unplugged")];
const startCheck = ["click .hint button.link::Detect its features", "click button.button-primary::Start", "see .check-now h3::Leave it on"];

/** Holds the mock mix over full scale: Game's level in it, and what it would be without its EQ. */
const mixOver = ({ main, before }) => `call (() => { window.mockMix = { main: ${main}, "main:before-eq": ${before}, mixed: ${main}, unlimited: ${main} }; })()`;

/** Asks the agent's get_state and leaves the answer on <body>. */
const agentState = [`call window.agent(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_state" } })).then((reply) => {
  const state = JSON.parse(JSON.parse(reply).result.content[0].text);
  Object.assign(document.body.dataset, { headsets: state.headsets.map((h) => h.name + ": " + h.status).join(), level: state.level.split(":")[0], warning: String(state.warning) });
})`];

export const journeys = {
  // Issue #41: a headset without a table. The check learns on and off, offers it, and the output then moves with it, also after a restart.
  "headset-check": [...checking(), "shot check-offer", "click .hint button.link::Detect its features", "see h2.toolbar-title::Check Wireless Headset X200", "shot check-start",
    "click button.button-primary::Start", "see .check-now h3::Leave it on", "gone .check-now button::Restart", later(6), "see .check-ready::Switch the headset off in", "shot check-ready", later(5),
    "see .check-now h3::Switch the headset off", "wait 1200", "see .check-seen::The receiver sent a new message", "wait 1200", "see .check-seen::The microphone went completely silent", "inview .check-now .actions", "shot check-step",
    "click .check-now button::Restart this step", "see .check-seen::Nothing has changed yet",
    ...didIt("It is off"), "see .check-now h3::Switch it on", ...didIt("It is on"), "see .check-now h3::Switch it off again", ...didIt("It is off"), "see .check-now h3::Switch it on again", ...didIt("It is on"),
    "see .check-now h3::Plug the charger in", "inview .check-now .actions", "shot check-charger", "wait 1500", ...charger,
    "see h2::What Wireless Headset X200 tells", "see .row:nth-child(1)::Sound and mic move to your next device", "see .row:nth-child(2)::A charging mark", "see .row:nth-child(3)::one notification at 20 %", "gone .row::Not compatible", "shot check-found",
    "click button::Prepare a report", "see .check-report::vendor 1234, product 5678", "see .check-report::aa 01 01 4f", "see .check-report::ab..., byte 1 is 01", "shot check-report",
    "call navigator.clipboard.writeText = async (text) => void (window.copied = text)", "click button::Copy and open GitHub", "see .hint::Copied. Paste it into the issue.",
    "call document.body.dataset.sent = String(window.issueOpened && window.copied === document.querySelector('.check-report').textContent)", "see body[data-sent=true]", "shot check-copied",
    "click button::Back", "click button::Use what was detected", "see .hint::In use. You can stop", "gone button::Use what was detected", "shot check-in-use", "click button::Close", "gone .hint::EarShotMixer doesn't know whether",
    "gone .battery", "click button.button-primary::Start", "see button.status::Playing on", "gone .battery",
    "call heard({ online: true, battery: 0.64 })", "see button.status .battery::64 %", "click button.nav::Devices", "see .row-draggable .battery::64 %", "shot check-battery",
    "call heard({ charging: true })", "see button.status .battery.is-charging::64 %", "shot check-charging", "call heard({ charging: false, battery: 0.2 })", "see button.status .battery.is-low::20 %", "shot check-low",
    "call heard({ battery: 0.18 })", "see button.status .battery.is-low::18 %", "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"Wireless Headset X200 has 20 % left.\"]",
    "call heard({ online: false, charging: null, battery: null })", "see button.status::Headset off", "click button.nav::Plugins", "gone .page .battery", "see .row::Tells: off and on, charging, battery level", "see .row::Switched off", "see .row .alert-levels", "shot check-plugins",
    "go /?x200", "click button.nav::Plugins", "see .row::Not heard from yet", "click button.link::Stop using", "gone h2::Learned from a check", "click button.nav::Devices", "see .hint::EarShotMixer doesn't know whether"],
  // Issue #84: the check started from Plugins, for an output that was never added; it goes back there, and a second check of it can replace the first.
  "detect-features": ["go /?x200&many", "click button.nav::Plugins", "see h2::Headset not listed?", "shot detect-page", "click button::Detect headset features", "see .detect .rail-item::Realtek", "see .detect .rail-item::Has a plugin", "gone .detect .rail-item::EarShotMixer", "shot detect-list",
    "key Escape", "gone .detect .rail-item", "click button::Detect headset features", "click .detect .rail-item::X200", "see h2.toolbar-title::Check Wireless Headset X200", "gone .notice", "see .nav[aria-current=page]::Plugins", "click button::Cancel", "see h2::Headset not listed?",
    "click button::Detect headset features", "click .detect .rail-item::X200", "click button.button-primary::Start", "see .check-now h3::Leave it on", ...offAndOn, "click button::Skip the charger", "click button.button-primary::Use what was detected", "see .hint::In use.", "click button::Close",
    "see .row::Tells: off and on, battery level", "shot detect-learned", "click button::Detect headset features", "see .detect .rail-item::Learned", "click .detect .rail-item::X200", "click button.button-primary::Start", "see .check-now h3::Leave it on", ...offAndOn, ...charger,
    "see .hint::differs from the earlier check", "shot detect-replace", "click button.button-primary::Use what was detected", "see .hint::In use.", "click button::Close", "see .row::Tells: off and on, charging, battery level"],
  // A headset with a plugin: the check runs, and there is nothing to turn on.
  "detect-plugin": ["go /?g535&x200", "click button.nav::Plugins", "click button::Detect headset features", "click .detect .rail-item::G535", "see .notice::has a plugin for this headset", "shot detect-plugin-start", "click button.button-primary::Start", "see .check-now h3::Leave it on", ...offAndOn, ...charger,
    "see .hint::has a plugin for this headset", "gone button::Use what was detected", "see button.button-primary::Prepare a report", "shot detect-plugin-result"],
  // Nothing recognised: Plugins is there all the same.
  "detect-no-plugin": ["go /?noplugin&x200", "click button.nav::Plugins", "see .hint::Nothing EarShotMixer has a plugin for", "shot detect-no-plugin", "click button::Detect headset features", "see .detect .rail-item::X200"],
  // A headset that tells one thing gets that one thing: on and off without a battery mark, or the charging mark without on and off.
  "headset-check-power": [...checking("=power"), ...startCheck, ...offAndOn, ...charger, "see .row:nth-child(1)::Sound and mic move", "see .row:nth-child(2)::Not compatible", "see .row:nth-child(3)::Not compatible", "see .hint::if you missed one, check again", "see button::Check again", "shot check-power",
    "click button::Use what was detected", "click button.nav::Plugins", "see .row::Tells: off and on", "gone .alert-levels", "gone .row::charging", "call heard({ online: true })", "see .row::Switched on", "gone .battery", "shot check-power-plugins",
    "call heard({ online: false })", "see .row::Switched off", "click button.nav::Devices", "see .row-draggable .status-dot.is-offline", "shot check-switched-off"],
  "headset-check-charging": [...checking("=charging"), ...startCheck, ...offAndOn, ...charger, "see .row:nth-child(1)::Not compatible", "see .row:nth-child(2)::A charging mark", "see .row:nth-child(3)::Not compatible", "shot check-charging-only",
    "click button::Use what was detected", "click button.nav::Plugins", "see .row::Tells: charging", "see .row::Not heard from yet", "call heard({ charging: true })", "see .row .battery", "gone .row::Switched", "gone .row::Not heard", "shot check-charging-plugins",
    "call heard({ charging: false })", "gone .battery"],
  // Nothing learned: says so, and why. The charger can be skipped. Hide is remembered, until the headset is taken off the list and added again.
  "headset-check-nothing": [...checking("=quiet"), "click .hint button.link::Detect its features", "click button.button-primary::Start", "see .check-now h3::Leave it on", ...offAndOn,
    "click button::Skip the charger", "see h2::Nothing EarShotMixer can use", "see .row::Not compatible", "see .row::Skipped", "gone button::Use what was detected", "shot check-nothing", "click button::Close",
    "click .hint button.link::Hide", "gone .hint::EarShotMixer doesn't know whether", "go /?x200=quiet", "click button.nav::Devices", "gone .hint::EarShotMixer doesn't know whether",
    "click button[aria-label^=\"Remove Wireless Headset X200\"]", "click .group-below li:last-child button.link::Add", "see .hint::EarShotMixer doesn't know whether"],
  // Windows drops it from the list by itself: found, with nothing to turn on. Without a press a step ends with its timer, and Stop goes back.
  "headset-check-windows": [...checking("=windows"), "click .hint button.link::Detect its features", "click button.button-primary::Start", "see .check-now h3::Leave it on", later(11),
    ...["Switch the headset off", "Switch it on", "Switch it off again", "Switch it on again"].flatMap((title) => [`see .check-now h3::${title}`, later(21)]), "see .check-now h3::Plug the charger in", "click button::Skip the charger",
    "see .row::Windows drops it from its device list", "gone button::Use what was detected", "shot check-windows",
    "click button::Check again", "see .check-now h3::Leave it on", "click button::Stop the check", "see h2::You listen on"],
  // Issue #18: the PSense presets are gone from "Built in"; a channel that had one keeps the curve, unsaved, and its rule goes.
  // Issue #54: settings that can't be read are copied, and a notice says so on every page, also after a restart, until it is dismissed.
  "settings-unreadable": [...playing, "call localStorage.setItem('freeseries', '{\"outputs\":[{')", "go /", "see .main > .notice::A copy of the old ones is kept", "shot settings-unreadable",
    "call document.body.dataset.kept = localStorage.getItem('freeseries.unreadable')", "see body[data-kept='{\"outputs\":[{']", "call navigator.clipboard.writeText = (text) => { document.body.dataset.copied = text; return Promise.resolve(); }", "click .notice button::Copy the old settings", "see .notice button::Copied", "see body[data-copied='{\"outputs\":[{']",
    "go /", "see .main > .notice", "click button.nav::Everything", "see .main > .notice", "shot settings-unreadable-eq", "click button.nav::Mixer", "shot settings-unreadable-mixer", "click .notice button::Dismiss", "gone .main > .notice", "go /", "gone .main > .notice",
    // Storage too full for a copy: the old settings stay, whatever is changed.
    "call (() => { localStorage.clear(); localStorage.setItem('freeseries', '{'.repeat(3e6)); })()", "go /", "see .main > .notice::won't be saved", "shot settings-unreadable-full", "click button.link::Add", "wait 200", "call document.body.dataset.left = localStorage.getItem('freeseries').length", "see body[data-left=\"3000000\"]"],
  "psense-retired": [...playing, `call ${psenseSeed}`, "go /", "see button.status::Playing on", "click button.nav::Everything",
    "see .preset-trigger-name::PSense Game (edited)", "value input[aria-label=\"Band 1 gain\"] >> +4.5 dB", "click button.preset-trigger", "see button.preset-row::Late night", "gone .popover ul.preset-list:first-of-type button::PSense", "shot psense-picker",
    "click button.preset-row::Footsteps", "see .preset-trigger-name::Footsteps", "click button.preset-trigger", "see button.preset-row::PSense Game (unsaved)", "shot psense-kept", "key Escape",
    "click button.nav::Mixer", "click .preset-trigger", "see button.preset-row::Late night", "gone .popover ul.preset-list:first-of-type button::PSense", "shot psense-mixer", "key Escape",
    "click button.nav::Devices", "see button[aria-label^=\"Remove Odyssey\"]", "gone .preset-labels", "shot psense-devices"],
  start: [...playing, "see section[aria-label=\"Output\"]", "shot start-mixer", "go /", "see button.status::Playing on"],
  preset: [...playing, "click button.nav::Everything", "click button.preset-trigger", "see [role=dialog]", "shot preset-picker",
    "click button.preset-row::Footsteps", "see .preset-trigger-name::Footsteps", "shot preset-loaded",
    "go /", "see button.nav::Footsteps"],
  "eq-off": [...playing, "click button.nav::Everything", "click button[role=radio]::EQ off", "see button.status::Playing, EQ off",
    "see button.nav::EQ off", "shot eq-off", "click button[role=radio]::EQ on", "see button.status::Playing on"],
  mixer: [...playing, "click button::Add Media channel", "see section[aria-label=\"Media channel\"]",
    "click li.app[aria-label^=\"Spotify\"]", "key ArrowRight", "see li.app[aria-label^=\"Spotify, in Media\"]", "shot mixer-moved",
    // ?media: the mock forgets the added device on reload; the app's own assignment must survive.
    "go /?media", "see li.app[aria-label^=\"Spotify, in Media\"]"],
  mic: [...playing, "click button.nav::Mic", "click button.link::Add", "click input[aria-label=\"Mic on\"]",
    "see .toolbar-switch::Live in EarShotMixer Mic", "shot mic-live"],
  // Pitch and compressor switch on, and both survive a restart; Pitch off keeps its value.
  "mic-effects": [...playing, "click button.nav::Mic", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarShotMixer Mic", "gone .effect input[type=range]",
    "see section[aria-label=Pitch] output::Off", "see section[aria-label=Pitch] input[type=range]:disabled", "click section[aria-label=Pitch] input[role=switch]", "see section[aria-label=Pitch] output::50 lower", "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]", "see .effect output::50 %", "see .effect small::Now ",
    "shot mic-effects", "click section[aria-label=Pitch] input[type=range]", "key ArrowRight", "key ArrowRight", "key ArrowRight", "see section[aria-label=Pitch] output::15 higher", "hover section[aria-label=\"Loudness equalization (compressor)\"] .effect-advanced", "shot mic-effects-end",
    "go /", "click button.nav::Mic", "see .toolbar-switch::Live in EarShotMixer Mic", "see section[aria-label=Pitch] output::15 higher", "see .effect output::50 %", "click section[aria-label=Pitch] input[role=switch]", "see section[aria-label=Pitch] output::Off", "go /", "click button.nav::Mic", "see section[aria-label=Pitch] output::Off", "click section[aria-label=Pitch] input[role=switch]", "see section[aria-label=Pitch] output::15 higher"],
  // Mic volume, noise and Pitch are one row each: values in words, the noise switch keeps its strength, and a real double-click puts each slider back.
  "mic-rows": [...micOn, "see .eq + section[aria-label=\"Mic volume\"] + section[aria-label=\"Remove background noise\"] + section[aria-label=Pitch]", "see section[aria-label=\"Mic volume\"] output::Normal", "gone section[aria-label=\"Mic volume\"] [role=switch]", "click section[aria-label=Pitch] input[role=switch]", "hover section[aria-label=Pitch] output", "shot mic-rows",
    "click section[aria-label=\"Mic volume\"] input", "key Home", "see section[aria-label=\"Mic volume\"] output::12 dB quieter", "key ArrowRight", "see section[aria-label=\"Mic volume\"] output::11.5 dB quieter", "click section[aria-label=\"Remove background noise\"] input[type=range]", "key Home", "see section[aria-label=\"Remove background noise\"] output::5 %", "key ArrowRight", "see section[aria-label=\"Remove background noise\"] output::10 %", "click section[aria-label=Pitch] input[type=range]", "see section[aria-label=Pitch] output::Normal", "key End", "see section[aria-label=Pitch] output::300 higher", "shot mic-rows-moved",
    "click section[aria-label=\"Remove background noise\"] input[role=switch]", "see section[aria-label=\"Remove background noise\"] output::Off", "see section[aria-label=\"Remove background noise\"] input[type=range]:disabled", "shot mic-rows-off", "go /", "click button.nav::Mic", "see .mic-hint::Talk normally", "see section[aria-label=\"Remove background noise\"] output::Off", "click section[aria-label=\"Remove background noise\"] input[role=switch]", "see section[aria-label=\"Remove background noise\"] output::10 %",
    "dblclick section[aria-label=\"Mic volume\"] input", "see section[aria-label=\"Mic volume\"] output::Normal", "dblclick section[aria-label=\"Remove background noise\"] input[type=range]", "see section[aria-label=\"Remove background noise\"] output::100 %", "dblclick section[aria-label=Pitch] input[type=range]", "see section[aria-label=Pitch] output::50 lower"],
  // Settings from before the switch and with a mic preamp: 0 is off, and the preamp is in Mic volume.
  "mic-migrate": [...micOn, `call (() => { const s = JSON.parse(localStorage.getItem("freeseries")); delete s.mic.denoise; s.mic.strength = 0; s.mic.volumeDb = 2; s.mic.eq = { preampDb: -3, bands: [{ kind: "peak", fc: 3000, gainDb: 10.4, q: 1.41 }] }; localStorage.setItem("freeseries", JSON.stringify(s)); })()`, "go /", "click button.nav::Mic", "see .mic-hint::Talk normally",
    "see section[aria-label=\"Remove background noise\"] output::Off", "see section[aria-label=\"Mic volume\"] output::1 dB quieter"],
  // One per channel: set on Game, it must not show up on Chat, and it survives a preset and a restart.
  compressor: ["go /?media&chat", ...playing.slice(1), "click button.nav::Game", "gone .effect-sliders", "shot compressor-off", "click .effect input[role=switch]", "see .effect-sliders output::50 %", "see .effect small::Now ",
    "click .effect > .effect-sliders label:nth-child(2) input", "key ArrowRight", "see .effect > .effect-sliders label:nth-child(2) output::+5.5 dB", "inview .effect", "shot compressor-on",
    "click button.nav::Chat", "see .effect", "gone .effect-sliders", "click button.nav::Game", "click button.preset-trigger", "click button.preset-row::Footsteps", "see .effect > .effect-sliders label:nth-child(2) output::+5.5 dB", "shot compressor-bands",
    "go /?media&chat", "click button.nav::Game", "see .effect > .effect-sliders label:nth-child(2) output::+5.5 dB"],
  // Issue #47: the sidebar's device in use is green, like its row in Devices and Mic, only while it plays or records.
  "rail-live": [...playing.slice(0, 3), "see [aria-label=Outputs]:not(.is-live) > .device-button[aria-pressed=true]", "shot rail-stopped",
    "click button.button-primary::Start", "see [aria-label=Outputs].is-live > .device-button[aria-pressed=true]",
    "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see [aria-label=Microphones].is-live > .device-button[aria-pressed=true]", "shot rail-live",
    "go /?micfail", "see button.status::Mic failed", "see [aria-label=Microphones]:not(.is-live) > .device-button[aria-pressed=true]", "see [aria-label=Outputs].is-live", "shot rail-mic-failed"],
  // Pinning the second mic with switching off used to leave "Only the first one is used." on the page.
  // Issue #32: one row marked as active in each list, and it moves with the device; a connected one has no green dot.
  "device-active": [...playing, "click button.nav::Devices", "see .row.is-active:nth-child(1) .badge-active::Active", "see .row:nth-child(2):not(.is-active) .status-dot.is-online[aria-label=Online]", "shot active-devices",
    "click .row button.link::Play here", "see .row.is-active:nth-child(2)", "see .hint::You picked Realtek Audio by hand", "see button.follow-order:focus", "gone .row.is-active:nth-child(1)", "shot active-devices-pinned",
    "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "gone .badge-active", "shot active-mic-off", "click input[aria-label=\"Mic on\"]",
    "see .row.is-active:nth-child(1) .badge-active::Active", "see .row:nth-child(2):not(.is-active) .status-dot.is-online", "shot active-mic",
    "click .row button.link::Use this", "see .row.is-active:nth-child(2)", "see .hint::You picked Realtek Audio by hand", "see button.follow-order:focus", "gone .row.is-active:nth-child(1)", "shot active-mic-pinned"],
  "mic-pinned": [...playing, "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarShotMixer Mic",
    "click .group-below input[role=switch]",
    "see .hint::Only Arctis Nova Pro Wireless is used", "click button.link::Use this", "see .hint::Only Realtek Audio is used", "shot mic-pinned"],
  // The mock never added the Chat device, so this step could not be seen without the real driver.
  chat: [...playing, "click button::Add Media channel", "see section[aria-label=\"Media channel\"]", "click button::Add Chat channel", "shot chat-waiting",
    "see section[aria-label=\"Chat channel\"]", "shot chat-added"],
  // Chat used to be offered only after Media. Alone, it is the other side of the balance.
  "chat-first": [...playing, "see button::Add Media channel", "click button::Add Chat channel", "shot chat-first-waiting", "see section[aria-label=\"Chat channel\"]",
    "see button::Add Media channel", "see input[aria-label=\"Game against Chat balance\"]", "shot chat-first"],
  // Issue #4: the balance is Game and Media against Chat. Each side says how much quieter it is, and so does each channel it turns down; a double-click brings it back, and there is no Reset button.
  "balance-with": ["go /?media&chat", ...playing.slice(1), "see input[aria-label=\"Game and Media against Chat balance\"]", "see .balance-side:nth-child(2) small::Normal", "see .balance-side:last-child small::Normal",
    "gone .crossfade button", "gone .hint::Drag an app", "see .crossfade input[title$=\"Double-click to reset (Even)\"]", "see input.fader[title=\"Double-click to reset (0.0 dB)\"]", "shot balance-even", "click .crossfade input", "key ArrowRight", "key ArrowRight", "key ArrowRight", "value .crossfade input >> 0.15",
    "see section[aria-label=\"Game channel\"] .strip-balance::3 dB quieter", "see section[aria-label=\"Media channel\"] .strip-balance::3 dB quieter", "gone section[aria-label=\"Chat channel\"] .strip-balance::quieter",
    "see .balance-side:nth-child(2) small::3 dB quieter", "see .balance-side:last-child small::Normal", "see .crossfade input[aria-valuetext=\"Game and Media are 3 dB quieter\"]", "shot balance-chat", "go /?media&chat", "value .crossfade input >> 0.15",
    "click .crossfade input", "key End", "see .balance-side:nth-child(2) small::Silent", "shot balance-left-off", "dblclick .balance-fill", "value .crossfade input >> 0",
    "key Home", "see .balance-side:last-child small::Silent", "see .balance-side:nth-child(2) small::Normal", "see section[aria-label=\"Chat channel\"] .strip-balance::Silent", "shot balance-chat-off",
    "click button.nav::Plugins", "click button.row-link", "gone .row-title::Balance Game against", "shot balance-plugin"],
  // Issue #78: the Output stands apart from the channels and lists each with the level it arrives at: its volume less what the balance takes, or "Muted".
  "output-master": ["go /?g535&media&chat&battery=72", ...playing.slice(1), "see .strip-in li:nth-child(1)::Game0.0 dB", "see .strip-in li:nth-child(3)::Chat0.0 dB", "gone .strips .strip-out",
    "see .crossfade .balance-side:nth-child(2) span[style*=\"255, 106, 61\"]::Game", "see .crossfade .balance-side:nth-child(2) span[style*=\"61, 214, 255\"]::Media", "shot output-master",
    "click .crossfade input", "key ArrowRight", "key ArrowRight", "key ArrowRight", "see .strip-in li:nth-child(2)::Media−2.8 dB", "see .strip-in li:nth-child(3)::Chat0.0 dB",
    "click button[aria-label=\"Mute Chat\"]", "see .strip-in li.is-off::ChatMuted", "inview .strip-in li:nth-child(3)", "inview .strip-out .mute", "inview .crossfade", "shot output-master-changed",
    "click button[aria-label=\"Mute Output\"]", "see .strip-out.is-muted output::Muted", "shot output-master-muted",
    "go /?media", "click button.nav::Mixer", "see .strip-in li:nth-child(2)::Media", "gone .strip-in li::Chat", "shot output-master-nochat"],
  // Media without Chat: no balance, and a balance saved before doesn't turn anything down.
  "balance-nochat": ["go /?media", ...playing.slice(1), "see section[aria-label=\"Media channel\"]", "gone .crossfade", "gone .strip-balance::quieter", "shot balance-nochat"],
  // Panel 2026-12-22. Saving over a preset, and deleting one, lost it without a word.
  "preset-safety": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Bass boost", "see .preset-trigger-name::Bass boost",
    "click button.preset-trigger", "click input[aria-label=\"Preset name\"]", "type Mine", "click .row-form button::Save", "see button.preset-row::Mine",
    "click .device-rule input", "see .device-rule::Load Mine",
    "click button.preset-row::Footsteps", "click button.preset-trigger", "click input[aria-label=\"Preset name\"]", "type mine", "see .popover .hint::You already have “Mine”", "shot preset-replace",
    "click .row-form button::Replace", "see .popover .notice::Replaced “Mine”", "click .popover .notice button::Undo", "gone .popover .notice", "see button.preset-trigger::Footsteps",
    "click button[aria-label=\"Delete Mine\"]", "see .popover .notice::Deleted “Mine”", "gone button.preset-row::Mine", "shot preset-deleted",
    "key Enter", "see button.preset-row::Mine",
    "click button[aria-label=\"Delete Mine\"]", "key Escape", "click button.nav::Devices", "gone .preset-labels"],
  // Issue #52: an import left out high-pass and notch filters without a word. One it takes whole closes the menu as before.
  "preset-import": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click .popover summary::Import or copy",
    importFile("Peace ParametricEQ.txt", "Preamp: -3 dB", "Filter 1: ON HP Fc 30 Hz", "Filter 2: ON PK Fc 2500 Hz Gain -2.5 dB Q 1.41", "Filter 3: ON NO Fc 50 Hz Q 30", "Filter 4: ON NO Fc 100 Hz Q 30"),
    "see .popover .notice::Imported “Peace” without 3 filters EarShotMixer can't use: 1 high-pass, 2 notch.", "inview .popover .notice", "see .preset-trigger-name::Peace", "see button.preset-row.is-current::1 band", "shot import-skipped", "key Escape", "gone .popover",
    "click button.preset-trigger", "see .popover", "gone .popover .notice", "click .popover summary::Import or copy",
    importFile("Whole.txt", "Filter 1: ON PK Fc 2500 Hz Gain -2.5 dB Q 1.41", "Filter 2: ON None"), "gone .popover", "see .preset-trigger-name::Whole",
    "click button.nav::Mixer", "click .preset-trigger", "click .popover summary::Import or copy", importFile("Strip.txt", "Filter 1: ON HP Fc 30 Hz"),
    "see .popover .notice::without 1 filter EarShotMixer can't use: 1 high-pass.", "inview .popover .notice", "shot import-skipped-mixer"],
  "preset-own": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Bass boost", "click button.preset-trigger",
    "click input[aria-label=\"Preset name\"]", "type A name nobody should type but somebody will anyway, 60 lo", "click .row-form button::Save", "inview .row-form button", "inview .popover .icon-button", "shot long-name",
    "key Escape", "click button.nav::Mixer", "inview .strip-out", "shot long-mixer", "click button.nav::Everything",
    "click .eq-advanced summary", "click input[aria-label=\"Band 1 gain\"]", "type 3", "click button.preset-trigger", "click .popover > button::Save changes", "see .preset-trigger-name::60 lo", "gone .preset-trigger-name::(edited)"],
  // Picking a preset in the Mixer used to throw you onto the channel's page.
  "mixer-preset": ["go /?media&chat", ...playing.slice(1), "click section[aria-label=\"Chat channel\"] .preset-trigger", "see [role=dialog][aria-label=\"Presets for Chat\"]", "inview .popover", "shot mixer-picker",
    "click button.preset-row::Footsteps", "gone .popover", "see h2.toolbar-title::Mixer", "see section[aria-label=\"Chat channel\"] .preset-trigger:focus", "see section[aria-label=\"Chat channel\"] .preset-trigger::Footsteps", "see section[aria-label=\"Game channel\"] .preset-trigger::Flat",
    "key Enter", "see .popover", "key Escape", "gone .popover", "see section[aria-label=\"Chat channel\"] .preset-trigger:focus",
    "click section[aria-label=\"Media channel\"] .preset-trigger", "see [role=dialog][aria-label=\"Presets for Media\"]", "click .strip-plate::Game", "gone .popover"],
  // A preset for one app: loads when it opens, goes back when it closes, also after a restart in between.
  "app-preset": ["go /?media&chat", "call apps.close('VALORANT-Win64-Shipping')", ...playing.slice(1),
    "click section[aria-label=\"Game channel\"] .preset-trigger", "click button.preset-row::Bass boost",
    "call apps.open('VALORANT-Win64-Shipping')", "see li.app::VALORANT", "wait 2500", "click section[aria-label=\"Game channel\"] .preset-trigger", "click button.preset-row::Footsteps",
    "click section[aria-label=\"Game channel\"] .preset-trigger", "pick .app-rule-form select >> VALORANT-Win64-Shipping", "shot app-rule-form", "click .app-rule-form button", "see .app-rules li::VALORANT", "shot app-rule",
    "click button.preset-row::Bass boost", "see li.app::Loads Footsteps", "shot app-rule-mixer",
    "call apps.close('VALORANT-Win64-Shipping')", "gone li.app::VALORANT", "wait 11000",
    "call apps.open('VALORANT-Win64-Shipping')", "wait 5200", "see section[aria-label=\"Game channel\"] .preset-trigger::Footsteps", "shot app-open",
    "go /?media&chat", "see section[aria-label=\"Game channel\"] .preset-trigger::Footsteps",
    "call apps.close('VALORANT-Win64-Shipping')", "wait 11000", "see section[aria-label=\"Game channel\"] .preset-trigger::Bass boost", "shot app-closed",
    "click section[aria-label=\"Game channel\"] .preset-trigger", "click button[aria-label=\"Stop loading Footsteps for VALORANT-Win64-Shipping\"]", "gone .app-rules"],
  undo: [...playing, "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Footsteps", "wait 500",
    "click .eq-advanced summary", "click button[aria-label=\"Select band 5\"]", "click button[aria-label=\"Remove band 5\"]", "gone button[aria-label=\"Select band 5\"]", "key Ctrl+z", "see button[aria-label=\"Select band 5\"]",
    "click button::Undo", "see .preset-trigger-name::Flat", "see button:disabled::Undo", "shot undone"],
  // Issue #23: a point's type and Remove on a right-click, without the table; both undo. Keeps Freq, Gain and Q.
  "graph-menu": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Footsteps", "wait 800",
    "rclick .handle[aria-label=\"Band 2\"]", "see [role=menu][aria-label=\"Band 2\"] [aria-checked=true]::Peak", "see .handle.is-selected[aria-label=\"Band 2\"]", "gone .readout", "inview [role=menu]", "shot graph-menu",
    "click [role=menu] button::High shelf", "gone [role=menu]", "value select[aria-label=\"Band 2 type\"] >> highShelf", "value input[aria-label=\"Band 2 frequency\"] >> 250 Hz",
    "value input[aria-label=\"Band 2 gain\"] >> −2.0 dB", "value input[aria-label=\"Band 2 width (Q)\"] >> 1.00", "see .handle[aria-label=\"Band 2\"]:focus", "see .readout",
    "click button::Undo", "value select[aria-label=\"Band 2 type\"] >> peak", "wait 800",
    "rclick .handle[aria-label=\"Band 5\"]", "see [role=menu] [aria-checked=true]::High shelf", "inview [role=menu]", "shot graph-menu-edge", "click [role=menu] button::Remove", "gone .handle[aria-label=\"Band 5\"]", "gone [role=menu]",
    "click button::Undo", "see .handle[aria-label=\"Band 5\"]",
    // Closes on a scroll of the page and on a click elsewhere; a click on another point selects that one.
    "rclick .handle[aria-label=\"Band 1\"]", "see [role=menu]", "call document.querySelector('.eq').dispatchEvent(new Event('scroll'))", "gone [role=menu]",
    "rclick .handle[aria-label=\"Band 1\"]", "see [role=menu]", "click .preset-trigger-name", "gone [role=menu]", "key Escape",
    "rclick .handle[aria-label=\"Band 1\"]", "click .handle[aria-label=\"Band 3\"]", "gone [role=menu]", "see .handle.is-selected[aria-label=\"Band 3\"]"],
  "graph-menu-keys": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Footsteps", "wait 800",
    "call document.querySelector('.handle[aria-label=\"Band 1\"]').focus()", "key Shift+F10", "see [role=menu] button:focus::Low shelf",
    "key ArrowDown", "key ArrowDown", "see [role=menu] button:focus::High shelf", "key Enter", "gone [role=menu]", "value select[aria-label=\"Band 1 type\"] >> highShelf", "see .handle[aria-label=\"Band 1\"]:focus",
    "key ContextMenu", "see [role=menu] button:focus::High shelf", "key Escape", "gone [role=menu]", "see .handle[aria-label=\"Band 1\"]:focus", "value select[aria-label=\"Band 1 type\"] >> highShelf", "wait 800",
    "key ContextMenu", "key ArrowDown", "see [role=menu] button:focus::Remove", "key ArrowDown", "see [role=menu] button:focus::Low shelf", "key ArrowUp", "see [role=menu] button:focus::Remove", "key Home", "see [role=menu] button:focus::Low shelf", "key End", "see [role=menu] button:focus::Remove", "shot graph-menu-keys",
    "key Enter", "gone [role=menu]", "gone .handle[aria-label=\"Band 5\"]", "see .handle[aria-label=\"Band 1\"]:focus",
    "key Ctrl+z", "see .handle[aria-label=\"Band 5\"]", "value select[aria-label=\"Band 1 type\"] >> highShelf"],
  "graph-menu-mic": [...micEq, "rclick .handle[aria-label=\"Band 1\"]", "see [role=menu][aria-label=\"Band 1\"]", "inview [role=menu]", "shot graph-menu-mic",
    "click [role=menu] button::Low shelf", "value select[aria-label=\"Band 1 type\"] >> lowShelf", "value input[aria-label=\"Band 1 frequency\"] >> 120 Hz", "click button::Undo", "value select[aria-label=\"Band 1 type\"] >> peak", "wait 800",
    "rclick .handle[aria-label=\"Band 3\"]", "see [role=menu] [aria-checked=true]::High shelf", "inview [role=menu]", "shot graph-menu-mic-edge", "key Escape", "gone [role=menu]", "see .handle[aria-label=\"Band 3\"]:focus",
    "call document.querySelector('.handle[aria-label=\"Band 2\"]').focus()", "key ContextMenu", "key End", "key Enter", "gone .handle[aria-label=\"Band 3\"]", "see .handle[aria-label=\"Band 2\"]:focus",
    "click button::Undo", "see .handle[aria-label=\"Band 3\"]"],
  // The wheel over a point changes its Q and leaves the page where it was; off a point it scrolls the page.
  "graph-wheel-mic": [...micEq, "call document.querySelector('.graph').scrollIntoView({ block: 'center' })", "wait 300", keepScroll, "call document.body.dataset.scrolled = String(Number(document.body.dataset.scroll) > 0)", "see body[data-scrolled=true]",
    "wheel .handle[aria-label=\"Band 2\"] >> -100", "see .handle[aria-label=\"Band 2\"][aria-valuetext$=\"Q 1.55\"]", "wait 500", scrolled("=="), "see body[data-scrolled=true]",
    "wheel .graph .tick >> -100", "wait 500", scrolled("<"), "see body[data-scrolled=true]", "see .handle[aria-label=\"Band 2\"][aria-valuetext$=\"Q 1.55\"]"],
  // Issue #23: only the graph until Advanced is opened. Add, drag, width, type and remove all work on the graph alone,
  // a click on a point leaves Advanced shut, and the table it opens holds what the graph did.
  "eq-graph-only": [...playing, "click button.nav::Everything", "see .eq-advanced:not([open])", "gone .bands-scroll", "gone .eq-help", "gone .eq-preamp", "see .eq-foot-actions button:disabled::Undo", "shot eq-flat",
    ...graphOnly, "shot eq-closed", "click .eq-advanced summary", ...tableShows, "inview .eq-advanced", "shot eq-open",
    "click .eq-advanced summary", "see .eq-advanced:not([open])", ...removeAndUndo],
  "mic-eq-graph-only": [...micOn, "see .eq-advanced:not([open])", "gone .bands-scroll", "shot mic-eq-flat",
    ...graphOnly, "shot mic-eq-closed", "click .eq-advanced summary", ...tableShows, "inview .eq-advanced", "shot mic-eq-open",
    "click .eq-advanced summary", ...removeAndUndo],
  // Closed, the preamp is said beside Advanced; "Lower preamp" works without opening it. The "i" says how to use the graph.
  "eq-footer": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Footsteps", "see .eq-preamp::Preamp −4.7 dB",
    "hover button[aria-label=\"How to use the graph\"]", "see .info-tip::Right-click a point", "inview .info-tip", "shot eq-info", "key Escape", "gone .info-tip",
    "click .eq-advanced summary", "gone .eq-preamp", "see .bands-side button::Add band", "gone .bands-side button::Undo", "value input[aria-label=Preamp] >> −4.7 dB"],
  // Issues #88 and #90: the notice is measured on the mix right before the limiter. A hot curve alone says nothing; "Lower preamp" only when the EQ is why; not in Loud.
  "eq-loud-notice": [...playing, `call ${tenBands("P.preampDb = 6; s.channels.main = { ...s.channels.main, presetName: 'Hot', preset: P }")}`, "go /", "click button.nav::Everything", "wait 700", "gone .eq-notice .notice", "inview .eq-advanced", "shot eq-hot-curve-quiet",
    mixOver({ main: 1.8, before: 1 }), "see .eq-notice::The sound peaked +5.1 dB above full scale", "see .eq-notice button::Lower preamp to −0.1 dB", "inview .eq-notice button", "shot eq-headroom-notice",
    "click button[role=radio]::Loud", "gone .eq-notice .notice", "wait 700", "gone .eq-notice .notice", "inview .eq-advanced", "shot eq-loud-notice", "click button[role=radio]::Headroom", "see .eq-notice button::Lower preamp",
    "call (() => { window.mockMix = undefined; })()", "click .eq-notice button::Lower preamp", "gone .eq-notice .notice", "see .eq-preamp::Preamp −0.1 dB"],
  // Issue #90: over full scale without the EQ being why points at the Boost (when it is on) or the channel volumes, also over the "Plays quieter" hint.
  "eq-over-other": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Footsteps", "see .eq-notice::Plays 4.7 dB quieter",
    mixOver({ main: 1.8, before: 1.8 }), "see .eq-notice::The EQ isn't the main reason: lower a channel's volume in the Mixer", "gone .eq-notice button", "inview .eq-notice .notice", "shot eq-over-volume",
    "click .effect input[role=switch]", "see .eq-notice::lower Boost below or a channel's volume in the Mixer", "gone .eq-notice button", "inview .eq-notice .notice", "shot eq-over-boost",
    "call (() => { window.mockMix = undefined; })()", "click .effect input[role=switch]", "see .eq-notice::Plays 4.7 dB quieter"],
  "mic-eq-footer": [...micEq, "wait 500", "gone .eq-notice .notice", "gone .eq-preamp", "shot mic-eq-boost-quiet",
    // The notice is about the voice, not the curve: only once it was over full scale, and gone when the volume is down.
    "call window.mockVoice(2)", "see .eq-notice::Your voice peaked +2.0 dB above full scale", "hover .eq-notice button", "shot mic-eq-loudest", "click .eq-notice button::Lower Mic volume to 3 dB quieter", "see section[aria-label=\"Mic volume\"] output::3 dB quieter", "gone .eq-notice .notice", "gone .bands-preamp", "see .eq-advanced:not([open])",
    "click button[aria-label=\"How to use the graph\"]", "see .info-tip::Double-click a point", "inview .info-tip", "shot mic-eq-info", "key Escape", "gone .info-tip"],
  // Ten bands: the one picked on the graph before opening is the column in view after it.
  "eq-ten": [...playing, `call ${tenBands("s.channels.main = { ...s.channels.main, presetName: 'Ten', preset: P }")}`, "go /", "click button.nav::Everything", "see .handle[aria-label=\"Band 10\"]",
    "click .handle[aria-label=\"Band 10\"]", "see .eq-advanced:not([open])", "click .eq-advanced summary", columnShown, "see body[data-column=yes]", "shot eq-ten"],
  "mic-eq-ten": [...micOn, `call ${tenBands("s.mic.eq = P")}`, "go /", "click button.nav::Mic", "see .toolbar-switch::Live in EarShotMixer Mic", "see .handle[aria-label=\"Band 10\"]",
    "click .handle[aria-label=\"Band 10\"]", "click .eq-advanced summary", columnShown, "see body[data-column=yes]", "inview .eq-advanced", "shot mic-eq-ten"],
  // What the field shows can be typed into it; Escape means no.
  typing: [...playing, "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Footsteps", "wait 500",
    "click .eq-advanced summary", "click input[aria-label=\"Band 2 frequency\"]", "wait 100", "type 1.2k", "key Enter", "value input[aria-label=\"Band 2 frequency\"] >> 1.2 kHz", "wait 800", "type 700", "key Escape", "value input[aria-label=\"Band 2 frequency\"] >> 1.2 kHz", "shot typed"],
  "balance-keys": ["go /?media&chat", ...playing.slice(1), "click .crossfade input", "key ArrowRight", "key ArrowRight", "value .crossfade input >> 0.1", "key ArrowLeft", "key ArrowLeft", "value .crossfade input >> 0",
    "click li.app::Discord", "key ArrowRight", "see li.app[aria-label^=\"Discord, in Media\"]:focus", "shot app-focus", "key ArrowRight", "see li.app[aria-label^=\"Discord, in Chat\"]:focus"],
  "output-back": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Footsteps", "click button.preset-trigger", "click .device-rule input", "key Escape",
    "click button.nav::Devices", "see .preset-labels::Footsteps", "click button[aria-label^=\"Remove Odyssey\"]", "gone .preset-labels",
    "click .group-below button.link::Add", "see .preset-labels::Footsteps", "shot output-back"],
  // Issue #74: a volume over everything on the Output card. It leaves the channels alone, survives a reload, and a muted Output is said where the silence would puzzle.
  "output-volume": [...playing, "click button.nav::Mixer", "see section[aria-label=Output] output::0.0 dB", "call document.querySelector('input[aria-label=\"Output volume\"]').focus()", ...Array(20).fill("key ArrowDown"),
    "value input[aria-label=\"Output volume\"] >> 0.8", "see section[aria-label=Output] output::−3.9 dB", "see section[aria-label=\"Everything channel\"] output::0.0 dB",
    "call document.body.dataset.gain = [window.outputVolume.toFixed(2), window.plan.channels[0].volume].join()", "see body[data-gain=\"0.64,1\"]", "shot output-volume",
    "go /", "click button.nav::Mixer", "value input[aria-label=\"Output volume\"] >> 0.8", "click button[aria-label=\"Mute Output\"]", "see section[aria-label=Output].is-muted output::Muted",
    "call document.body.dataset.gain = window.outputVolume", "see body[data-gain=\"0\"]", "shot output-muted",
    "click button.nav::Devices", "click .row:has(.row-title) button.link::Start", "see .notice::The Output is muted", "see button:disabled::Start the test", "shot output-muted-ear",
    "click button.nav::Everything", "see .eq-notice::Output is muted", "shot output-muted-channel", "click .eq-notice button::Unmute it", "gone .eq-notice .notice",
    "click button.nav::Mixer", "see section[aria-label=Output] output::−3.9 dB", "dblclick input[aria-label=\"Output volume\"]", "see section[aria-label=Output] output::0.0 dB"],
  muted: [...playing, "click button[aria-label=\"Mute Everything\"]", "see button.nav::Muted", "click button.nav::Everything", "see .eq-notice::is muted", "shot muted", "click .eq-notice button::Unmute it", "gone .eq-notice .notice"],
  // The mic is live whether or not anything plays: "Stopped" alone read as "nobody hears me".
  "mic-alone": ["go /", "click button.nav::Mic", "click button.link::Add", "see section[aria-label=\"Mic test\"] button:disabled", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live", "see button.status::Playback stopped", "shot mic-alone",
    "click input[aria-label=\"Mic on\"]", "see .mic-hint::hear silence", "gone button.status::Mic live"],
  // The voice setup on the mock: window.mockVoice holds the voice at a level per take. 3 + 6 + 6 + 6 + 4 s of listening.
  // -80 / -45 / -25 / -12 is the first worked example in issue #6: 39 dB, 3.7:1, +10 dB makeup, +12 dB mic volume, and too quiet a voice for more.
  "mic-setup": [...micOn, "click button::Tune to my voice", "see .voice-setup::Stay silent", "inview .voice-setup button::Start", "shot mic-setup-start",
    "call window.mockVoice(-80)", "click .voice-setup button::Start", "see .voice-setup [role=timer]", "wait 3300",
    "see .voice-setup::Whisper", "call window.mockVoice(-45)", "click .voice-setup button::Go", "wait 1500", "shot mic-setup-listening", "wait 4800",
    "see .voice-setup::Talk as you normally do", "call window.mockVoice(-25)", "click .voice-setup button::Go", "wait 6300",
    "see .voice-setup::Raise your voice", "call window.mockVoice(-12)", "click .voice-setup button::Go", "wait 6300",
    "see .voice-setup::Talk normally again", "see section[aria-label=\"Mic volume\"] output::12 dB louder", "call window.mockVoice(-25)", "click .voice-setup button::Go", "wait 4300",
    "see .voice-setup .row::Soften loud sounds", "see .voice-setup output::Your voice", "gone .voice-setup output::3.7:1", "see .voice-setup output::+10.0 dB", "see .voice-setup output::12 dB louder", "see .voice-setup .notice::Your voice is quiet", "inview .voice-setup button::Keep", "shot mic-setup-result",
    "click .voice-setup button::Keep", "gone .voice-setup", "see .effect output::Your voice", "see .effect output::+10.0 dB",
    "click .effect-advanced summary", "see .effect-advanced summary::Advanced (changed)", "see .effect-advanced output::39 dB", "see .effect-advanced output::3.7:1", "shot mic-setup-kept",
    "go /", "click button.nav::Mic", "see .effect output::Your voice", "see section[aria-label=\"Mic volume\"] output::12 dB louder"],
  // Nobody heard in the whisper take is said and repeated; Escape after the new settings went on puts back the old ones.
  "mic-setup-cancel": [...micOn, "click button::Tune to my voice",
    "call window.mockVoice(-80)", "click .voice-setup button::Start", "wait 3300",
    "click .voice-setup button::Go", "wait 6300", "see .voice-setup .notice::We didn't hear you", "see .voice-setup .notice::Remove background noise", "inview .voice-setup button::Try again", "shot mic-setup-error",
    "call window.mockVoice(-45)", "click .voice-setup button::Try again", "wait 6300",
    "call window.mockVoice(-25)", "click .voice-setup button::Go", "wait 6300",
    "call window.mockVoice(-12)", "click .voice-setup button::Go", "wait 6300",
    "see .voice-setup::Talk normally again", "see section[aria-label=\"Mic volume\"] output::12 dB louder", "key Escape", "gone .voice-setup",
    "see section[aria-label=\"Mic volume\"] output::Normal", "gone section[aria-label=\"Loudness equalization (compressor)\"] output", "see button::Tune to my voice"],
  // No Stop or Refresh devices: the page finds what is plugged in and out by itself, every 5 s. The mock lists its devices by the URL.
  "device-plugged": [...playing, "click button.nav::Devices", "gone .page button::Stop", "gone .page button::Refresh devices", "gone .group-below .row-title::G535", "shot plug-before",
    "call history.replaceState(null, '', '/?g535')", "wait 5500", "click .group-below button.link::Add", "see .row-device .row-title::G535", "see .row-device:nth-child(3) .status-dot.is-online", "shot plug-in",
    "call history.replaceState(null, '', '/')", "wait 5500", "see .row-device:nth-child(3) .status-dot.is-offline", "shot plug-out",
    "click button.nav::Mic", "gone .group-below .row-title::G535", "call history.replaceState(null, '', '/?g535')", "wait 5500", "see .group-below .row-title::G535"],
  // Issue #39: every device row is 56 px, with presets or without; names are the model alone, the Windows name in the tooltip.
  "device-rows": ["go /?g535&media&chat", ...playing.slice(1), "click button.nav::Devices", "click .group-below button.link::Add", "click .group-below button.link::Add",
    "see button.status[title=\"Headset Earphone (Logitech G535 Gaming Headset)\"] .status-device::G535", "see [aria-label=Outputs] button[aria-label^=G535][title*=Logitech]",
    "see .row-device:nth-child(1) .row-title[title=\"Headset Earphone (Logitech G535 Gaming Headset)\"]::G535", "gone .row-device .row-title::Logitech",
    "see .row-device:nth-child(2) .row-title::Realtek Digital Output (Realtek Audio)", "see .row-device:nth-child(4) .row-title::Speakers (Realtek Audio)", "gone .preset-labels",
    `call ${loads({ main: "Footsteps", media: "Flat" })}`, "go /?g535&media&chat", "click button.nav::Devices", "see .preset-labels button[aria-label=\"G535 loads Footsteps on Game, Flat on Media\"]", "gone .preset-labels button > span::+", rowHeights, "see body[data-rows=\"56,56,56,56\"]", "shot rows",
    "click .preset-labels button", "see .preset-loads li::Game loads Footsteps", "shot rows-presets", "click .preset-loads button[aria-label=\"Remove Footsteps on Game\"]", "gone .preset-loads li::Footsteps", "see .preset-loads button:focus", "key Escape", "gone .preset-loads", "see .preset-labels button:focus",
    "key Enter", "click .preset-loads button::Remove", "gone .preset-labels", "see .row-device:nth-child(1) button:focus",
    `call ${loads({ main: "Footsteps for the big maps", media: "Late night with the door open", chat: "Voice clarity" })}`, "go /?g535&media&chat", "click button.nav::Devices", "see .preset-labels button > span::+", rowHeights, "see body[data-rows=\"56,56,56,56\"]", "shot rows-more",
    "click .preset-labels button", "see .preset-loads li::Chat loads Voice clarity", "key Escape", "click .row button.link::Play here", "see .hint::You picked", "click button.follow-order", "gone .follow-order", "see .hint::In your order of preference", "see .row-device button:focus",
    "click .group-below input[role=switch]", "see .hint::Only G535 plays", "click .preset-labels button", "shot rows-unused", "key Escape",
    "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live", "see .status-device::G535", rowHeights, "see body[data-rows=\"56,56\"]", "click .row button.link::Use this", "see .hint::You picked Arctis Nova Pro Wireless by hand", "shot rows-mic"],
  // Issue #40: the battery chip beside "Playing on", in the device rows, the Mixer and the flyout, in each of its states.
  battery: ["go /?g535&media&chat", ...playing.slice(1), "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", `call ${loads({ main: "Footsteps", media: "Flat" })}`,
    "go /?g535&media&chat&battery=72", "see button.status .battery.is-level:not(.is-low)::72 %", "see section[aria-label=Output] .battery::72 %", "shot battery-mixer", "click button.nav::Devices", "see .row-device:nth-child(1) .battery::72 %", "gone .row-device:nth-child(2) .battery", rowHeights, "see body[data-rows=\"56,56\"]", "gone button::Detect its features", "shot battery-devices",
    "go /?g535&media&chat&battery=18", "see button.status .battery.is-low[aria-label=\"G535, battery: 18 %, low\"]", "shot battery-low-mixer", "click button.nav::Mic", "see .row-device:nth-child(1) .battery.is-low::18 %", rowHeights, "see body[data-rows=\"56,56\"]", "shot battery-low-mic", "click button.nav::Devices", "see .row-device .battery.is-low", "shot battery-low",
    "go /?g535&media&chat&charging", "see button.status .battery.is-charging::Charging", "gone .battery::%", "shot battery-charging-mixer", "click button.nav::Devices", "see .row-device .battery.is-charging::Charging", "shot battery-charging",
    "click button.nav::Game", "click button[role=radio]::EQ off", "see button.status::Playing, EQ off", "shot battery-charging-eq-off", "click button[role=radio]::EQ on", "click button.nav::Devices",
    "call window.headset({ online: false })", "see button.status .battery-away::G535 is off", "see .row-device:nth-child(1) .battery.is-off::Off", "see .row-device:nth-child(2).is-active", "see [aria-label=Microphones] button[aria-label^=\"Arctis Nova Pro Wireless\"][aria-pressed=true]", rowHeights, "see body[data-rows=\"56,56\"]", "shot battery-off",
    "click button.nav::Mixer", "see section[aria-label=Output] .battery::G535 is off", "shot battery-off-mixer",
    "call window.headset({ online: true, charging: false, battery: 0.72 })", "see button.status::Back on", "see button.status .battery::72 %", "shot battery-back", "wait 3500", "see button.status::Playing on"],
  // The owner's desk: the headset is the first output, but the camera is the first mic. Off moves the sound alone, and on brings it back;
  // with the headset first in both lists both move, and with switching off neither does.
  "headset-off": ["go /?g535", ...playing.slice(1), "click button.nav::Devices", "see .hint::Also when a supported headset is switched off", "click button.nav::Mic", "click .group-below .row:has([title=\"Microphone (Brio 505)\"]) button.link", "click .group-below .row:has([title*=G535]) button.link", "click input[aria-label=\"Mic on\"]", "see .hint::Also when a supported headset is switched off",
    "see .row-device:nth-child(1).is-active .row-title::Brio 505", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=G535]",
    "call window.headset({ online: false })", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=\"Realtek Digital\"]", "wait 1500", "see .row-device:nth-child(1).is-active .row-title::Brio 505", "see .row-device:nth-child(2) .battery.is-off", "see [aria-label=Microphones] button[aria-pressed=true][aria-label=\"Brio 505\"]", "shot headset-off-output-only",
    "call window.headset({ online: true })", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=G535]", "see [aria-label=Microphones] button[aria-pressed=true][aria-label=\"Brio 505\"]",
    "click button[aria-label^=Move][aria-label*=G535][aria-label$=up]", "see .row-device:nth-child(1).is-active .row-title::G535",
    "call window.headset({ online: false })", "see .row-device:nth-child(2).is-active .row-title::Brio 505", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=\"Realtek Digital\"]", "call window.headset({ online: true })", "see .row-device:nth-child(1).is-active .row-title::G535", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=G535]",
    "click .group-below input[role=switch]", "call window.headset({ online: false })", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=\"Realtek Digital\"]", "see [aria-label=Microphones] button[aria-pressed=true][aria-label^=G535]"],
  // Issue #70: the agent's get_state names a switched-off headset, the Loud level and settings that can't be saved.
  "agent-state": ["go /?g535&battery=72", ...playing.slice(1), ...agentState, "see body[data-headsets=\"Logitech G535: 72 %\"][data-level=headroom][data-warning=undefined]",
    "call window.headset({ online: false })", "click button.nav::Everything", "click button[role=radio]::Loud", "wait 300", ...agentState, "see body[data-headsets=\"Logitech G535: Off\"][data-level=loud]",
    "call (() => { localStorage.clear(); localStorage.setItem('freeseries', '{'.repeat(3e6)); })()", "go /", "click .notice button::Dismiss", "wait 300", ...agentState, "see body[data-warning^=\"Nothing is being saved\"]"],
  // Issue #49: the level as a bar under the headset's icon wherever it stands, and a selected headset that is off isn't green.
  "battery-bar": ["go /?g535", ...playing.slice(1), "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live",
    ...[[100, ""], [40, ""], [15, ", low"]].flatMap(([level, low]) => [
      `go /?g535&battery=${level}`, `see [aria-label=Outputs].is-live button[aria-label="G535, battery: ${level} %${low}"] .battery-bar${low ? ".is-low" : ":not(.is-low)"} i[style="width: ${level}%;"]`, `see [aria-label=Microphones].is-live button[aria-label="G535, battery: ${level} %${low}"] .battery-bar`,
      "click button.nav::Devices", "see .row-device:nth-child(1).is-active .battery-bar", "gone .row-device:nth-child(2) .battery-bar", `shot bar-${level}-devices`, "click button.nav::Mic", "see .row-device:nth-child(1).is-active .battery-bar", "gone .row-device:nth-child(2) .battery-bar", `shot bar-${level}-mic`,
      ...["flyout", "widget"].flatMap((window) => [`go /?${window}&g535&battery=${level}`, ...["Output", "Mic"].map((row) => `see [aria-label=${row}] .quick-tile[aria-pressed=true][aria-label$="Battery: ${level} %${low}"] .battery-bar`), `shot bar-${level}-${window}`])]),
    "go /?g535&charging", "see [aria-label=Outputs] button[aria-label=\"G535, battery: Charging\"] .battery-bar.is-charging svg", "see [aria-label=Microphones] .battery-bar.is-charging svg", "gone .battery-bar i", "click button.nav::Devices", "see .row-device .battery-bar.is-charging", "shot bar-charging-devices",
    "go /?flyout&g535&charging", "see [aria-label=Output] .battery-bar.is-charging", "see [aria-label=Mic] [aria-pressed=true] .battery-bar.is-charging", "see [aria-label=Output] [aria-pressed=true]", "gone .battery-bar i", "shot bar-charging-flyout"],
  "headset-off-selected": ["go /?g535", ...playing.slice(1), "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live", "click .group-below input[role=switch]", "click button.nav::Devices", "click .group-below input[role=switch]", "see .row-device:nth-child(1).is-active",
    "call window.headset({ online: false })", "see .status-block:nth-of-type(1) button.status::Headset off", "see .status-block:nth-of-type(2) button.status::Headset off", "gone button.status::Mic live", "gone .rail.is-live", "gone .status .status-dot.is-running", "see [aria-label=Outputs] button[aria-pressed=true][aria-label=\"G535 is switched off\"]", "gone .battery-bar",
    "gone .row.is-active", "see .row-device:nth-child(1).is-selected .badge::Headset off", rowHeights, "see body[data-rows=\"56,56\"]", "shot off-selected-devices", "click button.nav::Mic", "gone .row.is-active", "see .row-device:nth-child(1).is-selected .badge::Headset off", "see .toolbar-switch::Headset off", "shot off-selected-mic",
    ...["flyout", "widget"].flatMap((window) => [`go /?${window}&g535&away`, "see [aria-label=Output] .quick-tile.is-selected[aria-label=\"G535 (offline). Headset off\"]", "see [aria-label=Mic] .quick-tile.is-selected[aria-label=\"G535 (offline). Headset off\"]", "gone [aria-pressed=true]", "gone .is-fault", "see .quick-mic:not(.is-live, .is-off)::Headset off", `shot off-selected-${window}`]),
    "go /?g535", "see .rail.is-live[aria-label=Outputs]", "see button.status::Mic live", "call window.headset({ online: false })", "see button.status::Headset off", "call window.headset({ online: true })", "see button.status::Back on", "see [aria-label=Microphones].is-live"],
  "battery-flyout": ["go /?g535", ...playing.slice(1), "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live",
    "go /?flyout&g535&battery=72", "see [aria-label=Output] .quick-label .battery::72 %", "see .quick-tile[title=\"Headset Earphone (Logitech G535 Gaming Headset). Active. Battery: 72 %\"]", "gone [aria-label=Mic] .battery", "see [aria-label=Output] [aria-pressed=true]", "see [aria-label=Mic] [aria-pressed=true]", "shot battery-flyout",
    "go /?flyout&g535&battery=18", "see .quick .battery.is-low::18 %", "see [aria-label=Output] [aria-pressed=true]", "see [aria-label=Mic] [aria-pressed=true]", "shot battery-flyout-low", "go /?flyout&g535&charging", "see .quick .battery.is-charging", "see .quick-tile[title*=\"Battery: Charging\"]", "see [aria-label=Output] [aria-pressed=true]", "see [aria-label=Mic] [aria-pressed=true]", "shot battery-flyout-charging",
    "go /?flyout&g535&away", "see .quick .battery.is-off[title=\"G535 is switched off\"]", "see [aria-label=Output] .quick-tile[aria-label=\"G535 (offline)\"]:disabled", "see [aria-label=Output] [aria-pressed=true]", "see [aria-label=Mic] [aria-pressed=true]", "shot battery-flyout-off"],
  // A headset with a table but nothing to set.
  "battery-plugin": ["go /?g535&battery=72", ...playing.slice(1), "click button.nav::Plugins", "click .row-link::Logitech G535", "see .hint::Connected, battery 72%", "see .hint::so the sound can move to your next device", "gone h2::Controls", "gone h2::Display", "gone .hint::in steps", "shot battery-plugin"],
  // Issue #82: the levels Windows notifies at, per headset: each once, kept over a restart, none when none is ticked.
  "battery-alerts": ["go /?g535&battery=72", ...playing.slice(1), "click button.nav::Plugins", "click .row-link::Logitech G535", "see .alert-levels label:nth-child(1) input:checked", "see .alert-levels label:nth-child(2) input:not(:checked)", "see .alert-levels label:nth-child(3) input:not(:checked)",
    "click .alert-levels label:nth-child(2)", "click .alert-levels label:nth-child(3) input", "see .alert-levels label:nth-child(2) input:checked", "see .alert-levels label:nth-child(3) input:checked", "shot battery-alerts",
    "call window.headset({ battery: 0.2 })", "see .battery.is-low::20 %", "call window.headset({ battery: 0.1 })", "see .battery.is-low::10 %", "call window.headset({ battery: 0.11 })", "see .battery.is-low::11 %", "call window.headset({ battery: 0.09 })", "see .battery.is-low::9 %",
    "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"G535 has 20 % left.|G535 has 10 % left.\"]",
    "go /?g535&battery=4", "see .battery.is-low::4 %", "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"G535 has 4 % left.\"]",
    "go /?battery=13", "click button.nav::Plugins", "click .row-link::Arctis Nova Pro Wireless", "see .alert-levels label:nth-child(2) input:not(:checked)", "see .hint::warn together at", "shot battery-alerts-steps",
    "click .alert-levels label:nth-child(1)", "see .alert-levels label:nth-child(1) input:not(:checked)", "call window.headset({ battery: 0.75 })", "see .hint::battery 75%", "call window.headset({ battery: 0 })", "see .hint::battery 0%", "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"Arctis Nova Pro has 13 % left.\"]"],
  // One notification at 20 % for a headset with a table too, not again after a restart, and none for one that is off.
  "battery-told": ["go /?g535&battery=21", ...playing.slice(1), "call window.headset({ battery: 0.2 })", "see .battery.is-low::20 %", "call window.headset({ battery: 0.22 })", "call window.headset({ battery: 0.19 })", "see .battery.is-low::19 %", "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"G535 has 20 % left.\"]",
    "go /?g535&battery=15", "see .battery.is-low::15 %", "call document.body.dataset.told = String(window.notified)", "see body[data-told=undefined]", "call window.headset({ battery: null, charging: true })", "see .battery.is-charging", "call window.headset({ online: false, charging: false, battery: 0 })", "see .battery-away", "call document.body.dataset.told = String(window.notified)", "see body[data-told=undefined]",
    "call window.headset({ online: true, battery: 0.18 })", "see .battery.is-low::18 %", "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"G535 has 18 % left.\"]"],
  // Issue #3: a device's icon in the sidebar switches to it in one click; the page stays and the order of the icons doesn't change.
  "rail-output": [...playing, "see h2.toolbar-title::Mixer", "see [aria-label=Outputs] button:first-child[aria-label=\"Odyssey G65B\"][aria-pressed=true]",
    "click [aria-label=Outputs] button[aria-label=\"Realtek Audio\"]", "see button.status::Realtek Audio", "see [aria-label=Outputs] button[aria-label=\"Realtek Audio\"][aria-pressed=true]",
    "see [aria-label=Outputs] button:first-child[aria-label=\"Odyssey G65B\"]", "see h2.toolbar-title::Mixer", "shot rail-output"],
  "rail-mic": [...playing, "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live",
    "click button.nav::Mixer", "click [aria-label=Microphones] button[aria-label=\"Realtek Audio\"]", "see .status b::Realtek Audio",
    "see [aria-label=Microphones] button:first-child[aria-label^=\"Arctis Nova Pro Wireless\"]", "see h2.toolbar-title::Mixer", "shot rail-mic"],
  "device-icon": [...playing, "click button.nav::Devices", "click button[aria-label^=\"Change the icon of Odyssey\"]", "see .icon-grid button[aria-pressed=true][aria-label=\"Monitor or TV\"]", "key Escape", "gone .icon-grid",
    "see button[aria-label^=\"Change the icon of Odyssey\"]:focus", "click button[aria-label^=\"Change the icon of Realtek\"]", "shot device-icon-grid", "click .icon-grid button[aria-label=Laptop]", "gone .icon-grid",
    "see [aria-label=Outputs] button[aria-label=\"Realtek Audio\"][data-icon=laptop]", "go /", "see [aria-label=Outputs] button[aria-label=\"Realtek Audio\"][data-icon=laptop]"],
  // ?many: three more outputs, six in all. Without it they are offline.
  "rail-more": ["go /?many", "click button.link::Add", "click button.link::Add", "click button.link::Add", "click button.link::Add", "click button.link::Add", "click button.link::Add",
    "click button.button-primary::Start", "see button.status::Playing on", "see [aria-label=Outputs] button::+3", "click [aria-label=Outputs] button::+3", "see .rail-list button[aria-pressed=true]::Odyssey G65B", "shot rail-more",
    "click .rail-list button::Samsung HW-Q60", "gone .rail-list", "see [aria-label=Outputs] button:focus::+3", "see button.status::Samsung HW-Q60", "see [aria-label=Outputs] button:nth-child(3)[aria-pressed=true][aria-label=\"Samsung HW-Q60\"]",
    "go /", "see [aria-label=Outputs] button[aria-label=\"Samsung HW-Q60\"]:disabled", "click [aria-label=Outputs] button::+3", "see .rail-list button:disabled::AirPods Pro", "shot rail-offline", "key Escape", "gone .rail-list",
    "click [aria-label=Outputs] button::+3", "click .rail-list button::Order and icons", "see h2.toolbar-title::Devices"],
  // Issue #7: Reset puts a compressor's numbers back, leaves it on and leaves every other channel alone. It is there only while one is changed, and nothing below it moves.
  "reset-channel": ["go /?media&chat", ...playing.slice(1), "click button.nav::Chat", "click .effect input[role=switch]", "click .effect > .effect-sliders label:nth-child(1) input", "key ArrowRight", "see .effect > .effect-sliders label:nth-child(1) output::55 %",
    "click button.nav::Game", "click .effect input[role=switch]", "gone button[aria-label=\"Reset Loudness equalization (compressor)\"]", "call document.body.dataset.top = Math.round(document.querySelector('.effect-sliders').getBoundingClientRect().top - document.querySelector('.effect').getBoundingClientRect().top)", "shot reset-channel-default",
    "click .effect > .effect-sliders label:nth-child(2) input", "key ArrowRight", "see .effect > .effect-sliders label:nth-child(2) output::+5.5 dB", "see button[aria-label=\"Reset Loudness equalization (compressor)\"][title=\"Reset to default\"]", "call document.body.dataset.same = document.body.dataset.top === String(Math.round(document.querySelector('.effect-sliders').getBoundingClientRect().top - document.querySelector('.effect').getBoundingClientRect().top))", "see body[data-same=true]", "shot reset-channel-changed", "hover button[aria-label=\"Reset Loudness equalization (compressor)\"]", "shot reset-channel-hover",
    "call document.querySelector('.effect .info-button').focus()", "key Tab", "see button[aria-label=\"Reset Loudness equalization (compressor)\"]:focus-visible", "shot reset-channel-focus", "key Enter", "see .effect > .effect-sliders label:nth-child(2) output::+5.0 dB", "see .effect > .effect-sliders label:nth-child(1) output::50 %", "gone button[aria-label=\"Reset Loudness equalization (compressor)\"]", "see .effect input[role=switch]:checked", "see .effect input:focus",
    "click button.nav::Chat", "see .effect > .effect-sliders label:nth-child(1) output::55 %", "go /?media&chat", "click button.nav::Game", "see .effect > .effect-sliders label:nth-child(2) output::+5.0 dB", "click .effect input[role=switch]", "gone button[aria-label=\"Reset Loudness equalization (compressor)\"]", "shot reset-channel-off"],
  "reset-mic": [...micOn, "click section[aria-label=Pitch] input[role=switch]", "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]",
    "click section[aria-label=Pitch] input[type=range]", "key ArrowRight", "see section[aria-label=Pitch] output::5 higher", "gone section[aria-label=Pitch] button", "dblclick section[aria-label=Pitch] input[type=range]", "see section[aria-label=Pitch] output::50 lower", "see section[aria-label=Pitch] input[role=switch]:checked",
    "click section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(2) input", "key End", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(2) output::+10.0 dB", "shot reset-mic-changed",
    "click button[aria-label=\"Reset Loudness equalization (compressor)\"]", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(2) output::+5.0 dB", "gone button[aria-label=\"Reset Loudness equalization (compressor)\"]", "see section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]:checked",
    "see section[aria-label=\"Mic volume\"] output::Normal", "go /", "click button.nav::Mic", "see section[aria-label=Pitch] output::50 lower", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(2) output::+5.0 dB"],
  // Issue #8: Reaction and Recovery wait in a closed "Advanced", which says "(changed)" once one is moved, stays open while it is, and Reset puts it back.
  "advanced-channel": ["go /?media&chat", ...playing.slice(1), "click button.nav::Game", "click .effect input[role=switch]", "see .effect-advanced:not([open])", "see .effect-advanced summary::Advanced",
    "gone .effect-advanced summary::(changed)", "click .effect-advanced summary", "click .effect-advanced label:nth-child(3) input", "key End", "see .effect-advanced label:nth-child(3) output::100 ms",
    "see .effect-advanced[open] summary::Advanced (changed)", "inview .effect-advanced", "shot advanced-channel", "click button[aria-label=\"Reset Loudness equalization (compressor)\"]", "gone .effect-advanced summary::(changed)", "see .effect-advanced label:nth-child(3) output::5 ms"],
  "advanced-mic": [...micOn, "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]", "see .effect-advanced:not([open])", "click .effect-advanced summary", "click .effect-advanced label:nth-child(3) input", "key End",
    "see .effect-advanced label:nth-child(3) output::100 ms", "see .effect-advanced[open] summary::Advanced (changed)", "inview .effect-advanced summary", "shot advanced-mic", "click button[aria-label=\"Reset Loudness equalization (compressor)\"]", "gone .effect-advanced summary::(changed)"],
  // Issue #9: the Mic page is one column; every panel has the same edges, and the three one-row sliders start and end in the same place, measured.
  // Switching Pitch on doesn't move the panel.
  "mic-column": [...micOn, "call document.body.dataset.top = String(document.querySelector('section[aria-label=Pitch]').getBoundingClientRect().top + document.querySelector('.page').scrollTop)", "click section[aria-label=Pitch] input[role=switch]", "see section[aria-label=Pitch] output::50 lower", "call document.body.dataset.stayed = String(Math.abs(Number(document.body.dataset.top) - document.querySelector('section[aria-label=Pitch]').getBoundingClientRect().top - document.querySelector('.page').scrollTop) < 1)", "see body[data-stayed=true]",
    "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]", "click section[aria-label=\"Loudness equalization (compressor)\"] .effect-advanced summary", "call (() => { const page = document.querySelector('.page'); const box = (e) => e.getBoundingClientRect(); const same = (rs) => rs.every((r) => Math.abs(r.left - rs[0].left) < 1 && Math.abs(r.right - rs[0].right) < 1); const panels = [...page.querySelectorAll(':scope > .group, .mic-test, .eq-card, .effect-row, .effect')].map(box); const bars = [...page.querySelectorAll('.effect-row input[type=range]')].map(box); document.body.dataset.aligned = panels.length >= 7 && bars.length === 3 && same(panels) && same(bars) ? 'yes' : JSON.stringify({ panels: panels.map((r) => [r.left, r.right]), bars: bars.map((r) => [r.left, r.right]) }); })()", "see body[data-aligned=yes]", "shot mic-column"],
  // Issue #11: "Test mic" plays your voice back; it stops on leaving the page and after a reload, and stays in view under the toolbar, measured, at the Mic EQ.
  "mic-test": [...micOn, "see section[aria-label=\"Mic test\"] button::Test mic", "see section[aria-label=\"Mic test\"] small::With all effects and EQ", "shot mic-test-ready", "click section[aria-label=\"Mic test\"] button::Test mic", "see section[aria-label=\"Mic test\"] button::Stop testing",
    "see .mic-test.is-testing small::On Odyssey G65B", "shot mic-test-on", "call (() => { const page = document.querySelector('.page'); page.scrollTop = page.scrollHeight; const bar = document.querySelector('.toolbar').getBoundingClientRect(); const row = document.querySelector('.mic-test').getBoundingClientRect(); const dock = document.querySelector('.mic-test-dock').getBoundingClientRect(); document.body.dataset.stuck = row.top >= bar.bottom - 0.5 && row.bottom <= innerHeight && dock.top <= bar.bottom + 0.5 && page.scrollTop > 300 ? 'yes' : JSON.stringify({ bar: bar.bottom, row: [row.top, row.bottom], dock: dock.top, scroll: page.scrollTop }); })()", "see body[data-stuck=yes]", "shot mic-test-stuck",
    "click section[aria-label=\"Mic test\"] button::Stop testing", "see section[aria-label=\"Mic test\"] button::Test mic", "click section[aria-label=\"Mic test\"] button::Test mic", "click button.nav::Mixer", "click button.nav::Mic", "see section[aria-label=\"Mic test\"] button::Test mic",
    "click section[aria-label=\"Mic test\"] button::Test mic", "see section[aria-label=\"Mic test\"] button::Stop testing", "go /", "click button.nav::Mic", "see section[aria-label=\"Mic test\"] button::Test mic",
    "click input[aria-label=\"Mic on\"]", "see section[aria-label=\"Mic test\"] button:disabled::Test mic", "see section[aria-label=\"Mic test\"] small::Switch the mic on first", "shot mic-test-off"],
  "mic-test-nooutput": ["go /", "click button.nav::Mic", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see section[aria-label=\"Mic test\"] button:disabled::Test mic", "see section[aria-label=\"Mic test\"] small::Add your headphones in Devices first", "shot mic-test-nooutput"],
  "mic-nocable": ["go /?nocable", "click button.nav::Mic", "see button::Get VB-CABLE", "gone .toolbar-switch", "shot mic-nocable"],
  // Issue #22: "Soften loud sounds" moves Sensitivity and Ratio together; a hand-set pair reads "Custom" and Advanced says "(changed)"; Reset puts all back.
  // The "i" opens on hover, on a click (without switching the card) and from the keyboard, and its numbers follow the sliders.
  "loudness-channel": ["go /?media&chat", ...playing.slice(1), "click button.nav::Game", "hover .effect .info-button", "see .info-tip::Turns down loud sounds", "see .info-tip output::0 dB", "hover .effect-head b", "gone .info-tip",
    "click .effect input[role=switch]", "see .effect > .effect-sliders label:nth-child(1) output::50 %", "see .effect > .effect-sliders label:nth-child(2) output::+5.0 dB", "gone .effect > .effect-sliders small", "click .effect-advanced summary",
    "see .effect-advanced label:nth-child(1) output::24 dB", "see .effect-advanced label:nth-child(2) output::2.5:1", "gone .effect-advanced summary::(changed)",
    "click .effect > .effect-sliders label:nth-child(1) input", "key ArrowRight", "see .effect > .effect-sliders label:nth-child(1) output::55 %", "see .effect-advanced label:nth-child(1) output::25 dB", "see .effect-advanced label:nth-child(2) output::2.7:1", "see .effect > .effect-sliders label:nth-child(2) output::+5.0 dB", "see .effect-advanced label:nth-child(3) output::5 ms",
    "click .effect-advanced label:nth-child(2) input", "key ArrowRight", "see .effect > .effect-sliders label:nth-child(1) output::Custom", "see .effect-advanced summary::Advanced (changed)", "inview .effect-advanced", "shot loudness-custom",
    "click button[aria-label=\"Reset Loudness equalization (compressor)\"]", "see .effect > .effect-sliders label:nth-child(1) output::50 %", "see .effect-advanced label:nth-child(2) output::2.5:1", "gone .effect-advanced summary::(changed)", "see .effect input[role=switch]:checked",
    "click .effect .info-button", "see .info-tip output::+5 dB", "see .info-tip output::−6 dB", "see .effect input[role=switch]:checked", "inview .info-tip", "shot loudness-explainer",
    "call document.querySelector('.effect > .effect-sliders label:nth-child(2) input').focus()", "key ArrowRight", "see .info-tip output::+6 dB", "see .info-tip output::−5 dB", "click .effect-head b", "gone .info-tip", "see .effect input[role=switch]:not(:checked)",
    "call document.querySelector('.effect .info-button').focus()", "key Enter", "see .info-tip output::0 dB", "key Escape", "gone .info-tip", "see .effect .info-button:focus"],
  "loudness-mic": [...micOn, "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1)::Soften loud sounds", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::50 %", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(2) output::+5.0 dB",
    "gone section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) small", "see section[aria-label=\"Loudness equalization (compressor)\"] small::Now ", "click .effect-advanced summary", "see .effect-advanced label:nth-child(1)::Sensitivity", "see .effect-advanced label:nth-child(2) output::2.5:1",
    "click section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) input", "key ArrowLeft", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::45 %", "see .effect-advanced label:nth-child(1) output::23 dB", "see .effect-advanced label:nth-child(2) output::2.4:1",
    "click .effect-advanced label:nth-child(1) input", "key ArrowRight", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::Custom", "see .effect-advanced summary::Advanced (changed)", "shot loudness-mic-custom",
    "click button[aria-label=\"Reset Loudness equalization (compressor)\"]", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::50 %", "gone .effect-advanced summary::(changed)", "see section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]:checked",
    "call document.querySelector('section[aria-label=\"Loudness equalization (compressor)\"] .info-button').focus()", "key Enter", "see .info-tip::Turns down your loud voice", "see .info-tip li::Whisper", "see .info-tip output::+5 dB", "see .info-tip output::−6 dB", "inview .info-tip", "shot loudness-mic-explainer", "key Escape", "gone .info-tip",
    // Escape closes the explainer and only the explainer: the voice setup stays until a second Escape.
    "click button::Tune to my voice", "see .voice-setup::Stay silent", "gone button[aria-label=\"Reset Loudness equalization (compressor)\"]", "click section[aria-label=\"Loudness equalization (compressor)\"] .info-button", "see .info-tip", "key Escape", "gone .info-tip", "see .voice-setup::Stay silent", "key Escape", "gone .voice-setup", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::50 %"],
  // Undo after the four takes brings back what the slider said before; Keep is in mic-setup.
  "mic-setup-undo": [...micOn, "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]", "click section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) input", "key ArrowRight", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::55 %", "click button::Tune to my voice",
    "call window.mockVoice(-80)", "click .voice-setup button::Start", "wait 3300",
    "call window.mockVoice(-45)", "click .voice-setup button::Go", "wait 6300",
    "call window.mockVoice(-25)", "click .voice-setup button::Go", "wait 6300",
    "call window.mockVoice(-12)", "click .voice-setup button::Go", "wait 6300",
    "call window.mockVoice(-25)", "click .voice-setup button::Go", "wait 4300", "see .voice-setup output::Your voice", "inview .voice-setup button::Undo", "shot mic-setup-undo", "click .voice-setup button::Undo", "gone .voice-setup",
    "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::55 %", "see section[aria-label=\"Mic volume\"] output::Normal"],
  // Issue #20: Chat's own noise removal, Off by default, between its EQ and its compressor; it belongs to the channel, so a
  // restart, a preset and EQ off leave it; Game and Media have none; a Chat device not at 48 kHz shows Off and keeps the value.
  "chat-noise": ["go /?media&chat", ...playing.slice(1), "click button.nav::Chat", "see section[aria-label=\"Remove background noise\"] output::Off", "see .effect-row + .effect",
    "see .effect-row small::Fans, keys and hum from the others", `call document.body.dataset.noise = String(window.plan.channels.find((c) => c.id === "chat").noiseRemoval)`, "see body[data-noise=\"0\"]", "inview .effect-row", "shot chat-noise-off",
    "click .effect-row input", "key Home", "see .effect-row output::Off", "key ArrowRight", "key ArrowRight", "key ArrowRight", "key ArrowRight", "key ArrowRight", "see .effect-row output::25 %", "inview .effect-row", "shot chat-noise-on", "wait 300",
    `call document.body.dataset.noise = String(window.plan.channels.find((c) => c.id === "chat").noiseRemoval)`, "see body[data-noise=\"0.25\"]",
    `call document.body.dataset.games = window.plan.channels.filter((c) => c.id !== "chat").map((c) => c.noiseRemoval).join()`, "see body[data-games=\"0,0\"]",
    "go /?media&chat", "click button.nav::Chat", "see .effect-row output::25 %",
    "click button.preset-trigger", "click button.preset-row::Footsteps", "see .preset-trigger-name::Footsteps", "see .effect-row output::25 %",
    "click button.preset-trigger", "click button.preset-row::Flat", "see .preset-trigger-name::Flat", "see .effect-row output::25 %",
    "click button[role=radio]::EQ off", "see button.status::Playing, EQ off", "see .effect-row output::25 %", "click button[role=radio]::EQ on",
    "click button.nav::Game", "see .effect", "gone .effect-row", "click button.nav::Media", "see .effect", "gone .effect-row",
    "go /?media&chat44", "click button.nav::Chat", "see .effect-row input:disabled", "see .effect-row output::Off", "see .effect-row small::Needs EarShotMixer Chat at 48 kHz in Windows", "inview .effect-row", "shot chat-noise-44k",
    "go /?media&chat", "click button.nav::Chat", "see .effect-row output::25 %",
    `call document.querySelector(".effect-row input").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`, "see .effect-row output::Off"],
  // A wide window doesn't stretch a page, it centres it. A channel: 720 px, the graph 359 px plus the card's border, as much space left as right, the toolbar's controls ending with it, the window buttons in the corner. The Mixer: 986 px.
  "wide-window": ["go /?media&chat", ...playing.slice(1), "click button.nav::Chat", "see .eq-card",
    "call Object.assign(document.querySelector('.window').style, { width: '1900px', height: '1000px' })", "wait 300",
    `call document.body.dataset.wide = (() => { const at = (s) => document.querySelector(s).getBoundingClientRect(); const right = Math.round(at(".eq-card").right); return [at(".eq-card").width, at(".eq-stage").height, at(".eq-card").left - at(".main").left - at(".main").right + at(".eq-card").right, Math.round(at(".toolbar [aria-label='Level, every channel']").right) - right, Math.round(at(".window-controls").right)].join(); })()`,
    "see body[data-wide=\"720,359,0,0,1900\"]",
    // A starter preset's five bands fit in the column without scrolling sideways.
    "click button.preset-trigger", "click button.preset-row::Footsteps", "click .eq-advanced summary", "see .bands-scroll th:nth-child(6)",
    "call document.body.dataset.fits = (() => { const b = document.querySelector('.bands-scroll'); return b.clientWidth > 0 && b.scrollWidth <= b.clientWidth; })()", "see body[data-fits=true]", "shot wide-channel",
    "click button.nav::Mixer", "see .strips",
    `call document.body.dataset.mixer = (() => { const at = (s) => document.querySelector(s).getBoundingClientRect(); const c = at(".mix"), m = at(".main"); return [c.width, c.left - m.left - m.right + c.right].join(); })()`,
    "see body[data-mixer=\"1010,0\"]", "shot wide-mixer"],
  // Issue #35: the tray flyout (`/?flyout`), with the real App answering from a frame out of sight. Icons only: names, state
  // and faults are in the tooltips, the one in use is pressed. A click switches the device, Escape closes it, and the app opens from it.
  flyout: [...twoMics, "go /?flyout", "see [aria-label=Output] [aria-pressed=true][title=\"Odyssey G65B (NVIDIA High Definition Audio). Active\"]", "see [aria-label=Mic] [aria-pressed=true][title=\"Microphone (7- Arctis Nova Pro Wireless). Active. Battery: 75 %\"]", "gone button.nav", "shot flyout",
    "call document.body.dataset.text = document.querySelector('.quick').innerText.split(/\\s+/).join()", "see body[data-text=\"EarShotMixer,Output,Mic,Mic,live\"]",
    "call document.body.dataset.mark = getComputedStyle(document.querySelector('.quick [aria-pressed=true]'), '::after').content.includes('\u2713')", "see body[data-mark=true]",
    "click [aria-label=Output] button[title*=\"Realtek\"]", "see [aria-label=Output] [aria-pressed=true][title=\"Speakers (Realtek(R) Audio). Active\"]", "shot flyout-picked",
    "click [aria-label=Mic] button[title*=\"Realtek\"]", "see [aria-label=Mic] [aria-pressed=true][title*=\"Realtek\"]",
    ...quickRows("icon,icon|icon,icon"),
    "key Escape", "see body[data-quick=closed]", "see .quick-head img", "click .quick-head button[aria-label=\"Open EarShotMixer\"][title=\"Open EarShotMixer\"]", "see body[data-quick=app]",
    // The mic switch is the Mic page's: off is a struck-through icon, no mic is marked, and the app shows it.
    "see .quick [role=switch][aria-checked=true][title$=\"turn the mic off\"]::Mic live", "call document.body.dataset.icon = document.querySelector('.quick-mic path').getAttribute('d')", "click .quick-mic", "see .quick-mic[aria-checked=false][title$=\"turn the mic on\"]::Mic off", "gone [aria-label=Mic] [aria-pressed=true]", "see [aria-label=Mic] button[title$=\"Off\"]",
    "call document.body.dataset.struck = String(document.querySelector('.quick-mic path').getAttribute('d') !== document.body.dataset.icon)", "see body[data-struck=true]", "shot flyout-mic-off", "go /", "see button.nav::off", "go /?flyout", "click .quick-mic", "see [aria-label=Mic] [aria-pressed=true]"],
  // Issue #45: at most two icons a row, then "+N"; the one in use is always one of them.
  "flyout-1": [...quickWith(1), ...quickRows("icon|icon"), "shot flyout-1"],
  "flyout-2": [...quickWith(2), ...quickRows("icon,icon|icon,icon"), "shot flyout-2"],
  "flyout-3": [...quickWith(3), ...quickRows("icon,icon,+1|icon,icon,+1"), "shot flyout-3",
    "click [aria-label=Mic] button::+1", "click .quick-list button::Brio 505", "gone .quick-list", "see [aria-label=Mic] .quick-tile:nth-child(2)[aria-pressed=true][aria-label=\"Brio 505. Active\"][title=\"Microphone (Brio 505). Active\"]", "see [aria-label=Mic] button[aria-expanded=false]:focus", ...quickRows("icon,icon,+1|icon,icon,+1")],
  // The list: all eight by name, the panel as wide as before and as tall as the list makes it, one list at a time. Escape closes
  // the list, then the flyout. Without the other devices (no ?eight) they are greyed and keep their place, and the mic is told apart.
  "flyout-8": [...quickWith(8), ...quickRows("icon,icon,+6|icon,icon,+6"), "shot flyout-8", "call document.body.dataset.before = document.body.dataset.fit",
    "click [aria-label=Output] button[aria-label=\"+6, all outputs\"]", "see .quick-list[aria-label=\"All outputs\"] button:nth-child(8)[title=\"Speakers (JBL Flip 6)\"]::Flip 6", "see .quick-list button[aria-pressed=true]::\u2713", "shot flyout-8-list",
    "call document.body.dataset.grown = (() => { const [w, h] = document.body.dataset.fit.split('x'), [w0, h0] = document.body.dataset.before.split('x'); return w === w0 && Number(h) > Number(h0) + 200 && document.querySelector('.quick-list').scrollHeight <= document.querySelector('.quick-list').clientHeight; })()", "see body[data-grown=true]",
    "click [aria-label=Mic] button::+6", "see .quick-list[aria-label=\"All microphones\"]", "gone .quick-list[aria-label=\"All outputs\"]", "key Escape", "gone .quick-list", "gone body[data-quick=closed]", "see [aria-label=Mic] button[aria-expanded=false]:focus",
    "click [aria-label=Output] button::+6", "click .quick-list button::WH-1000XM5", "gone .quick-list", "see [aria-label=Output] .quick-tile:nth-child(2)[aria-pressed=true][aria-label=\"WH-1000XM5. Active\"][title=\"Headphones (WH-1000XM5). Active\"]", ...quickRows("icon,icon,+6|icon,icon,+6"), "shot flyout-8-picked", "key Escape", "see body[data-quick=closed]",
    "go /?flyout", "click [aria-label=Output] button::+6", "see .quick-list button:nth-child(7):disabled::Offline", "see .quick-list button:nth-child(1):not(:disabled)", "shot flyout-8-offline"],
  // Its faults: a headset that is switched off is greyed and named while the next device plays; a mic that won't open; no mic at all.
  "flyout-faults": [...headsetFirst, "go /?flyout&away", "see .quick button[title=\"Headphones (Arctis Nova Pro Wireless) (offline)\"]:disabled", "see [aria-label=Output] [aria-pressed=true][title$=\"Active. Arctis Nova Pro Wireless is offline\"]", "see [aria-label=Mic] [aria-pressed=true][title$=\"is offline\"]", "shot flyout-offline",
    "go /?flyout&micfail", "see [aria-label=Mic] .is-fault[title*=\"Mic failed. the microphone isn't plugged in\"]", "gone [aria-label=Mic] [aria-pressed=true]", "see .quick-mic[aria-checked=true]::Mic failed", "see [aria-label=Output] [aria-pressed=true]", "shot flyout-mic-failed",
    "go /?flyout&nocable", "see [aria-label=Mic] small::Not set up", "see .quick-mic:disabled", "see [aria-label=Output] [aria-pressed=true]", "shot flyout-nocable"],
  // The same thing on the desktop: off by default, switched on in Settings, and it can be dragged by everything but its buttons.
  // Where it is dragged to is kept per monitor, the latest last, and handed back at the next start.
  widget: [...twoMics, "call document.body.dataset.widget = String(window.widget.on)", "see body[data-widget=false]", "click button.nav::Settings", "see h2::Desktop widget", "click label::Show desktop widget", "wait 200", "call document.body.dataset.widget = String(window.widget.on)", "see body[data-widget=true]", "inview label::Show desktop widget", "shot widget-setting",
    "call window.moveWidget({ monitor: 'one', x: 10, y: 20 })", "call window.moveWidget({ monitor: 'two', x: 30, y: 40 })", "call window.moveWidget({ monitor: 'one', x: 50, y: 60 })", "wait 200",
    "go /", "wait 200", "call document.body.dataset.places = window.widget.on + window.widget.places.map((p) => p.monitor + p.x).join()", "see body[data-places=\"truetwo30,one50\"]",
    "go /?widget", "see .quick[data-tauri-drag-region] [aria-label=Mic] [aria-pressed=true]", "call document.body.dataset.drag = [getComputedStyle(document.querySelector('.quick')), getComputedStyle(document.querySelector('.quick-tile'))].map((s) => s.getPropertyValue('app-region')).join()", "see body[data-drag=\"drag,no-drag\"]", "shot widget",
    // It looks exactly like the flyout: the same markup, apart from being draggable.
    "call document.body.dataset.same = document.querySelector('.quick').innerHTML", "call sessionStorage.quick = document.body.dataset.same", "go /?flyout", "see [aria-label=Mic] [aria-pressed=true]", "see [aria-label=Output] [aria-pressed=true]", "call document.body.dataset.same = String(sessionStorage.quick === document.querySelector('.quick').innerHTML)", "see body[data-same=true]", "go /?widget",
    "click [aria-label=Output] button[title*=\"Realtek\"]", "see [aria-pressed=true][title=\"Speakers (Realtek(R) Audio). Active\"]", "click button[aria-label=\"Open EarShotMixer\"]", "see body[data-quick=app]",
    "go /?widget&micfail", "see .quick-tile.is-fault[title*=\"Mic failed. the microphone\"]", "shot widget-mic-failed", "go /?widget&away", "see .quick-tile[title^=\"Microphone (7- Arctis Nova Pro Wireless) (offline)\"]:disabled", "see [aria-label=Mic] [aria-pressed=true]", "shot widget-offline"],
  // The mic's shortcut. Off while the new keys are pressed; keys of another of ours and keys without Ctrl or Alt aren't taken.
  hotkeys: [...micOn, "click button.nav::Settings", "see kbd::Ctrl+Shift+F8", "gone .row::Quick controls", "call window.hotkey('mic')", "see button.nav::off", "call window.hotkey('mic')", "see button.nav::Arctis",
    "click button[aria-label=\"Change the keys for Mic on / off\"]", "see kbd::Press the new keys", "wait 200", "call document.body.dataset.keys = String(window.hotkeys.length)", "see body[data-keys=\"0\"]", "shot hotkeys-recording",
    "key m", "see kbd::Press the new keys", "key Escape", "see kbd::Ctrl+Shift+F8",
    "click button[aria-label=\"Change the keys for Mic on / off\"]", "key Ctrl+Alt+M", "see kbd::Ctrl+Alt+M", "wait 200", "call document.body.dataset.keys = window.hotkeys.join('|')", "see body[data-keys*=\"mic,Ctrl+Alt+M\"]",
    "click button[aria-label=\"Change the keys for Mic on / off\"]", "call document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'F9', keyCode: 120, ctrlKey: true, shiftKey: true, bubbles: true }))", "see .notice::Ctrl+Shift+F9 is already “Previous Game preset”", "shot hotkeys-clash", "key Escape", "gone .notice", "see kbd::Ctrl+Alt+M",
    "go /", "click button.nav::Settings", "see kbd::Ctrl+Alt+M"],
  // Every shortcut can be changed (issue #55): the way out when another app owns the keys. Freed keys can go to another action.
  "hotkeys-all": ["go /?taken", "click button.nav::Settings", "see .row::Taken by another app", "shot hotkeys-taken",
    "click button[aria-label=\"Change the keys for EQ on / off\"]", "key Ctrl+Alt+E", "see kbd::Ctrl+Alt+E", "gone .row::Taken by another app",
    "click button[aria-label=\"Change the keys for Next Game preset\"]", "see kbd::Press the new keys", "click button[aria-label=\"Change the keys for Previous Game preset\"]", "key Ctrl+Alt+P", "see kbd::Ctrl+Alt+P", "see kbd::Ctrl+Shift+F10",
    "click button[aria-label=\"Change the keys for Next Game preset\"]", "call document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'F9', keyCode: 120, ctrlKey: true, shiftKey: true, bubbles: true }))", "see kbd::Ctrl+Shift+F9", "gone .notice::already",
    "go /?taken", "click button.nav::Settings", "see kbd::Ctrl+Alt+E", "gone .row::Taken by another app", "wait 200", "call document.body.dataset.keys = window.hotkeys.join('|')",
    "see body[data-keys=\"next-sound,Ctrl+Shift+F9|previous-sound,Ctrl+Alt+P|bypass,Ctrl+Alt+E|mic,Ctrl+Shift+F8\"]", "shot hotkeys-all"],
  // Issue #57: installing the device makes it the Windows default too. Sound settings is only offered when Windows refuses.
  setup: ["go /?fresh&nodefault", "see .step button::Install", "gone .step .notice", "gone .step button::Open Sound settings", "shot setup-fresh",
    "click .step button::Install", "see .step-state::Installed as", "see .step .notice::Windows didn't change the default output", "shot setup-refused",
    "click .step .notice button.link::Open Sound settings", "see .step-state::Windows is playing into EarShotMixer", "gone .step .notice",
    "go /?fresh", "click .step button::Install", "see .step-state::Windows is playing into EarShotMixer", "gone .step .notice", "see .step button.button-primary::Open Devices", "shot setup-default"],
  // The tray icon has no menu, so Settings is the one place to quit: it has to be in sight without scrolling.
  quit: ["go /", "click button.nav::Settings", "inview button::Quit EarShotMixer", "shot quit", "click button::Quit EarShotMixer", "see body[data-quit=yes]"],
  // Long pages have failed to scroll, and clicks have been swallowed, before.
  // Issue #60: export catches the file it would have saved; an import asks first, replaces everything but what belongs to this PC, and refuses other files.
  "settings-file": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Bass boost", "see .preset-trigger-name::Bass boost", "click button.nav::Settings", "call document.querySelector('.picker-anchor').scrollIntoView({ block: 'center' })", "inview button::Export",
    "shot settings-file-rest", "call (() => { const make = URL.createObjectURL; URL.createObjectURL = (blob) => { blob.text().then((t) => { window.exported ??= t; document.body.dataset.token = t.includes('agentToken'); }); return make.call(URL, blob); }; HTMLAnchorElement.prototype.click = function () { document.body.dataset.file = this.download; }; })()",
    "call window.exportError = 'Access is denied.'", "click button.button::Export", "see .notice::Couldn't save the settings to Downloads (Access is denied.).", "inview .notice", "shot settings-file-failed", "call window.exportError = undefined",
    "click button.button::Export", "gone .notice", "see [role=status]::Saved to Downloads as EarShotMixer settings 20", "wait 3000", "see [role=status]::Saved to Downloads as", "inview [role=status]", "shot settings-file-saved", "click [role=status] button::Open folder", "see body[data-downloads=open]", "see body[data-file^=\"EarShotMixer settings 20\"]", "see body[data-token=false]",
    // Another sound, then the file: asked first, Escape and Cancel leave everything as it is.
    "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Footsteps", "see .preset-trigger-name::Footsteps", "click button.nav::Settings",
    importSettings("mine.json", "window.exported"), "see .import-confirm::0 presets, 0 headphone corrections, 0 app rules, 2 outputs and 0 mics.", "inview .import-confirm", "call (() => { const page = document.querySelector('.page'); document.body.dataset.wide = page.scrollWidth > page.clientWidth; })()", "shot settings-file-ask", "see body[data-wide=false]", "click .import-confirm button::Export it first", "see .import-confirm [role=status]::Saved to Downloads as", "see .import-confirm button:focus::Open folder", "inview .import-confirm", "shot settings-file-ask-saved", "key Escape", "gone .import-confirm",
    importSettings("mine.json", "window.exported"), "click .import-confirm button::Cancel", "gone .import-confirm", "see button.nav::Footsteps",
    importSettings("notes.json", "'{\"a\":1}'"), "see .notice::“notes.json” isn't an EarShotMixer settings file", "inview .notice", "shot settings-file-wrong",
    importSettings("mine.json", "window.exported"), "gone .notice", "click .import-confirm button::Replace settings", "see [role=status]::Imported mine.json.", "inview [role=status]", "gone .import-confirm", "see button.nav::Bass boost", "see button.status::Playing on", "shot settings-file-done",
    "click button.nav::Mixer", "click button.nav::Settings", "gone [role=status]::Imported", "go /", "see button.nav::Bass boost"],
  // Issue #59: nothing is asked before the button or the switch; up to date is neutral, a new version amber, and a restart still knows it.
  updates: ["go /", "click button.nav::Settings", "wait 500", "call document.body.dataset.checks = window.versionChecks ?? 0", "see body[data-checks='0']", "call document.querySelector('.page').scrollTop = 1e6", "inview button::Check for updates", "gone .nav .status-dot", "shot updates",
    "call document.body.dataset.order = [...document.querySelectorAll('.page h2')].slice(-2).map((h) => h.textContent).join()", "see body[data-order='Updates,About']",
    "click button::Check for updates", "see button:disabled::Checking", "see .row [role=status]::Up to date", "gone .page .notice", "call document.querySelector('.page').scrollTop = 1e6", "inview button::Check for updates", "shot updates-current",
    "call window.latestVersion = null", "click button::Check for updates", "see .row [role=status]::Could not check with GitHub", "shot updates-failed",
    "call window.latestVersion = 'v0.4.0'", "click button::Try again", "see .page .notice::EarShotMixer 0.4.0 is out. You have 0.0.0.", "see .nav .status-dot[aria-label='EarShotMixer 0.4.0 is out']", "gone .row [role=status]::Up to date", "call document.querySelector('.page').scrollTop = 1e6", "inview .page .notice", "shot updates-new",
    "click .notice button::Open release page", "call document.body.dataset.opened = String(window.releaseOpened)", "see body[data-opened=true]",
    "go /", "see .nav .status-dot", "shot updates-dot", "call document.body.dataset.checks = window.versionChecks ?? 0", "see body[data-checks='0']",
    // Switched on with yesterday's answer: asked at once, and again at the next start only when a day has passed.
    "click button.nav::Settings", "call (() => { const s = JSON.parse(localStorage.getItem('freeseries')); s.updates = { auto: true, checked: Date.now() - 9e7, latest: '0.4.0' }; localStorage.setItem('freeseries', JSON.stringify(s)); })()", "go /", "gone .nav .status-dot", "click button.nav::Settings", "see .row [role=status]::Up to date",
    "call document.body.dataset.checked = String(window.versionChecks > 0)", "see body[data-checked=true]", "go /", "wait 500", "call document.body.dataset.checks = window.versionChecks ?? 0", "see body[data-checks='0']",
    "click button.nav::Settings", "click label::Check automatically once a day", "wait 200", "call document.body.dataset.auto = String(JSON.parse(localStorage.getItem('freeseries')).updates.auto)", "see body[data-auto=false]"],
  // The README's pictures, taken with OUT and SCALE set: see "README screenshots" in SKILL.md. The dev badge goes, a correction
  // is put in the settings (the picker would download it) and the mic is live.
  readme: ["go /?g535&media&chat&battery=72", ...playing.slice(1), "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarShotMixer Mic",
    `call (() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.outputs[0].correction = { name: "Logitech G535", preset: { preampDb: -4, bands: [{ kind: "lowShelf", fc: 105, gainDb: 4, q: 0.7 }, { kind: "peak", fc: 3200, gainDb: -3, q: 1.4 }] } }; localStorage.setItem("freeseries", JSON.stringify(s)); })()`,
    "go /?g535&media&chat&battery=72", "call document.querySelector('.brand small').style.display = 'none'", "click button.nav::Mixer",
    "drag li.app::Spotify >> section[aria-label=\"Media channel\"]", "drag li.app::Discord >> section[aria-label=\"Chat channel\"]", "see section[aria-label=\"Media channel\"] li.app::Spotify", "see section[aria-label=\"Chat channel\"] li.app::Discord",
    "click button.nav::Game", "click button.preset-trigger", "click button.preset-row::Footsteps", "wait 600", "shot equalizer", "click button.nav::Mixer", "wait 300", "shot mixer",
    "click button.nav::Devices", "wait 300", "shot devices", "click button.nav::Mic", "see section[aria-label=Pitch]", "call document.querySelector('.page').scrollTop = 1e6", "wait 300", "shot mic",
    "size 141x198", "go /?flyout&g535&media&chat&battery=72", "see .quick-mic::Mic live", "shot quick"],
  log: ["go /", "click button.nav::Settings", "click button.button::View log", "see h2.toolbar-title::Log", "shot log"],
};
