import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Sync initial theme state before React mounts
try {
  const storedTheme = localStorage.getItem('routefare_theme');
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const shouldUseDark = storedTheme ? storedTheme === 'dark' : prefersDark;
  document.documentElement.classList.toggle('dark', shouldUseDark);
} catch {
  // Ignore storage errors
}

registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(<App />);
