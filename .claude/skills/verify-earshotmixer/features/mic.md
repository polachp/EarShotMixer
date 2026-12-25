# Microphone

Turn the cleaned-up mic on, or be told VB-CABLE is missing.

## Sub-features

- `mic-on` adds a microphone and switches it on: "Live in EarShotMixer Mic".
- `mic-effects` switches the pitch and the compressor on, moves a slider and finds both again after a restart; Pitch switched off keeps its value.
- `mic-rows` checks the three one-row sliders: their order, the values in words, the noise switch keeping its strength over a restart, and a double-click on each.
- `mic-migrate` loads settings from before the noise switch and with a mic preamp: noise at 0 is switched off, the preamp is in Mic volume.
- `mic-nocable` offers VB-CABLE and shows no switch.
- `mic-test` starts and stops Test mic, finds it off after leaving the page and after a reload, and measures that the row stays in view under the toolbar at the Mic EQ. `mic-test-nooutput` shows it disabled without an output.
- `mic-column` measures that every panel on the page shares its edges and every slider and the meter line up (`getBoundingClientRect`), and that switching Pitch on doesn't move its panel.
- `advanced-mic` opens Advanced under Loudness equalization (compressor), moves Reaction, sees "(changed)", and Reset brings it back.
- `reset-mic` changes the pitch and the compressor; a double-click and Reset put them back without switching it off or touching the mic volume.
- `rail-mic` switches the microphone from its icon in the sidebar.
- `loudness-mic`: the two main sliders (Soften loud sounds moves Sensitivity and Ratio together), a hand-set Sensitivity reads "Custom" with "Advanced (changed)", Reset puts it all back; the "i" opens and closes from the keyboard, and its Escape doesn't cancel the voice setup.
- `mic-setup` walks "Tune to my voice" through all five takes ("Soften loud sounds: Your voice", +10 dB, mic volume +12 dB, "Your voice is quiet"), keeps the result, sees 39 dB and 3.7:1 under Advanced and "Your voice" on the slider, and finds it again after a restart.
- `mic-setup-putback` runs the takes from 55 % and puts back: the slider says 55 % again.
- `mic-setup-cancel` gets "We didn't hear you" in the whisper take, takes it again, and puts the old settings back on Escape.

## How to get to it (user POV)

- Mic in the sidebar. Ctrl+Shift+F8 also switches it (`hotkeys` in [quick controls and shortcuts](./quick.md)).

## Driving it with drive.mjs

Preconditions: none for `mic-nocable`; `mic` starts audio first.

- `journeys mic`
- `journeys mic-effects`
- `journeys mic-nocable`
- `journeys loudness-mic`
- `journeys mic-setup mic-setup-cancel mic-setup-putback` (about a minute and a half: the takes run in real time)

## Gotchas

- The mock's level and spectrum move with time; do not assert their values. The explainer is a top-layer popover (`.info-tip`), hidden until open; open it from the keyboard with `call document.querySelector('… .info-button').focus()` then `key Enter`. Exception: after `call window.mockVoice(db)` the voice is held at `db` (a 3 dB dip 14 % of the time), and the output follows the compressor and mic volume set, so the voice setup's results are exact. `call window.mockVoice(null)` lets it move again.
