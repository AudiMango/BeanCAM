// @ts-nocheck -- shared with the BEANParts CAM module's test of the same name.
import test from 'node:test';

test('CAM: one-path combined output contract', () => {
  const fs = require('node:fs'),
    assert = require('node:assert/strict');
  const { validateCombined } = require('../src/lib/combined-output');
  const groups = ['bores', 'pocket-roughing', 'outside-contours'].map((stage, i) => ({
    sequence: i + 1,
    stage,
    tool: 2,
  }));
  const snapshot = { camProfile: { output: { combined: 'same-tool-pauses-v1' } } };
  const run = {
    groups,
    combined: {
      file: 'sheet-1-one-path-t2.nc',
      tool: 2,
      groups: [1, 2, 3],
      pauseBetweenGroups: true,
      parkAfterBores: true,
      machineHome: { x: 0, y: 0, z: 0 },
    },
  };
  const nc = `G90 G21 G54\nT2 M6\nS20000 M3\n(BEANCAM PAUSE AFTER bores)\nG90 G53 G0 Z0\nM5\nG90 G53 G0 X0 Y0\nM0\nG90 G21 G17 G94 G54\nG90 G53 G0 Z0\nG0 X12 Y34\nS20000 M3\n(BEANCAM PAUSE AFTER pocket-roughing)\nG90 G53 G0 Z0\nM5\nM0\nG90 G21 G17 G94 G54\nG90 G53 G0 Z0\nG0 X50 Y60\nS20000 M3\nM30\n`;
  const files = (text) => [
    { name: 'sheet-1-one-path-t2.nc', bytes: Buffer.from(text).toString('base64') },
  ];
  assert.equal(validateCombined(snapshot, run, files(nc), 1), 'sheet-1-one-path-t2.nc');
  assert.throws(() => validateCombined(snapshot, run, [], 1), /Missing/);
  for (const text of [
    nc.replace('M0', 'M1'),
    nc.replace('G90 G53 G0 X0 Y0', 'G0 X0 Y0'),
    nc.replace('T2', 'T3'),
    nc.replace('M5', 'M3'),
    nc.replace('G90 G53 G0 Z0', 'G28 G91 Z0'),
    nc.replace('M30', 'M30\nM30'),
  ])
    assert.throws(() => validateCombined(snapshot, run, files(text), 1));
  const mixed = structuredClone(run);
  mixed.groups[1].tool = 3;
  assert.throws(() => validateCombined(snapshot, mixed, files(nc), 1), /tool change/);
  const wrongPlan = structuredClone(run);
  wrongPlan.combined.machineHome.z = 1;
  assert.throws(() => validateCombined(snapshot, wrongPlan, files(nc), 1), /policy/);
  assert.throws(
    () => validateCombined({ camProfile: { output: {} } }, run, files(nc), 1),
    /Unexpected/,
  );
  console.log(
    'PASS: optional combined artifact policy, all same tool, pause/park/restart checks, missing/malformed files and legacy rejection.',
  );
});
