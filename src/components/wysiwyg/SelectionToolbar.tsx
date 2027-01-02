import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import {
  Bold,
  Code,
  Italic,
  Link as LinkIcon,
  Sparkles,
  Strikethrough,
} from 'lucide-react';

import { formatModShortcut } from '@/lib/platform';
import { cn } from '@/lib/utils';
import { publishEditorEvent, subscribeEditorEvent } from '@/lib/editorEvents';
import { useEditorSurfaceClamp } from './useEditorSurfaceClamp';

interface Props {
  editor: Editor | null;
  /** When false, listeners are detached and nothing is rendered. */
  enabled?: boolean;
  onAiSelection?: (selection: { from: number; to: number }) => void;
  aiShortcut?: string;
  aiAriaKeyShortcuts?: string;
}

type Position = { top: number; left: number };

const TOOLBAR_OFFSET_PX = 12;

/** A prosemirror-tables CellSelection carries $anchorCell/$headCell. */
function isCellSelection(selection: unknown): boolean {
  return (
    typeof selection === 'object' &&
    selection !== null &&
    '$anchorCell' in selection &&
    '$headCell' in selection
  );
}

/**
 * Notion-style floating selection toolbar.
 *
 * Renders an inline formatting toolbar above the current text selection. Only
 * visible when a non-empty text selection is active inside the WYSIWYG editor.
 */
