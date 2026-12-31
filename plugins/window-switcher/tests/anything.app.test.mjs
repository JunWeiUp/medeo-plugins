// Anything in any order, in the whole plugin, and ended in the middle of it (R17, B32, SM15): no window is lost. See tests/anything.mjs; with another
// seed it is another afternoon.
import { test } from 'node:test';
import { anything } from './anything.mjs';

test('a user who tries everything loses no window, also when Medeo ends in the middle and is started again', async () => { const first = await anything(7, 30); await anything(8, 25, first); });
