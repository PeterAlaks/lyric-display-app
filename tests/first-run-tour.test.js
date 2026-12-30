import test from 'node:test';
import assert from 'node:assert/strict';
import { getTourCardPosition, shouldShowTelemetryConsent } from '../src/utils/firstRunTour.js';
import { isAnnouncementSurfaceCalm } from '../src/constants/modalEvents.js';

test('announcements wait until the welcome tour is no longer active', () => {
  const activeTourDocument = {
    visibilityState: 'visible',
    querySelector: (selector) => selector === '[aria-modal="true"]' ? {} : null,
  };
  const calmDocument = {
    visibilityState: 'visible',
    querySelector: () => null,
  };

  assert.equal(isAnnouncementSurfaceCalm(activeTourDocument), false);
  assert.equal(isAnnouncementSurfaceCalm(calmDocument), true);
});

test('announcements wait while the app is hidden', () => {
  const hiddenDocument = {
    visibilityState: 'hidden',
    querySelector: () => null,
  };

  assert.equal(isAnnouncementSurfaceCalm(hiddenDocument), false);
});

test('centers tour cards without a target', () => {
  const position = getTourCardPosition({
    targetRect: null,
    cardWidth: 400,
    cardHeight: 280,
    viewportWidth: 1200,
    viewportHeight: 800,
  });

  assert.deepEqual(position, { left: 400, top: 260, placement: 'center' });
});

test('uses the preferred side when enough space is available', () => {
  const position = getTourCardPosition({
    targetRect: { left: 100, top: 200, right: 300, bottom: 260, width: 200, height: 60 },
    cardWidth: 320,
    cardHeight: 220,
    viewportWidth: 1200,
    viewportHeight: 800,
    preferred: 'right',
  });

  assert.equal(position.placement, 'right');
  assert.equal(position.left, 318);
  assert.equal(position.top, 120);
});

test('keeps cards clear of the title bar', () => {
  const position = getTourCardPosition({
    targetRect: { left: 10, top: 80, right: 400, bottom: 130, width: 390, height: 50 },
    cardWidth: 400,
    cardHeight: 420,
    viewportWidth: 1200,
    viewportHeight: 800,
    preferred: 'right',
    topMargin: 48,
  });

  assert.equal(position.placement, 'right');
  assert.equal(position.top, 48);
});

test('centers a card inside a large target when asked to', () => {
  const position = getTourCardPosition({
    targetRect: { left: 300, top: 40, right: 1200, bottom: 800, width: 900, height: 760 },
    cardWidth: 400,
    cardHeight: 460,
    viewportWidth: 1200,
    viewportHeight: 800,
    preferred: 'inside',
  });

  assert.deepEqual(position, { left: 550, top: 190, placement: 'inside' });
});

test('falls back to a side that fits and keeps the card in the viewport', () => {
  const position = getTourCardPosition({
    targetRect: { left: 900, top: 300, right: 1100, bottom: 360, width: 200, height: 60 },
    cardWidth: 360,
    cardHeight: 260,
    viewportWidth: 1200,
    viewportHeight: 800,
    preferred: 'right',
  });

  assert.equal(position.placement, 'left');
  assert.equal(position.left, 522);
  assert.ok(position.top >= 16);
  assert.ok(position.left + 360 <= 1184);
});

test('clamps oversized cards to the safe viewport margin', () => {
  const position = getTourCardPosition({
    targetRect: null,
    cardWidth: 500,
    cardHeight: 400,
    viewportWidth: 420,
    viewportHeight: 320,
  });

  assert.equal(position.left, 16);
  assert.equal(position.top, 16);
});

test('existing installations see telemetry consent without replaying the welcome tour', () => {
  assert.equal(shouldShowTelemetryConsent({
    consentDecided: false,
    hasSeenWelcome: true,
    isControlPanel: true,
    isPackagedApp: true,
    tourActive: false,
  }), true);
});

test('new installations wait until the first-run tour has ended', () => {
  assert.equal(shouldShowTelemetryConsent({
    consentDecided: false,
    hasSeenWelcome: false,
    isControlPanel: true,
    isPackagedApp: true,
    tourActive: true,
  }), false);
  assert.equal(shouldShowTelemetryConsent({
    consentDecided: false,
    hasSeenWelcome: true,
    isControlPanel: true,
    isPackagedApp: true,
    tourActive: false,
  }), true);
});

test('replaying the welcome tour never repeats a completed telemetry choice', () => {
  assert.equal(shouldShowTelemetryConsent({
    consentDecided: true,
    hasSeenWelcome: true,
    isControlPanel: true,
    isPackagedApp: true,
    tourActive: true,
  }), false);
  assert.equal(shouldShowTelemetryConsent({
    consentDecided: true,
    hasSeenWelcome: true,
    isControlPanel: true,
    isPackagedApp: true,
    tourActive: false,
  }), false);
});

test('unpackaged apps never show telemetry consent', () => {
  assert.equal(shouldShowTelemetryConsent({
    consentDecided: false,
    hasSeenWelcome: true,
    isControlPanel: true,
    isPackagedApp: false,
    tourActive: false,
  }), false);
});
