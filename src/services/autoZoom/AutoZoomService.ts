/**
 * AutoZoomService — bridges the vendored `screen-studio-effects` algorithms to
 * the MasterSelects timeline.
 *
 * The library produces per-frame crop bounds in normalized UV space. This
 * service samples those bounds across a clip and writes them into the clip's
 * existing `scale.x / scale.y / position.x / position.y` keyframe tracks, so the
 * WebGPU compositor animates a Screen Studio-style zoom with no shader changes.
 *
 * ## Crop → transform mapping
 *
 * The composite shader samples the source texture as:
 *
 *     uvSample = (uvScreen - 0.5) / scale + 0.5 - position
 *
 * A crop `{ x, y, w, h }` describes the visible source region. Matching the two:
 *
 *   - visible width  `w = 1 / scale`      →  `scale = 1 / w`
 *   - visible center `cx = 0.5 - position` →  `position = 0.5 - (x + w/2)`
 *
 * (`transform.position` is stored in the same normalized UV units the shader
 * consumes, so no per-composition pixel conversion is needed here.)
 */

import { Logger } from '../logger';
import { useTimelineStore } from '../../stores/timeline';
import { startBatch, endBatch } from '../../stores/historyStore';
import type { CropBounds, CursorEvent, ZoomSegment } from './screen-studio-effects';
import {
  buildSmoothedCursor,
  createZoomState,
  detectSilenceZones,
  evaluateZoom,
  generateAutoZoomSegments,
  VP_PRESETS,
} from './screen-studio-effects';

const log = Logger.create('AutoZoom');

/** Spring feel presets exposed by the zoom evaluator. */
export type AutoZoomPreset = 'focused' | 'smooth';

export interface AutoZoomOptions {
  /** Zoom magnification for auto-generated / whole-clip segments (default 2). */
  amount?: number;
  /** Keyframe sampling rate in frames per second (default 30, clamped 5–60). */
  fps?: number;
  /** Viewport spring preset (default 'focused'). */
  preset?: AutoZoomPreset;
  /** Focus center in UV space [0-1, 0-1] for whole-clip mode (default [0.5, 0.5]). */
  center?: [number, number];
  /** Clip-local start time in seconds (default 0). */
  startTime?: number;
  /** Clip-local end time in seconds (default clip duration). */
  endTime?: number;
  /**
   * Explicit zoom segments. If omitted, segments are derived from `cursorEvents`
   * (auto-follow) when present, otherwise a single centered segment spanning
   * `[startTime, endTime]` is used.
   */
  segments?: ZoomSegment[];
  /**
   * Raw cursor events from a screen recording. When provided (and `segments`
   * is not), zoom regions are detected from cursor activity and the viewport
   * follows the spring-smoothed cursor.
   */
  cursorEvents?: CursorEvent[];
  /** Capture width for cursor-event UV transform (default derived, 1920). */
  captureWidth?: number;
  /** Capture height for cursor-event UV transform (default derived, 1080). */
  captureHeight?: number;
}

export interface AutoZoomResult {
  success: boolean;
  clipId: string;
  /** Number of keyframes written across all four transform tracks. */
  keyframeCount: number;
  /** Zoom segments that were applied. */
  segments: ZoomSegment[];
  error?: string;
}

/** Value change below which a keyframe is treated as a plateau and dropped. */
const EPSILON = 1e-4;

interface TransformSample {
  time: number;
  scaleX: number;
  scaleY: number;
  posX: number;
  posY: number;
}

/** Convert a crop rect (visible source region, UV space) to a clip transform. */
export function cropToTransform(crop: CropBounds): {
  scaleX: number;
  scaleY: number;
  posX: number;
  posY: number;
} {
  const w = Math.max(crop.w, 1e-6);
  const h = Math.max(crop.h, 1e-6);
  return {
    scaleX: 1 / w,
    scaleY: 1 / h,
    posX: 0.5 - (crop.x + w / 2),
    posY: 0.5 - (crop.y + h / 2),
  };
}

/**
 * Reduce a dense per-frame track to keyframes: keep endpoints and any sample
 * whose value differs from its neighbour by more than EPSILON. This collapses
 * static holds (zoom fully in / fully out) to a pair of anchors while retaining
 * every sample along a spring transition.
 */
function reduceTrack(samples: TransformSample[], pick: (s: TransformSample) => number): TransformSample[] {
  if (samples.length <= 2) return samples;
  const kept: TransformSample[] = [];
  for (let i = 0; i < samples.length; i++) {
    const isEndpoint = i === 0 || i === samples.length - 1;
    const changedFromPrev = i > 0 && Math.abs(pick(samples[i]) - pick(samples[i - 1])) > EPSILON;
    const changedToNext = i < samples.length - 1 && Math.abs(pick(samples[i + 1]) - pick(samples[i])) > EPSILON;
    if (isEndpoint || changedFromPrev || changedToNext) {
      kept.push(samples[i]);
    }
  }
  return kept;
}

