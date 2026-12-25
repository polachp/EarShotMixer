# Headset check

Find out whether a headset without a table says when it is switched off, and use that.

## Routes

Devices, the line under "You listen on" ("Check what it can report"). It shows for an output with a headset, headphones or earbuds icon that is plugged in, has no table and no learned rule, and wasn't hidden. A learned headset is listed, and forgotten, in Plugins.

## Expect

- A step runs on a timer; the button shortens it to 8 more seconds. "Get ready" with the next step in the last 5.
- Restart this step empties what the step saw. Leaving the page stops the check.
- "Use on and off" only when a rule was learned. Battery percent is always "Not checked".
- The report is copied, then an empty GitHub issue opens. `window.issueOpened` in the preview.

## Recipe

`journeys headset-check headset-check-nothing headset-check-windows`. They move `performance.now` on instead of waiting. `call heard(false)` switches a learned headset off.

The mock's findings are canned: what a real receiver says is covered by the tests in `src/learned.rs`, on a capture from a G535, and by nothing else yet.
