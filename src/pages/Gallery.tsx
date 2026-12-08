import { useEffect, useState } from 'react';
import type { Manifest, Photo } from '../types';
import { message } from '../api';
import { galleryImage } from '../photoPresentation';
export function Gallery() {
  const [photos, setPhotos] = useState<Photo[]>([]); const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [attempt, setAttempt] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const [loadedId, setLoadedId] = useState('');
  const photo = photos[index];
  const image = photo ? galleryImage(photo) : null;
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    const url = import.meta.env.VITE_PHOTO_MANIFEST_URL;
    if (!url) { setLoading(false); return; }
    fetch(url, { signal: controller.signal, cache: 'no-cache' }).then(async response => {
      if (!response.ok) throw new Error('The collection could not be loaded.');
      const data: Manifest = await response.json();
      if (data.version !== 1 || !Array.isArray(data.photos)) throw new Error('The photo collection is unavailable.');
      setPhotos(data.photos); setIndex(0);
    }).catch(e => { if (!controller.signal.aborted) setError(message(e)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && /INPUT|TEXTAREA|SELECT|BUTTON|A/.test(event.target.tagName)) return;
      if (event.key === 'ArrowRight' && photos.length) setIndex(i => Math.min(photos.length - 1, i + 1));
      if (event.key === 'ArrowLeft') setIndex(i => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [photos.length]);
  useEffect(() => { setImageFailed(false); }, [photo?.id]);
  useEffect(() => {
    if (!photo || loadedId !== photo.id || !photos[index + 1]) return;
    const next = galleryImage(photos[index + 1]);
    const preload = new Image();
    preload.decoding = 'async'; preload.fetchPriority = 'low';
    preload.sizes = next.sizes; preload.srcset = next.srcSet; preload.src = next.src;
  }, [photos, index, photo?.id, loadedId]);
  return <div className="gallery-shell">
    <header className="gallery-header"><a className="wordmark" href="/">bejamin<span className="brand-dot">.</span></a><span className="eyebrow">PHOTOGRAPHY</span><a className="quiet-link" href="/admin">Studio</a></header>
    <main className="gallery-main">
      <div className="gallery-intro"><span className="eyebrow">A PERSONAL COLLECTION</span><h1>Life, held still.</h1><p>Small moments. A different perspective.</p></div>
      <div className="photo-stage">
        {loading ? <div className="gallery-placeholder" role="status"><span className="loader"/>Loading the collection…</div> : error ? <div className="gallery-placeholder"><h2>Just a moment.</h2><p role="alert">{error}</p><button onClick={() => setAttempt(a => a + 1)}>Try again</button></div> : photo ? <figure key={photo.id}>
          <div className="photo-frame">{imageFailed ? <div className="gallery-placeholder" role="alert">This photograph could not be loaded.</div> : <img src={image!.src} srcSet={image!.srcSet} sizes={image!.sizes} width={photo.width} height={photo.height} style={{ maxWidth: image!.width, maxHeight: image!.height }} decoding="async" fetchPriority="high" alt={photo.description || photo.title} onLoad={() => setLoadedId(photo.id)} onError={() => setImageFailed(true)}/>}</div>
          <figcaption><div><h2>{photo.title}</h2><span>{photo.category} <span className="caption-divider">/</span> {new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(photo.date))}</span></div>{photo.linkUrl && <a href={photo.linkUrl} target="_blank" rel="noopener noreferrer">Explore photograph</a>}</figcaption>
        </figure> : <div className="gallery-placeholder empty-gallery"><span className="frame-mark" aria-hidden="true">▣</span><h2>A collection in the making.</h2><p>New photographs will appear here soon.</p></div>}
      </div>
      <nav className="gallery-controls" aria-label="Photograph navigation"><button disabled={!photo || index === 0} onClick={() => setIndex(i => i - 1)}>Previous</button><span aria-live="polite">{photos.length ? `${String(index + 1).padStart(2, '0')} / ${String(photos.length).padStart(2, '0')}` : '— / —'}</span><button disabled={!photo || index >= photos.length - 1} onClick={() => setIndex(i => i + 1)}>Next</button></nav>
    </main><footer className="gallery-footer"><span>© {new Date().getFullYear()} Bejamin</span><span>One frame at a time.</span></footer>
  </div>;
}
