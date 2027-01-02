# Windows

Markdowner runs on Windows 11 as a Tauri desktop app. The document core, WYSIWYG / source / split editing, workspace navigation, export preview, and session restore are the same as on macOS. Platform-specific pieces use Windows equivalents.

## Requirements

- Windows 11
- Node.js 22+
- pnpm 10+
- Rust stable with the MSVC toolchain
- Visual Studio Build Tools with the C++ workload
- Microsoft Edge WebView2 Runtime

## Development

```powershell
pnpm install
pnpm tauri dev
```

The Vite dev server stays on `http://127.0.0.1:14238`.

## Build and installer

```powershell
pnpm build
pnpm tauri build
```

`tauri build` writes an NSIS installer under `target/release/bundle/nsis/`. The week-based app version uses a minor number above 255, which Windows Installer rejects, so this branch ships NSIS rather than MSI. The installer is per-user and uses the WebView2 download bootstrapper when the runtime is missing.

The Windows bundle uses the native title bar. The File / Edit / View menu bar stays hidden until Alt is pressed and released, or until an access key such as Alt+F opens a menu. Esc, a menu command, or a click back in the document hides it again. Ctrl shortcuts and Alt+1/2/3 keep working while the bar is hidden.

## Terminal

The built-in terminal uses ConPTY. In **Settings**, choose PowerShell, Command Prompt, or Git Bash. PowerShell is the default when the setting is empty. If Git Bash is selected but not installed, the terminal starts PowerShell.

## CLI and editor integration

The first Windows launch installs `mdner` automatically and rewrites an older wrapper if needed. **Settings → CLI Binary (mdner)** can reinstall or remove it. The install writes:

- `%LOCALAPPDATA%\Markdowner\bin\mdner.cmd` for Command Prompt and PowerShell
- `%LOCALAPPDATA%\Markdowner\bin\mdner` for Git Bash

The same action adds that folder to the user `PATH`. Open a new terminal after installing.

**Settings → Ctrl+G Shell Shortcut** sets the user `EDITOR` and `VISUAL` environment variables to `mdner --wait`, and writes matching snippets to the PowerShell profile and Git Bash `.bashrc`.

`mdner --wait` uses a named pipe so tools such as `git commit` can wait until the Markdowner tab closes.

## Credentials, default app, and updates

- OpenRouter keys are stored in Windows Credential Manager.
- Default `.md` registration writes a per-user ProgID and opens Windows Default Apps settings. Windows requires the user to confirm the default app.
- Update checks look for a Windows `.exe` or `.msi` asset on the GitHub release. Until a Windows installer is published, the banner can still open the release page.

## Features that stay macOS-only

- Finder Quick Look preview
- DMG packaging and the macOS self-update swap
- AppleScript administrator prompts for `/usr/local/bin`

PDF and image export on Windows render through Microsoft Edge headless. Pagination and print CSS still come from the same export HTML used on macOS.
