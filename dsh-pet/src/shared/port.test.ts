import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isValidPort } from './port.ts';

test('isValidPort 只接受 1..65535 的整数', () => {
  for (const port of [1, 17340, 65535]) assert.equal(isValidPort(port), true);
  for (const port of [0, -1, 65536, 1.5, '17340', null, undefined, Number.NaN]) {
    assert.equal(isValidPort(port), false, String(port));
  }
});
