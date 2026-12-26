# Presets and EQ

Load a preset into a channel, and switch the EQ off for every channel.

## Sub-features

- `preset-load` loads a built-in from the Presets menu; the sidebar shows its name.
- `preset-keep` keeps it after a reload.
- `eq-off` bypasses every channel and says so in the sidebar.
- `eq-undo`: Ctrl+Z and the Undo button (journey `undo`). `eq-typing`: values typed into the band table (journey `typing`).
- `eq-graph` (issue #23): the graph alone does everything with Advanced shut: add, drag, width by wheel, type and Remove by right-click, Undo; the table opened afterwards holds the same values (`eq-graph-only`, `mic-eq-graph-only`). The right-click menu by mouse and by keyboard only (`graph-menu`, `graph-menu-keys`, `graph-menu-mic`). The wheel over a point leaves the page where it is, off a point it scrolls it (`graph-wheel-mic`).
- `eq-footer`: Advanced closed with "Preamp …" beside it, the "i", no second Undo in the table, (`eq-footer`). The mic has no preamp: its notice shows only once the voice went over full scale (`window.mockVoice(2)`), says "Lower Mic volume" and moves that slider (`mic-eq-footer`). On a channel the notice shows once the mix went over full scale (`window.mockMix = { unlimited: 1.8, … }`), in Headroom and not in Loud, and offers "Lower preamp" when the EQ is why (`eq-loud-notice`); otherwise it points at Boost or the channel volumes (`eq-over-other`). Ten bands: the point picked before opening is the column in view (`eq-ten`, `mic-eq-ten`).
- `preset-safety`: replacing and deleting a preset say so and can be undone. `preset-own`: saving an edit back, and a long name.
- `preset-import` (issue #52): a file with filters EarShotMixer has no type for is imported without them, and the menu stays open and says how many and which. A file it takes whole closes the menu.
- `psense-retired`: settings that used the retired PSense presets keep the curve as an unsaved one and lose the rule (issue #18).

## How to get to it (user POV)

- A channel in the sidebar, or a channel's preset button on the Mixer.
- Tray menu and hotkeys (not reachable here).

## Driving it with drive.mjs

Preconditions: audio started (the journeys do this first).

- `journeys preset`: opens the channel, the Preset menu, picks Footsteps, reloads.
- `journeys eq-off`: `EQ off`, expects "Playing, EQ off" and the channel's "EQ off", then back on.

## Gotchas

- The band table sits in a closed "Advanced": click `.eq-advanced summary` before clicking into it. `value` reads a field even while it is shut.
- `dblclick` and `wheel` are real CDP input. A synthetic `WheelEvent` never scrolls the page, so it cannot show the wheel bug.

- With one virtual device the channel is called "Everything". It is "Game" once Media exists.
