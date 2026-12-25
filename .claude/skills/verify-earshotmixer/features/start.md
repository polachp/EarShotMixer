# Outputs and start

Pick what you listen on and start audio.

## Sub-features

- `start-add` adds outputs in order of preference.
- `start-run` starts audio; the sidebar says "Playing on <device>".
- `start-restore` comes back playing after a reload.
- `settings-unreadable` (issue #54): settings that can't be read are copied, a notice stays above every page until it is dismissed, and with no room for a copy nothing is saved over them.
- `rail-output` switches the output from its icon in the sidebar; the page stays and the icons keep their order.
- `rail-live` (issue #47): the icon of the output in use is grey before Start and green while it plays; the mic's is green while it is live and grey when it failed.
- `rail-more` adds six outputs (`?many`), opens "+3", picks one there, then shows the three that only `?many` lists as offline.
- `device-rows` (issue #39) measures that every device row is 56 px, with presets, with "+N" and without; opens the presets, removes them, follows the keyboard focus, and checks short names against their tooltips.
- `device-plugged` plugs a headset in and out with Devices and Mic open: it shows up under Add, and its dot turns red, within 5 s.
- `device-icon` picks another icon in Devices; the sidebar shows it, also after a reload.

## How to get to it (user POV)

- A fresh profile opens on Devices. Later: the Devices page, or the status block at the foot of the sidebar.

## Driving it with drive.mjs

Preconditions: fresh profile.

- `journeys start`: clicks `Add` twice, then `Start`. Expect `button.status::Playing on`, the Mixer's Output strip, and the same status after `go /`.

## Gotchas

- `button.link::Add` is always the first device still not added.
