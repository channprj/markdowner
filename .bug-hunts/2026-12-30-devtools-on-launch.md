# DevTools opens on every launch while Developer Mode is on

- Symptom: with Settings → Developer Mode on, the web inspector is open every time the app starts.
- Expected: the inspector stays closed until the user presses `Cmd+Opt+I` or clicks **Open DevTools**.
- Environment: macOS; version 1.2653.0 at 2c99f40; Tauri 2.10.3, wry 0.54.4.
- First seen: 0.261110.1, the first version with Developer Mode.

## Reproduction

Build with a separate identifier, because the single-instance plugin otherwise hands the launch to the installed app:

`pnpm tauri build --debug --bundles app --config '{"identifier":"dev.chann.markdowner.repro"}'`

Write `{"developerMode":true}` to `settings.json` in that identifier's app config directory and start the app. The inspector is docked at the bottom of the window on the first screen.

## Hypothesis ledger

| # | Hypothesis | Falsified if | Observed | Verdict |
|---|---|---|---|---|
| 1 | The settings effect opens DevTools on launch through `applyDeveloperMode(true)` | The inspector still opens after that call is removed | It stays closed on launch, with React Grab still loaded | Survived; root cause |
| 2 | WebKit reopens an inspector that was open at quit | Quitting with the inspector open and starting again shows none | None shown | Falsified |

## Regression check

`pnpm exec vitest run src/lib/developerTools.test.ts` failed before the fix: `expected "vi.fn()" to not be called at all, but actually been called 1 times`, with the argument `true`. It passes after the fix.

In the fixed app build:

- Launch with Developer Mode on: inspector closed, React Grab toolbar visible.
- `Cmd+Opt+I`: inspector opens.
- Quit with the inspector open, then start again: inspector closed.
- Turn Developer Mode off and on in Settings: inspector closed.
- **Open DevTools**: inspector opens.

## Cause

`App` applies the saved Developer Mode setting in an effect, so `applyDeveloperMode(true)` runs on every launch as well as when the switch is turned on. That function opened DevTools before loading React Grab, which made a saved preference act like a request to open the inspector.

## Fix

`applyDeveloperMode(true)` only starts React Grab. Turning the mode off still closes DevTools.

## Falsified

WebKit does not restore an open inspector on the next launch.

## Blast radius

Searched `src` and `src-tauri/src` for `setDevtoolsOpen` and `open_devtools`: the **Open DevTools** button is the only remaining caller that opens the inspector. `Cmd+Opt+I` is Tauri's own toggle and does not depend on Developer Mode.

## Left open

The Find/Replace bar stops every keydown at the React root, so `Cmd+Opt+I` does not reach Tauri's listener while the bar has focus. This comes from reading `src/shell/FindReplaceBar.tsx`; it was not run in the app.
