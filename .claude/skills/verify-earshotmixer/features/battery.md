# Headset battery and switched off

See the headset's battery wherever its name is, and have the sound and the mic move on when it is switched off.

## Sub-features

- `battery`: the chip in the sidebar, Devices, Mic and the Mixer: 72 %, 18 % (amber), charging, off while the sound plays elsewhere, "Back on".
- `battery-flyout`: the same states in the quick controls.
- `battery-bar`: the bar under the headset's icon at 100, 40 and 15 % and the bolt while charging: sidebar, Devices, Mic, flyout, widget (no widget for charging).
- `headset-off-selected`: switching off, so the headset stays the one in use while it is off: "Headset off" and nothing green, on the same surfaces.
- `headset-off`: the output and the mic move separately, each only when the headset is ahead in its own list, and not with switching off.
- `battery-plugin`: the plugin page of a headset with nothing to set but its notifications.
- `battery-alerts`: the levels Windows notifies at, on the plugin page: each once, kept over a restart, one for several passed at once, none when none is ticked, and the Arctis' steps.
- `battery-told`: one notification at 20 %, not again after a restart until it was charged. For a learned headset: `headset-check` in [headset-check](./headset-check.md).

## How to get to it (user POV)

- Any page: the sidebar, beside "Playing on".

## Driving it with drive.mjs

- `journeys battery battery-bar headset-off-selected battery-flyout headset-off battery-plugin battery-alerts battery-told`, and `battery` again with `WIDTH=860 HEIGHT=600`

## Gotchas

- The mock engine moves the output by itself when the headset is off, as the real one does; the mic is moved by the UI in both.
- Not here: the bytes the receiver sends (`cargo test`, `src/headsets/logitech_g535.rs`) and what the Windows notification looks like.
