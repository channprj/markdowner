import { describe, expect, it } from 'vitest';

import {
  createAltMenuMachine,
  reduceAltMenu,
  type AltMenuKeyEvent,
} from './windowsMenuAlt';

function key(
  type: 'keydown' | 'keyup',
  keyName: string,
  extras: Partial<AltMenuKeyEvent> = {},
): AltMenuKeyEvent {
  return {
    type,
    key: keyName,
    code: extras.code,
    altKey: extras.altKey ?? (keyName === 'Alt' || Boolean(extras.altKey)),
    ctrlKey: extras.ctrlKey ?? false,
    metaKey: extras.metaKey ?? false,
    location: extras.location ?? 1,
    isComposing: extras.isComposing ?? false,
  };
}

describe('windows Alt menu state machine', () => {
  it('toggles on a plain Alt press and release', () => {
    let machine = createAltMenuMachine();
    let step = reduceAltMenu(machine, key('keydown', 'Alt', { code: 'AltLeft' }));
    expect(step.action).toEqual({ type: 'none' });
    step = reduceAltMenu(step.machine, key('keyup', 'Alt', { code: 'AltLeft', altKey: false }));
    expect(step.action).toEqual({ type: 'toggle' });
  });

  it('toggles on F10', () => {
    const step = reduceAltMenu(createAltMenuMachine(), key('keydown', 'F10', { altKey: false }));
    expect(step.action).toEqual({ type: 'toggle' });
  });

  it('opens File on Alt+F and does not toggle on the following Alt release', () => {
    let step = reduceAltMenu(
      createAltMenuMachine(),
      key('keydown', 'Alt', { code: 'AltLeft' }),
    );
    step = reduceAltMenu(step.machine, key('keydown', 'f', { altKey: true }));
    expect(step.action).toEqual({ type: 'open', letter: 'F' });
    step = reduceAltMenu(step.machine, key('keyup', 'Alt', { code: 'AltLeft', altKey: false }));
    expect(step.action).toEqual({ type: 'none' });
  });

  it('does not toggle for Alt+1, Alt+Tab, AltGr, or Korean IME keys', () => {
    const cases: AltMenuKeyEvent[][] = [
      [
        key('keydown', 'Alt', { code: 'AltLeft' }),
        key('keydown', '1', { altKey: true }),
        key('keyup', 'Alt', { code: 'AltLeft', altKey: false }),
      ],
      [
        key('keydown', 'Alt', { code: 'AltLeft' }),
        key('keydown', 'Tab', { altKey: true }),
        key('keyup', 'Alt', { code: 'AltLeft', altKey: false }),
      ],
      [
        key('keydown', 'AltGraph', { code: 'AltRight', altKey: true, ctrlKey: true, location: 2 }),
        key('keyup', 'AltGraph', { code: 'AltRight', altKey: false, ctrlKey: true, location: 2 }),
      ],
      [
        key('keydown', 'Alt', { code: 'AltRight', location: 2 }),
        key('keyup', 'Alt', { code: 'AltRight', altKey: false, location: 2 }),
      ],
      [
        key('keydown', 'HangulMode', { isComposing: true }),
        key('keyup', 'HangulMode', { altKey: false }),
      ],
      [
        key('keydown', 'Process', { isComposing: true, altKey: true }),
        key('keyup', 'Alt', { code: 'AltLeft', altKey: false, isComposing: true }),
      ],
    ];

    for (const sequence of cases) {
      let machine = createAltMenuMachine();
      for (const event of sequence) {
        const step = reduceAltMenu(machine, event);
        machine = step.machine;
        expect(step.action).toEqual({ type: 'none' });
      }
    }
  });
});
