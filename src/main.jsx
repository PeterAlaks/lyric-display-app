// src/main.jsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/fonts.css';
import './index.css';
import useLyricsStore from './context/LyricsStore';
import { registerChunkLoadRecovery } from './utils/chunkLoadRecovery';
import { installRuntimeDiagnostics } from './utils/runtimeDiagnostics';

registerChunkLoadRecovery();
installRuntimeDiagnostics();

if (typeof window !== 'undefined' && window.electronAPI) {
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
