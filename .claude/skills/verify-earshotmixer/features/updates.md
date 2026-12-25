# Checking for a new version

A button and an opt-in daily check (issue #59).

- `updates`: nothing is asked before the button or the switch. "Up to date" is neutral, a failed check can be tried again, a new version is an amber notice and a dot on Settings that a restart keeps. With the switch on, an answer older than a day is asked again, a fresh one isn't.

## How to get to it (user POV)

- Settings, "Updates", above About.

## Gotchas

- `window.latestVersion` is what the mock GitHub answers ("v0.4.0"; null: no answer) and `window.versionChecks` counts the questions. Both start over with the page. The mock app is version 0.0.0.
