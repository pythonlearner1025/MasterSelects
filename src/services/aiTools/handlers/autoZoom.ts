import { applyAutoZoomToClip, type AutoZoomPreset } from '../../autoZoom';
import type { ToolResult } from '../types';

export async function handleApplyAutoZoom(args: Record<string, unknown>): Promise<ToolResult> {
  const clipId = args.clipId as string | undefined;
  if (!clipId) {
    return { success: false, error: 'clipId is required' };
  }

  const preset = args.preset === 'smooth' || args.preset === 'focused'
    ? (args.preset as AutoZoomPreset)
    : undefined;

  const center: [number, number] | undefined =
    args.centerX !== undefined || args.centerY !== undefined
      ? [(args.centerX as number | undefined) ?? 0.5, (args.centerY as number | undefined) ?? 0.5]
      : undefined;

  const result = applyAutoZoomToClip(clipId, {
    amount: args.amount as number | undefined,
    fps: args.fps as number | undefined,
    preset,
    center,
    startTime: args.startTime as number | undefined,
    endTime: args.endTime as number | undefined,
  });

  if (!result.success) {
    return { success: false, error: result.error ?? 'Auto-zoom failed' };
  }

  return {
    success: true,
    data: {
      clipId: result.clipId,
      keyframeCount: result.keyframeCount,
      segments: result.segments.length,
    },
  };
}
