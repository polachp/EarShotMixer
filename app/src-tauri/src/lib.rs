mod agent;
mod autostart;
mod handback;
mod legacy;
mod quick;
mod setup;

use autostart::{Autostart, TaskScheduler};
use setup::{ScriptSetup, Setup};
use freeseries::headset::{Headset, Usb};
use freeseries::learned::{self, Learned};
use freeseries::engine::{AudioBackend, DeviceInfo, Engine, Plan, Status};
use freeseries::eq::Preset;
use freeseries::routing::{AppRouting, AudioApp, Icon, WindowsRouting};
use freeseries::native::Native;
use freeseries::wasapi::Wasapi;
use std::os::windows::process::CommandExt;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};
use tauri_plugin_opener::OpenerExt;

struct App {
    engine: Engine,
    autostart: Box<dyn Autostart>,
    /// The MCP endpoint, while the user has agent access switched on.
    agent: std::sync::Mutex<Option<agent::Server>>,
}

/// A development build runs next to the installed app, so it listens next door.
const AGENT_PORT: u16 = if cfg!(debug_assertions) { 47631 } else { 47630 };
/// Long enough for a tool that listens to the audio for a while.
const AGENT_PATIENCE: std::time::Duration = std::time::Duration::from_secs(30);

/// Carries an agent's messages to the UI, where the tools live, and the answers back.
#[derive(Default)]
struct UiBridge {
    app: std::sync::OnceLock<tauri::AppHandle>,
    waiting: std::sync::Mutex<std::collections::HashMap<u64, std::sync::mpsc::Sender<Option<String>>>>,
    next: std::sync::atomic::AtomicU64,
}

#[derive(Clone, serde::Serialize)]
struct AgentRequest {
    id: u64,
    message: String,
}

impl agent::Handler for UiBridge {
    fn handle(&self, message: String) -> agent::Reply {
        let Some(app) = self.app.get() else { return agent::Reply::Unavailable };
        let id = self.next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let (answer, answered) = std::sync::mpsc::channel();
        self.waiting.lock().unwrap().insert(id, answer);
        let sent = app.emit("agent-request", AgentRequest { id, message });
        let reply = sent.ok().and_then(|_| answered.recv_timeout(AGENT_PATIENCE).ok());
        self.waiting.lock().unwrap().remove(&id);
        match reply {
            Some(Some(json)) => agent::Reply::Json(json),
            Some(None) => agent::Reply::Accepted,
            None => agent::Reply::Unavailable,
        }
    }
}

/// The UI's answer to an "agent-request". No message: it was a notification.
#[tauri::command]
fn agent_reply(bridge: State<std::sync::Arc<UiBridge>>, id: u64, message: Option<String>) {
    if let Some(answer) = bridge.waiting.lock().unwrap().remove(&id) {
        let _ = answer.send(message);
    }
}

/// Opens or closes the MCP endpoint. Returns its URL while open.
#[tauri::command]
fn set_agent(app: State<App>, bridge: State<std::sync::Arc<UiBridge>>, enabled: bool, token: String) -> Result<Option<String>, String> {
    let mut server = app.agent.lock().unwrap();
    *server = None; // frees the port before it is taken again
    if !enabled {
        return Ok(None);
    }
    if token.len() < 16 {
        return Err("agent access needs a token".into());
    }
    let started = agent::Server::start(AGENT_PORT, token, bridge.inner().clone()).map_err(|e| format!("Couldn't open port {AGENT_PORT} for agents: {e}"))?;
    log::info!("agent access on at {}", started.url());
    let url = started.url();
    *server = Some(started);
    Ok(Some(url))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    status: Status,
    bypass: bool,
}

#[tauri::command(async)] // off the UI thread: listing activates every endpoint, which blocks while a USB device drops off
fn list_outputs() -> Result<Vec<DeviceInfo>, String> {
    Native.outputs()
}

#[tauri::command]
fn snapshot(app: State<App>) -> Snapshot {
    Snapshot {
        status: app.engine.status(),
        bypass: app.engine.dsp.bypassed(),
    }
}

/// The virtual device plus the user's outputs in order of preference. `None` stops audio.
#[tauri::command]
fn set_plan(app: State<App>, plan: Option<Plan>) {
    app.engine.set_plan(plan);
}

/// Live EQ edit for whichever output is playing.
#[tauri::command]
fn set_preset(app: State<App>, preset: Preset) {
    app.engine.set_preset(preset);
}

#[tauri::command]
fn set_bypass(app: State<App>, bypass: bool) {
    app.engine.dsp.set_bypass(bypass);
}

/// Turns the analyser tap on while the equalizer is on screen.
#[tauri::command]
fn set_analysing(app: State<App>, on: bool) {
    app.engine.dsp.set_analysing(on);
}

/// dBFS per log-spaced band (20 Hz to 20 kHz) of what is playing right now.
#[tauri::command]
fn spectrum(app: State<App>, bands: usize) -> Option<Vec<f32>> {
    app.engine.dsp.spectrum(bands.clamp(8, 256))
}

/// The ear test's signal in place of everything that plays; `None` puts the audio back.
#[tauri::command]
fn set_probe(app: State<App>, tone: Option<freeseries::probe::Tone>) {
    app.engine.dsp.set_probe(tone);
}

