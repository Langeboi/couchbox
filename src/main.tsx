import { createRoot } from 'react-dom/client';
import { App } from './App';
import { OverlayWindow } from './screens/OverlayWindow';
import './styles.css';

// The performance overlay is a second window that opens this page with ?overlay.
const overlay = location.search === '?overlay';
document.documentElement.classList.toggle('overlay-page', overlay);
createRoot(document.getElementById('root')!).render(overlay ? <OverlayWindow /> : <App />);
