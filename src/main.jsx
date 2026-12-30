// src/main.jsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/fonts.css';
import './index.css';
import { loadInterfaceLanguage } from './lib/i18n';
import { registerChunkLoadRecovery } from './utils/chunkLoadRecovery';
import { installRuntimeDiagnostics } from './utils/runtimeDiagnostics';

registerChunkLoadRecovery();
installRuntimeDiagnostics();

// Everything that renders is imported after this, because labels defined at the top of a module are read once.
await loadInterfaceLanguage();
const [{ default: App }, { default: useLyricsStore }] = await Promise.all([
  import('./App'),
  import('./context/LyricsStore'),
]);

if (window.electronAPI) {
  try {
    useLyricsStore.getState().setIsDesktopApp(true);
  } catch (error) {
    console.warn('Failed to initialize desktop mode flag:', error);
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
