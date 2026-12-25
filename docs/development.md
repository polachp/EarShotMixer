# Building and developing

You need Windows 11, Rust (stable), Node 22 or newer and the Tauri 2 prerequisites (WebView2 ships with Windows 11).

```
cd app
npm ci
npm run tauri build -- --bundles nsis   # installer in app/src-tauri/target/release/bundle/nsis
```

`npm run upgrade` builds and installs a new version over the old one and keeps your settings.

To work on the code, turn on the commit check once, then run the checks:

```
git config core.hooksPath .githooks
pwsh -File check.ps1
```

`cd app && npm run dev` opens the UI in a browser with a mock backend and no audio. `npm run tauri:dev` builds "EarShotMixer dev", which runs beside the installed app.

[AGENTS.md](../AGENTS.md) is the working brief for people and agents: the layout, what can disturb live audio, and what finishing a change means. [architecture.md](architecture.md) has the decisions behind the design.
