import type { Photo } from './types';

export function galleryImage(photo: Photo) {
  const mediumWidth = Math.min(1200, photo.width);
  const width = Math.min(2400, photo.width);
  const height = Math.max(1, Math.round(photo.height * width / photo.width));
  // Both variants have the same dimensions for small originals. Prefer the
  // higher-quality large export rather than advertising two fictitious sizes.
  const srcSet = mediumWidth < width
    ? `${photo.mediumUrl} ${mediumWidth}w, ${photo.imageUrl} ${width}w`
    : `${photo.imageUrl} ${width}w`;
  return {
    src: photo.imageUrl,
    srcSet,
    sizes: `(max-width: 640px) min(88vw, ${width}px), min(90vw, 1120px, ${width}px)`,
    width,
    height
  };
}

export function resolutionWarning(width: number, height: number) {
  return Math.max(width, height) < 1600
    ? `Small image: ${width} × ${height} px. Choose the full-size original for a sharper gallery image.`
    : null;
}
