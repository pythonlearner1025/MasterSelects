import { describe, it, expect } from 'vitest';
import { cropToTransform } from '../../src/services/autoZoom/AutoZoomService';
import {
  evaluateZoom,
  createZoomState,
  generateAutoZoomSegments,
  detectSilenceZones,
  VP_PRESETS,
} from '../../src/services/autoZoom/screen-studio-effects';
import type { CursorEvent } from '../../src/services/autoZoom/screen-studio-effects';

// ─── crop → transform mapping ───────────────────────────────────────────────
// The composite shader samples the source as (uv - 0.5)/scale + 0.5 - position.
// A crop {x,y,w,h} (visible source region) must map to scale = 1/size and
// position = 0.5 - center for the visible region to equal the crop.

describe('cropToTransform', () => {
  it('maps a full-frame crop to identity transform', () => {
    const t = cropToTransform({ x: 0, y: 0, w: 1, h: 1 });
    expect(t.scaleX).toBeCloseTo(1, 6);
    expect(t.scaleY).toBeCloseTo(1, 6);
    expect(t.posX).toBeCloseTo(0, 6);
    expect(t.posY).toBeCloseTo(0, 6);
  });

  it('maps a centered 2x zoom to scale 2 and zero offset', () => {
    // 2x zoom centered: visible region is the middle half → { .25, .25, .5, .5 }
    const t = cropToTransform({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
    expect(t.scaleX).toBeCloseTo(2, 6);
    expect(t.scaleY).toBeCloseTo(2, 6);
    expect(t.posX).toBeCloseTo(0, 6);
    expect(t.posY).toBeCloseTo(0, 6);
  });

  it('offsets position toward an off-center crop', () => {
    // Visible region shifted to the right/bottom → content should move so the
    // crop center lands at screen center. crop center = (0.5, 0.5) here, so 0.
    const t = cropToTransform({ x: 0.0, y: 0.5, w: 0.5, h: 0.5 });
    // center = (0.25, 0.75) → posX = 0.5 - 0.25 = 0.25 ; posY = 0.5 - 0.75 = -0.25
    expect(t.scaleX).toBeCloseTo(2, 6);
    expect(t.posX).toBeCloseTo(0.25, 6);
    expect(t.posY).toBeCloseTo(-0.25, 6);
  });

  it('never divides by zero for a degenerate crop', () => {
    const t = cropToTransform({ x: 0, y: 0, w: 0, h: 0 });
    expect(Number.isFinite(t.scaleX)).toBe(true);
    expect(Number.isFinite(t.scaleY)).toBe(true);
  });
});

// ─── zoom evaluator produces a valid animated crop ──────────────────────────

describe('evaluateZoom (manual segment)', () => {
  const segments = [{ sourceStart: 1, sourceEnd: 4, amount: 2, manualCenter: [0.5, 0.5] as [number, number] }];

  it('returns full frame before the segment', () => {
    const state = createZoomState();
    const crop = evaluateZoom(segments, 0, undefined, state, undefined, VP_PRESETS.focused);
    expect(crop).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('zooms in toward the target magnification mid-segment', () => {
    // Drive the spring across time (stateful evaluator needs monotonic time).
    const state = createZoomState();
    let crop = { x: 0, y: 0, w: 1, h: 1 };
    for (let t = 0; t <= 3; t += 1 / 30) {
      crop = evaluateZoom(segments, t, undefined, state, undefined, VP_PRESETS.focused);
    }
    // Well inside the hold, the crop should be near a 2x zoom (w ≈ 0.5).
    expect(crop.w).toBeLessThan(0.9);
    expect(crop.w).toBeGreaterThan(0.4);
    const t = cropToTransform(crop);
    expect(t.scaleX).toBeGreaterThan(1);
  });

  it('keeps crop bounds within the unit square', () => {
    const state = createZoomState();
    for (let t = 0; t <= 5; t += 1 / 30) {
      const crop = evaluateZoom(segments, t, undefined, state, undefined, VP_PRESETS.focused);
      expect(crop.w).toBeGreaterThan(0);
      expect(crop.w).toBeLessThanOrEqual(1.0001);
      expect(crop.h).toBeGreaterThan(0);
      expect(crop.h).toBeLessThanOrEqual(1.0001);
    }
  });
});

// ─── auto-zoom segment generation from cursor silence ───────────────────────

describe('auto-zoom segment generation', () => {
  it('creates zoom segments for active (non-silent) cursor regions', () => {
    // 0-1s: moving (active), 1-3s: stationary (silence), 3-4s: moving (active)
    const events: CursorEvent[] = [];
    // active region: cursor moves each 100ms
    for (let ms = 0; ms <= 1000; ms += 100) {
      events.push({ t: ms * 1e6, x: 100 + ms, y: 100, type: 'move' });
    }
    // silence: cursor stays put
    for (let ms = 1100; ms <= 3000; ms += 100) {
      events.push({ t: ms * 1e6, x: 1200, y: 100, type: 'move' });
    }
    // active again
    for (let ms = 3100; ms <= 4000; ms += 100) {
      events.push({ t: ms * 1e6, x: 1200 + (ms - 3000), y: 100, type: 'move' });
    }

    const silences = detectSilenceZones(events);
    expect(silences.length).toBeGreaterThan(0);

    const segments = generateAutoZoomSegments(silences, 4, 2);
    expect(segments.length).toBeGreaterThan(0);
    for (const s of segments) {
      expect(s.amount).toBe(2);
      expect(s.sourceEnd).toBeGreaterThan(s.sourceStart);
    }
  });
});
