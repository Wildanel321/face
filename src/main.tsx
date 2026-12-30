import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { tauriAPI } from './api/tauriBridge';
import App from './App';
import './index.css';

// Bind Tauri 2 native Rust backend bridge when running inside Tauri WebView2
if (typeof window !== 'undefined' && !window.wfaAPI) {
  window.wfaAPI = tauriAPI;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>
);