export function SelectionToolbar({
  editor,
  enabled = true,
  onAiSelection,
  aiShortcut,
  aiAriaKeyShortcuts,
}: Props) {
  const [visible, setVisible] = useState(false);
  const [position, setPosition] = useState<Position>({ top: 0, left: 0 });
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const selectionRef = useRef<{ from: number; to: number } | null>(null);
  const linkPopupOpenRef = useRef(false);

  const computePosition = useCallback((): Position | null => {
    if (!editor) return null;
    const { state, view } = editor;
    const { from, to, empty } = state.selection;
    if (empty || from === to) return null;
    if (!view.hasFocus() && !window.getSelection()?.toString()) return null;
    // Clicking a link selects it for the link card; formatting buttons on top
    // of that card would compete for the same selection.
    if (linkPopupOpenRef.current) return null;

    // A multi-cell table selection (CellSelection) is structural, not a text
    // run — inline marks across a cell span are meaningless and the table
    // editing toolbar owns this case. Suppress so the two toolbars don't
    // overlap (the formatting toolbar would otherwise sit on top and swallow
    // clicks meant for the table controls).
    if (isCellSelection(state.selection)) return null;

    // Inline marks (bold/italic/strike/inline-code/link) cannot apply inside a
    // code block — ProseMirror's schema forbids it. Showing the toolbar there
    // would offer buttons that silently do nothing on click, which reads as
    // "the editor is broken". Suppress instead.
    if (typeof editor.isActive === 'function' && editor.isActive('codeBlock')) {
      return null;
    }

    // Use ProseMirror coordinates: anchor/head can be in any direction, so we
    // use the start and end of the selection to compute a bounding box.
    let startCoords: { top: number; bottom: number; left: number };
    let endCoords: { top: number; bottom: number; right: number };
    try {
      startCoords = view.coordsAtPos(from);
      endCoords = view.coordsAtPos(to, 1);
    } catch {
      // coordsAtPos can throw briefly while ProseMirror re-measures geometry
      // (e.g. mid-transaction). Hiding the toolbar on that frame is the only
      // safe option — the next selectionUpdate / transaction event will retry.
      return null;
    }

    const top = Math.min(startCoords.top, endCoords.top);
    const left = (startCoords.left + endCoords.right) / 2;

    if (!Number.isFinite(top) || !Number.isFinite(left)) return null;

    selectionRef.current = { from, to };

    return {
      top: top - TOOLBAR_OFFSET_PX,
      left,
    };
  }, [editor]);

  useEffect(() => {
    selectionRef.current = null;
  }, [editor, enabled]);

  // Track active selection. We listen to both ProseMirror updates and native
  // selectionchange to catch mouse-drag releases that don't always emit a
  // selectionUpdate.
  useEffect(() => {
    if (!editor || !enabled) {
      setVisible(false);
      return;
    }
    if (typeof editor.on !== 'function' || typeof editor.off !== 'function') {
      // Test mocks and partially-initialized editors don't implement the event
      // bus — skip silently rather than crashing the render.
      return;
    }

    let frame: number | null = null;
    const schedule = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = null;
        const next = computePosition();
        if (!next) {
          setVisible(false);
          return;
        }
        setPosition(next);
        setVisible(true);
      });
    };

    const handleBlur = () => {
      // Defer so clicks on toolbar buttons aren't interpreted as blur.
      window.setTimeout(() => {
        const active = document.activeElement;
        if (toolbarRef.current && active && toolbarRef.current.contains(active)) return;
        setVisible(false);
      }, 50);
    };

    const unsubscribeLinkPopup = subscribeEditorEvent(
      'link:popup-visibility',
      ({ open }) => {
        linkPopupOpenRef.current = open;
        if (open) setVisible(false);
        else schedule();
      },
    );

    editor.on('selectionUpdate', schedule);
    editor.on('transaction', schedule);
    editor.on('blur', handleBlur);
    document.addEventListener('selectionchange', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      unsubscribeLinkPopup();
      editor.off('selectionUpdate', schedule);
      editor.off('transaction', schedule);
      editor.off('blur', handleBlur);
      document.removeEventListener('selectionchange', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [editor, enabled, computePosition]);

  // Keep the toolbar within the editor surface so a selection near the window
  // edge doesn't render a clipped toolbar.
  const clamp = useEditorSurfaceClamp(editor, toolbarRef, position);

  const isActive = useCallback(
    (name: string, attrs?: Record<string, unknown>) => {
      if (!editor) return false;
      return editor.isActive(name, attrs);
    },
    [editor],
  );

  const toggle = (mark: 'bold' | 'italic' | 'strike' | 'code') => () => {
    if (!editor) return;
    const chain = editor.chain().focus();
    switch (mark) {
      case 'bold':
        chain.toggleBold().run();
        break;
      case 'italic':
        chain.toggleItalic().run();
        break;
      case 'strike':
        chain.toggleStrike().run();
        break;
      case 'code':
        chain.toggleCode().run();
        break;
    }
  };

  // Opening the form is intent-only. The toolbar hands over the range it was
  // rendered for so a focus or selection change while the form mounts cannot
  // replace the dragged text. The document stays unchanged until Apply.
  const editLink = () => {
    if (!editor) return;
    const selection = selectionRef.current;
    publishEditorEvent('link:edit-request', {
      selectionRange: selection ?? undefined,
    });
  };

  if (!enabled || !visible) return null;

  const portalTarget = typeof document === 'undefined' ? null : document.body;
  if (!portalTarget) return null;

  return createPortal(
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Text formatting"
      data-testid="selection-toolbar"
      className="selection-toolbar"
      style={{ top: position.top + clamp.dy, left: position.left + clamp.dx, maxHeight: clamp.maxHeight, overflowY: 'auto' }}
      onMouseDown={(event) => {
        // Don't let mousedown collapse the active selection.
        event.preventDefault();
      }}
    >
      <ToolbarButton
        label="Bold"
        shortcut={formatModShortcut('B')}
        active={isActive('bold')}
        onClick={toggle('bold')}
      >
        <Bold className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        label="Italic"
        shortcut={formatModShortcut('I')}
        active={isActive('italic')}
        onClick={toggle('italic')}
      >
        <Italic className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        label="Strikethrough"
        shortcut={formatModShortcut('Shift+X')}
        active={isActive('strike')}
        onClick={toggle('strike')}
      >
        <Strikethrough className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        label="Inline code"
        shortcut={formatModShortcut('E')}
        active={isActive('code')}
        onClick={toggle('code')}
      >
        <Code className="size-4" />
      </ToolbarButton>
      <span aria-hidden className="selection-toolbar-separator" />
      <ToolbarButton
        label="Link"
        active={isActive('link')}
        onClick={editLink}
      >
        <LinkIcon className="size-4" />
      </ToolbarButton>
      {onAiSelection ? (
        <>
          <span aria-hidden className="selection-toolbar-separator" />
          <ToolbarButton
            label="AI actions"
            shortcut={aiShortcut}
            ariaKeyShortcuts={aiAriaKeyShortcuts}
            active={false}
            onClick={() => {
              const selection = selectionRef.current;
              if (selection) onAiSelection(selection);
            }}
          >
            <Sparkles className="size-4" />
          </ToolbarButton>
        </>
      ) : null}
    </div>,
    portalTarget,
  );
}

interface ToolbarButtonProps {
  label: string;
  shortcut?: string;
  ariaKeyShortcuts?: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

function ToolbarButton({
  label,
  shortcut,
  ariaKeyShortcuts,
  active,
  onClick,
  children,
}: ToolbarButtonProps) {
  return (
    <button
      type="button"
      aria-label={shortcut ? `${label} (${shortcut})` : label}
      aria-keyshortcuts={ariaKeyShortcuts}
      aria-pressed={active}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={cn('selection-toolbar-button', active && 'is-active')}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export default SelectionToolbar;
