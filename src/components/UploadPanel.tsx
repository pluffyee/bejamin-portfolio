import { useEffect, useRef, useState, type DragEvent } from 'react';
import { api, ApiError, bytes, message } from '../api';
import { authorize, prepare, put, retry } from '../upload';
import type { Authorization, Metadata, Prepared } from '../types';
import { MetadataFields } from './MetadataFields';
import { resolutionWarning } from '../photoPresentation';
type Status = 'queued' | 'processing' | 'uploading' | 'publishing' | 'published' | 'failed' | 'canceled';
interface Item { id: string; file: File; preview: string; metadata: Metadata; status: Status; progress: number; error?: string; source?: { width: number; height: number } }
const active = (status: Status) => ['processing', 'uploading', 'publishing'].includes(status);
const names: Record<Status, string> = { queued: 'Ready to upload', processing: 'Preparing image sizes…', uploading: 'Uploading to storage…', publishing: 'Publishing photograph…', published: 'Published', failed: 'Needs attention', canceled: 'Canceled' };
export function UploadPanel({ onPublished, categories, onDirtyChange }: { onPublished: () => void; categories: string[]; onDirtyChange: (dirty: boolean) => void }) {
  const [items, setItems] = useState<Item[]>([]); const [dragging, setDragging] = useState(false); const [error, setError] = useState(''); const [running, setRunning] = useState(false);
  const input = useRef<HTMLInputElement>(null); const form = useRef<HTMLFormElement>(null);
  const latest = useRef(items); latest.current = items;
  const controllers = useRef(new Map<string, AbortController>());
  const cache = useRef(new Map<string, { prepared?: Prepared; authorization?: Authorization; signedAt?: number }>());
  const mounted = useRef(true); const runLock = useRef(false); const canceled = useRef(new Set<string>());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; controllers.current.forEach(c => c.abort()); latest.current.forEach(i => URL.revokeObjectURL(i.preview)); }; }, []);
  const dirty = items.some(item => item.status !== 'published');
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const leave = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', leave); return () => window.removeEventListener('beforeunload', leave);
  }, [dirty]);
  function update(id: string, patch: Partial<Item>) { if (mounted.current) setItems(all => all.map(item => item.id === id ? { ...item, ...patch } : item)); }
  function add(files: FileList | File[]) {
    setError(''); const accepted: Item[] = []; const rejected: string[] = [];
    for (const file of Array.from(files)) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || !file.size || file.size > 50 * 1024 * 1024) { rejected.push(file.name); continue; }
      accepted.push({ id: crypto.randomUUID(), file, preview: URL.createObjectURL(file), status: 'queued', progress: 0, metadata: { title: file.name.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '), description: '', category: categories[0] || 'Photography', date: new Date(file.lastModified || Date.now()).toISOString().slice(0, 10), width: 1, height: 1, featured: false, linkUrl: null } });
    }
    setItems(all => [...all, ...accepted]);
    if (rejected.length) setError(`Not added: ${rejected.join(', ')}. Choose JPEG, PNG or WebP files up to 50 MB each.`);
  }
  function remove(id: string) {
    const item = latest.current.find(i => i.id === id); if (!item || active(item.status)) return;
    URL.revokeObjectURL(item.preview); cache.current.delete(id); canceled.current.delete(id); setItems(all => all.filter(i => i.id !== id));
  }
  async function upload(item: Item): Promise<boolean> {
    if (canceled.current.has(item.id)) return false;
    const controller = new AbortController(); const signal = controller.signal;
    controllers.current.set(item.id, controller);
    const saved = cache.current.get(item.id) || {}; cache.current.set(item.id, saved);
    update(item.id, { status: 'processing', progress: 0, error: undefined });
    try {
      saved.prepared ||= await prepare(item.file, signal);
      // A previous confirmation may have succeeded even if the response was lost.
      if (saved.authorization) {
        update(item.id, { status: 'publishing' });
        try {
          await retry(() => api('confirm-upload', 'POST', { id: saved.authorization!.id }, signal), signal);
          update(item.id, { status: 'published', progress: 100 }); cache.current.delete(item.id); return true;
        } catch (e) {
          if (!(e instanceof ApiError && [400, 404, 410].includes(e.status))) throw e;
          if (!saved.signedAt || Date.now() - saved.signedAt > 14 * 60 * 1000) saved.authorization = undefined;
        }
      }
      if (!saved.authorization) { saved.authorization = await authorize(saved.prepared, item.metadata, signal); saved.signedAt = Date.now(); }
      update(item.id, { status: 'uploading' });
      const prepared = saved.prepared; const total = Object.values(prepared.files).reduce((sum, blob) => sum + blob.size, 0);
      let completed = 0;
      // Bound memory and connection use: three photos concurrently, one PUT per photo.
      for (const entry of saved.authorization.uploads) {
        const blob = prepared.files[entry.variant];
        await retry(() => put(entry.url, entry.headers, blob, signal, loaded => update(item.id, { progress: Math.min(99, Math.round((completed + loaded) / total * 100)) })), signal);
        completed += blob.size;
      }
      update(item.id, { status: 'publishing', progress: 99 });
      await retry(() => api('confirm-upload', 'POST', { id: saved.authorization!.id }, signal), signal);
      update(item.id, { status: 'published', progress: 100 }); cache.current.delete(item.id); return true;
    } catch (e) { update(item.id, { status: signal.aborted ? 'canceled' : 'failed', error: signal.aborted ? 'Upload stopped. If publication had started, check the library before restarting.' : message(e) }); return false; }
    finally { controllers.current.delete(item.id); }
  }
  async function start(single?: Item) {
    if (runLock.current || !form.current?.reportValidity()) return;
    const pending = single ? [single] : latest.current.filter(i => ['queued', 'failed'].includes(i.status));
    if (!pending.length) return;
    runLock.current = true; setRunning(true);
    pending.forEach(i => canceled.current.delete(i.id));
    let next = 0; let publishedInRun = 0;
    try {
      await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => { while (next < pending.length && mounted.current) { const item = pending[next++]; if (latest.current.some(i => i.id === item.id) && await upload(item)) publishedInRun++; } }));
      if (publishedInRun && mounted.current) onPublished();
    } finally { runLock.current = false; if (mounted.current) setRunning(false); }
  }
  function cancel(item: Item) { canceled.current.add(item.id); controllers.current.get(item.id)?.abort(); if (!active(item.status)) update(item.id, { status: 'canceled' }); }
  const pending = items.filter(i => ['queued', 'failed'].includes(i.status)).length;
  const published = items.filter(i => i.status === 'published').length;
  const drop = (event: DragEvent) => { event.preventDefault(); setDragging(false); add(event.dataTransfer.files); };
  return <section className="upload-panel">
    <div className={`dropzone ${dragging ? 'dragging' : ''}`} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }} onDrop={drop}>
      <div className="upload-icon" aria-hidden="true">+</div><h2>A new perspective belongs here.</h2><p>Drag your photographs into this space, or choose them below.</p><button className="primary" onClick={() => input.current?.click()}>Choose photographs</button><span className="dropzone-note">JPEG, PNG or WebP · Up to 50 MB each · Select multiple files</span><input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={e => { if (e.target.files) add(e.target.files); e.target.value = ''; }}/>
    </div>
    <div className="upload-note"><span aria-hidden="true">✦</span><p>Your originals stay private. Three optimized sizes are created automatically, ready for the gallery.</p></div>
    {error && <div className="alert error" role="alert">{error}</div>}
    {items.length > 0 && <form ref={form} onSubmit={e => { e.preventDefault(); void start(); }}><div className="section-heading queue-heading"><div><h2>Your upload queue <span className="count-pill">{items.length}</span></h2><p className="muted">Add the story before sharing the photograph.</p></div><div className="queue-actions">{published > 0 && <><a className="text-button" href="/" target="_blank" rel="noopener noreferrer">View portfolio</a><button type="button" disabled={running} onClick={() => items.filter(i => i.status === 'published').forEach(i => remove(i.id))}>Clear published</button></>}<button className="primary" disabled={running || !pending} type="submit">{running ? 'Uploading collection…' : `Publish ${pending} ${pending === 1 ? 'photograph' : 'photographs'}`}</button></div></div>
      <div className="queue-list">{items.map(item => {
        const warning = item.source ? resolutionWarning(item.source.width, item.source.height) : null;
        return <article className={`upload-card ${item.status}`} key={item.id}>
          <div className="upload-preview"><img src={item.preview} alt={`Preview of ${item.file.name}`} onLoad={event => update(item.id, { source: { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight } })}/><span>{bytes(item.file.size)}</span></div>
          <div className="upload-details">
            <div className="upload-card-heading"><div className="filename" title={item.file.name}>{item.file.name}</div><span className={`status-label ${item.status}`} role="status">{names[item.status]}</span></div>
            {item.source && <p className={warning ? 'resolution-warning' : 'source-resolution'} role={warning ? 'status' : undefined}>{warning || `${item.source.width} × ${item.source.height} px`}</p>}
            <MetadataFields value={item.metadata} onChange={metadata => update(item.id, { metadata })} disabled={running || item.status === 'published' || !!cache.current.get(item.id)?.authorization}/>
            {active(item.status) && <div className="progress-area"><progress max={100} value={item.progress} aria-label={`Upload progress for ${item.file.name}`}/><span>{item.progress}%</span></div>}
            {item.error && <p className="inline-error" role="alert">{item.error}</p>}
            <div className="upload-card-actions">{['failed', 'canceled'].includes(item.status) && <button type="button" disabled={running} onClick={() => void start(item)}>Retry upload</button>}{item.status !== 'published' && item.status !== 'canceled' && <button type="button" onClick={() => cancel(item)}>Cancel</button>}{!running && !active(item.status) && <button type="button" onClick={() => remove(item.id)}>Remove from queue</button>}</div>
          </div>
        </article>;
      })}</div>
    </form>}
  </section>;
}
