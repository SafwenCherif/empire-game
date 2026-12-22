import { forceOutcomes, type BattleState } from '@empire/domain';
import type { BattleLaunch } from './war-room.js';

const REASONS = {
  ROUT: 'The beaten army broke and fled the field.',
  WITHDRAWAL: 'The beaten army withdrew from the field.',
  ANNIHILATION: 'The beaten army was cut to pieces.',
  EXHAUSTION: 'Night fell with neither army able to finish the other.',
  DECREE: 'The outcome was decreed by the sovereign.',
  KING_SLAIN: 'The king was slain and his host dissolved in panic.',
} as const;

function thousands(value: number): string {
  return `${(Math.round(value / 100) / 10).toFixed(1)}k`;
}

interface BattleSummaryProps {
  locked?: boolean;
  launch: BattleLaunch;
  battle: BattleState;
  busy: boolean;
  onRecord: () => void;
  onDiscard: () => void;
}

/** The result of a battle that was fought instantly, with no scene. */
export function BattleSummary({
  locked,
  launch,
  battle,
  busy,
  onRecord,
  onDiscard,
}: BattleSummaryProps) {
  const result = battle.result;
  const names = {
    A: launch.setup.attackers.map((force) => force.name).join(' + '),
    B: launch.setup.defenders.map((force) => force.name).join(' + '),
  };
  return (
    <div
      className="siege-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Battle result"
    >
      <div className="siege-modal battle-summary">
        <header className="siege-header">
          <div>
            <span className="panel-kicker">
              BATTLE RESOLVED / {launch.year} AD
            </span>
            <h2>
              {names.A} <em>against</em> {names.B}
            </h2>
          </div>
        </header>
        {result ? (
          <div className="battle-result battle-result-inline">
            <h3>
              {result.winner === 'DRAW'
                ? 'A bloody draw'
                : `Victory for ${names[result.winner]}`}
            </h3>
            <p>{REASONS[result.reason]}</p>
            <table>
              <thead>
                <tr>
                  <th>Empire</th>
                  <th>Marched</th>
                  <th>Dead</th>
                  <th>Fled</th>
                  <th>Cannons lost</th>
                  <th>King</th>
                </tr>
              </thead>
              <tbody>
                {forceOutcomes(battle).map((outcome) => (
                  <tr key={`${outcome.side}${outcome.forceIndex}`}>
                    <td>{outcome.name}</td>
                    <td>{thousands(outcome.startMen)}</td>
                    <td>{thousands(outcome.deadMen)}</td>
                    <td>{thousands(outcome.fledMen)}</td>
                    <td>
                      {outcome.lostCannons} / {outcome.startCannons}
                    </td>
                    <td>{outcome.kingFate.toLowerCase()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="siege-actions">
              <button
                className="button-secondary"
                hidden={locked}
                disabled={busy || locked}
                onClick={onDiscard}
              >
                Discard
              </button>
              <button
                className="button-primary"
                disabled={busy}
                onClick={onRecord}
              >
                {busy ? 'Recording…' : 'Record the battle'}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

interface WarDefeatProps {
  attackerName: string;
  defenderName: string;
  draw: boolean;
  onKeep: () => void;
  onCounter: () => void;
}

/** After the attackers fail to take the drawn land: what happens next? */
export function WarDefeatDialog({
  attackerName,
  defenderName,
  draw,
  onKeep,
  onCounter,
}: WarDefeatProps) {
  return (
    <div
      className="siege-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="After the war"
    >
      <div className="siege-modal battle-summary">
        <header className="siege-header">
          <div>
            <span className="panel-kicker">THE WAR IS OVER</span>
            <h2>
              {draw ? 'Nobody won the war' : `${attackerName} was defeated`}
            </h2>
          </div>
        </header>
        <div className="battle-result battle-result-inline">
          <p>
            {draw
              ? `Neither side could win, so the drawn land stays with ${defenderName}.`
              : `${defenderName} turned the invasion back. What does the victor take?`}
          </p>
          <div className="war-defeat-choices">
            <button className="button-secondary" onClick={onKeep}>
              <strong>{defenderName} keeps its lands</strong>
              <span>Nothing changes on the map.</span>
            </button>
            {!draw ? (
              <button className="button-primary" onClick={onCounter}>
                <strong>
                  {defenderName} takes land from {attackerName}
                </strong>
                <span>You draw the lands that change hands.</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
