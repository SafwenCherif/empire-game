import { useEffect } from 'react';
import { CouncilBox } from './council.js';
import { Decisions } from './decisions.js';
import { Dialogs } from './dialogs.js';
import { GameMap } from './game-map.js';
import { Inspector } from './inspector.js';
import { Panel } from './panels.js';
import { Scenes } from './scenes.js';
import { getStore, runClock, saveNow, ui, useStore } from './store.js';
import { TopBar } from './top-bar.js';

const SPEED_KEYS = { '1': 'NORMAL', '2': 'FAST', '3': 'VERY_FAST' } as const;

export function GameApp() {
  const { toasts, scene } = useStore();

  useEffect(() => runClock(), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) {
        return;
      }
      const store = getStore();
      // The 3D scenes have keys of their own.
      if (store.scene || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === ' ') {
        ui.speed(store.speed === 'PAUSED' ? 'NORMAL' : 'PAUSED');
      } else if (event.key in SPEED_KEYS) {
        ui.speed(SPEED_KEYS[event.key as keyof typeof SPEED_KEYS]);
      } else if (event.key.toLowerCase() === 'm') ui.speed('SKIP');
      else if (event.key === 'Escape') {
        if (store.dialog) ui.dialog(null);
        else if (store.panel) ui.panel(store.panel);
        else ui.select(null);
      } else return;
      event.preventDefault();
    };
    const onHide = (): void => {
      if (document.visibilityState === 'hidden') saveNow();
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);

  return (
    <main className="g">
      <GameMap />
      <TopBar />
      <Panel />
      <CouncilBox />
      <Inspector />
      {scene ? <Scenes /> : null}
      <Dialogs />
      <Decisions />
      <div className="g-toasts" aria-live="polite">
        {toasts.map((toast) => (
          <p key={toast.id} className={`g-toast-${toast.tone}`}>
            {toast.text}
          </p>
        ))}
      </div>
    </main>
  );
}
