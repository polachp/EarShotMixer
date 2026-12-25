# EarShotMixer

Free, open-source sound control for Windows gamers: a mixer, an EQ and a clean microphone, for any headset.

It is an alternative to SteelSeries Sonar with no account, no ads and no telemetry. Its EQ runs after Dolby Atmos for Headphones or DTS Headphone:X, so you keep the spatial sound you already have.

![The Mixer: Game, Media and Chat channels, the Balance and the Output](docs/images/mixer.png)

## Mix your game, music and friends

Game, Media and Chat each have their own volume; you add Media and Chat when you want them. Drag Discord onto Chat and Spotify onto Media, and they stay there. Balance trades everything else against the voices in Chat, and the Output sets the volume of it all.

## Shape the sound

![The equalizer on the Game channel](docs/images/equalizer.png)

- **Every channel has its own parametric EQ.** Drag the curve over a live spectrum, or start from a preset such as Footsteps or Voice clarity.
- **Presets load by themselves**, for a game when it opens or for a headset when it starts playing.
- **Blind A/B** plays two presets at matched loudness and hides their names until you pick.
- **Headphone correction** comes from the AutoEq database: search for your model and pick it.
- **The ear test** measures roughly how your headset sounds to your own ears and can save the result as a preset.

## Sound clear on the mic

![The Mic page: noise removal, pitch and Tune to my voice](docs/images/mic.png)

Remove background noise, change your pitch, and let "Tune to my voice" set the levels from four short takes. Discord and games then use a virtual microphone called EarShotMixer Mic.

## Know your headset

EarShotMixer works with any headset Windows can play to. Put your devices in order, and when one is unplugged the sound moves to the next.

Plugins for the Arctis Nova Pro Wireless and Logitech G535 also show the battery, charging and when the headset is switched off. Windows can notify you at 20, 10 and 5 %. For other headsets, "Detect headset features" checks which of these yours reports; many report only some. The G535 plugin has not been tried on a real G535 yet.

## Switch without opening the app

<img src="docs/images/quick.png" width="141" alt="Quick controls: outputs and microphones as icons, the battery, and the Mic live button">

Right-click the tray icon to change output or microphone, or to turn the mic off. The same panel can stay on your desktop as a widget. Global shortcuts work inside games.

## Also in the box

- Export all settings to one file and import them on another PC.
- Check for a new version from Settings, or once a day if you switch that on.
- Let an AI agent such as Claude Code tune the sound with you, through a local MCP server that is off by default.

## Install

You need Windows 11 (x64).

1. Download the installer from [the latest release](https://github.com/polachp/EarShotMixer/releases/latest). It is not code-signed, so SmartScreen may warn: More info, then Run anyway.
2. Open EarShotMixer and follow Setup. It installs a virtual audio device, signed by Microsoft, with one admin prompt.
3. For the microphone, install [VB-CABLE](https://vb-audio.com/Cable/) (donationware) and restart Windows.

If you use Atmos or DTS, turn it on for the EarShotMixer device and off for your headphones.

This page describes the current source. Version 0.3.0 does not yet have the Output volume, the G535 plugin, Detect headset features, the quick controls, settings export or the update check. To get them now, [build from source](docs/development.md).

## More

- [What every part does](docs/guide.md), with how it works and the latency it adds
- [Supported headsets, and how to add one](docs/headsets.md)
- [Building and developing](docs/development.md)
- [Roadmap](docs/roadmap.md): what was built, measured and is still unproven. The app is used daily on one PC so far.

The screenshots use sample devices and data.

## License

AGPL-3.0-or-later. EarShotMixer is a modified fork of [FreeSeries](https://github.com/noxire-dev/freeseries) by noxire-dev, changed since December 2026. Third-party material is listed in [THIRD-PARTY.md](THIRD-PARTY.md).
