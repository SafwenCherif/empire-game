import { CampaignAudio } from './game/campaign-audio.js';
import { lazy, Suspense, useState } from 'react';
import { GameApp } from './game/game-app.js';
import { StartScreen } from './game/start-screen.js';
import { useStore } from './game/store.js';
import './game/game.css';

const Sandbox = lazy(() => import('./sandbox/sandbox.js'));

/** The campaign is the game; the sandbox is a table to try things out on. */
export default function App() {
  const { game } = useStore();
  const [sandbox, setSandbox] = useState(false);
  if (sandbox) {
    return (
      <Suspense
        fallback={<div className="g-scene-loading">Opening the sandbox…</div>}
      >
        <Sandbox onExit={() => setSandbox(false)} />
      </Suspense>
    );
  }
  return (
    <>
      <CampaignAudio />
      {game ? <GameApp /> : <StartScreen onSandbox={() => setSandbox(true)} />}
    </>
  );
}