/// The same for one channel, before its own EQ or after it (before its volume).
#[tauri::command]
fn channel_spectrum(app: State<App>, channel: String, after_eq: bool, bands: usize) -> Option<Vec<f32>> {
    app.engine.dsp.channel_spectrum(&channel, after_eq, bands.clamp(8, 256))
}

/// Parses AutoEq / Equalizer APO `ParametricEQ.txt` text into a preset for the editor, with the filters it had to skip.
#[tauri::command]
fn parse_preset(text: String) -> freeseries::eq::Import {
    freeseries::eq::import(&text)
}

/// The output Windows plays to by default, so setup can tell when the virtual device has taken over.
#[tauri::command]
fn default_output() -> Option<String> {
    Wasapi.default_output_id()
}

/// Points Windows at the virtual device, right after setup installed it. The output it had is remembered for `quit` and the watchdog.
#[tauri::command(async)]
fn make_default(app: tauri::AppHandle) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Err("a development build leaves the Windows default alone".into()); // it has no hand-back either
    }
    let ours = virtual_devices();
    let main = main_virtual_device(&ours).ok_or("the EarShotMixer audio device isn't installed")?;
    handback(&app)?
        .claim(&main, &ours.into_iter().map(|d| d.id).collect::<Vec<_>>())
        .inspect_err(|e| log::warn!("couldn't make EarShotMixer the Windows default: {e}"))
}

/// Installs the virtual audio device. Shows a UAC prompt; blocks until setup is done.
#[tauri::command(async)]
fn install_device(app: tauri::AppHandle, setup: State<Box<dyn Setup>>) -> Result<Vec<String>, String> {
    // Before the install: Windows may move its default to a new device by itself.
    handback(&app)?.remember(&virtual_devices().into_iter().map(|d| d.id).collect::<Vec<_>>());
    setup.install_device()
}

/// Names the virtual device's endpoint "EarShotMixer". No prompt.
#[tauri::command(async)]
fn name_device(setup: State<Box<dyn Setup>>) -> Result<Vec<String>, String> {
    setup.name_device()
}

/// Installs the virtual device behind one more channel, "media" or "chat". Shows a UAC prompt.
#[tauri::command(async)]
fn add_channel_device(setup: State<Box<dyn Setup>>, channel: String) -> Result<Vec<String>, String> {
    setup.add_channel_device(&channel)
}

/// The apps that are playing, or ready to play, audio.
#[tauri::command(async)]
fn audio_apps(routing: State<Box<dyn AppRouting>>) -> Result<Vec<AudioApp>, String> {
    routing.apps()
}

/// The icon Windows shows for an executable, as raw RGBA for a canvas.
#[tauri::command(async)]
fn app_icon(routing: State<Box<dyn AppRouting>>, path: String) -> Option<Icon> {
    routing.icon(&path)
}

/// What the headset says about itself: switched on, battery, mic mute, dial. Changes also arrive as "headset" events.
#[tauri::command]
fn headset_state(headset: State<Headset>) -> freeseries::headset::State {
    headset.state()
}

/// What the plugged-in headset can do, so Settings can build itself from it.
#[tauri::command]
fn headset_features(headset: State<Headset>) -> Option<freeseries::headset::Features> {
    headset.features()
}

#[tauri::command]
fn headset_set(headset: State<Headset>, key: String, value: u8) -> Result<(), String> {
    headset.set(&key, value)
}

/// A frame for the headset's display: one bit per pixel, row by row, most significant bit first.
#[tauri::command]
fn display_draw(headset: State<Headset>, bits: Vec<u8>) -> Result<(), String> {
    let pixels: Vec<bool> = bits.iter().flat_map(|byte| (0..8).map(move |i| byte & (0x80 >> i) != 0)).collect();
    headset.draw(&pixels)
}

/// One Windows notification. The UI knows when: a headset's battery is low.
#[tauri::command]
fn notify(app: tauri::AppHandle, title: String, text: String) -> Result<(), String> {
    use tauri_plugin_notification::NotificationExt;
    app.notification().builder().title(title).body(text).show().map_err(|e| e.to_string())
}

/// Seconds since the keyboard or mouse was last touched.
#[tauri::command]
fn idle_seconds() -> u64 {
    freeseries::idle::idle_for().as_secs()
}

#[tauri::command]
fn display_release(headset: State<Headset>) -> Result<(), String> {
    headset.release_display()
}

/// Have the headset's ChatMix dial report to us (it then drives the Mixer's balance).
#[tauri::command]
fn set_dial(headset: State<Headset>, enabled: bool) {
    headset.set_dial(enabled);
}

/// The guided check of a headset we have no table for, while it runs. It only listens.
#[derive(Default)]
struct Check(std::sync::Mutex<Option<learned::Check>>);

impl Check {
    fn with<T>(&self, use_it: impl FnOnce(&learned::Check) -> T) -> Result<T, String> {
        self.0.lock().unwrap().as_ref().map(use_it).ok_or_else(|| "no check is running".into())
    }
}

/// Part of the output's name of every headset with a table, plugged in or not: a rule for one of these is never followed.
#[tauri::command]
fn check_plugins() -> Vec<&'static str> {
    freeseries::headsets::ALL.iter().map(|m| m.output_name).collect()
}

