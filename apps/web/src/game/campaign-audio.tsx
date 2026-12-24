import { useEffect, useRef, useState } from 'react';
import { configure, cue, levels, listen, score, themeFor } from './audio.js';
import { useStore } from './store.js';

export function CampaignAudio() {
  const store = useStore();
  const { game, selection, panel } = store;
  const theme = themeFor(store);
  const decision = game?.decisions[0];
  useEffect(listen, []);
  const previous = useRef(game);
  useEffect(() => {
    if (previous.current !== game && store.founded && theme === 'peace')
      score('crown');
    else score(theme);
    previous.current = game;
  }, [theme, game, store.founded]);
  useEffect(() => {
    if (
      decision &&
      ['COLUMN', 'THREAT', 'WAR_DECLARED', 'BATTLE', 'SIEGE'].includes(
        decision.kind,
      )
    )
      cue('horn');
    else if (
      decision &&
      ['PEACE_OFFER', 'ALLIANCE_OFFER', 'COUNCIL'].includes(decision.kind)
    )
      cue('paper');
    else if (theme === 'victory') cue('crowd');
  }, [decision, theme]);
  useEffect(() => {
    if (panel) cue(panel === 'ECONOMY' ? 'coin' : 'paper');
  }, [panel]);
  useEffect(() => {
    if (!game || !selection) return;
    switch (selection.kind) {
      case 'ARMY':
        cue('march');
        break;
      case 'CASTLE':
        cue('seal');
        break;
      case 'PROVINCE':
        cue(game.provinces[selection.id]?.port ? 'sea' : 'paper');
        break;
      case 'REALM':
        cue('paper');
        break;
    }
  }, [game, selection]);
  useEffect(() => {
    if (theme === 'road') cue('march');
  }, [theme]);
  return null;
}

export function SoundSettings() {
  const [value, setValue] = useState(levels);
  function change(patch: Partial<typeof value>) {
    const next = { ...value, ...patch };
    setValue(next);
    configure(next);
  }
  return (
    <details className="g-audio">
      <summary>Sound · {value.muted ? 'Muted' : 'Music & effects'}</summary>
      {(['music', 'effects'] as const).map((name) => (
        <label key={name}>
          {name === 'music' ? 'Music' : 'Effects'}
          <input
            type="range"
            min="0"
            max="100"
            value={value[name]}
            onChange={(e) => change({ [name]: e.currentTarget.valueAsNumber })}
            onPointerUp={() => {
              if (name === 'effects') cue('seal');
            }}
          />
          <span>{value[name]}%</span>
        </label>
      ))}
      <label>
        <input
          type="checkbox"
          checked={value.muted}
          onChange={(e) => change({ muted: e.target.checked })}
        />
        Mute all
      </label>
    </details>
  );
}
