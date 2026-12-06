import React from 'react';
import ReactDOM from 'react-dom/client';

// One stylesheet entry, which pulls in Tailwind, the theme and the remaining
// hand-written sheets in explicit cascade layers. The layer ORDER is the
// reason this is a single import rather than a list of them here - see the
// comment at the top of index.css.
import './index.css';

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