/// `output` and `mic` are device ids, `name` what the names of both contain.
#[tauri::command]
fn check_start(check: State<Check>, output: String, name: String, mic: Option<String>) {
    *check.0.lock().unwrap() = Some(learned::Check::start(&output, &name, mic.as_deref()));
}

#[tauri::command]
fn check_step(check: State<Check>, id: String) -> Result<(), String> {
    check.with(|c| c.step(&id))
}

#[tauri::command]
fn check_pressed(check: State<Check>) -> Result<(), String> {
    check.with(learned::Check::pressed)
}

/// What the step that runs has seen so far.
#[tauri::command]
fn check_live(check: State<Check>) -> Result<Vec<learned::Event>, String> {
    check.with(learned::Check::live)
}

/// Ends the check and says what it found.
#[tauri::command(async)] // off the UI thread: a chatty receiver takes a moment to go through
fn check_finish(check: State<Check>) -> Result<learned::Findings, String> {
    let done = check.0.lock().unwrap().take().ok_or("no check is running")?;
    Ok(done.findings())
}

/// Ends the check without a result.
#[tauri::command]
fn check_stop(check: State<Check>) {
    check.0.lock().unwrap().take();
}

/// The headsets a check learned to read. Changes in what they say arrive as "learned" events.
#[tauri::command]
fn set_learned(learned: State<Learned>, rules: Vec<learned::Rule>) -> Vec<learned::Heard> {
    learned.set_rules(rules, || learned::Usb);
    learned.heard()
}

/// An empty issue in the browser. What goes into it is up to the person: nothing is passed along.
#[tauri::command]
fn open_new_issue(app: tauri::AppHandle) -> Result<(), String> {
    app.opener().open_url("https://github.com/polachp/EarShotMixer/issues/new", None::<&str>).map_err(|e| e.to_string())
}

/// The newest release in the browser. A fixed address: nothing GitHub answered goes into it.
#[tauri::command]
fn open_release(app: tauri::AppHandle) -> Result<(), String> {
    app.opener().open_url("https://github.com/polachp/EarShotMixer/releases/latest", None::<&str>).map_err(|e| e.to_string())
}

/// Peak level per channel (and "out" for the mix) since the last call, linear, 1.0 = full scale.
#[tauri::command]
fn levels(app: State<App>) -> std::collections::HashMap<String, f32> {
    app.engine.dsp.levels()
}

/// The most a channel's compressor turned it down by since the last call, in dB.
#[tauri::command]
fn channel_reduction(app: State<App>, channel: String) -> f32 {
    app.engine.dsp.channel(&channel).reduction.take()
}

/// Pins an app to a device, or with no device lets it follow the Windows default again.
#[tauri::command(async)]
fn assign_app(routing: State<Box<dyn AppRouting>>, pid: u32, device: Option<String>) -> Result<(), String> {
    routing.assign(pid, device.as_deref())
}

#[tauri::command]
fn open_sound_settings(app: tauri::AppHandle) -> Result<(), String> {
    app.opener().open_url("ms-settings:sound", None::<&str>).map_err(|e| e.to_string())
}

/// What each registered global shortcut does, by the shortcut's id. The keys are the UI's (`hotkeys.ts`).
#[derive(Default)]
struct Hotkeys(std::sync::Mutex<std::collections::HashMap<u32, String>>);

/// Replaces the global shortcuts, (action, "Ctrl+Shift+F9") each. Returns the keys that couldn't be taken,
/// usually because another program already owns them: that must never stop the app from starting.
#[tauri::command]
fn set_hotkeys(app: tauri::AppHandle, hotkeys: State<Hotkeys>, keys: Vec<(String, String)>) -> Vec<String> {
    let shortcuts = app.global_shortcut();
    let _ = shortcuts.unregister_all();
    let mut actions = hotkeys.0.lock().unwrap();
    actions.clear();
    let mut refused = Vec::new();
    for (action, label) in keys {
        let taken = label.parse::<Shortcut>().map_err(|e| e.to_string()).and_then(|s| shortcuts.register(s).map(|_| s).map_err(|e| e.to_string()));
        match taken {
            Ok(shortcut) => {
                actions.insert(shortcut.id(), action);
            }
            Err(e) => {
                log::warn!("shortcut {label} is not available: {e}");
                refused.push(label);
            }
        }
    }
    refused
}

#[derive(serde::Serialize)]
struct About {
    version: &'static str,
    commit: &'static str,
    /// A development build: runs next to the installed app and never starts audio by itself.
    dev: bool,
}

#[tauri::command]
fn about() -> About {
    About { version: env!("CARGO_PKG_VERSION"), commit: env!("FREESERIES_COMMIT"), dev: cfg!(debug_assertions) }
}

/// Where the log files live, for attaching to bug reports.
#[tauri::command]
fn open_log_folder(app: tauri::AppHandle) -> Result<(), String> {
    let dir = app.path().app_log_dir().map_err(|e| e.to_string())?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// Writes the settings export to Downloads and returns the name it got. The webview's own download can't tell that name.
#[tauri::command(async)]
fn save_export(app: tauri::AppHandle, name: String, text: String) -> Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    save_new(&dir, &name, &text).map_err(|e| e.to_string())
}

