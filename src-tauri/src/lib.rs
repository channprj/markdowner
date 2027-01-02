use std::{
    collections::{BTreeMap, HashMap},
    env,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU8, AtomicU64, Ordering},
    },
    time::Duration,
};

use cli_wait_ipc::{CliWaitStream, bind_cli_wait_listener, cli_wait_endpoint, connect_cli_wait};

use base64::Engine as _;
use markdowner_core::{
    EditorMode, EditorRuntime, ThemeKind, ThemeSelection, WorkspaceState,
    storage::{CursorPosition, DraftBackupEntry},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{
    AppHandle, Emitter, Manager, Runtime, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder},
};
use shell_managed_block::ManagedShellBlock;

mod ai;
mod cli_wait_ipc;
mod default_handler;
mod diagnostics;
mod export_file;
mod image_export;
mod link_actions;
pub mod local_agents;
mod pdf_export;
mod shell_managed_block;
mod session_flush;
mod skill_registry;
mod terminal;
mod updater;
mod web_export;
mod workspace_search;
mod window_sessions;
#[cfg(windows)]
mod windows_export;
#[cfg(windows)]
mod windows_integration;
#[cfg(windows)]
mod windows_menu;
use window_sessions::DesktopAppState;

const MENU_COMMAND_EVENT: &str = "markdowner://menu-command";
const MENU_FILE_ID: &str = "file";
const MENU_VIEW_ID: &str = "view";
const MENU_COMMAND_NEW_DOCUMENT: &str = "new-document";
const MENU_COMMAND_NEW_WINDOW: &str = "new-window";
const MENU_COMMAND_OPEN_DOCUMENT: &str = "open-document";
const MENU_COMMAND_OPEN_WORKSPACE: &str = "open-workspace";
const MENU_COMMAND_OPEN_RECENT_DOCUMENT_PREFIX: &str = "open-recent-document:";
const MENU_COMMAND_SAVE_ACTIVE_DOCUMENT: &str = "save-active-document";
const MENU_COMMAND_SAVE_ACTIVE_DOCUMENT_AS: &str = "save-active-document-as";
const MENU_COMMAND_RELOAD_ACTIVE_DOCUMENT: &str = "reload-active-document";
const MENU_COMMAND_CLOSE_WINDOW: &str = "close-window";
const MENU_COMMAND_QUIT_APP: &str = "quit-app";
const MENU_COMMAND_SET_MODE_WYSIWYG: &str = "mode-wysiwyg";
const MENU_COMMAND_SET_MODE_EDITOR: &str = "mode-editor";
const MENU_COMMAND_SET_MODE_SPLITVIEW: &str = "mode-splitview";
#[cfg(target_os = "macos")]
const MENU_MACOS_APP_ID: &str = "app";
const MENU_FILE_TITLE: &str = "File";
const MENU_EDIT_ID: &str = "edit";
const MENU_EDIT_TITLE: &str = "Edit";
const MENU_VIEW_TITLE: &str = "View";
const MENU_RECENT_ID: &str = "open-recent";
const MENU_RECENT_TITLE: &str = "Open Recent";
const MENU_RECENT_EMPTY_ID: &str = "open-recent-empty";
const MENU_RECENT_EMPTY_LABEL: &str = "No Recent Documents";
const CLI_LAUNCHER_DEFAULT_EXECUTABLE: &str =
    "/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop";
const CLI_LAUNCHER_BEGIN_MARKER: &str = "# >>> markdowner CLI launcher >>>";
const CLI_LAUNCHER_END_MARKER: &str = "# <<< markdowner CLI launcher <<<";
const CTRL_G_LAUNCHER_BEGIN_MARKER: &str = "# >>> markdowner Ctrl+G launcher >>>";
const CTRL_G_LAUNCHER_END_MARKER: &str = "# <<< markdowner Ctrl+G launcher <<<";
const CLI_LAUNCHER_BLOCK: ManagedShellBlock =
    ManagedShellBlock::new(CLI_LAUNCHER_BEGIN_MARKER, CLI_LAUNCHER_END_MARKER);
const CTRL_G_LAUNCHER_BLOCK: ManagedShellBlock =
    ManagedShellBlock::new(CTRL_G_LAUNCHER_BEGIN_MARKER, CTRL_G_LAUNCHER_END_MARKER);
// Setting EDITOR / VISUAL to `mdner` lets CLI tools (Claude Code, Codex, git
// commit, etc.) spawn Markdowner when the user presses Ctrl+G — those tools
// shell out to `$EDITOR` (and fall back to `$VISUAL`) for in-place editing
// of buffers, commit messages, prompts, and so on. `mdner` is the wrapper
// installed by the "CLI Binary (mdner)" section above; it must be present
// in PATH for the env-var hand-off to actually open the app.
// `--wait` keeps the spawning CLI (Claude Code / Codex Ctrl+G, git commit, …)
// blocked until the user closes the file's tab — the `code --wait`
// convention. Plain `mdner foo.md` stays fire-and-forget.
const CTRL_G_LAUNCHER_SNIPPET: &str =
    "export EDITOR=\"mdner --wait\"\nexport VISUAL=\"mdner --wait\"";

const CLI_BINARY_INSTALL_PATH: &str = "/usr/local/bin/mdner";
const CLI_BINARY_SCRIPT_TAG: &str = "# markdowner-cli-wrapper";
const NEW_WINDOW_LABEL_PREFIX: &str = "markdownerWindow";
const NEW_WINDOW_URL: &str = "index.html?markdownerNewWindow=1";
// Cover the process layer's initial five-second group-confirmation bound plus
// its tracked five-second deferred cleanup fallback and scheduling margin.
const LOCAL_AGENT_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(11);

static NEXT_WINDOW_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ExitRequestDisposition {
    StartShutdown,
    WaitForShutdown,
    AllowExit,
}

#[derive(Default)]
struct ExitCoordinator {
    phase: AtomicU8,
}

