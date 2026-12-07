import { useCallback, useEffect, useRef, useState } from 'react';
import { api, message } from '../api';
interface Check { name: string; ok: boolean; detail: string }
interface Connection { ok: boolean; local: boolean; checkedAt: string; manifestUrl: string | null; checks: Check[] }
export function ConnectionStatus() {
  const [checks, setChecks] = useState<Check[]>([]); const [busy, setBusy] = useState(true);
  const [local, setLocal] = useState(false); const [checkedAt, setCheckedAt] = useState('');
  const alive = useRef(true); const inFlight = useRef(false); const controller = useRef<AbortController | null>(null);
  const check = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true);
    const abort = new AbortController(); controller.current = abort;
    const timer = setTimeout(() => abort.abort(), 15000);
    const results: Check[] = [];
    try {
      const result = await api<Connection>('connection', 'GET', undefined, abort.signal);
      results.push({ name: 'Admin API', ok: true, detail: 'Backend and administrator session are available.' }, ...result.checks);
      if (alive.current) setLocal(result.local);
      const manifestUrl = import.meta.env.VITE_PHOTO_MANIFEST_URL;
      if (!manifestUrl || /example\.com/.test(manifestUrl)) results.push({ name: 'Gallery manifest', ok: false, detail: 'Set VITE_PHOTO_MANIFEST_URL in .env.local, then restart the frontend.' });
      else {
        if (result.manifestUrl && new URL(manifestUrl).href !== new URL(result.manifestUrl).href) results.push({ name: 'Matching image domains', ok: false, detail: 'VITE_PHOTO_MANIFEST_URL does not match the backend public image domain. Point both to the same bucket.' });
        try {
          const response = await fetch(manifestUrl, { signal: abort.signal, cache: 'no-store', credentials: 'omit' });
          if (!response.ok) throw new Error(response.status === 404 ? 'photos.json is missing. Publish a photograph or initialize the manifest.' : `Public manifest returned HTTP ${response.status}.`);
          const data = await response.json();
          if (data.version !== 1 || !Array.isArray(data.photos)) throw new Error('The public manifest has an invalid format.');
          results.push({ name: 'Gallery manifest', ok: true, detail: 'The browser can read photos.json from the public bucket.' });
        } catch (e) { results.push({ name: 'Gallery manifest', ok: false, detail: e instanceof TypeError ? 'Browser cannot fetch the manifest. Check the public URL, bucket public access and GET CORS.' : message(e) }); }
      }
    } catch (e) { results.push({ name: 'Admin API', ok: false, detail: abort.signal.aborted ? 'Connection check timed out. Make sure the backend is running on port 8787.' : message(e) }); }
    finally {
      clearTimeout(timer); inFlight.current = false;
      if (alive.current) { setChecks(results); setCheckedAt(new Date().toLocaleTimeString()); setBusy(false); }
    }
  }, []);
  useEffect(() => {
    alive.current = true; void check();
    const interval = setInterval(() => { if (!document.hidden) void check(); }, 60000);
    // Let an in-flight read-only check finish across React StrictMode's effect
    // remount. State updates remain guarded after a real unmount.
    return () => { alive.current = false; clearInterval(interval); };
  }, [check]);
  const healthy = checks.length > 0 && checks.every(c => c.ok);
  const tone = busy ? 'checking' : healthy && !local ? 'connected' : 'attention';
  return <details className="connection-status"><summary><span className={`connection-light ${tone}`} aria-hidden="true"/>{busy ? 'Checking connection…' : healthy ? local ? 'Cloudflare reachable · local dev' : 'Cloudflare connected' : 'Connection needs setup'}</summary><div className="connection-popover"><div className="connection-heading"><strong>Cloudflare connection</strong><button disabled={busy} onClick={() => void check()}>{busy ? 'Checking…' : 'Check again'}</button></div><p className="connection-explainer">Read-only checks. Upload permission and PUT CORS are verified by an actual upload.</p>{checks.map(c => <div className="connection-check" key={c.name}><span className={`connection-light ${c.ok ? 'connected' : 'attention'}`} aria-hidden="true"/><div><strong>{c.name} · {c.ok ? 'OK' : 'Needs setup'}</strong><p>{c.detail}</p></div></div>)}{local && <p className="connection-local">Local development: bucket bindings may be emulated. For real uploads, set remote = true on both R2 bindings in backend/wrangler.toml and sign in with Wrangler.</p>}{checkedAt && <small>Last checked {checkedAt}</small>}</div></details>;
}
