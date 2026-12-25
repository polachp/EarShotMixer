# Quick controls and shortcuts

Switch the output or the microphone from the tray flyout or the desktop widget.

## Sub-features

- `flyout` reads the tooltips, picks another output and mic, closes on Escape, opens the app, and switches the mic off and on.
- `flyout-1`, `flyout-2`, `flyout-3`, `flyout-8`: that many outputs and mics: at most two icons and "+N", the panel's size, and with eight the list behind "+N" (picking, Escape, offline devices).
- `flyout-faults`: the headset off (`?away`), a mic that won't open (`?micfail`), no VB-CABLE (`?nocable`), all in the tooltips and marks.
- `widget`: off by default, switched on in Settings, one place per monitor kept over a restart, draggable except on its buttons, the same markup as the flyout; picks and faults on the icons.
- `quit`: the Quit button in Settings, in sight without scrolling.
- `hotkeys`: the mic shortcut switches the mic; new keys are recorded, refused when another of our shortcuts has them, and kept over a restart.
- `hotkeys-all`: each of the four shortcuts can be changed; "Taken by another app" goes away with new keys.

## How to get to it (user POV)

- Right-click the tray icon. The widget: Settings, Show desktop widget.

## Driving it with drive.mjs

Preconditions: set the app up on `/` first, then `go /?flyout`.

- `journeys flyout flyout-1 flyout-2 flyout-3 flyout-8 flyout-faults widget hotkeys hotkeys-all`

## Gotchas

- `/?flyout` and `/?widget` run the real `App` in a frame; selectors only see the window itself. `window.hotkey("mic")` presses a shortcut, `window.hotkeys` lists the registered ones, `window.widget` is what the shell was told, `window.moveWidget(place)` drags it.
- Not here: where the windows open, focus, the z-order, staying on the screen, the real shortcuts. Those are `quick.rs`.
