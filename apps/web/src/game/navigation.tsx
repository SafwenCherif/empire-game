import { useMemo, useState, useSyncExternalStore } from 'react';
import { armyVisible, livingRealms, type GameState } from '@empire/domain';
import { ui, useGame, useStore, type Selection } from './store.js';
import { CouncilBox } from './council.js';
import { Modal } from './ui.js';

const query = '(width < 1200px)';
function subscribe(listener: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}
export const useCompact = () =>
  useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);

function selected(game: GameState, s: Selection) {
  switch (s.kind) {
    case 'PROVINCE':
      return game.provinces[s.id];
    case 'CASTLE':
      return game.castles[s.id];
    case 'REALM':
      return game.realms[s.id];
    case 'ARMY': {
      const army = game.armies[s.id];
      return army && armyVisible(game, army) ? army : null;
    }
  }
}
export function Dock({ expanded }: { expanded: boolean }) {
  const game = useGame();
  const { selection } = useStore();
  const place = selection && selected(game, selection);
  const route =
    selection?.kind === 'ARMY' && game.armies[selection.id]?.mission;
  return (
    <footer className="g-dock">
      <CouncilBox />
      <button
        title="Go to capital (C)"
        aria-keyshortcuts="C"
        onClick={ui.capital}
      >
        Capital · C
      </button>
      {selection && place ? (
        <>
          <button
            className="g-summary"
            aria-expanded={expanded}
            onClick={() => ui.detail(!expanded)}
          >
            <strong>{place.name}</strong>
            <span>{expanded ? 'Collapse' : 'Details'}</span>
          </button>
          <button onClick={() => ui.flyTo(selection)}>
            {route ? 'Fit route' : 'Locate'}
          </button>
        </>
      ) : null}
    </footer>
  );
}

const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
export function Search() {
  const game = useGame();
  const [text, setText] = useState('');
  const entries = useMemo(() => {
    const rows: {
      item: Selection;
      name: string;
      caption: string;
      key: string;
    }[] = [];
    function add(item: Selection, name: string, caption: string) {
      rows.push({ item, name, caption, key: fold(name) });
    }
    for (const city of Object.values(game.provinces))
      add(
        { kind: 'PROVINCE', id: city.id },
        city.name,
        'City · ' + game.realms[city.ownerId]!.name,
      );
    for (const castle of Object.values(game.castles))
      add(
        { kind: 'CASTLE', id: castle.id },
        castle.name,
        'Castle · ' + game.provinces[castle.provinceId]!.name,
      );
    for (const realm of livingRealms(game))
      add({ kind: 'REALM', id: realm.id }, realm.name, 'Empire');
    for (const army of Object.values(game.armies))
      if (armyVisible(game, army))
        add(
          { kind: 'ARMY', id: army.id },
          army.name,
          'Army · ' + game.realms[army.realmId]!.name,
        );
    return rows;
  }, [game]);
  const q = fold(text);
  const matches = entries
    .filter((row) => row.key.includes(q))
    .sort(
      (a, b) =>
        a.key.indexOf(q) - b.key.indexOf(q) || a.name.localeCompare(b.name),
    );
  function choose(item: Selection) {
    ui.dialog(null);
    ui.select(item, true);
  }
  return (
    <Modal title="Find on the map" onClose={() => ui.dialog(null)}>
      <input
        className="g-search"
        autoFocus
        aria-label="Search the world"
        placeholder="City, castle, empire or visible army"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && matches[0] && !e.nativeEvent.isComposing)
            choose(matches[0].item);
        }}
      />
      <p role="status">
        {matches.length
          ? matches.length + ' matches · Enter opens the first'
          : 'No matches'}
      </p>
      <div>
        {matches.slice(0, 60).map(({ item, name, caption }) => (
          <button
            className="g-line"
            key={item.kind + item.id}
            onClick={() => choose(item)}
          >
            <span>
              {name}
              <small>{caption}</small>
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
