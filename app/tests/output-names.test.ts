import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outputDownloadName } from '../src/lib/output-names';

const snapshot = {
  camProfile: {
    operations: [
      { stage: 'bores', candidates: [{ tool: { number: 1, diameter: 4 } }] },
      {
        stage: 'outside-contours',
        candidates: [
          { tool: { number: 3, diameter: 6 } },
          { tool: { number: 5, diameter: 3.175 } },
        ],
      },
    ],
  },
};

test('NC downloads are named job, tool number and diameter, then operation', () => {
  const name = (f: string, job = 'IntakeSillyBatch') => outputDownloadName(f, job, snapshot);
  assert.equal(name('sheet-1-01-bores-t1.nc'), 'IntakeSillyBatch-sheet1-T1_4mm-op1.nc');
  assert.equal(name('sheet-1-02-outside-contours-t3.nc'), 'IntakeSillyBatch-sheet1-T3_6mm-op2.nc');
  assert.equal(
    name('sheet-1-03-outside-contours-t5.nc'),
    'IntakeSillyBatch-sheet1-T5_3.175mm-op3.nc',
  );
  assert.equal(name('sheet-1-one-path-t1.nc'), 'IntakeSillyBatch-sheet1-T1_4mm-one-path.nc');
  assert.equal(
    name('sheet-1-01-bores-t1.nc', 'Intake Silly / Batch'),
    'IntakeSilly-Batch-sheet1-T1_4mm-op1.nc',
  );
  // Each sheet's programs keep their own names.
  assert.equal(name('sheet-2-01-bores-t1.nc'), 'IntakeSillyBatch-sheet2-T1_4mm-op1.nc');
  assert.equal(name('sheet-12-one-path-t1.nc'), 'IntakeSillyBatch-sheet12-T1_4mm-one-path.nc');
  // Unknown tool keeps the tool number; non-NC outputs keep their stored name.
  assert.equal(name('sheet-1-01-bores-t9.nc'), 'IntakeSillyBatch-sheet1-T9-op1.nc');
  assert.equal(name('sheet-1.f3d'), 'IntakeSillyBatch-sheet-1.f3d');
});
