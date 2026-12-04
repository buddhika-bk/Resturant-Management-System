import {useState} from 'react';
import {Icon} from './icons';

const appearanceKey = 'mintpos:appearance';

function initialAppearance() {
  try {
    const saved = localStorage.getItem(appearanceKey);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Use the device setting when browser storage is unavailable.
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyAppearance(mode) {
  document.documentElement.dataset.appearance = mode;
  document.querySelector('meta[name="theme-color"]').content = mode === 'dark' ? '#0b1011' : '#f8f8f8';
}

applyAppearance(initialAppearance());

export function AppearanceToggle({className = ''}) {
  const [mode, setMode] = useState(() => document.documentElement.dataset.appearance);
  const next = mode === 'dark' ? 'light' : 'dark';
  const label = `Switch to ${next} mode`;

  function toggle() {
    applyAppearance(next);
    setMode(next);
    try { localStorage.setItem(appearanceKey, next); } catch { /* Keep the current tab usable. */ }
  }

  return <button type="button" className={`appearance-toggle ${className}`} onClick={toggle} aria-label={label} title={label}>
    <Icon name={next === 'dark' ? 'moon' : 'sun'} size={17}/><span>{next === 'dark' ? 'Dark mode' : 'Light mode'}</span>
  </button>;
}
