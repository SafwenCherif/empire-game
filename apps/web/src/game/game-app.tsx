import { useEffect } from 'react';
import { Dock, useCompact } from './navigation.js';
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
  const { toasts, scene, selection, detail, panel } = useStore();
  const small = useCompact();
  const expanded =
    !!selection && (detail === 'OPEN' || (detail === 'AUTO' && !small));

  useEffect(() => runClock(), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const store = getStore();
      if (
        store.scene ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.defaultPrevented
      )
        return;
      if (event.key === 'Escape') {
        if (store.dialog) ui.dialog(null);
        else if (!store.game?.decisions.length) ui.back();
        event.preventDefault();
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        store.dialog ||
        store.game?.decisions.length ||
        target?.isContentEditable ||
        target?.closest('input,textarea,select') ||
        (event.key === ' ' && target?.closest('button'))
      )
        return;
      if (event.key === '/') {
        ui.dialog({ kind: 'SEARCH' });
        event.preventDefault();
        return;
      }
      if (event.key.toLowerCase() === 'c') {
        ui.capital();
        event.preventDefault();
        return;
      }
      if (event.key === ' ') {
        ui.speed(store.speed === 'PAUSED' ? 'NORMAL' : 'PAUSED');
      } else if (event.key in SPEED_KEYS) {
        ui.speed(SPEED_KEYS[event.key as keyof typeof SPEED_KEYS]);
      } else if (event.key.toLowerCase() === 'm') ui.speed('SKIP');
      else return;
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
      <TopBar />
      <div
        className="g-board"
        data-panel={panel}
        data-expanded={expanded}
        data-single={small && expanded && !!panel}
      >
        <GameMap />
        <Panel />
        <Inspector />
      </div>
      <Dock expanded={expanded} />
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