/// Never writes over a file: a taken name gets " (1)", like a browser's download.
fn save_new(dir: &std::path::Path, name: &str, text: &str) -> std::io::Result<String> {
    use std::io::{Error, ErrorKind, Write};
    let path = std::path::Path::new(name);
    let (Some(stem), Some(ext), true) = (path.file_stem(), path.extension(), path.file_name() == Some(path.as_os_str())) else {
        return Err(Error::new(ErrorKind::InvalidInput, "not a file name"));
    };
    let (stem, ext) = (stem.to_string_lossy(), ext.to_string_lossy());
    let mut name = name.to_string();
    for n in 1.. {
        match std::fs::File::create_new(dir.join(&name)) {
            Ok(mut file) => {
                if let Err(e) = file.write_all(text.as_bytes()) {
                    drop(file);
                    let _ = std::fs::remove_file(dir.join(&name)); // half an export must not look like a copy
                    return Err(e);
                }
                break;
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => name = format!("{stem} ({n}).{ext}"),
            Err(e) => return Err(e),
        }
    }
    Ok(name)
}

#[tauri::command]
fn open_downloads(app: tauri::AppHandle) -> Result<(), String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// The microphone path: the route the user set, the live session, and what went wrong last. A
/// session that dies, or a mic that is not there yet, is tried again every two seconds.
#[derive(Default)]
struct Mic(std::sync::Arc<MicShared>);

#[derive(Default)]
struct MicShared {
    settings: std::sync::Arc<freeseries::mic::Settings>,
    /// Cleared by the session itself when it dies: that thread must not take the lock below, the
    /// lock holder may be joining it.
    alive: std::sync::atomic::AtomicBool,
    state: std::sync::Mutex<MicState>,
}

#[derive(Default)]
struct MicState {
    /// (microphone, cable input, output to hear yourself on), while the user has the mic switched on.
    route: Option<(String, String, Option<String>)>,
    session: Option<freeseries::mic::Session>,
    error: Option<String>,
    /// Bumped by every set_mic, so that a retry from before it gives up.
    generation: u64,
}

#[derive(serde::Serialize)]
struct MicSnapshot {
    running: bool,
    error: Option<String>,
}

const MIC_RETRY: std::time::Duration = std::time::Duration::from_secs(2);

/// Opens the mic path for the stored route, or closes it when there is none.
fn mic_apply(mic: &std::sync::Arc<MicShared>, generation: u64) {
    use std::sync::atomic::Ordering::Relaxed;
    let mut s = mic.state.lock().unwrap();
    if s.generation != generation {
        return;
    }
    s.session = None; // joins the old thread
    let Some((from, into, monitor)) = s.route.clone() else {
        s.error = None;
        return;
    };
    let retry = {
        let mic = mic.clone();
        move || {
            mic.alive.store(false, Relaxed);
            let mic = mic.clone();
            std::thread::spawn(move || {
                std::thread::sleep(MIC_RETRY);
                mic_apply(&mic, generation);
            });
        }
    };
    match freeseries::mic::start(&from, &into, monitor.as_deref(), mic.settings.clone(), Box::new(retry.clone())) {
        Ok(session) => {
            s.session = Some(session);
            s.error = None;
            mic.alive.store(true, Relaxed);
        }
        Err(e) => {
            // AUDCLNT_E_DEVICE_INVALIDATED, "element not found": the device under its saved id is gone.
            let e = if e.contains("0x88890004") || e.contains("0x80070490") { format!("the microphone isn't plugged in ({e})") } else { e };
            if s.error.as_ref() != Some(&e) {
                log::warn!("mic: {e} (tried again every {} s, said once)", MIC_RETRY.as_secs());
            }
            s.error = Some(e);
            retry();
        }
    }
}

#[tauri::command(async)]
fn list_mics() -> Result<Vec<DeviceInfo>, String> {
    freeseries::mic::mics()
}

/// `from` a microphone and `into` the cable's input start the mic path; either missing stops it.
/// `monitor` is an output to also play the voice on ("hear yourself").
#[tauri::command(async)]
fn set_mic(mic: State<Mic>, from: Option<String>, into: Option<String>, monitor: Option<String>) {
    let generation = {
        let mut s = mic.0.state.lock().unwrap();
        s.route = from.zip(into).map(|(from, into)| (from, into, monitor));
        s.generation += 1;
        s.generation
    };
    mic_apply(&mic.0, generation);
}

/// How much background noise is removed: 0 none, 1 all RNNoise can.
#[tauri::command]
fn set_mic_strength(mic: State<Mic>, strength: f32) {
    mic.0.settings.set_strength(strength);
}

/// The mic's volume, -12 to +12 dB.
#[tauri::command]
fn set_mic_volume(mic: State<Mic>, db: f32) {
    mic.0.settings.set_volume_db(db);
}

/// Presets play without their headroom cut; a limiter keeps the peaks in.
#[tauri::command]
fn set_loud(app: State<App>, loud: bool) {
    app.engine.dsp.set_loud(loud);
}

/// The volume of the whole mix, linear, 0 (muted) to 1. Windows' own volume is left alone.
#[tauri::command]
fn set_output_volume(app: State<App>, volume: f32) {
    app.engine.dsp.set_volume(volume);
}

#[tauri::command]
fn set_mic_eq(mic: State<Mic>, preset: Preset) {
    mic.0.settings.eq.set(preset);
}

#[tauri::command]
fn set_mic_pitch(mic: State<Mic>, pitch: freeseries::effects::PitchSettings) {
    mic.0.settings.pitch.set(pitch);
}

#[tauri::command]
fn set_mic_compressor(mic: State<Mic>, compressor: freeseries::effects::CompressorSettings) {
    mic.0.settings.compressor.set(compressor);
}

/// The most the compressor turned the voice down by since the last call, in dB.
#[tauri::command]
fn mic_reduction(mic: State<Mic>) -> f32 {
    mic.0.settings.reduction.take()
}

/// Turns the mic's analyser on while an agent listens.
#[tauri::command]
fn set_mic_analysing(mic: State<Mic>, on: bool) {
    mic.0.settings.set_analysing(on);
}

/// dBFS per log-spaced band of the voice as it leaves, or null while the analyser is off.
#[tauri::command]
fn mic_spectrum(mic: State<Mic>, bands: usize) -> Option<Vec<f32>> {
    mic.0.settings.spectrum(bands.clamp(8, 256))
}

#[tauri::command]
fn mic_snapshot(mic: State<Mic>) -> MicSnapshot {
    let s = mic.0.state.lock().unwrap();
    MicSnapshot { running: s.session.is_some() && mic.0.alive.load(std::sync::atomic::Ordering::Relaxed), error: s.error.clone() }
}

/// Peak of the cleaned-up voice before the limiter since the last call, linear, 1.0 = full scale.
#[tauri::command]
fn mic_level(mic: State<Mic>) -> f32 {
    mic.0.settings.meter.take()
}

/// Peak of the voice at the compressor's input since the last call, linear, measured whether or not it is on.
#[tauri::command]
fn mic_input_level(mic: State<Mic>) -> f32 {
    mic.0.settings.input.take()
}

/// VB-CABLE's home: the virtual microphone comes from there.
#[tauri::command]
fn open_cable_site(app: tauri::AppHandle) -> Result<(), String> {
    app.opener().open_url("https://vb-audio.com/Cable/", None::<&str>).map_err(|e| e.to_string())
}

/// Passed by the start-with-Windows entry so a boot launch stays in the tray.
const MINIMIZED: &str = "--minimized";
/// The logon task behind "Start with Windows" (windows/hooks.nsh deletes it on uninstall). FreeSeries's was "freeseries".
const TASK: &str = "EarShotMixer";
const OLD_TASK: &str = "freeseries";

fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        set_shown(&window, true);
        let _ = window.set_focus();
    }
}

