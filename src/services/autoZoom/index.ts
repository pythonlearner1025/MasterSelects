// Auto-Zoom feature — Screen Studio-style spring-animated camera zoom.
// Bridges the vendored `screen-studio-effects` algorithms to the timeline.

export { applyAutoZoomToClip, cropToTransform } from './AutoZoomService';
export type { AutoZoomOptions, AutoZoomResult, AutoZoomPreset } from './AutoZoomService';
export type { CursorEvent, ZoomSegment, CropBounds } from './screen-studio-effects';
