export interface AltMenuKeyEvent {
  type: 'keydown' | 'keyup';
  key: string;
  code?: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  location: number;
  isComposing: boolean;
}

export interface AltMenuMachine {
  altDown: boolean;
  chord: boolean;
  blocked: boolean;
}

export type AltMenuAction =
  | { type: 'none' }
  | { type: 'toggle' }
  | { type: 'open'; letter: 'F' | 'E' | 'V' };

const IGNORED_KEYS = new Set([
  'AltGraph',
  'HangulMode',
  'HanjaMode',
  'Hangul',
  'Hanja',
  'Process',
  'Lang1',
  'Lang2',
]);

export function createAltMenuMachine(): AltMenuMachine {
  return { altDown: false, chord: false, blocked: false };
}

function isAltKey(event: AltMenuKeyEvent): boolean {
  return event.key === 'Alt' || event.code === 'AltLeft' || event.code === 'AltRight';
}

function isRightAlt(event: AltMenuKeyEvent): boolean {
  return event.code === 'AltRight' || event.location === 2;
}

function isIgnoredInput(event: AltMenuKeyEvent): boolean {
  return (
    event.isComposing ||
    IGNORED_KEYS.has(event.key) ||
    event.ctrlKey ||
    event.metaKey ||
    isRightAlt(event)
  );
}

export function reduceAltMenu(
  machine: AltMenuMachine,
  event: AltMenuKeyEvent,
): { machine: AltMenuMachine; action: AltMenuAction } {
  if (event.type === 'keydown' && event.key === 'F10' && !event.altKey && !event.ctrlKey && !event.metaKey) {
    return {
      machine: { altDown: false, chord: false, blocked: false },
      action: { type: 'toggle' },
    };
  }

  if (isIgnoredInput(event) && (isAltKey(event) || event.altKey || event.isComposing)) {
    return {
      machine: { altDown: isAltKey(event) && event.type === 'keydown', chord: true, blocked: true },
      action: { type: 'none' },
    };
  }

  if (event.type === 'keydown' && isAltKey(event)) {
    return {
      machine: { altDown: true, chord: false, blocked: false },
      action: { type: 'none' },
    };
  }

  if (event.type === 'keydown' && (machine.altDown || event.altKey)) {
    const letter = event.key.length === 1 ? event.key.toUpperCase() : '';
    if (letter === 'F' || letter === 'E' || letter === 'V') {
      return {
        machine: { ...machine, chord: true },
        action: { type: 'open', letter },
      };
    }
    return {
      machine: { ...machine, chord: true },
      action: { type: 'none' },
    };
  }

  if (event.type === 'keyup' && isAltKey(event)) {
    const toggle = machine.altDown && !machine.chord && !machine.blocked;
    return {
      machine: createAltMenuMachine(),
      action: toggle ? { type: 'toggle' } : { type: 'none' },
    };
  }

  return { machine, action: { type: 'none' } };
}
