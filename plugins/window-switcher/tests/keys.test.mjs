import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, chordOf, composing, label, writing } from '../src/keys.ts';

const key = (key, code, more = {}) => ({ key, code, keyCode: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, ...more });

test('while ⌥ is held a letter goes by the place of its key: macOS makes √ or a dead key of it', () => {
  for (const mode of ['switch', 'list']) {
    assert.deepEqual(act(key('√', 'KeyV', { altKey: true }), mode), { text: 'v' });
    assert.deepEqual(act(key('Dead', 'KeyE', { altKey: true, keyCode: 229 }), mode), { text: 'e' });
    assert.deepEqual(act(key('Å', 'KeyA', { altKey: true, shiftKey: true }), mode), { text: 'a' });
    assert.deepEqual(act(key('¡', 'Digit1', { altKey: true }), mode), { text: '1' });
    assert.equal(act(key('@', 'KeyQ', { altKey: true, ctrlKey: true }), mode), undefined, 'AltGr types what it types');
  }
  assert.deepEqual(act(key('Backspace', 'Backspace', { altKey: true }), 'switch'), 'erase');
});

test('in the list that stays, letters and Backspace belong to the field', () => {
  assert.equal(act(key('v', 'KeyV'), 'list'), undefined);
  assert.equal(act(key('Backspace', 'Backspace'), 'list'), undefined);
  assert.equal(act(key('v', 'KeyV', { metaKey: true }), 'list'), undefined);
});

test('the caret is in the field where letters go into it by themselves, and never while ⌥ is held: a dead key would wait in it', () => {
  assert.deepEqual([writing({ mode: 'list' }, false), writing({ mode: 'edge', finding: true }, false)], [true, true]);
  assert.deepEqual([writing({ mode: 'edge' }, false), writing({ mode: 'edge', finding: false }, false), writing({ mode: 'switch' }, false)], [false, false, false]);
  assert.deepEqual([writing({ mode: 'list' }, true), writing({ mode: 'edge', finding: true }, true)], [false, false]);
});

test('the keys that choose', () => {
  for (const mode of ['switch', 'list']) {
    assert.deepEqual([act(key('ArrowDown', 'ArrowDown'), mode), act(key('ArrowUp', 'ArrowUp'), mode)], [{ move: 1 }, { move: -1 }]);
    assert.deepEqual([act(key('Tab', 'Tab'), mode), act(key('Tab', 'Tab', { shiftKey: true }), mode)], [{ move: 1 }, { move: -1 }]);
    assert.deepEqual([act(key('Enter', 'Enter'), mode), act(key('Escape', 'Escape'), mode)], ['commit', 'cancel']);
  }
});

test('the Return, arrows and Esc of an input method are its own', () => {
  for (const name of ['Enter', 'Escape', 'ArrowDown', 'Tab']) {
    assert.equal(act(key(name, name, { isComposing: true, keyCode: 229 }), 'list'), undefined, name);
    assert.equal(act(key(name, name, { keyCode: 229 }), 'list'), undefined, `${name}, where the composition is reported as over already`);
  }
  assert.ok(composing(key('Enter', 'Enter', { isComposing: true })));
  assert.ok(!composing(key('Enter', 'Enter', { keyCode: 13 })));
});

test('a shortcut as it is pressed, as Medeo takes it, and as it is read', () => {
  assert.equal(chordOf(key('¡', 'Digit1', { ctrlKey: true, altKey: true })), 'Control+Alt+1');
  assert.equal(chordOf(key('W', 'KeyW', { metaKey: true, shiftKey: true })), 'Command+Shift+W');
  assert.equal(chordOf(key('F5', 'F5', { altKey: true })), 'Alt+F5');
  assert.equal(chordOf(key('w', 'KeyW')), undefined, 'a letter alone would be taken from every app');
  assert.equal(chordOf(key('W', 'KeyW', { shiftKey: true })), undefined);
  assert.equal(chordOf(key('Control', 'ControlLeft', { ctrlKey: true })), undefined);
  assert.deepEqual([label('Control+Alt+1', false), label('Command+Shift+W', false)], ['⌃⌥1', '⇧⌘W']);
  assert.equal(label('Control+Alt+1', true), 'Ctrl+Alt+1');
});
