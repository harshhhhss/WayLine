/**
 * Light / dark / system.
 *
 * The stylesheet does the work: tokens are redefined under
 * `prefers-color-scheme: dark` *and* under `[data-theme="dark"]`, so the
 * default follows the OS and an explicit choice overrides it. All this does is
 * set the attribute and remember the choice.
 */

import { useEffect, useState } from 'react';

import { KEYS } from '../storage.js';

const STORAGE_KEY = KEYS.theme;
const MODES = [
  { value: 'system', label: 'System', icon: '◐' },
  { value: 'light', label: 'Light', icon: '☀' },
  { value: 'dark', label: 'Dark', icon: '☾' },
];

function readStored() {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return ['light', 'dark', 'system'].includes(value) ? value : 'system';
  } catch {
    // Private browsing can throw on access.
    return 'system';
  }
}

export default function ThemeToggle() {
  const [mode, setMode] = useState(readStored);

  useEffect(() => {
    const root = document.documentElement;

    // "system" means no attribute at all, letting the media query decide.
    if (mode === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', mode);

    try {
      window.localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      /* not fatal - the attribute is already applied */
    }
  }, [mode]);

  return (
    <div className="theme-toggle" role="group" aria-label="Colour theme">
      {MODES.map((option) => (
        <button
          key={option.value}
          type="button"
          className={mode === option.value ? 'theme-button is-active' : 'theme-button'}
          aria-pressed={mode === option.value}
          onClick={() => setMode(option.value)}
          title={`${option.label} theme`}
        >
          <span aria-hidden="true">{option.icon}</span>
          <span className="sr-only">{option.label} theme</span>
        </button>
      ))}
    </div>
  );
}
