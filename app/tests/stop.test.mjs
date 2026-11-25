import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNetstatOutput, parseLsofOutput, getDefaultArusPorts } from '../scripts/stop.mjs';

test('parseNetstatOutput: extracts PIDs listening on target ports only', () => {
  const sample = `
  Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1200
  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       23088
  TCP    127.0.0.1:3002         0.0.0.0:0              LISTENING       17728
  TCP    [::]:5173              [::]:0                 LISTENING       23088
  TCP    127.0.0.1:5173         127.0.0.1:52000        ESTABLISHED     23088
  TCP    127.0.0.1:8080         0.0.0.0:0              LISTENING       9999
  TCP    0.0.0.0:5175           0.0.0.0:0              LISTENING       4
`;

  const pids = parseNetstatOutput(sample, [5173, 3002, 5175]);
  // 4 is system PID on windows, should be ignored; ESTABLISHED should be ignored
  assert.deepEqual(pids.sort(), [17728, 23088]);
});

test('parseLsofOutput: parses newline-separated PIDs and removes invalid entries', () => {
  const sample = `
  1234
  5678
  1234
  invalid
  0
`;
  const pids = parseLsofOutput(sample);
  assert.deepEqual(pids.sort(), [1234, 5678]);
});

test('getDefaultArusPorts: includes default web, upstream, and API ports', () => {
  const ports = getDefaultArusPorts();
  assert.ok(ports.includes(5173));
  assert.ok(ports.includes(5175));
  assert.ok(ports.includes(3002));
});
