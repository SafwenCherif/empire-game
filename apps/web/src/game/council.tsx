import { useState } from 'react';
import { adviceFor, formatDate, type Advice } from '@empire/domain';
import { defend } from './command.js';
import { ui, useGame } from './store.js';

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

/** Always on screen: what could be done next, and why. */
export function CouncilBox() {
  const game = useGame();
  const [open, setOpen] = useState(true);
  const advice = adviceFor(game).slice(0, 4);
  const news = game.log
    .filter((entry) => entry.own)
    .slice(-3)
    .reverse();
  return (
    <section className="g-council" aria-label="Your council">
      <button
        className="g-council-head"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <strong>What next?</strong>
        <span>{open ? 'Hide' : `${advice.length} suggestions`}</span>
      </button>
      {open ? (
        <>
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
        </>
      ) : null}
    </section>
  );
}
