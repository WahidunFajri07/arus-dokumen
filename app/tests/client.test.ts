import test from 'node:test';
import assert from 'node:assert/strict';
import { apiErrorMessage } from '../shared/client-errors.ts';

test('apiErrorMessage: reads message from structured error responses', () => {
  assert.equal(
    apiErrorMessage({ error: { code: -32000, message: 'Host tidak diizinkan.' } }),
    'Host tidak diizinkan.'
  );
});
