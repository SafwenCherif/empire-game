import { adviceFor, formatDate, type Advice } from '@empire/domain';
import { defend } from './command.js';
import { ui, useGame, useStore } from './store.js';

const run = (go: Advice['go']): void => {
  if (go.kind === 'WAIT') ui.speed('SKIP');
  else if (go.kind === 'PANEL') ui.openPanel(go.panel);
  else if (go.kind === 'REALM') {
    ui.select({ kind: 'REALM', id: go.id }, true);
  } else if (go.kind === 'SIEGE') {
    ui.scene({ kind: 'SIEGE', castleId: go.id });
  } else if (go.kind === 'DEFEND') defend(go.armyId);
  else ui.select({ kind: go.kind, id: go.id }, true);
};

export function CouncilBox() {
  const game = useGame();
  const { panel } = useStore();
  const advice = adviceFor(game);
  const urgent = advice.filter((item) => item.tone === 'urgent');
  return (
    <button
      className="g-council-head"
      aria-expanded={panel === 'COUNCIL'}
      onClick={() => ui.panel('COUNCIL')}
    >
      <strong>Council</strong>
      <b className={urgent.length ? 'g-bad' : 'g-good'}>
        {urgent.length ? urgent.length + ' urgent' : 'No urgency'}
      </b>
      <span>{(urgent[0] ?? advice[0])?.title}</span>
    </button>
  );
}
export function CouncilDetails() {
  const game = useGame();
  const advice = adviceFor(game);
  const news = game.log
    .filter((entry) => entry.own)
    .slice(-3)
    .reverse();
  return (
    <div className="g-advisers">
      <ul>
        {advice.map((entry) => (
          <li key={entry.id} className={`g-advice g-${entry.tone}`}>
            <div>
              <strong>{entry.title}</strong>
              <p>{entry.text}</p>
            </div>
            <button className="g-button" onClick={() => run(entry.go)}>
              {entry.button}
            </button>
          </li>
        ))}
      </ul>
      {news.length > 0 ? (
        <ol className="g-news">
          {news.map((entry) => (
            <li key={entry.id} className={`g-news-${entry.tone}`}>
              <time>{formatDate(entry.day, true)}</time>
              {entry.text}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
