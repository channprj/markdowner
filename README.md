# Markdowner

![Markdowner - The Markdown editor built for you and your coding agent.](./assets/images/og.png)

![Release](https://img.shields.io/github/v/release/channprj/markdowner?label=release)

![Downloads](https://img.shields.io/github/downloads/channprj/markdowner/total?label=downloads)

![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f)

![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-111111)

[Website](https://markdowner.chann.dev) · [Download](https://github.com/channprj/markdowner/releases/latest) · [Korean README](./README.ko.md)

Markdowner is a local-first Markdown editor for macOS and Windows, built for people who want a polished writing surface without giving up plain `.md` files. It combines WYSIWYG editing, source editing, workspace navigation, and a Rust document core that keeps Markdown as the source of truth.

The app is also designed to work well as the editor that coding agents and command-line tools can open when they need a human to edit a buffer, review a note, or finish a commit message.

## Highlights

- **Markdown-native editing**: WYSIWYG, source editor, and split view all work against Markdown files rather than a proprietary document format.
- **Local desktop shell**: open files or folders, manage tabs, save safely, restore sessions, and handle files through the native macOS app.
- **Workspace navigation**: file tree, Quick Open, command palette, outline panel, workspace search, document stats, and recent documents.
- **Writing ergonomics**: find and replace, minimap, word wrap controls, wrap guide, focus mode, typewriter mode, table editing, code blocks, checklists, and image/link support.
- **Safer file writes**: atomic saves, dirty-close confirmation, read-only file handling, and external-change detection with reload/keep-local flows.
- **Customizable reading and editing**: built-in light/dark themes, system-theme following, imported CSS themes, editor font controls, table density, and code-block theme settings.
- **HTML and PDF export**: preview and export the current document or workspace with configurable paper, margins, typography, colors, page furniture, and code-block styling.
- **Agent-friendly CLI integration**: install the `mdner` command and set `EDITOR` / `VISUAL` so terminal tools can open Markdowner directly.
- **Release-aware app**: update checks read GitHub Releases, and maintainers can build and publish a universal macOS DMG locally.

## Install

Markdowner currently ships for macOS. Windows build and install notes are in [docs/windows.md](./docs/windows.md).

Download the latest DMG from:

```text
https://github.com/channprj/markdowner/releases/latest
```

Or install the latest release from the terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/channprj/markdowner/main/install.sh | bash
```

To install and launch immediately:

```bash
curl -fsSL https://raw.githubusercontent.com/channprj/markdowner/main/install.sh | MARKDOWNER_OPEN=1 bash
```

The installer downloads the latest matching `.dmg` asset, mounts it, copies `Markdowner.app` into `/Applications`, and clears the local quarantine attribute for the installed bundle.

> Markdowner uses ad-hoc signing for no-cost distribution today. Developer ID signing and notarization are planned, so macOS may still require manual approval from System Settings on first launch after a downloaded install.

## Quick Start

1. Launch Markdowner.
2. Open a Markdown file with `Cmd+O`, or open a folder with `Cmd+Shift+O`.
3. Switch modes with `Opt+1` for WYSIWYG, `Opt+2` for Editor, and `Opt+3` for Split View.
4. Use `Cmd+P` for Quick Open and `Cmd+Shift+P` for the command palette.
5. Save with `Cmd+S`.

Useful shortcuts:

| Action                         | Shortcut      |
| ------------------------------ | ------------- |
| Quick Open                     | `Cmd+P`       |
| Command Palette                | `Cmd+Shift+P` |
| Find in Current File           | `Cmd+F`       |
| Search in Workspace            | `Cmd+Shift+F` |
| Toggle Sidebar                 | `Cmd+Shift+B` |
| Toggle Outline                 | `Cmd+Shift+D` |
| Toggle Focus Mode              | `Cmd+Shift+J` |
| Toggle Typewriter Mode         | `Cmd+Shift+Y` |
| Toggle Word Wrap               | `Option+Z`    |
| AI Prompt on Selection         | `Cmd+Shift+I` |
| Delete Line (block in WYSIWYG) | `Cmd+Shift+K` |
| Insert or edit link            | `Cmd+K`       |
| Turn into (block format)       | `Cmd+/`       |

In WYSIWYG, select text and press `Cmd+/` → **Link**, or press `Cmd+K`, to add a hyperlink. The URL field takes focus immediately, and the editor keeps focus after Apply so you can continue typing.

## Footnotes

Named and numeric Markdown footnotes work in WYSIWYG, Split View, and exports:

```markdown
An explanation[^report] and another note[^1].

[^report]: A source with **formatting** and [links](https://example.com).
[^1]: A numeric footnote.
```

WYSIWYG shows reference numbers in order of first use while preserving the original labels on save. Click a number to edit its definition; click the definition's label to return to the first reference. Split View supports reference and return links too.

To author a reference in WYSIWYG, type `[^label]` followed by a space. Start a paragraph with `[^label]: ` to create a definition. Edit labels in source mode. Indent continuation paragraphs by four spaces in Markdown. Repeated references share a number, and undefined references remain visible as `[^label]`.

## AI tools

Connect your OpenRouter key in **Settings → AI Feature**. Select a task and model for PRD improvement, summaries, translation, or custom instructions. Select text in WYSIWYG and use `Cmd+Shift+I` for an inline prompt.

- AI editing and the **AI Feature** panel are available in WYSIWYG mode only. Editor and Split View expose no AI prompt, AI actions, local agent, or AI Feature sidebar, and their shortcuts leave the selection unchanged.
- Selected-text actions include Improve, Fix spelling & grammar, Rewrite, Shorten, Expand, Make list, Make table, and Translate to Korean or English.
- In WYSIWYG, type `@@` at the start of a paragraph or after whitespace to open the local agent composer. A single `@` remains ordinary text. You can also use **Run local agent** in the command palette.
- Floating WYSIWYG controls open above or below the active text. Larger panels scroll within the available space; selections spanning most of the screen keep their active end visible.
- All AI tasks default to **GLM 5.3 Flash** (`z-ai/glm-5.3-flash`). Under **Models & Task Defaults**, choose a **Primary model** for all tasks. Leave a task on **Use primary model** or select its own override. PRD interviews use the PRD default; inline edits use the custom prompt default. These choices persist across restarts. Upgrading replaces the previous Solar primary default with GLM 5.3 Flash while preserving other primary choices and explicit task overrides.
- Featured choices include GLM 5.3 / Flash, Claude Fable 5.1 / Opus 5 / Sonnet 5, GPT-6 Astra / GPT-5.6 Sol, Gemini 3.8 Flash, DeepSeek V4 Pro 0813, and Grok 4.6. Search the full OpenRouter catalog or use **Refresh models** to discover new releases. Models must support structured output, and availability depends on the provider and your ZDR setting.
- Inline edits send only editable text fragments from the selection. Links, code, Markdown delimiters, and surrounding whitespace stay local and are restored before the complete document is validated. Every requested text fragment must be returned; incomplete results are never applied. Summaries receive the source once, without a duplicate document envelope.
- Drag the inline prompt's title to move it, or focus the title and use the arrow keys. **Hide AI prompt** folds it into a compact status bar without losing the draft or cancelling a request. Use **Show AI prompt** to restore it; cancellation remains available while hidden. Pressing `Esc` during a request also hides the prompt.
- Large requests are processed in smaller parts, with input and output budgets based on the selected model. Context and truncated-output failures trigger bounded subdivision. Long PRD interviews also condense document context and previous answers before asking the next question. These multi-call runs can take longer and cost more; very large instructions or an indivisible protected block can still exceed a model's limits.
- Activity and Review show the current stage, completed parts, received characters, and cancellation. Switching AI panel tabs keeps work in progress.
- In **Settings → AI Feature → System Prompts**, edit or reset the behavior of PRD improvement, summaries, translation, custom prompts, and PRD interviews independently. Changes apply to future requests; output schemas and Markdown protection remain enforced.
- Inline results apply only to the captured, unchanged document. Unsupported formatting or changed source opens Review instead. Successful inline edits undo in one step.

Model requests send content to OpenRouter and the chosen provider after cloud consent. Keys remain in macOS Keychain; ZDR settings are preserved. Normal tests use mock providers. Maintainers can explicitly run the small, synthetic live smoke test with their configured account (billed API usage):

```bash
MARKDOWNER_LIVE_AI_MODEL=upstage/solar-pro4 cargo test -p markdowner-desktop configured_provider_validates_synthetic_tasks_and_interview -- --ignored --nocapture
```

To verify inline translation of a synthetic list with 200 protected Markdown tokens:

```bash
MARKDOWNER_LIVE_AI_MODEL=upstage/solar-pro4 cargo test -p markdowner-desktop configured_provider_translates_dense_inline_markdown_with_local_structure -- --ignored --nocapture
```

## Developer mode

Turn on **Settings → Developer → Developer Mode** to enable [React Grab](https://react-grab.com). With the mode on, press `Opt+C` and click a UI element to copy its React component and source location. The React Grab overlay is loaded only while developer mode is on, and developer mode is off by default. The web inspector does not open by itself: press `Cmd+Opt+I` or click **Open DevTools** in the same section.

## CLI Integration

Markdowner can install a small `mdner` launcher so command-line tools can open files or folders in the desktop app:

```bash
mdner README.md
mdner path/to/project
```

From the app, open **Settings** and use the CLI sections to:

- install or remove `/usr/local/bin/mdner`
- add a managed shell snippet for `EDITOR="mdner"` and `VISUAL="mdner"`
- verify whether the command is available on your shell `PATH`

This is useful with tools that spawn `$EDITOR` for commit messages, prompts, notes, or review buffers.

## Development

Markdowner is built with Tauri v2, React 19, Vite, TypeScript, Tiptap, CodeMirror 6, Tailwind CSS, and a Rust workspace.

Recommended local toolchain:

- Node.js 22+
- pnpm 10+
- Rust stable
- Xcode Command Line Tools on macOS
- Visual Studio Build Tools with the C++ workload, plus WebView2, on Windows

Install dependencies:

```bash
pnpm install
```

Run the desktop app in development mode:

```bash
pnpm tauri dev
```

The Vite dev server is pinned to `http://127.0.0.1:14238` with `strictPort` enabled so it does not silently attach to another local app.

## Build

Common commands:

```bash
pnpm build                         # type-check and build the frontend
pnpm build debug                   # debug Tauri build
pnpm build dmg                     # release DMG with ad-hoc signing
pnpm build universal dmg           # Apple Silicon + Intel universal DMG
pnpm build install                 # build and install to /Applications
pnpm build install open            # install, then launch the installed app
pnpm build:install:open            # package-script alias for install + open
pnpm build:mac:dmg                 # package-script alias for release DMG
pnpm build:mac:universal:dmg       # package-script alias for universal DMG
pnpm release:build                 # test and verify a local release DMG
pnpm release:publish               # reuse a current DMG or build, then publish
```

Install path overrides:

```bash
MARKDOWNER_INSTALL_PATH=~/Applications pnpm build install
pnpm build install -- --path ~/Applications
pnpm build install -- --no-build
pnpm build install -- --open
```

## Test

Run the full verification gate. It replaces hosted CI and is the same gate
`pnpm release:build` and `pnpm release:publish` run before building:

```bash
pnpm check
```

It checks that the version copies agree, then runs the release-script,
frontend, and shell-script tests and the Rust tests one at a time.

Useful focused checks:

```bash
pnpm exec vitest run
bash scripts/build-and-install.test.sh
cargo test -p markdowner-core
pnpm exec tsc --noEmit
```

## Release

Agent-driven pushes to `main` include a version bump and a verified GitHub
Release by default, including documentation changes. For realtime checkpoint
pushes, the agent publishes once from the completed task's final commit. See
[AGENTS.md](./AGENTS.md) for the required workflow and authentication details.
Explicitly request a push without a release to opt out for a task.

Markdowner uses the repo-root `VERSION` file and week-based versions in the form:

```text
{head}.{yearweek}.{patch}
```

`yearweek` is the last two digits of the ISO week-numbering year followed by the
two-digit ISO week, in Asia/Seoul time, and `patch` restarts at 0 every ISO week.
For example, `1.2653.4` is head 1, week 53 of 2026, and the fifth version issued
that week. `.headver2` records the head, the time zone, and the last issued
version.

Issue the next version locally:

```bash
pnpm bump refresh
```

To raise the head and issue a version, run `pnpm bump major`.

This repository has no GitHub Actions workflows, and Actions is turned off in
its GitHub settings. Releases are built on a local Mac and published explicitly
with GitHub CLI. Authenticate once before the
first publish:

```bash
gh auth login
```

Prepare and push a release bump from `main`:

```bash
pnpm bump refresh --push
```

That command syncs `VERSION` into `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `Cargo.lock`, commits those version files with `.headver2`, and pushes to `main`.

Before publishing, write and commit `docs/releases/v<VERSION>.md` with a concise
summary of additions, changes, and fixes since the previous release. Empty
categories can be omitted. The summary appears above GitHub's generated change
record. The update banner's **Release notes** link opens that release in a new
browser window, independently of downloading and installing the update.

Build and publish from the same clean, up-to-date `main` checkout:

```bash
pnpm release:publish
```

The local flow:

1. requires nonempty version-specific release notes, verifies version metadata,
   requires a clean `main` exactly matching `origin/main`,
   and checks GitHub CLI authentication
2. refuses an existing version tag or GitHub Release before building
3. reuses a verified DMG for the current commit and version; otherwise runs the
   JavaScript and Rust test suites and builds an ad-hoc-signed universal macOS DMG
4. verifies the DMG with `hdiutil` and rechecks the checkout and remote before uploading
5. creates the tag and GitHub Release with the prepared summary followed by
   generated notes and uploads the DMG

`release:build` can still prepare the DMG separately. A successful build from a
clean, unchanged checkout saves the commit, version, and DMG SHA-256 in a
`.build.json` file next to the DMG. `release:publish` reuses the DMG only when all
three match; missing or invalid records and missing or changed DMGs trigger a
fresh build. Existing DMGs without a build record are rebuilt once.

`release:publish` never commits or pushes source changes. GitHub generates the
additional change record by comparing the new release with the previous tag.

## Repository Layout

```text
crates/markdowner-core/      Rust document model, Markdown round-trip logic, settings, workspace runtime
crates/markdowner-macos/     Earlier macOS reference crate and regression boundary
src/                         React/Vite desktop frontend
src-tauri/                   Tauri shell, Rust command bridge, updater, macOS integration
scripts/                     Build, install, version sync, and release helper scripts
docs/                        Architecture and Markdown coverage notes
```

## Current Status

Markdowner is usable today as a macOS desktop Markdown editor, with the core writing, navigation, settings, HTML/PDF export, local build, and release paths in place.

Still planned:

- Developer ID signing and notarization
- Windows release publishing (local Windows builds and installers are documented in [docs/windows.md](./docs/windows.md))
- richer image asset workflows
- automated desktop E2E, screenshot regression, and accessibility gates

## Contributing

Issues and pull requests are welcome. For code changes, keep the scope tight, run the focused tests that cover your change, and include the relevant verification commands in the PR description.

## License

MIT. See [LICENSE](./LICENSE).