fn hide_main(app: &tauri::AppHandle) {
    let _ = app.emit("window-hidden", ()); // the UI stops things only worth doing while you look, like "Test mic"
    if let Some(window) = app.get_webview_window("main") {
        set_shown(&window, false);
    }
}

fn hide_flyout(app: &tauri::AppHandle) {
    if let Some(flyout) = app.get_webview_window(quick::FLYOUT) {
        set_shown(&flyout, false);
    }
}

/// Hiding the window leaves the WebView2 marked visible, so animation frames keep firing and
/// the GPU process keeps compositing a window nobody can see: measured at about 12% of one
/// core with the app in the tray, against 1.4% once the webview goes too. Scripts keep
/// running, but Chromium slows a hidden page's timers to one a minute, and the UI places apps
/// and looks for lost devices on timers. `IntensiveWakeUpThrottling` is switched off in
/// `additionalBrowserArgs` for that; those args replace wry's defaults, so they repeat them.
fn set_shown(window: &tauri::WebviewWindow, shown: bool) {
    let webview: &tauri::Webview<_> = window.as_ref();
    let _ = if shown { webview.show().and(window.show()) } else { window.hide().and(webview.hide()) };
}

#[tauri::command]
fn starts_with_windows(app: State<App>) -> Result<bool, String> {
    app.autostart.is_enabled()
}

#[tauri::command]
fn set_starts_with_windows(app: State<App>, enabled: bool) -> Result<(), String> {
    // A dev build would register target\debug\...exe, which needs the Vite server and breaks at boot.
    if cfg!(debug_assertions) {
        return Err("Start with Windows only works in the installed app, not in a development build.".into());
    }
    app.autostart.set_enabled(enabled)?;
    // 0.1.0 registered a Run-key entry instead; left behind it would launch a second time, late.
    let _ = std::process::Command::new("reg.exe")
        .args(["delete", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "freeseries", "/f"])
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .output();
    Ok(())
}

/// Our virtual devices: every endpoint of the FxSound driver.
fn virtual_devices() -> Vec<DeviceInfo> {
    Wasapi.outputs().unwrap_or_default().into_iter().filter(|d| d.name.to_lowercase().contains("fxsound")).collect()
}

/// The playback ends of VB-CABLE: what goes in there comes out as a microphone, not as sound.
fn cables() -> Vec<String> {
    Wasapi.outputs().unwrap_or_default().into_iter().filter(|d| d.name.to_lowercase().contains("vb-audio virtual cable")).map(|d| d.id).collect()
}

