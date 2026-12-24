# Microphone

Turn the cleaned-up mic on, or be told VB-CABLE is missing.

## Sub-features

- `mic-on` adds a microphone and switches it on: "Live in FreeSeries Mic".
- `mic-effects` switches the pitch and the compressor on, moves a slider and finds both again after a restart.
- `mic-nocable` offers VB-CABLE and shows no switch.

## How to get to it (user POV)

- Mic in the sidebar. The tray menu also switches it (not reachable here).

## Driving it with drive.mjs

Preconditions: none for `mic-nocable`; `mic` starts audio first.

- `journeys mic`
- `journeys mic-effects`
- `journeys mic-nocable`

## Gotchas

- The mock's level and spectrum move with time; do not assert their values.