impl ExitCoordinator {
    fn request(&self) -> ExitRequestDisposition {
        loop {
            match self.phase.load(Ordering::Acquire) {
                0 => {
                    if self
                        .phase
                        .compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire)
                        .is_ok()
                    {
                        return ExitRequestDisposition::StartShutdown;
                    }
                }
                1 => return ExitRequestDisposition::WaitForShutdown,
                _ => return ExitRequestDisposition::AllowExit,
            }
        }
    }

    fn allow_exit(&self) {
        self.phase.store(2, Ordering::Release);
    }

    fn cancel(&self) {
        self.phase.store(0, Ordering::Release);
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct MenuCommandDescriptor {
    id: &'static str,
    label: &'static str,
    accelerator: Option<&'static str>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CliLauncherInstallResult {
    shell_config_path: String,
    alias_command: String,
    already_installed: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CliBinaryStatus {
    install_path: String,
    target_executable: String,
    installed: bool,
    in_path: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CliBinaryActionResult {
    install_path: String,
    target_executable: String,
    /// True when install/uninstall was a no-op (already-in-target-state).
    already_done: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CtrlGLauncherStatus {
    shell_config_path: String,
    /// Shell snippet the install would (or did) append. Surfaced so the
    /// Settings UI can show the exact two lines and offer a Copy button for
    /// users who prefer to paste them into a non-standard rc file or a
    /// CLI-tool-specific config.
    snippet: String,
    installed: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CtrlGLauncherActionResult {
    shell_config_path: String,
    /// True when install/uninstall was a no-op (already in target state).
    already_done: bool,
}

const FILE_MENU_COMMANDS: &[MenuCommandDescriptor] = &[
    MenuCommandDescriptor {
        id: MENU_COMMAND_NEW_DOCUMENT,
        label: "New Document",
        accelerator: Some("CmdOrCtrl+N"),
    },
    MenuCommandDescriptor {
        id: MENU_COMMAND_NEW_WINDOW,
        label: "New Window",
        accelerator: Some("CmdOrCtrl+Shift+N"),
    },
    MenuCommandDescriptor {
        id: MENU_COMMAND_OPEN_DOCUMENT,
        label: "Open Markdown…",
        accelerator: Some("CmdOrCtrl+O"),
    },
    MenuCommandDescriptor {
        id: MENU_COMMAND_OPEN_WORKSPACE,
        label: "Open Folder…",
        accelerator: Some("CmdOrCtrl+Shift+O"),
    },
    MenuCommandDescriptor {
        id: MENU_COMMAND_SAVE_ACTIVE_DOCUMENT,
        label: "Save",
        accelerator: Some("CmdOrCtrl+S"),
    },
    MenuCommandDescriptor {
        id: MENU_COMMAND_SAVE_ACTIVE_DOCUMENT_AS,
        label: "Save As…",
        accelerator: Some("CmdOrCtrl+Shift+S"),
    },
    MenuCommandDescriptor {
        id: MENU_COMMAND_RELOAD_ACTIVE_DOCUMENT,
        label: "Reload from Disk",
        accelerator: None,
    },
    MenuCommandDescriptor {
        id: MENU_COMMAND_CLOSE_WINDOW,
        label: "Close",
        accelerator: Some("CmdOrCtrl+W"),
    },
    MenuCommandDescriptor {
        id: MENU_COMMAND_QUIT_APP,
        label: "Quit Markdowner",
        accelerator: Some("CmdOrCtrl+Q"),
    },
];

// View mode shortcuts use a chord (Cmd+K Cmd+E/W/S) plus an Alt+digit
// alternative — both are handled in the frontend keydown listener.
// macOS NSMenu cannot display chord accelerators, so we surface the chord in
// the label instead and leave the accelerator unset.
const VIEW_MENU_COMMANDS: &[MenuCommandDescriptor] = &[
    MenuCommandDescriptor {
        id: MENU_COMMAND_SET_MODE_WYSIWYG,
        #[cfg(target_os = "macos")]
        label: "WYSIWYG (⌥1 · ⌘K ⌘W)",
        #[cfg(not(target_os = "macos"))]
        label: "WYSIWYG (Alt+1 · Ctrl+K Ctrl+W)",
        accelerator: None,
    },
    MenuCommandDescriptor {
        id: MENU_COMMAND_SET_MODE_EDITOR,
        #[cfg(target_os = "macos")]
        label: "Editor (⌥2 · ⌘K ⌘E)",
        #[cfg(not(target_os = "macos"))]
        label: "Editor (Alt+2 · Ctrl+K Ctrl+E)",
        accelerator: None,
    },
    MenuCommandDescriptor {
        id: MENU_COMMAND_SET_MODE_SPLITVIEW,
        #[cfg(target_os = "macos")]
        label: "Split-view (⌥3 · ⌘K ⌘S)",
        #[cfg(not(target_os = "macos"))]
        label: "Split-view (Alt+3 · Ctrl+K Ctrl+S)",
        accelerator: None,
    },
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TopLevelMenuSection {
    #[cfg(target_os = "macos")]
    NativeApp,
    File,
    Edit,
    View,
}

fn top_level_menu_sections() -> &'static [TopLevelMenuSection] {
    #[cfg(target_os = "macos")]
    {
        &[
            TopLevelMenuSection::NativeApp,
            TopLevelMenuSection::File,
            TopLevelMenuSection::Edit,
            TopLevelMenuSection::View,
        ]
    }

    #[cfg(not(target_os = "macos"))]
    {
        &[
            TopLevelMenuSection::File,
            TopLevelMenuSection::Edit,
            TopLevelMenuSection::View,
        ]
    }
}

#[derive(Debug, Default, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenTabsPayload {
    pub open_tabs: Vec<String>,
    pub active_tab_path: Option<String>,
    /// Remembered caret per file path. JSON keys are the absolute paths so
    /// the frontend can look up by `DocumentTab.path` directly.
    #[serde(default)]
    pub cursor_positions: HashMap<String, CursorPosition>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSnapshot {
    pub active_document_version: Option<DocumentVersion>,
    pub root_dir: Option<String>,
    pub workspace_documents: Vec<String>,
    pub recent_documents: Vec<String>,
    pub active_document_name: Option<String>,
    pub active_document_path: Option<String>,
    pub active_document_source: Option<String>,
    pub active_document_synced_source: Option<String>,
    pub active_document_dirty: bool,
    pub mode: EditorMode,
    pub theme: ThemeSelection,
    pub last_error: Option<String>,
}

#[derive(Debug)]
pub struct DesktopBackend {
    runtime: EditorRuntime,
    document_version: DocumentVersion,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DocumentVersion {
    /// Activation generation, including untitled documents and reopen/reload.
    id: u64,
    /// Highest accepted client mutation sequence for this activation.
    revision: u64,
}

impl DesktopBackend {
    pub fn new(session_store: Option<PathBuf>) -> Self {
        Self::new_with_mode(session_store, EditorMode::Wysiwyg)
    }

    pub fn new_with_mode(session_store: Option<PathBuf>, mode: EditorMode) -> Self {
        let mut workspace = WorkspaceState::default();
        workspace.set_mode(mode);
        let runtime = match session_store {
            Some(path) => EditorRuntime::new(workspace).with_session_store(path),
            None => EditorRuntime::new(workspace),
        };

        Self {
            runtime,
            document_version: DocumentVersion::default(),
        }
    }

    pub fn restore_session(&mut self) -> Result<(), String> {
        let configured_startup_mode = self.runtime.workspace().mode();
        self.runtime
            .restore_session()
            .map_err(|error| error.to_string())?;
        self.runtime.set_mode(configured_startup_mode);
        Ok(())
    }

    pub fn snapshot(&self) -> AppSnapshot {
        let workspace = self.runtime.workspace();
        let active_document = workspace.active_document();

        AppSnapshot {
            active_document_version: active_document.map(|_| self.document_version),
            root_dir: workspace
                .root_dir()
                .map(|path| path.to_string_lossy().into_owned()),
            workspace_documents: workspace
                .workspace_documents()
                .iter()
                .map(|path| path.to_string_lossy().into_owned())
                .collect(),
            recent_documents: workspace
                .recent_documents()
                .iter()
                .map(|path| path.to_string_lossy().into_owned())
                .collect(),
            active_document_name: active_document.map(|document| document.display_name()),
            active_document_path: active_document.and_then(|document| {
                document
                    .backing_path()
                    .map(|path| path.to_string_lossy().into_owned())
            }),
            active_document_source: active_document.map(|document| document.source().to_string()),
            active_document_synced_source: active_document
                .and_then(|document| document.synced_source().map(ToOwned::to_owned)),
            active_document_dirty: active_document.is_some_and(|document| document.is_dirty()),
            mode: workspace.mode(),
            theme: workspace.theme().clone(),
            last_error: workspace.last_error().map(ToOwned::to_owned),
        }
    }

    pub fn new_document(&mut self) -> Result<AppSnapshot, String> {
        self.runtime
            .new_document()
            .map_err(|error| error.to_string())?;
        self.activate_document();
        Ok(self.snapshot())
    }

    pub fn open_document(&mut self, path: &Path) -> Result<AppSnapshot, String> {
        self.runtime
            .open_document(path)
            .map_err(|error| error.to_string())?;
        self.activate_document();
        Ok(self.snapshot())
    }

    /// Restoring a session must not steal activation from a newer native or UI open.
    pub fn activate_startup_document(
        &mut self,
        path: Option<&Path>,
        expected_version: Option<DocumentVersion>,
    ) -> Result<Option<AppSnapshot>, String> {
        let current_version = self
            .runtime
            .workspace()
            .active_document()
            .map(|_| self.document_version);
        if current_version != expected_version {
            return Ok(None);
        }
        match path {
            Some(path) => self.open_document(path).map(Some),
            None => self.new_document().map(Some),
        }
    }

    pub fn open_workspace(&mut self, path: &Path) -> Result<AppSnapshot, String> {
        self.runtime
            .open_workspace(path)
            .map_err(|error| error.to_string())?;
        Ok(self.snapshot())
    }

    /// Apply the folder-ignore list used by subsequent workspace scans.
    pub fn set_ignore_list(&mut self, ignore_list: Vec<String>) {
        self.runtime.set_ignore_list(ignore_list);
    }

    pub fn open_workspace_document(&mut self, path: &Path) -> Result<AppSnapshot, String> {
        self.runtime
            .open_workspace_document(path)
            .map_err(|error| error.to_string())?;
        self.activate_document();
        Ok(self.snapshot())
    }

    fn activate_document(&mut self) {
        self.document_version.id += 1;
        self.document_version.revision = 0;
    }

    fn mutate_document(
        &mut self,
        target: DocumentVersion,
        operation: impl FnOnce(&mut Self) -> Result<AppSnapshot, String>,
    ) -> Result<AppSnapshot, String> {
        if self.runtime.workspace().active_document().is_none()
            || target.id != self.document_version.id
            || target.revision <= self.document_version.revision
        {
            return Err("The document changed before this operation completed. Please retry.".into());
        }
        self.document_version.revision = target.revision;
        operation(self)
    }

    pub fn replace_active_document_source(
        &mut self,
        source: impl Into<String>,
    ) -> Result<AppSnapshot, String> {
        self.runtime
            .replace_active_document_source(source)
            .map_err(|error| error.to_string())?;
        Ok(self.snapshot())
    }

    pub fn save_active_document(&mut self) -> Result<AppSnapshot, String> {
        self.runtime
            .save_active_document()
            .map_err(|error| error.to_string())?;
        Ok(self.snapshot())
    }

    pub fn save_active_document_as(&mut self, path: &Path) -> Result<AppSnapshot, String> {
        self.runtime
            .save_active_document_as(path)
            .map_err(|error| error.to_string())?;
        Ok(self.snapshot())
    }

    pub fn has_active_document_external_changes(&mut self) -> Result<bool, String> {
        self.runtime
            .active_document_has_external_modifications()
            .map_err(|error| error.to_string())
    }

    pub fn reload_active_document_from_disk(
        &mut self,
        expected_path: &Path,
        expected_source: &str,
        expected_dirty: bool,
    ) -> Result<AppSnapshot, String> {
        self.runtime
            .reload_active_document_from_disk_if_current(
                expected_path,
                expected_source,
                expected_dirty,
            )
            .map_err(|error| error.to_string())?;
        self.activate_document();
        Ok(self.snapshot())
    }

    /// An explicit "Reload from Disk" chooses the disk version over every
    /// local edit, so only the activation is verified: the request can never
    /// replace a different document, but unsynced buffer edits never block it.
    pub fn revert_active_document_to_disk(
        &mut self,
        expected_path: &Path,
        expected_version: DocumentVersion,
    ) -> Result<AppSnapshot, String> {
        let workspace = self.runtime.workspace();
        if workspace.active_document_path() != Some(expected_path)
            || self.document_version.id != expected_version.id
        {
            return Err(markdowner_core::RELOAD_DOCUMENT_PRECONDITION_ERROR.to_string());
        }
        self.runtime
            .reload_active_document_from_disk()
            .map_err(|error| error.to_string())?;
        self.activate_document();
        Ok(self.snapshot())
    }

    pub fn active_document_disk_source(&mut self) -> Result<String, String> {
        self.runtime
            .active_document_disk_source()
            .map_err(|error| error.to_string())
    }

    pub fn set_mode(&mut self, mode: EditorMode) -> AppSnapshot {
        self.runtime.set_mode(mode);
        self.snapshot()
    }

    pub fn save_open_tabs(
        &self,
        open_tabs: &[String],
        active_tab_path: Option<String>,
        cursor_positions: &HashMap<String, CursorPosition>,
    ) -> Result<(), String> {
        // Persist tabs alongside the existing session payload, keeping
        // mode/theme/recent_documents from live state so the session file
        // stays consistent when only tabs change.
        let Some(session_path) = self.runtime.session_store_path().map(Path::to_path_buf) else {
            return Ok(());
        };
        let workspace = self.runtime.workspace();
        let recent: Vec<PathBuf> = workspace.recent_documents().to_vec();
        let active_document_path = workspace
            .active_document()
            .and_then(|document| document.backing_path())
            .map(Path::to_path_buf);
        let (tabs, active): (Vec<PathBuf>, Option<PathBuf>) =
            if open_tabs.is_empty() && active_tab_path.is_none() {
                match active_document_path {
                    Some(path) => (vec![path.clone()], Some(path)),
                    None => (Vec::new(), None),
                }
            } else {
                (
                    open_tabs.iter().map(PathBuf::from).collect(),
                    active_tab_path.map(PathBuf::from),
                )
            };
        // Drop cursors that no longer correspond to an open tab so the
        // session file doesn't accumulate stale entries forever.
        let tab_paths: std::collections::HashSet<&PathBuf> = tabs.iter().collect();
        let cursor_positions: BTreeMap<PathBuf, CursorPosition> = cursor_positions
            .iter()
            .map(|(path, cursor)| (PathBuf::from(path), *cursor))
            .filter(|(path, _)| tab_paths.contains(path))
            .collect();
        markdowner_core::storage::persist_workspace_session(
            &session_path,
            &recent,
            workspace.mode(),
            workspace.theme(),
            &tabs,
            active.as_deref(),
            &cursor_positions,
        )
        .map_err(|error| error.to_string())
    }

    pub fn load_open_tabs(&self) -> Result<OpenTabsPayload, String> {
        let Some(session_path) = self.runtime.session_store_path().map(Path::to_path_buf) else {
            return Ok(OpenTabsPayload::default());
        };
        let session = markdowner_core::storage::load_workspace_session(&session_path)
            .map_err(|error| error.to_string())?;
        Ok(OpenTabsPayload {
            open_tabs: session
                .open_tabs
                .iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect(),
            active_tab_path: session
                .active_tab_path
                .as_deref()
                .map(|p| p.to_string_lossy().into_owned()),
            cursor_positions: session
                .cursor_positions
                .into_iter()
                .map(|(path, cursor)| (path.to_string_lossy().into_owned(), cursor))
                .collect(),
        })
    }

    pub fn save_draft_backups(&self, entries: &[DraftBackupEntry]) -> Result<(), String> {
        let Some(backups_path) = self.draft_backups_path() else {
            return Ok(());
        };
        // A failed restore must not become permission to erase the only copy
        // of an unsaved draft. Missing files are allowed by the loader.
        markdowner_core::storage::load_draft_backups(&backups_path)
            .map_err(|error| error.to_string())?;
        markdowner_core::storage::persist_draft_backups(&backups_path, entries)
            .map_err(|error| error.to_string())
    }

    pub fn load_draft_backups(&self) -> Result<Vec<DraftBackupEntry>, String> {
        let Some(backups_path) = self.draft_backups_path() else {
            return Ok(Vec::new());
        };
        markdowner_core::storage::load_draft_backups(&backups_path)
            .map_err(|error| error.to_string())
    }

    // Hot-exit draft backups live beside the session file so both stores
    // share the same config-dir lifecycle.
    fn draft_backups_path(&self) -> Option<PathBuf> {
        self.runtime
            .session_store_path()
            .map(|path| path.with_file_name("draft-backups.json"))
    }

    pub fn set_theme_kind(&mut self, theme_kind: ThemeKind) -> AppSnapshot {
        self.runtime
            .set_theme(ThemeSelection::new(theme_kind, None));
        self.snapshot()
    }

    pub fn import_theme(&mut self, path: &Path) -> Result<AppSnapshot, String> {
        self.runtime
            .import_theme_from_path(path)
            .map_err(|error| error.to_string())?;
        Ok(self.snapshot())
    }
}

fn settings_path(app_handle: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_handle
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("settings.json"))
}

fn app_data_dir(app_handle: &AppHandle) -> Result<PathBuf, String> {
    app_handle.path().app_data_dir().map_err(|e| e.to_string())
}

fn shell_config_path_for_shell(home_dir: &Path, shell: Option<&str>) -> PathBuf {
    let shell_name = shell
        .and_then(|value| Path::new(value).file_name())
        .and_then(|value| value.to_str())
        .unwrap_or("zsh");

    match shell_name {
        "bash" => home_dir.join(".bashrc"),
        "zsh" => home_dir.join(".zshrc"),
        _ => home_dir.join(".zshrc"),
    }
}

pub(crate) fn user_home_dir() -> Result<PathBuf, String> {
    #[cfg(windows)]
    {
        windows_integration::user_home_dir()
    }
    #[cfg(not(windows))]
    {
        env::var_os("HOME")
            .map(PathBuf::from)
            .filter(|path| !path.as_os_str().is_empty())
            .ok_or_else(|| "Could not determine home directory for CLI launcher install".to_string())
    }
}

fn path_is_macos_app_executable(path: &Path) -> bool {
    let components = path
        .components()
        .map(|component| component.as_os_str().to_string_lossy())
        .collect::<Vec<_>>();

    components.windows(3).any(|window| {
        window[0].ends_with(".app") && window[1] == "Contents" && window[2] == "MacOS"
    })
}

fn cli_launcher_executable_path() -> PathBuf {
    #[cfg(windows)]
    {
        windows_integration::cli_launcher_executable_path()
    }
    #[cfg(not(windows))]
    {
        env::current_exe()
            .ok()
            .filter(|path| path_is_macos_app_executable(path))
            .unwrap_or_else(|| PathBuf::from(CLI_LAUNCHER_DEFAULT_EXECUTABLE))
    }
}

fn cli_binary_install_path() -> PathBuf {
    #[cfg(windows)]
    {
        windows_integration::cli_binary_install_path()
            .unwrap_or_else(|_| PathBuf::from("mdner.cmd"))
    }
    #[cfg(not(windows))]
    {
        PathBuf::from(CLI_BINARY_INSTALL_PATH)
    }
}

fn double_quote_shell_value(value: &str) -> String {
    value
        .chars()
        .flat_map(|character| match character {
            '\\' => "\\\\".chars().collect::<Vec<_>>(),
            '"' => "\\\"".chars().collect::<Vec<_>>(),
            '$' => "\\$".chars().collect::<Vec<_>>(),
            '`' => "\\`".chars().collect::<Vec<_>>(),
            _ => vec![character],
        })
        .collect()
}

fn cli_launcher_alias_command_for_path(executable_path: &Path) -> String {
    format!(
        "alias markdowner=\"{}\"",
        double_quote_shell_value(&executable_path.to_string_lossy())
    )
}

fn cli_launcher_managed_block(alias_command: &str) -> String {
    CLI_LAUNCHER_BLOCK.render(alias_command)
}

fn install_cli_launcher_alias(
    shell_config_path: &Path,
    alias_command: &str,
) -> Result<CliLauncherInstallResult, String> {
    let existing = match std::fs::read_to_string(shell_config_path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(error.to_string()),
    };
    let managed_block = cli_launcher_managed_block(alias_command);
    let already_installed = existing.contains(&managed_block)
        || existing.lines().any(|line| line.trim() == alias_command);

    if !already_installed {
        if let Some(parent) = shell_config_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }

        let next_contents = CLI_LAUNCHER_BLOCK.append_to(
            CLI_LAUNCHER_BLOCK.remove_from(&existing),
            &managed_block,
        );
        std::fs::write(shell_config_path, next_contents).map_err(|e| e.to_string())?;
    }

    Ok(CliLauncherInstallResult {
        shell_config_path: shell_config_path.display().to_string(),
        alias_command: alias_command.to_string(),
        already_installed,
    })
}

fn ctrl_g_launcher_managed_block(snippet: &str) -> String {
    CTRL_G_LAUNCHER_BLOCK.render(snippet)
}

fn install_ctrl_g_launcher_block(
    shell_config_path: &Path,
    managed_block: &str,
) -> Result<CtrlGLauncherActionResult, String> {
    let existing = match std::fs::read_to_string(shell_config_path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(error.to_string()),
    };

    let already_installed = existing.contains(managed_block);

    if !already_installed {
        if let Some(parent) = shell_config_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }

        // Strip any stale block (e.g. left over from an older install path)
        // before appending so we never accumulate duplicates.
        let next_contents = CTRL_G_LAUNCHER_BLOCK.append_to(
            CTRL_G_LAUNCHER_BLOCK.remove_from(&existing),
            managed_block,
        );
        std::fs::write(shell_config_path, next_contents).map_err(|e| e.to_string())?;
    }

    Ok(CtrlGLauncherActionResult {
        shell_config_path: shell_config_path.display().to_string(),
        already_done: already_installed,
    })
}

fn uninstall_ctrl_g_launcher_block(
    shell_config_path: &Path,
) -> Result<CtrlGLauncherActionResult, String> {
    let existing = match std::fs::read_to_string(shell_config_path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(CtrlGLauncherActionResult {
                shell_config_path: shell_config_path.display().to_string(),
                already_done: true,
            });
        }
        Err(error) => return Err(error.to_string()),
    };

    if !existing.contains(CTRL_G_LAUNCHER_BEGIN_MARKER) {
        return Ok(CtrlGLauncherActionResult {
            shell_config_path: shell_config_path.display().to_string(),
            already_done: true,
        });
    }

    let next_contents = CTRL_G_LAUNCHER_BLOCK.remove_from(&existing);
    std::fs::write(shell_config_path, next_contents).map_err(|e| e.to_string())?;

    Ok(CtrlGLauncherActionResult {
        shell_config_path: shell_config_path.display().to_string(),
        already_done: false,
    })
}

fn ctrl_g_launcher_is_installed(shell_config_path: &Path) -> bool {
    std::fs::read_to_string(shell_config_path)
        .map(|contents| CTRL_G_LAUNCHER_BLOCK.marker_is_present(&contents))
        .unwrap_or(false)
}

#[tauri::command]
fn install_cli_launcher() -> Result<CliLauncherInstallResult, String> {
    let home_dir = user_home_dir()?;
    let shell = env::var("SHELL").ok();
    let shell_config_path = shell_config_path_for_shell(&home_dir, shell.as_deref());
    let executable_path = cli_launcher_executable_path();
    let alias_command = cli_launcher_alias_command_for_path(&executable_path);

    install_cli_launcher_alias(&shell_config_path, &alias_command)
}

#[tauri::command]
fn ctrl_g_launcher_status() -> Result<CtrlGLauncherStatus, String> {
    #[cfg(windows)]
    {
        let (shell_config_path, snippet, installed) = windows_integration::ctrl_g_status()?;
        return Ok(CtrlGLauncherStatus {
            shell_config_path: shell_config_path.display().to_string(),
            snippet,
            installed,
        });
    }
    #[cfg(not(windows))]
    {
        let home_dir = user_home_dir()?;
        let shell = env::var("SHELL").ok();
        let shell_config_path = shell_config_path_for_shell(&home_dir, shell.as_deref());
        let installed = ctrl_g_launcher_is_installed(&shell_config_path);

        Ok(CtrlGLauncherStatus {
            shell_config_path: shell_config_path.display().to_string(),
            snippet: CTRL_G_LAUNCHER_SNIPPET.to_string(),
            installed,
        })
    }
}

#[tauri::command]
fn install_ctrl_g_launcher() -> Result<CtrlGLauncherActionResult, String> {
    #[cfg(windows)]
    {
        let (shell_config_path, already_done) = windows_integration::install_ctrl_g()?;
        return Ok(CtrlGLauncherActionResult {
            shell_config_path: shell_config_path.display().to_string(),
            already_done,
        });
    }
    #[cfg(not(windows))]
    {
        let home_dir = user_home_dir()?;
        let shell = env::var("SHELL").ok();
        let shell_config_path = shell_config_path_for_shell(&home_dir, shell.as_deref());
        let managed_block = ctrl_g_launcher_managed_block(CTRL_G_LAUNCHER_SNIPPET);

        install_ctrl_g_launcher_block(&shell_config_path, &managed_block)
    }
}

#[tauri::command]
fn uninstall_ctrl_g_launcher() -> Result<CtrlGLauncherActionResult, String> {
    #[cfg(windows)]
    {
        let (shell_config_path, already_done) = windows_integration::uninstall_ctrl_g()?;
        return Ok(CtrlGLauncherActionResult {
            shell_config_path: shell_config_path.display().to_string(),
            already_done,
        });
    }
    #[cfg(not(windows))]
    {
        let home_dir = user_home_dir()?;
        let shell = env::var("SHELL").ok();
        let shell_config_path = shell_config_path_for_shell(&home_dir, shell.as_deref());

        uninstall_ctrl_g_launcher_block(&shell_config_path)
    }
}

fn cli_binary_wrapper_script_for_target(target_executable: &Path) -> String {
    // A tiny wrapper that forwards all arguments to the app's CLI binary.
    // The tag comment lets uninstall recognise scripts we own and avoid
    // clobbering an unrelated mdner that the user (or a package manager)
    // might have placed there.
    #[cfg(windows)]
    {
        windows_integration::wrapper_script(target_executable)
    }
    #[cfg(not(windows))]
    {
        format!(
            "#!/bin/sh\n{tag}\nexec \"{target}\" \"$@\"\n",
            tag = CLI_BINARY_SCRIPT_TAG,
            target = double_quote_shell_value(&target_executable.to_string_lossy()),
        )
    }
}

fn path_value_contains_dir(raw_path: &std::ffi::OsStr, dir: &Path) -> bool {
    let dir_str = dir.to_string_lossy();
    env::split_paths(raw_path).any(|candidate| candidate.to_string_lossy() == dir_str)
}

/// PATH as the user's login shell sees it. A GUI app launched from the
/// Dock/Finder inherits launchd's minimal PATH (`/usr/bin:/bin:...`), which
/// says nothing about the terminal the user will actually type `mdner` into —
/// checking only the process PATH made the Settings panel warn that
/// /usr/local/bin is missing even on stock macOS, where every login shell
/// gets it via /etc/paths + path_helper. `-l -c` runs the profile chain
/// without going interactive; local-agent discovery enforces the same bounded,
/// capped subprocess contract used by its capability probes.
pub(crate) fn login_shell_path_value() -> Option<std::ffi::OsString> {
    local_agents::login_shell_path_value()
}

fn cli_binary_directory_is_in_path(install_path: &Path) -> bool {
    let Some(parent) = install_path.parent() else {
        return false;
    };
    if env::var_os("PATH").is_some_and(|raw| path_value_contains_dir(&raw, parent)) {
        return true;
    }
    login_shell_path_value().is_some_and(|raw| path_value_contains_dir(&raw, parent))
}

fn cli_binary_install_is_ours(install_path: &Path) -> bool {
    match std::fs::read_to_string(install_path) {
        #[cfg(windows)]
        Ok(contents) => windows_integration::wrapper_is_ours(&contents),
        #[cfg(not(windows))]
        Ok(contents) => contents.contains(CLI_BINARY_SCRIPT_TAG),
        Err(_) => false,
    }
}

/// Escape a string so it can be embedded inside an AppleScript double-quoted
/// string literal. AppleScript treats `"` and `\` specially.
#[cfg(target_os = "macos")]
fn apple_script_string_escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            _ => out.push(ch),
        }
    }
    out
}

#[cfg(target_os = "macos")]
fn run_privileged_shell_command(shell_command: &str) -> Result<(), String> {
    let prompt = "Markdowner needs administrator access to update /usr/local/bin.";
    let osa_script = format!(
        r#"do shell script "{}" with prompt "{}" with administrator privileges"#,
        apple_script_string_escape(shell_command),
        apple_script_string_escape(prompt),
    );
    let output = std::process::Command::new("osascript")
        .arg("-e")
        .arg(&osa_script)
        .output()
        .map_err(|error| format!("Could not spawn osascript: {error}"))?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if stderr.contains("User canceled") || stderr.contains("(-128)") {
        Err("Cancelled".to_string())
    } else if stderr.is_empty() {
        Err("Admin escalation failed".to_string())
    } else {
        Err(stderr)
    }
}

#[cfg(not(target_os = "macos"))]
fn run_privileged_shell_command(_shell_command: &str) -> Result<(), String> {
    Err("Admin escalation is only supported on macOS in this build".to_string())
}

fn write_cli_binary_script(install_path: &Path, script: &str) -> Result<(), String> {
    if let Some(parent) = install_path.parent() {
        // A directory we create here must end up traversable by everyone, not
        // just by whoever ran the installer: the whole point of the wrapper is
        // that *any* login shell can exec it. `create_dir_all` applies the
        // process umask, which is not ours to assume, so stamp the mode
        // explicitly — but only on a directory that did not exist yet, so we
        // never re-mode a prefix the user or Homebrew already owns.
        let created_parent = !parent.exists();
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create {}: {error}", parent.display()))?;
        if created_parent {
            set_directory_traversable(parent)
                .map_err(|error| format!("Could not set mode on {}: {error}", parent.display()))?;
        }
    }
    std::fs::write(install_path, script).map_err(|error| error.to_string())?;
    set_executable_permission(install_path).map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(unix)]
fn set_executable_permission(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mut perms = std::fs::metadata(path)?.permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(path, perms)
}

#[cfg(not(unix))]
fn set_executable_permission(_path: &Path) -> std::io::Result<()> {
    Ok(())
}

/// On Unix the executable bit on a directory *is* the traversable bit, so a
/// directory we just created gets the same 0o755 as the wrapper inside it.
fn set_directory_traversable(path: &Path) -> std::io::Result<()> {
    set_executable_permission(path)
}

/// The one-shot root command behind the escalated install.
///
/// `mkdir -p` alone is not enough: it applies whatever umask the escalated
/// shell happens to carry, and a restrictive one (077) leaves a brand-new
/// /usr/local/bin as `drwx------ root:wheel`. The wrapper inside it is then
/// chmod 755 but unreachable — every shell reports `permission denied:
/// /usr/local/bin/mdner`, so Ctrl+G in Claude Code / Codex silently fails to
/// open Markdowner. `umask 022` fixes the creation case; `chmod go+rx` repairs
/// a prefix an earlier build already created that way. `go+rx` only *adds*
/// bits, so a Homebrew-style group-writable /usr/local/bin keeps its mode.
fn privileged_cli_binary_install_command(
    parent: &Path,
    tmp_path: &Path,
    install_path: &Path,
) -> String {
    let quote = |value: &Path| format!("\"{}\"", double_quote_shell_value(&value.to_string_lossy()));
    let parent = quote(parent);
    let dest = quote(install_path);
    format!(
        "umask 022 && mkdir -p {parent} && chmod go+rx {parent} \
&& mv {tmp} {dest} && chmod 755 {dest}",
        parent = parent,
        tmp = quote(tmp_path),
        dest = dest,
    )
}

