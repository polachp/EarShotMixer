# Microphone

Turn the cleaned-up mic on, or be told VB-CABLE is missing.

## Sub-features

- `mic-on` adds a microphone and switches it on: "Live in EarShotMixer Mic".
- `mic-effects` switches the pitch and the compressor on, moves a slider and finds both again after a restart.
- `mic-nocable` offers VB-CABLE and shows no switch.
- `mic-test` starts and stops Test mic, finds it off after leaving the page and after a reload, and measures that the row stays in view under the toolbar at the Mic EQ. `mic-test-nooutput` shows it disabled without an output.
- `mic-column` measures that every panel on the page shares its edges and every slider and the meter line up (`getBoundingClientRect`), and that switching Pitch on doesn't move its panel.
- `advanced-mic` opens Advanced under Even out volume, moves Reaction, sees "(changed)", and Reset brings it back.
- `reset-mic` changes the pitch and the compressor, Reset puts each back without switching it off or touching the mic volume.
- `rail-mic` switches the microphone from its icon in the sidebar.
- `mic-setup` walks "Set it up for my voice" through all five takes (39 dB, 3.7:1, +10 dB, mic volume +12 dB, "Your voice is quiet"), keeps the result and finds it again after a restart.
- `mic-setup-cancel` gets "We didn't hear you" in the whisper take, takes it again, and puts the old settings back on Escape.

## How to get to it (user POV)

- Mic in the sidebar. The tray menu also switches it (not reachable here).

## Driving it with drive.mjs

Preconditions: none for `mic-nocable`; `mic` starts audio first.

- `journeys mic`
- `journeys mic-effects`
- `journeys mic-nocable`
- `journeys mic-setup mic-setup-cancel` (about a minute: the takes run in real time)

## Gotchas

- The mock's level and spectrum move with time; do not assert their values. Exception: after `call window.mockVoice(db)` the voice is held at `db` (a 3 dB dip 14 % of the time), and the output follows the compressor and mic volume set, so the voice setup's results are exact. `call window.mockVoice(null)` lets it move again.
