# Auto-Zoom (Screen Studio-style)

Auto-Zoom adds a smooth, physics-based camera zoom to a clip — the signature
"Screen Studio" effect where the frame zooms in to emphasize a region and eases
back out. It is built on the vendored [`screen-studio-effects`](../../src/services/autoZoom/screen-studio-effects/VENDOR.md)
library (spring-mass-damper physics, ported from [Cap](https://github.com/CapSoftware/Cap)).

## How it works

The effect is implemented entirely on top of the existing keyframe + transform
pipeline — **there are no shader changes**.

1. The library evaluates a per-frame **crop rectangle** in normalized UV space
   using exact analytical spring solutions (frame-rate independent, no overshoot
   past the target).
2. `AutoZoomService` converts each crop into the clip's `scale.x / scale.y /
   position.x / position.y` values and writes them as keyframes.
3. The WebGPU compositor animates the result like any other keyframed transform.

### Crop → transform mapping

The composite shader samples the source as:

```
uvSample = (uvScreen - 0.5) / scale + 0.5 - position
```

so a crop `{ x, y, w, h }` (the visible source region) maps to:

```
scale    = 1 / w                    (and 1 / h vertically)
position = 0.5 - (x + w / 2)        (crop center → screen center)
```

`transform.position` is stored in the same normalized UV units the shader
consumes, so no per-composition pixel conversion is needed.

Keyframes are decimated: static holds (fully zoomed in / out) collapse to a pair
of anchors, while every sample along a spring transition is kept.

## Using it

### From the UI

Select a clip, open the **Transform** tab in the Properties panel, and click
**Auto-Zoom**. This applies a centered 2× zoom across the whole clip with the
`focused` spring preset. The result is a normal set of keyframes you can edit or
undo (`Ctrl+Z`).

### From the AI / bridge

The `applyAutoZoom` tool is available to the built-in chat and the external
agent bridge:

```json
{
  "tool": "applyAutoZoom",
  "args": {
    "clipId": "clip_123",
    "amount": 2,
    "centerX": 0.5,
    "centerY": 0.5,
    "preset": "focused",
    "startTime": 0,
    "endTime": 5
  }
}
```

| Argument | Default | Description |
|---|---|---|
| `clipId` | — | Clip to zoom (required). |
| `amount` | `2` | Zoom magnification (> 1). |
| `centerX` / `centerY` | `0.5` | Focus point in normalized [0-1] frame space. |
| `startTime` / `endTime` | clip range | Clip-local seconds for the zoom. |
| `preset` | `focused` | Spring feel: `focused` (snappy) or `smooth` (cinematic). |
| `fps` | `30` | Keyframe sampling rate (5–60). |

### Programmatic

```ts
import { applyAutoZoomToClip } from '@/services/autoZoom';

applyAutoZoomToClip(clipId, { amount: 2.5, preset: 'smooth', center: [0.3, 0.4] });
```

`applyAutoZoomToClip` also accepts explicit `segments` or raw `cursorEvents`
(from a screen recording) — when cursor events are supplied, zoom regions are
detected automatically from cursor activity and the viewport follows the
spring-smoothed cursor.

## Spring presets

| Preset | Feel |
|---|---|
| `focused` | Tighter, snappier — the camera tracks responsively. |
| `smooth` | Gentler, more damped — cinematic, slower movement. |

## Notes

- The mapping is exact when the source and composition share an aspect ratio
  (the common case for screen recordings). For mismatched aspects the zoom is a
  close approximation.
- Auto-Zoom writes four keyframe tracks; use **Reset All** in the Transform tab
  or undo to remove them.
