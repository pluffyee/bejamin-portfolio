/// <reference lib="webworker" />
import type { Prepared } from '../types';
const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = async (event: MessageEvent<File>) => {
  let bitmap: ImageBitmap | undefined;
  try {
    const file = event.data;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || !file.size || file.size > 50 * 1024 * 1024) throw new Error('Choose a JPEG, PNG or WebP image up to 50 MB.');
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { width, height } = bitmap;
    if (width > 30000 || height > 30000 || width * height > 150_000_000) throw new Error('This image exceeds the 150-megapixel or 30,000-pixel dimension limit.');
    const derivatives: Record<string, Blob> = {};
    for (const [name, target, quality, limit] of [['thumb', 480, .85, 2], ['medium', 1200, .92, 8], ['large', 2400, .96, 20]] as const) {
      const w = Math.min(target, width); const h = Math.max(1, Math.round(height * w / width));
      const canvas = new OffscreenCanvas(w, h); const context = canvas.getContext('2d');
      if (!context) throw new Error('Image processing is unavailable in this browser.');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, w, h);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
      if (blob.type !== 'image/webp') throw new Error('This browser cannot encode WebP images. Please use a current Chrome, Firefox or Safari.');
      if (blob.size > limit * 1024 * 1024) throw new Error(`The ${name} image is too large. Please reduce the original image dimensions.`);
      derivatives[name] = blob;
    }
    const files: Prepared['files'] = { original: file, thumb: derivatives.thumb, medium: derivatives.medium, large: derivatives.large };
    scope.postMessage({ result: { width, height, files } satisfies Prepared });
  } catch (error) { scope.postMessage({ error: error instanceof Error ? error.message : 'Could not process image.' }); }
  finally { bitmap?.close(); }
};
