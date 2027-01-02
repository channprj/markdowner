import { installWindowsMenuAutoHide } from './lib/windowsMenu';
import { useWysiwygDraftSync, useWysiwygContentSync } from './lib/useWysiwygDraftSync';
import { useDocumentSession } from './lib/useDocumentSession';
import { useStableEvent } from './lib/useStableEvent';
import { useDocumentPersistence } from './lib/useDocumentPersistence';
import { useSessionExit } from './lib/useSessionExit';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  message,
  open as openDialog,
  save as saveDialog,
} from '@tauri-apps/plugin-dialog';
import {
  MarkdownTable,
} from '@/components/wysiwyg/tableMarkdownExtensions';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Markdown } from '@tiptap/markdown';
import { useEditor, type Editor as TiptapEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { createCodeBlockExtension } from '@/components/wysiwyg/codeBlockExtension';
import { MarkdownerHeading } from '@/components/wysiwyg/headingExtension';
import { ImeDebugOverlay } from '@/components/wysiwyg/ImeDebugOverlay';
import { isAllowedLinkHref } from '@/components/wysiwyg/linkEditing';
import { MarkdownLinkInputRule } from '@/components/wysiwyg/markdownLinkInputRule';
import { PreventTableHoverSelection } from '@/components/wysiwyg/preventTableHoverSelection';
import { TableArrowNavigation } from '@/components/wysiwyg/tableArrowNavigation';
import { ShellShortcutPassthrough } from '@/components/wysiwyg/shellShortcutPassthrough';
import { DeleteLineShortcut } from '@/components/wysiwyg/deleteLineShortcut';
import { publishEditorEvent, subscribeEditorEvent } from '@/lib/editorEvents';
import { imeLog } from '@/lib/imeDebug';
import { EditorView } from '@uiw/react-codemirror';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  UIEvent as ReactUIEvent,
} from 'react';
import {
  useCallback,
  startTransition,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { applyDeveloperMode } from '@/lib/developerTools';
import type { UpdateInfo } from '@/lib/updateCheck';
import { AiReviewTab } from '@/features/ai/AiReviewTab';
import { FootnoteExtensions } from '@/components/wysiwyg/footnoteExtension';
import { FrontMatterExtension } from '@/components/wysiwyg/frontMatterExtension';
import { AiSelectionPopover } from '@/features/ai/AiSelectionPopover';
import { AiFeaturePanel } from '@/features/ai/AiFeaturePanel';
import { LocalAgentComposer } from '@/features/ai/localAgents/LocalAgentComposer';
import { isEligibleLocalAgentMentionKey } from '@/features/ai/localAgents/mentions';
import {
  applySourceLocalAgentResult,
  applyWysiwygLocalAgentResult,
  captureWysiwygLocalAgentTarget,
  localAgentTargetFromAiSelectionSnapshot,
  type LocalAgentTargetSnapshot,
} from '@/features/ai/localAgents/targets';
import type {
  LocalAgentKind,
  LocalAgentRunRequest,
  LocalAgentRunResult,
  LocalAgentTargetKind,
} from '@/features/ai/localAgents/types';
import {
  createAiReview,
  createLocalAgentReview,
  createPendingAiReview,
  settlePendingAiReview,
  type AiReview,
} from '@/features/ai/review';
import type {
  AiDocumentRef,
  AiRunRequest,
  AiRunResult,
} from '@/features/ai/types';
import {
  canApplySelectionResult,
  applySourceSelectionReplacement,
  applyWysiwygSelectionReplacement,
  captureWysiwygEditorSelection,
  selectionReplacementFromResult,
  type AiSelectionSnapshot,
} from '@/features/ai/selection';
import { ActivityBar } from '@/shell/ActivityBar';
import { AppMenu } from '@/shell/AppMenu';
import { WindowsMenuBar } from '@/shell/WindowsMenuBar';
import { isWindowsPlatform } from '@/lib/platform';
import { AppOverlays } from '@/shell/AppOverlays';
import { EditorArea } from '@/shell/EditorArea';
import { ExportPreviewTab, type ExportPreviewRequest } from '@/shell/ExportPreviewTab';
import { FindReplaceBar } from '@/shell/FindReplaceBar';
import { MarkdownPreviewPane } from '@/shell/MarkdownPreviewPane';
import { Tabs } from '@/shell/Tabs';
import { TerminalPanel, type TerminalPanelHandle } from '@/shell/TerminalPanel';
import { TitleBar } from '@/shell/TitleBar';
import {
  SideBar,
  type SearchResultFile,
  type SearchResultMatch,
  type SideBarPanel,
} from '@/shell/SideBar';
import { SidebarResizeHandle } from '@/shell/SidebarResizeHandle';
import { SourceEditorPane } from '@/shell/SourceEditorPane';
import { StatusBar } from '@/shell/StatusBar';
import { UpdateBanner } from '@/shell/UpdateBanner';
import { SettingsTabContent } from '@/shell/SettingsTabContent';
import { WorkspaceTree } from '@/shell/WorkspaceTree';
import { WysiwygEditorChrome } from '@/shell/WysiwygEditorChrome';
import { buildCommandPaletteCommands } from '@/shell/commandPaletteCommands';

import {
  type AppSnapshot,
  type EditorMode,
  type ThemeKind,
  bootstrap,
  hasActiveDocumentExternalChanges,
  reloadActiveDocumentFromDisk,
  revertActiveDocumentToDisk,
  activeDocumentDiskSource,
  importTheme,
  newDocument,
  newWindow,
  openDocument,
  activateStartupDocument,
  takePendingExternalOpens,
  openWorkspace,
  openWorkspaceDocument,
  openExternalUrl,
  openPathInDefaultApp,
  revealPathInFinder,
  replaceActiveDocumentSource,
  resolveMarkdownLink,
  saveActiveDocument,
  saveActiveDocumentAs,
  exportPdfFile,
  exportPdfFiles,
  exportImageFile,
  exportTextFile,
  exportTextFiles,
  readTextFiles,
  setMode,
  setTheme,
  openDroppedPath,
  completeCliWait,
  quitApp,
  loadOpenTabs,
  loadDraftBackups,
  searchWorkspace,
  aiCancel,
  aiDiscardResult,
  aiRenderSelectedOperations,
} from './lib/desktop';
import {
  buildExportHtml,
  buildWorkspaceExportTargets,
  defaultPdfExportPath,
  exportBaseName,
  loadExportStyle,
  normalizeExportStyle,
  saveExportStyle,
  type ExportFormat,
  type ExportStyle,
  type ExportTheme,
  type WorkspaceExportFormat,
} from '@/lib/exportDocument';
import {
  imageExtension,
  imageFormatLabel,
  loadImageExportOptions,
  normalizeImageExportOptions,
  saveImageExportPreferences,
  type ImageExportOptions,
} from '@/lib/imageExport';
import { resolvePdfPaper } from '@/lib/pdfPaper';
import {
  applyDraftBackupsToRestoredTabs,
} from './lib/draftBackups';
import { recoverBackupDocuments } from './lib/recoverBackupDocuments';
import {
  buildEditorDocumentMetrics,
  resolveEditorPreviewSource,
} from './lib/editorDocumentState';
import { resolveCloseDecisionAction } from './lib/closeDecision';
import {
  buildCloseConfirmationDialog,
  resolveActiveClosePromptState,
} from './lib/closePrompt';
import {
  resolveActiveDraftSyncPlan,
  resolveAutoSaveEligibility,
  resolveDraftMirrorSyncPlan,
} from './lib/draftSync';
import {
  findTextMatches,
  matchScrollStrategy,
  nextFindMatchIndex,
  nextFindMatchIndexAfterReplace,
  replaceAllMatches,
  replaceSingleMatch,
  resolveFindReplaceViewState,
  type FindReplaceOptions,
  type MatchScrollStrategy,
} from './lib/findReplace';
import {
  MARKDOWN_FILE_EXTENSIONS,
  defaultOpenDocumentDialogPath,
  defaultOpenWorkspaceDialogPath,
  defaultMarkdownSavePath,
  normalizeOpenDialogPaths,
} from './lib/fileDialogOptions';
import { getErrorMessage } from './lib/errors';
import { GFM_MARKED_OPTIONS } from './lib/gfm';
import { createMarkdownImageExtension } from './lib/wysiwygImageExtension';
import { WYSIWYG_LINK_OPTIONS } from './lib/wysiwygLinkOptions';
import {
  WysiwygFindHighlight,
  setWysiwygFindHighlight,
} from './lib/wysiwygFindHighlight';
import {
  WysiwygSkillHighlight,
  setWysiwygSkillHighlight,
} from './lib/wysiwygSkillHighlight';
import {
  CLEARED_EXTERNAL_CHANGE_STATE,
  externalChangeDetectedState,
  externalChangeVerificationErrorState,
  formatDiskReadError,
  type ExternalChangeViewState,
} from './lib/externalChanges';
import { nextCursorPositionFromStatistics } from './lib/cursorPosition';
import {
  resolveSyncedDraftSnapshot,
  setSnapshotLastError,
  setSnapshotMode,
} from './lib/snapshotState';
import {
  createDocumentTab,
  createAiReviewTab,
  createExportPreviewTab,
  createMissingDocumentTab,
  EXPORT_PREVIEW_TAB_ID,
  findDocumentTabByPath,
  generateDocumentTabId,
  hydrateRestoredActiveDocumentTab,
  isDocumentTabDirty,
  markDocumentTabMissing,
  mergeRestoredDocumentTabs,
  popClosedDocumentTab,
  refreshActiveDocumentTabFromSnapshot,
  refreshSwitchedDocumentTabFromSnapshot,
  rememberClosedDocumentTab,
  resolveCloseTabTransition,
  closesWindowWithLastTab,
  resolveDocumentTabViewState,
  resolveSettingsTabToggle,
  resolveSwitchTabTransition,
  startupRestoreTargetForDocumentTab,
  restorePersistedDocumentTabs,
  stashDocumentTabDraft,
  upsertDocumentTabFromSnapshot,
  type DocumentTab,
} from './lib/documentTabs';
import {
  centerSourceEditorLine,
  centerTiptapEditorLine,
  moveLineBoundaryInProseMirror,
  movePageInProseMirror,
} from './lib/editorNavigation';
import {
  focusActiveEditor as focusActiveEditorTarget,
  focusExplorerFilter as focusExplorerFilterTarget,
  focusExplorerTree as focusExplorerTreeTarget,
  focusOutlineTree as focusOutlineTreeTarget,
} from './lib/focusTargets';
import {
  sourceEditorSelectionForLocation,
  wysiwygCursorMarkdownOffset,
  wysiwygCursorSourceLocation,
  wysiwygMarkdownOffsetAtPosition,
  wysiwygPositionAtMarkdownOffset,
  wysiwygPositionAtSourceLocation,
  type SourceCursorLocation,
} from './lib/modeCursor';
import {
  DEFAULT_SETTINGS,
  type CodeBlockTheme,
  type Settings,
  getChangedSettingsKeys,
  installCliLauncher,
  loadSettings,
  recordDiagnosticsEvent,
  resolveCodeBlockTheme,
  resolveEditorFontSizeAdjustment,
  resolveOutlinePanelSizing,
  saveSettings,
} from './lib/settings';
import {
  applyInlineStylePalette,
  resolveInlineStylePalette,
  resolveInlineStyleTone,
} from './lib/inlineStylePalette';
import {
  formatAriaKeyShortcuts,
  formatKeyBinding,
  resolveShellBindings,
} from './lib/keymap';
import { fileManagerName } from './lib/platform';
import { loadSkillTokenNames } from './lib/skillTokens';
import { moveTabToIndex } from './lib/tabDragReorder';
import { moveTab } from './lib/tabs';
import { resolveTerminalWorkingDirectory } from './lib/terminalModel';
import {
  clampTerminalHeight,
  readTerminalHeight,
  terminalHeightFromPointerY,
  writeTerminalHeight,
} from './lib/terminalPanelState';
import { useUpdateCheck } from './lib/useUpdateCheck';
import {
  MARKDOWN_CONTENT_SCOPE_CLASS,
  applyImportedStylesheet,
  applyThemeSelection,
  resolveOsTheme,
} from './lib/themeScope';
import {
  EDITOR_MODE_OPTIONS,
  WINDOW_TITLE,
  buildWindowTitle,
  formatEditorMode,
} from './lib/shellDisplay';
import {
  buildShellChromeModel,
} from './lib/shellModel';
import {
  attachMarkdownLinkClickInterceptor,
  findClickedAnchorHref,
} from './lib/linkOpener';
import * as visitHistory from './lib/navigationHistory';
import {
  matchesBinding,
  matchesShortcut,
  resolveEditorFontSizeShortcut,
  resolveFindShortcutAction,
  resolveFocusToggleShortcut,
  resolveModeChord,
  resolveModeNumberShortcut,
  resolveTerminalPanelShortcut,
  resolveHistoryNavShortcut,
  resolveShellShortcutAction,
  resolveSurfaceFocusShortcut,
  resolveTabShortcut,
  resolveTabShortcutAction,
  resolveWordWrapShortcut,
} from './lib/keyboardShortcuts';
import type { OutlineItem } from './lib/outline';
import {
  resolveOutlineMatchByOccurrence,
  resolveOutlineNavigationTarget,
} from './lib/outlineNavigation';
import { syncScrollPosition } from './lib/scrollSync';
import {
  estimateRenderedTextOffset,
  getRenderedTextOffset,
  readSourceNumber,
  resolveSourcePreviewSelectionOffset,
} from './lib/sourcePreviewClick';
import {
  buildSourceEditorExtensions,
  setSourceFindHighlight,
  sourceFindHighlightField,
} from './lib/sourceEditorExtensions';
import { resolveSourceSurfaceMouseDown } from './lib/sourceEditorInteractions';
import { createSourceSkillHighlightExtension } from './lib/sourceSkillHighlight';
import { shouldFocusStartupEditor } from './lib/startupEditorFocus';
import { parseNativeMenuCommand } from './lib/nativeMenuCommand';
import {
  createLatestRequestTracker,
  type LatestRequestTracker,
} from './lib/latestRequest';
import {
  buildSourceLineStartOffsets,
  normalizeFinalNewline,
  clampSourceOffset,
  sourceOffsetForLine,
} from './lib/sourceText';
import {
  defaultMdHandlerStatus,
  setDefaultMdHandler,
  shouldShowDefaultAppPrompt,
  type DefaultMdHandlerStatus,
} from './lib/defaultApp';
import {
  findWysiwygTextMatches,
  isWysiwygFindMatch,
  replaceWysiwygTextMatch,
  replaceWysiwygTextMatches,
  selectWysiwygFindMatch,
} from './lib/wysiwygFind';
import {
  computeTableCaretCarryForward,
  computeTableCaretCorrection,
  focusCodeBlockLanguageSelectorOnArrowUp,
  shouldSuppressDuplicateImeTextInput,
  shouldSuppressSyntheticImeEnter,
} from './lib/wysiwygKeyboard';
import { serializeWysiwygSliceToMarkdown } from './lib/wysiwygCopy';
import {
  handleWysiwygPlainTextPaste,
  isPlainTextPasteRequest,
} from './lib/wysiwygPaste';
import {
  collectWorkspaceFolderKeys,
  countVisibleWorkspaceTreeRows,
  displayFileName,
  displayWorkspacePath,
  pruneCollapsedWorkspaceFolderKeys,
  resolveWorkspaceTreeViewState,
  toggleWorkspaceFolderKey,
} from './lib/workspaceTree';
import {
  buildQuickOpenSignature,
  resolveQuickOpenSelectionKind,
  resolveQuickOpenViewState,
} from './lib/quickOpenItems';
import {
  cursorPositionsMapFromOpenTabsPayload,
  loadStartupCursorRestoreState,
  loadOpenTabsWithEmptyRetry,
} from './lib/openTabsSession';
import { buildWorkspaceSearchPaths } from './lib/workspaceSearchScope';
import { refreshSearchResultsForDocument } from './lib/workspaceSearchResults';
import {
  openSelectedDocumentTabs,
  resolveOpenDocumentPathTransition,
  resolveOpenSelectedDocumentTabsTransition,
} from './lib/openDocumentSelection';
import {
  SIDEBAR_DEFAULT_WIDTH,
  nextSidebarWidthFromKey,
  readSidebarState,
  readSidebarWidth,
  resolveSidebarLayoutState,
  resolveSidebarPanelState,
  sidebarWidthFromPointerX,
  writeSidebarState,
  writeSidebarWidth,
  type SidebarPanel,
} from './lib/sidebarState';

const EMPTY_SNAPSHOT: AppSnapshot = {
  activeDocumentVersion: null,
  rootDir: null,
  workspaceDocuments: [],
  recentDocuments: [],
  activeDocumentName: null,
  activeDocumentPath: null,
  activeDocumentSource: null,
  activeDocumentDirty: false,
  mode: 'Wysiwyg',
  theme: {
    kind: 'BuiltInDark',
    stylesheet: null,
    stylesheetPath: null,
  },
  lastError: null,
};

const MENU_COMMAND_EVENT = 'markdowner://menu-command';
const SNAPSHOT_UPDATE_EVENT = 'markdowner://update-snapshot';
const EXTERNAL_OPEN_REQUESTED_EVENT = 'markdowner://external-open-requested';
const NEW_WINDOW_QUERY_PARAM = 'markdownerNewWindow';
const STARTUP_OPEN_TABS_RETRY_MS = 100;

type CloseTarget = 'window' | 'app';
type ThemeMode = 'system' | 'manual';
const CHORD_PREFIX_TIMEOUT_MS = 1500;
// Debounce window for serializing the WYSIWYG ProseMirror tree into markdown.
// `editor.getMarkdown()` is O(N) over the doc; on multi-thousand-line files
// running it per keystroke makes typing visibly stutter. Coalesce serialization
// at this cadence and force-flush at synchronization points (save, mode
// switch, tab stash, close prompts) to keep correctness without the cost.
// A focused desktop window can remain foreground while another program writes
// the file. Poll the one active document so that case does not depend on a
// focus or tab-switch event.
const EXTERNAL_REFRESH_INTERVAL_MS = 1000;
const RELOAD_DOCUMENT_PRECONDITION_ERROR =
  'Could not reload document because it changed before the reload completed';

type PreservedDocumentState = {
  source: string;
  draft: string;
};

type OpenedDocumentResolution = {
  snapshot: AppSnapshot;
  preservedDocumentState: PreservedDocumentState | null;
  externalChangeState: ExternalChangeViewState | null;
};
// Debounce window for the hot-exit draft backup file while the user types.
// Tab-list changes and close/quit flush immediately; this only bounds the
// data-loss window for hard crashes.
// Max gap between a syllable's compositionend and the next syllable's
// compositionstart for the table-cell caret carry-forward to apply. Continuous
// CJK typing fires these within tens of ms; deliberate caret moves are slower.
const CARRY_FORWARD_WINDOW_MS = 600;

/**
 * True when the current selection's anchor sits inside a table cell. Used to
 * scope the WebKit composition caret-jump correction to table cells only —
 * plain paragraph composition works correctly and must not be touched.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function selectionInsideTableCell(state: any): boolean {
  const $from = state?.selection?.$from;
  if (!$from) return false;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const role = $from.node(depth)?.type?.spec?.tableRole;
    if (role === 'cell' || role === 'header_cell') return true;
  }
  return false;
}

function useLatestRequestTracker(): LatestRequestTracker {
  const trackerRef = useRef<LatestRequestTracker | null>(null);
  if (trackerRef.current === null) {
    trackerRef.current = createLatestRequestTracker();
  }
  return trackerRef.current;
}

function isReloadDocumentPreconditionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes(RELOAD_DOCUMENT_PRECONDITION_ERROR);
}

export default function App() {
  const shouldCreateInitialDocument = useMemo(
    () => new URLSearchParams(window.location.search).get(NEW_WINDOW_QUERY_PARAM) === '1',
    [],
  );
  const {
    snapshot, setSnapshot, snapshotRef, localDraft, setLocalDraft, localDraftRef,
    tabs, setTabs, tabsRef, activeTabId, setActiveTabId, activeTabIdRef,
    closedDocumentTabs, setClosedDocumentTabs, closedDocumentTabsRef,
    startupTabsReady, setStartupTabsReady, startupTabsReadyRef,
    applySnapshot: applySessionSnapshot, clearActiveDocument: clearSessionActiveDocument,
  } = useDocumentSession(EMPTY_SNAPSHOT);
  const [busy, setBusy] = useState(false);
  const [externalChangeMessage, setExternalChangeMessage] = useState<string | null>(null);
  const [showExternalChangeActions, setShowExternalChangeActions] = useState(false);
  // A failed startup never marks its tabs ready, but queued native opens must
  // still be delivered once restoration has given up.
  const [startupFailed, setStartupFailed] = useState(false);
  const [externalCompareSource, setExternalCompareSource] = useState<string | null>(null);
  const [collapsedFolderKeys, setCollapsedFolderKeys] = useState<string[]>([]);
  const [workspaceFilter, setWorkspaceFilter] = useState('');
  const [sidebarPanel, setSidebarPanel] = useState<SideBarPanel>('files');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(readSidebarState());
  const [sidebarWidth, setSidebarWidth] = useState<number>(readSidebarWidth());
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const [isQuickOpenOpen, setIsQuickOpenOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  // Raw code block theme picked while previewing from the command palette (not
  // persisted). It is resolved through the light/dark sync below, so null means
  // "no preview — use the saved theme".
  const [codeBlockThemePreview, setCodeBlockThemePreview] = useState<CodeBlockTheme | null>(null);
  const [isDocumentStatsOpen, setIsDocumentStatsOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isFindReplaceOpen, setIsFindReplaceOpen] = useState(false);
  const [isFindReplaceReplaceMode, setIsFindReplaceReplaceMode] = useState(false);
  const [findFocusRequest, setFindFocusRequest] = useState<{
    target: 'find' | 'replace';
    token: number;
  }>({ target: 'find', token: 0 });
  const [findQuery, setFindQuery] = useState('');
  const [findReplacement, setFindReplacement] = useState('');
  const [findOptions, setFindOptions] = useState<FindReplaceOptions>({
    caseSensitive: false,
    wholeWord: false,
    regex: false,
  });
  const [activeFindMatchIndex, setActiveFindMatchIndex] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOptions, setSearchOptions] = useState<FindReplaceOptions>({
    caseSensitive: false,
    wholeWord: false,
    regex: false,
  });
  const [searchResults, setSearchResults] = useState<SearchResultFile[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchHasRun, setSearchHasRun] = useState(false);
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const searchRequests = useLatestRequestTracker();
  const [shellAnnouncement, setShellAnnouncement] = useState('');
  const [manualUpdateCheckInfo, setManualUpdateCheckInfo] = useState<UpdateInfo | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const shellBindings = useMemo(
    () => resolveShellBindings(settings.keybindingOverrides),
    [settings.keybindingOverrides],
  );
  const aiSelectionBinding = shellBindings['ai.runSelection'];
  // Read by the memoised WYSIWYG extensions, which must not consume this key.
  const aiSelectionBindingRef = useRef(aiSelectionBinding);
  aiSelectionBindingRef.current = aiSelectionBinding;
  const aiSelectionShortcut = formatKeyBinding(aiSelectionBinding);
  const aiSelectionAriaKeyShortcuts = formatAriaKeyShortcuts(aiSelectionBinding);
  const [aiSelectionSnapshot, setAiSelectionSnapshot] =
    useState<AiSelectionSnapshot | null>(null);
  const [aiSelectionPromptOpen, setAiSelectionPromptOpen] = useState(false);
  const [localAgentSnapshot, setLocalAgentSnapshot] =
    useState<LocalAgentTargetSnapshot | null>(null);
  const [localAgentComposerOpen, setLocalAgentComposerOpen] = useState(false);
  const [localAgentComposerSessionId, setLocalAgentComposerSessionId] =
    useState(0);
  const [localAgentPreferredAgent, setLocalAgentPreferredAgent] =
    useState<LocalAgentKind | null>(null);
  const [localAgentInitialInstruction, setLocalAgentInitialInstruction] =
    useState('');
  const [localAgentInitialTarget, setLocalAgentInitialTarget] =
    useState<LocalAgentTargetKind | null>(null);
  const [localAgentDocumentLabel, setLocalAgentDocumentLabel] = useState('');
  const localAgentCaptureModeRef = useRef<EditorMode | null>(null);
  const pendingLocalAgentRerunRef = useRef<{
    sourceDocumentId: string;
    snapshot: LocalAgentTargetSnapshot;
    request: LocalAgentRunRequest;
    documentLabel: string;
  } | null>(null);
  const openLocalAgentComposerRef = useRef<
    (selection: { from: number; to: number }) => void
  >(() => undefined);
  const [systemThemeKind, setSystemThemeKind] = useState<
    Exclude<ThemeKind, 'CustomCss'>
  >(() => resolveOsTheme());
  const [skillTokenNames, setSkillTokenNames] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [exportRequest, setExportRequest] = useState<ExportPreviewRequest | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportStyle, setExportStyle] = useState<ExportStyle>(() => loadExportStyle());
  const [imageExportOptions, setImageExportOptions] = useState<ImageExportOptions>(() =>
    loadImageExportOptions(),
  );
  const exportAppTheme: ExportTheme =
    snapshot.theme.kind === 'BuiltInDark' ? 'dark' : 'light';
  const exportPreviewInitialStyle = useMemo(
    () =>
      normalizeExportStyle({
        ...exportStyle,
        paperSize: settings.pdfPaperSize,
        paperOrientation: settings.pdfPaperOrientation,
        paperWidthMm: settings.pdfPaperWidthMm,
        paperHeightMm: settings.pdfPaperHeightMm,
      }),
    [
      exportStyle,
      settings.pdfPaperSize,
      settings.pdfPaperOrientation,
      settings.pdfPaperWidthMm,
      settings.pdfPaperHeightMm,
    ],
  );
  const [isTerminalOpen, setIsTerminalOpen] = useState(false);
  const [terminalHeight, setTerminalHeight] = useState<number>(readTerminalHeight());
  const [isResizingTerminal, setIsResizingTerminal] = useState(false);
  const [terminalHasFocus, setTerminalHasFocus] = useState(false);
  const [defaultMdHandler, setDefaultMdHandlerStatus] =
    useState<DefaultMdHandlerStatus | null>(null);
  const [defaultAppPromptOpen, setDefaultAppPromptOpen] = useState(false);
  const [defaultAppPromptBusy, setDefaultAppPromptBusy] = useState(false);
  const [debouncedLocalDraft, setDebouncedLocalDraft] = useState(localDraft);
  const [cursorPosition, setCursorPosition] = useState<{ line: number; column: number }>({
    line: 1,
    column: 1,
  });
  const sourceEditorViewRef = useRef<EditorView | null>(null);
  const sourceSelectionRef = useRef<EditorView['state']['selection'] | null>(null);
  const wysiwygSelectionRef = useRef<{ from: number; to: number } | null>(null);
  const sourceEditorContainerRef = useRef<HTMLDivElement | null>(null);
  const terminalPanelRef = useRef<TerminalPanelHandle | null>(null);
  const splitSourceScrollRef = useRef<HTMLDivElement | null>(null);
  const splitPreviewScrollRef = useRef<HTMLDivElement | null>(null);
  const modeRequests = useLatestRequestTracker();
  const themeRequests = useLatestRequestTracker();
  const externalCompareRequests = useLatestRequestTracker();
  const externalRefreshRequests = useLatestRequestTracker();
  const externalConflictPathsRef = useRef(new Set<string>());
  // Disk contents the user chose "Keep local" over, by path. The background
  // refresh stays quiet while the disk still holds exactly that version.
  const keptLocalDiskSourceByPathRef = useRef(new Map<string, string>());
  const externalOpenDrainRef = useRef<Promise<void> | null>(null);
  const dismissedAiRequestIdsRef = useRef(new Set<string>());
  const externalRefreshInFlightRef = useRef<Promise<void> | null>(null);
  const draftMirrorInFlightRef = useRef<Promise<void> | null>(null);
  const busyDepthRef = useRef(0);
  const liveRegionTimerRef = useRef<number | null>(null);
  const lastAnnouncedModeRef = useRef<EditorMode | null>(null);
  const lastAnnouncedTabIdRef = useRef<string | null>(null);
  const chordPrefixActiveRef = useRef(false);
  const chordPrefixTimerRef = useRef<number | null>(null);
  const isFindReplaceOpenRef = useRef(false);
  // Tracks the most recent focused row inside sidebar panels so shortcuts can
  // restore the user's last position instead of jumping to the first row.
  const lastExplorerFocusRef = useRef<HTMLElement | null>(null);
  const lastOutlineFocusRef = useRef<HTMLElement | null>(null);
  // Set when the user presses Enter WHILE a CJK syllable is still composing.
  // In WebKit (Tauri) that Enter commits the in-flight syllable but does NOT
  // also insert a newline — the keydown is consumed by the IME. So the user
  // types "안녕", hits Enter, sees the syllable finalize but no line break,
  // and concludes "엔터가 안 먹는다". We remember the intent here and replay
  // a real Enter once `compositionend` fires and the doc is stable again.
  const pendingEnterAfterCompositionRef = useRef(false);
  // Document position where the current CJK composition began, captured at
  // compositionstart ONLY when the caret is inside a table cell. WebKit
  // jumps the caret to the cell start after the first syllable of an
  // empty cell commits, so the next syllable inserts in front of it and
  // "안녕하세요" comes out "녕하세요안". On compositionend we use this anchor
  // to detect that backward jump and restore the caret to anchor + the
  // committed length. Null when composition started outside a table cell
  // (plain paragraphs don't exhibit the bug and must stay untouched).
  const tableCompositionAnchorRef = useRef<number | null>(null);
  // Where the PREVIOUS composition in the current table cell left the caret
  // (anchor + committed length). At the NEXT syllable's compositionstart we
  // check whether WebKit has reset the caret to before this position and, if
  // so, move it forward before the new syllable composes — the primary repair
  // for the reversal, since a compositionend-time fix can't run while
  // `view.composing` lingers between syllables. Null outside a cell / after a
  // commit that moved on cleanly.
  const tableCompositionExpectedEndRef = useRef<number | null>(null);
  // Wall-clock timestamp of the most recent WYSIWYG compositionend. Used to
  // suppress synthetic Enter keys that ProseMirror's readDOMChange dispatches
  // when WebKit's Korean IME injects block-level DOM nodes (an empty <p>
  // after the heading) between syllables — without this, every Hangul
  // syllable after the first splits the heading into heading + paragraph.
  const lastWysiwygCompositionEndAtRef = useRef<number>(0);
  // Most-recent compositionend payload. The duplicate-syllable guard in
  // handleTextInput uses it for the post-commit tail window: with no
  // composition in flight only the just-committed syllable can echo, so an
  // insertion that doesn't match this value is the user's own typing.
  const lastWysiwygCompositionDataRef = useRef<string>('');
  // Latest compositionupdate data of the IN-FLIGHT composition (null when
  // none). A pure insertion equal to this value is the composition itself
  // landing — i.e. a legitimately repeated character (ㅐㅐㅐ, ㅋㅋㅋ) — and
  // must never be swallowed by the WebKit duplicate-echo guard.
  const activeWysiwygCompositionDataRef = useRef<string | null>(null);
  // Bumped every time the localDraft→editor sync effect replaces the document
  // via setContent. Deferred composition-repair timers capture the epoch when
  // they're scheduled and bail if the doc was replaced in the meantime —
  // their saved absolute positions are meaningless in the new doc.
  const wysiwygDocReplaceEpochRef = useRef(0);
  // Mirrors the live Tiptap editor instance so memoized handleDOMEvents
  // callbacks (which capture closures at first render) can always reach the
  // current editor — without this, `editor` inside `compositionend` would be
  // null after we stabilise the editorProps reference below.
  const editorInstanceRef = useRef<TiptapEditor | null>(null);
  // Live mirror of the active document path. The WYSIWYG link click handler
  // captures it via this ref (instead of closing over snapshot) so we don't
  // need to re-create editorProps on every snapshot change — that would
  // shred ProseMirror's plugin state mid-IME.
  const activeDocumentPathRef = useRef<string | null>(null);
  // Browser-style Back/Forward visit trail (global, across the active document).
  // State drives the command-palette enablement; the ref gives handlers a
  // synchronous read. `historySkipPathRef` suppresses recording for the one
  // active-document change caused by a tab switch or a back/forward navigation
  // (keyed by path so a missed effect can't leave a stale flag set).
  const [navHistory, setNavHistory] = useState(visitHistory.createNavigationHistory());
  const navHistoryRef = useRef(navHistory);
  const historySkipPathRef = useRef<string | null>(null);
  const applyNavHistory = (next: visitHistory.NavigationHistory) => {
    navHistoryRef.current = next;
    setNavHistory(next);
  };
  // Remembered caret per absolute file path. Filled from the persisted
  // session on launch, updated as the user moves the caret (both modes),
  // and re-persisted via saveOpenTabs on a small debounce.
  const cursorByPathRef = useRef<Map<string, SourceCursorLocation>>(new Map());
  // One-shot startup directive: when the bootstrap effect picks an active
  // tab, it stashes the path here. The active-tab cursor restore effect
  // consumes it once the editor surface for that path is ready and then
  // clears it so subsequent tab switches don't re-fire startup focus.
  const startupRestoreRef = useRef<{
    path: string;
    location: SourceCursorLocation | null;
  } | null>(null);
  const lastSourceSelectionDocumentKeyRef = useRef<string | null>(null);
  useEffect(() => {
    isFindReplaceOpenRef.current = isFindReplaceOpen;
  }, [isFindReplaceOpen]);

  const currentModeRef = useRef(snapshot.mode);
  const wysiwygDraftSync = useWysiwygDraftSync({
    currentModeRef, editorInstanceRef, localDraftRef, setLocalDraft,
  });
  const {
    isWysiwygComposingRef, wysiwygCompositionFlushTimerRef,
    publishWysiwygMarkdownDraft, flushWysiwygDraftNow,
    scheduleWysiwygFlush, scheduleWysiwygCompositionFlush,
  } = wysiwygDraftSync;

  // Remember the most recent focused element inside sidebar panels so
  // shortcuts can restore that exact row instead of jumping to the first item.
  useEffect(() => {
    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const explorerRoot = target.closest?.('[data-explorer-root]');
      if (explorerRoot) {
        lastExplorerFocusRef.current = target;
      }
      const outlineRoot = target.closest?.('[data-outline-root]');
      if (outlineRoot) {
        lastOutlineFocusRef.current = target;
      }
    };
    document.addEventListener('focusin', handleFocusIn);
    return () => document.removeEventListener('focusin', handleFocusIn);
  }, []);

  const clearChordPrefix = () => {
    chordPrefixActiveRef.current = false;
    if (chordPrefixTimerRef.current !== null) {
      window.clearTimeout(chordPrefixTimerRef.current);
      chordPrefixTimerRef.current = null;
    }
  };
  const activeDocumentOpen = snapshot.activeDocumentSource !== null;

  const announceShell = (message: string) => {
    if (liveRegionTimerRef.current !== null) {
      window.clearTimeout(liveRegionTimerRef.current);
    }
    setShellAnnouncement('');
    liveRegionTimerRef.current = window.setTimeout(() => {
      setShellAnnouncement(message);
      liveRegionTimerRef.current = null;
    }, 10);
  };

  useEffect(() => {
    return () => {
      if (liveRegionTimerRef.current !== null) {
        window.clearTimeout(liveRegionTimerRef.current);
      }
    };
  }, []);

  useEffect(() => installWindowsMenuAutoHide(), []);

  // Monotonic counter for file/tab operations. Each open/new/switch flow
  // captures the value at start; after every async hop it re-checks against
  // the current value and aborts if a newer operation has begun. Without
  // this guard, two overlapping flows (e.g. CMD+N fired while a close-then-
  // switch is mid-await) commit state in arrival order rather than user
  // intent order, leaving the editor on the previous file's contents.
  const editorOpRequests = useLatestRequestTracker();
  const nextEditorOpRequest = () => {
    // A tab/document operation immediately invalidates any focus/poll refresh
    // that was inspecting the previously active buffer.
    externalRefreshRequests.begin();
    return editorOpRequests.begin();
  };
  const isEditorOpStale = (token: number) => editorOpRequests.isStale(token);
  const editorOpAbortOptions = (token: number) => editorOpRequests.abortOptions(token);
  // Tracks the document tab that was active immediately before the settings
  // tab was opened. Closing the settings tab restores this without
  // round-tripping through Rust (the snapshot never changed while settings
  // was on screen).
  const preSettingsDocTabIdRef = useRef<string | null>(null);
  const preExportTabIdRef = useRef<string | null>(null);

  // Stash the live editor draft into the active tab so a later switch back
  // restores the user's in-flight edits. No-op when the active tab is a
  // non-document surface (settings) since it has no editor draft to preserve.
  const stashActiveTabDraft = () => {
    const id = activeTabId;
    if (!id) return;
    // Force the WYSIWYG debounce to settle so we capture the user's most
    // recent keystrokes (otherwise switching tabs mid-burst loses ≤120ms of
    // typing). For Source mode this is a no-op.
    const fresh = flushWysiwygDraftNow();
    const draft = fresh ?? localDraft;
    setTabs((prev) => stashDocumentTabDraft(prev, id, draft));
  };

  const setClosedDocumentTabStack = (nextClosedTabs: DocumentTab[]) => {
    closedDocumentTabsRef.current = nextClosedTabs;
    setClosedDocumentTabs(nextClosedTabs);
  };

  const snapshotClosedDocumentTab = (
    targetId: string | null,
    activeDraftOverride?: string | null,
  ): DocumentTab | null => {
    if (!targetId) return null;
    const target = tabsRef.current.find((tab) => tab.id === targetId);
    if (!target || target.kind !== 'document') return null;

    const activeDraft =
      target.id === activeTabIdRef.current
        ? activeDraftOverride ?? flushWysiwygDraftNow() ?? localDraft
        : target.draft;

    return {
      ...target,
      draft: activeDraft,
    };
  };

  const rememberClosedTab = (closedTab: DocumentTab | null) => {
    if (!closedTab) return;
    setClosedDocumentTabStack(
      rememberClosedDocumentTab({
        closedTabs: closedDocumentTabsRef.current,
        closedTab,
      }),
    );
  };

  // Closing a tab releases any `mdner --wait` CLI process blocked on that
  // file (the Ctrl+G $EDITOR flow) — fire-and-forget, never blocks the UI.
  const notifyCliWaitClosed = (path: string | null | undefined) => {
    if (!path) return;
    void Promise.resolve(completeCliWait(path)).catch(() => {
      // Best-effort: a missing wait registration is the common case.
    });
  };

  // Replace (or append) a tab matching the snapshot's active document and
  // mark it active. Used after open/new/save flows. The state updates run
  // inside startTransition so they batch with applySnapshot — otherwise the
  // tabs commit before the snapshot and the keyboard listener briefly sees
  // activeDocumentOpen=false right after a fresh open.
  const upsertActiveTabFromSnapshot = (
    next: AppSnapshot,
    options: {
      reuseTabId?: string | null;
      markStartupTabsReady?: boolean;
      preserveSettingsActive?: boolean;
      preservedDocumentState?: PreservedDocumentState | null;
    } = {},
  ) => {
    const reuseId = options.reuseTabId ?? null;
    const result = upsertDocumentTabFromSnapshot({
      currentTabs: tabsRef.current,
      currentActiveId: activeTabIdRef.current,
      snapshot: next,
      reuseTabId: reuseId,
      preserveSettingsActive: options.preserveSettingsActive,
    });

    const preservedDocumentState = options.preservedDocumentState;
    const nextTabs = preservedDocumentState
      ? result.tabs.map((tab) =>
          tab.id === result.activeTabId && tab.kind === 'document'
            ? {
                ...tab,
                source: preservedDocumentState.source,
                draft: preservedDocumentState.draft,
              }
            : tab,
        )
      : result.tabs;

    tabsRef.current = nextTabs;
    // Startup can finish after the user has already opened Settings. In that
    // narrow path, keep Settings active while still adding the document tab.
    activeTabIdRef.current = result.activeTabId;
    startTransition(() => {
      setTabs(nextTabs);
      setActiveTabId(result.activeTabId);
      if (options.markStartupTabsReady) {
        setStartupTabsReady(true);
      }
    });
  };

  // Update only the active tab's metadata (after save / save-as). Settings
  // tabs are never the target of a snapshot refresh.
  const refreshActiveTabFromSnapshot = (next: AppSnapshot) => {
    if (!activeTabId) return;
    startTransition(() => {
      setTabs((prev) =>
        refreshActiveDocumentTabFromSnapshot({
          tabs: prev,
          activeTabId,
          snapshot: next,
        }),
      );
    });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedLocalDraft(localDraft);
    }, 250);
    return () => clearTimeout(timer);
  }, [localDraft]);

  // Heavy text-derived values: defer document metrics off the keystroke
  // critical path. CodeMirror still sees the live draft for selection and
  // line-offset mapping, while React schedules stats and outline work at a
  // lower priority.
  const deferredLocalDraft = useDeferredValue(localDraft);

  const { documentStats, outlineItems } = useMemo(
    () =>
      buildEditorDocumentMetrics({
        activeDocumentOpen,
        deferredDraft: deferredLocalDraft,
      }),
    [activeDocumentOpen, deferredLocalDraft],
  );
  const sourceLineStartOffsets = useMemo(
    () => buildSourceLineStartOffsets(localDraft),
    [localDraft],
  );
  const themeMode: ThemeMode = settings.themeFollowSystem ? 'system' : 'manual';

  const getSourceOffsetForLine = (lineNumber: number) => {
    return sourceOffsetForLine(lineNumber, sourceLineStartOffsets, localDraft.length);
  };

  const focusSourceSelection = (
    selectionStart: number,
    selectionEnd = selectionStart,
    options: { focusEditor?: boolean; alignTop?: boolean; centerIfOffscreen?: boolean } = {},
  ) => {
    const nextSelectionStart = clampSourceOffset(selectionStart, localDraft.length);
    const nextSelectionEnd = clampSourceOffset(selectionEnd, localDraft.length);
    const selection = { anchor: nextSelectionStart, head: nextSelectionEnd };
    const shouldFocus = options.focusEditor !== false;

    if (sourceEditorViewRef.current) {
      const view = sourceEditorViewRef.current;
      // alignTop scrolls so the caret sits flush with the viewport's top edge
      // (used by Outline clicks). Without an explicit effect CodeMirror uses
      // `nearest`, which puts the caret somewhere in the middle of the pane.
      if (options.alignTop) {
        view.dispatch({
          selection,
          effects: EditorView.scrollIntoView(nextSelectionStart, { y: 'start', yMargin: 0 }),
        });
      } else if (options.centerIfOffscreen) {
        // VS Code/Zed find reveal: center the match when it is offscreen,
        // keep the viewport still when it is already visible.
        let strategy: MatchScrollStrategy = 'center';
        try {
          const block = view.lineBlockAt(nextSelectionStart);
          strategy = matchScrollStrategy({
            blockTop: block.top,
            blockBottom: block.bottom,
            scrollTop: view.scrollDOM.scrollTop,
            clientHeight: view.scrollDOM.clientHeight,
          });
        } catch {
          strategy = 'center';
        }
        view.dispatch(
          strategy === 'center'
            ? {
                selection,
                effects: EditorView.scrollIntoView(nextSelectionStart, { y: 'center' }),
              }
            : { selection },
        );
      } else {
        view.dispatch({ selection, scrollIntoView: true });
      }
      if (shouldFocus) {
        view.focus();
      }
      return;
    }

    const sourceTextarea = sourceEditorContainerRef.current?.querySelector('textarea');
    if (sourceTextarea instanceof HTMLTextAreaElement) {
      if (shouldFocus) {
        sourceTextarea.focus();
      }
      sourceTextarea.setSelectionRange(nextSelectionStart, nextSelectionEnd);
    }
  };

  const sourceMarkdownOffsetFromCurrentSelection = () => {
    const view = sourceEditorViewRef.current;
    if (view) {
      return clampSourceOffset(view.state.selection.main.head, localDraft.length);
    }

    const sourceTextarea = sourceEditorContainerRef.current?.querySelector('textarea');
    if (sourceTextarea instanceof HTMLTextAreaElement) {
      const selectionHead =
        sourceTextarea.selectionDirection === 'backward'
          ? sourceTextarea.selectionStart
          : sourceTextarea.selectionEnd;
      return clampSourceOffset(selectionHead, localDraft.length);
    }

    const lineStart = getSourceOffsetForLine(cursorPosition.line);
    return clampSourceOffset(lineStart + Math.max(0, cursorPosition.column - 1), localDraft.length);
  };

  const handleStartWindowDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    void getCurrentWindow().startDragging();
  };

  const applySidebarPanelState = (targetPanel: SidebarPanel, intent: 'toggle' | 'show') => {
    const next = resolveSidebarPanelState({
      currentOpen: isSidebarOpen,
      currentPanel: sidebarPanel,
      intent,
      targetPanel,
    });
    setSidebarPanel(next.panel);
    setIsSidebarOpen(next.isOpen);
    writeSidebarState(next.isOpen);
    if (next.announcement) {
      announceShell(next.announcement);
    }
    return next;
  };

  const handleOpenFilesPanel = useEffectEvent(() => {
    applySidebarPanelState('files', 'toggle');
  });

  const handleShowExplorerPanel = useEffectEvent(() => {
    applySidebarPanelState('files', 'show');
  });

  const handleToggleSidebar = useEffectEvent(() => {
    if (isSidebarOpen) {
      setIsSidebarOpen(false);
      writeSidebarState(false);
      announceShell('Sidebar hidden');
      return;
    }

    setSidebarPanel('files');
    setIsSidebarOpen(true);
    writeSidebarState(true);
    announceShell('Files sidebar shown');
  });

  /**
   * Move keyboard focus into the Explorer sidebar (VS Code "Show Explorer"
   * parity). Restores the last focused row when available so toggling Cmd+0
   * back and forth keeps the caret in place; otherwise falls back to the first
   * tree button / open editor / filter input.
   */
  const focusExplorerTree = () => {
    focusExplorerTreeTarget(lastExplorerFocusRef.current);
  };

  const focusOutlineTree = () => {
    focusOutlineTreeTarget(lastOutlineFocusRef.current);
  };

  /** Focus the Files filter input (VS Code Cmd+F in Explorer parity). */
  const focusExplorerFilter = () => {
    focusExplorerFilterTarget();
  };

  /**
   * Move keyboard focus into the active editor surface (CodeMirror or TipTap)
   * based on the current mode. Used by Cmd+0 (toggle back to editor),
   * Cmd+1..9 (jump-to-tab from Explorer) and every file-open path so the
   * caret lands on the document the user just selected. useEffectEvent so
   * mount-time closures (drag-and-drop listener, second-instance handler)
   * read the CURRENT mode instead of the one captured at mount — a stale
   * 'Wysiwyg' read would focus a display:none surface and silently no-op.
   */
  const focusActiveEditor = useEffectEvent(() => {
    focusActiveEditorTarget({
      currentMode,
      sourceEditorView: sourceEditorViewRef.current,
      sourceEditorContainer: sourceEditorContainerRef.current,
    });
  });

  // Record the latest caret location for the given file path. Called from the
  // source-mode statistics callback and the WYSIWYG selection-update callback;
  // when the active tab has no path (untitled) the call is a no-op so we don't
  // accumulate session-local drafts in the persisted map.
  const recordCursorForPath = (
    path: string | null | undefined,
    location: SourceCursorLocation,
  ) => {
    if (!path) return;
    const previous = cursorByPathRef.current.get(path);
    if (previous && previous.line === location.line && previous.column === location.column) {
      return;
    }
    cursorByPathRef.current.set(path, { line: location.line, column: location.column });
    schedulePersistOpenTabs();
  };

  const { flushSession, schedulePersistOpenTabs } = useDocumentPersistence({
    tabs, activeTabId, localDraft, ready: startupTabsReady,
    tabsRef, activeTabIdRef, localDraftRef, readyRef: startupTabsReadyRef,
    cursorByPathRef,
  });

  const sessionExit = useSessionExit({
    flush: async () => {
      if (busy) throw new Error('A document operation is still running. Please retry when it finishes.');
      await flushSession(flushWysiwygDraftNow() ?? localDraftRef.current);
    },
    onLockChange: (locked) => editorInstanceRef.current?.setEditable(!locked, false),
    onError: (error) => reportOperationError(error, 'Could not save all windows before closing. Your documents are still open; please retry.'),
  });

  const isFocusInsideExplorer = () => {
    const active = document.activeElement as HTMLElement | null;
    return Boolean(active?.closest('[data-explorer-root]'));
  };

  const isFocusInsideSearch = () => {
    const active = document.activeElement as HTMLElement | null;
    return Boolean(active?.closest('[data-search-root]'));
  };

  const isFocusInsideTerminal = () => {
    const active = document.activeElement as HTMLElement | null;
    return Boolean(active?.closest('[data-terminal-panel]'));
  };

  const closeTerminalPanel = useCallback(() => {
    setIsTerminalOpen(false);
    setIsResizingTerminal(false);
    setTerminalHasFocus(false);
  }, []);

  const toggleTerminalPanel = useCallback(() => {
    setIsTerminalOpen((value) => {
      const next = !value;
      if (!next) {
        setIsResizingTerminal(false);
        setTerminalHasFocus(false);
      }
      return next;
    });
  }, []);

  const focusEditorSurface = useEffectEvent(() => {
    setTerminalHasFocus(false);
    focusActiveEditor();
  });

  const focusTerminalPanel = useEffectEvent(() => {
    setIsTerminalOpen(true);
    window.requestAnimationFrame(() => {
      terminalPanelRef.current?.focus();
    });
  });

  const applyTerminalHeight = useCallback((height: number) => {
    const nextHeight = clampTerminalHeight(height);
    setTerminalHeight(nextHeight);
    writeTerminalHeight(nextHeight);
  }, []);

  const handleTerminalResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      applyTerminalHeight(terminalHeightFromPointerY(event.clientY, window.innerHeight));
      setIsResizingTerminal(true);
    },
    [applyTerminalHeight],
  );

  useEffect(() => {
    if (!isResizingTerminal || !isTerminalOpen) return;

    const handleMove = (event: PointerEvent) => {
      applyTerminalHeight(terminalHeightFromPointerY(event.clientY, window.innerHeight));
    };

    const stopResize = () => {
      setIsResizingTerminal(false);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('pointercancel', stopResize);
    window.addEventListener('blur', stopResize);
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';

    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', stopResize);
      window.removeEventListener('pointercancel', stopResize);
      window.removeEventListener('blur', stopResize);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };
  }, [applyTerminalHeight, isResizingTerminal, isTerminalOpen]);

  const handleOpenOutlinePanel = useEffectEvent(() => {
    applySidebarPanelState('outline', 'toggle');
  });

  const handleToggleSearchPanel = useEffectEvent(() => {
    applySidebarPanelState('search', 'toggle');
    setSearchFocusToken((value) => value + 1);
  });

  const handleOpenAiPanel = useEffectEvent(() => {
    if (currentMode !== 'Wysiwyg') {
      announceShell('AI Feature is available in WYSIWYG mode only');
      return;
    }
    applySidebarPanelState('ai', 'toggle');
  });

  const handleFocusSearchPanel = useEffectEvent(() => {
    applySidebarPanelState('search', 'show');
    setSearchFocusToken((value) => value + 1);
  });

  const resetWorkspaceSearch = () => {
    searchRequests.begin();
    setSearchResults([]);
    setSearchError(null);
    setSearchHasRun(false);
    setSearchBusy(false);
  };

  const handleSearchQueryChange = (value: string) => {
    setSearchQuery(value);
    if (value.trim().length === 0) {
      resetWorkspaceSearch();
    }
  };

  const handleSearchOptionsChange = (next: FindReplaceOptions) => {
    setSearchOptions(next);
  };

  const handleRunWorkspaceSearch = useEffectEvent(async () => {
    const trimmed = searchQuery.trim();
    if (trimmed.length === 0) {
      resetWorkspaceSearch();
      return;
    }

    const requestId = searchRequests.begin();
    setSearchBusy(true);
    setSearchError(null);

    try {
      const paths = buildWorkspaceSearchPaths({
        workspaceDocuments: snapshot.workspaceDocuments,
        tabs,
      });
      const result = await searchWorkspace(searchQuery, searchOptions, paths);
      if (searchRequests.isStale(requestId)) return;
      setSearchResults(result.files);
      setSearchHasRun(true);
    } catch (error) {
      if (searchRequests.isStale(requestId)) return;
      const message = error instanceof Error ? error.message : String(error);
      setSearchError(message || 'Search failed');
      setSearchResults([]);
      setSearchHasRun(true);
    } finally {
      if (searchRequests.isCurrent(requestId)) {
        setSearchBusy(false);
      }
    }
  });

  // Debounced auto-search: re-run the workspace search ~200 ms after the user
  // stops typing or changes search options, mirroring VS Code's incremental
  // Find-in-Files behaviour so the user does not have to press Enter.
  useEffect(() => {
    if (searchQuery.trim().length === 0) {
      return;
    }
    const handle = window.setTimeout(() => {
      void handleRunWorkspaceSearch();
    }, 200);
    return () => {
      window.clearTimeout(handle);
    };
  }, [searchQuery, searchOptions]);

  // Keep the results fresh while the user edits the active document: matches
  // edited away drop out of the list immediately (and new ones appear)
  // instead of lingering until the next full search.
  useEffect(() => {
    if (!isSidebarOpen || sidebarPanel !== 'search' || !searchHasRun) return;
    const path = snapshot.activeDocumentPath;
    if (!path) return;
    setSearchResults((prev) =>
      refreshSearchResultsForDocument(
        prev,
        path,
        debouncedLocalDraft,
        searchQuery,
        searchOptions,
      ) ?? prev,
    );
  }, [debouncedLocalDraft]);

  const handleSelectSearchMatch = useEffectEvent(
    async (file: SearchResultFile, match: SearchResultMatch | undefined) => {
      const targetMatch = match ?? file.matches[0];
      const opened = await openKnownDocumentPath(file.path, openWorkspaceDocument);
      if (!opened) return;
      if (targetMatch) {
        const offset = targetMatch.absoluteOffset;
        const end = offset + (targetMatch.matchEnd - targetMatch.matchStart);
        window.setTimeout(() => {
          // WYSIWYG has no CodeMirror view — map the source offsets onto
          // ProseMirror positions and reuse the find-match jump (selection +
          // scroll + focus). Without this, picking a workspace search result
          // in WYSIWYG mode silently did nothing.
          if (currentMode === 'Wysiwyg') {
            const ed = editorInstanceRef.current;
            const wysiwygFrom = wysiwygPositionAtMarkdownOffset(ed, offset);
            if (ed && wysiwygFrom !== null) {
              const wysiwygTo = wysiwygPositionAtMarkdownOffset(ed, end) ?? wysiwygFrom;
              selectWysiwygFindMatch(ed, {
                start: offset,
                end,
                text: '',
                regex: false,
                captures: [],
                groups: null,
                wysiwygFrom,
                wysiwygTo,
              });
            }
            return;
          }
          focusSourceSelection(offset, end, { centerIfOffscreen: true });
        }, 16);
      }
    },
  );

  const handleSelectOutlineItem = useEffectEvent((item: OutlineItem) => {
    const outlineTarget = resolveOutlineNavigationTarget(localDraft, item);

    if (currentMode === 'Wysiwyg') {
      const matches = findWysiwygTextMatches(editor, outlineTarget.titleText, {
        caseSensitive: true,
        wholeWord: false,
        regex: false,
      }).matches.filter(isWysiwygFindMatch);
      const match = resolveOutlineMatchByOccurrence(
        matches,
        outlineTarget.titleOccurrenceIndex,
      );

      if (match && editor) {
        const didSelect = editor.commands?.setTextSelection?.({
          from: match.wysiwygFrom,
          to: match.wysiwygFrom,
        });
        if (didSelect !== false) {
          editor.view?.focus?.();
        }
        // First make sure the caret is in view (also focuses the editor view).
        editor.view.dispatch(editor.state.tr.scrollIntoView());
        // Then align the heading flush with the top of the WYSIWYG surface so
        // the reader's eye lands on the section title without having to scan
        // further down the pane. coordsAtPos can throw briefly during layout
        // — silently skip in that case (the default scrollIntoView above is
        // already in effect as a fallback).
        const pane = document.querySelector<HTMLElement>(
          '[data-testid="editor-surface-wysiwyg"]',
        );
        if (pane && editor.view) {
          try {
            const coords = editor.view.coordsAtPos(match.wysiwygFrom);
            const paneRect = pane.getBoundingClientRect();
            const delta = coords.top - paneRect.top;
            if (Number.isFinite(delta) && Math.abs(delta) > 0.5) {
              pane.scrollTop = Math.max(0, pane.scrollTop + delta);
            }
          } catch {
            // posAtCoords/coordsAtPos may throw during layout — fall back.
          }
        }
      }
      return;
    }

    focusSourceSelection(outlineTarget.sourceOffset, outlineTarget.sourceOffset, {
      alignTop: true,
    });
  });

  const handleSplitSourceScroll = (event: ReactUIEvent<HTMLDivElement>) => {
    syncScrollPosition(event.currentTarget, splitPreviewScrollRef.current);
  };

  const handleSplitPreviewScroll = (event: ReactUIEvent<HTMLDivElement>) => {
    syncScrollPosition(
      event.currentTarget,
      sourceEditorViewRef.current?.scrollDOM ?? splitSourceScrollRef.current,
    );
  };

  const handleSourceEditorViewportChange = useStableEvent((scrollElement: HTMLElement) => {
    if (currentMode !== 'SplitView') return;
    syncScrollPosition(scrollElement, splitPreviewScrollRef.current);
  });

  const handleSourceEditorTypewriterChange = useStableEvent((view: EditorView) => {
    if (!settings.typewriterModeEnabled) return;
    window.requestAnimationFrame(() => centerSourceEditorLine(view));
  });

  // Stable callbacks for the CodeMirror host and its memoised extensions.
  // Inline arrows or useEffectEvent functions get new identities on every
  // parent render, defeating the memoised source editor host and forcing
  // CodeMirror to reconfigure on every cursor tick (the visible "text style
  // flicker") and to report statistics after every App commit.
  const handleSourceEditorChange = useStableEvent((value: string) => {
    if (sessionExit.lockedRef.current) return;
    localDraftRef.current = value;
    setLocalDraft(value);
  });
  const handleSourceEditorStatistics = useStableEvent((stats: unknown) => {
    setCursorPosition((current) => {
      const next = nextCursorPositionFromStatistics(
        current,
        stats as Parameters<typeof nextCursorPositionFromStatistics>[1],
      );
      if (next !== current) {
        // Mirror the caret to cursorByPath so the active tab's source-mode
        // caret survives across launches. WYSIWYG mirrors via the selection
        // handler below.
        const activeTab = tabsRef.current.find((tab) => tab.id === activeTabIdRef.current);
        recordCursorForPath(activeTab?.path ?? null, next);
      }
      return next;
    });
  });
  const [sourceEditorViewToken, setSourceEditorViewToken] = useState(0);
  const handleSourceEditorCreate = useStableEvent((view: EditorView) => {
    sourceEditorViewRef.current = view;
    // Notify the startup-restore effect that the CodeMirror view is now
    // alive; refs don't trigger renders so we bump a state counter.
    setSourceEditorViewToken((value) => value + 1);
  });

  // Clicks landing on the empty padding around the WYSIWYG editor (below the
  // last block, or in the left/right gutters) normally fall through with no
  // visible action because the click never reaches ProseMirror's contentDOM.
  // Translate the coordinates to the nearest document position so the caret
  // lands where the user expected — matching VS Code / IDE conventions.
  const handleWysiwygSurfaceMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!editor) return;
    if (currentMode !== 'Wysiwyg' && currentMode !== 'SplitView') return;
    const target = event.target as Node | null;
    if (!target) return;
    const contentDom = editor.view.dom;
    // Click hit the ProseMirror content — let the editor's own handler run.
    if (contentDom.contains(target)) return;
    event.preventDefault();
    const coords = { left: event.clientX, top: event.clientY };
    let pos: number | null = null;
    try {
      const hit = editor.view.posAtCoords(coords);
      if (hit) pos = hit.pos;
    } catch {
      // posAtCoords can throw if the view hasn't laid out yet; fall through
      // to the document-end fallback below.
    }
    if (pos === null) {
      editor.chain().focus('end').run();
      return;
    }
    editor.chain().focus().setTextSelection(pos).run();
  };

  // Mirrors handleWysiwygSurfaceMouseDown for the CodeMirror source surface:
  // clicking the wrapper's padding zone should move the caret to the closest
  // text position, not silently do nothing.
  const handleSourceSurfaceMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    const action = resolveSourceSurfaceMouseDown({
      currentMode,
      view: sourceEditorViewRef.current,
      target: event.target as Node | null,
      clientX: event.clientX,
      clientY: event.clientY,
    });
    if (action.kind === 'ignore') return;

    event.preventDefault();
    focusSourceSelection(action.position);
  };

  const handleSplitPreviewClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (currentMode !== 'SplitView') return;

    // Clicks on rendered links open the target — markdown files in this
    // editor, everything else in the OS default handler. Plain text in the
    // preview still focuses the corresponding source line via the rest of
    // this handler.
    const href = findClickedAnchorHref(event.target, event.currentTarget);
    if (href) {
      event.preventDefault();
      void openEditorMarkdownLink(href, {
        openInNewTab: event.metaKey || event.ctrlKey,
      });
      return;
    }

    if (!(event.target instanceof Element)) return;
    const sourceLineElement = event.target.closest<HTMLElement>('[data-source-line]');
    if (!sourceLineElement || !event.currentTarget.contains(sourceLineElement)) return;

    const sourceLine = readSourceNumber(sourceLineElement, 'sourceLine');
    if (sourceLine === null) return;

    const lineStart = getSourceOffsetForLine(sourceLine);
    const renderedTextLength = sourceLineElement.textContent?.length ?? 0;
    const renderedOffset =
      getRenderedTextOffset(sourceLineElement, event.clientX, event.clientY) ??
      estimateRenderedTextOffset(sourceLineElement, event, renderedTextLength);
    const selectionOffset = resolveSourcePreviewSelectionOffset({
      source: localDraft,
      lineStart,
      sourceOffset: readSourceNumber(sourceLineElement, 'sourceOffset'),
      sourceEndOffset: readSourceNumber(sourceLineElement, 'sourceEndOffset'),
      renderedText: sourceLineElement.textContent ?? '',
      renderedOffset,
    });

    focusSourceSelection(selectionOffset);
  };

  const handleSidebarResizeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isSidebarOpen) return;
    event.preventDefault();
    setIsResizingSidebar(true);
  };

  const handleSidebarResetWidth = () => {
    if (!isSidebarOpen) return;
    setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
  };

  const handleSidebarResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!isSidebarOpen) return;
    const nextWidth = nextSidebarWidthFromKey(sidebarWidth, event.key);
    if (nextWidth === null) return;
    event.preventDefault();
    setSidebarWidth((current) => nextSidebarWidthFromKey(current, event.key) ?? current);
  };

  useEffect(() => {
    if (!isResizingSidebar) return;

    const handleMove = (event: PointerEvent) => {
      setSidebarWidth(sidebarWidthFromPointerX(event.clientX));
    };

    const handleUp = () => {
      setIsResizingSidebar(false);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };
  }, [isResizingSidebar]);

  useEffect(() => {
    if (isResizingSidebar) return;
    writeSidebarWidth(sidebarWidth);
  }, [isResizingSidebar, sidebarWidth]);

  const currentMode = snapshot.mode;

  useEffect(() => {
    void applyDeveloperMode(settings.developerMode);
  }, [settings.developerMode]);

  // Leaving WYSIWYG hides the AI Feature panel: source editing has no AI surface.
  useEffect(() => {
    if (currentMode === 'Wysiwyg') return;
    setSidebarPanel((panel) => (panel === 'ai' ? 'files' : panel));
  }, [currentMode]);

  // Keep the active document path mirrored in a ref so handlers captured
  // inside stable editorProps closures can resolve relative markdown links.
  useEffect(() => {
    activeDocumentPathRef.current = snapshot.activeDocumentPath;
    // Record the visit trail. Skip untitled buffers (no path), and the one
    // change caused by a tab switch / back-forward navigation (which set
    // historySkipPathRef to the exact target path).
    const path = snapshot.activeDocumentPath;
    if (!path) return;
    if (historySkipPathRef.current === path) {
      historySkipPathRef.current = null;
      return;
    }
    applyNavHistory(visitHistory.recordNavigation(navHistoryRef.current, path));
  }, [snapshot.activeDocumentPath]);

  useEffect(() => {
    if (!activeDocumentOpen) {
      lastAnnouncedModeRef.current = currentMode;
      return;
    }

    if (lastAnnouncedModeRef.current === null) {
      lastAnnouncedModeRef.current = currentMode;
      return;
    }

    if (lastAnnouncedModeRef.current !== currentMode) {
      lastAnnouncedModeRef.current = currentMode;
      announceShell(`Mode: ${formatEditorMode(currentMode)}`);
    }
  }, [activeDocumentOpen, currentMode]);

  // Stable refs so memoized editorProps / onUpdate callbacks can always read
  // the latest reactive state without forcing Tiptap to setOptions on every
  // render. The reason these matter: useEditor calls editor.setOptions when
  // any option reference (extensions / editorProps / content) differs across
  // renders, and setOptions ultimately calls view.updateState — which during
  // an active CJK IME composition rebuilds the docView and tears down the
  // in-flight IME, splitting Korean syllables across blocks.
  useEffect(() => {
    currentModeRef.current = currentMode;
  }, [currentMode]);
  // Most recent markdown source location (line + column) the WYSIWYG cursor
  // was sitting on. Updated on every Tiptap selection update so mode switches
  // (Option+1/2/3) can hand the caret to the new editor at the equivalent
  // logical position.
  const wysiwygCursorLocationRef = useRef<SourceCursorLocation>({ line: 1, column: 1 });
  // Same idea as `wysiwygCursorLocationRef` but stores the markdown character
  // offset directly. The mode-switch handoff prefers this over reading
  // `editor.state.selection.head` live, because the live read can race with
  // intermediate transactions (display:none → blur, debounced flushes, the
  // localDraft sync effect) that briefly reset ProseMirror selection to 0.
  // The cached value is always the offset Tiptap reported the last time the
  // user actually moved the caret, which is what the user wants preserved.
  const wysiwygCursorOffsetRef = useRef<number>(0);
  // Scroll container the minimap should mirror. Picked from the active editor
  // pane on every mode/lifecycle change.
  const [minimapScrollEl, setMinimapScrollEl] = useState<HTMLElement | null>(null);
  // Tracks the mode the previous render saw so the mode-change effect can
  // tell which editor "owned" the cursor at the moment of the switch.
  const previousModeForCursorRef = useRef<EditorMode>(currentMode);
  const typewriterModeEnabledRef = useRef(settings.typewriterModeEnabled);
  useEffect(() => {
    typewriterModeEnabledRef.current = settings.typewriterModeEnabled;
  }, [settings.typewriterModeEnabled]);

  const wysiwygExtensions = useMemo(
    () => [
      ...FootnoteExtensions,
      FrontMatterExtension,
      StarterKit.configure({
        heading: false,
        // Links only from explicit markdown / commands — never autolinked
        // from bare dotted words. See wysiwygLinkOptions.ts for the why.
        link: WYSIWYG_LINK_OPTIONS,
        // TrailingNode keeps an empty paragraph at the end of the document
        // whenever the last block is something the caret can't comfortably
        // sit "after" (codeBlock, blockquote, table, heading, etc.). Pressing
        // ArrowDown out of one of those blocks lands here, matching the
        // "always a body line at the bottom" VS Code / Notion convention.
        // The extension's invariant guarantees exactly one trailing block,
        // so we never accumulate multiple empty paragraphs at the end.
        // Save-time normalization (`normalizeFinalNewline`) then collapses
        // the serialized markdown to a single trailing \n on disk.
        // The default CodeBlock is replaced by CodeBlockLowlight below so the
        // editor gains syntax highlighting + a per-block language picker.
        codeBlock: false,
      }),
      MarkdownerHeading,
      createCodeBlockExtension(),
      createMarkdownImageExtension(() => activeDocumentPathRef.current),
      // MarkdownTable = stock Table + non-corrupting markdown round-trip
      // ('|' escaped in cells, multi-block cells joined with <br> instead of
      // a literal U+001F byte, no phantom header row on headerless tables).
      MarkdownTable.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      PreventTableHoverSelection,
      // Deterministic Up/Down navigation between table rows (same column).
      // prosemirror-tables leaves vertical movement to the browser, which
      // WebKit gets wrong (Down jumps to the cell on the right). Must sit
      // before StarterKit-derived handlers so its ArrowUp/Down win inside a
      // table; outside a table it returns false and the defaults run.
      TableArrowNavigation,
      TaskList,
      TaskItem.configure({ nested: true }),
      // Recognise literal `[text](url)` as the user types — Tiptap's built-in
      // link extension only autolinks bare URLs and handles paste rules, not
      // the markdown bracket-paren syntax.
      MarkdownLinkInputRule,
      WysiwygFindHighlight,
      WysiwygSkillHighlight,
      // ⌘⇧K deletes the current block, matching the Source editor and Zed.
      DeleteLineShortcut,
      // TipTap's Italic matches ⌘⇧I (Mod-I); leave the AI shortcut to the
      // window listener so it opens the prompt instead.
      ShellShortcutPassthrough.configure({
        matches: (event) => matchesBinding(event, aiSelectionBindingRef.current),
      }),
      Markdown.configure({ markedOptions: GFM_MARKED_OPTIONS }),
    ],
    [],
  );

  const wysiwygEditorProps = useMemo(
    () => ({
      attributes: {
        class: `editor-surface tiptap-surface ${MARKDOWN_CONTENT_SCOPE_CLASS}`,
        // Suppress macOS WebKit's native text correction / word-suggestion
        // popovers on the contenteditable surface. ProseMirror sets none of
        // these by default (unlike CodeMirror, which already does), so the
        // system spellcheck + predictive-text overlays would otherwise fire
        // mid-typing. Same attribute set CodeMirror uses for the source pane.
        spellcheck: 'false',
        autocorrect: 'off',
        autocapitalize: 'off',
        writingsuggestions: 'false',
      },
      // Link clicks are handled by a capture-phase listener on the editor DOM
      // (see the attachMarkdownLinkClickInterceptor effect) rather than
      // ProseMirror's handleClick: the latter derives its click from `mouseup`
      // and can't reliably cancel WebKit's native anchor navigation in the
      // Tauri webview.
      handleKeyDown: (view: any, event: KeyboardEvent) => {
        // CJK IME guard: ProseMirror's readDOMChange synthesises an Enter
        // keypress via `view.someProp("handleKeyDown", f => f(view, keyEvent(13,
        // "Enter")))` whenever a composition flush sees block-level DOM nodes
        // it didn't dispatch. WebKit Korean IME injects an empty <p> after
        // the heading between syllables and copies the previous syllable into
        // it, which trips that heuristic and would split `# 안녕하세요` into
        // a heading + paragraph. The synthetic event is built via
        // `document.createEvent("Event")` — it is NOT a KeyboardEvent — so
        // `event instanceof KeyboardEvent` reliably distinguishes it from a
        // real Enter press regardless of how Tauri reports `isTrusted`.
        if (shouldSuppressSyntheticImeEnter(event, {
          isComposing: isWysiwygComposingRef.current,
          viewComposing: (view as { composing?: boolean }).composing,
          lastCompositionEndAt: lastWysiwygCompositionEndAtRef.current,
        })) {
          return true;
        }
        const mentionRange = isEligibleLocalAgentMentionKey(view, event);
        if (mentionRange) {
          event.preventDefault();
          // The first @ was ordinary input. Consume it before capturing the
          // destination so neither trigger character leaks into the document.
          view.dispatch(view.state.tr.insertText('', mentionRange.from, mentionRange.to));
          openLocalAgentComposerRef.current({
            from: mentionRange.from,
            to: mentionRange.from,
          });
          return true;
        }
        // ArrowUp at the very first cursor position of a code_block parks the
        // focus on the language selector instead of stepping straight past it.
        // ArrowDown when the selector itself isn't focused is left to the
        // browser — the selector lives outside ProseMirror's editable region.
        if (focusCodeBlockLanguageSelectorOnArrowUp(view, event)) {
          return true;
        }
        // Cmd+/ (Ctrl+/) — open the Turn-into menu: reformat the caret's line
        // (or every block in the selection) to the chosen block type. The
        // "type / at block start" insert flow stays as-is; tables, images,
        // and dividers can't be reformatted, so the menu refuses to open on
        // them (enforced by the SlashCommandMenu subscriber).
        if (
          (event.metaKey || event.ctrlKey) &&
          !event.altKey &&
          !event.shiftKey &&
          event.key === '/'
        ) {
          event.preventDefault();
          publishEditorEvent('slash:open-at-cursor', { mode: 'convert' });
          return true;
        }
        // Cmd+K (Ctrl+K on Win/Linux) opens the explicit link form. Capturing
        // the current selection is read-only; Apply owns the only mutation.
        if (
          (event.metaKey || event.ctrlKey) &&
          !event.altKey &&
          !event.shiftKey &&
          (event.key === 'k' || event.key === 'K')
        ) {
          const ed = editorInstanceRef.current;
          if (ed) {
            event.preventDefault();
            publishEditorEvent('link:edit-request', {
              selectionRange: {
                from: ed.state.selection.from,
                to: ed.state.selection.to,
              },
            });
            return true;
          }
        }
        if (
          event.key !== 'PageUp' &&
          event.key !== 'PageDown' &&
          event.key !== 'Home' &&
          event.key !== 'End'
        ) return false;
        if (event.ctrlKey || event.metaKey || event.altKey) return false;
        const handled = event.key === 'Home' || event.key === 'End'
          ? moveLineBoundaryInProseMirror(
              view,
              event.key === 'Home' ? 'start' : 'end',
              event.shiftKey,
            )
          : movePageInProseMirror(
              view,
              event.key === 'PageDown' ? 1 : -1,
              event.shiftKey,
            );
        if (handled) {
          event.preventDefault();
          return true;
        }
        return false;
      },
      handleTextInput: (view: any, from: number, to: number, text: string) => {
        // CJK IME duplicate-syllable guard. See wysiwygKeyboard tests for the
        // exact shape and false-positive constraints.
        const suppressed = shouldSuppressDuplicateImeTextInput({
          from,
          to,
          text,
          isComposing: isWysiwygComposingRef.current,
          lastCompositionEndAt: lastWysiwygCompositionEndAtRef.current,
          compositionData: activeWysiwygCompositionDataRef.current,
          lastCompositionData: lastWysiwygCompositionDataRef.current,
          textBetween: view.state.doc.textBetween.bind(view.state.doc),
        });
        imeLog('handleTextInput', view, {
          from,
          to,
          text,
          suppressed,
          inTable: view.state?.selection?.$from?.node
            ? view.state.selection.$from.parent.type.name
            : undefined,
        });
        if (suppressed) {
          return true;
        }
        return false;
      },
      handlePaste: (view: any, event: ClipboardEvent) =>
        handleWysiwygPlainTextPaste(
          view,
          event,
          editorInstanceRef.current,
          // Cmd/Ctrl+Shift+V → paste verbatim, bypassing markdown rendering.
          isPlainTextPasteRequest(view),
        ),
      // Copy/cut put markdown source on the clipboard's text/plain flavor
      // (the text/html flavor keeps the rich content for rich-text targets).
      clipboardTextSerializer: (slice: any) =>
        serializeWysiwygSliceToMarkdown(slice, editorInstanceRef.current),
      handleDOMEvents: {
        beforeinput: (_view: any, event: Event) => {
          const inputEvent = event as InputEvent;
          if (
            inputEvent.isComposing ||
            inputEvent.inputType === 'insertCompositionText' ||
            (_view as { composing?: boolean }).composing
          ) {
            isWysiwygComposingRef.current = true;
          }
          return false;
        },
        // DOM-level keydown sees every physical keypress, including the
        // Enter that WebKit routes straight into the IME during composition
        // (which never reaches ProseMirror's keymap). When that Enter lands
        // mid-composition we record the intent so `compositionend` can
        // replay it as a genuine newline.
        keydown: (view: any, event: Event) => {
          const ke = event as KeyboardEvent;
          const composingNow =
            ke.isComposing ||
            (view as { composing?: boolean }).composing ||
            isWysiwygComposingRef.current;
          if (ke.key === 'Enter') {
            imeLog('keydown Enter', view, {
              isComposing: ke.isComposing,
              viewComposing: (view as { composing?: boolean }).composing,
              refComposing: isWysiwygComposingRef.current,
              isTrusted: ke.isTrusted,
            });
          }
          if (
            ke.key === 'Enter' &&
            !ke.shiftKey &&
            !ke.metaKey &&
            !ke.ctrlKey &&
            !ke.altKey &&
            composingNow
          ) {
            pendingEnterAfterCompositionRef.current = true;
          }
          // A deliberate caret move ends the CJK syllable burst: the
          // carry-forward repair must not yank the caret back to where the
          // previous syllable ended after the user navigated away on purpose.
          // (The 600ms wall clock alone can't tell fast navigation from the
          // reversal cascade.) Composition-time arrows are left alone — they
          // belong to the IME.
          if (
            !composingNow &&
            (ke.key === 'ArrowLeft' ||
              ke.key === 'ArrowRight' ||
              ke.key === 'ArrowUp' ||
              ke.key === 'ArrowDown' ||
              ke.key === 'Home' ||
              ke.key === 'End' ||
              ke.key === 'PageUp' ||
              ke.key === 'PageDown')
          ) {
            tableCompositionExpectedEndRef.current = null;
            lastWysiwygCompositionEndAtRef.current = 0;
          }
          return false;
        },
        mousedown: () => {
          // Clicking is the clearest "burst over" signal — same rationale as
          // the navigation keys above.
          tableCompositionExpectedEndRef.current = null;
          lastWysiwygCompositionEndAtRef.current = 0;
          return false;
        },
        compositionstart: (view: any) => {
          isWysiwygComposingRef.current = true;
          activeWysiwygCompositionDataRef.current = '';
          imeLog('compositionstart', view);
          // Primary WebKit reversal repair: before this syllable composes, if
          // the caret was reset back to the cell start after the previous
          // syllable, move it forward to where that syllable ended. No-op
          // outside a cell and whenever the caret is already in place (Chrome).
          const inCell = selectionInsideTableCell(view.state);
          // Only carry forward across a rapid syllable burst (the reversal
          // cascade fires within tens of ms). A deliberate click-then-type is
          // far slower, so this guards against repositioning the caret when the
          // user intentionally moved it backward in a cell.
          const continuousBurst =
            Date.now() - lastWysiwygCompositionEndAtRef.current < CARRY_FORWARD_WINDOW_MS;
          if (inCell && continuousBurst) {
            const carry = computeTableCaretCarryForward({
              expectedEnd: tableCompositionExpectedEndRef.current,
              currentCaret: view.state.selection.from,
              docSize: view.state.doc.content.size,
              insideTableCell: true,
            });
            if (carry !== null) {
              const ed = editorInstanceRef.current;
              ed?.chain().setTextSelection(carry).run();
              imeLog('cell caret carry-forward', ed?.view ?? view, {
                to: carry,
              });
            }
          }
          tableCompositionExpectedEndRef.current = null;
          // Record where this composition begins (after any carry-forward),
          // but only inside a table cell (the only place the reversal occurs).
          tableCompositionAnchorRef.current = inCell
            ? editorInstanceRef.current?.state.selection.from ?? view.state.selection.from
            : null;
          if (wysiwygCompositionFlushTimerRef.current !== null) {
            window.clearTimeout(wysiwygCompositionFlushTimerRef.current);
            wysiwygCompositionFlushTimerRef.current = null;
          }
          return false;
        },
        compositionupdate: (view: any, event: Event) => {
          // `compositionupdate` fires before the DOM mutation, so by the time
          // readDOMChange calls handleTextInput this ref already holds the
          // text the composition is about to insert.
          activeWysiwygCompositionDataRef.current = (event as CompositionEvent).data ?? '';
          imeLog('compositionupdate', view, { data: (event as CompositionEvent).data });
          return false;
        },
        compositionend: (_view: any, event: Event) => {
          isWysiwygComposingRef.current = false;
          activeWysiwygCompositionDataRef.current = null;
          lastWysiwygCompositionEndAtRef.current = Date.now();
          lastWysiwygCompositionDataRef.current =
            (event as CompositionEvent).data ?? '';
          imeLog('compositionend', _view, {
            data: (event as CompositionEvent).data,
            pendingEnter: pendingEnterAfterCompositionRef.current,
          });
          // Replay an Enter that was swallowed by the IME mid-composition.
          //
          // Timing is the subtle part: prosemirror-view keeps
          // `view.composing === true` for ~50ms AFTER `compositionend`
          // fires (its composition-cleanup timeout). An earlier revision
          // ran this replay on a 0ms timer and bailed when
          // `view.composing` was still true — so in WebKit (where the flag
          // lingers) the replay almost always bailed and the newline was
          // lost: "한글 입력 후 엔터가 안 먹는다". We now (a) wait past that
          // window and (b) do NOT bail on `view.composing` — we already
          // know the composition ended because we're inside its handler;
          // we only re-check that we're still in WYSIWYG mode and that a
          // brand-new composition hasn't begun (tracked by our own ref,
          // which compositionstart sets synchronously).
          if (pendingEnterAfterCompositionRef.current) {
            pendingEnterAfterCompositionRef.current = false;
            const replayEpoch = wysiwygDocReplaceEpochRef.current;
            window.setTimeout(() => {
              const ed = editorInstanceRef.current;
              if (!ed || currentModeRef.current !== 'Wysiwyg') return;
              // A genuinely new composition starting cancels the replay
              // (the user kept typing rather than wanting a newline).
              if (isWysiwygComposingRef.current) return;
              // The doc was replaced (tab switch, external reload) since the
              // Enter was swallowed — the intent no longer applies.
              if (wysiwygDocReplaceEpochRef.current !== replayEpoch) return;
              ed.chain()
                .focus()
                .command(({ commands }) =>
                  // Mirror Tiptap's real Enter keymap so the replayed newline
                  // behaves identically to a non-IME Enter in every block.
                  // The base keymap (newlineInCode/createParagraphNear/
                  // liftEmptyBlock/splitBlock) does NOT know about list items —
                  // those are added by the list extensions — so without the
                  // splitListItem steps a replayed Enter inside a list split the
                  // paragraph wrongly instead of making a new item / exiting an
                  // empty one. On an empty item splitListItem fails and
                  // liftEmptyBlock lifts it out (double-Enter exits the list);
                  // the same liftEmptyBlock handles exiting an empty blockquote
                  // line.
                  commands.first([
                    () => commands.splitListItem('taskItem'),
                    () => commands.splitListItem('listItem'),
                    () => commands.newlineInCode(),
                    () => commands.createParagraphNear(),
                    () => commands.liftEmptyBlock(),
                    () => commands.splitBlock(),
                  ]),
                )
                .run();
            }, 80);
          }
          // Table-cell caret-jump correction. WebKit can reset the caret to
          // the cell start after committing the first syllable in a
          // previously-empty cell, so the next syllable lands in front of it
          // ("안녕하세요" → "녕하세요안"). We recorded the composition anchor
          // at compositionstart; if the caret has jumped to BEFORE
          // anchor + committed-length, push it back to where it belongs. We
          // act only when the jump actually happened (otherwise it's a no-op,
          // no jank) and only inside a table cell (paragraphs are untouched).
          // Deferred past ProseMirror's ~50ms composition-cleanup window so
          // our correction isn't overwritten when the view finalises.
          const anchor = tableCompositionAnchorRef.current;
          const committed = (event as CompositionEvent).data ?? '';
          tableCompositionAnchorRef.current = null;
          if (anchor !== null && committed.length > 0) {
            // Hand the expected end position to the next syllable's
            // compositionstart, which is where the reversal is actually
            // repaired (view.composing lingers here, blocking the timer below).
            tableCompositionExpectedEndRef.current = anchor + committed.length;
            const correctionEpoch = wysiwygDocReplaceEpochRef.current;
            window.setTimeout(() => {
              const ed = editorInstanceRef.current;
              if (!ed || currentModeRef.current !== 'Wysiwyg') return;
              if (isWysiwygComposingRef.current || ed.view?.composing) return;
              // `anchor` is an absolute position in the doc as it existed at
              // compositionstart; if setContent replaced the doc since, the
              // correction would move the caret to a meaningless coordinate.
              if (wysiwygDocReplaceEpochRef.current !== correctionEpoch) return;
              const current = ed.state.selection.from;
              const target = computeTableCaretCorrection({
                anchor,
                committedLength: committed.length,
                currentCaret: current,
                docSize: ed.state.doc.content.size,
                insideTableCell: selectionInsideTableCell(ed.state),
              });
              if (target !== null) {
                ed.chain().setTextSelection(target).run();
                imeLog('cell caret corrected', ed.view, { from: current, to: target });
              }
            }, 60);
          }
          scheduleWysiwygCompositionFlush();
          return false;
        },
        compositioncancel: () => {
          isWysiwygComposingRef.current = false;
          activeWysiwygCompositionDataRef.current = null;
          pendingEnterAfterCompositionRef.current = false;
          tableCompositionAnchorRef.current = null;
          tableCompositionExpectedEndRef.current = null;
          lastWysiwygCompositionEndAtRef.current = Date.now();
          lastWysiwygCompositionDataRef.current = '';
          scheduleWysiwygCompositionFlush();
          return false;
        },
      },
    }),
    // scheduleWysiwygCompositionFlush is a stable useEffectEvent and refs are
    // stable — keep deps empty so this object identity never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const handleWysiwygUpdate = useEffectEvent(
    ({ editor: nextEditor }: { editor: TiptapEditor }) => {
      imeLog('onUpdate', nextEditor.view, {
        composing: nextEditor.view?.composing,
        refComposing: isWysiwygComposingRef.current,
      });
      if (currentModeRef.current === 'Wysiwyg') {
        if (isWysiwygComposingRef.current || nextEditor.view?.composing) {
          // Keep ProseMirror's editable DOM authoritative during CJK
          // composition. Intermediate jamo states are unstable markdown and
          // must NOT be written to lastEditorMarkdownRef — if they were, a
          // setLocalDraft queued by the prior compositionend flush would
          // later mismatch and trigger setContent, breaking the IME and
          // splitting Korean syllables across lines.
          return;
        }
        // Don't serialize on every keystroke. editor.getMarkdown() walks the
        // entire ProseMirror tree (O(N)); on 10k-line documents that turns
        // typing into a ~50ms+ stall per character. Schedule a debounced flush
        // and let sync-critical callers (save / mode switch / tab close)
        // force-flush via flushWysiwygDraftNow().
        scheduleWysiwygFlush();
      }
      if (typewriterModeEnabledRef.current && currentModeRef.current === 'Wysiwyg') {
        window.requestAnimationFrame(() => centerTiptapEditorLine(nextEditor));
      }
    },
  );

  const handleWysiwygSelectionUpdate = useEffectEvent(
    ({ editor: nextEditor }: { editor: TiptapEditor }) => {
      imeLog('onSelectionUpdate', nextEditor.view, {
        composing: nextEditor.view?.composing,
        parent: nextEditor.state.selection.$from.parent.type.name,
      });
      // Mirror the WYSIWYG selection as a markdown source location (line +
      // column) so mode switches can hand the caret to CodeMirror at the same
      // logical position.
      const location = wysiwygCursorSourceLocation(nextEditor);
      wysiwygCursorLocationRef.current = location;
      wysiwygCursorOffsetRef.current = wysiwygCursorMarkdownOffset(nextEditor);
      // Persist the caret per file path (parallels the source-mode path) so
      // the next launch restores into the same block.
      const activeTab = tabsRef.current.find((tab) => tab.id === activeTabIdRef.current);
      recordCursorForPath(activeTab?.path ?? null, location);
      if (typewriterModeEnabledRef.current && currentModeRef.current === 'Wysiwyg') {
        window.requestAnimationFrame(() => centerTiptapEditorLine(nextEditor));
      }
    },
  );

  const editor = useEditor({
    extensions: wysiwygExtensions,
    // Initial content only. Subsequent localDraft changes flow in via the
    // dedicated sync useEffect (which itself bails during composition); we do
    // NOT thread localDraft through useEditor's options because that would
    // change the option reference on every keystroke and force a setOptions
    // (and view.updateState) round-trip mid-IME.
    content: '',
    contentType: 'markdown',
    editorProps: wysiwygEditorProps,
    onUpdate: handleWysiwygUpdate,
    onSelectionUpdate: handleWysiwygSelectionUpdate,
    immediatelyRender: false,
  });

  useEffect(() => {
    editorInstanceRef.current = editor;
  }, [editor]);

  useEffect(() => {
    setWysiwygSkillHighlight(editor, {
      enabled: settings.highlightSkillTokens,
      skillNames: skillTokenNames,
    });
  }, [editor, settings.highlightSkillTokens, skillTokenNames]);

  // Inspect ordinary WYSIWYG clicks and reserve navigation for modifier-click.
  // Capture phase beats both WebKit's native anchor navigation and
  // ProseMirror's flaky handleClick.
  useEffect(() => {
    if (!editor) return;
    return attachMarkdownLinkClickInterceptor(
      editor.view.dom as HTMLElement,
      {
        onInspect: anchor => {
          try {
            const position = editor.view.posAtDOM(anchor, 0);
            publishEditorEvent('link:inspect-request', { position });
          } catch {
            // The DOM changed between click capture and position lookup.
          }
        },
        onOpen: (href, options) => {
          if (!isAllowedLinkHref(href)) return;
          void openEditorMarkdownLink(href, options);
        },
      },
    );
  }, [editor]);

  // Links followed from surfaces outside this component (the CodeMirror source
  // editor) route here via the editor event bus.
  useEffect(
    () =>
      subscribeEditorEvent('link:open', ({ href, openInNewTab }) => {
        void openEditorMarkdownLink(href, { openInNewTab });
      }),
    [],
  );

  const sourceFindResult = useMemo(
    () => findTextMatches(localDraft, findQuery, findOptions),
    [findOptions, findQuery, localDraft],
  );
  const wysiwygFindResult = useMemo(
    () =>
      currentMode === 'Wysiwyg'
        ? findWysiwygTextMatches(editor, findQuery, findOptions)
        : null,
    [currentMode, editor, findOptions, findQuery, localDraft],
  );
  const findViewState = resolveFindReplaceViewState({
    sourceResult: sourceFindResult,
    wysiwygResult: wysiwygFindResult,
    activeIndex: activeFindMatchIndex,
    activeDocumentOpen,
    currentMode,
    wysiwygEditorAvailable: Boolean(editor),
  });
  const {
    result: findResult,
    matches: findMatches,
    matchCount: findMatchCount,
    activeMatch: activeFindMatch,
    canReplace: canReplaceFindMatch,
    activeMatchNumber: activeFindMatchNumber,
  } = findViewState;

  useEffect(() => {
    if (activeFindMatchIndex >= findMatchCount) {
      setActiveFindMatchIndex(0);
    }
  }, [activeFindMatchIndex, findMatchCount]);

  // Paint every find match (translucent yellow, active match emphasized) in
  // whichever editor surface is live. The find bar keeps keyboard focus, so
  // without these decorations there is no visible cursor or highlight at all
  // — CodeMirror hides its caret while unfocused and WebKit doesn't paint an
  // unfocused contenteditable selection.
  useEffect(() => {
    const view = sourceEditorViewRef.current;
    if (!view) return;
    const open = isFindReplaceOpen && activeDocumentOpen && currentMode !== 'Wysiwyg';
    // Skip the keystroke-rate "clear" dispatches while find is closed — the
    // field is already empty.
    if (!open && view.state.field(sourceFindHighlightField, false)?.size === 0) {
      return;
    }
    view.dispatch({
      effects: setSourceFindHighlight.of(
        open
          ? {
              matches: sourceFindResult.matches.map((match) => ({
                start: match.start,
                end: match.end,
              })),
              activeIndex: activeFindMatchIndex,
            }
          : null,
      ),
    });
  }, [
    activeDocumentOpen,
    activeFindMatchIndex,
    currentMode,
    isFindReplaceOpen,
    sourceFindResult,
  ]);

  useEffect(() => {
    if (!editor) return;
    const open = isFindReplaceOpen && activeDocumentOpen && currentMode === 'Wysiwyg';
    const matches = (wysiwygFindResult?.matches ?? []).filter(isWysiwygFindMatch);
    setWysiwygFindHighlight(
      editor,
      open && matches.length > 0
        ? {
            matches: matches.map((match) => ({
              from: match.wysiwygFrom,
              to: match.wysiwygTo,
            })),
            activeIndex: activeFindMatchIndex,
          }
        : null,
    );
  }, [
    activeDocumentOpen,
    activeFindMatchIndex,
    currentMode,
    editor,
    isFindReplaceOpen,
    wysiwygFindResult,
  ]);

  useEffect(() => {
    if (!isFindReplaceOpen || !activeDocumentOpen) {
      return;
    }
    if (!activeFindMatch) {
      return;
    }

    // Keep keyboard focus on the find input so Enter keeps cycling through
    // matches instead of being swallowed by the editor (where it would insert
    // a newline that overwrites the active selection).
    if (currentMode === 'Wysiwyg') {
      if (editor && isWysiwygFindMatch(activeFindMatch)) {
        selectWysiwygFindMatch(editor, activeFindMatch, { focusEditor: false });
      }
      return;
    }

    focusSourceSelection(activeFindMatch.start, activeFindMatch.end, {
      focusEditor: false,
      centerIfOffscreen: true,
    });
  }, [
    activeDocumentOpen,
    activeFindMatch,
    currentMode,
    editor,
    isFindReplaceOpen,
  ]);

  useEffect(() => {
    if (!activeDocumentOpen) {
      setIsFindReplaceOpen(false);
    }
  }, [activeDocumentOpen]);

  const selectedTextForFind = () => {
    if (currentMode === 'Wysiwyg') {
      const selection = editor?.state.selection;
      if (!editor?.isFocused || !selection || selection.from === selection.to) {
        return null;
      }

      const from = Math.min(selection.from, selection.to);
      const to = Math.max(selection.from, selection.to);
      try {
        const selectedText = editor.state.doc.textBetween(from, to, '\n', '\n');
        if (selectedText.length > 0) {
          return selectedText;
        }
      } catch {
        // Fall back to the serialized Markdown range below.
      }

      const source = flushWysiwygDraftNow() ?? localDraftRef.current;
      const markdownFrom = wysiwygMarkdownOffsetAtPosition(editor, from);
      const markdownTo = wysiwygMarkdownOffsetAtPosition(editor, to);
      const selectedText = source.slice(
        Math.min(markdownFrom, markdownTo),
        Math.max(markdownFrom, markdownTo),
      );
      return selectedText.length > 0 ? selectedText : null;
    }

    const view = sourceEditorViewRef.current;
    if (view) {
      if (!view.hasFocus) {
        return null;
      }
      const selection = view.state.selection.main;
      const from = Math.min(selection.anchor, selection.head);
      const to = Math.max(selection.anchor, selection.head);
      if (to > from) {
        return localDraftRef.current.slice(from, to);
      }
    }

    const sourceTextarea = sourceEditorContainerRef.current?.querySelector('textarea');
    if (
      sourceTextarea instanceof HTMLTextAreaElement &&
      document.activeElement === sourceTextarea &&
      sourceTextarea.selectionEnd > sourceTextarea.selectionStart
    ) {
      return sourceTextarea.value.slice(
        sourceTextarea.selectionStart,
        sourceTextarea.selectionEnd,
      );
    }

    return null;
  };

  const openFindReplace = (replaceMode: boolean) => {
    if (!activeDocumentOpen) {
      return;
    }

    const selectedText = selectedTextForFind();
    if (selectedText !== null) {
      setFindQuery(selectedText);
      setActiveFindMatchIndex(0);
    }
    isFindReplaceOpenRef.current = true;
    setIsFindReplaceOpen(true);
    setIsFindReplaceReplaceMode(replaceMode);
    setFindFocusRequest((current) => ({
      target: replaceMode ? 'replace' : 'find',
      token: current.token + 1,
    }));
  };

  const handleFindQueryChange = (query: string) => {
    setFindQuery(query);
    setActiveFindMatchIndex(0);
  };

  const handleFindOptionsChange = (options: FindReplaceOptions) => {
    setFindOptions(options);
    setActiveFindMatchIndex(0);
  };

  const handlePreviousFindMatch = () => {
    if (findMatchCount === 0) return;
    setActiveFindMatchIndex((current) =>
      nextFindMatchIndex(current, findMatchCount, 'previous'),
    );
  };

  const handleNextFindMatch = () => {
    if (findMatchCount === 0) return;
    setActiveFindMatchIndex((current) =>
      nextFindMatchIndex(current, findMatchCount, 'next'),
    );
  };

  const handleReplaceFindMatch = () => {
    if (!canReplaceFindMatch || !activeFindMatch) {
      return;
    }

    if (currentMode === 'Wysiwyg') {
      if (editor && isWysiwygFindMatch(activeFindMatch)) {
        const didReplace = replaceWysiwygTextMatch(editor, activeFindMatch, findReplacement);
        if (didReplace && typeof editor.getMarkdown === 'function') {
          // Pair lastEditorMarkdownRef with the draft (see syncActiveDraft) —
          // a bare setLocalDraft would trigger a redundant full-doc setContent
          // that re-parses untouched content and jumps the caret.
          publishWysiwygMarkdownDraft(editor.getMarkdown());
        }
        setActiveFindMatchIndex((current) =>
          nextFindMatchIndexAfterReplace(current, findMatchCount),
        );
      }
      return;
    }

    setLocalDraft((current) => {
      const next = replaceSingleMatch(current, activeFindMatch, findReplacement);
      localDraftRef.current = next;
      return next;
    });
    setActiveFindMatchIndex((current) =>
      nextFindMatchIndexAfterReplace(current, findMatchCount),
    );
  };

  const handleReplaceAllFindMatches = () => {
    if (!canReplaceFindMatch || findMatchCount === 0) {
      return;
    }

    if (currentMode === 'Wysiwyg') {
      if (editor) {
        const wysiwygMatches = findMatches.filter(isWysiwygFindMatch);
        const didReplace = replaceWysiwygTextMatches(editor, wysiwygMatches, findReplacement);
        if (didReplace && typeof editor.getMarkdown === 'function') {
          // Same pairing rule as the single-replace path above.
          publishWysiwygMarkdownDraft(editor.getMarkdown());
        }
        setActiveFindMatchIndex(0);
      }
      return;
    }

    setLocalDraft((current) => {
      const next = replaceAllMatches(current, findMatches, findReplacement);
      localDraftRef.current = next;
      return next;
    });
    setActiveFindMatchIndex(0);
  };

  const tabViewState = useMemo(
    () => resolveDocumentTabViewState({ tabs, activeTabId, localDraft }),
    [activeTabId, localDraft, tabs],
  );
  const {
    activeTab,
    activeAiReview,
    isAiReviewTabActive,
    isExportPreviewTabActive,
    isSettingsTabActive,
    hasActiveTabEdits,
    hasAnyTabEdits,
    hasUnsavedChanges,
  } = tabViewState;

  useEffect(() => {
    if (!activeTab) {
      lastAnnouncedTabIdRef.current = null;
      return;
    }

    if (lastAnnouncedTabIdRef.current !== activeTab.id) {
      lastAnnouncedTabIdRef.current = activeTab.id;
      announceShell(`Active tab: ${activeTab.name}`);
    }
  }, [activeTab?.id, activeTab?.name]);

  const errorMessage = snapshot.lastError;
  const workspaceTreeView = useMemo(
    () =>
      resolveWorkspaceTreeViewState({
        paths: snapshot.workspaceDocuments,
        rootDir: snapshot.rootDir,
        filter: workspaceFilter,
      }),
    [snapshot.rootDir, snapshot.workspaceDocuments, workspaceFilter],
  );
  const {
    tree: workspaceTree,
    filteredTree: filteredWorkspaceTree,
    filtering: filteringWorkspace,
    signature: workspaceTreeSignature,
  } = workspaceTreeView;
  const visibleWorkspaceTreeRowCount = useMemo(
    () =>
      countVisibleWorkspaceTreeRows({
        nodes: filteredWorkspaceTree,
        collapsedFolderKeys,
        filtering: filteringWorkspace,
      }),
    [collapsedFolderKeys, filteredWorkspaceTree, filteringWorkspace],
  );
  const outlinePanelSizing = resolveOutlinePanelSizing(settings);
  const terminalWorkingDirectory = useMemo(
    () =>
      resolveTerminalWorkingDirectory({
        configuredPath: settings.terminalDefaultPath,
        startLocation: settings.terminalStartLocation,
        workspaceRoot: snapshot.rootDir,
        activeDocumentPath: snapshot.activeDocumentPath,
      }),
    [
      settings.terminalDefaultPath,
      settings.terminalStartLocation,
      snapshot.rootDir,
      snapshot.activeDocumentPath,
    ],
  );
  const searchResultRowCount = useMemo(
    () => searchResults.reduce((count, file) => count + 1 + file.matches.length, 0),
    [searchResults],
  );

  const applyExternalChangeState = (next: ExternalChangeViewState) => {
    setExternalChangeMessage(next.message);
    setShowExternalChangeActions(next.showActions);
    setExternalCompareSource(next.compareSource);
  };

  const clearExternalChangeState = () => {
    applyExternalChangeState(CLEARED_EXTERNAL_CHANGE_STATE);
  };

  const applySnapshot = (next: AppSnapshot, preserveDraft = false) => {
    if (applySessionSnapshot(next, preserveDraft)) clearExternalChangeState();
  };

  const clearActiveDocumentSurface = () => {
    preSettingsDocTabIdRef.current = null;
    externalConflictPathsRef.current.clear();
    clearSessionActiveDocument();
    startTransition(clearExternalChangeState);
  };

  const applyModeOptimistically = (mode: EditorMode) => {
    startTransition(() => {
      setSnapshot((current) => setSnapshotMode(current, mode));
    });
  };

  const reportOperationError = (error: unknown, fallback?: string) => {
    const message = getErrorMessage(error, fallback);
    startTransition(() => {
      setSnapshot((current) => setSnapshotLastError(current, message));
    });
    return message;
  };

  const handleExternalSnapshot = useEffectEvent(async (next: AppSnapshot) => {
    if (sessionExit.deferWhileLocked(() => { void handleExternalSnapshot(next); })) return;
    const token = nextEditorOpRequest();
    stashActiveTabDraft();

    // Rust reactivates a cached in-memory buffer when it opens a path, so an
    // external re-open (Finder "Open With", `markdowner file.md`, a second
    // instance) can push the stale cached bytes for a file that changed on
    // disk. Re-read a CLEAN document from disk before it reaches the editor —
    // the same guard every in-app open flow uses. A document with unsaved
    // edits (in the backend buffer or the frontend tab) keeps its draft and is
    // applied verbatim so nothing is clobbered.
    let resolved = next;
    const path = next.activeDocumentPath;
    const existingTab = path ? findDocumentTabByPath(tabsRef.current, path) : undefined;
    const frontendHasLocalEdits =
      existingTab != null &&
      isDocumentTabDirty(existingTab, {
        activeTabId: activeTabIdRef.current,
        localDraft: localDraftRef.current,
      });
    if (
      path &&
      next.activeDocumentSource !== null &&
      !next.activeDocumentDirty &&
      !frontendHasLocalEdits
    ) {
      try {
        const reloaded = await reloadActiveDocumentFromDisk({
          path,
          expectedSource: next.activeDocumentSource,
          expectedDirty: next.activeDocumentDirty,
        });
        if (isEditorOpStale(token)) return;
        resolved = { ...next, ...reloaded, mode: next.mode };
      } catch {
        // Fall back to the pushed snapshot rather than dropping the open; the
        // focus/poll refresh recovers any remaining external change.
        if (isEditorOpStale(token)) return;
      }
    }

    applySnapshot(resolved);
    if (resolved.activeDocumentSource !== null) {
      upsertActiveTabFromSnapshot(resolved);
      // `markdowner file.md` on a running instance is an explicit "open this
      // and let me type" — land the keyboard focus in the editor, matching
      // every other open path.
      focusActiveEditor();
    }
  });

  useEffect(() => {
    let cancelled = false;
    const startupToken = editorOpRequests.current();
    const startupWasSuperseded = () => isEditorOpStale(startupToken);
    let startupBackendSnapshot: AppSnapshot;
    let activationWasSuperseded = false;
    const activateRestoredDocument = async (path: string | null) => {
      if (cancelled || startupWasSuperseded()) {
        activationWasSuperseded = true;
        throw new Error('Startup document activation was superseded');
      }
      const activated = await activateStartupDocument(path, startupBackendSnapshot);
      if (!activated) {
        activationWasSuperseded = true;
        throw new Error('Startup document activation was superseded');
      }
      startupBackendSnapshot = activated;
      return activated;
    };
    const finishBackgroundRestore = async (restoredTabs: DocumentTab[]) => {
      if (cancelled) return;
      // A native open can win the backend guard before its event reaches the webview.
      if (activationWasSuperseded && !startupWasSuperseded()) {
        const current = await bootstrap();
        if (cancelled) return;
        if (!startupWasSuperseded()) await handleExternalSnapshot(current);
      }
      if (cancelled) return;
      const { mergedTabs } = mergeRestoredDocumentTabs({
        currentTabs: tabsRef.current,
        restoredTabs,
        currentActiveId: activeTabIdRef.current,
        activePath: null,
      });
      startTransition(() => {
        setTabs(mergedTabs);
        setStartupTabsReady(true);
      });
    };

    void loadSkillTokenNames().then((names) => {
      if (!cancelled) {
        setSkillTokenNames(new Set(names));
      }
    });

    loadSettings()
      .then(async (loadedSettings) => {
        if (cancelled) {
          return;
        }

        startTransition(() => {
          setSettings(loadedSettings);
          setSettingsLoaded(true);
        });

        let next = await bootstrap();
        startupBackendSnapshot = next;
        if (cancelled) {
          return;
        }

        if (loadedSettings.themeFollowSystem && next.theme.kind !== 'CustomCss') {
          const osKind = resolveOsTheme();
          if (next.theme.kind !== osKind) {
            try {
              const synced = await setTheme(osKind);
              if (!cancelled) {
                next = synced;
              }
            } catch (error) {
              reportOperationError(error, 'Could not follow the system theme');
            }
          }
        }

        if (
          next.activeDocumentSource !== null &&
          loadedSettings.defaultMode !== DEFAULT_SETTINGS.defaultMode &&
          next.mode !== loadedSettings.defaultMode
        ) {
          try {
            next = await setMode(loadedSettings.defaultMode);
          } catch (error) {
            reportOperationError(error, 'Could not apply the default startup mode');
          }
          if (cancelled) {
            return;
          }
        }

        startupBackendSnapshot = next;
        if (shouldCreateInitialDocument) {
          let freshDocument: AppSnapshot;
          try {
            freshDocument = await activateRestoredDocument(null);
          } catch (error) {
            if (!activationWasSuperseded) throw error;
            await finishBackgroundRestore([]);
            return;
          }
          if (cancelled) {
            return;
          }
          if (startupWasSuperseded()) {
            await finishBackgroundRestore([]);
            return;
          }
          applySnapshot(freshDocument);
          upsertActiveTabFromSnapshot(freshDocument, {
            markStartupTabsReady: true,
            preserveSettingsActive: true,
          });
          return;
        }

        if (next.activeDocumentSource !== null) {
          // Hydrate the persisted caret map and arm the startup focus + caret
          // directive BEFORE the snapshot commit. Arming after applySnapshot
          // (as this path used to) meant the startup-restore effect had
          // already run for the rendered snapshot and never consumed the
          // directive — a CLI-opened file (which short-circuits the
          // persisted-tabs branch below) ended up with focus outside the
          // editor. The extra load_open_tabs round-trip before first paint is
          // milliseconds; failure is non-fatal.
          const startupCursorState = await loadStartupCursorRestoreState({
            load: loadOpenTabs,
            activePath: next.activeDocumentPath,
            shouldAbort: () => cancelled,
          });
          if (startupCursorState.kind === 'aborted') return;
          if (startupCursorState.kind === 'ready') {
            cursorByPathRef.current = startupCursorState.cursorPositions;
            if (startupCursorState.restoreTarget) {
              startupRestoreRef.current = startupCursorState.restoreTarget;
            }
          }
          // No remembered caret still deserves startup focus at the doc start.
          if (!startupRestoreRef.current && next.activeDocumentPath) {
            startupRestoreRef.current = { path: next.activeDocumentPath, location: null };
          }
          const draftBackups = await loadDraftBackups();
          const recovered = await recoverBackupDocuments([], draftBackups.filter(
            (entry) => entry.path !== next.activeDocumentPath,
          ));
          if (cancelled) return;
          if (startupWasSuperseded()) {
            const startupTabs = applyDraftBackupsToRestoredTabs({
              tabs: [createDocumentTab({
                id: generateDocumentTabId(), path: next.activeDocumentPath,
                name: next.activeDocumentName, source: next.activeDocumentSource,
              }), ...recovered],
              entries: draftBackups,
              createTabId: generateDocumentTabId,
            }).tabs;
            await finishBackgroundRestore(startupTabs);
            return;
          }
          applySnapshot(next);
          upsertActiveTabFromSnapshot(next, {
            markStartupTabsReady: false,
            preserveSettingsActive: true,
          });
          const { mergedTabs } = mergeRestoredDocumentTabs({
            currentTabs: tabsRef.current,
            restoredTabs: recovered,
            currentActiveId: activeTabIdRef.current,
            activePath: next.activeDocumentPath,
          });
          const restored = applyDraftBackupsToRestoredTabs({
            tabs: mergedTabs,
            entries: draftBackups,
            createTabId: generateDocumentTabId,
          }).tabs;
          const activeDocument = restored.find(
            (tab) => tab.kind === 'document' && tab.path === next.activeDocumentPath,
          );
          // Commit restored tabs and their document together so shortcuts
          // cannot observe a tab before the editor snapshot is available.
          startTransition(() => {
            setTabs(restored);
            if (activeDocument) setLocalDraft(activeDocument.draft);
            setStartupTabsReady(true);
          });
          return;
        }
        if (!startupWasSuperseded()) applySnapshot(next);

        try {
          const draftBackups = await loadDraftBackups();
          if (cancelled) return;
          const persistedTabsResult = await loadOpenTabsWithEmptyRetry({
            load: loadOpenTabs,
            waitForRetry: () =>
              new Promise<void>((resolve) => {
                window.setTimeout(resolve, STARTUP_OPEN_TABS_RETRY_MS);
              }),
            shouldAbort: () => cancelled,
          }).catch((error) => {
            reportOperationError(error, 'Could not restore previous tabs');
            return {
              kind: 'ready' as const,
              payload: { openTabs: [], activeTabPath: null, cursorPositions: {} },
            };
          });
          if (persistedTabsResult.kind === 'aborted' || cancelled) return;
          const persistedTabs = persistedTabsResult.payload;
          // Hydrate the caret map regardless of whether tabs come back —
          // useful when the user reopens a single CLI-opened file and the
          // map still carries its remembered position.
          cursorByPathRef.current = cursorPositionsMapFromOpenTabsPayload(persistedTabs);
          const restoreResult = await restorePersistedDocumentTabs({
            paths: persistedTabs.openTabs,
            // Restoring inactive tabs must not change the backend's active document.
            openPath: async (path) => {
              const files = await readTextFiles([path]);
              const file = files.find((entry) => entry.path === path);
              if (!file) throw new Error('The restored document is unavailable');
              return {
                activeDocumentPath: path,
                activeDocumentName: displayFileName(path),
                activeDocumentSource: file.contents.replace(/\r\n/g, '\n'),
              };
            },
            createTabId: generateDocumentTabId,
            displayNameForPath: displayFileName,
            shouldAbort: () => cancelled,
          });
          if (restoreResult.kind === 'aborted' || cancelled) return;
          const recovered = await recoverBackupDocuments(restoreResult.tabs, draftBackups);
          if (cancelled) return;
          const restored = applyDraftBackupsToRestoredTabs({
            tabs: recovered,
            entries: draftBackups,
            createTabId: generateDocumentTabId,
          }).tabs;
          if (startupWasSuperseded()) {
            await finishBackgroundRestore(restored);
            return;
          }
          const activePath = persistedTabs.activeTabPath;
          const restoredMerge = mergeRestoredDocumentTabs({
            currentTabs: tabsRef.current,
            restoredTabs: restored,
            currentActiveId: activeTabIdRef.current,
            activePath,
          });
          let { mergedTabs } = restoredMerge;
          const { nextActiveId, nextActiveTab } = restoredMerge;
          if (persistedTabs.openTabs.length === 0 && nextActiveTab && tabsRef.current.some(
            (tab) => tab.id === nextActiveTab.id,
          )) {
            // Opening a file while the empty-session retry is pending wins.
            // No backend document was activated by restoration in this path;
            // reopening the live tab would replace its newer draft/selection.
            startTransition(() => {
              setTabs(mergedTabs);
              setStartupTabsReady(true);
            });
            return;
          }
          const activeHydration = await hydrateRestoredActiveDocumentTab({
            tabs: mergedTabs,
            activeTab: nextActiveTab,
            openPath: activateRestoredDocument,
            shouldAbort: () => cancelled,
          });
          if (activeHydration.kind === 'aborted' || cancelled) return;
          if (activationWasSuperseded || startupWasSuperseded()) {
            await finishBackgroundRestore(restored);
            return;
          }
          mergedTabs = activeHydration.tabs;
          let hydratedActiveTab = activeHydration.activeTab;
          let nextSnapshot = activeHydration.snapshot;
          let nextLocalDraft = activeHydration.localDraft;

          // A file can disappear between the recovery read and activation.
          // Preserve its backup as an editable untitled document in that case.
          const missingBackup = hydratedActiveTab?.missing
            ? draftBackups.find((entry) => entry.path === hydratedActiveTab?.path)
            : undefined;
          if (hydratedActiveTab && missingBackup) {
            const recoveredTab = createDocumentTab({
              id: hydratedActiveTab.id, path: null,
              name: `${hydratedActiveTab.name} (Recovered)`, source: '', draft: missingBackup.draft,
            });
            hydratedActiveTab = recoveredTab;
            mergedTabs = mergedTabs.map((tab) => tab.id === recoveredTab.id ? recoveredTab : tab);
          }
          if (hydratedActiveTab?.kind === 'document' && !hydratedActiveTab.path) {
            try {
              nextSnapshot = await activateRestoredDocument(null);
            } catch (error) {
              if (!activationWasSuperseded) throw error;
            }
            if (cancelled) return;
            if (activationWasSuperseded || startupWasSuperseded()) {
              await finishBackgroundRestore(restored);
              return;
            }
            nextLocalDraft = hydratedActiveTab.draft;
          } else if (hydratedActiveTab && hydratedActiveTab.draft !== hydratedActiveTab.source) {
            nextLocalDraft = hydratedActiveTab.draft;
          }

          tabsRef.current = mergedTabs;
          activeTabIdRef.current = nextActiveId;
          // Arm the startup focus + caret restore. The follow-up effect
          // consumes this once the editor surface for the picked tab is
          // ready (it sees an empty doc + path mismatch otherwise).
          const startupRestoreTarget = startupRestoreTargetForDocumentTab(
            hydratedActiveTab,
            persistedTabs.cursorPositions,
          );
          if (startupRestoreTarget) {
            startupRestoreRef.current = startupRestoreTarget;
          }
          startTransition(() => {
            if (nextSnapshot) {
              setSnapshot(nextSnapshot);
              clearExternalChangeState();
              setLocalDraft(nextLocalDraft ?? '');
            } else if (nextLocalDraft !== null) {
              setLocalDraft(nextLocalDraft);
            }
            setTabs(mergedTabs);
            setActiveTabId(nextActiveId);
            setStartupTabsReady(true);
          });
        } catch (error) {
          if (!cancelled) {
            reportOperationError(error, 'Could not restore previous tabs');
            setStartupFailed(true);
          }
        }
      })
      .catch((error) => {
        if (!cancelled) {
          reportOperationError(error, 'Could not start Markdowner');
          setStartupFailed(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!activeDocumentOpen) return;

    const documentKey = `${activeTabId ?? 'none'}:${snapshot.activeDocumentPath ?? 'untitled'}`;
    if (lastSourceSelectionDocumentKeyRef.current === documentKey) return;
    // Track the document identity unconditionally so a later mode switch
    // (Wysiwyg → Source) on the *same* doc doesn't re-enter this branch and
    // fight the cursor-handoff effect for the caret position.
    const isInitialObservation = lastSourceSelectionDocumentKeyRef.current === null;
    lastSourceSelectionDocumentKeyRef.current = documentKey;
    if (currentMode === 'Wysiwyg') return;
    // Initial mount is handled by the startup-restore effect; skip restoring
    // again here so we don't dispatch a competing selection on first paint.
    if (isInitialObservation) return;
    // The Settings tab hides the editor column with `display:none`; a
    // scrollIntoView dispatch against zero-sized rects poisons CodeMirror's
    // cached geometry (WKWebView never re-measures on unhide). The key above
    // is already recorded, and returning from Settings changes activeTabId
    // again, so the restore still runs once the editor is visible.
    if (isSettingsTabActive) return;

    const savedLocation = snapshot.activeDocumentPath
      ? cursorByPathRef.current.get(snapshot.activeDocumentPath)
      : null;
    const location = savedLocation ?? { line: 1, column: 1 };
    const targetOffset = getSourceOffsetForLine(location.line) + Math.max(0, location.column - 1);
    const frame = window.requestAnimationFrame(() => {
      focusSourceSelection(targetOffset, targetOffset, { focusEditor: false });
    });
    return () => window.cancelAnimationFrame(frame);
    // This effect is keyed by the active document identity, not cursor motion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocumentOpen, activeTabId, currentMode, snapshot.activeDocumentPath, sourceEditorViewToken]);

  const nextThemeRequest = () => themeRequests.begin();
  const isThemeRequestStale = (requestId: number) => themeRequests.isStale(requestId);
  const applyThemeSnapshotIfCurrent = (requestId: number, next: AppSnapshot) => {
    if (isThemeRequestStale(requestId)) return false;
    applySnapshot(next, true);
    return true;
  };

  const handleSettingsChange = (
    next: Settings,
    options: { syncSystemTheme?: boolean } = {},
  ) => {
    const changedKeys = getChangedSettingsKeys(settings, next);
    setSettings(next);
    const saveSettingsPromise = saveSettings(next);
    void saveSettingsPromise;
    if (
      options.syncSystemTheme !== false &&
      changedKeys.includes('themeFollowSystem') &&
      next.themeFollowSystem
    ) {
      const requestId = nextThemeRequest();
      void setTheme(resolveOsTheme())
        .then((synced) => {
          applyThemeSnapshotIfCurrent(requestId, synced);
        })
        .catch(() => undefined);
    }
    if (next.diagnosticsEnabled) {
      void saveSettingsPromise.then(() =>
        recordDiagnosticsEvent('settings.changed', {
          changedKeys,
          diagnosticsEnabled: next.diagnosticsEnabled,
        }),
      );
    }
    // Re-scan the open workspace so an ignore-list edit updates the file tree
    // live. The backend reads the ignore list from the persisted settings, so
    // the re-scan must wait for the save to land first.
    const rootDir = snapshot.rootDir;
    if (changedKeys.includes('ignoreList') && rootDir) {
      void saveSettingsPromise
        .then(() => openWorkspace(rootDir))
        .then((refreshed) => applySnapshot(refreshed, true))
        .catch((error) =>
          console.error('Failed to refresh workspace after ignore-list change:', error),
        );
    }
  };

  const markDefaultAppPromptSeen = () => {
    if (settings.defaultAppPromptSeen) return;
    handleSettingsChange({ ...settings, defaultAppPromptSeen: true });
  };

  const refreshDefaultMdHandlerStatus = async () => {
    const status = await defaultMdHandlerStatus();
    setDefaultMdHandlerStatus(status);
    return status;
  };

  const handleDefaultAppPromptOpenChange = (open: boolean) => {
    setDefaultAppPromptOpen(open);
    if (!open) {
      markDefaultAppPromptSeen();
    }
  };

  const handleSkipDefaultAppPrompt = () => {
    setDefaultAppPromptOpen(false);
    markDefaultAppPromptSeen();
  };

  const handleMakeDefaultApp = async () => {
    setDefaultAppPromptBusy(true);
    try {
      await setDefaultMdHandler();
      await refreshDefaultMdHandlerStatus();
    } catch (error) {
      reportOperationError(error, 'Could not make Markdowner the default Markdown app');
    } finally {
      setDefaultAppPromptBusy(false);
      setDefaultAppPromptOpen(false);
      markDefaultAppPromptSeen();
    }
  };

  const updateCheck = useUpdateCheck(settings, handleSettingsChange, settingsLoaded, {
    onManualCheckComplete: (result) => {
      setManualUpdateCheckInfo(result.available ? null : result);
    },
    onInstallError: (error) => reportOperationError(error, 'Could not install update. Your documents are still open; please retry.'),
    onBeforeInstall: async () => {
      // The installer relaunches the app without a close-requested event —
      // flush the hot-exit backups now so unsaved buffers survive the update.
      const fresh = flushWysiwygDraftNow();
      await flushSession(fresh ?? localDraftRef.current);
    },
  });

  useEffect(() => {
    if (!settingsLoaded) return;
    let cancelled = false;
    defaultMdHandlerStatus()
      .then((status) => {
        if (cancelled) return;
        setDefaultMdHandlerStatus(status);
        if (
          shouldShowDefaultAppPrompt({
            promptSeen: settings.defaultAppPromptSeen,
            status,
          })
        ) {
          setDefaultAppPromptOpen(true);
        }
      })
      .catch((error) => {
        console.error('Failed to query default Markdown app status:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [settingsLoaded, settings.defaultAppPromptSeen]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleOsThemeChange = async () => {
      const nextSystemThemeKind = resolveOsTheme();
      setSystemThemeKind(nextSystemThemeKind);
      if (!settings.themeFollowSystem) {
        return;
      }
      const requestId = nextThemeRequest();
      try {
        const next = await setTheme(nextSystemThemeKind);
        applyThemeSnapshotIfCurrent(requestId, next);
      } catch (error) {
        if (isThemeRequestStale(requestId)) return;
        reportOperationError(error, 'Could not follow the system theme');
      }
    };
    mediaQuery.addEventListener('change', handleOsThemeChange);
    return () => {
      mediaQuery.removeEventListener('change', handleOsThemeChange);
    };
  }, [settings.themeFollowSystem]);

  useEffect(() => {
    applyThemeSelection(snapshot.theme.kind);
    applyImportedStylesheet(snapshot);
  }, [snapshot]);

  const inlineStyleTone = resolveInlineStyleTone(
    snapshot.theme.kind,
    systemThemeKind,
  );
  const inlineStylePalette = useMemo(
    () => resolveInlineStylePalette(settings, inlineStyleTone),
    [inlineStyleTone, settings],
  );

  useEffect(() => {
    applyInlineStylePalette(document.documentElement, inlineStylePalette);
  }, [inlineStylePalette]);

  // A live command-palette preview overrides the saved theme. Either way the
  // value is resolved here (not when the preview is set), so the light/dark sync
  // stays correct even if the OS theme flips while the picker is open.
  const effectiveCodeBlockTheme = resolveCodeBlockTheme(
    codeBlockThemePreview != null
      ? { ...settings, codeBlockTheme: codeBlockThemePreview }
      : settings,
    snapshot.theme.kind,
  );

  // Never leave a non-persisted preview applied once the palette is dismissed.
  useEffect(() => {
    if (!isCommandPaletteOpen) setCodeBlockThemePreview(null);
  }, [isCommandPaletteOpen]);

  // Surface code-block highlight + theme as data attributes so the WYSIWYG
  // and split-view markdown surfaces can pick up the user-selected palette
  // through CSS (no JS recolouring needed). A live command-palette preview, when
  // active, overrides the saved theme without persisting it.
  useEffect(() => {
    document.documentElement.dataset.cbTheme = effectiveCodeBlockTheme;
    document.documentElement.dataset.cbHighlight = settings.codeBlockHighlight ? 'on' : 'off';
  }, [settings.codeBlockHighlight, effectiveCodeBlockTheme]);

  useEffect(() => {
    document.title = buildWindowTitle(snapshot);
  }, [snapshot]);

  useEffect(() => {
    setCollapsedFolderKeys((current) =>
      pruneCollapsedWorkspaceFolderKeys(current, workspaceTree),
    );
  }, [workspaceTreeSignature]);

  useEffect(() => {
    setWorkspaceFilter('');
  }, [snapshot.rootDir]);

  useEffect(() => {
    // Explicit document operations own the buffer until their native response
    // is reconciled. A mirror sent meanwhile can invalidate a reload's source.
    if (busyDepthRef.current > 0) return;
    const plan = resolveDraftMirrorSyncPlan({
      activeDocumentSource: snapshot.activeDocumentSource,
      activeDocumentPath: snapshot.activeDocumentPath,
      localDraft,
    });
    if (!plan) {
      return;
    }

    const timeout = window.setTimeout(() => {
      if (
        localDraftRef.current !== plan.draft ||
        snapshotRef.current.activeDocumentVersion?.id !== snapshot.activeDocumentVersion?.id
      ) return;
      if (busyDepthRef.current > 0) return;
      const request = replaceActiveDocumentSource(plan.draft, snapshot)
        .then((next) => {
          startTransition(() => {
            setSnapshot((current) => {
              const resolved = resolveSyncedDraftSnapshot(
                current,
                next,
                plan.activeDocumentPath,
              );
              snapshotRef.current = resolved;
              return resolved;
            });
            if (
              !plan.activeDocumentPath ||
              !externalConflictPathsRef.current.has(plan.activeDocumentPath)
            ) {
              clearExternalChangeState();
            }
          });
        })
        .catch(() => undefined)
        .finally(() => {
          if (draftMirrorInFlightRef.current === request) draftMirrorInFlightRef.current = null;
        });
      draftMirrorInFlightRef.current = request;
    }, 180);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [busy, localDraft, snapshot.activeDocumentPath, snapshot.activeDocumentSource, snapshot.activeDocumentVersion?.id, snapshot.mode]);

  useWysiwygContentSync({
    editor, localDraft, activeTabId, sync: wysiwygDraftSync,
    onDocumentReplaced: () => {
      wysiwygDocReplaceEpochRef.current += 1;
      tableCompositionAnchorRef.current = null;
      tableCompositionExpectedEndRef.current = null;
    },
  });

  // One-shot startup focus + caret restore. The bootstrap path stashes the
  // target tab's path (and optionally its remembered SourceCursorLocation)
  // into startupRestoreRef once it picks an active tab. This effect waits
  // for the editor surface for that path to be ready, dispatches the saved
  // selection (or focuses the doc start), and then clears the directive so
  // subsequent tab switches don't re-trigger startup focus.
  //
  // ORDER MATTERS: this effect MUST be declared AFTER the localDraft→editor
  // sync effect above. Effects in the same commit run in declaration order;
  // declared earlier (as it once was) it observed the still-empty placeholder
  // doc in Wysiwyg mode, bailed on the docSize guard, and never re-ran —
  // the sync effect loads content via refs + emitUpdate:false, so none of
  // this effect's deps change afterwards and startup focus stalled forever.
  useEffect(() => {
    const pending = startupRestoreRef.current;
    if (!pending) return;
    if (snapshot.activeDocumentPath !== pending.path) return;
    const location = pending.location ?? { line: 1, column: 1 };
    if (currentMode === 'Wysiwyg') {
      const editorInstance = editor;
      if (!editorInstance) return;
      // ProseMirror's empty placeholder doc has nodeSize 2 (one empty
      // paragraph). Anything larger means the localDraft -> editor sync
      // has already loaded the real content.
      const docSize = editorInstance.state.doc.content.size;
      if (pending.location && docSize <= 2 && (localDraft?.length ?? 0) > 0) return;
      const pos = wysiwygPositionAtSourceLocation(editorInstance, location);
      const shouldFocus =
        !isFindReplaceOpenRef.current &&
        shouldFocusStartupEditor({
          activeElement: document.activeElement,
          documentBody: document.body,
          documentElement: document.documentElement,
          editorDom: editorInstance.view.dom,
        });
      try {
        if (pos !== null) {
          if (shouldFocus) {
            editorInstance.chain().focus().setTextSelection(pos).scrollIntoView().run();
          } else {
            editorInstance.chain().setTextSelection(pos).scrollIntoView().run();
          }
        } else if (shouldFocus) {
          editorInstance.chain().focus('start').run();
        }
      } catch {
        if (shouldFocus) {
          editorInstance.commands.focus?.();
        }
      }
      startupRestoreRef.current = null;
      return;
    }
    // Editor / SplitView: drive CodeMirror to the saved line+column.
    const view = sourceEditorViewRef.current;
    if (!view) return;
    if (localDraft.length === 0 && pending.location) return;
    view.dispatch({
      selection: sourceEditorSelectionForLocation(view.state.doc, location),
      scrollIntoView: true,
    });
    if (
      !isFindReplaceOpenRef.current &&
      shouldFocusStartupEditor({
        activeElement: document.activeElement,
        documentBody: document.body,
        documentElement: document.documentElement,
        editorDom: view.dom,
      })
    ) {
      view.focus();
    }
    startupRestoreRef.current = null;
  }, [
    snapshot,
    activeTabId,
    currentMode,
    editor,
    localDraft,
    sourceEditorViewToken,
  ]);

  const previewSource = resolveEditorPreviewSource({
    activeDocumentOpen,
    debouncedDraft: debouncedLocalDraft,
  });

  useEffect(() => {
    const pendingRerun = pendingLocalAgentRerunRef.current;
    if (
      pendingRerun?.sourceDocumentId === activeTabId &&
      currentMode === 'Wysiwyg'
    ) {
      pendingLocalAgentRerunRef.current = null;
      setAiSelectionSnapshot(null);
      setAiSelectionPromptOpen(false);
      setLocalAgentSnapshot(pendingRerun.snapshot);
      setLocalAgentPreferredAgent(pendingRerun.request.agent);
      setLocalAgentInitialInstruction(pendingRerun.request.instruction);
      setLocalAgentInitialTarget(pendingRerun.request.target);
      setLocalAgentDocumentLabel(pendingRerun.documentLabel);
      localAgentCaptureModeRef.current = currentMode;
      setLocalAgentComposerSessionId((sessionId) => sessionId + 1);
      setLocalAgentComposerOpen(true);
      return;
    }
    pendingLocalAgentRerunRef.current = null;
    setAiSelectionSnapshot(null);
    setAiSelectionPromptOpen(false);
    setLocalAgentSnapshot(null);
    setLocalAgentComposerOpen(false);
    setLocalAgentPreferredAgent(null);
    setLocalAgentInitialInstruction('');
    setLocalAgentInitialTarget(null);
    setLocalAgentDocumentLabel('');
    localAgentCaptureModeRef.current = null;
  }, [activeTabId, currentMode]);

  const openLocalAgentComposer = useEffectEvent(
    (
      captured: LocalAgentTargetSnapshot,
      preferredAgent: LocalAgentKind | null = null,
      initialInstruction = '',
      initialTarget: LocalAgentTargetKind = captured.kind,
      documentLabel?: string,
    ) => {
      setAiSelectionSnapshot(null);
      setAiSelectionPromptOpen(false);
      setLocalAgentSnapshot(captured);
      setLocalAgentPreferredAgent(preferredAgent);
      setLocalAgentInitialInstruction(initialInstruction);
      setLocalAgentInitialTarget(initialTarget);
      setLocalAgentDocumentLabel(
        documentLabel ??
          tabsRef.current.find(
            (tab) => tab.id === captured.documentId && tab.kind === 'document',
          )?.name ??
          snapshotRef.current.activeDocumentName ??
          'Untitled',
      );
      localAgentCaptureModeRef.current = currentModeRef.current;
      setLocalAgentComposerSessionId((sessionId) => sessionId + 1);
      setLocalAgentComposerOpen(true);
    },
  );

  const closeLocalAgentComposer = useEffectEvent(() => {
    setLocalAgentSnapshot(null);
    setLocalAgentComposerOpen(false);
    setLocalAgentPreferredAgent(null);
    setLocalAgentInitialInstruction('');
    setLocalAgentInitialTarget(null);
    setLocalAgentDocumentLabel('');
    localAgentCaptureModeRef.current = null;
    focusActiveEditor();
  });

  const captureAndOpenWysiwygLocalAgent = useEffectEvent(
    (selection: { from: number; to: number }) => {
      const currentEditor = editorInstanceRef.current;
      const activeDocumentTab = tabsRef.current.find(
        (tab) =>
          tab.id === activeTabIdRef.current && tab.kind === 'document',
      );
      if (!currentEditor || !activeDocumentTab) return;

      let source = localDraftRef.current;
      let requiresReview = false;
      try {
        source = flushWysiwygDraftNow() ?? source;
      } catch {
        requiresReview = true;
      }
      const captured = captureWysiwygLocalAgentTarget({
        source,
        markdownAnchor: wysiwygMarkdownOffsetAtPosition(
          currentEditor,
          selection.from,
        ),
        markdownHead: wysiwygMarkdownOffsetAtPosition(
          currentEditor,
          selection.to,
        ),
        proseMirrorFrom: selection.from,
        proseMirrorTo: selection.to,
        proseMirrorDocumentSize: currentEditor.state.doc.content.size,
        documentId: activeDocumentTab.id,
        requiresReview,
      });
      if (captured) openLocalAgentComposer(captured);
    },
  );
  openLocalAgentComposerRef.current = captureAndOpenWysiwygLocalAgent;

  const openLocalAgentForCurrentTarget = useEffectEvent(() => {
    if (currentMode !== 'Wysiwyg') {
      announceShell('AI editing is available in WYSIWYG mode only');
      return;
    }
    const selection = editorInstanceRef.current?.state.selection;
    if (!selection) return;
    captureAndOpenWysiwygLocalAgent({
      from: selection.from,
      to: selection.to,
    });
  });

  const openLocalAgentFromAiSelection = useStableEvent(
    (selection: AiSelectionSnapshot) => {
      openLocalAgentComposer(
        localAgentTargetFromAiSelectionSnapshot(selection),
      );
    },
  );

  const activateLocalAgentReview = useEffectEvent((review: AiReview) => {
    const reviewTab = createAiReviewTab(review);
    const currentTabs = tabsRef.current;
    const existingIndex = currentTabs.findIndex((tab) => tab.id === reviewTab.id);
    const nextTabs =
      existingIndex >= 0
        ? currentTabs.map((tab, index) =>
            index === existingIndex ? reviewTab : tab,
          )
        : [...currentTabs, reviewTab];

    tabsRef.current = nextTabs;
    activeTabIdRef.current = reviewTab.id;
    setLocalAgentSnapshot(null);
    setLocalAgentComposerOpen(false);
    setLocalAgentPreferredAgent(null);
    setLocalAgentInitialInstruction('');
    setLocalAgentInitialTarget(null);
    setLocalAgentDocumentLabel('');
    localAgentCaptureModeRef.current = null;
    startTransition(() => {
      setTabs(nextTabs);
      setActiveTabId(reviewTab.id);
    });
  });

  const handleLocalAgentResult = useEffectEvent(
    (
      result: LocalAgentRunResult,
      captured: LocalAgentTargetSnapshot,
      request: LocalAgentRunRequest,
    ) => {
      if (sessionExit.deferWhileLocked(() => handleLocalAgentResult(result, captured, request))) return;
      const activeDocumentTab = tabsRef.current.find(
        (tab) =>
          tab.id === activeTabIdRef.current && tab.kind === 'document',
      );
      const capturedDocumentTab = tabsRef.current.find(
        (tab) => tab.id === captured.documentId && tab.kind === 'document',
      );
      const modeMatches = localAgentCaptureModeRef.current === currentModeRef.current;
      const surfaceMatches =
        captured.surface === 'wysiwyg'
          ? currentModeRef.current === 'Wysiwyg'
          : currentModeRef.current !== 'Wysiwyg';
      const liveSource =
        captured.surface === 'wysiwyg'
          ? flushWysiwygDraftNow() ?? localDraftRef.current
          : localDraftRef.current;
      let applied = false;
      let nextSource: string | null = null;

      if (
        captured.kind !== 'document' &&
        request.target !== 'document' &&
        result.target !== 'document' &&
        modeMatches &&
        surfaceMatches &&
        activeDocumentTab
      ) {
        if (captured.surface === 'source') {
          const view = sourceEditorViewRef.current;
          if (view) {
            nextSource = applySourceLocalAgentResult({
              view,
              snapshot: captured,
              currentDocumentId: activeDocumentTab.id,
              currentSource: liveSource,
              request,
              result,
            });
            applied = nextSource !== null;
          }
        } else {
          const currentEditor = editorInstanceRef.current;
          if (currentEditor) {
            const outcome = applyWysiwygLocalAgentResult({
              editor: currentEditor,
              snapshot: captured,
              currentDocumentId: activeDocumentTab.id,
              currentSource: liveSource,
              request,
              result,
            });
            if (outcome.status === 'applied') {
              applied = true;
              nextSource = outcome.markdown;
            }
          }
        }
      }

      if (applied && activeDocumentTab && nextSource !== null) {
        if (captured.surface === 'wysiwyg') {
          publishWysiwygMarkdownDraft(nextSource);
        } else {
          localDraftRef.current = nextSource;
          setLocalDraft(nextSource);
        }
        const nextTabs = tabsRef.current.map((tab) =>
          tab.id === activeDocumentTab.id && tab.kind === 'document'
            ? { ...tab, draft: nextSource }
            : tab,
        );
        tabsRef.current = nextTabs;
        setTabs(nextTabs);
        setLocalAgentSnapshot(null);
        setLocalAgentComposerOpen(false);
        setLocalAgentPreferredAgent(null);
        setLocalAgentInitialInstruction('');
        setLocalAgentInitialTarget(null);
        setLocalAgentDocumentLabel('');
        localAgentCaptureModeRef.current = null;
        announceShell(
          captured.kind === 'selection'
            ? 'Local agent replacement applied to the selected text'
            : 'Local agent result inserted at the captured cursor',
        );
        focusActiveEditor();
        return;
      }

      try {
        const currentTabs = tabsRef.current.map((tab) =>
          tab.id === activeDocumentTab?.id && tab.kind === 'document'
            ? { ...tab, draft: liveSource }
            : tab,
        );
        tabsRef.current = currentTabs;
        setTabs(currentTabs);
        const review = createLocalAgentReview(
          captured,
          request,
          result,
          localAgentDocumentLabel || capturedDocumentTab?.name || 'Untitled',
        );
        activateLocalAgentReview(review);
        announceShell(
          captured.kind === 'document'
            ? 'Local agent document proposal is ready for review'
            : 'The captured target changed. The local agent result was opened for review.',
        );
      } catch {
        announceShell('The local agent result could not be matched to its request');
      }
    },
  );

  const handleWysiwygAiSelection = useEffectEvent(
    (selection: { from: number; to: number }) => {
      if (aiSelectionPromptOpen) return;
      const activeDocumentTab = tabsRef.current.find(
        (tab) =>
          tab.id === activeTabIdRef.current && tab.kind === 'document',
      );
      if (!editor || !activeDocumentTab || selection.from === selection.to) {
        announceShell(
          'The selected text could not be captured. Select it again and retry.',
        );
        return;
      }
      let source = localDraftRef.current;
      try {
        source = flushWysiwygDraftNow() ?? source;
      } catch {
        announceShell('The editor could not be synchronized. Try this selection in the source editor.');
        return;
      }
      const captured = captureWysiwygEditorSelection({
        editor,
        source,
        from: selection.from,
        to: selection.to,
        documentId: activeDocumentTab.id,
      });
      if (!captured) {
        announceShell(
          'This selection cannot be mapped exactly to Markdown. Use the source editor for this selection.',
        );
        return;
      }
      setAiSelectionSnapshot(captured);
      setAiSelectionPromptOpen(true);
    },
  );

  const openAiForCurrentSelection = useEffectEvent(() => {
    if (currentMode !== 'Wysiwyg') {
      announceShell('AI editing is available in WYSIWYG mode only');
      return;
    }
    if (aiSelectionPromptOpen) return;
    const selection = editor?.state.selection;
    if (!selection || selection.from === selection.to) {
      announceShell('Select text before running an AI prompt');
      return;
    }
    handleWysiwygAiSelection({
      from: selection.from,
      to: selection.to,
    });
  });

  const handleAiSelectionResult = useStableEvent(
    (
      result: AiRunResult,
      selection: AiSelectionSnapshot,
      request: AiRunRequest,
    ) => {
      if (sessionExit.deferWhileLocked(() => handleAiSelectionResult(result, selection, request))) return;
      const liveSource =
        selection.surface === 'wysiwyg'
          ? flushWysiwygDraftNow() ?? localDraftRef.current
          : localDraftRef.current;
      const currentDocumentId =
        tabsRef.current.find(
          (tab) =>
            tab.id === activeTabIdRef.current && tab.kind === 'document',
        )?.id ?? '';
      const replacement = selectionReplacementFromResult(selection, result);

      if (
        replacement !== null &&
        canApplySelectionResult(
          selection,
          currentDocumentId,
          liveSource,
          result,
        )
      ) {
        let applied = false;
        let nextSource: string | null = null;

        if (selection.surface === 'source') {
          const view = sourceEditorViewRef.current;
          if (view) {
            nextSource = applySourceSelectionReplacement({
              view,
              snapshot: selection,
              currentSource: liveSource,
              replacement,
            });
            applied = nextSource !== null;
          }
        } else if (editor) {
          applied = applyWysiwygSelectionReplacement({
            editor,
            snapshot: selection,
            currentSource: liveSource,
            replacement,
          });
        }

        if (applied) {
          if (selection.surface === 'wysiwyg' && editor) {
            publishWysiwygMarkdownDraft(editor.getMarkdown());
          } else {
            localDraftRef.current = nextSource ?? liveSource;
            setLocalDraft(nextSource ?? liveSource);
          }
          setAiSelectionSnapshot(null);
          setAiSelectionPromptOpen(false);
          announceShell('AI replacement applied to the selected text');
          focusActiveEditor();
          return;
        }
      }

      setAiSelectionPromptOpen(false);
      activateAiReview(result, request);
      announceShell(
        result.result
          ? 'The selection changed. The AI result was opened for review.'
          : 'The AI result failed validation and was opened for review.',
      );
    },
  );

  const closeAiSelectionPrompt = useStableEvent(() => {
    setAiSelectionPromptOpen(false);
    focusActiveEditor();
  });

  const sourceEditorExtensions = useMemo(
    () =>
      buildSourceEditorExtensions({
        editorLineWrap: settings.editorLineWrap,
        focusModeEnabled: settings.focusModeEnabled,
        typewriterModeEnabled: settings.typewriterModeEnabled,
        skillNames: skillTokenNames,
        onViewportChange: handleSourceEditorViewportChange,
        onTypewriterChange: handleSourceEditorTypewriterChange,
      }).concat(
        settings.highlightSkillTokens
          ? [createSourceSkillHighlightExtension(skillTokenNames)]
          : [],
      ),
    [
      handleSourceEditorTypewriterChange,
      handleSourceEditorViewportChange,
      settings.editorLineWrap,
      settings.focusModeEnabled,
      settings.highlightSkillTokens,
      settings.typewriterModeEnabled,
      skillTokenNames,
    ],
  );

  useEffect(() => {
    if (!settings.typewriterModeEnabled || !sourceEditorViewRef.current) {
      return;
    }

    const animationFrame = window.requestAnimationFrame(() => {
      if (sourceEditorViewRef.current) {
        centerSourceEditorLine(sourceEditorViewRef.current);
      }
    });
    return () => window.cancelAnimationFrame(animationFrame);
  }, [settings.typewriterModeEnabled, currentMode]);

  useEffect(() => {
    if (!settings.typewriterModeEnabled || !editor) {
      return;
    }

    const animationFrame = window.requestAnimationFrame(() => {
      centerTiptapEditorLine(editor);
    });
    return () => window.cancelAnimationFrame(animationFrame);
  }, [settings.typewriterModeEnabled, currentMode, editor]);

  const withBusy = async (
    action: () => Promise<void>,
    fallback?: string,
    onError?: (message: string) => void,
  ) => {
    busyDepthRef.current += 1;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      const message = reportOperationError(error, fallback);
      onError?.(message);
    } finally {
      busyDepthRef.current = Math.max(0, busyDepthRef.current - 1);
      if (busyDepthRef.current === 0) {
        setBusy(false);
      }
    }
  };

  const hasExternalChanges = async (
    options: { shouldAbort?: () => boolean } = {},
  ) => {
    const current = snapshotRef.current;
    if (current.activeDocumentSource === null || !current.activeDocumentPath) {
      if (!options.shouldAbort?.()) {
        clearExternalChangeState();
      }
      return false;
    }

    const path = current.activeDocumentPath;
    if (externalConflictPathsRef.current.has(path)) {
      if (!options.shouldAbort?.()) {
        applyExternalChangeState(externalChangeDetectedState(current.activeDocumentName));
      }
      return true;
    }

    try {
      const changed = await hasActiveDocumentExternalChanges();
      if (options.shouldAbort?.()) return false;
      if (!changed) {
        clearExternalChangeState();
        return false;
      }

      externalConflictPathsRef.current.add(path);
      applyExternalChangeState(externalChangeDetectedState(current.activeDocumentName));
      return true;
    } catch (error) {
      if (options.shouldAbort?.()) return false;
      const reason = error instanceof Error ? error.message : String(error);
      applyExternalChangeState(
        externalChangeVerificationErrorState(current.activeDocumentName, reason),
      );
      return true;
    }
  };

  const syncActiveDraft = async (
    preserveMode: EditorMode = snapshot.mode,
    options: { forFinalSave?: boolean; shouldAbort?: () => boolean } = {},
  ) => {
    const target = snapshotRef.current;
    // In WYSIWYG mode, force the debounced flush so the persisted draft
    // includes any keystrokes that haven't crossed the debounce boundary yet.
    // The returned markdown lets us compare without waiting for React state.
    const plan = resolveActiveDraftSyncPlan({
      activeDocumentOpen,
      activeDocumentSource: target.activeDocumentSource,
      localDraft: localDraftRef.current,
      flushedDraft: flushWysiwygDraftNow(),
      forFinalSave: options.forFinalSave,
    });
    if (!plan) {
      return;
    }
    if (options.shouldAbort?.()) {
      return;
    }

    // VS Code-parity trailing newline: every save path collapses the tail
    // to exactly one `\n` before reaching Rust + disk. Non-save syncs
    // (tab switch, mode switch) keep the live draft verbatim so the
    // editor doesn't visibly mutate mid-navigation.
    //
    // Publish through publishWysiwygMarkdownDraft (NOT bare setLocalDraft) so
    // lastEditorMarkdownRef stays paired with the normalized draft. A bare
    // setLocalDraft here desyncs the pair — getMarkdown() never emits a
    // trailing newline, so EVERY post-edit save (autosave tick, Cmd+S,
    // save-on-close) would make the localDraft↔editor sync effect run a
    // destructive whole-document setContent mid-typing: keystrokes inside the
    // 120ms flush window get erased ("ooo" → "o") and the caret is yanked off
    // the typing position. The trailing-newline-only delta parses to an
    // identical ProseMirror doc, so skipping the resync is lossless in both
    // Wysiwyg and source mode.
    if (plan.shouldUpdateLocalDraft) {
      publishWysiwygMarkdownDraft(plan.outgoingDraft);
    }

    // Compare normalized to avoid spurious writes when the only diff is
    // trailing whitespace that the save path would have normalized anyway.
    if (!plan.shouldReplaceActiveSource) {
      return;
    }

    const synced = await replaceActiveDocumentSource(plan.outgoingDraft, target);
    if (options.shouldAbort?.()) {
      return;
    }
    applySnapshot({ ...synced, mode: preserveMode }, true);
  };

  const syncActiveDraftBestEffort = async (
    preserveMode: EditorMode = snapshot.mode,
    options: { shouldAbort?: () => boolean } = {},
  ) => {
    try {
      await syncActiveDraft(preserveMode, options);
    } catch {
      // The tab model already keeps the user's local draft. Navigation and
      // view changes should not get stuck behind a best-effort backend sync.
    }
  };

  // Rust deliberately reactivates an existing in-memory buffer when callers
  // use open_document. That cache is correct for an open dirty tab, but a
  // path can also be absent from the visible tabs while retaining a closed
  // draft. Clean cache entries are refreshed from disk; dirty ones keep their
  // baseline/draft and surface a conflict instead of being overwritten.
  const resolveOpenedDocumentFromDisk = async (
    path: string,
    opened: AppSnapshot,
    preservedTab: DocumentTab | null = null,
  ): Promise<OpenedDocumentResolution> => {
    const activePath = opened.activeDocumentPath ?? path;
    const closedTab =
      preservedTab ??
      closedDocumentTabsRef.current.find(
        (tab) => tab.kind === 'document' && tab.path === activePath,
      ) ??
      null;
    const closedTabHasLocalEdits =
      closedTab !== null &&
      isDocumentTabDirty(closedTab, {
        activeTabId: null,
        localDraft: closedTab.draft,
      });

    if (!opened.activeDocumentDirty && !closedTabHasLocalEdits) {
      try {
        const reloaded = await reloadActiveDocumentFromDisk({
          path: activePath,
          expectedSource: opened.activeDocumentSource ?? '',
          expectedDirty: opened.activeDocumentDirty,
        });
        return {
          // Reload does not change mode or workspace metadata. Preserve the
          // just-opened shell context while replacing the document payload.
          snapshot: { ...opened, ...reloaded, mode: opened.mode },
          preservedDocumentState: null,
          externalChangeState: null,
        };
      } catch (error) {
        // A clean document that cannot be re-read from disk falls back to the
        // just-opened snapshot rather than failing the open outright. A
        // precondition failure means the buffer changed under us, so surface a
        // conflict the way the other reload paths do; any later external edit
        // is still recovered by the focus/poll refresh.
        let externalChangeState: ExternalChangeViewState | null = null;
        if (isReloadDocumentPreconditionError(error)) {
          externalConflictPathsRef.current.add(activePath);
          externalChangeState = externalChangeDetectedState(opened.activeDocumentName);
        }
        return {
          snapshot: opened,
          preservedDocumentState: null,
          externalChangeState,
        };
      }
    }

    const preservedDocumentState: PreservedDocumentState = closedTabHasLocalEdits
      ? { source: closedTab.source, draft: closedTab.draft }
      : {
          source: opened.activeDocumentSyncedSource ?? opened.activeDocumentSource ?? '',
          draft: opened.activeDocumentSource ?? '',
        };
    let externalChangeState: ExternalChangeViewState | null = null;
    if (externalConflictPathsRef.current.has(activePath)) {
      externalChangeState = externalChangeDetectedState(opened.activeDocumentName);
    } else {
      try {
        if (await hasActiveDocumentExternalChanges()) {
          externalConflictPathsRef.current.add(activePath);
          externalChangeState = externalChangeDetectedState(opened.activeDocumentName);
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        externalChangeState = externalChangeVerificationErrorState(
          opened.activeDocumentName,
          reason,
        );
      }
    }

    return {
      snapshot: opened,
      preservedDocumentState,
      externalChangeState,
    };
  };

  const applyOpenedDocumentResolution = (
    resolution: OpenedDocumentResolution,
    options: {
      reuseTabId?: string | null;
    } = {},
  ) => {
    const preservedDocumentState = resolution.preservedDocumentState;
    applySnapshot(resolution.snapshot, preservedDocumentState !== null);
    upsertActiveTabFromSnapshot(resolution.snapshot, {
      reuseTabId: options.reuseTabId,
      preservedDocumentState,
    });
    if (preservedDocumentState) {
      localDraftRef.current = preservedDocumentState.draft;
      setLocalDraft(preservedDocumentState.draft);
    }
    if (resolution.externalChangeState) {
      applyExternalChangeState(resolution.externalChangeState);
    }
  };

  // Single entry point for following a markdown link from any editor surface
  // (WYSIWYG, Split-view preview, source editor). Markdown targets open as an
  // editor tab (applying the returned snapshot so the UI actually reconciles —
  // the bug behind earlier silent no-ops); other files go to the OS handler,
  // external URLs to the default browser.
  // Open a markdown file (by absolute path) into the editor — reusing the
  // active tab unless it has unsaved edits or a new tab was requested. Shared
  // by link-following and Back/Forward navigation. The visit trail is recorded
  // by the activeDocumentPath effect, so this stays navigation-agnostic.
  const openMarkdownDocumentByPath = useEffectEvent(
    async (absolutePath: string, options: { openInNewTab: boolean }) => {
      const existingTab = findDocumentTabByPath(tabsRef.current, absolutePath);
      if (existingTab) {
        await switchToTab(existingTab.id);
        focusActiveEditor();
        return;
      }

      const token = nextEditorOpRequest();
      let applied = false;
      await withBusy(async () => {
        stashActiveTabDraft();
        await syncActiveDraftBestEffort(undefined, editorOpAbortOptions(token));
        if (isEditorOpStale(token)) return;

        const opened = await openDocument(absolutePath);
        if (isEditorOpStale(token)) return;
        const resolution = await resolveOpenedDocumentFromDisk(absolutePath, opened);
        if (isEditorOpStale(token)) return;

        applyOpenedDocumentResolution(resolution, {
          reuseTabId: options.openInNewTab || hasActiveTabEdits ? null : activeTabIdRef.current,
        });
        applied = true;
      }, 'Could not open linked document');

      if (applied && !isEditorOpStale(token)) {
        focusActiveEditor();
      }
    },
  );

  const openEditorMarkdownLink = useEffectEvent(
    async (
      href: string,
      options: {
        openInNewTab: boolean;
      },
    ) => {
      const resolved = await resolveMarkdownLink(href, activeDocumentPathRef.current);

      switch (resolved.kind) {
        case 'markdown':
          await openMarkdownDocumentByPath(resolved.absolutePath, options);
          return;
        case 'file':
          await openPathInDefaultApp(resolved.absolutePath);
          return;
        case 'external':
          await openExternalUrl(resolved.href);
          return;
        case 'anchor':
        case 'unresolved':
          return;
      }
    },
  );

  // Back/Forward through the global visit trail (⌘[ / ⌘] and the command
  // palette). Moves the trail index, marks the target path so the resulting
  // open does NOT record a new entry, then reuses the link-open machinery.
  const navigateHistory = useEffectEvent((direction: 'back' | 'forward') => {
    const result =
      direction === 'back'
        ? visitHistory.goBack(navHistoryRef.current)
        : visitHistory.goForward(navHistoryRef.current);
    if (!result) return;
    historySkipPathRef.current = result.path;
    applyNavHistory(result.state);
    void openMarkdownDocumentByPath(result.path, { openInNewTab: false });
  });

  const handleNewDocument = async () => {
    // Every invocation appends a fresh Untitled tab (Zed-style): untitled
    // buffers are independent per-tab drafts, and Rust models each one as its
    // own internal untitled document.
    const token = nextEditorOpRequest();
    await withBusy(async () => {
      stashActiveTabDraft();
      await syncActiveDraftBestEffort(undefined, editorOpAbortOptions(token));
      if (isEditorOpStale(token)) return;
      const next = await newDocument();
      if (isEditorOpStale(token)) return;
      applySnapshot(next);
      upsertActiveTabFromSnapshot(next);
    });

    // After Cmd+N / Cmd+T / "New File", land the caret in the editor so the
    // user can type immediately. Without this the freshly-mounted ProseMirror
    // surface stays unfocused and never paints a blinking caret. The helper's
    // built-in rAF fallback handles the case where the editor's contentDOM
    // hasn't been inserted yet (brand-new doc from the empty state).
    if (isEditorOpStale(token)) return;
    focusActiveEditor();
  };

  const handleNewWindow = async () => {
    try {
      await newWindow();
    } catch (error) {
      reportOperationError(error, 'Could not open a new window');
    }
  };

  const handleOpenDocument = async () => {
    const defaultPath = defaultOpenDocumentDialogPath(snapshot);
    const selected = await openDialog({
      multiple: true,
      directory: false,
      ...(defaultPath ? { defaultPath } : {}),
      filters: [{ name: 'Markdown', extensions: MARKDOWN_FILE_EXTENSIONS }],
    });

    const paths = normalizeOpenDialogPaths(selected);
    if (paths.length === 0) {
      return;
    }

    // Single-path shortcut: just switch if it's already open.
    if (paths.length === 1) {
      const pathTransition = resolveOpenDocumentPathTransition({
        currentTabs: tabs,
        path: paths[0],
      });
      if (pathTransition.kind === 'switchExisting') {
        await switchToTab(pathTransition.activeTabId);
        focusActiveEditor();
        return;
      }
    }

    const token = nextEditorOpRequest();
    await withBusy(async () => {
      stashActiveTabDraft();
      await syncActiveDraftBestEffort(undefined, editorOpAbortOptions(token));
      if (isEditorOpStale(token)) return;

      const openedResolutions = new Map<string, OpenedDocumentResolution>();
      const openResult = await openSelectedDocumentTabs({
        paths,
        currentTabs: tabs,
        openPath: async (path) => {
          const opened = await openDocument(path);
          const resolution = await resolveOpenedDocumentFromDisk(path, opened);
          openedResolutions.set(path, resolution);
          return resolution.snapshot;
        },
        createTabId: generateDocumentTabId,
        displayNameForPath: displayFileName,
        shouldAbort: () => isEditorOpStale(token),
      });
      const openTransition = resolveOpenSelectedDocumentTabsTransition({
        result: openResult,
        currentTabs: tabs,
      });

      switch (openTransition.kind) {
        case 'noop':
          return;
        case 'appendAdditions':
          const activeResolution =
            openedResolutions.get(openTransition.snapshot.activeDocumentPath ?? '') ??
            [...openedResolutions.values()].find(
              (resolution) =>
                resolution.snapshot.activeDocumentPath ===
                openTransition.snapshot.activeDocumentPath,
            ) ??
            null;
          const preservedDocumentState = activeResolution?.preservedDocumentState ?? null;
          applySnapshot(openTransition.snapshot, preservedDocumentState !== null);
          activeTabIdRef.current = openTransition.activeTabId;
          startTransition(() => {
            setTabs((current) => {
              const next = resolveOpenSelectedDocumentTabsTransition({
                result: openResult,
                currentTabs: current,
              });
              if (next.kind !== 'appendAdditions') return current;
              return next.tabs.map((tab) => {
                const resolution =
                  (tab.path ? openedResolutions.get(tab.path) : null) ??
                  [...openedResolutions.values()].find(
                    (candidate) => candidate.snapshot.activeDocumentPath === tab.path,
                  );
                const preserved = resolution?.preservedDocumentState;
                return preserved && tab.kind === 'document'
                  ? { ...tab, source: preserved.source, draft: preserved.draft }
                  : tab;
              });
            });
            setActiveTabId(openTransition.activeTabId);
          });
          if (preservedDocumentState) {
            localDraftRef.current = preservedDocumentState.draft;
            setLocalDraft(preservedDocumentState.draft);
          }
          if (activeResolution?.externalChangeState) {
            applyExternalChangeState(activeResolution.externalChangeState);
          }
          return;
        case 'switchExisting':
          // Every selected file was already open — switch to the last one.
          await switchToTab(openTransition.activeTabId);
      }
    });

    // After Cmd+O / "Open File…", land the caret in the freshly mounted editor
    // surface so the user can type immediately — mirrors handleNewDocument.
    if (isEditorOpStale(token)) return;
    focusActiveEditor();
  };

  const handleOpenWorkspace = async () => {
    const defaultPath = defaultOpenWorkspaceDialogPath(snapshot);
    const selected = await openDialog({
      multiple: false,
      directory: true,
      ...(defaultPath ? { defaultPath } : {}),
    });

    if (typeof selected !== 'string') {
      return;
    }

    const token = nextEditorOpRequest();
    await withBusy(async () => {
      await syncActiveDraftBestEffort(undefined, editorOpAbortOptions(token));
      if (isEditorOpStale(token)) return;
      const next = await openWorkspace(selected);
      if (isEditorOpStale(token)) return;
      applySnapshot(next, true);
    });
  };

  const settleDocumentBeforeSave = async (intent: number, tabId: string | null) => {
    // A native reload/mirror can already be committed while its response is
    // pending. Let it reconcile before choosing the save's mutation target.
    await externalRefreshInFlightRef.current;
    await draftMirrorInFlightRef.current;
    return !isEditorOpStale(intent) && activeTabIdRef.current === tabId;
  };

  const handleSave = async () => {
    const requested = snapshotRef.current;
    if (requested.activeDocumentSource === null) return;
    if (!requested.activeDocumentPath) {
      await handleSaveAs();
      return;
    }

    const intent = editorOpRequests.current();
    const tabId = activeTabIdRef.current;
    await withBusy(async () => {
      if (!await settleDocumentBeforeSave(intent, tabId)) return;
      const token = nextEditorOpRequest();
      await syncActiveDraft(undefined, { forFinalSave: true, ...editorOpAbortOptions(token) });
      if (isEditorOpStale(token)) return;
      if (await hasExternalChanges(editorOpAbortOptions(token))) return;
      if (isEditorOpStale(token)) return;
      const next = await saveActiveDocument(snapshotRef.current);
      if (isEditorOpStale(token)) return;
      applySnapshot({ ...next, mode: snapshotRef.current.mode }, true);
      refreshActiveTabFromSnapshot(next);
    });
  };

  const saveActiveDocumentForClose = async () => {
    const requested = snapshotRef.current;
    if (requested.activeDocumentSource === null) return true;
    const intent = editorOpRequests.current();
    const tabId = activeTabIdRef.current;
    let selected: string | null = null;
    if (!requested.activeDocumentPath) {
      const result = await saveDialog({
        defaultPath: defaultMarkdownSavePath(requested.activeDocumentPath, requested.activeDocumentName),
        filters: [{ name: 'Markdown', extensions: MARKDOWN_FILE_EXTENSIONS }],
      });
      if (typeof result !== 'string') return false;
      selected = result;
    }

    if (!await settleDocumentBeforeSave(intent, tabId)) return false;
    const token = nextEditorOpRequest();
    await syncActiveDraft(undefined, { forFinalSave: true, ...editorOpAbortOptions(token) });
    if (isEditorOpStale(token)) return false;
    if (!selected && await hasExternalChanges(editorOpAbortOptions(token))) return false;
    if (isEditorOpStale(token)) return false;
    const next = selected
      ? await saveActiveDocumentAs(selected, snapshotRef.current)
      : await saveActiveDocument(snapshotRef.current);
    if (isEditorOpStale(token)) return false;
    flushWysiwygDraftNow();
    applySnapshot({ ...next, mode: snapshotRef.current.mode }, true);
    refreshActiveTabFromSnapshot(next);
    // Save acknowledges only the bytes actually written. Input made while the
    // native write was pending remains dirty and must keep its editor open.
    return normalizeFinalNewline(localDraftRef.current) ===
      normalizeFinalNewline(next.activeDocumentSource ?? '');
  };

  const requestCloseDecision = async (documentName = snapshot.activeDocumentName) => {
    const confirmation = buildCloseConfirmationDialog(documentName, WINDOW_TITLE);
    const decision = await message(confirmation.message, confirmation.options);
    return resolveCloseDecisionAction(decision);
  };

  // Resolves true once the tab is gone (saved, discarded, or clean).
  const closeOnlyRemainingTab = useEffectEvent(async (): Promise<boolean> => {
    // Pull any pending WYSIWYG edits across the debounce boundary so the
    // dirty check below reflects the user's actual most-recent state.
    const fresh = flushWysiwygDraftNow();
    const currentDraft = fresh ?? localDraft;
    const closedTab = snapshotClosedDocumentTab(activeTabId, currentDraft);
    const closePromptState = resolveActiveClosePromptState({
      tabs,
      activeTabId,
      activeDraft: currentDraft,
    });
    if (!closePromptState.requiresPrompt) {
      rememberClosedTab(closedTab);
      notifyCliWaitClosed(closedTab?.path);
      clearActiveDocumentSurface();
      return true;
    }

    if (busy) {
      return false;
    }

    const closeIntent = editorOpRequests.current();
    const closingTabId = activeTabIdRef.current;
    try {
      const closeDecisionAction = await requestCloseDecision();
      // Native opens and navigation can replace the document while the prompt
      // is displayed. Its answer applies only to the tab that requested it.
      if (isEditorOpStale(closeIntent) || activeTabIdRef.current !== closingTabId) return false;

      if (closeDecisionAction.kind === 'save') {
        let closed = false;
        await withBusy(async () => {
          const saved = await saveActiveDocumentForClose();
          if (saved) {
            rememberClosedTab(closedTab);
            notifyCliWaitClosed(closedTab?.path);
            clearActiveDocumentSurface();
            closed = true;
          }
        });
        return closed;
      }

      if (closeDecisionAction.kind === 'discard') {
        rememberClosedTab(closedTab);
        notifyCliWaitClosed(closedTab?.path);
        clearActiveDocumentSurface();
        return true;
      }

      if (closeDecisionAction.kind === 'warn') {
        console.warn('Unrecognized close decision:', closeDecisionAction.decision);
      }
    } catch (error) {
      reportOperationError(error, 'Could not close tab');
    }
    return false;
  });

  const preserveDraftAfterCommittedReload = (
    next: AppSnapshot,
    previous: AppSnapshot,
    tabId: string,
  ) => {
    const current = snapshotRef.current;
    if (activeTabIdRef.current !== tabId ||
        current.activeDocumentPath !== previous.activeDocumentPath ||
        current.activeDocumentVersion?.id !== previous.activeDocumentVersion?.id) return false;
    applySnapshot({ ...next, mode: current.mode }, true);
    return true;
  };

  // "Reload from Disk" is an explicit override: the disk version replaces the
  // local edits that existed when the user asked for it, whether they are only
  // in the editor, mirrored into the native buffer, or previously kept over a
  // conflict. Only the document activation is verified, so the reload can
  // never land on another document. Input typed while it runs is still kept.
  const handleReloadActiveDocument = async () => {
    flushWysiwygDraftNow();
    const requestedSnapshot = snapshotRef.current;
    const path = requestedSnapshot.activeDocumentPath;
    const activeTabId = activeTabIdRef.current;
    if (requestedSnapshot.activeDocumentSource === null || !path || !activeTabId) return;

    const intent = editorOpRequests.current();
    const draftAtRequestStart = localDraftRef.current;
    const isSameDocument = () =>
      activeTabIdRef.current === activeTabId && snapshotRef.current.activeDocumentPath === path;
    await withBusy(async () => {
      // A refresh or an already-sent mirror may have changed the native buffer
      // before its response reaches React. Settle both, then inspect live state.
      // Do not invalidate the refresh token before it can reconcile its result.
      await externalRefreshInFlightRef.current;
      await draftMirrorInFlightRef.current;
      if (isEditorOpStale(intent) || !isSameDocument()) return;
      flushWysiwygDraftNow();
      if (localDraftRef.current !== draftAtRequestStart) {
        externalConflictPathsRef.current.add(path);
        applyExternalChangeState(externalChangeDetectedState(requestedSnapshot.activeDocumentName));
        return;
      }

      const currentSnapshot = snapshotRef.current;
      const token = nextEditorOpRequest();
      let next: AppSnapshot;
      try {
        next = await revertActiveDocumentToDisk(path, currentSnapshot);
      } catch (error) {
        if (isEditorOpStale(token) || !isSameDocument()) return;
        if (!isReloadDocumentPreconditionError(error)) throw error;
        // The native activation moved on without React observing it (a late
        // refresh or reopen of this same path). Address the live activation
        // once more, but only while the backend still shows this document.
        const live = await bootstrap();
        if (isEditorOpStale(token) || !isSameDocument()) return;
        if (live.activeDocumentPath !== path) {
          externalConflictPathsRef.current.add(path);
          applyExternalChangeState(externalChangeDetectedState(currentSnapshot.activeDocumentName));
          return;
        }
        next = await revertActiveDocumentToDisk(path, live);
      }
      if (isEditorOpStale(token) || activeTabIdRef.current !== activeTabId) {
        if (preserveDraftAfterCommittedReload(next, currentSnapshot, activeTabId)) {
          externalConflictPathsRef.current.add(path);
          applyExternalChangeState(externalChangeDetectedState(currentSnapshot.activeDocumentName));
        }
        return;
      }
      // A WYSIWYG update can still be inside its debounce window. Flush before
      // comparing so a keystroke made during the read is never discarded.
      flushWysiwygDraftNow();
      next = { ...next, mode: snapshotRef.current.mode };
      if (localDraftRef.current !== draftAtRequestStart) {
        // Reload already committed in Rust. Adopt its version/source while
        // retaining the live draft and tab baseline, so future operations target
        // the actual native activation instead of failing permanently.
        applySnapshot(next, true);
        externalConflictPathsRef.current.add(path);
        applyExternalChangeState(externalChangeDetectedState(currentSnapshot.activeDocumentName));
        return;
      }
      externalConflictPathsRef.current.delete(path);
      keptLocalDiskSourceByPathRef.current.delete(path);
      applySnapshot(next);
      setTabs((prev) => refreshActiveDocumentTabFromSnapshot({ tabs: prev, activeTabId, snapshot: next }));
    });
  };

  const handleReloadActiveDocumentCommand = async () => {
    const current = snapshotRef.current;
    if (current.activeDocumentSource === null || !current.activeDocumentPath) return;
    flushWysiwygDraftNow();
    const activeTab = tabsRef.current.find((tab) => tab.id === activeTabIdRef.current);
    const hasLocalEdits =
      current.activeDocumentDirty ||
      (activeTab !== undefined &&
        isDocumentTabDirty(activeTab, {
          activeTabId: activeTabIdRef.current,
          localDraft: localDraftRef.current,
        }));
    if (hasLocalEdits) {
      const decision = await message(
        `Discard unsaved changes to '${current.activeDocumentName ?? 'Untitled.md'}' and reload it from disk?`,
        {
          title: WINDOW_TITLE,
          kind: 'warning',
          buttons: { yes: 'Reload from Disk', no: 'Cancel', cancel: 'Cancel' },
        },
      );
      if (decision !== 'Reload from Disk') return;
    }
    await handleReloadActiveDocument();
  };

  const refreshActiveDocumentAfterWindowFocus = useEffectEvent(async () => {
    const currentSnapshot = snapshotRef.current;
    const activePath = currentSnapshot.activeDocumentPath;
    const activeTabId = activeTabIdRef.current;
    const activeTab = tabsRef.current.find((tab) => tab.id === activeTabId);
    // A WYSIWYG keystroke schedules a debounced flush before it reaches
    // localDraftRef, so this must be re-evaluated after every await below —
    // not just here — or a reload could land between the keystroke and its
    // flush and silently overwrite the in-flight edit.
    const wysiwygDraftPending = () =>
      currentModeRef.current === 'Wysiwyg' &&
      (isWysiwygComposingRef.current ||
        Boolean(editorInstanceRef.current?.view?.composing) ||
        wysiwygCompositionFlushTimerRef.current !== null);
    if (
      busyDepthRef.current > 0 ||
      externalRefreshInFlightRef.current ||
      wysiwygDraftPending() ||
      currentSnapshot.activeDocumentSource === null ||
      !activePath ||
      !activeTabId ||
      !activeTab ||
      activeTab.kind !== 'document'
    ) {
      return;
    }

    if (externalConflictPathsRef.current.has(activePath)) {
      applyExternalChangeState(externalChangeDetectedState(currentSnapshot.activeDocumentName));
      return;
    }

    const editorOperationToken = editorOpRequests.current();
    const expectedSource = currentSnapshot.activeDocumentSource;
    const draftAtRequestStart = localDraftRef.current;
    const requestId = externalRefreshRequests.begin();
    const isCurrentRefresh = () =>
      !externalRefreshRequests.isStale(requestId) &&
      !isEditorOpStale(editorOperationToken) &&
      snapshotRef.current.activeDocumentPath === activePath &&
      activeTabIdRef.current === activeTabId;
    const showExternalConflict = () => {
      externalConflictPathsRef.current.add(activePath);
      applyExternalChangeState(externalChangeDetectedState(currentSnapshot.activeDocumentName));
    };

    const refresh = (async () => {
      try {
        const changed = await hasActiveDocumentExternalChanges();
        if (!isCurrentRefresh() || !changed) {
          return;
        }

        const currentTab = tabsRef.current.find((tab) => tab.id === activeTabId);
        if (
          !currentTab ||
          currentTab.kind !== 'document' ||
          currentSnapshot.activeDocumentDirty ||
          wysiwygDraftPending() ||
          localDraftRef.current !== draftAtRequestStart ||
          isDocumentTabDirty(currentTab, {
            activeTabId,
            localDraft: localDraftRef.current,
          })
        ) {
          const keptDiskSource = keptLocalDiskSourceByPathRef.current.get(activePath);
          if (keptDiskSource !== undefined) {
            const diskSource = await activeDocumentDiskSource().catch(() => null);
            if (!isCurrentRefresh()) return;
            // The user already chose their edits over this disk version; only
            // a newer external change deserves another prompt.
            if (diskSource === keptDiskSource) return;
            keptLocalDiskSourceByPathRef.current.delete(activePath);
          }
          showExternalConflict();
          return;
        }

        const next = await reloadActiveDocumentFromDisk({
          path: activePath,
          expectedSource,
          expectedDirty: currentSnapshot.activeDocumentDirty,
        });
        if (!isCurrentRefresh()) {
          // Even a superseded response represents a committed native reload.
          // If no new document activation reached the UI, keep its version so
          // a following Save/Reload can still address the native buffer.
          if (preserveDraftAfterCommittedReload(next, currentSnapshot, activeTabId)) {
            showExternalConflict();
          }
          return;
        }

        const refreshedTab = tabsRef.current.find((tab) => tab.id === activeTabId);
        if (
          !refreshedTab ||
          refreshedTab.kind !== 'document' ||
          wysiwygDraftPending() ||
          localDraftRef.current !== draftAtRequestStart ||
          isDocumentTabDirty(refreshedTab, {
            activeTabId,
            localDraft: localDraftRef.current,
          })
        ) {
          applySnapshot({ ...next, mode: snapshotRef.current.mode }, true);
          showExternalConflict();
          return;
        }

        externalConflictPathsRef.current.delete(activePath);
        applySnapshot({ ...next, mode: snapshotRef.current.mode });
        setTabs((prev) =>
          refreshActiveDocumentTabFromSnapshot({
            tabs: prev,
            activeTabId,
            snapshot: next,
          }),
        );
      } catch (error) {
        if (!isCurrentRefresh()) return;
        if (isReloadDocumentPreconditionError(error)) {
          // The backend's active document changed under us. In a single window
          // this is a transient race; with several windows sharing the one
          // backend it means another window currently owns it. Either way, an
          // automatic refresh must re-verify on the next tick rather than flag a
          // sticky (and possibly false) conflict that would suppress it forever.
          return;
        }
        const reason = error instanceof Error ? error.message : String(error);
        applyExternalChangeState(
          externalChangeVerificationErrorState(currentSnapshot.activeDocumentName, reason),
        );
      }
    })();
    externalRefreshInFlightRef.current = refresh;
    try {
      await refresh;
    } finally {
      if (externalRefreshInFlightRef.current === refresh) externalRefreshInFlightRef.current = null;
    }
  });

  useEffect(() => {
    const refreshAfterLifecycleChange = () => {
      void refreshActiveDocumentAfterWindowFocus();
    };

    window.addEventListener('focus', refreshAfterLifecycleChange);
    return () => {
      window.removeEventListener('focus', refreshAfterLifecycleChange);
    };
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (typeof document.hasFocus === 'function' && !document.hasFocus()) {
        return;
      }
      void refreshActiveDocumentAfterWindowFocus();
    }, EXTERNAL_REFRESH_INTERVAL_MS);
    return () => {
      window.clearInterval(interval);
    };
  }, []);

  const handleKeepLocalChanges = () => {
    // The user explicitly accepted their local version, so drop the sticky
    // conflict flag. A later Save (or the poll) then re-verifies against disk
    // instead of being permanently gated — including once the on-disk change is
    // reverted, at which point the save must go through.
    const path = snapshotRef.current.activeDocumentPath;
    if (path) {
      externalConflictPathsRef.current.delete(path);
      // Remember which disk version was dismissed so the once-a-second refresh
      // does not raise the same conflict again moments later.
      void activeDocumentDiskSource()
        .then((diskSource) => {
          if (snapshotRef.current.activeDocumentPath === path) {
            keptLocalDiskSourceByPathRef.current.set(path, diskSource);
          }
        })
        .catch(() => {});
    }
    clearExternalChangeState();
  };

  const handleCompareExternalChanges = async () => {
    if (!activeDocumentOpen) {
      return;
    }

    const token = editorOpRequests.current();
    const compareRequestId = externalCompareRequests.begin();
    try {
      const source = await activeDocumentDiskSource();
      if (isEditorOpStale(token)) return;
      if (externalCompareRequests.isStale(compareRequestId)) return;
      setExternalCompareSource(source);
    } catch (error) {
      if (isEditorOpStale(token)) return;
      if (externalCompareRequests.isStale(compareRequestId)) return;
      const reason = error instanceof Error ? error.message : String(error);
      setExternalChangeMessage(formatDiskReadError(snapshot.activeDocumentName, reason));
      setShowExternalChangeActions(false);
    }
  };

  const handleImportTheme = async () => {
    const selected = await openDialog({
      multiple: false,
      directory: false,
      filters: [{ name: 'CSS', extensions: ['css'] }],
    });

    if (typeof selected !== 'string') {
      return;
    }

    const requestId = nextThemeRequest();
    await withBusy(async () => {
      const next = await importTheme(selected);
      applyThemeSnapshotIfCurrent(requestId, next);
    });
  };

  const handleSaveAs = async () => {
    const requested = snapshotRef.current;
    if (requested.activeDocumentSource === null) return;
    const intent = editorOpRequests.current();
    const tabId = activeTabIdRef.current;
    const selected = await saveDialog({
      defaultPath: defaultMarkdownSavePath(requested.activeDocumentPath, requested.activeDocumentName),
      filters: [{ name: 'Markdown', extensions: MARKDOWN_FILE_EXTENSIONS }],
    });
    if (typeof selected !== 'string') return;

    await withBusy(async () => {
      if (!await settleDocumentBeforeSave(intent, tabId)) {
        throw new Error('The document changed while the Save As dialog was open. Please save again.');
      }
      const token = nextEditorOpRequest();
      await syncActiveDraft(undefined, { forFinalSave: true, ...editorOpAbortOptions(token) });
      if (isEditorOpStale(token)) return;
      const next = await saveActiveDocumentAs(selected, snapshotRef.current);
      if (isEditorOpStale(token)) return;
      applySnapshot({ ...next, mode: snapshotRef.current.mode }, true);
      refreshActiveTabFromSnapshot(next);
    });
  };

  const activateExportPreview = (request: ExportPreviewRequest) => {
    stashActiveTabDraft();
    const currentActiveTabId = activeTabIdRef.current;
    if (currentActiveTabId !== EXPORT_PREVIEW_TAB_ID) {
      preExportTabIdRef.current = currentActiveTabId;
    }

    const currentTabs = tabsRef.current;
    const nextTabs = currentTabs.some((tab) => tab.id === EXPORT_PREVIEW_TAB_ID)
      ? currentTabs
      : [...currentTabs, createExportPreviewTab()];
    tabsRef.current = nextTabs;
    activeTabIdRef.current = EXPORT_PREVIEW_TAB_ID;
    setExportError(null);
    setExportRequest(request);
    startTransition(() => {
      setTabs(nextTabs);
      setActiveTabId(EXPORT_PREVIEW_TAB_ID);
    });
  };

  const activatePendingAiReview = (request: AiRunRequest) => {
    dismissedAiRequestIdsRef.current.delete(request.requestId);
    const liveDraft = flushWysiwygDraftNow() ?? localDraftRef.current;
    const currentTabs = tabsRef.current.map((tab) =>
      tab.id === request.documentId && tab.kind === 'document'
        ? { ...tab, draft: liveDraft }
        : tab,
    );
    const sourceTab = currentTabs.find(
      (tab) => tab.id === request.documentId && tab.kind === 'document',
    );
    const review = createPendingAiReview(
      request,
      sourceTab?.name ?? snapshotRef.current.activeDocumentName ?? 'Untitled',
    );
    const reviewTab = createAiReviewTab(review);
    const nextTabs = [...currentTabs, reviewTab];

    tabsRef.current = nextTabs;
    activeTabIdRef.current = reviewTab.id;
    startTransition(() => {
      setTabs(nextTabs);
      setActiveTabId(reviewTab.id);
    });
    announceShell('AI request started; Review opened in progress');
  };

  const settleAiReviewFailure = (
    request: AiRunRequest,
    reason: unknown,
  ) => {
    if (dismissedAiRequestIdsRef.current.has(request.requestId)) return;
    const code =
      reason &&
      typeof reason === 'object' &&
      'code' in reason &&
      typeof reason.code === 'string'
        ? reason.code
        : null;
    const status = code === 'cancelled' ? 'cancelled' : 'failed';
    const messageText =
      reason && typeof reason === 'object' && 'message' in reason
        ? String(reason.message)
        : reason instanceof Error
          ? reason.message
          : String(reason);
    const nextTabs = tabsRef.current.map((tab) =>
      tab.kind === 'ai-review' &&
      tab.aiReview?.requestId === request.requestId
        ? {
            ...tab,
            aiReview: settlePendingAiReview(
              tab.aiReview,
              status,
              status === 'cancelled'
                ? 'The AI request was cancelled. Final usage is unavailable.'
                : messageText,
            ),
          }
        : tab,
    );
    tabsRef.current = nextTabs;
    setTabs(nextTabs);
  };

  const activateAiReview = (
    result: AiRunResult,
    request: AiRunRequest,
  ) => {
    if (dismissedAiRequestIdsRef.current.delete(request.requestId)) {
      void aiDiscardResult(request.requestId).catch(() => undefined);
      return;
    }
    const liveDraft = flushWysiwygDraftNow() ?? localDraftRef.current;
    const currentTabs = tabsRef.current.map((tab) =>
      tab.id === request.documentId && tab.kind === 'document'
        ? { ...tab, draft: liveDraft }
        : tab,
    );
    const sourceTab = currentTabs.find(
      (tab) => tab.id === request.documentId && tab.kind === 'document',
    );
    const review = createAiReview(
      request,
      result,
      sourceTab?.name ?? snapshotRef.current.activeDocumentName ?? 'Untitled',
    );
    const reviewTab = createAiReviewTab(review);
    const existingIndex = currentTabs.findIndex((tab) => tab.id === reviewTab.id);
    const nextTabs =
      existingIndex >= 0
        ? currentTabs.map((tab, index) => (index === existingIndex ? reviewTab : tab))
        : [...currentTabs, reviewTab];

    tabsRef.current = nextTabs;
    activeTabIdRef.current = reviewTab.id;
    startTransition(() => {
      setTabs(nextTabs);
      setActiveTabId(reviewTab.id);
    });
    announceShell(
      result.result
        ? 'AI result is ready for review'
        : 'AI result failed local validation',
    );
  };

  const openDocumentExport = (format: ExportFormat) => {
    if (!activeDocumentOpen) return;
    const fresh = flushWysiwygDraftNow();
    activateExportPreview({
      format,
      scope: 'document',
      title: exportBaseName(snapshot.activeDocumentName),
      source: fresh ?? localDraft,
      activeDocumentPath: snapshot.activeDocumentPath,
      targetCount: 1,
    });
  };

  const openWorkspaceExport = async (format: WorkspaceExportFormat) => {
    const rootDir = snapshot.rootDir;
    if (!rootDir) {
      announceShell('Open a workspace to export all Markdown files');
      return;
    }
    const targets = buildWorkspaceExportTargets({
      rootDir,
      workspaceDocuments: snapshot.workspaceDocuments,
      format,
    });
    if (targets.length === 0) {
      announceShell('No Markdown files found to export');
      return;
    }

    const activeTarget = targets.find(
      (target) => target.sourcePath === snapshot.activeDocumentPath,
    );
    if (activeTarget && activeDocumentOpen) {
      const fresh = flushWysiwygDraftNow();
      activateExportPreview({
        format,
        scope: 'workspace',
        title: activeTarget.title,
        source: fresh ?? localDraft,
        activeDocumentPath: activeTarget.sourcePath,
        targetCount: targets.length,
      });
      return;
    }

    const previewTarget = targets[0];
    await withBusy(async () => {
      const [previewFile] = await readTextFiles([previewTarget.sourcePath]);
      if (!previewFile) {
        throw new Error(`Could not read markdown file: ${previewTarget.sourcePath}`);
      }
      activateExportPreview({
        format,
        scope: 'workspace',
        title: previewTarget.title,
        source: previewFile.contents,
        activeDocumentPath: previewTarget.sourcePath,
        targetCount: targets.length,
      });
    }, `Could not prepare workspace ${format.toUpperCase()} export`);
  };

  const handleConfirmExport = async (
    nextStyle: ExportStyle,
    nextImageOptions?: ImageExportOptions,
  ) => {
    const request = exportRequest;
    if (!request) return;
    const style = normalizeExportStyle(nextStyle);
    const paper = resolvePdfPaper(style);
    const selectedImageOptions =
      request.format === 'image'
        ? normalizeImageExportOptions(nextImageOptions ?? imageExportOptions)
        : null;
    setExportStyle(style);
    saveExportStyle(style);
    if (
      (request.format === 'pdf' || request.format === 'image') &&
      (settings.pdfPaperSize !== style.paperSize ||
        settings.pdfPaperOrientation !== style.paperOrientation ||
        settings.pdfPaperWidthMm !== style.paperWidthMm ||
        settings.pdfPaperHeightMm !== style.paperHeightMm)
    ) {
      handleSettingsChange({
        ...settings,
        pdfPaperSize: style.paperSize,
        pdfPaperOrientation: style.paperOrientation,
        pdfPaperWidthMm: style.paperWidthMm,
        pdfPaperHeightMm: style.paperHeightMm,
      });
    }

    const formatLabel = selectedImageOptions
      ? imageFormatLabel(selectedImageOptions.format)
      : request.format.toUpperCase();
    const fallback =
      request.scope === 'workspace'
        ? `Could not export workspace to ${formatLabel}`
        : `Could not export as ${formatLabel}`;

    setExportError(null);
    setSnapshot((current) => setSnapshotLastError(current, null));
    await withBusy(async () => {
      if (request.scope === 'document') {
        const imageFileExtension = selectedImageOptions
          ? imageExtension(selectedImageOptions.format)
          : null;
        const imageFilterName = selectedImageOptions
          ? selectedImageOptions.format === 'webp'
            ? 'WebP Image'
            : `${imageFormatLabel(selectedImageOptions.format)} Image`
          : null;
        const selected = await saveDialog(
          request.format === 'html'
            ? {
                defaultPath: `${request.title}.html`,
                filters: [{ name: 'HTML', extensions: ['html'] }],
              }
            : request.format === 'pdf'
              ? {
                  defaultPath: defaultPdfExportPath(
                    request.activeDocumentPath,
                    snapshot.activeDocumentName,
                  ),
                  filters: [{ name: 'PDF', extensions: ['pdf'] }],
                }
              : {
                  defaultPath: defaultPdfExportPath(
                    request.activeDocumentPath,
                    snapshot.activeDocumentName,
                  ).replace(/\.pdf$/i, `.${imageFileExtension}`),
                  filters: [
                    {
                      name: imageFilterName ?? 'Image',
                      extensions: [imageFileExtension ?? 'png'],
                    },
                  ],
                },
        );
        if (typeof selected !== 'string') return;

        const html = await buildExportHtml({
          title: request.title,
          source: request.source,
          activeDocumentPath: request.activeDocumentPath,
          renderMode:
            request.format === 'pdf'
              ? 'paged'
              : request.format === 'image'
                ? selectedImageOptions?.layout === 'long'
                  ? 'continuous'
                  : 'paged'
                : 'html',
          style,
        });
        if (request.format === 'html') {
          await exportTextFile(selected, html);
        } else if (request.format === 'pdf') {
          await exportPdfFile(
            selected,
            html,
            paper.widthMm,
            paper.heightMm,
          );
        } else {
          if (!selectedImageOptions) {
            throw new Error('Image export options are unavailable');
          }
          const result = await exportImageFile({
            path: selected,
            html,
            format: selectedImageOptions.format,
            layout: selectedImageOptions.layout,
            scale: selectedImageOptions.scale,
            quality: selectedImageOptions.quality,
            paperWidthMm: paper.widthMm,
            paperHeightMm: paper.heightMm,
            backgroundColor: style.backgroundColor,
          });
          if (result.paths.length === 0) {
            throw new Error('The image renderer did not return an output path');
          }
          setImageExportOptions(selectedImageOptions);
          saveImageExportPreferences(selectedImageOptions);
          await handleCloseTab(EXPORT_PREVIEW_TAB_ID, {
            suppressActiveTabAnnouncement: true,
          });
          announceShell(
            result.paths.length === 1
              ? `Exported ${formatLabel} to ${result.paths[0]}`
              : `Exported ${result.paths.length} ${formatLabel} images to ${result.paths.join(', ')}`,
          );
          return;
        }
        announceShell(`Exported ${formatLabel} to ${selected}`);
        await handleCloseTab(EXPORT_PREVIEW_TAB_ID);
        return;
      }

      const rootDir = snapshot.rootDir;
      if (!rootDir) {
        throw new Error('The workspace is no longer open');
      }
      if (request.format === 'image') {
        throw new Error('Workspace image export is not supported');
      }
      const targets = buildWorkspaceExportTargets({
        rootDir,
        workspaceDocuments: snapshot.workspaceDocuments,
        format: request.format,
      });
      if (targets.length === 0) {
        throw new Error('No Markdown files found to export');
      }
      const sources = await readTextFiles(targets.map((target) => target.sourcePath));
      const sourceByPath = new Map(sources.map((file) => [file.path, file.contents]));
      const files = await Promise.all(
        targets.map(async (target) => {
          const source =
            target.sourcePath === request.activeDocumentPath
              ? request.source
              : sourceByPath.get(target.sourcePath);
          if (source == null) {
            throw new Error(`Could not read markdown file: ${target.sourcePath}`);
          }
          const html = await buildExportHtml({
            title: target.title,
            source,
            activeDocumentPath: target.sourcePath,
            renderMode: request.format === 'pdf' ? 'paged' : 'html',
            style,
          });
          return { target, html };
        }),
      );

      if (request.format === 'html') {
        await exportTextFiles(
          files.map(({ target, html }) => ({
            path: target.outputPath,
            contents: html,
          })),
        );
      } else {
        await exportPdfFiles(
          files.map(({ target, html }) => ({
            path: target.outputPath,
            html,
            paperWidthMm: paper.widthMm,
            paperHeightMm: paper.heightMm,
          })),
        );
      }
      announceShell(`Exported ${files.length} ${formatLabel} files to ${rootDir}/exports`);
      await handleCloseTab(EXPORT_PREVIEW_TAB_ID);
    }, fallback, setExportError);
  };

  const autoSaveEligibility = resolveAutoSaveEligibility({
    autoSave: settings.autoSave,
    busy,
    activeDocumentOpen,
    activeDocumentPath: snapshot.activeDocumentPath,
    hasUnsavedChanges,
  });

  const triggerAutoSave = useEffectEvent(() => {
    if (!autoSaveEligibility.shouldRun) return;
    void handleSave();
  });

  useEffect(() => {
    if (!autoSaveEligibility.shouldRun) return;

    const timer = window.setTimeout(() => {
      triggerAutoSave();
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    settings.autoSave,
    activeDocumentOpen,
    snapshot.activeDocumentPath,
    hasUnsavedChanges,
    autoSaveEligibility.shouldRun,
    localDraft,
  ]);

  // Resolve the scroll element the minimap should mirror. For Source / Split
  // we want CodeMirror's scrollDOM (the cm-scroller); for WYSIWYG we want the
  // outer pane wrapper. Re-runs whenever the editor instance, the active
  // document, or the current mode change.
  useEffect(() => {
    if (!settings.showMinimap || !activeDocumentOpen) {
      setMinimapScrollEl(null);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      if (currentMode === 'Wysiwyg') {
        const pane = document.querySelector<HTMLElement>(
          '[data-testid="editor-surface-wysiwyg"]',
        );
        setMinimapScrollEl(pane);
        return;
      }
      const scroll = sourceEditorViewRef.current?.scrollDOM ?? null;
      setMinimapScrollEl(scroll);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [currentMode, activeDocumentOpen, settings.showMinimap, editor]);

  // Cursor handoff between WYSIWYG ↔ Source on mode change. Uses the markdown
  // character offset of the cursor as the canonical position — both editors
  // map cleanly to/from it, so the cursor lands on the *exact same character*
  // after a mode switch. The earlier line+column scheme would drift by a line
  // at the end of a document because the WYSIWYG TrailingNode adds an empty
  // paragraph that doesn't exist in the markdown source (so e.g. "end of doc"
  // in WYSIWYG was line N+1 col 1 in the conversion, then clamped to source
  // end ≠ source's actual line N).
  useEffect(() => {
    const previousMode = previousModeForCursorRef.current;
    previousModeForCursorRef.current = currentMode;
    if (previousMode === currentMode) return;
    if (!activeDocumentOpen) return;

    const editorInstance = editorInstanceRef.current;
    // Resolve the cursor's markdown offset in the mode we're *leaving*.
    //
    // For WYSIWYG we consult three sources in order of trust:
    //   1. The cached (line, column) the selection-update handler captured
    //      on every Tiptap selection change. This is the only path that
    //      uses ProseMirror's `state.selection.head` at the moment the
    //      caret last moved, so it can't be perturbed by intermediate
    //      transactions (flushWysiwygDraftNow's blur, the localDraft sync
    //      effect, applyModeOptimistically) between keydown and effect.
    //   2. The cached markdown character offset (same provenance, parallel
    //      data path).
    //   3. A live recomputation via the markdown serialiser as a last
    //      resort — useful right after mount, before any selection event
    //      has populated the refs.
    //
    // The line+column path has a known one-character drift only at the
    // very end of the document when WYSIWYG's TrailingNode appends an
    // empty paragraph that doesn't exist on disk, and we clamp into the
    // source below; mapping mid-document positions is exact. We use it
    // first because the "cursor jumps to offset 0" failures we've seen
    // in production all trace back to the markdown serialiser returning
    // an empty string for some slices, which collapses paths (2)/(3) but
    // leaves (1) intact.
    let markdownOffset: number;
    if (previousMode === 'Wysiwyg') {
      const savedLoc = wysiwygCursorLocationRef.current;
      if (
        savedLoc &&
        Number.isFinite(savedLoc.line) &&
        savedLoc.line >= 1 &&
        Number.isFinite(savedLoc.column) &&
        savedLoc.column >= 1 &&
        (savedLoc.line > 1 || savedLoc.column > 1)
      ) {
        const lineStart = getSourceOffsetForLine(savedLoc.line);
        markdownOffset = lineStart + Math.max(0, savedLoc.column - 1);
      } else {
        const cached = wysiwygCursorOffsetRef.current;
        if (Number.isFinite(cached) && cached > 0) {
          markdownOffset = cached;
        } else {
          const live = wysiwygCursorMarkdownOffset(editorInstance);
          markdownOffset = Number.isFinite(live) && live > 0 ? live : 0;
        }
      }
    } else {
      markdownOffset = sourceMarkdownOffsetFromCurrentSelection();
    }
    if (!Number.isFinite(markdownOffset) || markdownOffset < 0) return;

    // Defer to the next frame so the editor pane that just became visible
    // has measured layout — focus()/setSelection on a display:none element
    // is a silent no-op in Chromium-based webviews.
    const frame = window.requestAnimationFrame(() => {
      if (currentMode === 'Wysiwyg') {
        const incomingEditor = editorInstanceRef.current;
        if (!incomingEditor) return;
        const pos = wysiwygPositionAtMarkdownOffset(incomingEditor, markdownOffset);
        if (pos === null) {
          incomingEditor.chain().focus().run();
          return;
        }
        incomingEditor.chain().focus().setTextSelection(pos).run();
        return;
      }
      // Editor or SplitView — the source pane owns the caret. The markdown
      // offset *is* the CodeMirror offset in normal cases; clamp to keep the
      // caret inside the doc when WYSIWYG's serialized markdown ran longer
      // than the source (e.g. a TrailingNode's extra blank paragraph).
      const clamped = Math.max(0, Math.min(markdownOffset, localDraft.length));
      focusSourceSelection(clamped);
    });
    return () => window.cancelAnimationFrame(frame);
    // We intentionally omit cursorPosition.* and getSourceOffsetForLine —
    // their identity changes on every selection update / draft edit and
    // would re-trigger this effect mid-typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentMode, activeDocumentOpen]);

  // CodeMirror caches its viewport geometry and only re-measures when its
  // ResizeObserver fires. The source pane stays mounted but is hidden with
  // `display:none` in Wysiwyg mode, and WKWebView does NOT fire that observer
  // on a `display:none → block` transition — so returning to Editor/SplitView
  // (or launching straight into Wysiwyg, then switching) can leave CodeMirror
  // painting a stale, collapsed height until a keystroke or scroll forces a
  // measure. That's the intermittent "editor height looks broken" glitch.
  // Force a re-measure once the source pane is visible again; the rAF lets the
  // freshly-shown flex layout settle first (same reason the cursor-handoff
  // effect above defers). Editor↔SplitView is covered too — the source pane's
  // width flips there, so its line wrapping needs a re-measure as well.
  // The Settings tab hides the WHOLE editor column with `display:none` (the
  // same WKWebView observer gap), so its close must also re-measure — while
  // it is open, measuring would read zero rects and poison the height map.
  useEffect(() => {
    if (!activeDocumentOpen) return;
    if (isSettingsTabActive) return;
    if (currentMode !== 'Editor' && currentMode !== 'SplitView') return;
    const view = sourceEditorViewRef.current;
    if (!view) return;
    const frame = window.requestAnimationFrame(() => {
      view.requestMeasure();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [currentMode, activeDocumentOpen, sourceEditorViewToken, isSettingsTabActive]);

  const handleSetMode = useEffectEvent(async (nextMode: EditorMode) => {
    // Always read snapshot/localDraft from the latest state via useEffectEvent
    // so concurrent menu, palette, and keyboard chord paths agree on the truth.
    if (snapshot.mode === nextMode) {
      return;
    }

    // Snapshot the outgoing caret position BEFORE we kick off any state work
    // (the optimistic mode flip and the awaited setMode round-trip can both
    // race with intermediate selection updates). Reading it here, while
    // ProseMirror's state.selection.head is still pointed at whatever the
    // user last clicked / arrowed onto, gives the handoff effect a reliable
    // value to consume — independent of whether onSelectionUpdate happened
    // to fire between the user's caret move and the mode-switch keypress.
    if (snapshot.mode === 'Wysiwyg' && nextMode !== 'Wysiwyg') {
      const ed = editorInstanceRef.current;
      if (ed) {
        const liveLocation = wysiwygCursorSourceLocation(ed);
        if (
          liveLocation &&
          Number.isFinite(liveLocation.line) &&
          liveLocation.line >= 1
        ) {
          wysiwygCursorLocationRef.current = liveLocation;
        }
        const liveOffset = wysiwygCursorMarkdownOffset(ed);
        if (Number.isFinite(liveOffset) && liveOffset > 0) {
          wysiwygCursorOffsetRef.current = liveOffset;
        }
      }
    }

    // Capture any pending WYSIWYG keystrokes before switching — the source
    // editor renders straight from localDraft, so a stale debounce window
    // would briefly flash the pre-typing content after the mode change.
    if (snapshot.mode === 'Wysiwyg') {
      flushWysiwygDraftNow();
    }

    const requestId = modeRequests.begin();
    const previousMode = snapshot.mode;
    applyModeOptimistically(nextMode);

    try {
      const next = await setMode(nextMode);
      if (modeRequests.isStale(requestId)) {
        return;
      }
      applySnapshot({ ...next, mode: nextMode }, true);
    } catch (error) {
      if (modeRequests.isCurrent(requestId)) {
        reportOperationError(error, 'Could not switch editor mode');
        applyModeOptimistically(previousMode);
      }
    }
  });

  const handleSetTheme = async (themeKind: ThemeKind) => {
    const requestId = nextThemeRequest();
    await withBusy(async () => {
      if (settings.themeFollowSystem) {
        handleSettingsChange({ ...settings, themeFollowSystem: false });
      }
      const next = await setTheme(themeKind);
      applyThemeSnapshotIfCurrent(requestId, next);
    });
  };

  const handleFollowSystemTheme = async () => {
    const requestId = nextThemeRequest();
    await withBusy(async () => {
      if (!settings.themeFollowSystem) {
        handleSettingsChange(
          { ...settings, themeFollowSystem: true },
          { syncSystemTheme: false },
        );
      }
      const next = await setTheme(resolveOsTheme());
      applyThemeSnapshotIfCurrent(requestId, next);
    });
  };

  const openKnownDocumentPath = async (
    path: string,
    openPath: (path: string) => Promise<AppSnapshot>,
  ) => {
    // Read live tabs: queued external opens run back to back, before React
    // commits the tab added by the previous one.
    const pathTransition = resolveOpenDocumentPathTransition({
      currentTabs: tabsRef.current,
      path,
    });

    if (pathTransition.kind === 'switchExisting') {
      await switchToTab(pathTransition.activeTabId);
      focusActiveEditor();
      return true;
    }

    const token = nextEditorOpRequest();
    let applied = false;
    await withBusy(async () => {
      stashActiveTabDraft();
      await syncActiveDraftBestEffort(undefined, editorOpAbortOptions(token));
      if (isEditorOpStale(token)) return;
      const opened = await openPath(pathTransition.path);
      if (isEditorOpStale(token)) return;
      const resolution = await resolveOpenedDocumentFromDisk(pathTransition.path, opened);
      if (isEditorOpStale(token)) return;
      applyOpenedDocumentResolution(resolution);
      applied = true;
    });

    // Clicking a file in the Explorer sidebar should leave the caret in the
    // editor, not on the tree row — same UX as Cmd+N / Cmd+O.
    if (!applied || isEditorOpStale(token)) return false;
    focusActiveEditor();
    return true;
  };

  const handleOpenWorkspaceDocument = async (path: string) => {
    await openKnownDocumentPath(path, openWorkspaceDocument);
  };

  const handleOpenRecentDocument = async (path: string) => {
    await openKnownDocumentPath(path, openDocument);
  };

  const handleToggleWorkspaceFolder = useCallback((key: string) => {
    setCollapsedFolderKeys((current) => toggleWorkspaceFolderKey(current, key));
  }, []);

  const handleCollapseWorkspaceFolders = useCallback(() => {
    setCollapsedFolderKeys(collectWorkspaceFolderKeys(workspaceTree));
  }, [workspaceTree]);

  const handleOpenWorkspaceTreeFile = useEffectEvent((path: string) => {
    void handleOpenWorkspaceDocument(path);
  });

  // Switch to an existing tab. Stashes the outgoing tab's draft, drives Rust's
  // active document to the target's path (or a fresh untitled), then restores
  // the target tab's previously stashed draft as the live editor content.
  const switchToTab = useEffectEvent(async (targetId: string) => {
    const transition = resolveSwitchTabTransition({ tabs, activeTabId, targetId });
    if (transition.kind === 'noop') return;
    const target = transition.target;

    const token = nextEditorOpRequest();
    await withBusy(async () => {
      stashActiveTabDraft();
      await syncActiveDraftBestEffort(undefined, editorOpAbortOptions(token));
      if (isEditorOpStale(token)) return;

      try {
        if (
          transition.kind === 'activateSettings' ||
          transition.kind === 'activateExportPreview' ||
          transition.kind === 'activateAiReview'
        ) {
          // Settings, Export Preview, and AI Review are UI-only surfaces — stay on the
          // current snapshot but hand the active-tab pointer to the UI tab so
          // the editor area swaps without re-opening the underlying document.
          if (transition.kind === 'activateExportPreview') {
            preExportTabIdRef.current = activeTabIdRef.current;
          }
          activeTabIdRef.current = transition.target.id;
          setActiveTabId(transition.target.id);
          return;
        }
        if (transition.kind === 'activateMissing') {
          // Missing files: stay on the empty editor; do not call into Rust.
          activeTabIdRef.current = transition.target.id;
          setActiveTabId(transition.target.id);
          localDraftRef.current = '';
          setLocalDraft('');
          return;
        }
        // Switching tabs is not a visit-trail navigation — don't record it.
        if (transition.kind === 'openPath') {
          historySkipPathRef.current = transition.path;
        }
        if (transition.kind === 'openPath') {
          // Activating an existing document intentionally returns its cached
          // buffer so an unsaved draft is never discarded. A clean tab has no
          // draft to protect, so immediately replace that cache with a fresh
          // disk read before it reaches the editor surface.
          let activated: AppSnapshot;
          try {
            activated = await openDocument(transition.path);
          } catch {
            if (isEditorOpStale(token)) return;
            // Only a failure to activate the file itself means this tab is
            // missing. Later disk verification/reload failures must preserve
            // any draft already stored in the tab.
            setTabs((prev) => markDocumentTabMissing(prev, target.id));
            activeTabIdRef.current = target.id;
            setActiveTabId(target.id);
            localDraftRef.current = '';
            setLocalDraft('');
            return;
          }
          if (isEditorOpStale(token)) return;

          const targetHasLocalEdits = isDocumentTabDirty(target, {
            activeTabId: null,
            localDraft: target.draft,
          });
          const backendHasLocalEdits = activated.activeDocumentDirty;
          if (!targetHasLocalEdits && !backendHasLocalEdits) {
            let reloaded: AppSnapshot;
            try {
              const reloadSnapshot = await reloadActiveDocumentFromDisk({
                path: transition.path,
                expectedSource: activated.activeDocumentSource ?? '',
                expectedDirty: activated.activeDocumentDirty,
              });
              reloaded = { ...activated, ...reloadSnapshot, mode: activated.mode };
            } catch (error) {
              if (isEditorOpStale(token)) return;
              applySnapshot(activated);
              activeTabIdRef.current = target.id;
              startTransition(() => {
                setActiveTabId(target.id);
                setTabs((prev) =>
                  refreshActiveDocumentTabFromSnapshot({
                    tabs: prev,
                    activeTabId: target.id,
                    snapshot: activated,
                  }),
                );
              });
              if (isReloadDocumentPreconditionError(error)) {
                externalConflictPathsRef.current.add(transition.path);
                applyExternalChangeState(
                  externalChangeDetectedState(activated.activeDocumentName),
                );
              } else {
                const reason = error instanceof Error ? error.message : String(error);
                applyExternalChangeState(
                  externalChangeVerificationErrorState(activated.activeDocumentName, reason),
                );
              }
              return;
            }
            if (isEditorOpStale(token)) return;
            if (reloaded.activeDocumentPath) {
              externalConflictPathsRef.current.delete(reloaded.activeDocumentPath);
            }
            applySnapshot(reloaded);
            activeTabIdRef.current = target.id;
            // Commit the tab with applySnapshot's transition so it never shows
            // as active (and dirty) over the previous document's text.
            startTransition(() => {
              setActiveTabId(target.id);
              setTabs((prev) =>
                refreshActiveDocumentTabFromSnapshot({
                  tabs: prev,
                  activeTabId: target.id,
                  snapshot: reloaded,
                }),
              );
            });
            return;
          }

          // A dirty tab keeps its local draft. Check the disk only after the
          // cached buffer is active, then surface a conflict instead of
          // replacing the user's text.
          const draftToRestore = targetHasLocalEdits
            ? target.draft
            : (activated.activeDocumentSource ?? target.draft);
          applySnapshot(activated, true);
          activeTabIdRef.current = target.id;
          setActiveTabId(target.id);
          localDraftRef.current = draftToRestore;
          setLocalDraft(draftToRestore);
          setTabs((prev) =>
            prev.map((tab) =>
              tab.id === target.id && tab.kind === 'document'
                ? {
                    ...tab,
                    name: activated.activeDocumentName ?? tab.name,
                    path: activated.activeDocumentPath ?? tab.path,
                    draft: draftToRestore,
                    missing: false,
                  }
                : tab,
            ),
          );

          let changed: boolean;
          try {
            changed =
              externalConflictPathsRef.current.has(transition.path) ||
              (await hasActiveDocumentExternalChanges());
          } catch (error) {
            if (isEditorOpStale(token)) return;
            const reason = error instanceof Error ? error.message : String(error);
            applyExternalChangeState(
              externalChangeVerificationErrorState(activated.activeDocumentName, reason),
            );
            return;
          }
          if (isEditorOpStale(token)) return;
          if (changed) {
            externalConflictPathsRef.current.add(transition.path);
            applyExternalChangeState(
              externalChangeDetectedState(activated.activeDocumentName),
            );
          }
          return;
        }

        const next = await newDocument();
        if (isEditorOpStale(token)) return;
        // preserveDraft so we can immediately swap to the stashed draft.
        applySnapshot(next, true);
        activeTabIdRef.current = target.id;
        setActiveTabId(target.id);
        localDraftRef.current = target.draft;
        setLocalDraft(target.draft);
        setTabs((prev) =>
          refreshSwitchedDocumentTabFromSnapshot({
            tabs: prev,
            targetId: target.id,
            snapshot: next,
          }),
        );
      } catch (error) {
        if (isEditorOpStale(token)) return;
        const reason = error instanceof Error ? error.message : String(error);
        applyExternalChangeState(
          externalChangeVerificationErrorState(target.name, reason),
        );
      }
    });
  });

  const handleApplyAiReview = useEffectEvent(
    async (review: AiReview, markdown: string) => {
      const sourceTab = tabsRef.current.find(
        (tab) =>
          tab.id === review.sourceDocumentId && tab.kind === 'document',
      );
      if (!sourceTab || sourceTab.draft !== review.sourceSnapshot) {
        announceShell(
          'AI changes were not applied because the source document changed',
        );
        return;
      }

      await switchToTab(sourceTab.id);
      const currentSourceTab = tabsRef.current.find(
        (tab) =>
          tab.id === review.sourceDocumentId && tab.kind === 'document',
      );
      if (
        activeTabIdRef.current !== review.sourceDocumentId ||
        !currentSourceTab ||
        currentSourceTab.draft !== review.sourceSnapshot ||
        localDraftRef.current !== review.sourceSnapshot ||
        snapshotRef.current.activeDocumentPath !== currentSourceTab.path
      ) {
        announceShell(
          'AI changes were not applied because the source document changed',
        );
        return;
      }

      await withBusy(async () => {
        const next = await replaceActiveDocumentSource(markdown, snapshotRef.current);
        applySnapshot(next);
        const nextTabs = tabsRef.current.map((tab) =>
          tab.id === sourceTab.id && tab.kind === 'document'
            ? { ...tab, draft: markdown, missing: false }
            : tab,
        );
        tabsRef.current = nextTabs;
        setTabs(nextTabs);
      }, 'Could not apply AI changes');
      announceShell('AI changes applied to the source document');
      focusActiveEditor();
    },
  );

  const handleOpenAiProposalAsDocument = useEffectEvent(
    async (markdown: string) => {
      const token = nextEditorOpRequest();
      await withBusy(async () => {
        const created = await newDocument();
        if (isEditorOpStale(token)) return;
        applySnapshot(created);
        upsertActiveTabFromSnapshot(created);
        const documentTabId = activeTabIdRef.current;
        if (!documentTabId) return;

        const next = await replaceActiveDocumentSource(markdown, snapshotRef.current);
        if (isEditorOpStale(token)) return;
        applySnapshot(next);
        const nextTabs = tabsRef.current.map((tab) =>
          tab.id === documentTabId && tab.kind === 'document'
            ? { ...tab, draft: markdown }
            : tab,
        );
        tabsRef.current = nextTabs;
        setTabs(nextTabs);
      }, 'Could not open AI result as a document');
      if (isEditorOpStale(token)) return;
      announceShell('AI result opened as a new untitled document');
      focusActiveEditor();
    },
  );

  const handleRerunAiReview = useEffectEvent(async (review: AiReview) => {
    if (review.origin.kind === 'localAgent' && currentMode !== 'Wysiwyg') {
      announceShell('AI editing is available in WYSIWYG mode only');
      return;
    }
    const sourceTab = tabsRef.current.find(
      (tab) =>
        tab.id === review.sourceDocumentId && tab.kind === 'document',
    );
    if (sourceTab) {
      if (review.origin.kind === 'localAgent' && review.localAgentContext) {
        pendingLocalAgentRerunRef.current = {
          sourceDocumentId: sourceTab.id,
          snapshot: review.localAgentContext.snapshot,
          request: review.localAgentContext.request,
          documentLabel: review.sourceDocumentName,
        };
      }
      await switchToTab(sourceTab.id);
    }
    if (review.origin.kind === 'localAgent') {
      const context = review.localAgentContext;
      if (!sourceTab || !context) {
        announceShell(
          'The source document is closed. Reopen it before running the local agent again.',
        );
        return;
      }
      if (activeTabIdRef.current !== sourceTab.id) {
        pendingLocalAgentRerunRef.current = null;
        announceShell('Could not reopen the source document for the local agent');
        return;
      }
      announceShell('Local agent request reopened with its captured target');
      return;
    }
    if (currentMode !== 'Wysiwyg') {
      announceShell('AI Feature is available in WYSIWYG mode only');
      return;
    }
    applySidebarPanelState('ai', 'show');
    announceShell(
      sourceTab
        ? 'AI Feature opened for the current source. Review the request and run again.'
        : 'The source document is closed. Reopen it before running again.',
    );
  });

  const handleCloseTab = useEffectEvent(async (
    targetId: string,
    options: { suppressActiveTabAnnouncement?: boolean } = {},
  ) => {
    if (targetId === EXPORT_PREVIEW_TAB_ID) {
      const currentTabs = tabsRef.current;
      if (!currentTabs.some((tab) => tab.id === EXPORT_PREVIEW_TAB_ID)) {
        setExportError(null);
        setExportRequest(null);
        return;
      }

      const remainingTabs = currentTabs.filter((tab) => tab.id !== EXPORT_PREVIEW_TAB_ID);
      let nextActiveTabId = activeTabIdRef.current;
      if (nextActiveTabId === EXPORT_PREVIEW_TAB_ID) {
        const preferredTabId = preExportTabIdRef.current;
        nextActiveTabId =
          (preferredTabId && remainingTabs.some((tab) => tab.id === preferredTabId)
            ? preferredTabId
            : remainingTabs[remainingTabs.length - 1]?.id) ?? null;
      }

      tabsRef.current = remainingTabs;
      activeTabIdRef.current = nextActiveTabId;
      if (options.suppressActiveTabAnnouncement) {
        lastAnnouncedTabIdRef.current = nextActiveTabId;
      }
      preExportTabIdRef.current = null;
      setExportError(null);
      setExportRequest(null);
      startTransition(() => {
        setTabs(remainingTabs);
        setActiveTabId(nextActiveTabId);
      });
      return;
    }

    const targetTab = tabsRef.current.find((tab) => tab.id === targetId);
    if (targetTab?.kind === 'ai-review' && targetTab.aiReview) {
      if (
        targetTab.aiReview.origin.kind === 'openrouter' &&
        targetTab.aiReview.status === 'running'
      ) {
        const decision = await message(
          'This AI request is still running. Cancel it and close the Review tab?',
          {
            title: WINDOW_TITLE,
            kind: 'warning',
            buttons: {
              yes: 'Cancel request and close',
              no: 'Keep running',
              cancel: 'Keep running',
            },
          },
        );
        if (decision !== 'Cancel request and close') return;
        dismissedAiRequestIdsRef.current.add(targetTab.aiReview.requestId);
        await aiCancel(targetTab.aiReview.requestId).catch(() => false);
      }
      if (targetTab.aiReview.origin.kind === 'openrouter') {
        await aiDiscardResult(targetTab.aiReview.requestId).catch(() => undefined);
      }
    }

    const closedTab = snapshotClosedDocumentTab(targetId);
    const transition = resolveCloseTabTransition({
      tabs,
      activeTabId,
      targetId,
      preSettingsDocTabId: preSettingsDocTabIdRef.current,
    });

    switch (transition.kind) {
      case 'missing':
        return;
      case 'clearSurface':
        clearActiveDocumentSurface();
        return;
      case 'closeOnlyRemainingDocument':
        await closeOnlyRemainingTab();
        return;
      case 'setTabs':
        rememberClosedTab(closedTab);
        if (closedTab?.path) {
          externalConflictPathsRef.current.delete(closedTab.path);
        }
        notifyCliWaitClosed(closedTab?.path);
        if (transition.clearPreSettingsDocTabId) {
          preSettingsDocTabIdRef.current = null;
        }
        setTabs(transition.tabs);
        setActiveTabId(transition.activeTabId);
        return;
      case 'switchThenRemove':
        // Pick a neighbor to activate first, then drop the closed tab.
        await switchToTab(transition.switchToTabId);
        rememberClosedTab(closedTab);
        if (closedTab?.path) {
          externalConflictPathsRef.current.delete(closedTab.path);
        }
        notifyCliWaitClosed(closedTab?.path);
        setTabs((prev) => prev.filter((tab) => tab.id !== transition.targetId));
    }
  });

  const handleReopenClosedTab = useEffectEvent(async () => {
    const { closedTab, remainingClosedTabs } = popClosedDocumentTab(
      closedDocumentTabsRef.current,
    );
    if (!closedTab) {
      return;
    }

    // Only dedupe by path for saved files. A closed untitled tab must come
    // back as its own tab — a null-path lookup would steal whichever untitled
    // tab happens to be open instead of restoring the closed draft.
    const existingTab = closedTab.path
      ? findDocumentTabByPath(tabsRef.current, closedTab.path)
      : undefined;
    if (existingTab) {
      setClosedDocumentTabStack(remainingClosedTabs);
      await switchToTab(existingTab.id);
      focusActiveEditor();
      return;
    }

    const token = nextEditorOpRequest();
    await withBusy(async () => {
      stashActiveTabDraft();
      await syncActiveDraftBestEffort(undefined, editorOpAbortOptions(token));
      if (isEditorOpStale(token)) return;

      let restoredTab: DocumentTab;
      let restoredExternalChangeState: ExternalChangeViewState | null = null;
      if (closedTab.path) {
        try {
          const opened = await openDocument(closedTab.path);
          if (isEditorOpStale(token)) return;
          const resolution = await resolveOpenedDocumentFromDisk(
            closedTab.path,
            opened,
            closedTab,
          );
          if (isEditorOpStale(token)) return;
          const preservedDocumentState = resolution.preservedDocumentState;
          const next = resolution.snapshot;
          applySnapshot(next, preservedDocumentState !== null);
          restoredExternalChangeState = resolution.externalChangeState;
          restoredTab = createDocumentTab({
            id: closedTab.id,
            path: next.activeDocumentPath ?? closedTab.path,
            name: next.activeDocumentName ?? closedTab.name,
            source: preservedDocumentState?.source ?? next.activeDocumentSource ?? closedTab.source,
            draft: preservedDocumentState?.draft ?? next.activeDocumentSource ?? closedTab.draft,
          });
        } catch {
          if (isEditorOpStale(token)) return;
          restoredTab = createMissingDocumentTab({
            id: closedTab.id,
            path: closedTab.path,
            name: closedTab.name,
          });
        }
      } else {
        const next = await newDocument();
        if (isEditorOpStale(token)) return;
        applySnapshot(next, true);
        restoredTab = createDocumentTab({
          id: closedTab.id,
          path: next.activeDocumentPath,
          name: next.activeDocumentName ?? closedTab.name,
          source: next.activeDocumentSource ?? closedTab.source,
          draft: closedTab.draft,
        });
      }

      const nextTabs = [...tabsRef.current, restoredTab];
      tabsRef.current = nextTabs;
      activeTabIdRef.current = restoredTab.id;
      closedDocumentTabsRef.current = remainingClosedTabs;
      localDraftRef.current = restoredTab.draft;
      startTransition(() => {
        setTabs(nextTabs);
        setActiveTabId(restoredTab.id);
        setClosedDocumentTabs(remainingClosedTabs);
        setLocalDraft(restoredTab.draft);
      });
      if (restoredExternalChangeState) {
        applyExternalChangeState(restoredExternalChangeState);
      }
    });

    if (isEditorOpStale(token)) return;
    focusActiveEditor();
  });

  // Open (or focus, or close) the Settings tab. Cmd+, and the gear icon both
  // route through here — when the settings tab is already active it toggles
  // closed, matching the old modal toggle behavior.
  const toggleSettingsTab = useEffectEvent(async () => {
    const transition = resolveSettingsTabToggle({ tabs, activeTabId });

    switch (transition.kind) {
      case 'closeExisting':
        await handleCloseTab(transition.targetId);
        return;
      case 'activateExisting':
        preSettingsDocTabIdRef.current = transition.preSettingsDocTabId;
        setActiveTabId(transition.activeTabId);
        return;
      case 'appendSettings':
        // Stash but do not sync — opening settings keeps the Rust active document
        // exactly as-is so closing settings can restore it without re-opening.
        stashActiveTabDraft();
        preSettingsDocTabIdRef.current = transition.preSettingsDocTabId;
        startTransition(() => {
          setTabs(transition.tabs);
          setActiveTabId(transition.activeTabId);
        });
    }
  });

  const handleNativeMenuCommand = useEffectEvent(async (command: string) => {
    if (busy || sessionExit.lockedRef.current) {
      return;
    }

    const parsedCommand = parseNativeMenuCommand(command);

    switch (parsedCommand.kind) {
      case 'newDocument':
        await handleNewDocument();
        return;
      case 'newWindow':
        await handleNewWindow();
        return;
      case 'openDocument':
        await handleOpenDocument();
        return;
      case 'openWorkspace':
        await handleOpenWorkspace();
        return;
      case 'saveActiveDocument':
        await handleSave();
        return;
      case 'saveActiveDocumentAs':
        await handleSaveAs();
        return;
      case 'reloadActiveDocument':
        await handleReloadActiveDocumentCommand();
        return;
      case 'closeWindow':
        await handleCloseTabOrWindow();
        return;
      case 'quitApp':
        await handleQuitCommand();
        return;
      case 'setMode':
        await handleSetMode(parsedCommand.mode);
        return;
      case 'openRecentDocument':
        await handleOpenRecentDocument(parsedCommand.path);
        return;
      default:
    }
  });

  useEffect(() => {
    const handleKeyboardShortcut = (event: KeyboardEvent) => {
      if (sessionExit.lockedRef.current) {
        event.preventDefault();
        return;
      }
      if (busy) {
        return;
      }
      if (event.isComposing || event.key === 'Process') {
        return;
      }

      const surfaceFocusShortcut = resolveSurfaceFocusShortcut(event);
      if (surfaceFocusShortcut) {
        event.preventDefault();
        if (surfaceFocusShortcut.kind === 'focusEditor') {
          focusEditorSurface();
        } else {
          focusTerminalPanel();
        }
        return;
      }

      const terminalShortcutAction = resolveTerminalPanelShortcut(event, {
        terminalOpen: isTerminalOpen,
        focusInsideTerminal: terminalHasFocus || isFocusInsideTerminal(),
      });
      if (terminalShortcutAction) {
        event.preventDefault();
        if (terminalShortcutAction.kind === 'closeTerminal') {
          closeTerminalPanel();
        } else {
          toggleTerminalPanel();
        }
        return;
      }

      const closeFindShortcutAction = resolveFindShortcutAction(event, {
        activeDocumentOpen,
        findReplaceOpen: isFindReplaceOpenRef.current,
        focusInsideExplorer: false,
        isSidebarOpen,
        sidebarPanel,
      });
      if (closeFindShortcutAction?.kind === 'closeFindReplace') {
        event.preventDefault();
        setIsFindReplaceOpen(false);
        return;
      }

      // Resolve a pending Cmd+K chord (Cmd+K → Cmd+W/E/S, with or without the
      // second Cmd held). This must run before single-key handlers so the
      // second stroke is not consumed by, e.g., the Cmd+W close-window shortcut.
      if (chordPrefixActiveRef.current) {
        const chordResolution = resolveModeChord(event);
        if (chordResolution.kind === 'pendingModifier') {
          return;
        }
        clearChordPrefix();
        if (chordResolution.kind === 'cancel') {
          return;
        }
        event.preventDefault();
        void handleSetMode(chordResolution.mode);
        return;
      }

      // Option+Z toggles Word Wrap (VS Code convention). preventDefault stops
      // macOS from inserting the `Ω` that Option+Z would otherwise produce.
      if (resolveWordWrapShortcut(event)) {
        event.preventDefault();
        handleSettingsChange({
          ...settings,
          editorLineWrap: !settings.editorLineWrap,
        });
        return;
      }

      const shellShortcutAction = resolveShellShortcutAction(
        event,
        {
          activeDocumentOpen,
          isSidebarOpen,
          sidebarPanel,
        },
        shellBindings,
      );
      if (shellShortcutAction.kind !== 'none') {
        event.preventDefault();
        switch (shellShortcutAction.kind) {
          case 'closeTabOrWindow':
            void handleCloseTabOrWindow();
            return;
          case 'newDocument':
            void handleNewDocument();
            return;
          case 'newWindow':
            void handleNewWindow();
            return;
          case 'openDocument':
            void handleOpenDocument();
            return;
          case 'openOutlinePanel':
            handleOpenOutlinePanel();
            return;
          case 'openWorkspace':
            void handleOpenWorkspace();
            return;
          case 'quit':
            void handleQuitCommand();
            return;
          case 'reopenClosedTab':
            void handleReopenClosedTab();
            return;
          case 'runAiOnSelection':
            openAiForCurrentSelection();
            return;
          case 'save':
            void handleSave();
            return;
          case 'saveAs':
            void handleSaveAs();
            return;
          case 'showExplorerPanel':
            handleShowExplorerPanel();
            focusExplorerTree();
            return;
          case 'toggleCommandPalette':
            setIsCommandPaletteOpen((prev) => !prev);
            return;
          case 'toggleAiFeature':
            handleOpenAiPanel();
            return;
          case 'toggleDocumentStats':
            setIsDocumentStatsOpen((prev) => !prev);
            return;
          case 'toggleQuickOpen':
            setIsQuickOpenOpen((prev) => !prev);
            return;
          case 'toggleSettingsTab':
            void toggleSettingsTab();
            return;
          case 'toggleShortcuts':
            setIsShortcutsOpen((prev) => !prev);
            return;
          case 'toggleSidebar':
            handleToggleSidebar();
            return;
          case 'toggleTypewriterMode':
            handleSettingsChange({
              ...settings,
              typewriterModeEnabled: !settings.typewriterModeEnabled,
            });
            return;
          case 'toggleFocusMode':
            handleSettingsChange({
              ...settings,
              focusModeEnabled: !settings.focusModeEnabled,
            });
            return;
          case 'toggleTableViewMode':
            handleSettingsChange({
              ...settings,
              tableViewMode: settings.tableViewMode === 'inline' ? 'normal' : 'inline',
            });
            return;
          default:
        }
        return;
      }

      const findShortcutAction = resolveFindShortcutAction(event, {
        activeDocumentOpen,
        findReplaceOpen: isFindReplaceOpenRef.current,
        focusInsideExplorer: isFocusInsideExplorer(),
        isSidebarOpen,
        sidebarPanel,
      });
      if (findShortcutAction) {
        event.preventDefault();
        switch (findShortcutAction.kind) {
          case 'focusExplorerFilter':
            focusExplorerFilter();
            return;
          case 'focusSearchPanel':
            handleFocusSearchPanel();
            return;
          case 'openFind':
            openFindReplace(false);
            return;
          case 'openReplace':
            openFindReplace(true);
            return;
          case 'toggleSidebar':
            handleToggleSidebar();
            return;
          default:
        }
        return;
      }

      // Cmd+- / Cmd+= (a.k.a. Cmd++) adjust the editor font size, modifying
      // the same `editorFontSize` value the Settings panel exposes. We match
      // on `event.code` for layout independence: on macOS/KR keyboards the
      // `-` and `=` glyphs sit at Minus/Equal regardless of typed character,
      // and Cmd+Shift+= (the "+" combo) reports Equal as well. The change
      // routes through handleSettingsChange so it is persisted via
      // save_settings — no separate codepath.
      const editorFontSizeShortcut = resolveEditorFontSizeShortcut(event);
      if (editorFontSizeShortcut) {
        event.preventDefault();
        const { current, next } = resolveEditorFontSizeAdjustment(
          settings.editorFontSize,
          editorFontSizeShortcut.kind,
        );
        if (next !== current) {
          handleSettingsChange({ ...settings, editorFontSize: next });
        }
        return;
      }

      // Cmd+Shift+] / Cmd+Shift+[ → next / previous tab (wrapping). Users see
      // these as ⌘} / ⌘{ since `{` and `}` are Shift-bracket on US/KR layouts.
      // Ctrl+Shift+PageUp / PageDown → move active tab left / right (no wrap),
      // matching VS Code "Move Editor Left/Right".
      // Cmd+1..9 → tab index 0..8 and returns focus to the editor surface.
      const tabShortcut = resolveTabShortcut(event);
      if (tabShortcut) {
        event.preventDefault();
        const tabAction = resolveTabShortcutAction({ shortcut: tabShortcut, tabs, activeTabId });
        if (tabAction.kind === 'selectTab') {
          if (tabAction.targetId !== activeTabId) {
            void switchToTab(tabAction.targetId);
          }
          if (tabAction.focusEditor) {
            focusActiveEditor();
          }
        } else if (tabAction.kind === 'moveActive' && activeTabId) {
          setTabs((prev) => moveTab(prev, activeTabId, tabAction.direction));
        }
        return;
      }

      // ⌘[ / ⌘] → Back / Forward through the document visit trail (Chrome-style).
      const historyNav = resolveHistoryNavShortcut(event);
      if (historyNav) {
        event.preventDefault();
        navigateHistory(historyNav);
        return;
      }

      // Cmd+K starts a chord. Subsequent Cmd+W/E/S (or plain w/e/s) selects a view mode.
      if (matchesShortcut(event, 'k')) {
        event.preventDefault();
        clearChordPrefix();
        chordPrefixActiveRef.current = true;
        chordPrefixTimerRef.current = window.setTimeout(() => {
          chordPrefixActiveRef.current = false;
          chordPrefixTimerRef.current = null;
        }, CHORD_PREFIX_TIMEOUT_MS);
        return;
      }

      // Cmd+0 toggles between the Explorer and the active editor. When Outline
      // is already visible, it focuses the Outline rows instead of replacing
      // the current sidebar panel with Explorer. When focus is already inside
      // the Explorer or the workspace Search panel, Cmd+0 sends focus back to
      // the active editor surface (whose selection is the remembered cursor).
      const focusToggleShortcut = resolveFocusToggleShortcut(event, {
        isSidebarOpen,
        sidebarPanel,
        focusInsideExplorer: isFocusInsideExplorer(),
        focusInsideSearch: isFocusInsideSearch(),
      });
      if (focusToggleShortcut) {
        event.preventDefault();
        if (focusToggleShortcut.kind === 'focusOutline') {
          focusOutlineTree();
          return;
        }
        if (focusToggleShortcut.kind === 'focusEditor') {
          focusActiveEditor();
        } else {
          handleShowExplorerPanel();
          focusExplorerTree();
        }
        return;
      }

      // Alt+1 → WYSIWYG, Alt+2 → Editor, Alt+3 → Split-view. macOS Option
      // produces non-ASCII glyphs in event.key (¡/™/£), so match on event.code.
      const modeNumberShortcut = resolveModeNumberShortcut(event);
      if (modeNumberShortcut) {
        event.preventDefault();
        void handleSetMode(modeNumberShortcut.mode);
        return;
      }

    };

    window.addEventListener('keydown', handleKeyboardShortcut);

    return () => {
      window.removeEventListener('keydown', handleKeyboardShortcut);
      clearChordPrefix();
    };
  }, [
    activeTabId,
    busy,
    closeTerminalPanel,
    focusEditorSurface,
    focusTerminalPanel,
    isSidebarOpen,
    isTerminalOpen,
    localDraft,
    settings,
    sidebarPanel,
    snapshot,
    tabs,
    terminalHasFocus,
    toggleTerminalPanel,
  ]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    listen<string>(MENU_COMMAND_EVENT, (event) => {
      void handleNativeMenuCommand(event.payload);
    })
      .then((nextUnlisten) => {
        if (cancelled) {
          nextUnlisten();
          return;
        }

        unlisten = nextUnlisten;
      })
      .catch((error) => {
        reportOperationError(error, 'Could not listen for native menu commands');
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // Finder, a second `markdowner` launch, and `mdner --wait` queue documents in
  // Rust. Draining only after this window's session restore settles means the
  // request can neither be lost before the listener exists nor be replaced by
  // the previously viewed document that restoration re-activates.
  const drainPendingExternalOpens = useEffectEvent(() => {
    if (sessionExit.deferWhileLocked(() => { drainPendingExternalOpens(); })) return;
    if ((!startupTabsReadyRef.current && !startupFailed) || externalOpenDrainRef.current) return;
    const drain = (async () => {
      try {
        for (;;) {
          const paths = await takePendingExternalOpens();
          if (paths.length === 0) return;
          for (const path of paths) await openExternalDocument(path);
        }
      } catch (error) {
        reportOperationError(error, 'Could not open the requested document');
      } finally {
        externalOpenDrainRef.current = null;
      }
    })();
    externalOpenDrainRef.current = drain;
  });

  const openExternalDocument = useEffectEvent((path: string) =>
    openKnownDocumentPath(path, openDocument),
  );

  useEffect(() => {
    if (startupTabsReady || startupFailed) drainPendingExternalOpens();
  }, [startupTabsReady, startupFailed]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    listen(EXTERNAL_OPEN_REQUESTED_EVENT, () => {
      drainPendingExternalOpens();
    })
      .then((nextUnlisten) => {
        if (cancelled) {
          nextUnlisten();
          return;
        }

        unlisten = nextUnlisten;
      })
      .catch((error) => {
        reportOperationError(error, 'Could not listen for external file opens');
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    listen<AppSnapshot>(SNAPSHOT_UPDATE_EVENT, (event) => {
      handleExternalSnapshot(event.payload);
    })
      .then((nextUnlisten) => {
        if (cancelled) {
          nextUnlisten();
          return;
        }

        unlisten = nextUnlisten;
      })
      .catch((error) => {
        reportOperationError(error, 'Could not listen for external file opens');
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const handleWindowCloseRequest = useEffectEvent(
    async (event: { preventDefault: () => void }, _target: CloseTarget = 'window') => {
      // Hot exit (VS Code-style): closing the window or quitting never
      // prompts about unsaved changes. Dirty buffers — untitled tabs
      // included — are flushed to the draft backup cache and come back as
      // dirty tabs on the next launch. Only the explicit per-tab close
      // prompt (Cmd+W on the last tab) can still discard content.
      if (busy || sessionExit.lockedRef.current) {
        // An open/save operation is mid-flight; exiting now could tear it.
        event.preventDefault();
        return;
      }

      // Flush any pending WYSIWYG keystrokes so the backup carries the
      // user's last ≤120ms of typing. For other tabs we rely on the
      // already-stashed `tab.draft` set on tab switch (which also flushes).
      while (true) {
        try {
          await sessionExit.prepare();
          if (_target === 'window') await invoke('close_window_session');
          return;
        } catch (error) {
          sessionExit.unlock();
          const reason = error instanceof Error ? error.message : String(error);
          reportOperationError(error, 'Could not save recovery data. Your documents are still open.');
          const decision = await message(
            `Could not save recovery data. Markdowner will stay open to protect your changes.\n\n${reason}`,
            { title: WINDOW_TITLE, kind: 'error', buttons: { ok: 'Retry', cancel: 'Cancel' } },
          );
          if (decision !== 'Retry') {
            event.preventDefault();
            return;
          }
        }
      }
    },
  );

  const handleWindowCloseCommand = async () => {
    const currentWindow = getCurrentWindow();
    let prevented = false;

    await handleWindowCloseRequest({
      preventDefault: () => {
        prevented = true;
      },
    });

    if (!prevented) {
      await currentWindow.destroy();
    }
  };

  // Cmd+W / File → Close:
  // - 0 tabs (nothing open): hide the whole *application* like ⌘H, via the Rust
  //   `hide_app_or_window` command. This returns focus to the previously active
  //   app on macOS instead of leaving Markdowner frontmost with no window. The
  //   app stays in the dock; the Rust `Reopen` handler re-shows the window when
  //   the user clicks the dock icon. Non-macOS platforms hide the window.
  // - Only one untitled tab (Zed-style): close it — after the usual save
  //   prompt if it has content — and then close the window. Markdowner keeps
  //   running; `close_window_keep_app` hides the last window instead of
  //   quitting.
  // - Otherwise: close the active tab. The final saved tab leaves the window
  //   open on the empty document surface after any required dirty confirmation.
  const handleCloseTabOrWindow = useEffectEvent(async () => {
    if (tabs.length === 0) {
      await invoke('hide_app_or_window');
      return;
    }

    if (closesWindowWithLastTab(tabs) && activeTabId === tabs[0].id) {
      if (await closeOnlyRemainingTab()) await closeWindowKeepingApp();
      return;
    }

    const targetId = activeTabId ?? tabs[0]?.id;
    if (targetId) {
      await handleCloseTab(targetId);
    }
  });

  const closeWindowKeepingApp = async () => {
    try {
      const disposition = await invoke<'destroy' | 'hide'>('close_window_keep_app');
      if (disposition === 'destroy') await handleWindowCloseCommand();
    } catch (error) {
      reportOperationError(error, 'Could not close the window');
    }
  };

  const handleQuitCommand = async () => {
    let prevented = false;

    await handleWindowCloseRequest(
      {
        preventDefault: () => {
          prevented = true;
        },
      },
      'app',
    );

    if (!prevented) {
      try {
        await quitApp();
      } catch (error) {
        sessionExit.unlock();
        reportOperationError(error, 'Could not save all windows before quitting. Please retry.');
      }
    }
  };

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    getCurrentWindow()
      .onCloseRequested(async (event) => {
        await handleWindowCloseRequest(event);
      })
      .then((nextUnlisten) => {
        if (cancelled) {
          nextUnlisten();
          return;
        }

        unlisten = nextUnlisten;
      })
      .catch((error) => {
        reportOperationError(error, 'Could not listen for close requests');
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    getCurrentWindow()
      .onDragDropEvent(async (event) => {
        if (event.payload.type === 'drop') {
          const paths = event.payload.paths;
          if (paths && paths.length > 0) {
            const firstPath = paths[0];
            if (!firstPath) return;
            const existingTab = findDocumentTabByPath(tabsRef.current, firstPath);
            if (existingTab) {
              await switchToTab(existingTab.id);
              focusActiveEditor();
              return;
            }
            const token = nextEditorOpRequest();
            await withBusy(async () => {
              stashActiveTabDraft();
              await syncActiveDraftBestEffort(undefined, editorOpAbortOptions(token));
              if (isEditorOpStale(token)) return;
              const opened = await openDroppedPath(firstPath);
              if (isEditorOpStale(token)) return;
              const openedDocument =
                opened.activeDocumentSource !== null && opened.activeDocumentPath === firstPath;
              if (!openedDocument) {
                applySnapshot(opened, true);
                return;
              }

              const resolution = await resolveOpenedDocumentFromDisk(firstPath, opened);
              if (isEditorOpStale(token)) return;
              applyOpenedDocumentResolution(resolution);
              // Dropping a file is an explicit open — focus the editor like
              // File>Open does. focusActiveEditor is a useEffectEvent, so
              // this mount-time listener still reads the current mode.
              focusActiveEditor();
            });
          }
        }
      })
      .then((nextUnlisten) => {
        if (cancelled) {
          nextUnlisten();
          return;
        }
        unlisten = nextUnlisten;
      })
      .catch((error) => {
        reportOperationError(error, 'Could not listen for dropped files');
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const shellChromeModel = buildShellChromeModel({
    tabs,
    activeTabId,
    dirtyTabIds: tabViewState.dirtyTabIds,
    currentMode,
    themeKind: snapshot.theme.kind,
    busy,
    activeDocumentOpen,
    activeDocumentDirty: snapshot.activeDocumentDirty,
    activeDocumentName: snapshot.activeDocumentName,
    activeDocumentPath: snapshot.activeDocumentPath,
    rootDir: snapshot.rootDir,
    cursorPosition,
    documentStats,
  });
  const { documentMeta, openEditorItems, tabStripItems, statusBarModel } = shellChromeModel;
  const aiOpenDocuments = useMemo<AiDocumentRef[]>(
    () =>
      tabs
        .filter((tab) => tab.kind === 'document' && !tab.missing)
        .map((tab) => ({
          documentId: tab.id,
          path: tab.path,
          label: tab.path ? displayWorkspacePath(tab.path, snapshot.rootDir) : tab.name,
        })),
    [snapshot.rootDir, tabs],
  );
  const aiDocumentSources = useMemo(
    () =>
      Object.fromEntries(
        tabs
          .filter((tab) => tab.kind === 'document' && !tab.missing)
          .map((tab) => [
            tab.id,
            tab.id === activeTabId ? localDraft : tab.draft,
          ]),
      ),
    [activeTabId, localDraft, tabs],
  );
  const sidebarContentRows =
    sidebarPanel === 'files'
      ? visibleWorkspaceTreeRowCount
      : sidebarPanel === 'search'
        ? searchResultRowCount
        : sidebarPanel === 'outline'
          ? outlineItems.length
          : 12;
  const sidebarLayout = resolveSidebarLayoutState({
    isOpen: isSidebarOpen,
    width: sidebarWidth,
    isResizing: isResizingSidebar,
    sidebarContentRows,
  });
  const renderWorkspaceTreeNodes = useCallback(
    () => (
      <WorkspaceTree
        nodes={filteredWorkspaceTree}
        activePath={snapshot.activeDocumentPath}
        collapsedKeys={collapsedFolderKeys}
        filtering={filteringWorkspace}
        onToggleFolder={handleToggleWorkspaceFolder}
        onOpenFile={handleOpenWorkspaceTreeFile}
      />
    ),
    [
      collapsedFolderKeys,
      filteredWorkspaceTree,
      filteringWorkspace,
      handleOpenWorkspaceTreeFile,
      handleToggleWorkspaceFolder,
      snapshot.activeDocumentPath,
    ],
  );
  const quickOpenSignature = buildQuickOpenSignature(snapshot);
  // The signature covers the exact snapshot fields Quick Open needs; other
  // active-document snapshot changes should not rebuild large file lists.
  const quickOpenView = useMemo(
    () => resolveQuickOpenViewState(snapshot),
    [quickOpenSignature],
  );
  const { items: quickOpenItems, workspacePathSet: quickOpenWorkspacePathSet } =
    quickOpenView;

  const handleQuickOpenSelect = (path: string) => {
    if (resolveQuickOpenSelectionKind(path, quickOpenWorkspacePathSet) === 'workspace') {
      void handleOpenWorkspaceDocument(path);
    } else {
      void handleOpenRecentDocument(path);
    }
  };

  const paletteCommands = buildCommandPaletteCommands({
    activeDocumentOpen,
    hasActiveSelection:
      currentMode === 'Wysiwyg' &&
      Boolean(
        editor &&
          editor.state.selection.from !== editor.state.selection.to,
      ),
    aiEditingAvailable: currentMode === 'Wysiwyg',
    hasActiveDocumentPath: snapshot.activeDocumentPath != null,
    hasWorkspaceRoot: snapshot.rootDir != null,
    terminalOpen: isTerminalOpen,
    updateAvailable: updateCheck.info?.available ?? false,
    updateChecking: updateCheck.checking,
    updateInstalling: updateCheck.installing,
    latestUpdateVersion: updateCheck.info?.available ? updateCheck.info.latestVersion : null,
    canGoBack: visitHistory.canGoBack(navHistory),
    canGoForward: visitHistory.canGoForward(navHistory),
    settings,
    actions: {
      newDocument: () => void handleNewDocument(),
      openDocument: () => void handleOpenDocument(),
      openWorkspace: () => void handleOpenWorkspace(),
      save: () => void handleSave(),
      saveAs: () => void handleSaveAs(),
      reloadFromDisk: () => void handleReloadActiveDocumentCommand(),
      exportHtml: () => openDocumentExport('html'),
      exportPdf: () => openDocumentExport('pdf'),
      exportImage: () => openDocumentExport('image'),
      exportWorkspaceHtml: () => void openWorkspaceExport('html'),
      exportWorkspacePdfs: () => void openWorkspaceExport('pdf'),
      revealActiveFileInFinder: () => {
        void (async () => {
          const path = snapshot.activeDocumentPath;
          if (!path) {
            announceShell(`Save the file to reveal it in ${fileManagerName()}`);
            return;
          }
          try {
            await revealPathInFinder(path);
          } catch (error) {
            reportOperationError(error, `Could not reveal the file in ${fileManagerName()}`);
          }
        })();
      },
      revealProjectInFinder: () => {
        void (async () => {
          const root = snapshot.rootDir;
          if (!root) {
            announceShell(`Open a workspace to reveal the project in ${fileManagerName()}`);
            return;
          }
          try {
            await openPathInDefaultApp(root);
          } catch (error) {
            reportOperationError(error, `Could not open the project in ${fileManagerName()}`);
          }
        })();
      },
      toggleSidebar: () => handleToggleSidebar(),
      toggleAiFeature: () => handleOpenAiPanel(),
      showExplorerPanel: () => handleShowExplorerPanel(),
      focusExplorerTree,
      focusEditor: focusEditorSurface,
      toggleOutline: () => handleOpenOutlinePanel(),
      openQuickOpen: () => setIsQuickOpenOpen(true),
      navigateBack: () => navigateHistory('back'),
      navigateForward: () => navigateHistory('forward'),
      focusSearchPanel: () => handleFocusSearchPanel(),
      toggleTerminal: toggleTerminalPanel,
      focusTerminal: focusTerminalPanel,
      closeTerminal: closeTerminalPanel,
      openFindReplace,
      setMode: (mode) => void handleSetMode(mode),
      updateSettings: handleSettingsChange,
      openSettings: () => void toggleSettingsTab(),
      openKeymap: () => setIsShortcutsOpen(true),
      installCliLauncher: () => {
        void (async () => {
          try {
            const result = await installCliLauncher();
            announceShell(
              result.alreadyInstalled
                ? `Markdowner CLI already installed in ${result.shellConfigPath}`
                : `Installed Markdowner CLI in ${result.shellConfigPath}`,
            );
          } catch (error) {
            reportOperationError(error, 'Could not install Markdowner CLI launcher');
          }
        })();
      },
      checkForUpdates: () => void updateCheck.checkNow(),
      installLatestUpdate: () => void updateCheck.install(),
      openDocumentStats: () => setIsDocumentStatsOpen(true),
      runAiOnSelection: openAiForCurrentSelection,
      runLocalAgent: openLocalAgentForCurrentTarget,
      setTheme: (themeKind) => void handleSetTheme(themeKind),
      followSystemTheme: () => void handleFollowSystemTheme(),
      importTheme: () => void handleImportTheme(),
      previewCodeBlockTheme: (theme) => setCodeBlockThemePreview(theme),
      setCodeBlockTheme: (theme) => {
        setCodeBlockThemePreview(null);
        handleSettingsChange({ ...settings, codeBlockTheme: theme });
      },
    },
  });

  return (
    <>
    <div
      className="relative flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground"
      inert={sessionExit.locked}
      aria-busy={sessionExit.locked}
      data-diagnostics-enabled={String(settings.diagnosticsEnabled)}
    >
      <div
        data-testid="shell-live-region"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        dir="auto"
        className="sr-only"
      >
        {shellAnnouncement}
      </div>
      <TitleBar
        onStartWindowDrag={handleStartWindowDrag}
        leading={
          isWindowsPlatform() ? (
            <WindowsMenuBar
              refreshKey={`${snapshot.activeDocumentPath ?? ''}:${snapshot.recentDocuments.join('|')}:${snapshot.theme.kind}:${themeMode}:${snapshot.rootDir ?? ''}:${snapshot.mode}`}
              themeMode={themeMode}
              onBeforeOpen={() => {
                wysiwygSelectionRef.current = editor?.state.selection ?? null;
                sourceSelectionRef.current = sourceEditorViewRef.current?.state.selection ?? null;
              }}
              onAction={(id) => {
                const restoreEditor = () => {
                  if (currentMode === 'Editor' || currentMode === 'SplitView') {
                    const view = sourceEditorViewRef.current;
                    const selection = sourceSelectionRef.current;
                    if (view && selection) {
                      view.dispatch({ selection });
                      view.focus();
                    }
                  }
                  if (currentMode !== 'Editor' && editor && wysiwygSelectionRef.current) {
                    editor.commands.setTextSelection({
                      from: wysiwygSelectionRef.current.from,
                      to: wysiwygSelectionRef.current.to,
                    });
                    editor.commands.focus();
                  }
                };
                if (id.startsWith('windows-edit:')) {
                  restoreEditor();
                  if (id === 'windows-edit:paste') {
                    void (async () => {
                      let text = '';
                      try {
                        text = await navigator.clipboard.readText();
                      } catch {
                        text = await invoke<string>('read_clipboard_text').catch(() => '');
                      }
                      if (!text) {
                        text = await invoke<string>('read_clipboard_text').catch(() => '');
                      }
                      restoreEditor();
                      if (currentMode === 'Editor' || currentMode === 'SplitView') {
                        const view = sourceEditorViewRef.current;
                        if (view && text) {
                          const { from, to } = view.state.selection.main;
                          view.dispatch({
                            changes: { from, to, insert: text },
                            selection: { anchor: from + text.length },
                          });
                        }
                      } else if (editor && text) {
                        editor.commands.insertContent(text);
                      }
                    })();
                    return;
                  }
                  const command = id.slice('windows-edit:'.length);
                  if (command === 'select-all') {
                    if (currentMode === 'Editor') sourceEditorViewRef.current?.dispatch({ selection: { anchor: 0, head: sourceEditorViewRef.current.state.doc.length } });
                    else editor?.commands.selectAll();
                    return;
                  }
                  document.execCommand(command === 'select-all' ? 'selectAll' : command);
                  return;
                }
                restoreEditor();
                if (id === 'windows-action:import-theme') void handleImportTheme();
                if (id === 'windows-action:export-html') openDocumentExport('html');
                if (id === 'windows-action:export-pdf') openDocumentExport('pdf');
                if (id === 'windows-action:export-image') openDocumentExport('image');
                if (id === 'windows-action:export-workspace-html') void openWorkspaceExport('html');
                if (id === 'windows-action:export-workspace-pdf') void openWorkspaceExport('pdf');
                if (id === 'windows-action:theme-light') void handleSetTheme('BuiltInLight');
                if (id === 'windows-action:theme-dark') void handleSetTheme('BuiltInDark');
                if (id === 'windows-action:theme-system') void handleFollowSystemTheme();
                if (id === 'windows-action:keyboard-shortcuts') setIsShortcutsOpen(true);
                if (id === 'windows-action:settings') void toggleSettingsTab();
              }}
            />
          ) : null
        }
        menu={
          isWindowsPlatform() ? null : (
          <AppMenu
            className="mr-2"
            busy={busy}
            activeDocumentOpen={activeDocumentOpen}
            hasWorkspaceRoot={snapshot.rootDir != null}
            currentMode={currentMode}
            modeOptions={EDITOR_MODE_OPTIONS}
            themeKind={snapshot.theme.kind}
            themeMode={themeMode}
            onSave={() => void handleSave()}
            onSaveAs={() => void handleSaveAs()}
            onImportTheme={() => void handleImportTheme()}
            onExportHtml={() => openDocumentExport('html')}
            onExportPdf={() => openDocumentExport('pdf')}
            onExportImage={() => openDocumentExport('image')}
            onExportWorkspaceHtml={() => void openWorkspaceExport('html')}
            onExportWorkspacePdfs={() => void openWorkspaceExport('pdf')}
            onSetMode={(mode) => void handleSetMode(mode)}
            onSetTheme={(theme) => void handleSetTheme(theme)}
            onFollowSystemTheme={() => void handleFollowSystemTheme()}
            onShowKeyboardShortcuts={() => setIsShortcutsOpen(true)}
            onOpenSettings={() => void toggleSettingsTab()}
          />
          )
        }
      />
      {updateCheck.bannerVisible && updateCheck.info ? (
        <UpdateBanner
          latestVersion={updateCheck.info.latestVersion}
          releaseUrl={updateCheck.info.releaseUrl}
          onViewRelease={updateCheck.viewRelease}
          actionLabel="Download & Install"
          busy={updateCheck.installing}
          onAction={updateCheck.install}
          onDismiss={updateCheck.dismissBanner}
        />
      ) : manualUpdateCheckInfo ? (
        <UpdateBanner
          variant="current"
          latestVersion={manualUpdateCheckInfo.latestVersion}
          releaseUrl={manualUpdateCheckInfo.releaseUrl}
          onViewRelease={updateCheck.viewRelease}
          onDismiss={() => setManualUpdateCheckInfo(null)}
        />
      ) : null}
      <div
        className={cn(
          'min-h-0 flex-1 grid',
          sidebarLayout.gridShouldAnimate &&
            'transition-[grid-template-columns] duration-300 ease-in-out',
        )}
        style={{ gridTemplateColumns: sidebarLayout.gridTemplateColumns }}
      >
        <ActivityBar
          onOpenSettings={() => void toggleSettingsTab()}
          onOpenSearch={handleToggleSearchPanel}
          onOpenOutline={handleOpenOutlinePanel}
          onOpenAi={currentMode === 'Wysiwyg' ? handleOpenAiPanel : undefined}
          onToggleSidebar={handleOpenFilesPanel}
          isSidebarOpen={isSidebarOpen && sidebarPanel === 'files'}
          isSettingsOpen={isSettingsTabActive}
          isSearchOpen={isSidebarOpen && sidebarPanel === 'search'}
          isOutlineOpen={isSidebarOpen && sidebarPanel === 'outline'}
          isAiOpen={isSidebarOpen && sidebarPanel === 'ai'}
        />
        <SideBar
          panel={sidebarPanel}
          isOpen={isSidebarOpen}
          busy={busy}
          workspaceName={snapshot.rootDir ? displayFileName(snapshot.rootDir) : null}
          workspaceFilter={workspaceFilter}
          onWorkspaceFilterChange={setWorkspaceFilter}
          workspaceTreeLength={workspaceTree.length}
          filteredWorkspaceTreeLength={filteredWorkspaceTree.length}
          openEditors={openEditorItems}
          recentDocuments={snapshot.recentDocuments}
          activeDocumentPath={snapshot.activeDocumentPath}
          rootDir={snapshot.rootDir}
          onNewDocument={() => void handleNewDocument()}
          onOpenDocument={() => void handleOpenDocument()}
          onOpenWorkspace={() => void handleOpenWorkspace()}
          onCollapseWorkspaceFolders={handleCollapseWorkspaceFolders}
          onSelectOpenEditor={(id) => void switchToTab(id)}
          onCloseOpenEditor={(id) => void handleCloseTab(id)}
          onOpenRecentDocument={handleOpenRecentDocument}
          renderWorkspaceTreeNodes={renderWorkspaceTreeNodes}
          displayFileName={displayFileName}
          displayWorkspacePath={displayWorkspacePath}
          outlineItems={outlineItems}
          outlineFontSize={outlinePanelSizing.outlineFontSize}
          outlineRowSpacing={outlinePanelSizing.outlineRowSpacing}
          onSelectOutlineItem={handleSelectOutlineItem}
          searchQuery={searchQuery}
          searchOptions={searchOptions}
          searchResults={searchResults}
          searchBusy={searchBusy}
          searchError={searchError}
          searchHasRun={searchHasRun}
          searchAutoFocusToken={searchFocusToken}
          onSearchQueryChange={handleSearchQueryChange}
          onSearchOptionsChange={handleSearchOptionsChange}
          onRunSearch={() => void handleRunWorkspaceSearch()}
          onSelectSearchMatch={(file, match) => void handleSelectSearchMatch(file, match)}
          aiPanel={
            <AiFeaturePanel
              documentId={
                activeTab?.kind === 'document'
                  ? activeTab.id
                  : snapshot.activeDocumentPath ?? 'active-document'
              }
              source={localDraft}
              documentPath={activeTab?.kind === 'document' ? activeTab.path : null}
              documentLabel={
                activeTab?.kind === 'document' && activeTab.path
                  ? displayWorkspacePath(activeTab.path, snapshot.rootDir)
                  : activeTab?.name ?? 'Current document'
              }
              openDocuments={aiOpenDocuments}
              documentSources={aiDocumentSources}
              workspaceRoot={snapshot.rootDir}
              workspaceDocumentCount={snapshot.workspaceDocuments.length}
              workspaceDocumentPaths={snapshot.workspaceDocuments}
              selection={null}
              settings={settings}
              onSettingsChange={handleSettingsChange}
              onOpenSettings={() => void toggleSettingsTab()}
              onStart={activatePendingAiReview}
              onFailure={settleAiReviewFailure}
              onResult={activateAiReview}
            />
          }
        />
        <SidebarResizeHandle
          width={sidebarWidth}
          layout={sidebarLayout}
          onPointerDown={handleSidebarResizeStart}
          onResetWidth={handleSidebarResetWidth}
          onKeyDown={handleSidebarResizeKeyDown}
        />

      <div className="flex min-h-0 min-w-0 flex-col">
        <Tabs
          items={tabStripItems}
          activeTabId={activeTabId}
          onSelectTab={(id) => void switchToTab(id)}
          onCloseTab={(id) => void handleCloseTab(id)}
          onReorderTab={(sourceId, index) =>
            setTabs((prev) => moveTabToIndex(prev, sourceId, index))
          }
        />
      {isSettingsTabActive ? (
        <SettingsTabContent
          settings={settings}
          onSettingsChange={handleSettingsChange}
          themeKind={snapshot.theme.kind}
          onSetTheme={(theme) => void handleSetTheme(theme)}
          onFollowSystemTheme={() => void handleFollowSystemTheme()}
          updateInfo={updateCheck.info}
          updateActionLabel="Download & Install"
          updateBusy={updateCheck.installing}
          updateChecking={updateCheck.checking}
          updateCheckFailed={updateCheck.checkFailed}
          onUpdateAction={updateCheck.install}
          onCheckForUpdate={updateCheck.checkNow}
          defaultMdHandler={defaultMdHandler}
          defaultMdHandlerBusy={defaultAppPromptBusy}
          onDefaultMdHandlerChange={setDefaultMdHandlerStatus}
        />
      ) : null}
      {exportRequest ? (
        <div
          className={cn(
            'flex min-h-0 min-w-0 flex-1',
            !isExportPreviewTabActive && 'hidden',
          )}
        >
          <ExportPreviewTab
            request={exportRequest}
            initialStyle={exportPreviewInitialStyle}
            appTheme={exportAppTheme}
            appCodeBlockTheme={effectiveCodeBlockTheme}
            busy={busy}
            errorMessage={exportError}
            initialImageOptions={imageExportOptions}
            onCancel={() => void handleCloseTab(EXPORT_PREVIEW_TAB_ID)}
            onConfirm={(style, options) => void handleConfirmExport(style, options)}
          />
        </div>
      ) : null}
      {isAiReviewTabActive && activeAiReview ? (
        <AiReviewTab
          review={activeAiReview}
          currentSource={
            tabs.find(
              (tab) =>
                tab.id === activeAiReview.sourceDocumentId &&
                tab.kind === 'document',
            )?.draft ?? null
          }
          sourcePresent={tabs.some(
            (tab) =>
              tab.id === activeAiReview.sourceDocumentId &&
              tab.kind === 'document',
          )}
          onApply={(markdown) =>
            void handleApplyAiReview(activeAiReview, markdown)
          }
          onRenderSelected={(operationIds) =>
            aiRenderSelectedOperations(activeAiReview.requestId, operationIds)
          }
          onOpenAsDocument={(markdown) =>
            void handleOpenAiProposalAsDocument(markdown)
          }
          onRerun={(review) => void handleRerunAiReview(review)}
        />
      ) : null}
      <div
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col',
          (isSettingsTabActive ||
            isExportPreviewTabActive ||
            isAiReviewTabActive) &&
            'hidden',
        )}
      >
      <EditorArea
        busy={busy}
        errorMessage={errorMessage}
        externalChangeMessage={externalChangeMessage}
        showExternalChangeActions={showExternalChangeActions}
        externalCompareSource={externalCompareSource}
        activeDocumentOpen={activeDocumentOpen}
        currentMode={currentMode}
        onReloadActiveDocument={() => void handleReloadActiveDocument()}
        onKeepLocalChanges={handleKeepLocalChanges}
        onCompareExternalChanges={() => void handleCompareExternalChanges()}
        onHideComparison={() => setExternalCompareSource(null)}
        onNewDocument={() => void handleNewDocument()}
        onOpenDocument={() => void handleOpenDocument()}
        onOpenWorkspace={() => void handleOpenWorkspace()}
        localDraft={deferredLocalDraft}
        syncLocalDraft={localDraft}
        findReplaceBar={
          isFindReplaceOpen ? (
            <FindReplaceBar
              query={findQuery}
              replacement={findReplacement}
              replaceMode={isFindReplaceReplaceMode}
              focusTarget={findFocusRequest.target}
              focusRequestToken={findFocusRequest.token}
              options={findOptions}
              activeMatchNumber={activeFindMatchNumber}
              matchCount={findMatchCount}
              error={findResult.error}
              canReplace={canReplaceFindMatch}
              onQueryChange={handleFindQueryChange}
              onReplacementChange={setFindReplacement}
              onReplaceModeChange={setIsFindReplaceReplaceMode}
              onOptionsChange={handleFindOptionsChange}
              onPreviousMatch={handlePreviousFindMatch}
              onNextMatch={handleNextFindMatch}
              onReplace={handleReplaceFindMatch}
              onReplaceAll={handleReplaceAllFindMatches}
              onClose={() => setIsFindReplaceOpen(false)}
            />
          ) : null
        }
        fontSize={settings.editorFontSize || DEFAULT_SETTINGS.editorFontSize}
        lineHeight={settings.editorLineHeight || DEFAULT_SETTINGS.editorLineHeight}
        fontFamily={settings.editorFontFamily}
        focusModeEnabled={settings.focusModeEnabled}
        typewriterModeEnabled={settings.typewriterModeEnabled}
        lineWrap={settings.editorLineWrap}
        wrapColumn={settings.editorWrapColumn}
        showWrapLine={settings.editorShowWrapLine}
        wordBreakKeepAll={settings.editorWordBreakKeepAll}
        wysiwygCodeBlockWrap={settings.wysiwygCodeBlockWrap}
        splitSourceRef={splitSourceScrollRef}
        splitPreviewRef={splitPreviewScrollRef}
        onSplitSourceScroll={handleSplitSourceScroll}
        onSplitPreviewScroll={handleSplitPreviewScroll}
        onSplitPreviewClick={handleSplitPreviewClick}
        onSourceSurfaceMouseDown={handleSourceSurfaceMouseDown}
        onWysiwygSurfaceMouseDown={handleWysiwygSurfaceMouseDown}
        minimapEnabled={settings.showMinimap}
        minimapScrollEl={minimapScrollEl}
        tableDensity={settings.tableDensity}
        tableViewMode={settings.tableViewMode}
        editorContent={
          <WysiwygEditorChrome
            editor={editor}
            enabled={currentMode === 'Wysiwyg'}
            skillNames={skillTokenNames}
            onAiSelection={handleWysiwygAiSelection}
            aiShortcut={aiSelectionShortcut}
            aiAriaKeyShortcuts={aiSelectionAriaKeyShortcuts}
          />
        }
        sourceEditor={
          <SourceEditorPane
            value={localDraft}
            readOnly={sessionExit.locked}
            extensions={sourceEditorExtensions}
            themeKind={snapshot.theme.kind}
            codeBlockTheme={effectiveCodeBlockTheme}
            codeBlockHighlight={settings.codeBlockHighlight}
            onChange={handleSourceEditorChange}
            onStatistics={handleSourceEditorStatistics}
            onCreateEditor={handleSourceEditorCreate}
            containerRef={sourceEditorContainerRef}
          />
        }
        splitViewPreview={
          <MarkdownPreviewPane
            source={previewSource}
            activeDocumentPath={snapshot.activeDocumentPath}
            skillNames={skillTokenNames}
            highlightSkillTokens={settings.highlightSkillTokens}
          />
        }
      />
      {isTerminalOpen ? (
        <TerminalPanel
          ref={terminalPanelRef}
          fontFamily={settings.terminalFontFamily}
          fontSize={settings.terminalFontSize || DEFAULT_SETTINGS.terminalFontSize}
          height={terminalHeight}
          isResizing={isResizingTerminal}
          onHeightChange={applyTerminalHeight}
          onFocusChange={setTerminalHasFocus}
          onRequestClose={closeTerminalPanel}
          onRequestFocusEditor={focusEditorSurface}
          onResizePointerDown={handleTerminalResizePointerDown}
          workingDirectory={terminalWorkingDirectory}
          shell={settings.terminalShell || null}
        />
      ) : null}
      </div>
      </div>
      </div>
      {aiSelectionSnapshot && aiSelectionPromptOpen ? (
        <AiSelectionPopover
          editor={currentMode === 'Wysiwyg' ? editor : null}
          snapshot={aiSelectionSnapshot}
          settings={settings}
          onClose={closeAiSelectionPrompt}
          onResult={handleAiSelectionResult}
          onLocalAgent={openLocalAgentFromAiSelection}
        />
      ) : null}
      {localAgentSnapshot && localAgentComposerOpen ? (
        <LocalAgentComposer
          editor={currentMode === 'Wysiwyg' ? editor : null}
          key={localAgentComposerSessionId}
          snapshot={localAgentSnapshot}
          documentLabel={localAgentDocumentLabel || 'Untitled'}
          disclosureAccepted={settings.localAgentDisclosureAccepted}
          executablePaths={settings.localAgentExecutablePaths}
          preferredAgent={localAgentPreferredAgent}
          initialInstruction={localAgentInitialInstruction}
          initialTarget={localAgentInitialTarget ?? localAgentSnapshot.kind}
          onDisclosureAcceptedChange={(localAgentDisclosureAccepted) =>
            handleSettingsChange({
              ...settings,
              localAgentDisclosureAccepted,
            })
          }
          onClose={closeLocalAgentComposer}
          onResult={handleLocalAgentResult}
        />
      ) : null}
      <AppOverlays
        quickOpenOpen={isQuickOpenOpen}
        onQuickOpenOpenChange={setIsQuickOpenOpen}
        quickOpenItems={quickOpenItems}
        onQuickOpenSelect={handleQuickOpenSelect}
        commandPaletteOpen={isCommandPaletteOpen}
        onCommandPaletteOpenChange={setIsCommandPaletteOpen}
        commandPaletteCommands={paletteCommands}
        documentStatsOpen={isDocumentStatsOpen}
        onDocumentStatsOpenChange={setIsDocumentStatsOpen}
        documentName={snapshot.activeDocumentName}
        documentPath={snapshot.activeDocumentPath}
        stats={documentStats}
        shortcutsOpen={isShortcutsOpen}
        onShortcutsOpenChange={setIsShortcutsOpen}
        keybindingOverrides={settings.keybindingOverrides}
        onKeybindingOverridesChange={(next) =>
          handleSettingsChange({ ...settings, keybindingOverrides: next })
        }
        defaultAppPromptOpen={defaultAppPromptOpen}
        defaultAppPromptBusy={defaultAppPromptBusy}
        onDefaultAppPromptOpenChange={handleDefaultAppPromptOpenChange}
        onMakeDefaultApp={() => void handleMakeDefaultApp()}
        onSkipDefaultAppPrompt={handleSkipDefaultAppPrompt}
      />

      <StatusBar
        {...statusBarModel}
        updateAvailable={updateCheck.info?.available ?? false}
        onUpdateClick={() => {
          if (!isSettingsTabActive) {
            void toggleSettingsTab();
          }
        }}
      />
      <ImeDebugOverlay />
    </div>
    {sessionExit.locked && (
      <div role="status" className="fixed inset-0 z-[200] flex items-center justify-center bg-background/70">
        <p className="rounded-md border bg-background px-5 py-3 text-sm text-foreground shadow-sm">
          Saving recovery data before closing…
        </p>
      </div>
    )}
    </>
  );
}