/// The one Windows should play into: setup names it plain "EarShotMixer", the channels "EarShotMixer Media" and so on.
fn main_virtual_device(ours: &[DeviceInfo]) -> Option<String> {
    ours.iter().find(|d| ["earshotmixer (", "freeseries ("].iter().any(|n| d.name.to_lowercase().starts_with(n))).or(ours.first()).map(|d| d.id.clone())
}

type WindowsHandback = handback::Handback<freeseries::default_output::WindowsDefaults, handback::FileStore>;

fn handback(app: &tauri::AppHandle) -> Result<WindowsHandback, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(WindowsHandback { defaults: freeseries::default_output::WindowsDefaults, store: handback::FileStore(dir.join(HANDBACK_FILE)) })
}

/// How long a failure may last before it is more than a hiccup: the default is handed back, the
/// tray says so, and Windows shows one notification.
const HICCUP: std::time::Duration = std::time::Duration::from_secs(10);

/// One thing that can fail (the output, the mic), followed over time. Failures were found by friends
/// in Discord calls or in the log (2026-11-20: the mic retried a missing headset 1411 times in 47
/// minutes, and the app said nothing).
#[derive(Default)]
struct Failing {
    since: Option<std::time::Instant>,
    told: bool,
}

impl Failing {
    /// Takes what is wrong now, if anything. Returns it once it has lasted `HICCUP`, and whether this
    /// is the moment to tell the user (once per failure).
    fn update(&mut self, problem: Option<String>, now: std::time::Instant) -> (Option<String>, bool) {
        let Some(problem) = problem else {
            *self = Failing::default();
            return (None, false);
        };
        if now.duration_since(*self.since.get_or_insert(now)) < HICCUP {
            return (None, false);
        }
        let tell = !self.told;
        self.told = true;
        (Some(problem), tell)
    }
}

