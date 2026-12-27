import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quote } from '../src/pricing.js';

test('one small item pays shipping', () => {
  assert.equal(quote({ unitCents: 2450, quantity: 1 }).total, 3249);
});
