# Roadmap

It began as a wishlist from the first day of real use (2026-09-20) and is now a dated log: what was built, what was measured and what is still unproven. The newest entries are at the end.

## 1. Outputs that follow you (built 2026-09-20, headset-off switch untested on hardware)

One feature, three symptoms:

- **No virtual-device picker.** freeseries only works with its own virtual endpoint, so find the FxSound device by name and hide that choice. Keep the picker as a fallback when no such device exists (VB-Cable users).
- **Per-device correction.** Each output remembers its own headphone correction. (Until 2026-09-20 it also held the sound preset; see "Where the sound lives" below.)
- **Auto-switch.** A priority list of outputs. Headset turns off -> audio moves to the monitor and its EQ; headset comes back -> audio moves back. The engine already notices a dead output (`Status::Reconnecting`); today it retries the same device forever instead of falling to the next one.

This is also the robustness story: a missing headset must never mean silent audio.

## 2. Setup wizard (built 2026-09-20, real install path untested)

`app/src-tauri/resources/setup.ps1` installs the vendored, Microsoft-signed fxvad package (one UAC prompt) and names the endpoint "freeseries". The app opens the wizard by itself when no virtual device exists, watches for the device becoming the Windows default, then hands over to Devices. Verified: the script on Windows PowerShell 5.1 (dry run and rename), the elevation command line (unit test), the whole flow against the preview's simulated fresh PC. **Not verified:** the elevated install from inside the app, because the only test machine already has the driver.

Found on the way: renaming an endpoint (`PKEY_Device_DeviceDesc`) needs **no** admin rights, so it never prompts. The "(FxSound Audio Enhancer)" suffix is the driver's interface name and stays.

Still open: uninstall. (Since 2026-12-25 setup makes the device the default itself, see the entry for issue #57.)

## 3. Editor and UI pass (first pass done 2026-09-20)

Done since: a live spectrum analyser behind the curve (`src/spectrum.rs`: a tap on the processed audio, an own radix-2 FFT run off the audio thread, 96 log bands; drawn on a canvas outside React). Its display range (-84 to -12 dBFS after a 4.5 dB/octave tilt) was tuned against synthetic data only and wants a look with real music.

The EQ editor needs love and the app reads as an open-source project. Do it as a proper design pass with the `impeccable` skill, not piecemeal.

**Done 2026-12-18: the Catalog Sleeve redesign** (picked by the user from prototypes in `.impeccable/mocks/proto/`; the system is in `DESIGN.md`). Matte black, hairlines, square corners, one hue per channel. The menus were reorganised the way Sonar does it: the sidebar is Mixer, then one page per channel (Game, Media, Chat) with its colour and current preset, then Mic, Devices, Plugins, and Settings at the bottom. The Presets page is gone: a channel's presets are a picker in its own toolbar (built in, yours, save, import, copy, Flat), and the Mixer's preset buttons open the same picker. The band editor is a table under the graph (type, frequency, gain, Q per band, preamp beside them) instead of chips and a vertical preamp fader. The analyser draws the last ~3 s as stacked hairlines. The Mic EQ now shows the outgoing voice's spectrum (`mic_spectrum`, already in the backend for the agent). Checked in the browser preview at 1040x700 (`.impeccable/review/build/`); the README screenshot still shows the old look.

The same day the strict look was softened ("The Sleeve, Softened" in `DESIGN.md`): 10 px panels, 6 px controls, sentence-case labels, rounded switches. The analyser's ~3 s of stacked history was dropped for one live line, which the user found tiring to look at.

**Done 2026-12-18: agent feedback.** An agent that tuned a headset with the user asked for six things:
- `preview_eq`, `get_preset`, and `save_preset` with bands: work out and store curves without touching the live sound.
- `get_state` shows spatial sound (Windows only says on or off, not Atmos or DTS) and what FreeSeries set on the headset. It can't read the headset's onboard EQ; the tool says so.
- `listen` takes a channel and a stage: per-channel taps before and after the channel's EQ (`ChannelDsp::tap`, both backends).
- Presets that follow the output: an optional rule per output and channel (`SavedOutput.presets`, `followOutput` in `store.ts`), set in the preset menu or with `set_device_preset`. Only a real change of output fires it; an unsaved edit is kept as "(before switching output)". The design from 2026-09-20 below stands: the sound still belongs to the channel.
- Blind A/B (`compare_presets`, `end_comparison`, and "Compare blind" in the preset menu). Loudness is pink noise through the curve, K-weighted (`loudnessDb` in `eqmath.ts`). The louder preset is turned down through the channel volume, so Loud mode, which skips negative preamps, still matches.
- Ear test (Devices, `ear_test`). `src/probe.rs` swaps the mix for noise bands before the output EQ, capped at -15 dBFS RMS. `eartest.ts` runs the staircase and compares with ISO 226:2003 at 60 phon. **Not heard on hardware yet**: the probe is unit-tested for level, gaps and fades, and the flow was clicked through in the browser preview only.

## Done 2026-09-20 (second batch)

- **Where the sound lives (changed 2026-09-20).** A sound preset belongs to a channel, a headphone correction to an output, and nothing else carries an EQ. Before, the output held a sound preset too and the Mixer let a channel name a second one: both ran in series, so a user with "PSense Game" on the channel and "PSense Media" on the output got two curves and two preamps, 10.6 dB down (found when the user reported low volume; every Windows endpoint volume measured 100% with `examples/volumes.rs`). Now the Equalizer and the Presets page work on one channel, picked with a Game / Chat / Media switch in the toolbar; the Mixer strip's picker sets the same curve and its thumbnail opens the editor on that channel. The engine is unchanged: channel presets travel in the plan (a plan with the same devices retunes the running session), the output preset is the correction alone. Saved settings migrate (`store.ts`, checked by `npm run check`): a channel's own pick wins, otherwise the main channel inherits what the first output played. The editor still draws the active output's correction as a dashed reference line, and headroom is worked out over correction plus sound. The analyser shows the whole mix, not the channel being edited. **Checked in the browser preview only.**
- **Starter sound presets** written for freeseries: Footsteps, Bass boost, Voice clarity, Late night, each with a preamp that cancels its loudest point.
- **Import / export** in Equalizer APO `ParametricEQ.txt` text: import from a file, copy the current sound to the clipboard.
- **Soft limiter** after the EQ (`eq::limit`): identity below -1 dBFS, bends towards full scale above it, no look-ahead so no latency.
- **Tray menu (2026-10-17).** Right-click the tray icon: Play on (every output, the one in use ticked), Game preset (every preset), EQ on, Mic on (when a cable and a mic are set), Audio processing, Quit. The UI owns the menu: `tray.ts` builds the list from the same state the pages show, `set_tray_menu` rebuilds the native menu whenever it changes, and a click comes back as a "tray" event with the item id, acted on through the same setters as a click in the window. Checked by `npm run check` (the list) and `cargo check`; **not yet clicked in the real app**.
- **Global hotkeys**: Ctrl+Shift+F9 / F10 previous / next Game preset (always the Game channel, whichever page is open; ignored during a blind test), Ctrl+Shift+F11 EQ on / off. Not Ctrl+Alt (that is AltGr on European layouts). A shortcut another app already owns is reported in Settings instead of failing the launch. **Untested in the real app**: the Rust side compiles, nothing has pressed the keys yet.

- **Agent access (built 2026-09-20).** An AI agent can tune the EQ with the user: an MCP endpoint (Streamable HTTP with plain JSON responses, spec 2025-11-25, no event stream) on 127.0.0.1:47630 (47631 in a dev build), off until switched on in Settings, which also hands out the `claude mcp add` command. `app/src-tauri/src/agent.rs` is only the HTTP edge, on std alone: loopback bind, a bearer token, foreign `Origin` or `Host` refused (a web page can reach 127.0.0.1; the MCP spec asks for exactly this), POST only. Every JSON-RPC message goes to the webview as an "agent-request" event and the answer comes back through `agent_reply`, because the state lives in the UI: the tools (`app/src/agent.ts`: get_state, listen, set_eq, use_preset, save_preset, search_headphones, use_headphone_correction) change it through the same setters as a click. set_eq validates and clamps like the editor, and without a preamp picks the one that puts the loudest point at 0 dB. A hand-tuned, unsaved curve is filed as "<name> (before agent)" before an agent replaces it (since 2026-12-19 every way of loading a preset does this, as "<name> (unsaved)"). Setup, routing and anything elevated are out of an agent's reach. Checked: the HTTP edge by a Rust test, the protocol and set_eq by `npm run check`, all tools against the whole app in the browser preview. **Run end to end 2026-09-21** with curl against the dev build: handshake, tool list and get_state come back with the user's real channels, 401 without the token, 403 with a web origin. Still unproven: `listen` while the window sits in the tray, where WebView2 slows timers to about one a second.

- **Upgrading without uninstalling (2026-09-21).** The installer never needed the old version removed: over an existing install it shows a page whose second option is "Do not uninstall", and it has the update mode Tauri's own updater uses. `npm run upgrade` (`app/scripts/upgrade.ps1`) builds and runs it with `/P /UPDATE /NS /R`: no pages, settings and shortcuts stay, the app restarts. Flags read out of the generated `installer.nsi`; **the script has not been run**. It closes every `freeseries-app.exe`, a dev build included. Version 0.3.0 from here on, so an upgrade is an upgrade and not a same-version reinstall. An in-app updater (`tauri-plugin-updater`) is the next step and waits on two things that are the owner's: a public place for releases (there is no git remote yet) and a signing key only they hold.

- **Headset modules (2026-09-21).** Per-headset hardware support is a table, one file per headset, community-maintained except the Arctis Nova Pro Wireless (the only one we own). Replaces `arctis.rs`. The ChatMix dial drives the Game / Media balance; battery and mic mute show on the output strip. Details, the protocol and how to add a headset: `docs/headsets.md`. Microphone processing research and the route to try first (VB-CABLE as the virtual mic, our own capture APO as the fallback): `docs/mic.md`. Later, on the same kind of seam: clip capture with one track per channel (the engine already has every channel separately).

- **The cushion follows the load (2026-11-02).** A week of log checks showed 5-10 audible dropouts a day while gaming, each one capture packet 10-30 ms late, more than the 12 ms cushion, and one 120 ms HDMI stall nothing reasonable covers. `Cushion` (wasapi.rs): a second in which playback ran dry deepens the cushion by 10 ms, up to 32 ms; every quiet minute takes 10 ms back off. `Feed::mix_into` now returns the dry count, and the feed builds the deeper cushion the way it rebuilds a used-up one. The cost is 10-20 ms of latency only while the PC is loaded. Tested with the rig; not yet run on the PC.
- **Devices page: monitors that change id, a headset that is off (2026-10-26).** The user's HDMI monitor came back from every restart as a new endpoint (five different ids for it in the log), so its saved entry went red and a second "Odyssey" sat under Add. `adoptRenamed` (devices.ts, checked by `npm run check`) moves a saved entry whose id is gone onto the listed device of the same name, correction kept, as long as that device isn't saved already. And the dot was green for the Arctis while the headset was off, because its base station keeps the endpoint listed; the engine already knew (it had moved to the monitor). The Devices page now gets the headset's model while it reports itself off and shows that output red, the same rule as the engine's `Presence`.
- **Devices page slimmed (2026-10-17).** The user: too much text, no way to see which outputs are there, the correction confusing. Each output row now carries a dot, green when Windows lists the device and red when it doesn't (the one playing glows and says so), and only the controls that act on it: Play here / Unpin, reorder, remove. The two long hints are one sentence each. The correction left the rows for its own section under the list, for the output in use (the one playing, else the one that would play): name, the correction or None, Remove, Find yours / Change opening the AutoEq search in place. The Mixer's output strip still opens that section. Checked in the browser preview with a playing, an online and an offline output.
- **Where the correction lives in the UI (2026-09-28).** The user picked an AutoEq correction on the Presets page and could not find it in the Mixer: two kinds of preset on one page, and the Mixer showed the correction as one small line on the output strip while every channel strip had a picker for its sound. Now a correction is chosen on the Devices page, on the output it belongs to (a "No correction" / name link on each output row opens the AutoEq search under the list, titled with the output); the Presets page holds sounds only and says where corrections live; the Mixer's output strip draws the correction curve the way channel strips draw their sound, with the name under it, and clicking it opens Devices on that output. Checked in the browser preview.

Still to do from the same list: switch the sound preset when a game launches (needs foreground-process watching and a rules UI), the `IAudioClient3` backend, README / updater / code signing for a public release.

## 4. Sonar preset import

Let Sonar users bring their configs. Format is **unresearched**: find where GG stores Sonar configs on disk and what a shared community-config link contains, then map its filters onto our bands.

## 5. Game / Media / Chat channels, mic EQ

Measured 2026-09-20 with `examples/process_probe.rs` (child process plays tones, parent captures its process-tree loopback and the endpoint loopback at once):

- Windows' per-process loopback returns the app's **raw stream**: a stereo tone comes back bit-for-level (-20.0 dBFS, L only); of a 7.1 stream it returns the front pair only (back-left: silence). It is pre-mix and pre-spatial, so it can never carry the Atmos/DTS render.
- It is taken **after** the session volume: muting the app in the mixer silences the endpoint loopback *and* the per-process capture. So "mute it on the endpoint, capture it per process" doesn't work, and neither does subtracting captures from the mix (the spatial renderer doesn't pass stereo bit-exactly).

