import React from 'react';
import { createRoot } from 'react-dom/client';
// Fonts are bundled (no network, and the page's security policy allows only 'self').
import '@fontsource/geist-sans/400.css';
import '@fontsource/geist-sans/500.css';
import '@fontsource/geist-sans/600.css';
import '@fontsource/geist-sans/700.css';
import '@fontsource/geist-mono/400.css';
import '@fontsource/geist-mono/500.css';
import { App } from './App';
import { applyStoredPalette } from './Themes';
import './styles.css';
import './studio.css';
import './custom.css';

// Surface anything that would otherwise fail silently (screenshots log console errors).
window.addEventListener('error', (e) => console.error('uncaught:', e.message, e.error?.stack ?? ''));
window.addEventListener('unhandledrejection', (e) => console.error('unhandled rejection:', String(e.reason?.stack ?? e.reason)));

applyStoredPalette(); // before the first paint
createRoot(document.getElementById('root')!, {
  onUncaughtError: (err, info) => console.error('render error:', String((err as Error)?.stack ?? err), info.componentStack ?? ''),
}).render(<App />);
