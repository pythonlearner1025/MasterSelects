import type { ToolDefinition } from '../types';

export const autoZoomToolDefinitions: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'applyAutoZoom',
      description:
        'Apply a Screen Studio-style auto-zoom to a clip. Generates spring-animated scale + position keyframes ' +
        'so the camera smoothly zooms in and follows a focus point, then eases back out. Uses physics-based ' +
        'spring easing (not linear). Fully undoable. Good for emphasizing part of a screen recording or shot.',
      parameters: {
        type: 'object',
        properties: {
          clipId: { type: 'string', description: 'The clip ID to zoom.' },
          amount: { type: 'number', description: 'Zoom magnification (e.g. 1.5, 2, 3). Must be > 1. Default 2.' },
          centerX: { type: 'number', description: 'Focus center X in normalized [0-1] frame space (0=left, 0.5=center, 1=right). Default 0.5.' },
          centerY: { type: 'number', description: 'Focus center Y in normalized [0-1] frame space (0=top, 0.5=center, 1=bottom). Default 0.5.' },
          startTime: { type: 'number', description: 'Clip-local start time in seconds. Default 0 (clip start).' },
          endTime: { type: 'number', description: 'Clip-local end time in seconds. Default = clip duration (clip end).' },
          preset: { type: 'string', description: "Spring feel: 'focused' (snappy) or 'smooth' (cinematic). Default 'focused'." },
          fps: { type: 'number', description: 'Keyframe sampling rate (frames per second), 5-60. Default 30.' },
        },
        required: ['clipId'],
      },
    },
  },
];