/**
 * Apply a Screen Studio-style auto-zoom to a clip by generating spring-animated
 * scale + position keyframes. Wrapped in a single history batch (undoable).
 */
export function applyAutoZoomToClip(clipId: string, options: AutoZoomOptions = {}): AutoZoomResult {
  const store = useTimelineStore.getState();
  const clip = store.clips.find((c) => c.id === clipId);
  if (!clip) {
    return { success: false, clipId, keyframeCount: 0, segments: [], error: `Clip not found: ${clipId}` };
  }

  const amount = options.amount ?? 2;
  const fps = Math.max(5, Math.min(60, options.fps ?? 30));
  const preset = options.preset ?? 'focused';
  const center = options.center ?? [0.5, 0.5];
  const startTime = Math.max(0, options.startTime ?? 0);
  const endTime = Math.min(clip.duration, options.endTime ?? clip.duration);
  const duration = endTime - startTime;

  if (duration <= 0) {
    return { success: false, clipId, keyframeCount: 0, segments: [], error: 'Empty time range' };
  }
  if (amount <= 1) {
    return { success: false, clipId, keyframeCount: 0, segments: [], error: 'Zoom amount must be > 1' };
  }

  // ── Build zoom segments + optional cursor follower ──────────────────────────
  let cursorAt: ((t: number) => { u: number; v: number }) | undefined;
  let segments: ZoomSegment[];

  if (options.segments && options.segments.length > 0) {
    segments = options.segments;
  } else if (options.cursorEvents && options.cursorEvents.length > 1) {
    const smoothed = buildSmoothedCursor(options.cursorEvents, {
      windowX: 0,
      windowY: 0,
      captureWidth: options.captureWidth ?? 1920,
      captureHeight: options.captureHeight ?? 1080,
    });
    cursorAt = (t) => smoothed.interpolateAt(t);
    const silences = detectSilenceZones(options.cursorEvents);
    segments = generateAutoZoomSegments(silences, duration, amount);
  } else {
    // Whole-range manual zoom on a fixed center.
    segments = [{ sourceStart: startTime, sourceEnd: endTime, amount, manualCenter: center }];
  }

  if (segments.length === 0) {
    return { success: false, clipId, keyframeCount: 0, segments: [], error: 'No zoom segments generated' };
  }

  // ── Sample crop bounds per frame ────────────────────────────────────────────
  const state = createZoomState();
  const springConfig = VP_PRESETS[preset];
  const frameStep = 1 / fps;
  const samples: TransformSample[] = [];

  for (let t = startTime; t <= endTime + 1e-9; t += frameStep) {
    const time = Math.min(t, endTime);
    const cursorCenter = cursorAt ? cursorAt(time) : undefined;
    const crop = evaluateZoom(segments, time, cursorCenter, state, cursorAt, springConfig);
    const tf = cropToTransform(crop);
    samples.push({ time, scaleX: tf.scaleX, scaleY: tf.scaleY, posX: tf.posX, posY: tf.posY });
    if (time >= endTime) break;
  }

  // ── Reduce each track independently, then union the retained times ──────────
  const keepTimes = new Set<number>();
  for (const track of [
    reduceTrack(samples, (s) => s.scaleX),
    reduceTrack(samples, (s) => s.scaleY),
    reduceTrack(samples, (s) => s.posX),
    reduceTrack(samples, (s) => s.posY),
  ]) {
    for (const s of track) keepTimes.add(s.time);
  }

  const finalSamples = samples.filter((s) => keepTimes.has(s.time));

  // ── Write keyframes in one undoable batch ───────────────────────────────────
  const { addKeyframe } = useTimelineStore.getState();
  startBatch('Auto-zoom');
  try {
    for (const s of finalSamples) {
      addKeyframe(clipId, 'scale.x', s.scaleX, s.time, 'linear');
      addKeyframe(clipId, 'scale.y', s.scaleY, s.time, 'linear');
      addKeyframe(clipId, 'position.x', s.posX, s.time, 'linear');
      addKeyframe(clipId, 'position.y', s.posY, s.time, 'linear');
    }
  } finally {
    endBatch();
  }

  const keyframeCount = finalSamples.length * 4;
  log.info('Applied auto-zoom', { clipId, segments: segments.length, samples: finalSamples.length, keyframeCount });

  return { success: true, clipId, keyframeCount, segments };
}