What that leaves, best first:

1. **A second instance of the same signed driver. VERIFIED 2026-09-20.** `setup.ps1 -AddInstance` (elevated) created `ROOT\MEDIA\0002` from the package already installed: status OK, its own endpoint, and `examples/probe.rs` shows the two loopbacks are fully independent (a tone played into one reads -20.0 dBFS on its own loopback and digital silence on the other, both ways). Endpoints are named per instance without admin rights: "freeseries", "freeseries Media", then "freeseries Chat" (Media came second from 2026-09-21: music next to a game matters to more people than voice chat does; the balance slider sits between the main channel and whichever is second). From the same day the name people read is spelled "FreeSeries": the endpoints ("FreeSeries", "FreeSeries Media", "FreeSeries Chat"), the product name and the UI copy; crate, exe, paths, the logon task and the MCP server key stay lowercase. `setup.ps1` renames an endpoint that carries one of our names in the old spelling, so an upgrade fixes itself (run on the user's PC: both endpoints renamed, a second run changes nothing, the live engine never noticed). The main endpoint stays plain "FreeSeries" rather than "FreeSeries Game": most people never add a channel, and it is the one to make the default. The extra endpoints can't be hidden from Windows: a disabled endpoint can't be played into, and that is how an app gets onto a channel. The Devices page says so instead, and shows whether FreeSeries is the Windows default. This is Sonar's own model with no new driver to sign.

   **Built 2026-09-20.** The engine captures every channel's device in one session, applies that channel's EQ and volume, sums them and runs the output's EQ and the limiter over the mix (`src/wasapi.rs`). Hardware check through the CLI (`freeseries run 0,1 2`): a tone into either device arrives at the output at -19.9 dBFS, a 24 s soak shows 0 dropouts and 0 phase jumps, latency 13-31 ms per run. The app has a Mixer page (Game/Chat balance, per-channel volume, mute and EQ) and an "Add the chat device" action that runs `setup.ps1 -AddInstance` behind one UAC prompt. **Untested in the real app**, and that action has only ever been run by hand.

   **Apps into channels, built 2026-09-20.** `src/routing.rs` drives the per-app output device of the Windows volume mixer through the undocumented `Windows.Media.Internal.AudioPolicyConfig` (layout and IIDs from EarTrumpet; same vtable on Windows 11 and on Windows 10 before 21H2, different IID). Measured with a test process: pinned to "freeseries Chat" its tone reads -20.0 dBFS there and silence on the main device, the pin survives a relaunch (Windows stores it per app), un-pinning sends it back to the default. Two limits found: an app can only be pinned once it has an audio session (`E_INVALIDARG` before that), and an app moves when it next opens a stream (real apps reopen at once; a stream that ignores the invalidation stays put). The Mixer page has a board: a lane per channel, drag an app across, all processes of the same executable move together, with a per-app select as the keyboard route.

   **Quitting hands apps back (2026-09-21).** Windows keeps an app pinned to a channel's device whether FreeSeries runs or not, so after Quit those apps stayed silent even once the user pointed Windows back at their headphones; the way out was to reopen, drag everything off Media and quit again. Now the tray's Quit un-pins every app that sits on one of our virtual devices (`routing::release`, tested with a fake; a user's own pin to a real device is left alone), and the UI remembers which channel an app belongs on (`assignments` in the saved settings, by app name) and pins it again whenever audio is running: at the next start, and for apps that open later (checked every 5 s; pins found from before this existed are taken over once). Checked in the browser preview and by the Rust test; **the real quit has not been run**. **The Windows default follows the engine (2026-09-21):** see "Handing the default back" below. Limits: only apps that are running at Quit can be released (Windows offers no way to list pins of apps that aren't), a crash or a kill releases nothing.

   **Console, built 2026-09-20.** The Mixer page is a mixing console: one strip per channel (EQ thumbnail and picker, its apps, fader, mute, name plate), an output strip, and a Game/Chat crossfader. The whole strip is the drop target. Live peak meters come from the engine (`Dsp::levels()`, per channel after EQ and volume, plus "out" for the mix after the limiter), polled 20 times a second and painted outside React. Apps show their real icon (`routing::icon_of`, `SHGetFileInfoW` to RGBA; checked by eye against Spotify, Discord and Chrome with `examples/icon_dump.rs`). **Checked in the browser preview only**: a real mouse drag, the meters and the icons have not been seen inside the Tauri window.

2. **Mixer-only channels** as the fallback: group apps into Game/Chat/Media and drive their Windows session volumes (`ISimpleAudioVolume`, what the Volume Mixer does). Works with Atmos/DTS and adds no latency, but no per-channel EQ.

Mic processing (noise suppression, mic EQ) needs a virtual *capture* device; fxvad's capture pin is disabled in its signed INF. Parked.

## Handing the default back (2026-09-21)

The one failure every voice of the council named: the engine goes away and the PC is silent, because Windows still plays into our virtual device. Now the Windows default follows the engine. While it plays, the default is ours; when it stops, quits, crashes or is killed, every role (Console, Multimedia, Communications) that pointed at one of our devices moves to the output the engine was playing on, and the roles we moved come back when the engine runs again, unless the user has pointed them elsewhere in the meantime.

- `src/default_output.rs`: reading the default is documented API; setting it is `IPolicyConfig::SetDefaultEndpoint` (undocumented, what the Sound control panel uses; GUIDs and vtable slot 13 from EarTrumpet's source). `hand_back` / `take_back` decide first and move second, because Windows 11 drags Multimedia along when Console moves (seen on hardware, pinned in the test).
- `app/src-tauri/src/handback.rs`: the policy with its state in `handback.json` (app data) behind a `Store` trait. A watcher thread follows `Engine::status()`; Quit hands back on its way out; and for a death without a say, the app starts a second copy of its own exe as `--watchdog <pid> <state file>`, which waits for the app's process to end and then hands back. It shares nothing with the app but the file.
- A development build does none of this: the default belongs to the installed app running next to it.
- Checked on this PC: the setter (FreeSeries -> headphones -> FreeSeries, all three roles, `cargo run -- default [device#]`), and the real watchdog process against a stand-in that was killed: the default moved to the headphones within the 5 s I waited, the watchdog exited, the state file recorded it. **Not yet run: the installed app doing it by itself** (Stop, Quit, End task, and the take-back at the next start); that needs the next install.
- The installer closes every `freeseries-app.exe` by name, which includes the watchdog (good: it would otherwise hold the exe open), so an upgrade does not hand back; the app restarts right after.

## Latency (measured 2026-09-20 with `examples/latency.rs`)

The tool plays quiet noise into the virtual device, records the loopback of that device and of the output, and cross-correlates them on WASAPI's own capture timestamps. Self-against-self reads 0.0 ms.

- 0.1.1 as installed, FxSound -> Arctis: **64 ms**. Most of that was backlog: audio that queued up while the streams started (capture runs first) and was never given back. It varied from start to start.
- With the queue trimming in `src/wasapi.rs` (drop whatever is always left over, keep an 8 ms cushion), FxSound -> monitor: **25-27 ms**, the same on every start. Not yet measured on the Arctis route.
- Asking cpal for one-period buffers changed nothing. ~25 ms is the floor of shared-mode WASAPI at its 10 ms period: one period to capture, one to render, plus the cushion.

Measured again 2026-09-21 on the real route, installed app, three runs each within 0.2 ms: main channel -> Arctis Nova Pro Wireless **30 ms**, Media channel -> Arctis **51 ms**. A dev engine of the current code to the monitor reads 20 ms (main) and 21 ms (Media), so the 20 ms the Media channel loses on the installed build is unexplained: re-measure after the next install before chasing it.

**What the "glitch" lines in the log really were (2026-09-21, second and final reading).**

Two readings of the same log lines were wrong before this one, and both are kept here as a warning. First "a glitch every three minutes from clock drift" (the intervals run from 12 s to 35 min). Then "the tray app's capture thread is starved by builds, 5 runs of 5": every one of those five "witness" results was the test tone of `tools/glitch-under-load.ps1` itself starting and stopping on the installed app's Media channel. The user's run against the new build showed it: one "media capture glitch" in the second the tone began.

The group "2x capture glitch, dropped 4 ms" then, a while later, "playback ran dry N times" is **a sound starting and a sound stopping** on a channel, nothing else. Loopback delivers nothing while an endpoint is silent; when a sound starts, WASAPI flags the first packets as discontinuities (logged as glitches), they arrive as a burst (extra delay), and when the sound ends the queue empties while the channel still counts as talking (logged as running dry). Two of those three were only noise in the log. One was real: about a second after **every** sound that starts from silence, the old code cut the burst's 4 ms out of the middle of it.

Fixed in `src/wasapi.rs` (`Feed::mix_into`, pulled out of the playback closure so it can be tested with a ramp signal and a fake clock):
- A channel waking from silence holds its first samples until the cushion is queued (twice it until 2026-10-02), so the sound starts without holes and nothing of it is lost.
- Built-up delay is never cut out any more. It is **eased out**: the channel plays 0.5 % fast (2 % for more than 10 ms of backlog), interpolating between samples, until the measured excess is gone, and lands exactly on a sample again so that normal playback stays a bit-exact copy. Test: `a_sound_that_starts_from_silence_is_never_cut` (red before: samples missing a second in).
- ~~A real capture stall costs one gap: the audio that arrives late is dropped where the silence already is.~~ **Reverted 2026-09-22.** On the Arctis route this ran in a loop: a late packet ran playback dry, the "late" audio was cut, the queue was back below what the jitter needed, the next packet ran dry again. Measured on the installed app with a 30 s tone: 502 cuts, 31 dry seconds, 1343 phase jumps; the user heard it as crackling all evening. The queue now deepens to whatever the jitter needs (that is what the once-a-second easing measures against) and nothing is ever cut; a stall is one gap. Tests: `jitter_is_absorbed_by_a_deeper_queue_never_by_cutting`, `a_capture_stall_is_one_gap_and_the_delay_eases_out`.
- Discontinuities while a channel wakes are not reported; running dry is only reported for a channel that is still talking when the second is over.
- Audio threads join the Windows "Pro Audio" class (`AvSetMmThreadCharacteristicsW`, no dependency). Measured in the installed app: its two audio threads at priority 24, everything else at 8 to 10. Standard practice; no glitch on this PC has been shown to need it.

Measured on hardware (dev engine, Media -> monitor, tone started and stopped three times): the log shows only "easing out N ms", and `examples/soak.rs` reads 0 level dropouts and 0 phase jumps. That tool was blind before: it played 1 kHz, and a cut of whole milliseconds is whole cycles of 1 kHz. It now plays 1130 Hz and flags a change in how fast the phase moves, so a steady slide (drift, easing) passes and a cut does not. It still skips the first second of a run, which is where the old build's 4 ms cut fell, so the old cut was shown by the log and the unit test, not by this tool.

**Verified in the installed app (build of 19:46, 2026-09-21):** three audio threads at priority 24; the user's run of `tools/glitch-under-load.ps1` (60 s of tone under a from-scratch build) left nothing in the log but "easing out 17 ms" and "7 ms" where the tone began: no glitch, no dry, no cut.

**Open: about 19 ms that belong to one channel and are not in our queue.** Installed build, settled 6 s before measuring, repeatable to 0.3 ms: Game -> Arctis 48 ms, Media -> Arctis 29 ms. In the morning's build it was the other way round (30 and 51). The engine reports no excess for either channel, so the time is spent outside `Feed`: not in cpal's capture loop (it drains every packet on each wake), and cpal's capture timestamps are no help (callback and capture time read identical). A dev engine on both channels -> monitor read 37 and 32 ms today against 20 and 21 in the morning, so there is session-to-session variation of the same size too. Likely in how much audio sits in the WASAPI endpoint buffers, which cpal gives no control over (it fills whatever render space is available). This is an argument for the backend below rather than something to chase through cpal.

**Low-latency spike, 2026-09-22 (`examples/lowlat.rs`).** Two findings.
1. `IAudioClient3` buys nothing here: every endpoint on this PC (fxvad, NVIDIA HDMI, Realtek, the Arctis over USB) reports min = default = max = 10 ms. The drivers don't offer smaller engine periods, and `InitializeSharedAudioStream` refuses the loopback flag anyway (`AUDCLNT_E_INVALID_STREAM_FLAG`), so loopback capture stays on the plain initialise.
2. **The 10 ms period is not where the latency is.** A bare passthrough on raw WASAPI (loopback capture, event-driven render, one thread, a queue capped at two periods, no EQ) measured **7.2 to 8.0 ms** added latency Media -> monitor, where the cpal engine reads 20 to 37 ms on the same route (and 29 / 48 ms to the Arctis). 25 s of tone through it: 0 dropouts, 0 phase jumps, 0 dropped frames, 0 dry frames once audio was flowing. The 12 to 40 ms the current engine spends are in how cpal fills the render buffer (whatever is free, and the 22 ms WASAPI buffer is mostly free) and in queues between its two threads.

So the backend is worth building and is simpler than planned: own WASAPI, no IAudioClient3, one render-event-paced thread per session that drains every channel's loopback and mixes straight into the render buffer, with `Feed`'s priming and easing kept (the spike had none and got away with it only because its cap of two periods just drops the excess). Target on the evidence: ~8 ms plus the cushion, the same on every channel, since one thread reads all channels at the same moment. Both endpoints must share the mix format (the spike requires it; the engine's ponytail note about resampling stands).

**Native backend, built 2026-09-22 (`src/native.rs`).** WASAPI direct, one thread per session woken by the render event: drains every channel's loopback, channel EQ and volume, mix, output EQ, limiter, render buffer. Same `Feed` (priming, easing) as the cpal backend, which stays in the tree (`FREESERIES_CPAL=1` in the CLI runs it); the app uses the native one. 19 engine tests unchanged. Measured, both channels -> monitor, settled: **main 9.4 ms** (cpal read 20-37 on this route), 25 s tone 0 dropouts 0 phase jumps, 0 dry. Wake jitter up to 3.4 ms against a 12 ms margin.

Two things found on the way, both outside the backend:
- The Media channel reads ~16-20 ms more than the main one on every backend, including the raw spike with no queue at all (device 0 -> monitor 1-11 ms, device 1 -> monitor 24 ms), while both channels hold the same 7-8 ms leftover in their queues. So it is the second fxvad instance's loopback (or its position stamps that `latency.rs` relies on), not the engine. Unverified beyond that; a microphone measurement would settle whether it is real delay or a stamp offset.
- Running `latency.rs` right before `soak.rs` leaves the virtual device's loopback slipping for a while: the tone tool alone, with no engine in the path, then shows phase jumps (4, 6, 17 in three runs; 0 in five runs without the preamble). Two afternoons of "the engine glitches" readings had that preamble. Proven by dumping the engine's input and output: the jumps were already in the input. Noted at the top of both tools.

**Measured in the installed app on the Arctis, 2026-09-23, and the numbers above are wrong.** The loopback-referenced tool flatters the HDMI route by about 25 ms (the output loopback's stamps sit at different points of the device path per device), which is where "9 ms" came from. `latency.rs` now has a `render` mode whose reference is the noise itself, stamped with the time cpal's playback clock says each buffer plays (`OutputCallbackInfo::timestamp().playback`); with a consistent reference the *difference* between routes is trustworthy even if the absolute stamps aren't. By that reference: noise straight into the monitor 26 ms, straight into the Arctis 41, straight into the FreeSeries virtual device 36 (fxvad's own path is 10 ms slower than a real device). Through FreeSeries: monitor 62-72 (native) and 62-64 (cpal), Arctis 67-81. The bare passthrough with no queue reads 59 to the monitor. So **FreeSeries adds about 35 ms on every route with either backend**, and about 25 of that is structural: a second pass through the audio engine at 10 ms periods plus the virtual device's own tap; the rest is the 8 ms cushion and the queue. The native backend gained nothing measurable. It stays because it is one thread with no cpal on the audio path, it logs the output buffer state per session, and its tone runs are clean on both routes; the render fill is capped at two periods (a no-op on the devices seen: they hold one period at wake). The 10 ms target in `docs/latency-target.md` is not reachable with shared-mode WASAPI at 10 ms periods; the honest claim is "about 35 ms, the same as the cost of a second shared-mode pass, and below the headset's own radio link".

**Exclusive-mode output, tried 2026-09-23: it removes about 31 ms.** `examples/lowlat.rs run <from> <to> x` opens the output in exclusive mode at the driver's minimum period (the HDMI monitor: 3.33 ms, 16-bit PCM; float is refused in exclusive mode) and self-times every write: the capture stamp of the frame against the render clock's play position for it, the same sum in both modes. Shared: 13.9 ms. Exclusive: -17.2 ms (the fxvad loopback stamp marks its own render position, later than the mix, so absolute values are off; the 31 ms difference is what counts). Nothing dropped, nothing dry, tone into it clean. An external check is impossible: an exclusive stream makes the endpoint refuse every other client, loopback recorders included, so only a microphone or a cable loop can confirm it. What exclusive costs: nothing else can play to that endpoint while FreeSeries runs (by design everything plays into FreeSeries; on Stop and Quit the handback frees it), Windows' own volume, meter and loopback for that endpoint stop working (volume keys keep working: they act on the FreeSeries device, which is the default, before our loopback), and a device whose driver refuses exclusive mode needs the shared path as fallback. Whether to ship it is the owner's call.

What would move it otherwise: `IAudioClient3` small periods (none of the drivers here offer them), or an APO instead of a loopback pass (docs/mic.md lists why an APO is the wrong shape for us). A microphone measurement is still the number for the site.

**Earlier plan, superseded by the above:** our own WASAPI backend on `IAudioClient3`, which lets shared-mode streams run at the driver's minimum period (often ~3 ms) instead of 10 ms. `AudioBackend` is already the seam for it. Target: ~10 ms. Whether fxvad and the user's outputs support small periods is unverified.

## Observed, not yet acted on

- **Glitches under heavy CPU load.** The installed app logged three capture glitches at 12:59 on 2026-09-20 while a Rust build was saturating the CPU, and none in the quiet 75 minutes before. The capture and playback callbacks share a mutex'd queue and run at whatever priority cpal gives them. If this shows up while gaming, the fix is the lock-free ring buffer already flagged in `src/wasapi.rs`, plus checking the audio threads register with MMCSS ("Pro Audio").

## "Weird broken sound" while playing (2026-10-02)

Read from ten days of the installed app's log (build of 2026-09-22 18:10, native backend) and from the PC.

**A click every few minutes: the cushion was smaller than one packet.** The log is a steady trickle of `playback ran dry 1 times`, alone or next to `capture glitch`, in clusters seconds apart and then quiet for minutes. A per-wake trace of a dev engine shows why. Loopback hands audio over in whole 10 ms packets, and the virtual device's clock slides against the output's, so the moment a packet lands drifts across the moment we wake. At that crossing a wake finds no new packet (and one nearby finds two). With 8 ms in hand and 10 ms needed, that wake is a 2 ms hole. Worse, nothing ever put the cushion back: after one dry moment the trace shows the queue running with 2 ms left over, for good, so the next crossing is an 8 ms hole. `examples/wakes.rs` ran next to the installed app for 15 minutes: 90 001 wakes on the Arctis and on the monitor, none later than 15 ms, while the app logged dry moments. So it is not late wakes, not USB, not thread starvation.

Fixed in `Feed`:
- `CUSHION_MS` 8 -> 12: one whole period plus 2 ms. Costs 4 ms of delay.
- A cushion that got used up is eased back in by playing 0.5 % slower (the same reader that eases delay out, with the sign turned). Logged as `N ms of cushion left: easing it back in`: in the next build's log that line should stand where `ran dry 1 times` stood.
- A channel waking from silence starts at the cushion, no longer at twice it: the same three packets as before, so sounds start no later.
- Test: `a_wake_without_a_packet_is_not_a_gap_and_the_cushion_is_rebuilt`.

**Capture glitches: the default loopback buffer holds two packets.** 1056 frames, 22 ms, on every endpoint (`examples/spatial.rs` prints it). Three packets are waiting whenever a wake comes a little late at a crossing, and the third is lost. The native backend now asks for 200 ms (honoured: the log line says `room for 200 ms of capture`); room is not delay. `tools/stall.ps1` freezes a dev engine for 60 and 30 ms: before, `capture glitch`; after, no glitch and no dry moment, only the new `the output woke the engine late 1 times ... worst 62 ms` line. The glitch line now says how many frames were lost and how late the wake was, so the next log can tell our lateness from Windows' own engine hiccuping.

**The big bursts were the PC.** 2026-10-01 11:40 (64 + 70 glitches in five seconds) is the minute the machine hung and was reset: Kernel-Power 41, the xHCI incident already in the pc-optimizer notes. Two more unclean shutdowns: 09-24 19:46 and 09-25 17:19.

**`audio session died: main capture: 0x88890004`** four times (three within two minutes on 10-01 21:38): the FreeSeries endpoint was reconfigured under us (format or spatial setting changed). The engine reopens within the same second. Nothing in the Windows logs says who did it. Not chased.

**"Sound feels weird": spatial sound is on twice whenever audio plays on the monitor.** `ISpatialAudioClient::GetMaxDynamicObjectCount` is 0 with spatial sound off and 128 with any format on; the format itself is in the endpoint's `{8a845654-d6c3-4cd7-b4eb-243d4bd99032},2` property. On this PC: FreeSeries = Dolby Atmos for Headphones (not DTS), FreeSeries Media = off, Arctis = off, **Odyssey monitor = DTS Headphone:X, Realtek speakers = Dolby Atmos for Speakers**. The engine falls back to the monitor whenever the headset is off (it was on the monitor all evening from 22:20), and there Atmos-for-headphones output goes through DTS Headphone:X again. `DeviceInfo.spatial` now carries this and the Devices page warns when the FreeSeries device and a chosen output both have it on. Type-checked, not looked at in a browser (the Chrome tools would not attach).

**The tone tool lies while the PC is in use.** `soak` measures everything on the output it listens to. Tonight the installed app was itself on the monitor, so every Media -> monitor run measured two engines' copies of the tone beating against each other (levels from -25 to -29 dBFS, hundreds of "dropouts"). And with music on the Media channel the tone dips in the music's rhythm with no engine in the path at all (`soak 1 1`). Before a run: read the installed app's last `engine Running` line and render the dev engine somewhere else; trust the engine's own log over the tone when the channel carries live audio. Clean runs tonight, Media -> Arctis endpoint: 30 s, 0 dropouts, 0 phase jumps.

Not done: the installed app still runs the old build. `npm run upgrade` puts this in.

## Microphone (2026-10-11 to 2026-10-13)

Route A built: real mic -> RNNoise -> VB-CABLE's input; apps pick CABLE Output. CLI (`mics`, `mic`),
`examples/miclatency.rs`, Tauri commands and a Mic page. Numbers, the cable's registry surprise and
what is left to trim: `docs/mic.md`, "Step 2 results".

## UI council (2026-12-19)

Three rounds, Claude Opus and GPT Sol, looks / usability out of 10. Opus: 7 / 6, 8 / 7, 8 / 7.5 ("not yet", until the two preset faults below were fixed; they are, with checks, but no fourth round was run). Sol: 7.5 / 6, 8 / 7, 8.5 / 8 ("ship"). Both said to stop restyling.

- **Unsaved curves are kept** under a free name whenever something loads over them, an output's rule included (it used to overwrite the previous backup). An agent's curve is kept when a person loads over it, not when the agent retunes it. Imports go straight into Yours.
- **A preset can't take a built-in's name** (UI and agent): lookups by name found the built-in. Presets stored that way before are renamed on load ("Footsteps 2").
- Flat is in the tray and the hotkey cycle. A blind test on a muted channel says so. EQ and level are marked as applying to all channels.
- Left alone: a label on the analyser line, wider pages at 1600 px, a stronger scrollbar.

## Microphone list (2026-12-19)

The Mic page has the same ordered list as the outputs (`DeviceOrder` in views.tsx, one component for both): order of preference, pin with "Use this", switch automatically or stay on the first. `pickMic` (devices.ts, checked) decides; the Rust mic path is unchanged and still gets one route. A headset that is switched off is skipped although Windows still lists its mic. The mic list is asked for again every 5 s while the preferred one is not in use. The rail names the mic in use, because a fallback goes live by itself; the tray has "Talk into" once there are two. Noise removal, volume and the mic EQ are shared by all mics, except that NVIDIA Broadcast always gets no noise removal. Settings with a single mic migrate.

## What the window costs in the tray (2026-12-21)

Looked at the UI because the app reads as heavy. Two separate questions, and only one of them had an answer worth having.

**Memory: nothing to fix in the UI.** (Corrected the same day: these are working sets, which count shared pages once per process, taken with the window hidden. With the window open, a production UI and nothing playing, the tree holds about 80 MB of private memory, of which the renderer is 16.) The whole app tree is about 184 MB: renderer 62, the WebView2 browser process 36, GPU 37, network and storage services 17, the Rust side 26. The UI's own share is tiny. Measured over CDP against a production build: 2 MB of JS heap, 162 DOM nodes, 160 listeners. Driving every page 360 times moved the heap to 3.2 MB and left nodes and listeners exactly where they started, so there is no leak and nothing to trim. Sampling the installed app every 5 s for 200 s gave a flat line. `--enable-low-end-device-mode` in `additionalBrowserArgs` was tried and changed nothing (renderer 102.7 MB against 102-105 MB on the dev build), so it was reverted. The rest is WebView2's floor. `--disable-gpu` would drop a 37 MB process but software-renders the analyser canvas; untested, and not obviously worth it.

**CPU: a real waste, now fixed.** `window.hide()` hides the Win32 window and leaves the WebView2 controller marked visible, so animation frames kept firing and the GPU process kept compositing a window nobody could see. Measured on the installed app sitting in the tray: renderer 8.8% of a core, GPU 5.6%. `hide_main` now hides the webview as well (`controller.SetIsVisible(false)` by way of Tauri's `Webview::hide`). Dev build, Mixer page: 12.0% of a core shown, 1.4% hidden, with the GPU process at exactly 0.00%. The comments in `views.tsx` and `EqGraph.tsx` claiming the loops stop by themselves in the tray were wrong before this and are right now.

A boot launch (`--minimized`) never hid the webview at all, so it painted for the life of the app. Setup now hides it on that path too: measured 1.2% of a core for a launch whose window was never opened. Scripts keep running while the webview is hidden, which matters because the tray menu, the hotkeys, the headset events and the MCP agent all reach the UI by `emit` and the UI acts on them. That rules out `ICoreWebView2_3::TrySuspend`, which would free most of the renderer's 62 MB but freezes JS: the app would stop answering the tray and the agent, which is most of what it does while in the tray.

Checked by screenshot that the window paints after hide then show, and on its first show after a boot launch. Not tried on hardware: whether a minimize (rather than a close) deserves the same treatment; it still paints while minimized.

## What the open window costs (2026-12-21)

Profiled the running app over CDP (a `--remote-debugging-port` in `additionalBrowserArgs`, added for the measurement and reverted). Over 12 s, dev build, nothing playing:

| | before | after |
|---|---|---|
| Mixer, script | 261 ms | 6 ms |
| Mixer, whole task time | 530 ms (4.4% of a core) | 63 ms (0.5%) |
| Channel page, script | 354 ms | 31 ms |
| Channel page, whole task time | 685 ms (5.7%) | 261 ms (2.2%) |

Layout and style recalculation were already zero on both pages and stayed there: the meters paint through `clip-path` on their own elements and the analyser owns a canvas, so neither goes near React. The cost was elsewhere.

**React re-rendered the whole app once a second for a value that never changed.** `engine.snapshot()` comes back over IPC, so `s.status` is a fresh object every call even when it says `{"state":"stopped"}` both times; `setStatus` saw a new reference and reconciled the tree. Confirmed from the page: two `invoke('snapshot')` calls in a row are equal by value and different by identity. `unchanged` in `api.ts` keeps the old object when the new one stringifies the same, and guards the status poll, the mic snapshot poll, the device and mic lists, and the Mixer's app list. On the dev profile this was about 90 ms of the Mixer's 261 and 126 ms of the channel page's 354; the dev build of React is heavier than the production one, so the real share is smaller.

**Two loops ran with nothing to show.** The Mixer's meters asked for levels 20 times a second whether or not the engine was running, and the analyser asked for a spectrum 30 times a second the same way. Both now stop when nothing is playing: the meters fall back to the empty bar the stylesheet gives them, and `spectrum()` answers null without an IPC call, which the graph already draws as a clear.

Checked against the mock backend in a production build, with audio running: the meter bars get a `clip-path` that changes between samples, and the analyser canvas draws (80841 lit pixels of 774x506). Not measured: the open window with audio actually playing, because the dev engine would have to take an output the installed app is using. The meter and spectrum polls are legitimate work in that state; what stays removed is the re-render.

Left alone: the analyser's animation frame still turns at 30 Hz while stopped, clearing an already clear canvas, at 14 ms per 12 s.

## Hidden timers (2026-12-21)

Hiding the webview in the tray had a side effect the first check missed, because it only watched for a few seconds. Chromium slows the timers of a hidden page to one a minute. Measured in a debug build with the production UI, hidden for eight minutes: a 5 s timer fired every 5 s for under a minute, then every 60 s. Placing newly started apps on their channel, the search for a lost output or mic, and the status poll behind the tray menu all run on such timers. Never released: the installed app predates it.

`IntensiveWakeUpThrottling` is now disabled in `additionalBrowserArgs` (both Tauri configs). Same run, side by side: every gap stayed at 5 s. The args replace wry's defaults, so they repeat them; check them against wry when Tauri is upgraded.

Also fixed: the Mic page kept asking for a spectrum after the mic was switched off, because its status is not polled then and stayed at running.

## Apps that ignore their channel (2026-12-21)

Discord sat in the Media strip while its sound moved the Game meter. The meters were right. `examples/sessions.rs` lists every app's audio sessions per device with their peaks: Discord was pinned to Media and playing on Game, because its own output setting named the Game device. An app that opens a device by itself is out of reach of Windows' per-app pin.

- The Mixer now says so under the app (`AudioApp.playing`, `straysInto` in devices.ts, checked). Only our own channels count: a recorder on real speakers looks the same to Windows as an app playing into them. Seen in the dev app against the live Discord case.
- The pin covers the communications role as well. Discord's "Default" output asks for that one, and it used to escape: tested with a silent process, before the change it stayed on the Windows communications device, after it moved with the pin. Apps already assigned get the third role once per process.
- The rule for the user: leave an app's output on Default and route it here. That only works if the Windows device for calls is a sane one. VB-CABLE had taken it on the test PC, so Default led to the mic cable and picking "FreeSeries" by name was the way out. When the engine starts and that device is the cable, `calls_off_cable` points it at the normal Windows output; any other device is the user's choice and stays.
- Not tried on hardware: Discord itself on Default with all of this, and whether it moves mid-call when dragged to another channel. Needs the installed build, a dev build leaves the Windows defaults alone.

## Panel (2026-12-21)

Four simulated people used the UI on the mock backend and read a draft landing page: a first-timer, a happy Sonar user, a Razer owner on calls all day, a headphone hobbyist. None would switch today. Three of the four stopped at the same place: there is no installer.

Fixed, each reproduced first and seen in a screenshot after:

- With automatic switching off and a device pinned, the Mic and Devices pages still said "Only the first one is used". They now name the one in use (journey `mic-pinned`).
- "EQ on / EQ off" wrapped and clipped once a preset was edited. "Waiting for Windows..." stuck out of the Mixer column.
- The mock never added the Chat device, so three channels could not be previewed (journey `chat`). The README shots now show Chat.
- Said in the app now: Stop and Quit give Windows its output back, arrow keys move an EQ point, the agent can measure the mic, FreeSeries Mic is the one to pick in Teams too.
- "Sonar makes you switch Atmos off" was too strong: it is documented for Sonar's own spatial audio only. README and architecture.md corrected.

Open:

- ~~No release build. This is what stops people first.~~ Released as v0.3.0 on 2026-12-25.
- Import is folded at the bottom of the preset menu, there is no paste, and Tab in the band table goes across bands, not down one.
- "Waiting for Windows..." ending without a new channel shows nothing if the driver reports success but no device appears. Only seen on the old mock.

## Balance choice, and Chat without Media (2026-12-21)

A second panel (first-timer, Sonar user, keyboard user) got stuck on Chat being offered only after Media, and again on the balance ignoring Chat.

- The balance has a choice, Media or Chat, beside the Mixer's slider and on the headset's plugin page: one setting (`balanceWith`), so the slider, the ChatMix dial and the headset's display always agree. The default is Chat. With only one of the two channels, that one is used. The channel on neither side keeps its own volume.
- Media and Chat are both offered from the start and either can come first. `setup.ps1 -Channel Chat` hands the new device that name; only "media" and "chat" get through to the elevated script (tested).
- Devices said "Takes over when audio starts" on a PC where it doesn't: Start only takes the Windows default back if FreeSeries had it before. It now says "Not in use while audio is stopped", and setup says you choose the default once.
- Checked on the mock (journeys `chat-first`, `balance-with`) and with a dry run of the script. Not tried on hardware: a real Chat install, and the dial against Chat.

Open from that panel: the EQ has no undo, and headset settings are hard to find under Plugins.

## Panel of the whole app (2026-12-22)

Five simulated people on the mock backend: a first-timer who set it up from zero, a Sonar user rebuilding their setup, someone on calls all day, a keyboard-only user in the smallest window, an EQ hobbyist trying to lose work. Two would keep it installed (the first-timer, the Sonar user), none would drop what they use today.

Fixed, each with a journey or a check that failed or was seen failing first:

- Work could be lost. Saving under a name already in use replaced that preset without a word, and deleting one was final. Both now say so and offer Undo; a deleted preset takes its device rules along, and Undo brings them back. An edited preset of your own has "Save changes to".
- The EQ, the mic's EQ included, has Undo: a button and Ctrl+Z, per channel, up to 100 steps, gone when the app closes. A drag is one step (`pushUndo`).
- An output taken off the list keeps its correction, rules and ear test (`removed` in the settings) and gets them back when it is added again.
- "Stopped" was the only status while the mic was live. The sidebar now shows the mic on its own, and says "Playback stopped" for the other. The Mic page says what apps hear while it is off, marks where normal speech should peak (-18 to -6 dBFS, a rule of thumb, not measured here), and "Hear yourself" needs an output.
- Every measurement of a headphone model said "In use". The one picked is remembered by its path; corrections picked before today show none as in use until picked again.
- A muted channel says so in the sidebar and on its page.
- Typed values: "1.2k" and "2.5 kHz" work, Escape puts the old value back. The balance slider no longer sticks in the middle with the arrow keys.
- Keyboard: the focus follows an app moved between channels and stays put after adding a device, deleting a preset, starting or ending a blind test. It is visible on app rows and number fields.
- Settings says how to remove everything. The audio device is under Device Manager, not under Apps as the uninstaller's comment had it.

Not a bug: "dropping an app on a channel's fader does nothing". The driver let go within a frame of arriving; held for 0.3 s the whole column takes it.

Open: no rename or paste for presets; Tab goes across the bands, not down one; the log is written for developers.

## Presets in the Mixer, an EQ per game (2026-12-23)

- The Mixer's preset button opens the preset menu where it is, and you stay in the Mixer.
- A preset can be tied to an app (`appPresets` in the settings, "When an app opens" in the preset menu, `set_app_preset` for an agent). Opening the app loads it into the app's channel. Closing the app brings back the sound from before, unless another preset was picked meanwhile. Tuning done during the game is kept as a preset.
- The sound to go back to is saved (`held`), so a game closed while FreeSeries is off still gives its channel back at the next start of audio.
- Several such apps on one channel: the one opened last wins. An output with a preset of its own that starts playing during a game doesn't replace the game's; its preset is there when the game closes.
- "Open" means the app has an audio session, looked at every 5 s while audio runs. One missed look is forgiven, so closing shows after 5 to 10 s. A game loads its preset when it first opens its audio, not when its process starts.

Checked: the rules in `eqmath.check.ts`, both flows as journeys on the mock backend at 1040x700 and 860x600. Unproven: a real game. In particular whether some games drop their audio session for more than 5 s while running (loading, alt-tab), which would take the preset away and load it again.

## A compressor on the mic and every channel, pitch on the mic (2026-12-24)

Asked for by the user, with Rough Rider 3 and PitchProof as the examples. `src/effects.rs`. Both are off by default, and off is bit for bit the sound as it came in.

- **Compressor**: Sensitivity (the threshold without its minus), Ratio, Attack, Release, Makeup. The user wanted it no bigger than that: no mix, sidechain, input or output level. It listens above 80 Hz, so rumble doesn't pump the sound, and both sides of a stereo channel are turned down together.
- The mic, Game, Media and Chat each have their own. On a channel it is a strip under the EQ. It belongs to the channel, not to the preset: loading a preset leaves it alone.
- It sits before the EQ, so a bass boost doesn't set it off. "EQ off" doesn't switch it off. The mic volume moved behind the mic EQ; with the compressor off that changes nothing.
- **Pitch**, on the mic only: one slider, -300 to +300 cents, -50 when first switched on, because that is about what the user sets. A delay line read slower or faster, which jumps by a stretch in which the voice repeats itself, crossfaded. Formants move with the pitch. No blend, harmonies or keys. The shifter itself is tested an octave each way.
- An agent sets the mic's through `set_mic` and a channel's through `set_compressor`; `get_mic` and `get_state` show them. Not in the tray and not on a hotkey.

Measured offline, not on hardware: at -50 cents the pitch shifter reads 8.5 ms behind on average and 14.3 ms at most (`the_shift_stays_inside_its_delay` prints it), on top of the mic path's own delay. The compressor adds none. On synthetic Czech speech (espeak-ng, 93 Hz) shifts of -3 and -5 semitones landed within 0.03 of a semitone, and the compressor at its defaults brought the gap between the loudest and the quiet parts from 19 to 13 dB. Both together took about 40 microseconds per 10 ms frame in a release build on a cloud machine.

Unproven: how either sounds on a real voice or in a game, and the delay through the real cable with the pitch on.

## The mic compressor set from your voice (2026-12-24, issue #2)

"Set it up for my voice" under the mic's compressor. Five takes, each started by a button: silence (3 s), a whisper, normal talk and a raised voice (6 s each), then normal talk again (4 s) with the new settings on. It sets Sensitivity, Ratio, Makeup and the mic volume; attack and release go back to 5 and 120 ms. Noise removal, pitch and EQ stay as they are. Keep saves it; Put back, Escape, leaving the page, the mic stopping or another mic taking over put back the compressor and the mic volume as they were.

- The first four takes are measured at the compressor's input (`mic_input_level`): noise removed and pitch shifted, before the EQ and the volume, with the compressor's own detector (above 80 Hz). The compressor now runs its detector when off too; the sound is untouched (`the_input_is_measured_on_or_off`).
- One sample per 50 ms. The silence is its 90th percentile; each voice the 80th percentile of the samples at least 6 dB over it. A whisper is recognised by level, not by RNNoise's voice probability.
- The arithmetic is `app/src/micsetup.ts`, the formula from the issue as written: only the results are rounded to the sliders' steps. The issue's four worked examples are checks in `npm run check`, exactly to the 0.5 dB steps.
- The check take reads the real output (`mic_level`, EQ and all) and moves talk into -18 to -6 dBFS once, by at most 6 dB and never past the gain the room's noise allows.
- Refused and said: too few samples over the silence ("We didn't hear you", with advice to lower noise removal when it was the whisper), levels not 3 dB apart (that take again). Said with the result: the room's noise held the gain back, or the raised voice went over -1 dBFS before FreeSeries (lower the mic in Windows).

Checked: the arithmetic, the measurement on a synthetic tone, the whole flow, a take nobody was heard in and Escape after the new settings went on, as journeys on the mock backend at 1040x700 and 860x600. Unproven: everything about a real voice. The targets (9 dB from whisper to raised voice, talk at -13 dBFS, noise at most -50 dBFS) are a first guess, not yet heard; they are constants at the top of `micsetup.ts`. Also unchecked: how much RNNoise and its gate take off a real whisper, and whether 50 ms peaks of a real voice give stable percentiles.

## Switching from the sidebar, an icon per device (2026-12-24, issue #3)

Each output and microphone has an icon, picked in Devices and Mic from twelve (a guess from the Windows name until then, never saved). The status blocks at the foot of the sidebar show a row of them: a click pins that device, as "Play here", "Use this" and the tray do, and the page stays. Stopped audio is not started. The icons keep the saved order; from five on, three and a "+N" with the full list, the one in use always among the three. Offline ones are greyed and disabled. `deviceOnline` (devices.ts) is now the one place that says a saved device is there, headset off included.

The icon is saved on the output and on the mic's list entry; a removed output with only an icon is remembered too, so it comes back. In a window under 660 px high the sidebar tightens so Game, Media, Chat, Devices and Plugins stay in view with a headset battery and the mic.

Checked: the guess, the row's choice and the icon through a new id and a remove/re-add in `npm run check`; switching output and mic, picking an icon, "+N" and offline devices as journeys at 1040x700 and 860x600. Not seen: a mic that failed (the mock has no failing mic), and a real device list longer than six.

## The balance is Game and Media against Chat (2026-12-24, issue #4)

The Mixer's balance answers one question now: more of the people, or more of everything else? Chat on the right, Game and Media together on the left (just Game without Media); the choice of Media or Chat is gone, from the Mixer and from the plugin page. Without a Chat channel there is no balance, and a saved one turns nothing down. The arithmetic stays `(volume * (1 - pull)) ** 2`, so a side is 40 log10(1 - |balance|) dB down, Game and Media by the same amount.

- The panel is full width: the state in words, Reset (disabled in the middle), a scale at -24, -12 and -6 dB each side, a mark in the middle, a fill from the middle to the thumb. A turned-down channel says "Balance -6 dB" or "Balance: off" under its level. Under 660 px of height the hint beside it goes.
- `balanceChannel` is replaced by `hasBalance`, `balancePull`, `pullDb`, `balanceWords` and `balanceLeft` in `devices.ts`: the volume, the panel, the channels and the headset display all take it from there.
- Settings: `balanceWith` is gone. A saved `"media"` puts the balance back to 0 on load (it was meant for Media and would now quietly turn Chat down); `"chat"` or no field keep it. The fork `freeseries-linux` reads this shape too.
- The headset display labels the left "Rest": "GAME + MEDIA" in its bold 13 px is 96 px, which beside "CHAT" doesn't fit 128 (measured in Chromium).

Checked: the channels turned down for every set of channels, dB at the middle, -6 and the end, the words, the migration, in `npm run check`; the panel, Reset, the channel lines, Chat without Media and Media without Chat as journeys at 1040x700 and 860x600. Not heard: the balance on real audio, and the dial and display on a real Arctis Nova Pro.

## Smaller compressor ranges, and the voice setup within them (2026-12-24, issue #6)

Sensitivity 0 to 40 dB (threshold -40 to 0 dBFS), Ratio 1:1 to 10:1, Makeup 0 to +10 dB, on the mic and every channel. Attack, release, steps and defaults are as they were. The ranges live in one place, `COMPRESSOR_LIMITS` in `store.ts`, which the sliders, the agent's `set_mic` / `set_compressor` and the voice setup read; `effects.rs` clamps to the same numbers. Settings saved with values outside them come in clamped on load (`clampCompressors`), so someone who had more makeup now hears less.

The voice setup: makeup stops at 10 dB and the rest goes on the mic volume as before, so the lift is at most 22 dB (10 + 12, derived). The threshold is clamped to -40 to -6 before it is compared with the allowed lift. When talk gets less lift than it needs, the result now says why: the room's noise (as before), or the range itself, when the voice is simply quiet ("Turn the microphone up in Windows"). The issue's five worked examples are the checks now; normal talk lands about where it did, a very quiet whisper lower (-23 instead of -18.5 dBFS in the first).

Checked: the examples, both reasons, the limits, the correction within 10 and 12 dB, the clamping of old settings, in `npm run check`; the compressor at 10:1 in `cargo test` (-8 dBFS in, -22.4 out at a -24 threshold); the journeys at 1040x700 and 860x600. Not heard: any of it on a real voice.

## Reset for the compressor and the pitch (2026-12-24, issue #7)

A "Reset" button puts the numbers back to `DEFAULT_COMPRESSOR` / `DEFAULT_PITCH`: on the Mic page under Pitch and next to "Set it up for my voice", and in each channel's compressor strip, before the switch and outside its label so a click can't switch it. It leaves the switch, the mic volume, the EQ and the other channels alone, shows only while the effect is on, and is disabled when there is nothing to put back; a click that disables it moves the focus to the panel's first control. One component, `ResetButton`, shared with the balance (#4). Sliders' tooltips read "Double-click to reset (4:1)", also on Mic volume and noise removal.

Checked: journeys for a channel and the mic at 1040x700 and 860x600 (default, changed, Reset, disabled, still on, the other channel untouched, after a reload). Nothing here changes the sound path.

## The compressor says what it does: Even out volume (2026-12-24, issue #8)

In the app the compressor is "Even out volume", "Quiet parts louder, loud parts softer (compressor)". Sensitivity stays; Ratio is Strength, Makeup is Boost, Attack is Reaction (Attack) and Release is Recovery (Release), each with a line saying what it does. The last two sit in a closed "Advanced" fold that says "(changed)" when either differs from its default; Reset puts them back too. On the Mic page "Set it up for my voice" is now the primary button "Tune to my voice" at the top of the section; on a channel the strip shows three sliders and the fold. The names come from `COMPRESSOR_SLIDERS`, the voice setup's result included. The saved keys and the MCP parameters are unchanged; their descriptions say what the app calls them.

Checked: the journeys at 1040x700 and 860x600, with `advanced-channel` and `advanced-mic` new and the others' selectors renamed. No sound change.

## The Mic page in one column (2026-12-24, issue #9)

Mic looks like Settings now: one 720 px column, every panel with the same edges, every slider 200 px and in the same place. The separate Level panel is gone; the meter is the first row of "Your voice", in a slider's place, with its value in the value column ("−13 dBFS", "Silent", "Off"). Under the panel the hint for the state, and the mic's error above it. Pitch and Even out volume have Reset on their heading's line; "Tune to my voice" is the first row of Even out volume ("Set it by your voice"). The EQ is 720 px wide too, and the page is longer: tuning the compressor, the level meter is off screen. Value columns are 5.5em everywhere (they were 4.5em) and a setting's name may wrap instead of being cut, which applies to Settings as well. The README screenshots are re-shot.

Checked: `mic-column` measures the edges and sliders at 1040x700, 860x600 and 1310x760; the other journeys with selectors moved to `aria-label`s. Not seen: the mic's error under the panel (the mock can't fail).

## Test mic, a row of its own (2026-12-24, issue #11)

"Hear yourself" is now "Test mic": a row of its own after "You talk into", with the button, what it does, the level meter and its value, stuck under the toolbar so it stays in view while the compressor and the EQ are tuned. It plays the same voice as before (FreeSeries Mic with every effect and the EQ) on the output in use, through the same `monitor` route. It is never saved: it starts off, and stops on leaving the Mic page, switching the mic off, or closing the window to the tray (the shell emits `window-hidden`; minimizing leaves it on). A saved `monitor` is dropped on load. The Level and Hear yourself rows are gone from "Your voice".

Checked: the journeys at 1040x700 and 860x600 (start, stop, leaving and coming back, reload, mic off, no output, the row measured in view at the Mic EQ), the migration in `npm run check`. Not heard: the test on real audio, and the window-hidden event in the real shell (built, not run).

## No headset-specific presets: PSense is gone (2026-12-24, issue #18)

"PSense Game" and "PSense Media" are no longer built in: they were tuned for one headset (Arctis Nova Pro with gel earpads), and the app is meant to suit any. A particular model is the correction's job (Devices, "Find yours"). Built in are Flat, Footsteps, Bass boost, Voice clarity and Late night. On load (`dropRetired` in `store.ts`, every time, like deleting a preset of one's own): a channel on one of them keeps its curve as "PSense Game (edited)", unsaved, so loading another preset keeps it under Yours; a `held` app's sound to go back to is renamed the same way; the output, removed-output and app rules that load them go. A preset of one's own with that name is left alone, rules and all. A rule alone doesn't keep the curve. The engine is unchanged.

Checked: every case and a second load in `npm run check`; the `psense-retired` journey at 1040x700 and 860x600 (the channel page and the Mixer picker, the kept curve, the rule gone from Devices). Not run: settings from a real installed copy.

## FreeSeries becomes EarShotMixer (2026-12-24, issue #21)

The fork has its own name: the window, the tray, the installer (`%LOCALAPPDATA%\EarShotMixer`, `EarShotMixer.exe`), the identifier (`dev.earshotmixer.app`), the MCP server info and the Windows devices: "EarShotMixer", "EarShotMixer Media", "EarShotMixer Chat", "EarShotMixer Mic" and "EarShotMixer Mic Feed - do not pick". The exe has a name of its own so FreeSeries's uninstaller, which closes `freeseries-app.exe`, leaves it running.

Coming from FreeSeries: before the window exists, the first start copies the webview's Local Storage (every setting) and `handback.json` from the `dev.freeseries.app` folders, only when the new ones have none (`legacy.rs`); the "freeseries" logon task becomes "EarShotMixer". Devices still under FreeSeries's names count as ours and are renamed without a prompt, the way VB-CABLE's ends were (`setup.ps1 -RenameOnly`, which now maps "FreeSeries Media" to "EarShotMixer Media" rather than handing out the first free name). Internal names stay: the `freeseries` crate and CLI, the `freeseries-app` package, the `localStorage` key.

Checked: the takeover in a Rust test, the old and new device names in `npm run check`, the rename as a dry run of `setup.ps1` on this PC (each old name maps to its new one), the journeys at 1040x700 and 860x600.

## Loudness equalization in two sliders (2026-12-24, issue #22)

"Even out volume" is now "Loudness equalization (compressor)", on Game, Media, Chat and the Mic page. In front are two sliders: **Soften loud sounds** (0 to 100 % by 5 %; it sets the threshold to `-round(18 + 12a)` and the ratio to `1 + 3a`, so Off is 18 dB at 1:1, 50 % is 24 dB at 2.5:1, 100 % is 30 dB at 4:1) and **Boost** (the makeup). Sensitivity, Ratio (was Strength), Reaction and Recovery are under Advanced. A pair that is no step reads "Custom" with the slider on the step that turns -6 dBFS down most alike; on the mic, the pair the voice setup set when Keep was last pressed reads "Your voice" (saved as `SavedMic.voice`, missing in older settings). A round "i" by the heading explains it, with a quiet and a loud sound before and after at the settings as they are (`InfoTip` in `views.tsx`, a top-layer popover meant to be reused). New defaults: 24 dB, 2.5:1, +5 dB, 5 ms, 120 ms (`DEFAULT_COMPRESSOR` and `effects.rs`); a saved compressor that is off with exactly the old defaults (24 dB, 4:1, +6 dB) gets the new ones on load, one that is on keeps its numbers. The engine's compressor is unchanged.

**The slider's numbers are a guess nobody has checked by ear.** They live in `soften` in `micsetup.ts` and nowhere else; listen to Game and Chat at 25, 50 and 100 % before trusting them, and to the new default Boost of +5 dB.

Checked: the table, every step reading back, "Custom" for 15 dB at 3:1, "Your voice" and both migrations in `npm run check`; the `loudness-channel`, `loudness-mic` and `mic-setup-putback` journeys and the updated compressor journeys at 1040x700 and 860x600, with screenshots of each state on Game, Media, Chat and Mic. Not run: a real installed copy's settings, and anything heard.

## The equalizer is the graph; the table waits under Advanced (2026-12-25, issue #23)

Game, Media, Chat and Mic (`Equalizer` in `views.tsx`, shared) show the graph and a footer as one card. Footer left: a closed "Advanced" fold, with "Preamp −4.7 dB" in grey beside it while closed and the preamp isn't 0. Footer right: the "i" (`InfoTip` from #22, "How to use the graph") and Undo, always there; Ctrl+Z works as before. Opened, Advanced holds the band table with Add band and Preamp (no second Undo), comes into view (`block: "nearest"`, with a 12px scroll margin so it doesn't stop half a pixel short), and scrolls the column of a point picked before opening into view. It is closed on every start, not saved, and a click on a point doesn't open it. The channel graph fills the height and keeps 200px with Advanced open; the Mic graph stays 260px. The warning row stays under the card with its reserved height. The long `.eq-help` line is gone.

On the graph: a right-click on a point (or the menu key / Shift+F10 on the selected one) opens Low shelf / Peak / High shelf / Remove, through the same `onChange` / `onRemove` as before, so Undo takes it back. It is portalled to `<body>` and kept inside the window. The wheel over a point no longer scrolls the page with it (it did on Mic): React's `onWheel` is passive, so the graph has its own non-passive listener and calls `preventDefault` only over a point.

Checked: the new journeys (`eq-graph-only`, `mic-eq-graph-only`, `eq-footer`, `mic-eq-footer`, `eq-ten`, `mic-eq-ten`, `graph-menu`, `graph-menu-keys`, `graph-menu-mic`, `graph-wheel-mic`; `drive.mjs` got real `dblclick` and `wheel` steps) and all others at 1040x700 (the graph menu and wheel also at 860x600). Not checked: the card and Advanced at 860x600 (the run was stopped), screenshots of closed, Flat on a channel and Flat, ten bands, "i" and the menu on Mic, a real mouse wheel with smooth scrolling or a touchpad in WebView2, and the context-menu key on a real keyboard (headless Chrome only).

## Remove background noise on Chat (2026-12-25, issue #20)

The Chat page has its own "Remove background noise", between its EQ and its "Loudness equalization (compressor)": a slider from Off to 100 % by 5 %, Off by default and on a double-click. It cleans what comes in from the others, which Discord's Krisp does not touch. Saved as `SavedChannel.noiseRemoval` (missing is Off, so no migration), sent as `noiseRemoval` on Chat's channel in the plan, set live by the engine like the compressor; presets, Flat and EQ off leave it alone. With the Chat device at another rate than 48 kHz it reads Off, says "Needs EarShotMixer Chat at 48 kHz in Windows" and keeps the saved value. The agent has `set_chat_noise_removal` and `get_state` shows `noise_removal_strength` on Chat. Game and Media have none: RNNoise would take their sounds for noise.

How it sounds: captured audio, then noise removal, then the compressor (so Boost does not lift the noise first), the EQ and the volume; the analyser's "before" stays on the captured audio. The mic's frame code moved to `src/denoise.rs` and both use it; a test pins the mic's output to a hash taken before the move. At 0 % nothing is touched or delayed (tested bit for bit). On, the sound is one RNNoise frame (480 samples, 10 ms) later, plus up to 479 samples when packets are not whole frames: `480 - gcd(packet, 480)`, nothing for 480-sample packets. Identical sides go through once; sides that differ each get an instance, with one gate on the louder voice probability, and go back to one pass after two seconds of agreeing.

Two things are approximations, because `nnnoiseless` cannot copy or reset a state without allocating, and the audio thread must not:
- When the sides start to differ, the second instance is not a copy of the first: it is brought up to date by replaying the last 8 frames (RNNoise's longest memory), once.
- Switching on does not start from a fresh state: the raw sound plays on while the instance runs on the current audio for the queue's delay plus 8 frames, then fades over one frame. So it takes about 90 to 100 ms to be heard after the slider moves. Switching off fades back over one frame. After the channel was silent, one silent frame flushes what the instance held of the old sound.

**Not checked on a real call:** how voices sound with it (Krisp-cleaned ones cleaned twice), several people talking at once, music, a stream, the soundboard and Discord's own sounds on Chat, whether Discord's left and right really are identical (one pass) on this PC, the latency and CPU on the device, and whether the switch-on fade is inaudible. RNNoise on synthetic signals cut white noise by 19.5 dB but simple chords by 1.3 dB, which says nothing about real music.

Checked: the engine tests in `src/denoise.rs` (0 % bit for bit, identical and different sides, packet sizes 441, 512, 100 and mixed with a steady delay, no jump switching on and off, a strength change that does not open the gate again) and the mic's hash; `npm run check` (old settings are Off, only Chat's plan carries it, rules that load presets keep it and the compressor, the tool and `get_state`); the `chat-noise` journey at 1040x700 and 860x600, with screenshots of Off, on and not at 48 kHz. Nothing was heard.

## Channels a reboot renamed back to "Speakers" (2026-12-25)

After a reboot on 2026-12-25 the main and the Chat instance of the driver were "Speakers (FxSound Audio Enhancer)" again, while "EarShotMixer Media" kept its name (seen in the registry; why only two of three is not known). The app finds channels by name, so the main one was found only through the fallback and Chat showed up as a channel called "FxSound Audio Enhancer" under its device id, without Chat's settings or the balance. The app now runs the same rename it runs for FreeSeries names (`setup.ps1 -RenameOnly`, no admin) when an instance of our driver lacks our name while another one has it (`lostNames` in `devices.ts`); a lone FxSound device nobody named is left alone.

The names on this PC were put back by hand with the installed `setup.ps1 -RenameOnly`, and each endpoint got its old name back (by id). Which free name an endpoint gets follows Windows' enumeration order, so with two reset at once Game and Chat could swap on another PC. **Not checked:** the app doing it by itself after a real reboot. Checked: `npm run check` (`lostNames`), `check.ps1`.

## A wide window centres the pages instead of stretching them (2026-12-25)

DESIGN.md capped the channel page at 1040 px, but the CSS never did: the graph took the whole width and height of the window. Every page is now one column that stops growing and is centred beside the sidebar: 720 px, the Mixer 986 px (three channels at their widest and the output; its Balance panel used to run the full width), the Log 1040 px. The graph is 360 px high at most (2 : 1); it still gives way to Advanced down to 200 px, then the page scrolls. The toolbar's controls end at the 720 px column's edge. In the default 1040x700 window the channel page went from 776 to 720 px, so the band table keeps the tighter sizes it had only under 980 px and a starter preset's five bands fit without scrolling sideways. The smallest window was already 860x600 (`tauri.conf.json`) and stays so. CSS only, with a grid and `subgrid` (Chromium 117 or newer in WebView2).

Checked on the mock backend: the `wide-window` journey, all journeys, and screenshots of the pages at 860x600, 1040x700, 1474x842 and 1900x1000.

## The Mic page looks like a channel's page (2026-12-25)

The Mic page showed the same effects as Game, Media and Chat in Settings rows under their own headings, with the EQ last. It now uses the channels' cards: the EQ first, then Remove background noise, Mic volume, Pitch and Loudness equalization as strips, from the same components (`SliderStrip`, `EffectStrip`, `CompressorStrip`). "Tune to my voice" is the last row of the compressor's strip. The microphone list, the Test mic row, the settings and the order the voice is processed in did not change.

Checked on the mock backend: all journeys (the Mic ones follow the new markup, the behaviour they check is the same; `mic-column` now measures the strips' edges and the two one-row sliders) and screenshots at 860x600, 1040x1500 and 1900x1000. Not checked: a real microphone in the installed app.

## First release: v0.3.0 (2026-12-25)

The tag `v0.3.0` is on the merge of PR #30. The release carries the installer GitHub Actions built from that commit, and its SHA-256. It is not code-signed, and there is still no in-app updater. Checked: a download without a login gives the same hash. **Not checked:** installing the downloaded file on a PC that never had EarShotMixer, and what SmartScreen says there.

## The device in use stands out (2026-12-25, issue #32)

In Devices and on the Mic page every connected device had the same green dot, and the one in use only a grey badge. Its row now has a green bar on the left, a light green tint, a green icon and a green "Active" pill (it said "Playing" and "In use"); a device that is only connected has a grey dot, an offline one stays red. "Follow the order" is muted on that row. As before, no microphone is marked while the mic is off, and no output while audio is stopped. Both lists are the one `DeviceOrder` component. The sidebar and the tray did not change.

Checked on the mock backend: the `device-active` journey and its screenshots at 1040x700 and 860x600, and all journeys. The README screenshots of both pages are re-shot. Not checked: the installed app with real devices.

## The app icon in the sidebar header (2026-12-25, issue #36)

The header showed the name over one coloured stripe per channel, which did not read as a logo. It is now the app icon (`app/src-tauri/icons/128x128.png`, 28 px) left of the name, centred in a 56 px band level with the toolbar. The stripes are gone; the squares in the list below already carry the channel colours. In the 176 px sidebar the "dev" tag of a dev build sits under the name.

Checked on the mock backend: all journeys and screenshots at 1040x700 and 860x600. The README screenshots are re-shot. Not checked: dragging the window by the icon and the name in the real app.

## Quick controls, a desktop widget and a mic shortcut (2026-12-25, issue #35)

A second small window of the same app (`app/src-tauri/src/quick.rs`, `app/src/Quick.tsx`): your outputs and microphones as icons, the one in use in green with a tick, a fault in red with a "!", names and what is wrong in the tooltips, and a button that opens the app. 148 x 149 px with two devices a row, 192 wide with three. A right-click on the tray icon opens it over the icon (it had a shortcut too, Ctrl+Shift+F7, until the owner had it removed the same day), and it closes when it loses the focus. Next to Open is the mic on / off, the same switch as on the Mic page: off is a struck-through icon on amber, and no mic is marked.

The tray icon has no menu any more. What it had besides the devices and the mic is where it was in the app: the Game preset and the EQ on the channel's page (and on their shortcuts), Stop in Devices. Quit is a button in Settings, under "Closing and quitting", in sight without scrolling. A "More" menu in the flyout with those was tried and taken out: its switches were hard to understand.

"Show desktop widget" in Settings (off by default) puts the same panel on the desktop, below the other windows. Its place is kept per monitor, and it stays whole on the work area: while it is dragged, when it is put back, and by a look once a second after a monitor, resolution or taskbar change. The owner tried a first version, 264 x 292 px with names, green pills, the mic switch and "Follow the order", and wanted all of that gone; an icon strip of 122 x 67 px was tried for the widget too, and the owner preferred the flyout's look.

Ctrl+Shift+F8 is the mic on / off. Its keys can be changed in Settings; the three old ones are fixed as before (until issue #55, below).

`App` stays the only controller: it sends the state to the small windows by Tauri event, and a click comes back with an id. The shortcuts' keys moved from Rust to `hotkeys.ts`. Settings gained `hotkeyKeys` and `widget`; older ones load with the defaults. The mics are now listed at every start, also with the mic off, and with the widget on the devices are looked up every 30 s, so that "offline" is true there too. What that lookup costs is not measured.

Checked on the mock backend: the `flyout`, `flyout-faults`, `widget`, `hotkeys` and `quit` journeys. Checked with the first version in a development build on Windows 11, one 3440x1440 monitor at 100 %, audio stopped: the flyout opens above the taskbar with the focus, and closes on Escape and when another window gets the focus; the widget starts without taking the focus, stays right above the desktop and returns to its saved place. Checked in the installed app: a right-click message to the tray icon opens the flyout over it, and the widget comes back whole when it is pushed over the left, right or bottom edge. Each small window adds a WebView2 renderer of about 40 MB private memory; the flyout's is made the first time it opens and then kept.

**Not checked:** the Quit button in the installed app, the icon in the tray's overflow, several monitors or scaling other than 100 %, a taskbar that hides itself or sits elsewhere, Win+D (Windows may hide the widget with the rest), and a game in exclusive fullscreen. The widget is probably listed in Alt+Tab.

## Even device rows and short names (2026-12-25, issue #39)

A device row in Devices grew by a line for each preset it loads, and long Windows names wrapped: the G535 row was about 98 px high, the one under it about 50. Every row in Devices and Mic is now 56 px. The presets are small labels on a second line, in their channel's colour, "+N" when they don't fit; a click lists them with Remove. "Follow the order" moved from the row to the line under the list. The battery (issue #40) will go in front of the presets; nothing is drawn for it yet.

`shortName` (devices.ts) now also drops "(R)", a known maker's name and "Gaming Headset", as long as a model is left: "Headset Earphone (Logitech G535 Gaming Headset)" is "G535", "Focusrite USB Audio" stays whole. When two listed devices would read the same (Realtek's speakers and its digital output), both keep their Windows name. It is used on every page, in the sidebar, the flyout and the desktop widget, with the full name in the tooltip. The headset's model is matched against the full name, and the MCP agent's `get_state` now gives the full Windows name of the output instead of the short one. The list of makers is written by hand; one that isn't in it keeps its name.

Checked: `npm run check` (names, how many labels fit), and on the mock backend the `device-rows` journey at 1040x700 and 860x600 and all journeys. The README screenshots of Devices and Mic are re-shot. **Not checked:** the installed app with real devices.

The owner also had "Stop" and "Refresh devices" removed from under the list; "Start" is still there while audio is stopped. Quit is now the only way to stop the processing. Until now the lists were read again only while something was wrong, so a newly plugged device needed Refresh. With Devices or Mic open, both lists are now read when the page opens and every 5 s, not while the window is in the tray (the `device-plugged` journey). **Not measured:** what that costs with the page open.

## Quick controls: a header, "Mic live" and two icons a row (2026-12-25, issue #45)

The flyout and the widget have a header with the app icon, the name and a gear that opens the app; the Open button is gone. The mic switch runs across the panel and says "Mic live" (green dot) or "Mic off" (red dot, text and border, struck-through icon) instead of an amber icon. When the mic is switched on but not live it says "Mic failed" or "Mic starting", because "live" would be wrong then.

A row shows two devices at most, then "+N". The one in use takes the second place when it isn't the first. "+N" opens a list of all of them by name inside the panel, one list at a time; Escape or a pick closes it. The labels are above the icons, so the header is the widest part and the panel is 141 x 198 px with one device or with eight (427 px tall with a list of eight open). Long names are cut in the list and whole in the tooltip.

The widget's list opens upwards when there is no room below, and closing it puts the widget back where it was. Those moves are not saved as its place.

Checked on the mock backend: the `flyout`, `flyout-1`, `flyout-2`, `flyout-3`, `flyout-8`, `flyout-faults` and `widget` journeys. Checked in a development build on Windows 11, one 3440x1440 monitor at 100 %, audio stopped, eight made-up outputs: a widget 32 px above the taskbar stays whole on the work area with the list open, returns to the same pixel twice, and its saved place does not change; each of those moves came back from Windows with exactly the position we had set, which is how they are told from a drag.

**Not checked:** the flyout's list in the real window over the tray icon, dragging the widget with a list open, scaling other than 100 %, several monitors, and the installed app.

## A guided check for headsets without a table (2026-12-25, issue #41)

Devices says, for a headset EarShotMixer can't read, that it doesn't know whether the headset says when it is switched off, and offers a check. The page walks through nine timed steps (leave it on, off and on twice, charger in and out twice) with a big instruction, a countdown, a beep and "Get ready" five seconds before the next one. Meanwhile `src/learned.rs` listens to the receiver, the Windows device list and the microphone level, and sends nothing. A sign counts only if it came both times. Off and on, charging and the battery level are looked for separately, and "Use what was detected" turns on only what goes with each: output and mic follow the headset the way they follow the Nova Pro, a charging mark, a battery chip with one notification at 20 %. For what wasn't detected nothing is shown. Plugins lists the headset, what it tells, and "Stop using". The report goes to the clipboard, and the button opens an empty GitHub issue. How it learns: docs/headsets.md.

What it won't claim: a level in a maker's own format (one check sees one level, so only a field the device declares as its battery counts), and a silent microphone on its own, because a muted one looks the same. I expect few USB headsets to declare a battery field; that is a guess.

Left out of the mockup: "Save as a file" (the report can be copied). The Bluetooth battery level Windows knows isn't read either.

Checked: the learning on the owner's G535 capture of the same day (tests in `learned.rs`), and the USB ids and the receiver's two collections found from the G535's audio endpoint on the real PC, opened and closed without reading; its descriptors declare no battery. The page on the mock backend, five journeys. **Not yet seen on hardware:** a whole check from the page, a headset that tells charging or its level (both learned only from made-up messages and a made-up descriptor), the notification, the microphone level going silent, a Bluetooth headset, any headset but the G535, and whether receivers that say nothing until asked are common.

## The sidebar marks the device in use the same way (2026-12-25, issue #47)

The device buttons under "Playing on" and "Mic live" marked the chosen one in grey, beside a Devices row that is green. While audio plays (or the mic is live and without an error) the chosen button now has the row's light green tint, a green icon and a 3 px green bar under it. Stopped, reconnecting or with the mic off it keeps the grey look, because nothing is playing. Both rails are the one `StatusBlock`; the "+N" list did not change.

Checked on the mock backend: the new `rail-live` journey (output grey before Start and green while playing; mic green while live and grey when it failed) at 1040x700 and 860x600, and all journeys. The README screenshots are re-shot. **Not checked:** the installed app with real devices, and the look while reconnecting.

## Logitech G535 and the battery chip (2026-12-25, issue #40)

The second headset table, `src/headsets/logitech_g535.rs`: battery, charging, and switched on or off. New shapes in a table: a single bit, a voltage of two bytes with a percent curve, and Charging. The curve is HeadsetControl 3.1.0's. While it charges and for 60 s after there is no percent, because the voltage is the charger's. Bytes, sources and what isn't known are in `docs/headsets.md`; `examples/g535_probe.rs` is what captured them.

Switched off, the output and the mic each move to the next device in their own list and come back when it is on again. That needed no new option: the engine's `Presence`, `pickMic` and the two "switch automatically" settings did it already for the Nova Pro. A device that is behind another in its list changes nothing there (the owner talks into a camera and listens on the headset, so only the sound moves). A line under each switch now says that it reacts to this.

The battery is a small mark with the figure (option B of the owner's mockups) beside "Playing on", in the rows of Devices and Mic, in the Mixer's Output and in the quick controls; the MCP agent's `get_state` has it too. The Nova Pro's battery uses the same mark. At 20 % Windows shows one notification, for any headset with a battery; it comes again only after the headset was seen charging or at 50 % or more, and the settings remember that over a restart (`lowTold`). The mark, the 20 % rule and the notification are the same code for a headset with a table and for one the guided check (issue #41) learned to read (`headset.ts`); they replace what that check had of its own.

Checked: `cargo test` with the captured bytes, including a run of the watcher and the `Presence` answer; the notification rule in `npm run check`; the UI on the mock backend at 1040x700 and 860x600 (`battery`, `battery-flyout`, `headset-off`, `battery-plugin`; `headset-check` for a learned headset).

Checked in the installed app on the owner's PC: the G535 is found, its level stands in the sidebar and in Devices, and with the headset off the sound is on the speakers, the mic on the camera and the app says "G535 is off". The log also shows the output moving away and back twice; what set that off was not recorded.

**Not checked:** the real notification, the 60 s (a guess: 27 s after unplugging it still read some 5 % too high), the percent beyond one comparison with G HUB (78 %), running without G HUB, out of range, auto-sleep, an empty battery, and charging while the headset is off. The percent wavers by a few points, since the voltage does; it is shown as it is. With a Nova Pro base station plugged in as well, only the Nova Pro is followed.

## The battery under the icon, and "Headset off" (2026-12-25, issue #49)

A headset's icon has a 2 px bar under it, as long as its battery is full: in the sidebar, in the rows of Devices and Mic, in the flyout and the widget, and in the lists behind "+N" (option B of the owner's mockup). The bar is amber at 20 % or less, otherwise white; the mockup's pale amber under 50 % and amber icon are left out, as the issue asks. While it charges there is a bolt and no level, also for a headset that does know its percent then. It is drawn by `DeviceIconSvg` from the same `Battery` as the chip, so a learned headset that reports a level has it too. The mic rows know the battery now as well; the chip in the quick controls stays on the Output row only.

A headset that is off and still the one in use, because switching is off or there is nothing else, was green on its mic (Windows keeps that open), and its output said "Reconnecting" or a red "No sound". Both now say "Headset off" and nothing about them is green: sidebar, Devices, Mic, flyout and widget. Audio that was stopped by hand still says so.

Checked on the mock backend: `battery-bar` and `headset-off-selected` at 1040x700 and 860x600, and all journeys. The README screenshots are re-shot. **Not checked:** the installed app with a real headset, the real flyout and widget windows, a real charger, a screen reader, and display scaling other than 100 %.

## An import says which filters it left out (2026-12-25, issue #52)

Importing an Equalizer APO file dropped filters EarShotMixer has no type for (high-pass, notch and so on) without a word. The supported ones are still imported, and the preset menu now stays open with a notice: how many were left out and of which type. A peak or shelf without a readable frequency or gain counts too, as "incomplete". Filters that are OFF and Room EQ Wizard's empty "ON None" slots don't. Lines written `Filter:` without a number, which the engine's parser ignored, are read now. No filter type was added.

Checked: the parser in `cargo test`, the words in `npm run check`, and the `preset-import` journey on the mock backend, on the channel's page and in the Mixer. **Not checked:** the installed app with a real file picker, and a screen reader. Other Equalizer APO commands in a file (`GraphicEQ:`, `Include:`, `Channel:`) are still ignored without a notice, and so are filters an AutoEq correction might hold that EarShotMixer can't use.

## Every shortcut can be changed (2026-12-25, issue #55)

The EQ and preset shortcuts have the Change button the mic's had, with the same rules: Ctrl or Alt with a letter, a digit or an F-key, and not the keys of another of our shortcuts. So "Taken by another app" now has a way out. The picked keys are in `hotkeyKeys` as before, so settings need no migration.

Checked: `npm run check`, and the `hotkeys` and `hotkeys-all` journeys on the mock backend. **Not checked:** the installed app, real keys registered with Windows, and keys that another program really owns.

## Unreadable settings are kept (2026-12-25, issue #54)

Saved settings that couldn't be read made the app start empty, and the first save wrote over them. Now `localSettings` (`store.ts`) first copies them as they were to `freeseries.unreadable` in the same Local Storage (then `.2`, `.3`: an earlier copy is never replaced), and a notice above every page says so, also after a restart, until it is dismissed. "Copy the old settings" puts them on the clipboard. When there is no room for a copy, the old settings stay in place and nothing is saved, at every start until there is room. JSON that isn't an object (a list, a text) counts as unreadable too; it used to start empty the same way.

Checked: `npm run check` (cut off, not an object, broken inside, no room) and the `settings-unreadable` journey on the mock backend. **Not checked:** the installed app, and how settings got damaged in the first place: nobody has seen it happen. If WebView2 itself loses its Local Storage, there is nothing to copy and no notice. There is no way to load a copy back in the app.

## Export and import of all settings (2026-12-25, issue #60)

Settings has "Export and import" (variant B of the owner's mockup). Export downloads one JSON file with everything the app saves: presets, corrections, app rules, devices, mic, shortcuts and the rest. Import reads such a file, says in a popover on its button what is in it, and replaces everything only after "Replace settings". The app then starts over from the new settings without a restart, so a playing sound stops for a moment, and Undo and the Log page begin empty.

Not in the file, and left alone by an import: the agent's switch and its token (a secret), whether audio runs, a cable picked by hand, and the note about unreadable settings (issue #54). Start with Windows is Windows' own setting and isn't in it either. Devices on another PC are found by their Windows name, as after a re-detection; one with another name shows as offline. The file goes through the same migrations as saved settings, then every part the pages rely on is checked for its shape (`importSettings` in `store.ts`), because a damaged file would otherwise be loaded at every start. While unreadable settings are still in place for lack of room, an import is refused too.

Checked: `npm run check` (a round trip, what stays out, 17 bad files), the `settings-file` journey at 1040x700 and 860x600, and the development build in its real WebView2: the file landed in Downloads, and importing it again changed nothing. **Not checked:** the file picker by hand, a second PC, an import while real audio plays, letting go of an app that the file puts on no channel, and a screen reader.

## A new version is noticed (2026-12-25, issue #59)

Settings has "Updates" above About (variant B of the mockup, moved down by the owner): a "Check for updates" button and "Check automatically once a day", off by default. Both ask GitHub's API for the latest release and compare its tag with the running version. "Up to date" is plain grey text. A newer version is an amber notice with a link to the release page, and an amber dot on Settings in the sidebar that stays through restarts until the app is updated. Nothing is downloaded or installed.

The app went online only for headphone presets before, so nothing is asked without the button or the switch, and About says so. The switch and the last answer belong to this PC: they are not in an exported file, so an import can't switch the check on. With the switch on, an answer is good for 24 hours; without one it tries again every hour while the app runs. The link is a fixed address, not one from GitHub's answer.

Checked: `npm run check` (comparing versions, odd tags, when a check is due) and the `updates` journey at 1040x700 and 860x600, on the mock backend. GitHub's answer was looked at with curl: it allows requests from the app's origin, and the latest release is v0.3.0. **Not checked:** the request and the link in the real app, a check after 24 hours of running, GitHub's limit of 60 requests an hour per address, and a screen reader.

## Setup makes itself the Windows default (2026-12-25, issue #57)

Step 2 of setup sent people to Sound settings. Now it happens by itself, right after the device is installed: whoever installs it wants to use it (the owner's decision, after a mockup with a button). "Open Sound settings" is offered only in a notice when Windows still plays elsewhere. It uses the same `IPolicyConfig` call as the hand-back. A device picked for calls alone stays where it is.

Whoever made EarShotMixer the default and quit before the first Start was left with a silent PC, because the hand-back only knew outputs the engine had played on. The output Windows had is now written to `handback.json` before the install (Windows may move its default to a new device by itself), so Quit and the watchdog give it back, and the first Start takes the default again. A development build never takes the default: it has no hand-back, so its setup shows the notice.

Checked: `cargo test --lib` in the shell (claim, quit, first Start, a default that moved during the install, on a fake Windows) and the `setup` journey on the mock backend. **Not checked:** a real first install in the installed app, a real quit or crash before the first Start, whether Windows moves the default during the install, a Windows that refuses, and a screen reader.

## The export says where it went (2026-12-25, issue #68)

After an export, Settings says "Saved to Downloads as" the file's name, with "Open folder", until the next export or import or until the page is left. The same line replaces "Export it first" in the import question. The shell now writes the file itself (`save_export`) instead of WebView2's download, which couldn't tell the page the name it used: a taken name gets " (1)" and the message shows that name. A file that can't be written says why; before, the button said "Exported" either way.

Checked: `cargo test --lib` in the shell (taken names, a name that is a path, a missing folder), the `settings-file` journey at 1040x700 and 860x600, and the development build: with three exports of that day in Downloads it saved " (3)", said so, and "Open folder" opened Downloads. **Not checked:** the installed app, a Downloads folder moved elsewhere or one Windows refuses to write to, a full disk, and a screen reader.

## The agent's get_state catches up (2026-12-25, issue #70)

The MCP tools were compared with what was merged up to #69. `get_state` now has `headsets`: every headset whose battery or power switch is followed, learned ones too, with its level, "Charging" or "Off". A headset that was switched off looked like no headset before. It has `level`, Headroom or Loud, and with Loud `loudest_point_db` and the warning of `set_eq` count without the preamp cuts, as the engine plays. While the app can't save (unreadable settings with no room for a copy, issue #54), `get_state` and `save_preset` say so. There is no new tool: export, import, shortcuts, setup and the check for updates stay with the person.

Checked: `npm run check` and the `agent-state` journey, which asks the app's own handler on the mock backend. **Not checked:** the endpoint of the installed app, a real headset switched off, and a learned headset.

## The Mic page's sliders take one row each (2026-12-25, issue #71)

Mic volume, Remove background noise and Pitch, in that order, are one row each (variant C of the mockup). Noise and Pitch end in a switch that remembers the slider's value; before, noise was off at 0 and Pitch had a second row and a Reset button. Mic volume and Pitch say "4 dB quieter" and "45 lower" instead of a sign, with a tick in the middle. Every slider in the app already went back on a double-click, so nothing changed there.

The mic EQ lost its preamp. In `mic.rs` the voice goes through the compressor, then the volume, then `eq.process`, which starts with the preamp, then the bands and the limiter: two plain gains in a row, so the preamp could do nothing that Mic volume can't. A saved preamp is added to Mic volume on load, held to its -12 to +12 dB, so only a sum outside that range sounds different. The "Loudest point" warning stays for the bands' boosts, counts Mic volume in, and its link lowers Mic volume. For an agent, `set_mic` has `volume_db` in place of `preamp_db`, and no longer turns the voice down to make room for its boosts. The channels keep their preamp.

Checked: `npm run check` (the migration, the agent) and the journeys `mic-rows`, `mic-migrate`, `mic-effects`, `mic-eq-footer`, `mic-column` and `reset-mic` on the mock backend. **Not checked:** the sound on a real microphone, an update of the installed app with a saved mic preamp, and a screen reader.

## A volume for the whole output (2026-12-25, issue #74)

The Mixer's Output card had a meter and nothing to move. It now has the channels' fader, dB value and Mute (variant A of the mockup), over everything EarShotMixer plays: one volume for all outputs, saved and exported as `outputFader`. The owner left it out of the quick controls.

In the engine it is one gain at the very end (`Dsp::apply_volume`, both backends): after the correction and the limiter, so it can't clip and doesn't change how hard the limiter works, and with the EQ off too. It only turns down, 0 dB is the most, and a change ramps over one block. The Windows volume is only read, as before (`windows_gain` in `native.rs`), and the two add up. The meter shows the level after it; the analyser and the agent's `listen` measure before it, so a low volume doesn't sink the curve. It turns the ear test down too. While the Output is silent the ear test doesn't start and says why, and a channel's page and the blind comparison say "Output is muted" with "Unmute it". `get_state` has it as the output's `volume_db`.

As with the channels' faders, quitting EarShotMixer takes it away: apps then play straight to the output at the Windows volume, which can be a jump up.

Checked: `cargo test` (the gain starts at full, ramps, stays, never boosts), `npm run check` (`get_state`, settings from before, a damaged file) and the `output-volume` journey on the mock backend. **Not checked:** the sound on a real output (clicks while dragging, the level against the Windows volume), the installed app, a real agent, and a screen reader.

## The Balance says what it does in words, and one way to reset (2026-12-25, issue #76)

The Mixer's Balance had a scale with a minus on both sides, and it wasn't clear which side it turned down. It is one row now (variant B of the mockup): each side says "Normal", "6 dB quieter" or "Silent" under its name, and a turned-down channel says the same under its level. The arithmetic is unchanged. The panel is shorter, which the channels get, and the hint about dragging apps under it is gone; an app's own label still tells a screen reader that the arrow keys move it.

The whole app was checked for one rule: a double-click resets any slider and its tooltip says "Double-click to reset (value)"; a Reset button stands only where it resets several sliders at once. Balance had a button for one slider (removed) and no value in its tooltip; the channels' and the Output's faders said "Double-click for full volume". The sliders on the Chat and Mic pages followed it already, Loudness equalization keeps its button for its six sliders, and the flyout, the desktop widget, Devices, Plugins and Settings have no sliders. Without a mouse, the arrow keys bring Balance back to the middle.

Checked: `npm run check` (the words) and the `balance-with` journey at 1040x700 and 860x600, on the mock backend. **Not checked:** the panel in the real app, the ChatMix dial moving it, and a screen reader.

## The Output stands apart from the channels (2026-12-25, issue #78)

The Output looked like a fourth channel. It is now beside the channels at the full height of the page (variant C of the mockup), one step lighter, with an arrow from them to it, and lists the channels where a channel lists its apps. Each shows the level it arrives at: its volume less what the Balance takes off, or "Muted". The Balance ends where the channels do, because it acts only on them, and its "Game" and "Media" have their channels' colours. The page's column is 1010 px instead of 986, for the wider gap. Nothing in the engine changed.

Checked: the `output-master` journey at 1040x700 and 860x600 and `wide-window`, on the mock backend. **Not checked:** the page in the real app, and a screen reader.

## Reset is a quiet link (2026-12-25, issue #80)

The Reset of "Loudness equalization (compressor)", on the channel pages and the Mic page, was the only Reset button left. It is a muted text link in the same place now (variant B of the mockup), and it is there only while one of the six numbers, the ones in the closed "Advanced" included, differs from its default. The head keeps its height, so nothing below moves. The tooltip says "Reset to default"; after a reset the focus goes to the effect's switch. What it does is unchanged.

One wording in the whole app: a control that puts values back to their defaults says "Reset", and "default" is only a noun or a state ("your default output"). Every page, the flyout, the widget, Settings and the agent's descriptions were checked; no other control needed a change. "Put back" at the end of the voice setup is "Undo" now, a quiet link beside Keep (variant A of its mockup): it goes back to the values from before the setup, not to the defaults, and "Undo" is the app's word for that everywhere else. What it does is unchanged.

Checked: the journeys that use Reset and the voice setup, at 1040x700 and 860x600, on the mock backend (default, changed, hover, keyboard focus, off). **Not checked:** the real app and a screen reader.

## Battery notifications at several levels (2026-12-25, issue #82)

One notification at 20 % was all there was. Each headset in Plugins now has "Windows notification at" with checkboxes for 20, 10 and 5 % (variant A of the mockup): the Arctis Nova Pro, the G535, and a learned headset that tells its level. Only 20 % is ticked to start with; none ticked is no notifications. Each level is said once per discharge, also over a restart, until the headset was seen charging or is half full again. When several were passed at once only the lowest is said. Ticking a level the battery is already under notifies at once. The titles go from "low" over "very low" to "almost empty". The amber colour stays at 20 %, whatever is ticked.

The Arctis reports its battery in eighths, so near the end there is only 25, 13 and 0 %: 20 % warns at 13 %, and 10 % and 5 % warn together at 0 %. Its page says so, worked out from the table (`battery_steps` in `Features`).

Saved and exported as `batteryAlerts`, by the headset's name. `lowTold` holds the lowest level said per headset instead of a list of names; the old list is read as "said at 20 %". The agent's `get_state` has no notification settings and got none.

Checked: `npm run check` (the rule, old settings, damaged files), `cargo test` (the steps come from the table) and the `battery-alerts` and `headset-check` journeys on the mock backend. **Not checked:** the real notification and its titles, a real discharge past 10 and 5 %, whether an Arctis still says 0 % before it switches off, and a screen reader.

## The headset check starts from Plugins, for any output (2026-12-25, issue #84)

The guided check was offered only in Devices, for a headset that was neither known, learned nor hidden. Plugins now has "Detect headset features" (variant A of the mockup), which lists every output that is plugged in, added or not, and marks the ones with a plugin and the learned ones. Plugins stays in the sidebar when nothing was recognised, because that is when the button is needed. The check closes to the page it came from. The link in Devices reads "Detect its features".

A headset with a plugin can be checked for a report. The page says so and offers nothing to turn on: the engine leaves those to their plugin, whether or not it is the one plugged in that the app follows. Checking a learned headset again compares the result with the one in use; a different one replaces it only when the user picks it.

What wasn't found reads "Not compatible" instead of "Not detected". A missed step ends the same way, so the page says that and keeps "Check again", which starts the whole check over; a single step can be restarted only while it runs.

Checked: `npm run check` and the journeys `detect-features`, `detect-plugin`, `detect-no-plugin` and `headset-check*` on the mock backend, the first three also at 860x600. **Not checked:** the real app, a check of a real G535 or Arctis while its plugin reads the same receiver, a second check of a real learned headset, and a screen reader.

## The README is a product page (2026-12-25, issue #86)

The README is short now. Its detail moved to `docs/guide.md`, the build steps to `docs/development.md`. Its pictures live in `docs/images/` and come from the `readme` journey, which replaces `tools/readme-shots.mjs`; `drive.mjs` got a `size` step and `SCALE` for it. The headphone correction in the pictures is a made-up curve, because the real one would be a download.

Checked: `check.ps1`, the journeys, and the README's claims against the code. **Not checked:** the installer, the hardware claims, and the latency figures, which are carried over from the measurements above.

## The mic's warning listens to the voice (2026-12-26, issue #88)

"Loudest point is +10.4 dB above full scale" on the Mic page was the EQ curve's highest point plus Mic volume: true for a full-scale sine at that frequency, not for a voice, and blind to the compressor in front of the EQ. The notice now shows when the voice itself went over full scale, says by how much, and goes 10 s after the last time or when a mic setting changes. Its link lowers Mic volume by that much and 1 dB more, to the mic limiter's knee at -1 dBFS. For it `Settings::meter` is read before the limiter; the page's meter still ends at 0. An agent's `loudest_point_db` for the mic stays the curve's, and `get_mic` says so.

Measured offline through the engine's own code (noise removal 0.8, pitch -60 cents, compressor -28 dB, 3.5:1, +3 dB, an EQ with +10.4 dB at 130 Hz, volume 0), with synthetic speech from two Windows voices scaled to a peak at the mic; the throwaway example is not in the repo. Peaks of -12, -6 and 0 dBFS at the mic reached the limiter at -14.1, -11.7 and -9.0 dBFS (David) and -12.5, -9.6 and -6.5 dBFS (Zira). With the compressor off: -10.2, -4.2 and +1.8, and -8.5, -2.5 and +3.5. So boosting by 10.4 dB raised the speech's peak by at most 5 dB.

The channels keep the calculated warning, because music does come close to full scale. With Level on Loud it is hidden: the engine skips negative preamps then (a +6 dB band reached the limiter at +6.0 dBFS with a preamp of 0 and of -6 dB alike), so its "Lower preamp" link changed nothing anyone heard, and Loud counts on the limiter anyway.

Checked: `npm run check` and the `mic-eq-footer` and `eq-loud-notice` journeys on the mock backend. **Not checked:** a real voice on a real microphone, and the installed app.

## The channels' warning listens to the mix (2026-12-26, issue #90)

What #88 did for the mic, for the outputs. The notice on a channel's page was the curve's loudest point; now it shows when the mix itself went over full scale right before the limiter, says by how much, and goes 10 s after the last time or when something that shapes the mix changes. `Dsp::levels()` got three more meters for it: each channel without its EQ, the sum before the correction, and the mix before the limiter. The first two decide the advice. "Lower preamp" (by the overshoot and 1 dB more, to where the limiter starts) shows only when the mix without this channel's EQ and the correction would be over by less than half as many dB; otherwise the notice names the Boost, when it is on, or the channel volumes. That is an estimate from peaks that need not fall together. With Level on Loud there is still no notice.

The limiter now runs with the EQ switched off, because the compressors and the sum of the channels go on. So the bypass is no longer untouched above -1 dBFS. Both backends share this step (`Dsp::finish`).

The automatic preamp stays the curve's, because it has to be right before anything plays. The search for the loudest point (`peakDb`, now one function for the page, the agent and the ear test) looks at the bands' centres too: +6 dB at Q 10 read up to 2.2 dB low below 10 kHz before. A shelf's bump lies beside its centre: at Q 3 close to 20 kHz it can still read 0.8 to 1.1 dB low, more at Q 10.

An agent gets `peak_before_limiter_db` from `listen` (the whole mix) and `listen_mic`, and every tool that returns `loudest_point_db` says it is the curve only. The page and the agent can read the meters at the same time (`shareLevels`): reading one starts it over.

Checked: `check.ps1` and the journeys, `eq-loud-notice` and `eq-over-other` among them, on the mock backend. **Not checked:** real music or a game on a real device, the installed app, and a real agent over the endpoint. The overshoots that led here (+4.9 dB from a Boost on a Flat channel, +6.0 dB from two loud Flat channels, both without a warning; a warning of +6 dB at -0.9 dBFS) were measured offline before the change, not repeated after it.
