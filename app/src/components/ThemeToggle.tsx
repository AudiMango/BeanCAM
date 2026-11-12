'use client';
import { useSyncExternalStore } from 'react';
import Icon from './Icon';
export type Theme = 'light' | 'dark';
const preferenceKey = 'beancam.theme';
function subscribe(update: () => void) {
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const storage = (event: StorageEvent) => {
    if (event.key === preferenceKey && (event.newValue === 'light' || event.newValue === 'dark'))
      document.documentElement.dataset.theme = event.newValue;
  };
  window.addEventListener('storage', storage);
  return () => {
    observer.disconnect();
    window.removeEventListener('storage', storage);
  };
}
/** Dark by default, like BEANParts. A host can supply theme/onThemeChange when embedded in BEANParts. */
export default function ThemeToggle({
  theme,
  onThemeChange,
}: {
  theme?: Theme;
  onThemeChange?: (theme: Theme) => void;
}) {
  const current = useSyncExternalStore(
    subscribe,
    () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'),
    () => 'dark',
  );
  const active = theme || current;
  function change() {
    const next = active === 'dark' ? 'light' : 'dark';
    if (onThemeChange) {
      onThemeChange(next);
      return;
    }
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(preferenceKey, next);
    } catch {
      /* Theme still works when storage is unavailable. */
    }
  }
  return (
    <button
      className="icon-button theme-toggle"
      aria-label="Light mode"
      aria-pressed={active === 'light'}
      title={active === 'dark' ? 'Light mode' : 'Dark mode'}
      onClick={change}
    >
      <Icon name="theme" />
    </button>
  );
}