fn install_cli_binary_at(
    install_path: &Path,
    target_executable: &Path,
) -> Result<CliBinaryActionResult, String> {
    let script = cli_binary_wrapper_script_for_target(target_executable);

    // No-op if an identical wrapper already exists.
    if let Ok(existing) = std::fs::read_to_string(install_path)
        && existing == script
    {
        return Ok(CliBinaryActionResult {
            install_path: install_path.display().to_string(),
            target_executable: target_executable.display().to_string(),
            already_done: true,
        });
    }

    // Try a plain write first — works when /usr/local/bin/ is user-writable
    // (e.g. dev machines with a chowned prefix). If that fails, escalate.
    let direct_result = write_cli_binary_script(install_path, &script);
    if direct_result.is_ok() {
        return Ok(CliBinaryActionResult {
            install_path: install_path.display().to_string(),
            target_executable: target_executable.display().to_string(),
            already_done: false,
        });
    }

    // Escalation path: write to a temp file, then sudo-move + chmod via
    // osascript so the user only sees one password prompt.
    let mut tmp_path = env::temp_dir();
    tmp_path.push(format!(
        "markdowner-cli-wrapper-{}-{}.sh",
        std::process::id(),
        chrono_nanos_or_zero(),
    ));
    std::fs::write(&tmp_path, &script)
        .map_err(|error| format!("Could not stage wrapper script: {error}"))?;

    let parent = install_path
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("/usr/local/bin"));

    let shell_command = privileged_cli_binary_install_command(&parent, &tmp_path, install_path);

    let escalation_result = run_privileged_shell_command(&shell_command);
    // Best-effort cleanup if mv didn't consume the tmp file (e.g. on cancel).
    let _ = std::fs::remove_file(&tmp_path);

    escalation_result?;

    Ok(CliBinaryActionResult {
        install_path: install_path.display().to_string(),
        target_executable: target_executable.display().to_string(),
        already_done: false,
    })
}

fn uninstall_cli_binary_at(
    install_path: &Path,
    target_executable: &Path,
) -> Result<CliBinaryActionResult, String> {
    if !install_path.exists() {
        return Ok(CliBinaryActionResult {
            install_path: install_path.display().to_string(),
            target_executable: target_executable.display().to_string(),
            already_done: true,
        });
    }

    if !cli_binary_install_is_ours(install_path) {
        return Err(format!(
            "{} exists but was not installed by Markdowner. Remove it manually.",
            install_path.display()
        ));
    }

    let direct_result = std::fs::remove_file(install_path);
    if direct_result.is_ok() {
        return Ok(CliBinaryActionResult {
            install_path: install_path.display().to_string(),
            target_executable: target_executable.display().to_string(),
            already_done: false,
        });
    }

    let shell_command = format!(
        "rm -f \"{}\"",
        double_quote_shell_value(&install_path.to_string_lossy())
    );
    run_privileged_shell_command(&shell_command)?;
    Ok(CliBinaryActionResult {
        install_path: install_path.display().to_string(),
        target_executable: target_executable.display().to_string(),
        already_done: false,
    })
}

/// Best-effort nanosecond stamp for temp-file uniqueness. We avoid bringing in
/// the `chrono` crate just for this.
fn chrono_nanos_or_zero() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

#[tauri::command]
fn cli_binary_status() -> Result<CliBinaryStatus, String> {
    let install_path = cli_binary_install_path();
    let target = cli_launcher_executable_path();
    Ok(CliBinaryStatus {
        installed: install_path.exists() && cli_binary_install_is_ours(&install_path),
        in_path: cli_binary_directory_is_in_path(&install_path),
        install_path: install_path.display().to_string(),
        target_executable: target.display().to_string(),
    })
}

#[tauri::command]
fn install_cli_binary() -> Result<CliBinaryActionResult, String> {
    let target = cli_launcher_executable_path();
    #[cfg(windows)]
    {
        let (install_path, already_done) = windows_integration::install_cli_binary(&target)?;
        return Ok(CliBinaryActionResult {
            install_path: install_path.display().to_string(),
            target_executable: target.display().to_string(),
            already_done,
        });
    }
    #[cfg(not(windows))]
    {
        let install_path = cli_binary_install_path();
        install_cli_binary_at(&install_path, &target)
    }
}

#[tauri::command]
fn uninstall_cli_binary() -> Result<CliBinaryActionResult, String> {
    let target = cli_launcher_executable_path();
    #[cfg(windows)]
    {
        let (install_path, already_done) = windows_integration::uninstall_cli_binary()?;
        return Ok(CliBinaryActionResult {
            install_path: install_path.display().to_string(),
            target_executable: target.display().to_string(),
            already_done,
        });
    }
    #[cfg(not(windows))]
    {
        let install_path = cli_binary_install_path();
        uninstall_cli_binary_at(&install_path, &target)
    }
}

fn load_desktop_settings(
    app_handle: &AppHandle,
) -> Result<markdowner_core::settings::Settings, String> {
    let path = settings_path(app_handle)?;
    let raw = std::fs::read_to_string(&path).unwrap_or_else(|_| "{}".to_string());
    let settings: markdowner_core::settings::Settings =
        serde_json::from_str(&raw).unwrap_or_default();
    Ok(settings)
}

fn build_menu_item<R: Runtime>(
    app: &AppHandle<R>,
    descriptor: MenuCommandDescriptor,
) -> tauri::Result<tauri::menu::MenuItem<R>> {
    let mut builder = MenuItemBuilder::with_id(descriptor.id, descriptor.label);
    if let Some(accel) = descriptor.accelerator {
        builder = builder.accelerator(accel);
    }
    builder.build(app)
}

fn recent_document_menu_command(path: &str) -> String {
    format!("{MENU_COMMAND_OPEN_RECENT_DOCUMENT_PREFIX}{path}")
}

fn build_recent_menu<R: Runtime>(
    app: &AppHandle<R>,
    recent_documents: &[String],
) -> tauri::Result<tauri::menu::Submenu<R>> {
    let mut recent_menu_builder = SubmenuBuilder::with_id(app, MENU_RECENT_ID, MENU_RECENT_TITLE);

    if recent_documents.is_empty() {
        let empty_item = MenuItemBuilder::with_id(MENU_RECENT_EMPTY_ID, MENU_RECENT_EMPTY_LABEL)
            .enabled(false)
            .build(app)?;
        recent_menu_builder = recent_menu_builder.item(&empty_item);
    } else {
        for path in recent_documents {
            let item =
                MenuItemBuilder::with_id(recent_document_menu_command(path), path).build(app)?;
            recent_menu_builder = recent_menu_builder.item(&item);
        }
    }

    recent_menu_builder.build()
}

#[cfg(target_os = "macos")]
fn build_native_app_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<tauri::menu::Submenu<R>> {
    let package_info = app.package_info();
    let config = app.config();
    let about_metadata = tauri::menu::AboutMetadata {
        name: Some(package_info.name.clone()),
        version: Some(package_info.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config
            .bundle
            .publisher
            .clone()
            .map(|publisher| vec![publisher]),
        ..Default::default()
    };

    SubmenuBuilder::with_id(app, MENU_MACOS_APP_ID, package_info.name.clone())
        .about(Some(about_metadata))
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .separator()
        .quit()
        .build()
}

fn build_app_menu<R: Runtime>(
    app: &AppHandle<R>,
    recent_documents: &[String],
) -> tauri::Result<Menu<R>> {
    let mut file_menu_builder = SubmenuBuilder::with_id(app, MENU_FILE_ID, MENU_FILE_TITLE);
    for descriptor in FILE_MENU_COMMANDS {
        let item = build_menu_item(app, *descriptor)?;
        file_menu_builder = file_menu_builder.item(&item);
    }
    let recent_menu = build_recent_menu(app, recent_documents)?;
    file_menu_builder = file_menu_builder.item(&recent_menu);
    let file_menu = file_menu_builder.build()?;

    let edit_menu = SubmenuBuilder::with_id(app, MENU_EDIT_ID, MENU_EDIT_TITLE)
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .separator()
        .select_all()
        .build()?;

    let mut view_menu_builder = SubmenuBuilder::with_id(app, MENU_VIEW_ID, MENU_VIEW_TITLE);
    for descriptor in VIEW_MENU_COMMANDS {
        let item = build_menu_item(app, *descriptor)?;
        view_menu_builder = view_menu_builder.item(&item);
    }
    let view_menu = view_menu_builder.build()?;

    let mut menu_builder = MenuBuilder::new(app);
    for section in top_level_menu_sections() {
        match section {
            #[cfg(target_os = "macos")]
            TopLevelMenuSection::NativeApp => {
                let native_app_menu = build_native_app_menu(app)?;
                menu_builder = menu_builder.item(&native_app_menu);
            }
            TopLevelMenuSection::File => {
                menu_builder = menu_builder.item(&file_menu);
            }
            TopLevelMenuSection::Edit => {
                menu_builder = menu_builder.item(&edit_menu);
            }
            TopLevelMenuSection::View => {
                menu_builder = menu_builder.item(&view_menu);
            }
        }
    }

    menu_builder.build()
}

#[cfg(windows)]
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WindowsMenuEntry {
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    shortcut: Option<String>,
    enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    checked: Option<bool>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    items: Vec<WindowsMenuEntry>,
}

#[cfg(windows)]
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WindowsMenuSection {
    id: &'static str,
    title: &'static str,
    access_key: &'static str,
    items: Vec<WindowsMenuEntry>,
}

#[cfg(windows)]
fn windows_shortcut(accelerator: Option<&str>) -> Option<String> {
    accelerator.map(|value| value.replace("CmdOrCtrl", "Ctrl"))
}

#[cfg(windows)]
fn windows_command_entry(
    id: &str,
    label: &str,
    shortcut: Option<String>,
    enabled: bool,
) -> WindowsMenuEntry {
    WindowsMenuEntry {
        kind: "command",
        id: Some(id.to_string()),
        label: Some(label.to_string()),
        shortcut,
        enabled,
        checked: None,
        items: Vec::new(),
    }
}

#[cfg(windows)]
fn windows_separator() -> WindowsMenuEntry {
    WindowsMenuEntry {
        kind: "separator",
        id: None,
        label: None,
        shortcut: None,
        enabled: true,
        checked: None,
        items: Vec::new(),
    }
}

#[cfg(windows)]
fn windows_app_menu_model_from_snapshot(snapshot: &AppSnapshot) -> Vec<WindowsMenuSection> {
    let has_document = snapshot.active_document_name.is_some();
    let has_workspace = snapshot.root_dir.is_some();
    let mut file_items = Vec::new();
    for descriptor in FILE_MENU_COMMANDS {
        let enabled = match descriptor.id {
            MENU_COMMAND_SAVE_ACTIVE_DOCUMENT
            | MENU_COMMAND_SAVE_ACTIVE_DOCUMENT_AS
            | MENU_COMMAND_RELOAD_ACTIVE_DOCUMENT => has_document,
            _ => true,
        };
        file_items.push(windows_command_entry(
            descriptor.id,
            descriptor.label,
            windows_shortcut(descriptor.accelerator),
            enabled,
        ));
    }
    let recent_items = if snapshot.recent_documents.is_empty() {
        vec![windows_command_entry(
            MENU_RECENT_EMPTY_ID,
            MENU_RECENT_EMPTY_LABEL,
            None,
            false,
        )]
    } else {
        snapshot
            .recent_documents
            .iter()
            .map(|path| {
                windows_command_entry(&recent_document_menu_command(path), path, None, true)
            })
            .collect()
    };
    file_items.push(WindowsMenuEntry {
        kind: "submenu",
        id: Some(MENU_RECENT_ID.to_string()),
        label: Some(MENU_RECENT_TITLE.to_string()),
        shortcut: None,
        enabled: true,
        checked: None,
        items: recent_items,
    });
    file_items.push(windows_separator());
    file_items.push(windows_command_entry(
        "windows-action:import-theme",
        "Import CSS…",
        None,
        true,
    ));
    file_items.push(windows_separator());
    for (id, label, enabled) in [
        ("windows-action:export-html", "Export as HTML…", has_document),
        ("windows-action:export-pdf", "Export as PDF…", has_document),
        ("windows-action:export-image", "Export as Image…", has_document),
        (
            "windows-action:export-workspace-html",
            "Export All Markdown as HTML…",
            has_workspace,
        ),
        (
            "windows-action:export-workspace-pdf",
            "Export All Markdown as PDFs…",
            has_workspace,
        ),
    ] {
        file_items.push(windows_command_entry(id, label, None, enabled));
    }
    file_items.push(windows_separator());
    file_items.push(windows_command_entry(
        "windows-action:settings",
        "Settings",
        None,
        true,
    ));

    let edit_items = vec![
        windows_command_entry("windows-edit:undo", "Undo", Some("Ctrl+Z".into()), true),
        windows_command_entry("windows-edit:redo", "Redo", Some("Ctrl+Y".into()), true),
        windows_separator(),
        windows_command_entry("windows-edit:cut", "Cut", Some("Ctrl+X".into()), true),
        windows_command_entry("windows-edit:copy", "Copy", Some("Ctrl+C".into()), true),
        windows_command_entry("windows-edit:paste", "Paste", Some("Ctrl+V".into()), true),
        windows_separator(),
        windows_command_entry(
            "windows-edit:select-all",
            "Select All",
            Some("Ctrl+A".into()),
            true,
        ),
    ];

    let mut view_items = Vec::new();
    for descriptor in VIEW_MENU_COMMANDS {
        view_items.push(windows_command_entry(
            descriptor.id,
            descriptor.label,
            windows_shortcut(descriptor.accelerator),
            true,
        ));
    }
    view_items.push(windows_separator());
    view_items.push(WindowsMenuEntry {
        kind: "radio",
        id: Some("windows-action:theme-light".into()),
        label: Some("Light".into()),
        shortcut: None,
        enabled: true,
        checked: Some(snapshot.theme.kind() == ThemeKind::BuiltInLight),
        items: Vec::new(),
    });
    view_items.push(WindowsMenuEntry {
        kind: "radio",
        id: Some("windows-action:theme-dark".into()),
        label: Some("Dark".into()),
        shortcut: None,
        enabled: true,
        checked: Some(snapshot.theme.kind() == ThemeKind::BuiltInDark),
        items: Vec::new(),
    });
    view_items.push(WindowsMenuEntry {
        kind: "radio",
        id: Some("windows-action:theme-system".into()),
        label: Some("System".into()),
        shortcut: None,
        enabled: true,
        checked: None,
        items: Vec::new(),
    });
    view_items.push(windows_separator());
    view_items.push(windows_command_entry(
        "windows-action:keyboard-shortcuts",
        "Show Keyboard Shortcuts",
        Some("Ctrl+/".into()),
        true,
    ));

    vec![
        WindowsMenuSection {
            id: MENU_FILE_ID,
            title: MENU_FILE_TITLE,
            access_key: "F",
            items: file_items,
        },
        WindowsMenuSection {
            id: MENU_EDIT_ID,
            title: MENU_EDIT_TITLE,
            access_key: "E",
            items: edit_items,
        },
        WindowsMenuSection {
            id: "view",
            title: MENU_VIEW_TITLE,
            access_key: "V",
            items: view_items,
        },
    ]
}

#[cfg(windows)]
#[tauri::command]
fn windows_app_menu_model(
    window: WebviewWindow,
    state: State<'_, DesktopAppState>,
) -> Result<Vec<WindowsMenuSection>, String> {
    with_backend(state, window, |backend| {
        Ok(windows_app_menu_model_from_snapshot(&backend.snapshot()))
    })
}

#[cfg(windows)]
#[tauri::command]
fn dispatch_app_menu_command(app: AppHandle, command: String) -> Result<(), String> {
    let Some(command) = menu_command_from_id(&command) else {
        return Err(format!("Unknown menu command: {command}"));
    };
    emit_menu_command(&app, command);
    Ok(())
}

#[cfg(windows)]
#[tauri::command]
fn read_clipboard_text() -> Result<String, String> {
    windows_integration::read_clipboard_text()
}

fn menu_command_from_id(id: &str) -> Option<String> {
    if id.starts_with(MENU_COMMAND_OPEN_RECENT_DOCUMENT_PREFIX) {
        return Some(id.to_string());
    }

    match id {
        MENU_COMMAND_NEW_DOCUMENT => Some(MENU_COMMAND_NEW_DOCUMENT.to_string()),
        MENU_COMMAND_NEW_WINDOW => Some(MENU_COMMAND_NEW_WINDOW.to_string()),
        MENU_COMMAND_OPEN_DOCUMENT => Some(MENU_COMMAND_OPEN_DOCUMENT.to_string()),
        MENU_COMMAND_OPEN_WORKSPACE => Some(MENU_COMMAND_OPEN_WORKSPACE.to_string()),
        MENU_COMMAND_SAVE_ACTIVE_DOCUMENT => Some(MENU_COMMAND_SAVE_ACTIVE_DOCUMENT.to_string()),
        MENU_COMMAND_SAVE_ACTIVE_DOCUMENT_AS => {
            Some(MENU_COMMAND_SAVE_ACTIVE_DOCUMENT_AS.to_string())
        }
        MENU_COMMAND_RELOAD_ACTIVE_DOCUMENT => {
            Some(MENU_COMMAND_RELOAD_ACTIVE_DOCUMENT.to_string())
        }
        MENU_COMMAND_CLOSE_WINDOW => Some(MENU_COMMAND_CLOSE_WINDOW.to_string()),
        MENU_COMMAND_QUIT_APP => Some(MENU_COMMAND_QUIT_APP.to_string()),
        MENU_COMMAND_SET_MODE_WYSIWYG => Some(MENU_COMMAND_SET_MODE_WYSIWYG.to_string()),
        MENU_COMMAND_SET_MODE_EDITOR => Some(MENU_COMMAND_SET_MODE_EDITOR.to_string()),
        MENU_COMMAND_SET_MODE_SPLITVIEW => Some(MENU_COMMAND_SET_MODE_SPLITVIEW.to_string()),
        _ => None,
    }
}

fn emit_menu_command<R: Runtime>(app: &AppHandle<R>, command: String) {
    let windows = app.webview_windows();
    let focused_window = windows
        .values()
        .find(|window| window.is_focused().unwrap_or(false));

    if let Some(window) = focused_window {
        let _ = window.emit(MENU_COMMAND_EVENT, command);
        return;
    }
    // After ⌘W closed the last window the app stays active with no visible
    // window. A command such as New or Open must not run in that hidden
    // window; present it first, the way Zed opens a window for ⌘N.
    let any_visible = windows
        .values()
        .any(|window| window.is_visible().unwrap_or(false));
    if !any_visible && menu_command_presents_window(&command) {
        focus_main_window(app);
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.emit(MENU_COMMAND_EVENT, command);
            return;
        }
    }
    let _ = app.emit(MENU_COMMAND_EVENT, command);
}

fn menu_command_presents_window(command: &str) -> bool {
    !matches!(command, MENU_COMMAND_CLOSE_WINDOW | MENU_COMMAND_QUIT_APP)
}

