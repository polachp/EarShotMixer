# EarShotMixer

A free, open-source alternative to SteelSeries Sonar for Windows: a parametric EQ, a Game / Media / Chat mixer, headphone correction from AutoEq and a cleaned-up microphone. No account, no ads, no telemetry, and it works with any headset.

The EQ sits after Dolby Atmos for Headphones or DTS Headphone:X, so you keep the spatial sound you already paid for. SteelSeries tells you to switch it off to use Sonar's own spatial audio, and Equalizer APO is skipped for spatial streams.

![The equalizer](docs/screenshots/equalizer.png)

## What it does

- **Parametric EQ** on everything you hear, drawn and dragged on a live spectrum: double-click to add a band, drag it, scroll over it for its width, right-click it for its type or to remove it. Peak and shelf bands, preamp, a peak limiter; the exact numbers wait in a table under Advanced. One switch bypasses it on every channel. "Loud" plays boosted presets at full level instead of turned down by their preamp. Import and export are Equalizer APO text, so AutoEq presets load unchanged, and Peace's as far as they use peaks and shelves.
- **Presets** sit in a menu on the channel's page and in its Mixer strip: built-ins, yours, import (it says which filters of a file it had to leave out), blind comparison. A curve you tuned and never saved is kept under a name of its own when something loads over it.
- **An EQ per game**: tie a preset to an app. It loads when the app opens, and the channel goes back to the sound it had when the app closes.
- **Mixer**: Game, Media and Chat channels, each with its own volume, EQ and "Loudness equalization (compressor)": two sliders, Soften loud sounds and Boost, so quiet sounds come up and loud ones are held down, with the rest under Advanced. Chat also has "Remove background noise" (off by default): RNNoise on the others' voices, for a friend whose fan or keyboard Discord lets through, since Discord's Krisp only cleans your own mic. It can also dull music or a stream on Chat, needs EarShotMixer Chat at 48 kHz, and adds 10 ms on Chat while it is on. Drag Discord onto Chat and Spotify onto Media; EarShotMixer pins them there and puts them back after a restart. The volume keys, the taskbar slider and mute move everything EarShotMixer plays, because they act on EarShotMixer Main, the Windows default; a channel's own slider in the Windows mixer moves that channel alone. The Output, beside the channels, lists what each of them sends into it and has a volume of its own over everything EarShotMixer plays, which leaves the Windows volume where it is.
- **Headphone correction** per output from the AutoEq database, downloaded when you pick your model. Your presets sit on top of it.
- **Outputs that follow you**: an ordered list of headphones and speakers. Headset off, audio moves to the monitor and its EQ; headset back, audio moves back (for a headset with a plugin, see below; others stay in use for as long as Windows lists them). An output can also load a preset of its own into a channel whenever it starts playing ("On this device" in the preset menu).
- **Blind A/B**: two presets as 1 and 2 in a random order, the louder one turned down to match, swapped with Space. Louder nearly always sounds better, so this is the fair way to pick.
- **Ear test** (Devices): noise bands against a 1 kHz reference, matched by ear, compared with how a typical ear hears (ISO 226). It measures your headset on your ears, pads and all, and the result can be saved as a preset.
- **Microphone**: the same ordered list as the outputs. Pin the one you want, or let it fall to the next when a headset goes off. RNNoise removes background noise, with a switch and a strength slider, mic volume from -12 to +12 dB (Windows' slider on EarShotMixer Mic stays at 100 %), a pitch shifter (up to 300 cents either way), "Loudness equalization (compressor)", the same two sliders, which can also tune themselves to a few takes of your voice (with a Reset), a mic EQ (its preamp is the mic volume), and "Test mic" to hear yourself as others will. Discord and games read a virtual microphone called EarShotMixer Mic.
- **Headset plugins**: the Arctis Nova Pro Wireless base station shows battery, mute and the dial, and its OLED can show the time, the battery and the preset you have on. The Logitech G535 shows its battery, the charger and when it is switched off. For other headsets a guided check (Plugins, "Detect headset features") listens while you switch the headset off and on; it looks for off and on, charging and the battery level separately, and turns on only what the headset really tells: sound and mic that follow it, a charging mark, the battery level. It sends the headset nothing, and many headsets tell only some of this. The battery stands beside the device in the sidebar, Devices, Mic, the Mixer and the quick controls, and as a small bar under its icon, and Windows shows a notification at 20 %, 10 % or 5 %, as you pick for each headset in Plugins (20 % alone to start with).
- **Tray, hotkeys, start with Windows.** Left-click the tray icon for the app, right-click it for the quick controls. In the window, each output and mic has an icon (picked in Devices and Mic) at the foot of the sidebar: one click switches to it from any page. The global shortcuts (previous and next Game preset, EQ on / off, mic on / off) work in any app, and Settings changes the keys of each.
- **Quick controls**: a small panel over the tray icon with your outputs and microphones as icons, one click to switch; point at one for its name. With more than two, "+N" lists them all by name. A button says "Mic live" or "Mic off" and switches it, and the gear opens the app. Right-click the tray icon to open it; it closes when you click elsewhere. The same panel can sit on the desktop, below your other windows (Settings, "Show desktop widget", off by default). Ctrl+Shift+F8 turns the mic on and off in any app. Quit is in Settings too.
- **Export and import**: all your settings in one file (Settings), for a new PC or as a copy. Importing asks first, then replaces what you have.
- **Tells you about a new version**, if you want it to: a button in Settings, or a daily check that is off by default. It asks GitHub for the latest release and links to it; nothing is installed by itself.
- **An AI agent can tune it.** A local MCP endpoint, off by default, lets Claude Code read the spectrum (the whole mix, or one channel before or after its EQ), hear the mic as a spectrum, work out and save curves without applying them, run a blind A/B, read your ear test, and set the EQ with you. `get_state` shows whether spatial sound is on, the headset's settings and its battery, or that it is switched off.

<img src="docs/screenshots/quick.png" width="141" alt="Quick controls: outputs and microphones as icons, the ones in use in green, and a Mic live button">

![The mixer](docs/screenshots/mixer.png)

Game and Media each have their own volume, EQ and apps; Chat is one more device you add when Discord should have its own fader. The balance slider, and the ChatMix dial on a supported headset, answer one question: more of the people, or more of everything else? Chat on one side, Game and Media together on the other; the far side only ever gets quieter, and each side says by how many dB. The Output column has the volume and Mute for all of it, one for every output, and meters the mix that reaches your headphones.

![Devices](docs/screenshots/devices.png)

Outputs in your order of preference: the top one that is online plays. The warning appears when spatial sound is on for the EarShotMixer device and for the output as well, which would make the sound spatial twice.

![The microphone](docs/screenshots/mic.png)

Switch off the headset and the next microphone goes live by itself. Noise removal, volume and the mic EQ carry over.

![Blind A/B](docs/screenshots/blind.png)

The names stay hidden until you have picked.

## How it works

```
games and apps → "EarShotMixer" virtual device (Atmos / DTS on, if you use it)
              → WASAPI loopback → Rust engine: per-channel compressor, EQ and volume, mix, correction, limiter, output volume
              → your headphones or speakers
real mic → RNNoise → pitch → compressor → EQ → VB-CABLE → "EarShotMixer Mic" in Discord
```

The virtual device is FxSound's Microsoft-signed driver, unmodified, so there is no test-signing and no driver of our own. The engine is a user-mode Rust process; the window is Tauri and React, and closing it leaves the audio running in the tray. While audio runs EarShotMixer is the Windows default output, and it hands the default back when it stops, quits or crashes.

Added latency, measured with `examples/latency.rs` in `render` mode: about 35 ms on every route, headset or monitor, on either backend. That mode's reference is the noise itself rather than a loopback, which flatters some routes by about 25 ms. Roughly 25 ms of the 35 is structural: a second pass through shared-mode WASAPI at its 10 ms period, plus the virtual device's own tap. The rest is the 12 ms cushion and the queue. Opening the output in exclusive mode takes about 31 ms off; that is measured and not shipped, because it locks every other app out of the device. The mic path is about 115 ms, most of it in VB-CABLE.

## Install

Download the installer from [the latest release](https://github.com/polachp/EarShotMixer/releases/latest) (Windows 11, x64). It is not code-signed, so SmartScreen may warn: More info, then Run anyway.

Run the installer, open EarShotMixer and let Setup install the virtual audio device (one admin prompt) and make it the Windows default output. For the microphone, install [VB-CABLE](https://vb-audio.com/Cable/) and reboot; EarShotMixer renames its ends so the right one is obvious. Leave spatial sound off on your real headphones and on for the EarShotMixer device.

To build it from source instead:

```
# needs Rust (stable), Node 22+ and the Tauri 2 prerequisites (WebView2 ships with Windows 11)
cd app
npm install
npm run tauri build      # installer under app/src-tauri/target/release/bundle/nsis
```

`npm run upgrade` builds and installs a new version over the old one, keeping your settings.

## Develop

```
cargo test                            # 37 tests: EQ math, mixing, routing, headset protocol, mic, compressor and pitch
cd app && npm run check               # curve math, agent protocol, tray menu, device order, ear test, mic voice setup
cd app/src-tauri && cargo test --lib  # 5 tests: token auth, elevation, handing the Windows default back
cd app && npm run tauri:dev           # a "EarShotMixer dev" build that runs next to the installed app
```

[AGENTS.md](AGENTS.md) is the working brief: how to run a change without disturbing the installed app, which surfaces a behaviour lives on, and what finishing one means. `tools/readme-shots.mjs` re-shoots this README's screenshots from a production build; its header says how.

The layout: `src/` is the audio engine crate (`cargo run` is a CLI for it), `app/src-tauri` the Tauri shell, `app/src` the React UI, `examples/` the hardware probes and latency tools, `docs/` the decisions and measurements. Start with [docs/architecture.md](docs/architecture.md), then [docs/roadmap.md](docs/roadmap.md), which is a dated log of what was built and what is still unproven.

## Status

Used daily on one PC with an Arctis Nova Pro Wireless, a monitor and Realtek speakers. Version 0.3.0. The screenshots show the December 2026 interface. Things that are built but not yet proven on hardware are marked in the roadmap. The Logitech G535 was read with a probe on another PC, and its table has not run against the headset yet. Other headsets need a plugin table; see [docs/headsets.md](docs/headsets.md) for how to add one.

## License

EarShotMixer is a modified fork of [FreeSeries](https://github.com/noxire-dev/freeseries) by noxire-dev, renamed and changed since December 2026; the history of both is in this repository's git log.

AGPL-3.0-or-later. Third-party material and its licenses are listed in [THIRD-PARTY.md](THIRD-PARTY.md): the FxSound driver, Inter, AutoEq, and the projects whose protocol notes the headset support follows.
