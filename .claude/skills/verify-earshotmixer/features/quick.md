# Quick controls and shortcuts

Switch the output or the microphone, or the mic off, from the tray flyout or the desktop widget.

## Sub-features

- `flyout` picks another output and mic, follows the order again, switches the mic off (the app shows it after), closes on Escape and opens the app.
- `flyout-faults`: the headset off (`?away`), a mic that won't open (`?micfail`), no VB-CABLE (`?nocable`).
- `widget`: off by default, switched on in Settings, one place per monitor kept over a restart, draggable except on its buttons.
- `hotkeys`: the mic shortcut switches the mic; new keys are recorded, refused when another of our shortcuts has them, and kept over a restart.

## How to get to it (user POV)

- Right-click the tray icon, Quick controls; or Ctrl+Shift+F7. The widget: Settings, Show desktop widget.

## Driving it with drive.mjs

Preconditions: set the app up on `/` first, then `go /?flyout`.

- `journeys flyout flyout-faults widget hotkeys`

## Gotchas

- `/?flyout` and `/?widget` run the real `App` in a frame; selectors only see the window itself. `window.hotkey("mic")` presses a shortcut, `window.hotkeys` lists the registered ones, `window.widget` is what the shell was told, `window.moveWidget(place)` drags it.
- Not here: where the windows open, focus, the z-order, the real shortcuts. Those are `quick.rs`.
