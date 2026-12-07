export interface Metadata {
  title: string; description: string; category: string; date: string;
  linkUrl: string | null; width: number; height: number; featured: boolean;
}
export interface Photo extends Metadata { id: string; thumbnailUrl: string; mediumUrl: string; imageUrl: string }
export interface Manifest { version: 1; updatedAt: string; photos: Photo[] }
export interface Stats { totalPhotos: number; totalStorageBytes: number; categoryCount: number; categories: string[]; pendingUploads: number; failedUploads: number; recentUploads: Photo[] }
export type Variant = 'original' | 'thumb' | 'medium' | 'large';
export interface Prepared { width: number; height: number; files: Record<Variant, Blob> }
export interface Authorization { id: string; expiresAt: string; urlExpiresIn: number; uploads: { variant: Variant; url: string; method: 'PUT'; headers: Record<string, string>; size: number }[] }
