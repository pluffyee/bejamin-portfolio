export interface Env {
  ORIGINALS: R2Bucket;
  PUBLIC: R2Bucket;
  APP_ORIGIN: string;
  PUBLIC_IMAGE_BASE_URL: string;
  R2_ACCOUNT_ID: string;
  ORIGINALS_BUCKET_NAME: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  ADMIN_PASSWORD_SALT: string;
  ADMIN_PASSWORD_HASH: string;
  SESSION_SECRET: string;
}
export interface Metadata {
  title: string; description: string; category: string; date: string;
  linkUrl: string | null; width: number; height: number; featured: boolean;
}
export interface Photo extends Metadata {
  id: string; thumbnailUrl: string; mediumUrl: string; imageUrl: string;
}
export interface Manifest { version: 1; updatedAt: string; photos: Photo[] }
export type Variant = 'original' | 'thumb' | 'medium' | 'large';
export interface FileSpec { size: number; contentType: string }
export interface Ticket {
  id: string; metadata: Metadata; expiresAt: number; createdAt: string;
  files: Record<Variant, FileSpec>; keys: Record<Variant, string>;
}
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export function assert(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new HttpError(status, message);
}