fn sync_app_menu<R: Runtime>(app: &AppHandle<R>, backend: &DesktopBackend) {
    let snapshot = backend.snapshot();

    if let Ok(menu) = build_app_menu(app, &snapshot.recent_documents) {
        let _ = app.set_menu(menu);
        #[cfg(windows)]
        windows_menu::hide_all_menus(app);
    }
}

fn session_store_path(app_handle: &AppHandle) -> Result<PathBuf, tauri::Error> {
    app_handle
        .path()
        .app_config_dir()
        .map(|path| path.join("workspace-session.json"))
}

fn open_startup_paths(backend: &mut DesktopBackend, paths: &[PathBuf]) -> Result<(), String> {
    open_startup_paths_with_snapshots(backend, paths).map(|_| ())
}

fn open_startup_paths_with_snapshots(
    backend: &mut DesktopBackend,
    paths: &[PathBuf],
) -> Result<Vec<AppSnapshot>, String> {
    let mut opened_file_tabs = Vec::new();
    let mut snapshots = Vec::new();

    for path in paths {
        if path.is_file() {
            backend.open_document(path)?;
            opened_file_tabs.push(path.to_string_lossy().into_owned());
            snapshots.push(backend.snapshot());
        } else if path.is_dir() {
            backend.open_workspace(path)?;
            snapshots.push(backend.snapshot());
        }
    }

    if let Some(active_tab_path) = opened_file_tabs.last().cloned() {
        backend.save_open_tabs(&opened_file_tabs, Some(active_tab_path), &HashMap::new())?;
    }

    Ok(snapshots)
}

// Resolve a CLI path argument against an optional working directory. Relative
// paths must be anchored to the shell's CWD so commands like
// `markdowner README.md` open the file the user expects.
fn resolve_cli_path(raw: &str, cwd: Option<&Path>) -> PathBuf {
    let candidate = Path::new(raw);
    if candidate.is_absolute() {
        return candidate.to_path_buf();
    }
    let base = match cwd {
        Some(path) => Some(path.to_path_buf()),
        None => env::current_dir().ok(),
    };
    match base {
        Some(base) => base.join(candidate),
        None => candidate.to_path_buf(),
    }
}

fn resolve_cli_open_paths<I, S>(args: I, cwd: Option<&Path>) -> Vec<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .filter_map(|arg| {
            let raw = arg.as_ref();
            if raw.is_empty() || raw == "--" || raw == "--wait" || raw == "-w" {
                return None;
            }
            let path = resolve_cli_path(raw, cwd);
            if path.is_file() || path.is_dir() {
                Some(path)
            } else {
                None
            }
        })
        .collect()
}

// ---------------------------------------------------------------------------
// `mdner --wait` support (the `code --wait` convention).
//
// A `--wait` invocation never becomes the GUI: it sends the file path over a
// dedicated unix socket owned by the primary instance and then blocks until
// the primary replies (tab closed) or the socket reaches EOF (app quit or
// crashed). Cold starts spawn the GUI detached first, then connect.
// ---------------------------------------------------------------------------

/// Open streams blocked on `--wait`, keyed by the canonical document path.
struct PendingCliWaits(Mutex<HashMap<String, Vec<CliWaitStream>>>);

const EXTERNAL_OPEN_REQUESTED_EVENT: &str = "markdowner://external-open-requested";

/// Documents requested from outside the app (Finder, a second `markdowner`
/// launch, `mdner --wait`) wait here until the main window drains them.
///
/// Activating them in the backend and pushing a snapshot event raced the
/// frontend's session restore: an event sent before the webview listened was
/// lost, and a restore that finished later re-activated the previously viewed
/// document. The frontend drains this queue only after its restore settles,
/// through the same open flow as an in-app open, so the request always wins.
#[derive(Default)]
struct PendingExternalOpens(Mutex<Vec<String>>);

impl PendingExternalOpens {
    fn push(&self, paths: impl IntoIterator<Item = String>) {
        if let Ok(mut pending) = self.0.lock() {
            for path in paths {
                if !pending.contains(&path) {
                    pending.push(path);
                }
            }
        }
    }

    fn take(&self) -> Vec<String> {
        self.0
            .lock()
            .map(|mut pending| std::mem::take(&mut *pending))
            .unwrap_or_default()
    }
}

/// Route native open requests: documents are queued for the main window and
/// folders still open directly as the main window's workspace.
fn request_external_opens(app: &AppHandle, paths: &[PathBuf]) {
    if paths.is_empty() || app.state::<session_flush::SessionFlush>().is_pending() {
        return;
    }
    let (folders, documents): (Vec<&PathBuf>, Vec<&PathBuf>) =
        paths.iter().partition(|path| path.is_dir());

    if !folders.is_empty()
        && let Some(window) = app.get_webview_window("main")
        && let Ok(mut backend) = app.state::<DesktopAppState>().main.lock()
    {
        backend.set_ignore_list(load_desktop_settings(app).unwrap_or_default().ignore_list);
        for folder in folders {
            if backend.open_workspace(folder).is_ok() {
                let _ = window.emit("markdowner://update-snapshot", backend.snapshot());
            }
        }
    }

    if !documents.is_empty() {
        app.state::<PendingExternalOpens>().push(
            documents
                .into_iter()
                .map(|path| path.to_string_lossy().into_owned()),
        );
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.emit_to(window.label(), EXTERNAL_OPEN_REQUESTED_EVENT, ());
        }
    }
    focus_main_window(app);
}

/// Frontend hook: the main window takes queued external opens once its
/// session restore has settled. Other windows never receive them.
#[tauri::command]
fn take_pending_external_opens(
    window: WebviewWindow,
    pending: State<'_, PendingExternalOpens>,
) -> Vec<String> {
    if window.label() != "main" {
        return Vec::new();
    }
    pending.take()
}

fn cli_wait_socket_path() -> PathBuf {
    cli_wait_endpoint()
}

/// Canonical key for a waited-on path. macOS aliases like `/tmp` →
/// `/private/tmp` must collapse so the key registered by the wait client
/// matches the tab path the frontend reports on close.
fn cli_wait_key(path: &Path) -> String {
    std::fs::canonicalize(path)
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .into_owned()
}

/// Returns the path to wait on when the args contain `--wait`/`-w`.
fn parse_cli_wait_invocation<I: Iterator<Item = String>>(args: I) -> Option<String> {
    let mut wait = false;
    let mut paths: Vec<String> = Vec::new();
    for arg in args {
        match arg.as_str() {
            "--wait" | "-w" => wait = true,
            _ => paths.push(arg),
        }
    }
    if wait { paths.into_iter().next() } else { None }
}

