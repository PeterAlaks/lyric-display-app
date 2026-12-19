import test from 'node:test';
import assert from 'node:assert/strict';

import { getAnchoredMenuPlacement } from '../src/utils/tooltipPosition.js';

const rect = (left, top, width, height) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

const base = {
  minWidth: 360,
  headerHeight: 41,
  preferredListHeight: 440,
  minListHeight: 120,
  gap: 6,
  padding: 8,
};

test('anchored menu opens below the trigger at full height when there is room', () => {
  const placement = getAnchoredMenuPlacement({
    ...base,
    anchorRect: rect(40, 100, 240, 36),
    viewportWidth: 1600,
    viewportHeight: 1000,
  });

  assert.equal(placement.side, 'bottom');
  assert.equal(placement.top, 142);
  assert.equal(placement.bottom, undefined);
  assert.equal(placement.left, 40);
  assert.equal(placement.width, 360);
  assert.equal(placement.listHeight, 440);
});

test('anchored menu flips above a trigger near the bottom edge and anchors to the trigger top', () => {
  const placement = getAnchoredMenuPlacement({
    ...base,
    anchorRect: rect(40, 860, 240, 36),
    viewportWidth: 1600,
    viewportHeight: 1000,
  });

  assert.equal(placement.side, 'top');
  assert.equal(placement.top, undefined);
  // Anchored by its bottom edge so a short filtered list stays attached to the trigger.
  assert.equal(placement.bottom, 1000 - 860 + 6);
  assert.equal(placement.listHeight, 440);
});

test('anchored menu shrinks its list to fit the larger side when neither side has full room', () => {
  const placement = getAnchoredMenuPlacement({
    ...base,
    anchorRect: rect(40, 300, 240, 36),
    viewportWidth: 1600,
    viewportHeight: 640,
  });

  // Below: 640 - 336 - 6 - 8 = 290; above: 300 - 6 - 8 = 286.
  assert.equal(placement.side, 'bottom');
  assert.equal(placement.listHeight, 290 - 41);
});

test('anchored menu aligns its right edge with a trigger near the right edge of the window', () => {
  const placement = getAnchoredMenuPlacement({
    ...base,
    anchorRect: rect(1400, 100, 180, 36),
    viewportWidth: 1600,
    viewportHeight: 1000,
  });

  assert.equal(placement.left, 1580 - 360);
  assert.ok(placement.left + placement.width <= 1600 - 8);
});

test('anchored menu stays inside a window narrower than its minimum width', () => {
  const placement = getAnchoredMenuPlacement({
    ...base,
    anchorRect: rect(20, 100, 200, 36),
    viewportWidth: 300,
    viewportHeight: 1000,
  });

  assert.equal(placement.left, 8);
  assert.equal(placement.width, 284);
});

test('anchored menu keeps the trigger width when the trigger is wider than the minimum', () => {
  const placement = getAnchoredMenuPlacement({
    ...base,
    anchorRect: rect(40, 100, 420, 36),
    viewportWidth: 1600,
    viewportHeight: 1000,
  });

  assert.equal(placement.width, 420);
});
