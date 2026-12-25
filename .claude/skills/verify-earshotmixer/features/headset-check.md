# Headset check

Find out whether a headset without a table says when it is switched off, and use that.

## Routes

Devices, the line under "You listen on" ("Detect its features"). It shows for an output with a headset, headphones or earbuds icon that is plugged in, has no table and no learned rule, and wasn't hidden. A learned headset is listed, and forgotten, in Plugins.

Plugins, "Detect headset features": every output that is plugged in, added or not, with "Has a plugin" or "Learned" beside it. Plugins is in the sidebar also when nothing was recognised (`?noplugin`). The check closes to the page it came from.

## Expect

- A step runs on a timer; the button shortens it to 8 more seconds. "Get ready" with the next step in the last 5.
- Restart this step empties what the step saw. Leaving the page stops the check.
- Three results, each on its own: switched off and on, charging, battery level. "Use what was detected" only when a rule was learned, it isn't the one in use, and the headset has no plugin. A missed step also ends as "Not compatible", which the page says; "Check again" starts over.
- Only what was detected shows up: a battery chip by "Playing on", in the Devices row and in Plugins; one notification at 20 % (`window.notified` in the preview).
- The report is copied, then an empty GitHub issue opens. `window.issueOpened` in the preview.

## Recipe

`journeys headset-check headset-check-power headset-check-charging headset-check-nothing headset-check-windows detect-features detect-plugin detect-no-plugin`. They move `performance.now` on instead of waiting. `call heard({ online: false })` is a learned headset saying it is off; `charging` and `battery` (0 to 1) work the same.

The mock's findings are canned: what a real receiver says is covered by the tests in `src/learned.rs`, on a capture from a G535, and by nothing else yet.
