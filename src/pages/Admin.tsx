import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, bytes, message } from '../api';
import type { Manifest, Metadata, Photo, Stats } from '../types';
import { MetadataFields } from '../components/MetadataFields';
import { UploadPanel } from '../components/UploadPanel';
import { ConnectionStatus } from '../components/ConnectionStatus';
type View = 'overview' | 'photos' | 'upload';
export function Admin() {
  const [session, setSession] = useState<'checking' | 'login' | 'ready'>('checking');
  const [sessionError, setSessionError] = useState('');
  const [view, setView] = useState<View>(location.pathname.includes('upload') ? 'upload' : location.pathname.includes('photos') ? 'photos' : 'overview');
  const [photos, setPhotos] = useState<Photo[]>([]); const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [search, setSearch] = useState(''); const [category, setCategory] = useState('');
  const [editing, setEditing] = useState<Photo | null>(null); const [deleting, setDeleting] = useState<Photo | null>(null);
  const [saving, setSaving] = useState(false); const [dialogError, setDialogError] = useState(''); const [loggingOut, setLoggingOut] = useState(false);
  const [uploadDirty, setUploadDirty] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const check = useCallback(async () => {
    setSessionError(''); setSession('checking');
    try { await api('session'); setSession('ready'); }
    catch (e) { if (!(e instanceof ApiError && e.status === 401)) setSessionError(message(e)); setSession('login'); }
  }, []);
  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    const results = await Promise.allSettled([api<Manifest>('photos'), api<Stats>('stats')]);
    if (results[0].status === 'fulfilled') setPhotos(results[0].value.photos); else setError(message(results[0].reason));
    if (results[1].status === 'fulfilled') setStats(results[1].value); else setError(message(results[1].reason));
    setLoading(false);
  }, []);
  useEffect(() => { void check(); const expired = () => { setSession('login'); setSessionError('Your session has expired. Please sign in again.'); }; window.addEventListener('session-expired', expired); return () => window.removeEventListener('session-expired', expired); }, [check]);
  useEffect(() => { if (session === 'ready') void refresh(); }, [session, refresh]);
  useEffect(() => { if (editing || deleting) { setDialogError(''); dialog.current?.showModal(); } }, [editing?.id, deleting?.id]);
  const closeDialog = () => { if (saving) return; dialog.current?.close(); setEditing(null); setDeleting(null); };
  const navigate = (next: View) => { if (next === view) return; if (uploadDirty && !window.confirm('Leave the upload queue? Pending uploads will stop and unsaved details will be discarded.')) return; setUploadDirty(false); setView(next); history.replaceState(null, '', next === 'overview' ? '/admin/dashboard' : next === 'upload' ? '/admin/photos/upload' : '/admin/photos'); setNotice(''); };
  async function save(event: FormEvent) {
    event.preventDefault(); if (!editing) return; setSaving(true); setDialogError('');
    try {
      const { title, description, category, date, linkUrl, featured } = editing;
      await api(`photos/${editing.id}`, 'PATCH', { title, description, category, date, linkUrl, featured });
      dialog.current?.close(); setEditing(null); setNotice('Photograph updated.'); await refresh();
    } catch (e) { setDialogError(message(e)); } finally { setSaving(false); }
  }
  async function remove() {
    if (!deleting) return; setSaving(true); setDialogError('');
    try { await api(`photos/${deleting.id}`, 'DELETE'); dialog.current?.close(); setDeleting(null); setNotice('Photograph deleted.'); await refresh(); }
    catch (e) { setDialogError(message(e)); } finally { setSaving(false); }
  }
  if (session === 'checking') return <main className="login-shell"><div className="login-card" role="status"><span className="loader"/>Opening your studio…</div></main>;
  if (session === 'login') return <Login initialError={sessionError} onSuccess={() => setSession('ready')}/>;
  const categories = [...new Set(photos.map(p => p.category))].sort();
  const filtered = photos.filter(p => p.title.toLowerCase().includes(search.toLowerCase()) && (!category || p.category === category));
  return <div className="admin-shell"><aside className="sidebar">
    <a className="wordmark" href="/">bejamin<span className="brand-dot">.</span></a><div className="studio-label">THE PHOTOGRAPHY STUDIO</div>
    <nav aria-label="Studio navigation">{(['overview', 'photos', 'upload'] as View[]).map((item, i) => <button key={item} className={view === item ? 'nav-item active' : 'nav-item'} onClick={() => navigate(item)} aria-current={view === item ? 'page' : undefined}><span className="nav-symbol" aria-hidden="true">{['◫', '▧', '+'][i]}</span>{['Overview', 'Photo library', 'Upload photos'][i]}{item === 'photos' && <span className="nav-count">{photos.length}</span>}</button>)}</nav>
    <div className="sidebar-bottom"><a href="/" target="_blank" rel="noopener noreferrer">View portfolio</a><button disabled={loggingOut} onClick={async () => { if (uploadDirty && !window.confirm('Sign out and stop pending uploads? Unsaved upload details will be discarded.')) return; setLoggingOut(true); try { await api('logout', 'POST'); setUploadDirty(false); setSession('login'); } catch (e) { setError(message(e)); } finally { setLoggingOut(false); } }}>{loggingOut ? 'Signing out…' : 'Sign out'}</button><div className="admin-identity"><span className="avatar">B</span><div>Bejamin<span>Portfolio administrator</span></div></div></div>
  </aside><div className="admin-body"><header className="admin-topbar"><span>STUDIO <span className="slash">/</span> {view === 'overview' ? 'Overview' : view === 'photos' ? 'Photo library' : 'Upload photos'}</span><ConnectionStatus/></header>
    <main className="admin-main"><div className="page-heading"><div><span className="eyebrow">YOUR CREATIVE SPACE</span><h1>{view === 'overview' ? 'Welcome to your studio.' : view === 'photos' ? 'Your photo library.' : 'Make room for new moments.'}</h1><p>{view === 'overview' ? 'A home for your photographs, ready to share with the world.' : view === 'photos' ? 'Curate the collection. Every photograph has a story.' : 'Choose your photographs. We’ll take care of the different sizes.'}</p></div>{view !== 'upload' && <button className="primary" onClick={() => navigate('upload')}><span aria-hidden="true">+</span> Upload photos</button>}</div>
    {error && <div className="alert error" role="alert">{error}<button onClick={() => void refresh()}>Try again</button></div>}{notice && <div className="alert success" role="status">{notice}<button onClick={() => setNotice('')}>Dismiss</button></div>}
    {view === 'upload' ? <UploadPanel onPublished={() => { void refresh(); }} categories={categories} onDirtyChange={setUploadDirty}/> : <>
      {view === 'overview' && <><section className="stats-grid" aria-label="Portfolio overview"><Stat label="Photographs" value={stats?.totalPhotos ?? photos.length} detail="In your public collection"/><Stat label="Categories" value={stats?.categoryCount ?? categories.length} detail="Different ways of seeing"/><Stat label="Storage used" value={stats ? bytes(stats.totalStorageBytes) : '—'} detail="Originals and optimized images"/><Stat label="Pending uploads" value={stats?.pendingUploads ?? '—'} detail={stats?.failedUploads ? `${stats.failedUploads} expired uploads` : 'Ready for your next moment'}/></section><div className="section-heading"><div><span className="eyebrow">THE COLLECTION</span><h2>Recently added</h2></div><button className="text-button" onClick={() => navigate('photos')}>View all photos</button></div></>}
      {view === 'photos' && <div className="library-toolbar"><label className="search-field"><span aria-hidden="true">⌕</span><input aria-label="Search photographs by title" type="search" placeholder="Search photographs…" value={search} onChange={e => setSearch(e.target.value)}/></label><select aria-label="Filter by category" value={category} onChange={e => setCategory(e.target.value)}><option value="">All categories</option>{categories.map(c => <option key={c}>{c}</option>)}</select><span className="muted">{filtered.length} {filtered.length === 1 ? 'photograph' : 'photographs'}</span></div>}
      {loading && !photos.length ? <div className="empty-state" role="status"><span className="loader"/>Loading photographs…</div> : !photos.length ? <div className="empty-state"><div className="empty-icon" aria-hidden="true">▧</div><h2>It starts with one photograph.</h2><p>Upload your first image and begin your collection.</p><button className="primary" onClick={() => navigate('upload')}>Upload your first photo</button></div> : !filtered.length ? <div className="empty-state"><h2>No photographs found.</h2><p>Try a different title or category.</p><button onClick={() => { setSearch(''); setCategory(''); }}>Clear filters</button></div> : <div className="photo-grid">{(view === 'overview' ? stats?.recentUploads || photos.slice(0, 6) : filtered).map(photo => <article className="photo-card" key={photo.id}><div className="card-image"><img src={photo.thumbnailUrl} alt={photo.title} loading="lazy"/>{photo.featured && <span className="featured-badge">Featured</span>}</div><div className="card-content"><span className="card-category">{photo.category}</span><h3>{photo.title}</h3><div className="card-meta"><span>{photo.date}</span><span>{photo.width} × {photo.height}</span></div><div className="card-actions"><button onClick={() => setEditing(photo)}>Edit details</button><button aria-label={`Copy direct URL for ${photo.title}`} onClick={async () => { try { await navigator.clipboard.writeText(photo.imageUrl); setNotice('Direct image URL copied.'); } catch { setError('Could not access clipboard. Open Edit details to copy the image URL.'); } }}>Copy URL</button><button className="danger-text" onClick={() => setDeleting(photo)} aria-label={`Delete ${photo.title}`}>Delete</button></div></div></article>)}</div>}
    </>}
    </main><footer className="admin-footer">Made for the moments worth keeping.<span>Bejamin Studio</span></footer></div>
    <dialog ref={dialog} className="edit-dialog" onCancel={e => { if (saving) e.preventDefault(); else { setEditing(null); setDeleting(null); } }} onClose={() => { setEditing(null); setDeleting(null); }}>
      <div className="dialog-heading"><h2>{deleting ? 'Delete this photograph?' : 'The story behind the frame.'}</h2><button disabled={saving} aria-label="Close dialog" onClick={closeDialog}>×</button></div>
      {dialogError && <p className="alert error" role="alert">{dialogError}</p>}
      {editing && <form onSubmit={save}><MetadataFields value={editing} onChange={(value: Metadata) => setEditing({ ...editing, ...value })} disabled={saving}/><label className="direct-url">Direct image URL<input readOnly value={editing.imageUrl} onFocus={e => e.target.select()}/></label><div className="dialog-actions"><button type="button" disabled={saving} onClick={closeDialog}>Cancel</button><button className="primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button></div></form>}
      {deleting && <><p>“{deleting.title}” will be removed from the portfolio and storage. This cannot be undone.</p><div className="dialog-actions"><button disabled={saving} onClick={closeDialog}>Keep photograph</button><button className="danger" disabled={saving} onClick={() => void remove()}>{saving ? 'Deleting…' : 'Delete photograph'}</button></div></>}
    </dialog>
  </div>;
}
function Stat({ label, value, detail }: { label: string; value: string | number; detail: string }) { return <article className="stat"><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>; }
function Login({ onSuccess, initialError }: { onSuccess: () => void; initialError: string }) {
  const [password, setPassword] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(initialError); const [visible, setVisible] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await api('login', 'POST', { password }); setPassword(''); onSuccess(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <main className="login-shell"><a className="wordmark" href="/">bejamin<span className="brand-dot">.</span></a><section className="login-card"><span className="eyebrow">THE PHOTOGRAPHY STUDIO</span><h1>A space for your<br/>point of view.</h1><p>Sign in to curate your collection.</p><form onSubmit={submit}><label>Studio password<div className="password-field"><input autoFocus autoComplete="current-password" type={visible ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} required disabled={busy}/><button type="button" onClick={() => setVisible(v => !v)} aria-label={visible ? 'Hide password' : 'Show password'}>{visible ? 'Hide' : 'Show'}</button></div></label>{error && <div className="alert error" role="alert">{error}</div>}<button className="primary" disabled={busy} type="submit">{busy ? 'Opening studio…' : 'Enter studio'}</button></form><a className="text-button" href="/">Back to the photographs</a></section><span className="login-footer">One frame at a time.</span></main>;
}
