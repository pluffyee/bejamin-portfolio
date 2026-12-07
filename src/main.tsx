import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Gallery } from './pages/Gallery';
import { Admin } from './pages/Admin';
import './styles.css';
createRoot(document.getElementById('root')!).render(<StrictMode>{/^\/admin(?:\/|$)/.test(location.pathname) ? <Admin/> : <Gallery/>}</StrictMode>);
