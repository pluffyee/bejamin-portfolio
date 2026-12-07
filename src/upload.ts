import { api, ApiError } from './api';
import type { Authorization, Metadata, Prepared } from './types';
export const abortError = () => new DOMException('Upload canceled.', 'AbortError');
export function prepare(file: File, signal: AbortSignal): Promise<Prepared> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const worker = new Worker(new URL('./workers/image.worker.ts', import.meta.url), { type: 'module' });
    const finish = () => { worker.terminate(); signal.removeEventListener('abort', cancel); };
    const cancel = () => { finish(); reject(abortError()); };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = event => { finish(); event.data.error ? reject(new Error(event.data.error)) : resolve(event.data.result); };
    worker.onerror = () => { finish(); reject(new Error('Could not start image processing. Please use a current browser.')); };
    worker.postMessage(file);
  });
}
export async function retry<T>(operation: () => Promise<T>, signal: AbortSignal, attempts = 3): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw abortError();
    try { return await operation(); }
    catch (error) {
      if (signal.aborted || attempt >= attempts - 1 || (error instanceof ApiError && error.status < 500 && ![409, 429].includes(error.status))) throw error;
      await new Promise<void>((resolve, reject) => {
        const cancel = () => { clearTimeout(timer); reject(abortError()); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, 750 * 2 ** attempt);
        signal.addEventListener('abort', cancel, { once: true });
      });
    }
  }
}
export async function authorize(prepared: Prepared, metadata: Metadata, signal: AbortSignal) {
  const files = Object.fromEntries(Object.entries(prepared.files).map(([key, blob]) => [key, { size: blob.size, contentType: blob.type }]));
  // Do not retry authorization automatically: each call creates a new reservation.
  return api<Authorization>('upload-url', 'POST', { metadata: { ...metadata, width: prepared.width, height: prepared.height }, files }, signal);
}
export function put(url: string, headers: Record<string, string>, blob: Blob, signal: AbortSignal, progress: (loaded: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const xhr = new XMLHttpRequest();
    const cancel = () => xhr.abort();
    const clean = () => signal.removeEventListener('abort', cancel);
    xhr.open('PUT', url); xhr.withCredentials = false; xhr.timeout = 300000;
    Object.entries(headers).forEach(([key, value]) => xhr.setRequestHeader(key, value));
    xhr.upload.onprogress = event => progress(event.loaded);
    xhr.onload = () => { clean(); if ((xhr.status >= 200 && xhr.status < 300) || xhr.status === 412) { progress(blob.size); resolve(); } else reject(new ApiError(xhr.status, `Storage upload failed (${xhr.status}). Check bucket CORS if this persists.`)); };
    xhr.onerror = () => { clean(); reject(new Error('Could not reach image storage. Check your connection and bucket CORS settings.')); };
    xhr.ontimeout = () => { clean(); reject(new Error('Upload timed out. Please retry.')); };
    xhr.onabort = () => { clean(); reject(abortError()); };
    signal.addEventListener('abort', cancel, { once: true }); xhr.send(blob);
  });
}
