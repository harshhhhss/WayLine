import React from 'react';
import ReactDOM from 'react-dom/client';

import 'leaflet/dist/leaflet.css';
import './styles.css';
import './ui.css';
import './features.css';

import App from './App.jsx';
import { migrateLegacyStorage } from './storage.js';

// Before the first render: anything saved under the pre-Wayline keys is
// copied across, so an existing user's Recent trips survive the rename.
migrateLegacyStorage(window.localStorage);

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