/// Keeps the Windows default where the engine is: ours while it plays, the real output when it
/// doesn't, or when it has been reconnecting for longer than a hiccup. Apps pinned to a channel are
/// handed back with it (the UI puts them back once audio runs). And says what is wrong, in the
/// tray's tooltip and once as a Windows notification.
/// A development build leaves the default and the apps alone: they belong to the installed app.
fn follow_engine(app: tauri::AppHandle, state_file: std::path::PathBuf) {
    let installed = !cfg!(debug_assertions);
    // Outlives us, so it can act when we can't: a crash, End task.
    if installed {
        if let Ok(exe) = std::env::current_exe() {
            let spawned = std::process::Command::new(exe).arg(handback::WATCHDOG).arg(std::process::id().to_string()).arg(&state_file).creation_flags(0x0800_0000).spawn(); // CREATE_NO_WINDOW
            if let Err(e) = spawned {
                log::warn!("no watchdog: a crash would leave Windows playing into nothing ({e})");
            }
        }
    }
    std::thread::spawn(move || {
        use tauri_plugin_notification::NotificationExt;
        let handback = WindowsHandback { defaults: freeseries::default_output::WindowsDefaults, store: handback::FileStore(state_file) };
        let mut playing_on: Option<String> = None;
        let (mut output, mut mic) = (Failing::default(), Failing::default());
        let mut tooltip = String::new();
        loop {
            let now = std::time::Instant::now();
            let status = app.state::<App>().engine.status();
            let (output_problem, tell_output) = output.update(match &status { Status::Reconnecting { error } => Some(format!("No sound: {error}")), _ => None }, now);
            let mic_error = app.state::<Mic>().0.state.lock().unwrap().error.clone(); // set only while the mic is on
            let (mic_problem, tell_mic) = mic.update(mic_error.map(|e| format!("Mic off: {e}")), now);

            let target = match &status {
                Status::Running { output } => Some(output.clone()),
                Status::Stopped => None,
                Status::Reconnecting { .. } if output_problem.is_some() => None,
                Status::Reconnecting { .. } => playing_on.clone(), // a hiccup, not an absence
            };
            if installed && target != playing_on {
                let ours = virtual_devices();
                match &target {
                    Some(output) => {
                        handback.running(output, main_virtual_device(&ours).as_deref());
                        if freeseries::default_output::calls_off_cable(&handback.defaults, &cables()) {
                            log::info!("the Windows device for calls was the mic cable: calls play where everything else does now");
                        }
                    }
                    None => {
                        release_apps(app.state::<Box<dyn AppRouting>>().inner().as_ref());
                        handback.away(&ours.into_iter().map(|d| d.id).collect::<Vec<_>>());
                    }
                }
            }
            playing_on = target;

            for (problem, tell) in [(&output_problem, tell_output), (&mic_problem, tell_mic)] {
                if let (true, Some(problem)) = (tell, problem) {
                    log::warn!("telling the user: {problem}");
                    let _ = app.notification().builder().title("EarShotMixer").body(problem.as_str()).show();
                }
            }
            let problems: Vec<String> = [output_problem, mic_problem].into_iter().flatten().collect();
            let text = std::iter::once(app.package_info().name.clone()).chain(problems.iter().cloned()).collect::<Vec<_>>().join("
");
            if text != tooltip {
                if let Some(tray) = app.tray_by_id(TRAY) {
                    let _ = tray.set_tooltip(Some(&text));
                }
                tooltip = text;
            }
            quick::keep_on_screen(&app);
            std::thread::sleep(std::time::Duration::from_secs(1));
        }
    });
}

/// `--watchdog <pid> <state file>`: waits for the app to be gone, then makes sure Windows isn't left playing into our device.
fn watchdog(pid: &str, state_file: &str) {
    freeseries::default_output::wait_for_exit(pid.parse().unwrap_or(0));
    let ours: Vec<String> = virtual_devices().into_iter().map(|d| d.id).collect();
    WindowsHandback { defaults: freeseries::default_output::WindowsDefaults, store: handback::FileStore(state_file.into()) }.away(&ours);
    release_apps(&WindowsRouting);
}

/// Quitting takes the engine away, and with it everything that listens to the virtual devices. Apps
/// the Mixer moved onto a channel are pinned there by Windows, so they would stay silent even after
/// the user points Windows back at their headphones. They are handed back first; the UI remembers
/// where they belong and puts them back when EarShotMixer runs again. The same goes for Stop, an
/// engine that stays down, and a crash (the watchdog).
fn release_apps(routing: &dyn AppRouting) {
    let ours: Vec<String> = virtual_devices().into_iter().map(|d| d.id).collect();
    match freeseries::routing::release(routing, &ours) {
        Ok(released) if !released.is_empty() => log::info!("audio stopped: handed back to the Windows default: {}", released.join(", ")),
        Ok(_) => {}
        Err(e) => log::warn!("audio stopped: couldn't hand apps back to the Windows default: {e}"),
    }
}

const TRAY: &str = "main";

/// Ends the app. The tray icon has no menu, so this is behind a button in Settings.
#[tauri::command]
fn quit(app: tauri::AppHandle) {
    release_apps(app.state::<Box<dyn AppRouting>>().inner().as_ref());
    if !cfg!(debug_assertions) {
        if let Ok(handback) = handback(&app) {
            let ours: Vec<String> = virtual_devices().into_iter().map(|d| d.id).collect();
            handback.away(&ours);
        }
    }
    app.state::<Headset>().stop(); // gives the dial back to the hardware
    app.exit(0);
}

fn tray(app: &tauri::App) -> tauri::Result<()> {
    let name = app.config().product_name.clone().unwrap_or_else(|| "EarShotMixer".into());
    let mut tray = TrayIconBuilder::with_id(TRAY)
        .tooltip(&name)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button, button_state: MouseButtonState::Up, .. } = event {
                match button {
                    MouseButton::Left => show_main(tray.app_handle()),
                    MouseButton::Right => quick::tray_clicked(tray.app_handle()),
                    _ => {}
                }
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
const HANDBACK_FILE: &str = "handback.json";

pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    if let [_, flag, pid, state_file] = args.as_slice() {
        if flag == handback::WATCHDOG {
            return watchdog(pid, state_file);
        }
    }
    // The headset watcher starts before the app exists (the engine needs it to know which outputs
    // are switched on), so its events wait for the handle.
    let events: std::sync::Arc<std::sync::OnceLock<tauri::AppHandle>> = Default::default();
    let to_ui = events.clone();
    let context = tauri::generate_context!();
    // Before the window exists: the webview reads the settings when it starts.
    let new_id = context.config().identifier.clone();
    let taken_over = match (std::env::var_os("LOCALAPPDATA"), std::env::var_os("APPDATA")) {
        (Some(local), Some(roaming)) => legacy::take_over(local.as_ref(), roaming.as_ref(), &legacy::old_identifier(&new_id), &new_id, HANDBACK_FILE),
        _ => Vec::new(),
    };
    let headset = Headset::start(Usb, &freeseries::headsets::ALL, move |state| {
        if let Some(app) = to_ui.get() {
            let _ = app.emit("headset", state);
        }
    });
    let to_ui = events.clone();
    let learned = Learned::new(move || {
        if let Some(app) = to_ui.get() {
            let _ = app.emit("learned", app.state::<Learned>().heard());
        }
    });
    tauri::Builder::default()
        // Must be first. A second copy would run a second engine and double the audio.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // A refused boot launch must not pop the window open.
            if !args.iter().any(|a| a == MINIMIZED) {
                show_main(app);
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            // No shortcuts yet: the UI switches them on (set_hotkeys) once it knows the user's setting.
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        let action = app.state::<Hotkeys>().0.lock().unwrap().get(&shortcut.id()).cloned();
                        if let Some(action) = action {
                            let _ = app.emit("hotkey", action);
                        }
                    }
                })
                .build(),
        )
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .timezone_strategy(TimezoneStrategy::UseLocal)
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: None }),
                    Target::new(TargetKind::Webview),
                ])
                .max_file_size(1_000_000)
                .rotation_strategy(RotationStrategy::KeepSome(3))
                .build(),
        )
        .manage(App { engine: Engine::start(Native, (headset.clone(), learned.clone())), autostart: Box::new(TaskScheduler { task: TASK, args: MINIMIZED }), agent: Default::default() })
        .manage(headset)
        .manage(learned)
        .manage(Check::default())
        .manage(Mic::default())
        .manage(Hotkeys::default())
        .invoke_handler(tauri::generate_handler![
            list_outputs,
            snapshot,
            set_plan,
            set_preset,
            set_bypass,
            set_analysing,
            spectrum,
            channel_spectrum,
            channel_reduction,
            set_probe,
            parse_preset,
            open_log_folder,
            save_export,
            open_downloads,
            starts_with_windows,
            set_starts_with_windows,
            default_output,
            make_default,
            install_device,
            name_device,
            add_channel_device,
            audio_apps,
            app_icon,
            levels,
            assign_app,
            open_sound_settings,
            about,
            set_hotkeys,
            quit,
            set_agent,
            headset_state,
            headset_features,
            headset_set,
            display_draw,
            display_release,
            idle_seconds,
            notify,
            set_dial,
            check_plugins,
            check_start,
            check_step,
            check_pressed,
            check_live,
            check_finish,
            check_stop,
            set_learned,
            open_new_issue,
            open_release,
            agent_reply,
            list_mics,
            set_mic,
            set_mic_strength,
            set_mic_volume,
            set_loud,
            set_output_volume,
            set_mic_eq,
            set_mic_pitch,
            set_mic_compressor,
            mic_reduction,
            set_mic_analysing,
            mic_spectrum,
            mic_snapshot,
            mic_level,
            mic_input_level,
            open_cable_site,
            quick::fit_quick,
            quick::open_app,
            quick::set_widget
        ])
        .setup(move |app| {
            let _ = events.set(app.handle().clone());
            for line in &taken_over {
                log::info!("from FreeSeries: {line}");
            }
            // "Start with Windows" was the "freeseries" task; it becomes ours, pointing at this exe.
            if !cfg!(debug_assertions) {
                let old = TaskScheduler { task: OLD_TASK, args: MINIMIZED };
                if old.is_enabled().unwrap_or(false) && app.state::<App>().autostart.set_enabled(true).is_ok() {
                    let _ = old.set_enabled(false);
                    log::info!("from FreeSeries: Start with Windows");
                }
            }
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            follow_engine(app.handle().clone(), data.join(HANDBACK_FILE));
            let resources = app.path().resource_dir()?.join("resources");
            let bridge = std::sync::Arc::new(UiBridge::default());
            let _ = bridge.app.set(app.handle().clone());
            app.manage(bridge);
            app.manage(Box::new(WindowsRouting) as Box<dyn AppRouting>);
            app.manage(Box::new(ScriptSetup { script: resources.join("setup.ps1"), package: resources.join("fxvad") }) as Box<dyn Setup>);
            tray(app)?;
            // The window is created hidden; a boot launch leaves it that way, webview included,
            // or it paints for the life of the app without ever being on screen.
            if std::env::args().any(|a| a == MINIMIZED) {
                hide_main(app.handle());
            } else {
                show_main(app.handle());
            }
            Ok(())
        })
        // Closing the window must not stop the audio: hide to the tray, quit only from Settings.
        // The widget stays: Settings is where it is switched off.
        .on_window_event(|window, event| match (window.label(), event) {
            (label, WindowEvent::CloseRequested { api, .. }) => {
                api.prevent_close();
                match label {
                    "main" => hide_main(window.app_handle()),
                    quick::FLYOUT => hide_flyout(window.app_handle()),
                    _ => {}
                }
            }
            (quick::FLYOUT, WindowEvent::Focused(false)) => quick::blurred(window.app_handle()),
            (quick::WIDGET, WindowEvent::Moved(to)) => quick::widget_moved(window.app_handle(), *to),
            _ => {}
        })
        .run(context)
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{Failing, HICCUP};
    use std::time::{Duration, Instant};

    #[test]
    fn a_failure_is_told_once_after_a_hiccup() {
        let (mut f, t) = (Failing::default(), Instant::now());
        let gone = || Some("gone".to_string());
        assert_eq!(f.update(gone(), t), (None, false), "a hiccup says nothing");
        assert_eq!(f.update(gone(), t + HICCUP), (gone(), true), "lasting: shown and told");
        assert_eq!(f.update(gone(), t + HICCUP * 2), (gone(), false), "told once");
        assert_eq!(f.update(None, t + HICCUP * 3), (None, false));
        assert_eq!(f.update(gone(), t + HICCUP * 3 + Duration::from_secs(1)), (None, false), "a new failure starts over");
    }

    #[test]
    fn an_export_never_writes_over_a_file() {
        let dir = std::env::temp_dir().join(format!("earshotmixer-export-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let save = |name, text| super::save_new(&dir, name, text);
        assert_eq!(save("a 1.2.json", "one").unwrap(), "a 1.2.json");
        assert_eq!(save("a 1.2.json", "two").unwrap(), "a 1.2 (1).json");
        assert_eq!(save("a 1.2.json", "three").unwrap(), "a 1.2 (2).json");
        assert_eq!(std::fs::read_to_string(dir.join("a 1.2.json")).unwrap(), "one");
        assert_eq!(std::fs::read_to_string(dir.join("a 1.2 (2).json")).unwrap(), "three");
        assert!(save("../out.json", "x").is_err(), "only into the folder");
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(save("a.json", "x").is_err(), "no folder is an error, not a loop");
    }

    /// The names the UI makes (`hotkeys.ts`), one of each kind.
    #[test]
    fn the_ui_s_shortcut_names_parse() {
        for keys in ["Ctrl+Shift+F8", "Ctrl+Alt+M", "Alt+1", "Ctrl+F24"] {
            assert!(keys.parse::<super::Shortcut>().is_ok(), "{keys}");
        }
    }
}