fn connect_cli_wait_socket(socket_path: &Path) -> Option<CliWaitStream> {
    if let Some(stream) = connect_cli_wait(socket_path) {
        return Some(stream);
    }
    // Cold start: spawn the GUI detached (no args — the path travels over
    // the socket so the persisted session is not clobbered), then retry.
    if let Ok(exe) = env::current_exe() {
        let _ = std::process::Command::new(exe)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
    for _ in 0..50 {
        std::thread::sleep(Duration::from_millis(200));
        if let Some(stream) = connect_cli_wait(socket_path) {
            return Some(stream);
        }
    }
    None
}

/// Blocks until the primary instance signals the file's tab was closed.
fn run_cli_wait_client(raw_path: &str, cwd: Option<&Path>) -> i32 {
    let resolved = resolve_cli_path(raw_path, cwd);
    let Some(mut stream) = connect_cli_wait_socket(&cli_wait_socket_path()) else {
        eprintln!("markdowner: could not reach the app for --wait; giving up");
        return 1;
    };
    let message = format!("{}\n", resolved.to_string_lossy());
    if stream.write_all(message.as_bytes()).is_err() {
        return 1;
    }
    // Blocks until the primary writes "done" (tab closed) or drops the
    // socket (quit/crash) — either way the caller's terminal flow resumes.
    let mut buffer = [0u8; 8];
    let _ = stream.read(&mut buffer);
    0
}

fn spawn_cli_wait_listener(app_handle: AppHandle) {
    let socket_path = cli_wait_socket_path();
    let listener = match bind_cli_wait_listener(&socket_path) {
        Ok(listener) => listener,
        Err(error) => {
            eprintln!("markdowner: could not bind the CLI wait socket: {error}");
            return;
        }
    };
    std::thread::spawn(move || loop {
        let Ok(stream) = listener.accept() else { continue };
        let handle = app_handle.clone();
        std::thread::spawn(move || handle_cli_wait_connection(handle, stream));
    });
}

fn handle_cli_wait_connection(app_handle: AppHandle, stream: CliWaitStream) {
    let Ok(clone) = stream.try_clone() else { return };
    let mut reader = BufReader::new(clone);
    let mut line = String::new();
    if reader.read_line(&mut line).is_err() {
        return;
    }
    let raw = line.trim();
    if raw.is_empty() {
        return;
    }
    let path = PathBuf::from(raw);
    let key = cli_wait_key(&path);

    // Open the file as a normal tab in the running app and pull it forward.
    if !app_handle.state::<session_flush::SessionFlush>().is_pending() {
        app_handle
            .state::<PendingExternalOpens>()
            .push([path.to_string_lossy().into_owned()]);
        if let Some(window) = app_handle.get_webview_window("main") {
            let _ = window.emit_to(window.label(), EXTERNAL_OPEN_REQUESTED_EVENT, ());
        }
        focus_main_window(&app_handle);
    }

    if let Ok(mut pending) = app_handle.state::<PendingCliWaits>().0.lock() {
        pending.entry(key).or_default().push(stream);
    }
}

/// Frontend hook: the tab for `path` was closed — release every CLI process
/// blocked on it. Quit/crash releases the rest via socket EOF automatically.
#[tauri::command]
fn complete_cli_wait(path: String, pending: State<'_, PendingCliWaits>) {
    let key = cli_wait_key(Path::new(&path));
    if let Ok(mut map) = pending.0.lock()
        && let Some(streams) = map.remove(&key)
    {
        for mut stream in streams {
            let _ = stream.write_all(b"done\n");
            let _ = stream.shutdown_both();
        }
    }
}

fn with_backend<T>(
    state: State<'_, DesktopAppState>,
    window: WebviewWindow,
    operation: impl FnOnce(&mut DesktopBackend) -> Result<T, String>,
) -> Result<T, String> {
    state.with_backend(window.label(), operation)
}

fn with_backend_and_menu<T>(
    state: State<'_, DesktopAppState>,
    window: WebviewWindow,
    app_handle: AppHandle,
    operation: impl FnOnce(&mut DesktopBackend) -> Result<T, String>,
) -> Result<T, String> {
    ensure_session_editable(&window)?;
    state.with_backend(window.label(), |backend| {
        let result = operation(backend)?;
        sync_app_menu(&app_handle, backend);
        Ok(result)
    })
}

fn ensure_session_editable(window: &WebviewWindow) -> Result<(), String> {
    if window.app_handle().state::<session_flush::SessionFlush>().is_pending() {
        return Err("Markdowner is saving sessions before closing. Please retry.".into());
    }
    Ok(())
}

fn with_editable_backend<T>(
    state: State<'_, DesktopAppState>,
    window: WebviewWindow,
    operation: impl FnOnce(&mut DesktopBackend) -> Result<T, String>,
) -> Result<T, String> {
    ensure_session_editable(&window)?;
    with_backend(state, window, operation)
}

#[tauri::command]
fn bootstrap(window: WebviewWindow, state: State<'_, DesktopAppState>) -> Result<AppSnapshot, String> {
    with_backend(state, window, |backend| Ok(backend.snapshot()))
}

#[tauri::command]
fn new_document(
    window: WebviewWindow,
    state: State<'_, DesktopAppState>,
    app_handle: AppHandle,
) -> Result<AppSnapshot, String> {
    with_backend_and_menu(state, window, app_handle, DesktopBackend::new_document)
}

fn next_window_label(app_handle: &AppHandle) -> String {
    loop {
        let id = NEXT_WINDOW_ID.fetch_add(1, Ordering::Relaxed);
        let label = format!("{NEW_WINDOW_LABEL_PREFIX}{id}");
        if app_handle.get_webview_window(&label).is_none()
            && !app_handle.state::<DesktopAppState>().contains(&label)
        {
            return label;
        }
    }
}

#[tauri::command]
async fn new_window(app_handle: AppHandle) -> Result<(), String> {
    if app_handle.state::<session_flush::SessionFlush>().is_pending() {
        return Err("Markdowner is saving sessions before closing. Please retry.".into());
    }
    let label = next_window_label(&app_handle);
    app_handle.state::<DesktopAppState>().create_window(&label)?;
    if let Err(error) = build_document_window(&app_handle, &label, true) {
        let _ = app_handle.state::<DesktopAppState>().mark_closed(&label);
        return Err(error);
    }
    Ok(())
}

fn build_document_window(app_handle: &AppHandle, label: &str, fresh: bool) -> Result<(), String> {
    let mut window_config = app_handle
        .config()
        .app
        .windows
        .iter()
        .find(|config| config.label == "main")
        .cloned()
        .ok_or_else(|| "Could not find the main window configuration".to_string())?;

    window_config.label = label.to_string();
    window_config.url = WebviewUrl::App(if fresh { NEW_WINDOW_URL } else { "index.html" }.into());

    let window = WebviewWindowBuilder::from_config(app_handle, &window_config)
        .map_err(|error| error.to_string())?
        .build()
        .map_err(|error| error.to_string())?;
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
    #[cfg(windows)]
    windows_menu::hide_window_menu(&window);
    Ok(())
}

#[tauri::command]
fn close_window_session(window: WebviewWindow, state: State<'_, DesktopAppState>) -> Result<(), String> {
    state.mark_closed(window.label())
}

#[tauri::command]
fn open_document(
    window: WebviewWindow,
    path: String,
    state: State<'_, DesktopAppState>,
    app_handle: AppHandle,
) -> Result<AppSnapshot, String> {
    with_backend_and_menu(state, window, app_handle, |backend| {
        backend.open_document(Path::new(&path))
    })
}

#[tauri::command]
fn activate_startup_document(
    window: WebviewWindow,
    path: Option<String>,
    expected_version: Option<DocumentVersion>,
    state: State<'_, DesktopAppState>,
    app_handle: AppHandle,
) -> Result<Option<AppSnapshot>, String> {
    with_backend_and_menu(state, window, app_handle, |backend| {
        backend.activate_startup_document(path.as_deref().map(Path::new), expected_version)
    })
}

#[tauri::command]
fn open_workspace(
    window: WebviewWindow,
    path: String,
    state: State<'_, DesktopAppState>,
    app_handle: AppHandle,
) -> Result<AppSnapshot, String> {
    let ignore_list = load_desktop_settings(&app_handle)
        .unwrap_or_default()
        .ignore_list;
    with_editable_backend(state, window, |backend| {
        backend.set_ignore_list(ignore_list);
        backend.open_workspace(Path::new(&path))
    })
}

#[tauri::command]
fn open_workspace_document(
    window: WebviewWindow,
    path: String,
    state: State<'_, DesktopAppState>,
    app_handle: AppHandle,
) -> Result<AppSnapshot, String> {
    with_backend_and_menu(state, window, app_handle, |backend| {
        backend.open_workspace_document(Path::new(&path))
    })
}

#[tauri::command]
fn replace_active_document_source(
    target: DocumentVersion,
    window: WebviewWindow,
    source: String,
    state: State<'_, DesktopAppState>,
) -> Result<AppSnapshot, String> {
    with_editable_backend(state, window, |backend| {
        backend.mutate_document(target, |backend| backend.replace_active_document_source(source))
    })
}

#[tauri::command]
fn save_active_document(
    target: DocumentVersion,
    window: WebviewWindow,
    state: State<'_, DesktopAppState>,
) -> Result<AppSnapshot, String> {
    with_editable_backend(state, window, |backend| {
        backend.mutate_document(target, DesktopBackend::save_active_document)
    })
}

#[tauri::command]
fn save_active_document_as(
    target: DocumentVersion,
    window: WebviewWindow,
    path: String,
    state: State<'_, DesktopAppState>,
    app_handle: AppHandle,
) -> Result<AppSnapshot, String> {
    with_backend_and_menu(state, window, app_handle, |backend| {
        backend.mutate_document(target, |backend| backend.save_active_document_as(Path::new(&path)))
    })
}

/// Write an exported document (HTML, …) to a path chosen via the frontend save
/// dialog. Kept separate from the document-save commands because it never
/// mutates the active-document state.
#[tauri::command]
fn write_export_file(path: String, contents: String) -> Result<(), String> {
    export_file::write_text_file(&path, &contents)
}

#[derive(Debug, Deserialize)]
struct TextExportFile {
    path: String,
    contents: String,
}

#[tauri::command]
fn write_export_files(files: Vec<TextExportFile>) -> Result<(), String> {
    for file in files {
        export_file::write_text_file(&file.path, &file.contents)?;
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReadTextFileResult {
    path: String,
    contents: String,
}

#[tauri::command]
fn read_text_files(paths: Vec<String>) -> Result<Vec<ReadTextFileResult>, String> {
    paths
        .into_iter()
        .map(|path| {
            let contents = std::fs::read_to_string(&path)
                .map_err(|error| format!("Could not read '{}': {error}", path))?;
            Ok(ReadTextFileResult { path, contents })
        })
        .collect()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PdfExportFile {
    path: String,
    html: String,
    paper_width_mm: f64,
    paper_height_mm: f64,
}

#[tauri::command]
fn write_pdf_file(
    path: String,
    html: String,
    paper_width_mm: f64,
    paper_height_mm: f64,
) -> Result<(), String> {
    pdf_export::write_pdf_file(&path, &html, paper_width_mm, paper_height_mm)
        .map_err(|error| pdf_export::format_pdf_export_error(&path, &error))
}

#[tauri::command]
fn write_pdf_files(files: Vec<PdfExportFile>) -> Result<(), String> {
    for file in files {
        pdf_export::write_pdf_file(
            &file.path,
            &file.html,
            file.paper_width_mm,
            file.paper_height_mm,
        )
        .map_err(|error| pdf_export::format_pdf_export_error(&file.path, &error))?;
    }
    Ok(())
}

#[tauri::command]
fn write_image_file(
    request: image_export::ImageExportRequest,
) -> Result<image_export::ImageExportResult, String> {
    let path = request.path.clone();
    image_export::write_image_file(&request)
        .map_err(|error| image_export::format_image_export_error(&path, &error))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbeddedImage {
    source: String,
    data_uri: Option<String>,
}

/// Read each local file / fetch each remote URL and return it as a base64
/// `data:` URI so exported documents can embed images self-contained. Sources
/// that cannot be read (missing file, failed download) come back with a `None`
/// `data_uri` and are left as-is by the caller rather than failing the export.
#[tauri::command]
fn read_images_base64(sources: Vec<String>) -> Vec<EmbeddedImage> {
    sources
        .into_iter()
        .map(|source| {
            let data_uri = read_image_data_uri(&source);
            EmbeddedImage { source, data_uri }
        })
        .collect()
}

fn read_image_data_uri(source: &str) -> Option<String> {
    let bytes = if source.starts_with("http://") || source.starts_with("https://") {
        fetch_remote_bytes(source)?
    } else {
        std::fs::read(source).ok()?
    };
    if bytes.is_empty() {
        return None;
    }
    let mime = infer_image_mime(&bytes, source);
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:{mime};base64,{encoded}"))
}

/// Download a remote asset via `curl`, matching the updater's "shell out to
/// curl" convention (no HTTP-client dependency; curl ships with macOS).
fn fetch_remote_bytes(url: &str) -> Option<Vec<u8>> {
    let output = std::process::Command::new("curl")
        .args(["-fsSL", "--max-time", "30", url])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    Some(output.stdout)
}

/// Detect the image MIME type from the leading magic bytes, falling back to the
/// source's file extension (covers text formats like SVG when sniffing misses).
fn infer_image_mime(bytes: &[u8], source: &str) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return "image/png";
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return "image/jpeg";
    }
    if bytes.starts_with(b"GIF8") {
        return "image/gif";
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return "image/webp";
    }
    if bytes.starts_with(&[0x42, 0x4D]) {
        return "image/bmp";
    }
    let head = &bytes[..bytes.len().min(256)];
    if head.windows(4).any(|window| window == b"<svg") {
        return "image/svg+xml";
    }

    let lower = source.split(['?', '#']).next().unwrap_or(source).to_lowercase();
    if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".bmp") {
        "image/bmp"
    } else if lower.ends_with(".avif") {
        "image/avif"
    } else if lower.ends_with(".ico") {
        "image/x-icon"
    } else {
        "image/png"
    }
}

#[tauri::command]
fn has_active_document_external_changes(window: WebviewWindow, state: State<'_, DesktopAppState>) -> Result<bool, String> {
    with_backend(state, window, DesktopBackend::has_active_document_external_changes)
}

#[tauri::command]
fn reload_active_document_from_disk(
    window: WebviewWindow,
    path: String,
    expected_source: String,
    expected_dirty: bool,
    state: State<'_, DesktopAppState>,
) -> Result<AppSnapshot, String> {
    with_editable_backend(state, window, |backend| {
        backend.reload_active_document_from_disk(
            Path::new(&path),
            &expected_source,
            expected_dirty,
        )
    })
}

#[tauri::command]
fn revert_active_document_to_disk(
    window: WebviewWindow,
    path: String,
    expected_version: DocumentVersion,
    state: State<'_, DesktopAppState>,
) -> Result<AppSnapshot, String> {
    with_editable_backend(state, window, |backend| {
        backend.revert_active_document_to_disk(Path::new(&path), expected_version)
    })
}

#[tauri::command]
fn active_document_disk_source(window: WebviewWindow, state: State<'_, DesktopAppState>) -> Result<String, String> {
    with_backend(state, window, DesktopBackend::active_document_disk_source)
}

#[tauri::command]
fn set_mode(window: WebviewWindow, mode: EditorMode, state: State<'_, DesktopAppState>) -> Result<AppSnapshot, String> {
    with_backend(state, window, |backend| Ok(backend.set_mode(mode)))
}

#[tauri::command]
fn save_open_tabs(
    window: WebviewWindow,
    open_tabs: Vec<String>,
    active_tab_path: Option<String>,
    cursor_positions: Option<HashMap<String, CursorPosition>>,
    state: State<'_, DesktopAppState>,
) -> Result<(), String> {
    let cursors = cursor_positions.unwrap_or_default();
    with_backend(state, window, |backend| {
        backend.save_open_tabs(&open_tabs, active_tab_path.clone(), &cursors)
    })
}

#[tauri::command]
fn load_open_tabs(window: WebviewWindow, state: State<'_, DesktopAppState>) -> Result<OpenTabsPayload, String> {
    with_backend(state, window, |backend| backend.load_open_tabs())
}

#[tauri::command]
fn save_draft_backups(
    window: WebviewWindow,
    entries: Vec<DraftBackupEntry>,
    state: State<'_, DesktopAppState>,
) -> Result<(), String> {
    with_backend(state, window, |backend| backend.save_draft_backups(&entries))
}

#[tauri::command]
fn load_draft_backups(
    window: WebviewWindow,
    state: State<'_, DesktopAppState>,
) -> Result<Vec<DraftBackupEntry>, String> {
    with_backend(state, window, |backend| backend.load_draft_backups())
}

#[tauri::command]
fn set_theme(
    window: WebviewWindow,
    theme_kind: ThemeKind,
    state: State<'_, DesktopAppState>,
) -> Result<AppSnapshot, String> {
    with_backend(state, window, |backend| Ok(backend.set_theme_kind(theme_kind)))
}

#[tauri::command]
fn import_theme(window: WebviewWindow, path: String, state: State<'_, DesktopAppState>) -> Result<AppSnapshot, String> {
    with_backend(state, window, |backend| backend.import_theme(Path::new(&path)))
}

#[tauri::command]
fn load_settings(
    app_handle: tauri::AppHandle,
) -> Result<markdowner_core::settings::Settings, String> {
    load_desktop_settings(&app_handle)
}

#[tauri::command]
fn set_devtools_open(window: WebviewWindow, open: bool) {
    if open {
        window.open_devtools();
    } else {
        window.close_devtools();
    }
}

#[tauri::command]
fn save_settings(
    settings: markdowner_core::settings::Settings,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    let previous = load_desktop_settings(&app_handle).unwrap_or_default();
    let path = settings_path(&app_handle)?;
    let diagnostics_dir = app_data_dir(&app_handle)?;

    if previous.diagnostics_enabled && !settings.diagnostics_enabled {
        diagnostics::write_diagnostics_event(
            &diagnostics_dir,
            "diagnostics.disabled",
            json!({ "source": "settings" }),
        )
        .map_err(|e| e.to_string())?;
    }

    let payload = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;

    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    // Atomic write
    let temp_path = path.with_extension("tmp");
    std::fs::write(&temp_path, payload).map_err(|e| e.to_string())?;
    std::fs::rename(&temp_path, &path).map_err(|e| e.to_string())?;

    if settings.diagnostics_enabled {
        let event_name = if previous.diagnostics_enabled {
            "settings.saved"
        } else {
            "diagnostics.enabled"
        };
        diagnostics::write_diagnostics_event(
            &diagnostics_dir,
            event_name,
            json!({ "diagnosticsEnabled": true }),
        )
        .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
fn diagnostics_status(
    app_handle: tauri::AppHandle,
) -> Result<diagnostics::DiagnosticsLogStatus, String> {
    let settings = load_desktop_settings(&app_handle)?;
    let diagnostics_dir = app_data_dir(&app_handle)?;
    Ok(diagnostics::diagnostics_status(
        &diagnostics_dir,
        settings.diagnostics_enabled,
    ))
}

#[tauri::command]
fn open_diagnostics_log(app_handle: tauri::AppHandle) -> Result<(), String> {
    let diagnostics_dir = app_data_dir(&app_handle)?;
    let log_path =
        diagnostics::ensure_diagnostics_log_file(&diagnostics_dir).map_err(|e| e.to_string())?;
    link_actions::open_path_in_default_app(log_path.to_string_lossy().into_owned())
}

#[tauri::command]
fn record_diagnostics_event(
    event_name: String,
    payload: Value,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    let settings = load_desktop_settings(&app_handle)?;
    if !settings.diagnostics_enabled {
        return Ok(());
    }

    let diagnostics_dir = app_data_dir(&app_handle)?;
    diagnostics::write_diagnostics_event(&diagnostics_dir, &event_name, payload)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_dropped_path(
    window: WebviewWindow,
    path: String,
    state: State<'_, DesktopAppState>,
    app_handle: AppHandle,
) -> Result<AppSnapshot, String> {
    let ignore_list = load_desktop_settings(&app_handle)
        .unwrap_or_default()
        .ignore_list;
    with_backend_and_menu(state, window, app_handle, |backend| {
        let path_obj = Path::new(&path);
        if path_obj.is_file() {
            backend.open_document(path_obj)
        } else if path_obj.is_dir() {
            backend.set_ignore_list(ignore_list);
            backend.open_workspace(path_obj)
        } else {
            Err(format!("Path not found: {}", path_obj.display()))
        }
    })
}

/// Copy a picked image file into the active document's asset folder and
/// return the doc-relative path to embed in markdown. Fails when the active
/// document has no backing file yet — there is no directory to be relative
/// to; the frontend falls back to embedding the absolute path.
#[tauri::command]
fn import_image_asset(
    window: WebviewWindow,
    source_path: String,
    state: State<'_, DesktopAppState>,
    app_handle: AppHandle,
) -> Result<String, String> {
    let document_path = with_editable_backend(state, window, |backend| {
        Ok(backend.snapshot().active_document_path)
    })?
    .ok_or_else(|| "Save the document before importing images".to_string())?;
    let asset_folder = load_desktop_settings(&app_handle)?.asset_folder;
    copy_image_into_asset_folder(
        Path::new(&document_path),
        &asset_folder,
        Path::new(&source_path),
    )
}

fn copy_image_into_asset_folder(
    document_path: &Path,
    asset_folder: &str,
    source_path: &Path,
) -> Result<String, String> {
    if !source_path.is_file() {
        return Err(format!("Image file not found: {}", source_path.display()));
    }
    let document_dir = document_path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .ok_or_else(|| "Could not resolve the document directory".to_string())?;
    let folder = {
        let trimmed = asset_folder.trim();
        if trimmed.is_empty() { "assets" } else { trimmed }
    };
    let asset_dir = document_dir.join(folder);
    let file_name = source_path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .ok_or_else(|| "Could not resolve the image file name".to_string())?;

    // Already inside the asset folder — just reference it, no copy.
    if source_path.parent() == Some(asset_dir.as_path()) {
        return Ok(format!("{folder}/{file_name}"));
    }

    std::fs::create_dir_all(&asset_dir)
        .map_err(|e| format!("Could not create '{}': {e}", asset_dir.display()))?;
    let destination = unique_asset_destination(&asset_dir, &file_name);
    std::fs::copy(source_path, &destination)
        .map_err(|e| format!("Could not copy image into '{}': {e}", asset_dir.display()))?;
    let destination_name = destination
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or(file_name);
    Ok(format!("{folder}/{destination_name}"))
}

/// First free path inside `asset_dir` for `file_name`, suffixing the stem
/// with `-1`, `-2`, … on collisions so an existing asset is never replaced.
fn unique_asset_destination(asset_dir: &Path, file_name: &str) -> PathBuf {
    let candidate = asset_dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let stem = Path::new(file_name)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "image".to_string());
    let extension = Path::new(file_name)
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    let mut index = 1usize;
    loop {
        let next = asset_dir.join(format!("{stem}-{index}{extension}"));
        if !next.exists() {
            return next;
        }
        index += 1;
    }
}

async fn complete_local_agent_shutdown(app_handle: AppHandle, exit_code: i32) {
    let local_agent_state = app_handle
        .state::<local_agents::LocalAgentState>()
        .inner()
        .clone();
    let _ = local_agent_state
        .wait_for_shutdown_idle(LOCAL_AGENT_SHUTDOWN_TIMEOUT)
        .await;
    app_handle.state::<ExitCoordinator>().allow_exit();
    app_handle.exit(exit_code);
}

#[tauri::command]
async fn quit_app(app_handle: AppHandle) -> Result<(), String> {
    match app_handle.state::<ExitCoordinator>().request() {
        ExitRequestDisposition::StartShutdown => {
            prepare_and_complete_shutdown(app_handle, 0).await?;
        }
        ExitRequestDisposition::WaitForShutdown => {}
        ExitRequestDisposition::AllowExit => app_handle.exit(0),
    }
    Ok(())
}

async fn prepare_and_complete_shutdown(app: AppHandle, exit_code: i32) -> Result<(), String> {
    if let Err(error) = session_flush::prepare_all(&app).await {
        app.state::<ExitCoordinator>().cancel();
        return Err(error);
    }
    app.state::<local_agents::LocalAgentState>().begin_shutdown();
    complete_local_agent_shutdown(app, exit_code).await;
    Ok(())
}

/// Hide the app the way ⌘H does. With no tabs open, ⌘W should hide the whole
/// application — returning focus to the previously active app on macOS — rather
/// than only hiding the window (which leaves Markdowner frontmost). Non-macOS
/// platforms fall back to hiding the window.
#[tauri::command]
fn hide_app_or_window(window: tauri::WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        window.app_handle().hide()?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        window.hide()?;
    }
    Ok(())
}

/// What closing a window without quitting does (Zed-style ⌘W on the last,
/// untitled tab). The app keeps running either way.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum WindowCloseDisposition {
    /// Another window remains, so this secondary window's session can close.
    Destroy,
    /// The main window, or the only window: hide it so the process — and the
    /// dock/menu bar — stays alive. A dock click or a menu command shows it.
    Hide,
}

fn window_close_disposition(label: &str, other_windows: usize) -> WindowCloseDisposition {
    if label != "main" && other_windows > 0 {
        WindowCloseDisposition::Destroy
    } else {
        WindowCloseDisposition::Hide
    }
}

#[tauri::command]
fn close_window_keep_app(
    window: tauri::WebviewWindow,
) -> tauri::Result<WindowCloseDisposition> {
    let other_windows = window
        .app_handle()
        .webview_windows()
        .keys()
        .filter(|label| label.as_str() != window.label())
        .count();
    let disposition = window_close_disposition(window.label(), other_windows);
    if disposition == WindowCloseDisposition::Hide {
        window.hide()?;
    }
    Ok(disposition)
}

/// Bring the main window forward and activate the app over whatever was in
/// front (e.g. the terminal a `mdner …` command was typed into).
///
/// macOS app hiding is separate from window visibility. If Markdowner was
/// hidden via ⌘H, unhide the application first; otherwise a later window-level
/// focus request may still leave the app hidden behind the caller.
///
/// macOS `set_focus()` short-circuits while the window is hidden or minimized
/// (tao guards on `isVisible`/`isMiniaturized`), so `show()` + `unminimize()`
/// must run first — both apply synchronously, so the subsequent `set_focus()`
/// sees the updated state and issues `activateIgnoringOtherApps`. Without the
/// pre-steps a `mdner …` invocation against a hidden/minimized instance would
/// silently do nothing.
fn focus_main_window<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    {
        let _ = app.show();
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn run() {
    // Capture the shell's working directory before Tauri initializes so
    // relative paths like `markdowner README.md` resolve against where the
    // user launched the command, not the app bundle.
    let startup_cwd = env::current_dir().ok();

    // `mdner --wait <file>` never becomes the GUI: it hands the path to the
    // (possibly freshly spawned) primary instance and blocks until that
    // file's tab is closed, so $EDITOR callers resume exactly like
    // `code --wait`.
    if let Some(wait_path) = parse_cli_wait_invocation(env::args().skip(1)) {
        std::process::exit(run_cli_wait_client(&wait_path, startup_cwd.as_deref()));
    }

    tauri::Builder::default()
        // Managed before any plugin so a second launch racing this one's
        // setup can already queue its documents.
        .manage(PendingExternalOpens::default())
        // A Finder launch delivers `Opened` before `setup` runs, and that
        // handler reads this state; unmanaged, it aborts the process.
        .manage(session_flush::SessionFlush::default())
        .plugin(tauri_plugin_cli::init())
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            focus_main_window(app);
            let cwd_path = Path::new(&cwd);
            let cwd_arg = if cwd_path.as_os_str().is_empty() {
                None
            } else {
                Some(cwd_path)
            };
            let paths = resolve_cli_open_paths(argv.iter().skip(1), cwd_arg);
            request_external_opens(app, &paths);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .on_menu_event(|app, event| {
            if let Some(command) = menu_command_from_id(event.id().as_ref()) {
                emit_menu_command(app, command);
            }
            #[cfg(windows)]
            windows_menu::hide_focused_menu(app);
        })
        .setup(move |app| {
            let session_store = Some(session_store_path(app.handle())?);
            let startup_settings = load_desktop_settings(app.handle()).unwrap_or_default();
            let startup_mode = startup_settings.default_mode;
            let mut state = DesktopAppState::new(session_store.clone(), startup_mode);

            if let Ok(backend) = state.main.get_mut() {
                backend.set_ignore_list(startup_settings.ignore_list.clone());
                let has_persisted_session =
                    session_store.as_ref().is_some_and(|path| path.exists());

                if has_persisted_session {
                    let _ = backend.restore_session();
                }

                // Open CLI arguments if provided. Resolve relative paths
                // against the shell's working directory (captured before any
                // window setup), not the app bundle CWD. Read raw argv here
                // instead of the single configured CLI `path` argument so a
                // desktop launch with multiple files preserves all requested
                // tabs and leaves the last requested file active.
                let startup_paths =
                    resolve_cli_open_paths(env::args().skip(1), startup_cwd.as_deref());
                let _ = open_startup_paths(backend, &startup_paths);
            }

            let initial_recent_documents = state
                .main
                .lock()
                .map(|backend| backend.snapshot().recent_documents)
                .unwrap_or_default();
            let menu = build_app_menu(app.handle(), &initial_recent_documents)?;
            app.set_menu(menu)?;
            #[cfg(windows)]
            windows_menu::install(app.handle());
            app.manage(state);
            app.manage(PendingCliWaits(Mutex::new(HashMap::new())));
            app.manage(terminal::TerminalState::new());
            app.manage(local_agents::LocalAgentState::default());
            app.manage(ExitCoordinator::default());
            let ai_state = ai::AiState::new(app.path().app_data_dir()?)
                .map_err(|error| std::io::Error::other(error.message))?;
            app.manage(ai_state);
            let restored_windows = app.state::<DesktopAppState>()
                .restore_windows(&startup_settings.ignore_list)
                .map_err(std::io::Error::other)?;
            for label in restored_windows {
                build_document_window(app.handle(), &label, false).map_err(std::io::Error::other)?;
            }
            spawn_cli_wait_listener(app.handle().clone());
            #[cfg(windows)]
            {
                let target = cli_launcher_executable_path();
                if let Err(error) = windows_integration::install_cli_binary(&target) {
                    eprintln!("Could not install the mdner CLI: {error}");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            new_document,
            new_window,
            close_window_session,
            open_document,
            activate_startup_document,
            take_pending_external_opens,
            open_workspace,
            open_workspace_document,
            replace_active_document_source,
            save_active_document,
            save_active_document_as,
            write_export_file,
            write_export_files,
            read_text_files,
            read_images_base64,
            write_pdf_file,
            write_pdf_files,
            write_image_file,
            has_active_document_external_changes,
            reload_active_document_from_disk,
            revert_active_document_to_disk,
            active_document_disk_source,
            set_mode,
            set_theme,
            import_theme,
            load_settings,
            save_settings,
            set_devtools_open,
            default_handler::default_md_handler_status,
            default_handler::set_default_md_handler,
            install_cli_launcher,
            ctrl_g_launcher_status,
            install_ctrl_g_launcher,
            uninstall_ctrl_g_launcher,
            cli_binary_status,
            install_cli_binary,
            uninstall_cli_binary,
            workspace_search::search_workspace,
            skill_registry::list_skill_names,
            diagnostics_status,
            open_diagnostics_log,
            record_diagnostics_event,
            load_open_tabs,
            save_open_tabs,
            load_draft_backups,
            save_draft_backups,
            open_dropped_path,
            import_image_asset,
            complete_cli_wait,
            quit_app,
            session_flush::complete_session_flush,
            hide_app_or_window,
            close_window_keep_app,
            #[cfg(windows)]
            windows_menu::hide_windows_menu,
            #[cfg(windows)]
            windows_menu::toggle_windows_menu,
            #[cfg(windows)]
            windows_menu::open_windows_menu,
            #[cfg(windows)]
            windows_menu::windows_menu_visible,
            #[cfg(windows)]
            windows_app_menu_model,
            #[cfg(windows)]
            dispatch_app_menu_command,
            #[cfg(windows)]
            read_clipboard_text,
            terminal::terminal_start,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            link_actions::resolve_markdown_link,
            link_actions::open_external_url,
            link_actions::open_external_url_in_new_window,
            link_actions::open_path_in_default_app,
            link_actions::reveal_path_in_finder,
            ai::ai_key_status,
            ai::ai_save_key,
            ai::ai_verify_key,
            ai::ai_delete_key,
            ai::ai_list_models,
            ai::ai_model_pricing,
            ai::ai_run,
            ai::ai_cancel,
            ai::ai_list_active,
            ai::ai_history_page,
            ai::ai_history_detail,
            ai::ai_history_delete,
            ai::ai_history_clear,
            ai::ai_interview_start,
            ai::ai_interview_answer,
            ai::ai_interview_update_answer,
            ai::ai_interview_skip,
            ai::ai_interview_finish,
            ai::ai_interview_resume,
            ai::ai_render_selected_operations,
            ai::ai_discard_result,
            local_agents::local_agent_statuses,
            local_agents::local_agent_run,
            local_agents::local_agent_cancel,
            updater::check_for_update,
            updater::download_and_install_update,
        ])
        .build(tauri::generate_context!())
        .expect("error while running Markdowner desktop shell")
        .run(|app_handle, event| {
            if let tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::Destroyed,
                ..
            } = &event
            {
                app_handle
                    .state::<local_agents::LocalAgentState>()
                    .cancel_window(label);
            }
            if let tauri::RunEvent::ExitRequested { code, api, .. } = &event {
                let local_agent_state = app_handle.state::<local_agents::LocalAgentState>();
                if *code == Some(tauri::RESTART_EXIT_CODE) {
                    // Tauri ignores prevent_exit for restart requests, so the
                    // only reliable lifecycle seam here is the synchronous
                    // shutdown latch and process-group termination fallback.
                    local_agent_state.begin_shutdown();
                } else {
                    match app_handle.state::<ExitCoordinator>().request() {
                        ExitRequestDisposition::StartShutdown => {
                            api.prevent_exit();
                            let exit_code = (*code).unwrap_or_default();
                            let shutdown_app = app_handle.clone();
                            tauri::async_runtime::spawn(async move {
                                if let Err(error) = prepare_and_complete_shutdown(shutdown_app.clone(), exit_code).await {
                                    let _ = shutdown_app.emit(session_flush::ERROR_EVENT, error);
                                }
                            });
                        }
                        ExitRequestDisposition::WaitForShutdown => api.prevent_exit(),
                        ExitRequestDisposition::AllowExit => {}
                    }
                }
            }
            if let tauri::RunEvent::Exit = &event {
                app_handle
                    .state::<local_agents::LocalAgentState>()
                    .begin_shutdown();
            }
            // A fresh `mdner …` launch execs the bundle binary directly rather
            // than going through LaunchServices, so the OS hands focus back to
            // the terminal once startup settles. Activating in `setup` lands
            // too early (macOS yields it ~2s later); doing it on `Ready` — once
            // the event loop is up and the app is a fully launched, foreground-
            // eligible app — makes the activation stick.
            if let tauri::RunEvent::Ready = &event {
                focus_main_window(app_handle);
                #[cfg(windows)]
                windows_menu::hide_all_menus(app_handle);
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                let paths = urls
                    .iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .filter(|path| path.is_file() || path.is_dir())
                    .collect::<Vec<_>>();
                request_external_opens(app_handle, &paths);
            }
            // macOS: clicking the dock icon while the only window is hidden
            // (the user pressed ⌘W on an empty workspace) must bring the
            // window back. Tauri surfaces that as a Reopen event; re-show and
            // focus every window the app owns.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                for (_, window) in app_handle.webview_windows() {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                let _ = app_handle;
                let _ = event;
            }
        });
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Barrier};
    use std::{collections::HashMap, fs, path::Path};

    use base64::Engine as _;
    use markdowner_core::{ThemeKind, storage::DraftBackupEntry};
    use tempfile::tempdir;

    use super::{
        CLI_BINARY_SCRIPT_TAG, CTRL_G_LAUNCHER_BEGIN_MARKER, CTRL_G_LAUNCHER_END_MARKER,
        CTRL_G_LAUNCHER_SNIPPET, DesktopBackend, ExitCoordinator, ExitRequestDisposition,
        FILE_MENU_COMMANDS, LOCAL_AGENT_SHUTDOWN_TIMEOUT, MENU_COMMAND_CLOSE_WINDOW,
        MENU_COMMAND_NEW_DOCUMENT, MENU_COMMAND_NEW_WINDOW, MENU_COMMAND_OPEN_DOCUMENT,
        MENU_COMMAND_OPEN_WORKSPACE, MENU_COMMAND_QUIT_APP, MENU_COMMAND_SAVE_ACTIVE_DOCUMENT,
        MENU_COMMAND_SAVE_ACTIVE_DOCUMENT_AS, MENU_COMMAND_SET_MODE_SPLITVIEW, MENU_EDIT_TITLE,
        MENU_FILE_TITLE, MENU_VIEW_TITLE, TopLevelMenuSection, VIEW_MENU_COMMANDS,
        cli_binary_install_is_ours, cli_binary_wrapper_script_for_target,
        cli_launcher_alias_command_for_path, copy_image_into_asset_folder,
        ctrl_g_launcher_managed_block, infer_image_mime, install_cli_binary_at,
        install_cli_launcher_alias, install_ctrl_g_launcher_block, login_shell_path_value,
        menu_command_from_id, open_startup_paths, open_startup_paths_with_snapshots,
        path_value_contains_dir, privileged_cli_binary_install_command, read_image_data_uri,
        resolve_cli_open_paths, resolve_cli_path, shell_config_path_for_shell,
        top_level_menu_sections, uninstall_cli_binary_at, uninstall_ctrl_g_launcher_block,
        WindowCloseDisposition, menu_command_presents_window, window_close_disposition,
    };

    #[test]
    fn exit_coordinator_prevents_until_one_shutdown_finishes_then_allows_once() {
        let coordinator = ExitCoordinator::default();

        assert_eq!(coordinator.request(), ExitRequestDisposition::StartShutdown);
        assert_eq!(
            coordinator.request(),
            ExitRequestDisposition::WaitForShutdown
        );

        coordinator.allow_exit();

        assert_eq!(coordinator.request(), ExitRequestDisposition::AllowExit);
        assert_eq!(coordinator.request(), ExitRequestDisposition::AllowExit);
    }

    #[test]
    fn exit_coordinator_allows_exactly_one_concurrent_shutdown_owner() {
        const CALLERS: usize = 8;
        let coordinator = Arc::new(ExitCoordinator::default());
        let barrier = Arc::new(Barrier::new(CALLERS));
        let callers = (0..CALLERS)
            .map(|_| {
                let coordinator = coordinator.clone();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    coordinator.request()
                })
            })
            .collect::<Vec<_>>();
        let dispositions = callers
            .into_iter()
            .map(|caller| caller.join().unwrap())
            .collect::<Vec<_>>();

        assert_eq!(
            dispositions
                .iter()
                .filter(|&&result| result == ExitRequestDisposition::StartShutdown)
                .count(),
            1
        );
        assert_eq!(
            dispositions
                .iter()
                .filter(|&&result| result == ExitRequestDisposition::WaitForShutdown)
                .count(),
            CALLERS - 1
        );
    }

    #[test]
    fn local_agent_exit_barrier_outlasts_both_process_group_cleanup_phases() {
        assert!(LOCAL_AGENT_SHUTDOWN_TIMEOUT > std::time::Duration::from_secs(10));
    }

    #[test]
    fn import_image_asset_copies_into_the_asset_folder_and_returns_a_relative_path() {
        let temp = tempdir().unwrap();
        let document_path = temp.path().join("notes.md");
        fs::write(&document_path, "# Notes").unwrap();
        let picked = temp.path().join("shot.png");
        fs::write(&picked, b"png-bytes").unwrap();

        let relative = copy_image_into_asset_folder(&document_path, "assets", &picked).unwrap();

        assert_eq!(relative, "assets/shot.png");
        let copied = temp.path().join("assets/shot.png");
        assert_eq!(fs::read(copied).unwrap(), b"png-bytes");
        // Source stays in place — import copies, never moves.
        assert!(picked.exists());
    }

    #[test]
    fn import_image_asset_suffixes_the_name_instead_of_replacing_an_existing_asset() {
        let temp = tempdir().unwrap();
        let document_path = temp.path().join("notes.md");
        fs::write(&document_path, "# Notes").unwrap();
        fs::create_dir_all(temp.path().join("assets")).unwrap();
        fs::write(temp.path().join("assets/shot.png"), b"old").unwrap();
        let picked = temp.path().join("shot.png");
        fs::write(&picked, b"new").unwrap();

        let relative = copy_image_into_asset_folder(&document_path, "assets", &picked).unwrap();

        assert_eq!(relative, "assets/shot-1.png");
        assert_eq!(fs::read(temp.path().join("assets/shot.png")).unwrap(), b"old");
        assert_eq!(fs::read(temp.path().join("assets/shot-1.png")).unwrap(), b"new");
    }

    #[test]
    fn import_image_asset_reuses_files_already_inside_the_asset_folder() {
        let temp = tempdir().unwrap();
        let document_path = temp.path().join("notes.md");
        fs::write(&document_path, "# Notes").unwrap();
        fs::create_dir_all(temp.path().join("assets")).unwrap();
        let existing = temp.path().join("assets/shot.png");
        fs::write(&existing, b"png").unwrap();

        let relative = copy_image_into_asset_folder(&document_path, "assets", &existing).unwrap();

        assert_eq!(relative, "assets/shot.png");
        // No duplicate copy was made.
        assert_eq!(fs::read_dir(temp.path().join("assets")).unwrap().count(), 1);
    }

    #[test]
    fn import_image_asset_falls_back_to_the_default_folder_for_blank_settings() {
        let temp = tempdir().unwrap();
        let document_path = temp.path().join("notes.md");
        fs::write(&document_path, "# Notes").unwrap();
        let picked = temp.path().join("shot.png");
        fs::write(&picked, b"png").unwrap();

        let relative = copy_image_into_asset_folder(&document_path, "  ", &picked).unwrap();

        assert_eq!(relative, "assets/shot.png");
    }

    #[test]
    fn backend_snapshot_reflects_active_document_mode_and_theme() {
        let temp = tempdir().unwrap();
        let document_path = temp.path().join("foundation.md");
        fs::write(&document_path, "# Hello\n\nworld").unwrap();

        let mut backend = DesktopBackend::new(None);
        backend.open_document(&document_path).unwrap();
        backend.set_mode(markdowner_core::EditorMode::SplitView);
        backend.set_theme_kind(ThemeKind::BuiltInDark);

        let snapshot = backend.snapshot();

        assert_eq!(
            snapshot.active_document_path.as_deref(),
            Some(document_path.to_string_lossy().as_ref())
        );
        assert_eq!(
            snapshot.active_document_source.as_deref(),
            Some("# Hello\n\nworld")
        );
        assert_eq!(snapshot.mode, markdowner_core::EditorMode::SplitView);
        assert_eq!(snapshot.theme.kind(), ThemeKind::BuiltInDark);
    }

    #[test]
    fn cli_launcher_alias_command_quotes_the_app_executable_path() {
        let alias_command = cli_launcher_alias_command_for_path(Path::new(
            "/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop",
        ));

        assert_eq!(
            alias_command,
            "alias markdowner=\"/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop\""
        );
    }

    #[test]
    fn shell_config_path_defaults_to_zshrc_for_macos_shells() {
        let temp = tempdir().unwrap();

        assert_eq!(
            shell_config_path_for_shell(temp.path(), Some("/bin/zsh")),
            temp.path().join(".zshrc")
        );
        assert_eq!(
            shell_config_path_for_shell(temp.path(), Some("/bin/bash")),
            temp.path().join(".bashrc")
        );
        assert_eq!(
            shell_config_path_for_shell(temp.path(), None),
            temp.path().join(".zshrc")
        );
    }

    #[test]
    fn install_cli_launcher_alias_writes_a_managed_shell_block() {
        let temp = tempdir().unwrap();
        let shell_config_path = temp.path().join(".zshrc");
        fs::write(&shell_config_path, "export EDITOR=vim\n").unwrap();

        let result = install_cli_launcher_alias(
            &shell_config_path,
            "alias markdowner=\"/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop\"",
        )
        .unwrap();

        assert!(!result.already_installed);
        assert_eq!(
            result.shell_config_path,
            shell_config_path.display().to_string()
        );

        let contents = fs::read_to_string(&shell_config_path).unwrap();
        assert!(contents.contains("# >>> markdowner CLI launcher >>>"));
        assert!(contents.contains(
            "alias markdowner=\"/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop\""
        ));
        assert!(contents.contains("# <<< markdowner CLI launcher <<<"));
        assert!(contents.starts_with("export EDITOR=vim\n"));
    }

    #[test]
    fn install_cli_launcher_alias_is_idempotent() {
        let temp = tempdir().unwrap();
        let shell_config_path = temp.path().join(".zshrc");
        let alias_command =
            "alias markdowner=\"/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop\"";

        install_cli_launcher_alias(&shell_config_path, alias_command).unwrap();
        let result = install_cli_launcher_alias(&shell_config_path, alias_command).unwrap();

        assert!(result.already_installed);
        let contents = fs::read_to_string(&shell_config_path).unwrap();
        assert_eq!(contents.matches(alias_command).count(), 1);
    }

    #[test]
    fn path_value_contains_dir_matches_exact_entries_only() {
        #[cfg(windows)]
        let raw = std::ffi::OsString::from(r"C:\Windows;C:\Markdowner\bin;C:\Tools");
        #[cfg(not(windows))]
        let raw = std::ffi::OsString::from("/usr/bin:/usr/local/bin:/opt/homebrew/bin");

        #[cfg(windows)]
        {
            assert!(path_value_contains_dir(&raw, Path::new(r"C:\Markdowner\bin")));
            assert!(!path_value_contains_dir(&raw, Path::new(r"C:\Markdowner")));
            assert!(!path_value_contains_dir(&raw, Path::new(r"C:\Markdowner\bin2")));
        }
        #[cfg(not(windows))]
        {
            assert!(path_value_contains_dir(&raw, Path::new("/usr/local/bin")));
            // Prefixes and unrelated entries must not match.
            assert!(!path_value_contains_dir(&raw, Path::new("/usr/local")));
            assert!(!path_value_contains_dir(&raw, Path::new("/usr/local/bin2")));
        }
    }

    #[test]
    fn cli_binary_in_path_consults_the_login_shell_not_just_the_process_env() {
        // GUI apps get launchd's minimal PATH; the check must still succeed
        // when the login shell (the thing the user types `mdner` into) has
        // the directory. On any sane dev/CI box `sh -l -c` yields a PATH
        // containing /usr/bin, so probe with a path we know the login shell
        // reports rather than asserting a fixed directory.
        if let Some(shell_path) = login_shell_path_value()
            && let Some(first) = std::env::split_paths(&shell_path).next()
        {
            assert!(path_value_contains_dir(&shell_path, &first));
        }
    }

    #[test]
    fn privileged_install_leaves_the_install_directory_traversable() {
        // Regression: the command used to be a bare `mkdir -p` + `chmod 755`
        // on the wrapper only. Under a 077 umask that produced
        // `drwx------ root:wheel /usr/local/bin`, so every non-root shell hit
        // `permission denied: /usr/local/bin/mdner` and Ctrl+G never opened
        // Markdowner even though the wrapper itself was 755.
        let command = privileged_cli_binary_install_command(
            Path::new("/usr/local/bin"),
            Path::new("/tmp/markdowner-cli-wrapper-1-2.sh"),
            Path::new("/usr/local/bin/mdner"),
        );

        assert!(command.starts_with("umask 022 &&"), "{command}");
        assert!(
            command.contains("chmod go+rx \"/usr/local/bin\""),
            "{command}"
        );
        assert!(
            command.contains("chmod 755 \"/usr/local/bin/mdner\""),
            "{command}"
        );
        // `go+rx` adds bits only: a Homebrew-style group-writable prefix must
        // not be flattened back to 755 by the install.
        assert!(
            !command.contains("chmod 755 \"/usr/local/bin\""),
            "{command}"
        );
    }

    #[test]
    fn privileged_install_quotes_every_path_it_interpolates() {
        let command = privileged_cli_binary_install_command(
            Path::new("/opt/my tools/bin"),
            Path::new("/tmp/stage me.sh"),
            Path::new("/opt/my tools/bin/mdner"),
        );

        assert!(
            command.contains("mkdir -p \"/opt/my tools/bin\""),
            "{command}"
        );
        assert!(command.contains("mv \"/tmp/stage me.sh\""), "{command}");
    }

    #[test]
    fn cli_binary_wrapper_script_execs_the_target_executable() {
        let script = cli_binary_wrapper_script_for_target(Path::new(
            "/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop",
        ));

        #[cfg(windows)]
        {
            assert!(script.contains("rem markdowner-cli-wrapper"));
            assert!(script.starts_with("@echo off"));
            assert!(script.contains("markdowner-desktop"));
        }
        #[cfg(not(windows))]
        {
            assert!(script.contains(CLI_BINARY_SCRIPT_TAG));
            assert!(script.starts_with("#!/bin/sh\n"));
            assert!(script.contains(
                "exec \"/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop\" \"$@\""
            ));
        }
    }

    #[test]
    fn install_cli_binary_writes_wrapper_at_install_path() {
        let temp = tempdir().unwrap();
        let install_path = temp.path().join("mdner");
        let target = Path::new("/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop");

        let result = install_cli_binary_at(&install_path, target).unwrap();

        assert!(!result.already_done);
        assert_eq!(result.install_path, install_path.display().to_string());
        let contents = fs::read_to_string(&install_path).unwrap();
        #[cfg(windows)]
        assert!(contents.contains("rem markdowner-cli-wrapper"));
        #[cfg(not(windows))]
        assert!(contents.contains(CLI_BINARY_SCRIPT_TAG));
        assert!(contents.contains("markdowner-desktop"));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let perms = fs::metadata(&install_path).unwrap().permissions();
            assert_eq!(perms.mode() & 0o777, 0o755);
        }
    }

    #[test]
    fn install_cli_binary_is_idempotent_when_script_unchanged() {
        let temp = tempdir().unwrap();
        let install_path = temp.path().join("mdner");
        let target = Path::new("/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop");

        install_cli_binary_at(&install_path, target).unwrap();
        let result = install_cli_binary_at(&install_path, target).unwrap();

        assert!(result.already_done);
    }

    #[test]
    fn uninstall_cli_binary_removes_wrapper_owned_by_markdowner() {
        let temp = tempdir().unwrap();
        let install_path = temp.path().join("mdner");
        let target = Path::new("/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop");

        install_cli_binary_at(&install_path, target).unwrap();
        assert!(cli_binary_install_is_ours(&install_path));

        let result = uninstall_cli_binary_at(&install_path, target).unwrap();
        assert!(!result.already_done);
        assert!(!install_path.exists());
    }

    #[test]
    fn uninstall_cli_binary_refuses_to_remove_foreign_files() {
        let temp = tempdir().unwrap();
        let install_path = temp.path().join("mdner");
        fs::write(&install_path, "#!/bin/sh\necho hello\n").unwrap();
        let target = Path::new("/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop");

        let err = uninstall_cli_binary_at(&install_path, target).unwrap_err();
        assert!(err.contains("not installed by Markdowner"));
        assert!(install_path.exists());
    }

    #[test]
    fn uninstall_cli_binary_no_op_when_path_absent() {
        let temp = tempdir().unwrap();
        let install_path = temp.path().join("mdner-missing");
        let target = Path::new("/Applications/Markdowner.app/Contents/MacOS/markdowner-desktop");

        let result = uninstall_cli_binary_at(&install_path, target).unwrap();
        assert!(result.already_done);
    }

    #[test]
    fn ctrl_g_launcher_snippet_exports_editor_and_visual_to_mdner() {
        // Two lines, both pointing at mdner — covers tools that respect VISUAL
        // (vipw, crontab -e) and tools that only check EDITOR (most CLIs).
        // `--wait` blocks the caller until the file's tab closes, so the
        // terminal flow (Ctrl+G in Claude Code / Codex) resumes on tab close.
        assert_eq!(
            CTRL_G_LAUNCHER_SNIPPET,
            "export EDITOR=\"mdner --wait\"\nexport VISUAL=\"mdner --wait\""
        );
    }

    #[test]
    fn cli_wait_invocation_is_detected_regardless_of_arg_order() {
        let parse = |args: &[&str]| {
            super::parse_cli_wait_invocation(args.iter().map(|s| s.to_string()))
        };
        assert_eq!(parse(&["--wait", "/tmp/p.md"]), Some("/tmp/p.md".to_string()));
        assert_eq!(parse(&["/tmp/p.md", "--wait"]), Some("/tmp/p.md".to_string()));
        assert_eq!(parse(&["-w", "p.md"]), Some("p.md".to_string()));
        // No --wait → normal launch path.
        assert_eq!(parse(&["/tmp/p.md"]), None);
        // --wait without a path falls back to a normal launch too.
        assert_eq!(parse(&["--wait"]), None);
        assert_eq!(parse(&[]), None);
    }

    #[test]
    fn cli_wait_key_collapses_symlinked_temp_paths() {
        let temp = tempdir().unwrap();
        let file = temp.path().join("prompt.md");
        fs::write(&file, "draft").unwrap();
        let canonical = fs::canonicalize(&file).unwrap();
        // The same file referenced through the un-canonicalized path must
        // produce the same key the frontend's tab path resolves to.
        assert_eq!(super::cli_wait_key(&file), canonical.to_string_lossy());
        assert_eq!(super::cli_wait_key(&canonical), canonical.to_string_lossy());
        // Missing files keep their literal path instead of erroring.
        let missing = temp.path().join("missing.md");
        assert_eq!(super::cli_wait_key(&missing), missing.to_string_lossy());
    }

    #[test]
    fn closing_the_last_window_hides_it_instead_of_quitting() {
        assert_eq!(window_close_disposition("main", 0), WindowCloseDisposition::Hide);
        assert_eq!(window_close_disposition("main", 2), WindowCloseDisposition::Hide);
        assert_eq!(
            window_close_disposition("markdownerWindow1", 0),
            WindowCloseDisposition::Hide
        );
        assert_eq!(
            window_close_disposition("markdownerWindow1", 1),
            WindowCloseDisposition::Destroy
        );
    }

    #[test]
    fn menu_commands_without_a_visible_window_present_one_except_close_and_quit() {
        assert!(menu_command_presents_window(MENU_COMMAND_NEW_DOCUMENT));
        assert!(menu_command_presents_window(MENU_COMMAND_OPEN_DOCUMENT));
        assert!(!menu_command_presents_window(MENU_COMMAND_CLOSE_WINDOW));
        assert!(!menu_command_presents_window(MENU_COMMAND_QUIT_APP));
    }

    #[test]
    fn focus_main_window_unhides_app_before_presenting_window() {
        let source = include_str!("lib.rs");
        let body = function_body(source, "fn focus_main_window")
            .expect("focus_main_window body should be readable");

        assert_in_order(
            body,
            &[
                "app.show()",
                "window.show()",
                "window.unminimize()",
                "window.set_focus()",
            ],
        );
    }

    #[test]
    fn cli_wait_connection_presents_main_window_with_common_foreground_helper() {
        let source = include_str!("lib.rs");
        let body = function_body(source, "fn handle_cli_wait_connection")
            .expect("handle_cli_wait_connection body should be readable");

        assert!(
            body.contains("focus_main_window(&app_handle)"),
            "mdner --wait must bring an already-running app to the foreground through the common presenter"
        );
        assert!(
            !body.contains("window.set_focus()"),
            "mdner --wait should not bypass the common presenter with a bare focus call"
        );
    }

    fn function_body<'a>(source: &'a str, signature: &str) -> Option<&'a str> {
        let start = source.find(signature)?;
        let after_signature = &source[start..];
        let open_brace = after_signature.find('{')?;
        let body_start = start + open_brace + 1;
        let mut depth = 1usize;
        for (offset, byte) in source[body_start..].bytes().enumerate() {
            match byte {
                b'{' => depth += 1,
                b'}' => {
                    depth -= 1;
                    if depth == 0 {
                        return Some(&source[body_start..body_start + offset]);
                    }
                }
                _ => {}
            }
        }
        None
    }

    fn assert_in_order(haystack: &str, needles: &[&str]) {
        let mut cursor = 0usize;
        for needle in needles {
            let Some(relative_index) = haystack[cursor..].find(needle) else {
                panic!("expected `{needle}` after byte offset {cursor}");
            };
            cursor += relative_index + needle.len();
        }
    }

    #[test]
    fn install_ctrl_g_launcher_writes_managed_shell_block() {
        let temp = tempdir().unwrap();
        let shell_config_path = temp.path().join(".zshrc");
        fs::write(&shell_config_path, "alias ll=\"ls -la\"\n").unwrap();

        let block = ctrl_g_launcher_managed_block(CTRL_G_LAUNCHER_SNIPPET);
        let result = install_ctrl_g_launcher_block(&shell_config_path, &block).unwrap();

        assert!(!result.already_done);
        let contents = fs::read_to_string(&shell_config_path).unwrap();
        assert!(contents.contains(CTRL_G_LAUNCHER_BEGIN_MARKER));
        assert!(contents.contains(CTRL_G_LAUNCHER_END_MARKER));
        assert!(contents.contains("export EDITOR=\"mdner --wait\""));
        assert!(contents.contains("export VISUAL=\"mdner --wait\""));
        assert!(contents.starts_with("alias ll=\"ls -la\"\n"));
    }

    #[test]
    fn install_ctrl_g_launcher_is_idempotent() {
        let temp = tempdir().unwrap();
        let shell_config_path = temp.path().join(".zshrc");
        let block = ctrl_g_launcher_managed_block(CTRL_G_LAUNCHER_SNIPPET);

        install_ctrl_g_launcher_block(&shell_config_path, &block).unwrap();
        let second = install_ctrl_g_launcher_block(&shell_config_path, &block).unwrap();

        assert!(second.already_done);
        let contents = fs::read_to_string(&shell_config_path).unwrap();
        assert_eq!(contents.matches(CTRL_G_LAUNCHER_BEGIN_MARKER).count(), 1);
    }

    #[test]
    fn uninstall_ctrl_g_launcher_removes_managed_block() {
        let temp = tempdir().unwrap();
        let shell_config_path = temp.path().join(".zshrc");
        fs::write(&shell_config_path, "alias ll=\"ls -la\"\n").unwrap();
        let block = ctrl_g_launcher_managed_block(CTRL_G_LAUNCHER_SNIPPET);

        install_ctrl_g_launcher_block(&shell_config_path, &block).unwrap();
        let result = uninstall_ctrl_g_launcher_block(&shell_config_path).unwrap();

        assert!(!result.already_done);
        let contents = fs::read_to_string(&shell_config_path).unwrap();
        assert!(!contents.contains(CTRL_G_LAUNCHER_BEGIN_MARKER));
        // User-authored config outside the managed block must survive uninstall.
        assert!(contents.contains("alias ll=\"ls -la\""));
    }

    #[test]
    fn uninstall_ctrl_g_launcher_is_idempotent_when_absent() {
        let temp = tempdir().unwrap();
        let shell_config_path = temp.path().join(".zshrc");

        let result = uninstall_ctrl_g_launcher_block(&shell_config_path).unwrap();
        assert!(result.already_done);

        fs::write(&shell_config_path, "alias ll=\"ls -la\"\n").unwrap();
        let again = uninstall_ctrl_g_launcher_block(&shell_config_path).unwrap();
        assert!(again.already_done);
    }

    #[test]
    fn backend_open_workspace_returns_sorted_markdown_files() {
        let temp = tempdir().unwrap();
        let workspace_path = temp.path().join("workspace");
        let nested_path = workspace_path.join("nested");
        let git_path = workspace_path.join(".git");
        let node_modules_path = workspace_path.join("node_modules");
        let dist_path = workspace_path.join("dist");
        fs::create_dir_all(&nested_path).unwrap();
        fs::create_dir_all(&git_path).unwrap();
        fs::create_dir_all(&node_modules_path).unwrap();
        fs::create_dir_all(&dist_path).unwrap();
        let a = workspace_path.join("a.md");
        let b = nested_path.join("b.markdown");
        let c = nested_path.join("c.mdown");
        let d = nested_path.join("d.MKD");
        let ignored = nested_path.join("notes.txt");
        let git_doc = git_path.join("config.md");
        let dependency_doc = node_modules_path.join("package.md");
        let build_doc = dist_path.join("bundle.md");
        fs::write(&a, "# A").unwrap();
        fs::write(&b, "# B").unwrap();
        fs::write(&c, "# C").unwrap();
        fs::write(&d, "# D").unwrap();
        fs::write(&ignored, "ignore me").unwrap();
        fs::write(&git_doc, "# hidden").unwrap();
        fs::write(&dependency_doc, "# dependency").unwrap();
        fs::write(&build_doc, "# build").unwrap();

        let mut backend = DesktopBackend::new(None);
        backend.open_workspace(&workspace_path).unwrap();

        let snapshot = backend.snapshot();
        assert_eq!(
            snapshot.workspace_documents,
            vec![
                a.to_string_lossy().into_owned(),
                b.to_string_lossy().into_owned(),
                c.to_string_lossy().into_owned(),
                d.to_string_lossy().into_owned()
            ]
        );
    }

    #[test]
    fn backend_save_as_retargets_the_snapshot_to_the_new_path() {
        let temp = tempdir().unwrap();
        let original_path = temp.path().join("notes.md");
        let copied_path = temp.path().join("archive").join("notes-copy.md");
        fs::write(&original_path, "# Notes\n\nOriginal").unwrap();

        let mut backend = DesktopBackend::new(None);
        backend.open_document(&original_path).unwrap();
        backend
            .replace_active_document_source("# Notes\n\nCopied")
            .unwrap();
        let snapshot = backend.save_active_document_as(&copied_path).unwrap();

        assert_eq!(
            snapshot.active_document_path.as_deref(),
            Some(copied_path.to_string_lossy().as_ref())
        );
        assert_eq!(
            snapshot.recent_documents,
            vec![
                copied_path.to_string_lossy().into_owned(),
                original_path.to_string_lossy().into_owned(),
            ]
        );
        assert_eq!(
            fs::read_to_string(&copied_path).unwrap(),
            "# Notes\n\nCopied"
        );
        assert_eq!(
            fs::read_to_string(&original_path).unwrap(),
            "# Notes\n\nOriginal"
        );
    }

    #[test]
    fn backend_new_document_snapshot_exposes_an_untitled_draft_without_a_path() {
        let mut backend = DesktopBackend::new(None);

        let snapshot = backend.new_document().unwrap();

        assert_eq!(snapshot.active_document_path, None);
        assert_eq!(
            snapshot.active_document_name.as_deref(),
            Some("Untitled.md")
        );
        assert_eq!(snapshot.active_document_source.as_deref(), Some(""));
        assert!(snapshot.active_document_dirty);
        assert!(snapshot.recent_documents.is_empty());
    }

    #[test]
    fn backend_can_seed_startup_mode_before_any_session_restore() {
        let backend = DesktopBackend::new_with_mode(None, markdowner_core::EditorMode::Editor);

        assert_eq!(backend.snapshot().mode, markdowner_core::EditorMode::Editor);
    }

    #[test]
    fn configured_startup_mode_survives_session_restore() {
        let temp = tempdir().unwrap();
        let session_path = temp.path().join("workspace-session.json");
        fs::write(
            &session_path,
            r#"{
  "recent_documents": [],
  "mode": "SplitView",
  "theme": {
    "kind": "BuiltInLight",
    "stylesheet": null,
    "stylesheet_path": null
  }
}"#,
        )
        .unwrap();

        let mut backend =
            DesktopBackend::new_with_mode(Some(session_path), markdowner_core::EditorMode::Editor);
        backend.restore_session().unwrap();

        assert_eq!(backend.snapshot().mode, markdowner_core::EditorMode::Editor);
    }

    #[cfg(windows)]
    #[test]
    fn windows_menu_model_reuses_native_file_and_view_labels() {
        let snapshot = DesktopBackend::new(None).snapshot();
        let model = super::windows_app_menu_model_from_snapshot(&snapshot);
        assert_eq!(
            model.iter().map(|section| section.title).collect::<Vec<_>>(),
            vec!["File", "Edit", "View"]
        );
        let file_labels = model[0]
            .items
            .iter()
            .filter_map(|item| item.label.clone())
            .collect::<Vec<_>>();
        for descriptor in FILE_MENU_COMMANDS {
            assert!(file_labels.iter().any(|label| label == descriptor.label));
        }
        let view_labels = model[2]
            .items
            .iter()
            .filter_map(|item| item.label.clone())
            .collect::<Vec<_>>();
        for descriptor in VIEW_MENU_COMMANDS {
            assert!(view_labels.iter().any(|label| label == descriptor.label));
        }
    }

    #[test]
    fn app_menu_descriptors_cover_file_and_view_commands() {
        assert_eq!(MENU_FILE_TITLE, "File");
        assert_eq!(MENU_EDIT_TITLE, "Edit");
        assert_eq!(MENU_VIEW_TITLE, "View");
        assert_eq!(
            FILE_MENU_COMMANDS
                .iter()
                .map(|descriptor| descriptor.id)
                .collect::<Vec<_>>(),
            vec![
                MENU_COMMAND_NEW_DOCUMENT,
                MENU_COMMAND_NEW_WINDOW,
                MENU_COMMAND_OPEN_DOCUMENT,
                MENU_COMMAND_OPEN_WORKSPACE,
                MENU_COMMAND_SAVE_ACTIVE_DOCUMENT,
                MENU_COMMAND_SAVE_ACTIVE_DOCUMENT_AS,
                super::MENU_COMMAND_RELOAD_ACTIVE_DOCUMENT,
                MENU_COMMAND_CLOSE_WINDOW,
                MENU_COMMAND_QUIT_APP,
            ]
        );
        assert_eq!(
            VIEW_MENU_COMMANDS
                .iter()
                .map(|descriptor| descriptor.id)
                .collect::<Vec<_>>(),
            vec![
                super::MENU_COMMAND_SET_MODE_WYSIWYG,
                super::MENU_COMMAND_SET_MODE_EDITOR,
                MENU_COMMAND_SET_MODE_SPLITVIEW,
            ]
        );
        assert_eq!(
            VIEW_MENU_COMMANDS
                .iter()
                .map(|descriptor| descriptor.accelerator)
                .collect::<Vec<_>>(),
            vec![None, None, None]
        );
        assert_eq!(
            VIEW_MENU_COMMANDS
                .iter()
                .map(|descriptor| descriptor.label)
                .collect::<Vec<_>>(),
            vec![
                #[cfg(target_os = "macos")]
                "WYSIWYG (⌥1 · ⌘K ⌘W)",
                #[cfg(target_os = "macos")]
                "Editor (⌥2 · ⌘K ⌘E)",
                #[cfg(target_os = "macos")]
                "Split-view (⌥3 · ⌘K ⌘S)",
                #[cfg(not(target_os = "macos"))]
                "WYSIWYG (Alt+1 · Ctrl+K Ctrl+W)",
                #[cfg(not(target_os = "macos"))]
                "Editor (Alt+2 · Ctrl+K Ctrl+E)",
                #[cfg(not(target_os = "macos"))]
                "Split-view (Alt+3 · Ctrl+K Ctrl+S)",
            ]
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn app_menu_keeps_file_as_a_top_level_menu_on_macos() {
        assert_eq!(
            top_level_menu_sections(),
            &[
                TopLevelMenuSection::NativeApp,
                TopLevelMenuSection::File,
                TopLevelMenuSection::Edit,
                TopLevelMenuSection::View,
            ]
        );
    }

    #[test]
    fn backend_reads_active_document_disk_source_for_compare() {
        let temp = tempdir().unwrap();
        let original_path = temp.path().join("notes.md");
        fs::write(&original_path, "# Initial\n").unwrap();

        let mut backend = DesktopBackend::new(None);
        backend.open_document(&original_path).unwrap();
        backend
            .replace_active_document_source("# Initial\nEdited by app")
            .unwrap();

        fs::write(&original_path, "# External update\n").unwrap();

        let disk_source = backend.active_document_disk_source().unwrap();
        assert_eq!(disk_source, "# External update\n");
    }

    #[test]
    fn startup_activation_cannot_replace_a_newer_open_or_edit() {
        let temp = tempdir().unwrap();
        let previous = temp.path().join("previous.md");
        let live = temp.path().join("live.md");
        fs::write(&previous, "previous").unwrap();
        fs::write(&live, "live").unwrap();
        let mut backend = DesktopBackend::new(None);
        let opened = backend.open_document(&live).unwrap();
        assert!(
            backend
                .activate_startup_document(Some(&previous), None)
                .unwrap()
                .is_none()
        );
        assert!(
            backend
                .activate_startup_document(None, None)
                .unwrap()
                .is_none()
        );
        let expected = opened.active_document_version;
        backend
            .mutate_document(
                crate::DocumentVersion {
                    id: expected.unwrap().id,
                    revision: 1,
                },
                |backend| backend.replace_active_document_source("live typing"),
            )
            .unwrap();
        assert!(
            backend
                .activate_startup_document(Some(&previous), expected)
                .unwrap()
                .is_none()
        );
        assert_eq!(
            backend.snapshot().active_document_source.as_deref(),
            Some("live typing")
        );
        assert_eq!(
            backend.snapshot().active_document_path.as_deref(),
            Some(live.to_str().unwrap())
        );
    }

    #[test]
    fn startup_activation_opens_a_document_only_from_its_captured_state() {
        let temp = tempdir().unwrap();
        let previous = temp.path().join("previous.md");
        fs::write(&previous, "previous").unwrap();
        let mut backend = DesktopBackend::new(None);
        let opened = backend
            .activate_startup_document(Some(&previous), None)
            .unwrap()
            .unwrap();
        assert_eq!(opened.active_document_source.as_deref(), Some("previous"));
        let untitled = backend
            .activate_startup_document(None, opened.active_document_version)
            .unwrap()
            .unwrap();
        assert!(untitled.active_document_path.is_none());
        assert_eq!(untitled.active_document_source.as_deref(), Some(""));
    }

    #[test]
    fn backend_reloads_the_active_document_from_disk() {
        let temp = tempdir().unwrap();
        let document_path = temp.path().join("notes.md");
        fs::write(&document_path, "# Initial\n").unwrap();

        let mut backend = DesktopBackend::new(None);
        backend.open_document(&document_path).unwrap();
        fs::write(&document_path, "# External update\n").unwrap();

        let snapshot = backend
            .reload_active_document_from_disk(&document_path, "# Initial\n", false)
            .unwrap();

        assert_eq!(
            snapshot.active_document_path.as_deref(),
            Some(document_path.to_string_lossy().as_ref())
        );
        assert_eq!(snapshot.active_document_source.as_deref(), Some("# External update\n"));
        assert!(!snapshot.active_document_dirty);
    }

    #[test]
    fn backend_refuses_a_reload_for_a_document_that_is_no_longer_active() {
        let temp = tempdir().unwrap();
        let alpha_path = temp.path().join("alpha.md");
        let beta_path = temp.path().join("beta.md");
        fs::write(&alpha_path, "# Alpha\n").unwrap();
        fs::write(&beta_path, "# Beta\n").unwrap();

        let mut backend = DesktopBackend::new(None);
        backend.open_document(&alpha_path).unwrap();
        backend.open_document(&beta_path).unwrap();

        let error = backend
            .reload_active_document_from_disk(&alpha_path, "# Alpha\n", false)
            .unwrap_err();

        assert!(error.contains("changed before the reload completed"));
        assert_eq!(
            backend.snapshot().active_document_path.as_deref(),
            Some(beta_path.to_string_lossy().as_ref())
        );
    }

    #[test]
    fn backend_refuses_a_reload_after_the_same_document_buffer_changes() {
        let temp = tempdir().unwrap();
        let document_path = temp.path().join("notes.md");
        fs::write(&document_path, "# Initial\n").unwrap();

        let mut backend = DesktopBackend::new(None);
        backend.open_document(&document_path).unwrap();
        backend.replace_active_document_source("# Local edits\n").unwrap();
        fs::write(&document_path, "# External update\n").unwrap();

        let error = backend
            .reload_active_document_from_disk(&document_path, "# Initial\n", false)
            .unwrap_err();

        assert!(error.contains("changed before the reload completed"));
        let snapshot = backend.snapshot();
        assert_eq!(snapshot.active_document_source.as_deref(), Some("# Local edits\n"));
        assert!(snapshot.active_document_dirty);
    }

    #[test]
    fn explicit_revert_replaces_local_edits_with_the_disk_version() {
        let temp = tempdir().unwrap();
        let document_path = temp.path().join("notes.md");
        fs::write(&document_path, "# Initial\n").unwrap();

        let mut backend = DesktopBackend::new(None);
        let opened = backend.open_document(&document_path).unwrap();
        backend.replace_active_document_source("# Local edits\n").unwrap();
        fs::write(&document_path, "# Agent update\n").unwrap();

        let snapshot = backend
            .revert_active_document_to_disk(&document_path, opened.active_document_version.unwrap())
            .unwrap();

        assert_eq!(snapshot.active_document_source.as_deref(), Some("# Agent update\n"));
        assert_eq!(snapshot.active_document_synced_source.as_deref(), Some("# Agent update\n"));
        assert!(!snapshot.active_document_dirty);
        assert_ne!(snapshot.active_document_version, opened.active_document_version);
        assert!(!backend.has_active_document_external_changes().unwrap());
    }

    #[test]
    fn explicit_revert_never_replaces_a_different_activation() {
        let temp = tempdir().unwrap();
        let alpha_path = temp.path().join("alpha.md");
        let beta_path = temp.path().join("beta.md");
        fs::write(&alpha_path, "# Alpha\n").unwrap();
        fs::write(&beta_path, "# Beta\n").unwrap();

        let mut backend = DesktopBackend::new(None);
        let alpha = backend.open_document(&alpha_path).unwrap();
        backend.open_document(&beta_path).unwrap();
        let error = backend
            .revert_active_document_to_disk(&alpha_path, alpha.active_document_version.unwrap())
            .unwrap_err();
        assert!(error.contains("changed before the reload completed"));

        // Reactivating the same path is a new activation; the stale request
        // must not reach it either.
        backend.open_document(&alpha_path).unwrap();
        backend.replace_active_document_source("# Alpha edits\n").unwrap();
        let error = backend
            .revert_active_document_to_disk(&alpha_path, alpha.active_document_version.unwrap())
            .unwrap_err();
        assert!(error.contains("changed before the reload completed"));
        assert_eq!(
            backend.snapshot().active_document_source.as_deref(),
            Some("# Alpha edits\n")
        );
    }

    #[test]
    fn pending_external_opens_drain_once_in_request_order_without_duplicates() {
        let pending = super::PendingExternalOpens::default();
        pending.push(["/tmp/a.md".to_string(), "/tmp/b.md".to_string()]);
        pending.push(["/tmp/a.md".to_string(), "/tmp/c.md".to_string()]);

        assert_eq!(pending.take(), vec!["/tmp/a.md", "/tmp/b.md", "/tmp/c.md"]);
        assert!(pending.take().is_empty());
    }

    #[test]
    fn native_open_requests_queue_documents_instead_of_activating_them() {
        let source = include_str!("lib.rs");
        for handler in ["fn handle_cli_wait_connection", "fn request_external_opens"] {
            let body = function_body(source, handler).expect("handler body should be readable");
            assert!(
                body.contains("PendingExternalOpens"),
                "{handler} must queue documents for the frontend's ordered open flow"
            );
            assert!(
                !body.contains("open_document("),
                "{handler} must not activate a document behind the frontend's session restore"
            );
        }
    }

    // A Finder launch delivers `RunEvent::Opened` before `setup`, so every
    // state `request_external_opens` reads unconditionally must be managed on
    // the builder. Reading unmanaged state there aborts the process.
    #[test]
    fn native_open_state_is_managed_before_setup() {
        let source = include_str!("lib.rs");
        let body = function_body(source, "pub fn run()").expect("run body should be readable");
        assert_in_order(
            body,
            &[
                ".manage(PendingExternalOpens::default())",
                ".manage(session_flush::SessionFlush::default())",
                ".setup(",
            ],
        );
    }

    #[test]
    fn menu_command_mapping_only_accepts_supported_command_ids() {
        assert_eq!(
            menu_command_from_id(MENU_COMMAND_NEW_WINDOW),
            Some(MENU_COMMAND_NEW_WINDOW.to_string())
        );
        assert_eq!(
            menu_command_from_id(MENU_COMMAND_SET_MODE_SPLITVIEW),
            Some(MENU_COMMAND_SET_MODE_SPLITVIEW.to_string())
        );
        assert_eq!(
            menu_command_from_id(MENU_COMMAND_CLOSE_WINDOW),
            Some(MENU_COMMAND_CLOSE_WINDOW.to_string())
        );
        assert_eq!(
            menu_command_from_id(MENU_COMMAND_QUIT_APP),
            Some(MENU_COMMAND_QUIT_APP.to_string())
        );
        assert_eq!(menu_command_from_id("unknown-command"), None);
    }

    #[test]
    fn menu_command_mapping_accepts_open_recent_document_prefix() {
        let recent_command = "open-recent-document:/tmp/project/meeting-notes.md";

        assert_eq!(
            menu_command_from_id(recent_command),
            Some(recent_command.to_string())
        );
    }

    #[test]
    fn save_open_tabs_persists_tabs_into_session_file() {
        use markdowner_core::storage_test_helpers::load_workspace_session;

        let temp = tempdir().unwrap();
        let session_path = temp.path().join("workspace-session.json");
        let backend = DesktopBackend::new(Some(session_path.clone()));

        backend
            .save_open_tabs(
                &["/tmp/a.md".to_string(), "/tmp/b.md".to_string()],
                Some("/tmp/b.md".to_string()),
                &HashMap::new(),
            )
            .expect("save_open_tabs ok");

        let loaded = load_workspace_session(&session_path).expect("loaded");
        assert_eq!(
            loaded.open_tabs,
            vec![
                std::path::PathBuf::from("/tmp/a.md"),
                std::path::PathBuf::from("/tmp/b.md"),
            ],
        );
        assert_eq!(
            loaded.active_tab_path,
            Some(std::path::PathBuf::from("/tmp/b.md")),
        );
    }

    #[test]
    fn load_open_tabs_returns_persisted_tabs() {
        let temp = tempdir().unwrap();
        let session_path = temp.path().join("workspace-session.json");
        let backend = DesktopBackend::new(Some(session_path.clone()));

        backend
            .save_open_tabs(
                &["/tmp/x.md".to_string(), "/tmp/y.md".to_string()],
                Some("/tmp/x.md".to_string()),
                &HashMap::new(),
            )
            .expect("save ok");

        let payload = backend.load_open_tabs().expect("load ok");
        assert_eq!(
            payload.open_tabs,
            vec!["/tmp/x.md".to_string(), "/tmp/y.md".to_string()],
        );
        assert_eq!(payload.active_tab_path, Some("/tmp/x.md".to_string()));
    }

    #[test]
    fn startup_file_open_persists_active_tab_for_frontend_restore() {
        let temp = tempdir().unwrap();
        let session_path = temp.path().join("workspace-session.json");
        let document_path = temp.path().join("launched.md");
        fs::write(&document_path, "# Launched\n\nOpened from the shell.").unwrap();
        let mut backend = DesktopBackend::new(Some(session_path));

        open_startup_paths(&mut backend, std::slice::from_ref(&document_path)).unwrap();

        let snapshot = backend.snapshot();
        assert_eq!(
            snapshot.active_document_path.as_deref(),
            Some(document_path.to_string_lossy().as_ref())
        );
        assert_eq!(
            snapshot.active_document_source.as_deref(),
            Some("# Launched\n\nOpened from the shell.")
        );

        let payload = backend.load_open_tabs().unwrap();
        assert_eq!(
            payload.open_tabs,
            vec![document_path.to_string_lossy().into_owned()]
        );
        assert_eq!(
            payload.active_tab_path,
            Some(document_path.to_string_lossy().into_owned())
        );
    }

    #[test]
    fn startup_multi_file_open_persists_each_requested_tab_and_activates_the_last() {
        let temp = tempdir().unwrap();
        let session_path = temp.path().join("workspace-session.json");
        let first_path = temp.path().join("first.md");
        let second_path = temp.path().join("second.md");
        fs::write(&first_path, "# First").unwrap();
        fs::write(&second_path, "# Second").unwrap();
        let mut backend = DesktopBackend::new(Some(session_path));

        let snapshots = open_startup_paths_with_snapshots(
            &mut backend,
            &[first_path.clone(), second_path.clone()],
        )
        .unwrap();

        assert_eq!(snapshots.len(), 2);
        assert_eq!(
            snapshots[0].active_document_path.as_deref(),
            Some(first_path.to_string_lossy().as_ref())
        );
        assert_eq!(
            snapshots[1].active_document_path.as_deref(),
            Some(second_path.to_string_lossy().as_ref())
        );

        let snapshot = backend.snapshot();
        assert_eq!(
            snapshot.active_document_path.as_deref(),
            Some(second_path.to_string_lossy().as_ref())
        );
        assert_eq!(snapshot.active_document_source.as_deref(), Some("# Second"));

        let payload = backend.load_open_tabs().unwrap();
        assert_eq!(
            payload.open_tabs,
            vec![
                first_path.to_string_lossy().into_owned(),
                second_path.to_string_lossy().into_owned(),
            ]
        );
        assert_eq!(
            payload.active_tab_path,
            Some(second_path.to_string_lossy().into_owned())
        );
    }

    #[test]
    fn empty_tab_save_does_not_clobber_startup_active_document() {
        let temp = tempdir().unwrap();
        let session_path = temp.path().join("workspace-session.json");
        let document_path = temp.path().join("startup-race.md");
        fs::write(&document_path, "# Startup race").unwrap();
        let mut backend = DesktopBackend::new(Some(session_path));
        open_startup_paths(&mut backend, std::slice::from_ref(&document_path)).unwrap();

        backend.save_open_tabs(&[], None, &HashMap::new()).unwrap();

        let payload = backend.load_open_tabs().unwrap();
        assert_eq!(
            payload.open_tabs,
            vec![document_path.to_string_lossy().into_owned()]
        );
        assert_eq!(
            payload.active_tab_path,
            Some(document_path.to_string_lossy().into_owned())
        );
    }

    #[test]
    fn load_open_tabs_returns_default_when_no_session_store_configured() {
        let backend = DesktopBackend::new(None);
        let payload = backend.load_open_tabs().expect("load ok");
        assert!(payload.open_tabs.is_empty());
        assert!(payload.active_tab_path.is_none());
    }

    #[test]
    fn draft_backups_round_trip_through_sibling_file() {
        let temp = tempdir().unwrap();
        let session_path = temp.path().join("workspace-session.json");
        let backend = DesktopBackend::new(Some(session_path));

        let entries = vec![
            DraftBackupEntry {
                path: Some("/tmp/a.md".to_string()),
                untitled_id: None,
                name: Some("a.md".to_string()),
                draft: "# unsaved edits".to_string(),
            },
            DraftBackupEntry {
                path: None,
                untitled_id: Some("tab-1".to_string()),
                name: Some("Untitled".to_string()),
                draft: "scratch note".to_string(),
            },
        ];
        backend.save_draft_backups(&entries).expect("save ok");

        assert!(temp.path().join("draft-backups.json").exists());
        assert_eq!(backend.load_draft_backups().expect("load ok"), entries);
    }

    #[test]
    fn save_draft_backups_overwrites_previous_entries() {
        let temp = tempdir().unwrap();
        let backend = DesktopBackend::new(Some(temp.path().join("workspace-session.json")));

        backend
            .save_draft_backups(&[DraftBackupEntry {
                path: Some("/tmp/a.md".to_string()),
                untitled_id: None,
                name: Some("a.md".to_string()),
                draft: "discarded later".to_string(),
            }])
            .expect("first save ok");
        backend.save_draft_backups(&[]).expect("second save ok");

        assert!(backend.load_draft_backups().expect("load ok").is_empty());
    }

    #[test]
    fn save_draft_backups_preserves_an_unreadable_recovery_file() {
        let temp = tempdir().unwrap();
        let backend = DesktopBackend::new(Some(temp.path().join("workspace-session.json")));
        let backup_path = temp.path().join("draft-backups.json");
        let damaged = b"{\"drafts\":[{\"draft\":\"recoverable text";
        std::fs::write(&backup_path, damaged).unwrap();

        assert!(backend.save_draft_backups(&[]).is_err());
        assert_eq!(std::fs::read(backup_path).unwrap(), damaged);
    }

    #[test]
    fn load_draft_backups_returns_empty_when_file_missing() {
        let temp = tempdir().unwrap();
        let backend = DesktopBackend::new(Some(temp.path().join("workspace-session.json")));
        assert!(backend.load_draft_backups().expect("load ok").is_empty());
    }

    #[test]
    fn load_draft_backups_returns_empty_when_no_session_store_configured() {
        let backend = DesktopBackend::new(None);
        assert!(backend.load_draft_backups().expect("load ok").is_empty());
    }

    #[test]
    fn resolve_cli_path_anchors_relative_paths_to_the_provided_cwd() {
        let temp = tempdir().unwrap();
        let cwd = temp.path();

        let resolved = resolve_cli_path("README.md", Some(cwd));

        assert_eq!(resolved, cwd.join("README.md"));
    }

    #[test]
    fn resolve_cli_path_preserves_absolute_paths_regardless_of_cwd() {
        let temp = tempdir().unwrap();
        let absolute = temp.path().join("notes.md");

        let resolved =
            resolve_cli_path(absolute.to_str().unwrap(), Some(Path::new("/tmp/ignored")));

        assert_eq!(resolved, absolute);
    }

    #[test]
    fn resolve_cli_open_paths_collects_existing_relative_file_arguments_in_order() {
        let temp = tempdir().unwrap();
        let first = temp.path().join("first.md");
        let nested_dir = temp.path().join("nested");
        let second = nested_dir.join("second.md");
        fs::create_dir_all(&nested_dir).unwrap();
        fs::write(&first, "# First").unwrap();
        fs::write(&second, "# Second").unwrap();

        let resolved = resolve_cli_open_paths(
            ["first.md", "--wait", "missing.md", "nested/second.md", "--"],
            Some(temp.path()),
        );

        assert_eq!(resolved, vec![first, second]);
    }

    #[test]
    fn read_image_data_uri_encodes_a_local_png_as_a_data_uri() {
        // 1×1 transparent PNG.
        let png: &[u8] = &[
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00,
            0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78,
            0x9C, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
            0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
        ];
        let dir = tempdir().unwrap();
        let path = dir.path().join("pic.png");
        fs::write(&path, png).unwrap();

        let uri = read_image_data_uri(path.to_str().unwrap()).expect("should encode the image");
        assert!(uri.starts_with("data:image/png;base64,"));
        let encoded = uri.strip_prefix("data:image/png;base64,").unwrap();
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .unwrap();
        assert_eq!(decoded, png);
    }

    #[test]
    fn read_image_data_uri_returns_none_for_a_missing_file() {
        assert_eq!(read_image_data_uri("/no/such/image.png"), None);
    }

    #[test]
    fn infer_image_mime_detects_formats_from_magic_bytes_and_extension() {
        assert_eq!(infer_image_mime(&[0xFF, 0xD8, 0xFF, 0xE0], "x.bin"), "image/jpeg");
        assert_eq!(infer_image_mime(b"GIF89a", "x.bin"), "image/gif");
        assert_eq!(infer_image_mime(b"<svg xmlns=...>", "x"), "image/svg+xml");
        // Falls back to the extension when the bytes are not a known signature.
        assert_eq!(infer_image_mime(b"not-an-image", "logo.webp?v=2"), "image/webp");
    }
}
