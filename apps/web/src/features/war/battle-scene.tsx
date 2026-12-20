import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FIELD_HEIGHT,
  FIELD_WIDTH,
  createBattle,
  declareVictory,
  forceOutcomes,
  orderType,
  orderUnits,
  setStance,
  sideSummary,
  stepBattle,
  unitAt,
  type BattleState,
  type SideId,
  type Stance,
  type UnitType,
} from '@empire/domain';
import {
  createLayers,
  drawBattle,
  type BattleLayers,
} from './battle-render.js';
import type { BattleLaunch } from './war-room.js';

interface BattleSceneProps {
  launch: BattleLaunch;
  /** Which side(s) you command at the start (default: the attackers). */
  initialCommand?: 'A' | 'B' | 'BOTH' | 'NONE';
  recordLabel?: string;
  discardLabel?: string;
  onRecord: (state: BattleState) => void;
  onDiscard: () => void;
}

type Command = 'A' | 'B' | 'BOTH' | 'NONE';

const STEP = 0.1;
const TYPE_LABELS: Record<UnitType, string> = {
  INFANTRY: 'Infantry',
  CAVALRY: 'Cavalry',
  ARCHERS: 'Archers',
  CANNON: 'Cannons',
  KING: 'King',
};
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

function formatClock(seconds: number): string {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default function BattleScene({
  launch,
  initialCommand = 'A',
  recordLabel = 'Record the battle',
  discardLabel = 'Leave without recording',
  onRecord,
  onDiscard,
}: BattleSceneProps) {
  const stateRef = useRef<BattleState | null>(null);
  if (!stateRef.current) stateRef.current = createBattle(launch.setup);
  const state = stateRef.current;
  const layersRef = useRef<BattleLayers | null>(null);
  if (!layersRef.current) layersRef.current = createLayers(state.rng);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [paused, setPaused] = useState(true);
  const [speed, setSpeed] = useState(2);
  const [command, setCommand] = useState<Command>(initialCommand);
  const [activeSide, setActiveSide] = useState<SideId>('A');
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [hoverId, setHoverId] = useState<number | null>(null);
  const [focusId, setFocusId] = useState<number | null>(null);
  const [, setTick] = useState(0);

  const pausedRef = useRef(paused);
  const speedRef = useRef(speed);
  const viewRef = useRef({ selected, hoverId, focusId });
  pausedRef.current = paused;
  speedRef.current = speed;
  viewRef.current = { selected, hoverId, focusId };

  const commanded: Record<SideId, boolean> = {
    A: command === 'A' || command === 'BOTH',
    B: command === 'B' || command === 'BOTH',
  };
  state.ai.A = !commanded.A;
  state.ai.B = !commanded.B;
  const controlledSide: SideId | null = commanded[activeSide]
    ? activeSide
    : commanded.A
      ? 'A'
      : commanded.B
        ? 'B'
        : null;

  const sideNames = useMemo(
    () => ({
      A: launch.setup.attackers.map((force) => force.name).join(' + '),
      B: launch.setup.defenders.map((force) => force.name).join(' + '),
    }),
    [launch],
  );

  // Simulation + render loop.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let accumulator = 0;
    const ctx = canvasRef.current?.getContext('2d');
    const frame = (now: number): void => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const live = !state.result || state.time < state.result.time + 8;
      if (!pausedRef.current && live) {
        accumulator += dt * speedRef.current;
        let guard = 0;
        while (accumulator >= STEP && guard < 40) {
          stepBattle(state, STEP);
          accumulator -= STEP;
          guard += 1;
        }
      }
      if (ctx) drawBattle(ctx, layersRef.current!, state, viewRef.current);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const hud = window.setInterval(() => setTick((value) => value + 1), 250);
    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(hud);
    };
  }, [state]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (
        event.target instanceof HTMLElement &&
        ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName)
      ) {
        return;
      }
      if (event.key === ' ') {
        event.preventDefault();
        setPaused((value) => !value);
      } else if (event.key === '1' || event.key === '2' || event.key === '4') {
        setSpeed(Number(event.key));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toField = (
    event: React.MouseEvent<HTMLCanvasElement>,
  ): { x: number; y: number } => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * FIELD_WIDTH) / rect.width,
      y: ((event.clientY - rect.top) * FIELD_HEIGHT) / rect.height,
    };
  };

  const selectedUnits = state.units.filter(
    (unit) =>
      selected.has(unit.id) && unit.state === 'ACTIVE' && commanded[unit.side],
  );

  const onClick = (event: React.MouseEvent<HTMLCanvasElement>): void => {
    const { x, y } = toField(event);
    const unit = unitAt(state, x, y, 8);
    if (!unit || unit.state === 'GONE') {
      setSelected(new Set());
      setFocusId(null);
      return;
    }
    if (commanded[unit.side]) {
      setActiveSide(unit.side);
      const next = new Set(event.shiftKey ? selected : []);
      if (event.shiftKey && next.has(unit.id)) next.delete(unit.id);
      else next.add(unit.id);
      setSelected(next);
    } else {
      setFocusId(unit.id);
    }
  };

  const onContext = (event: React.MouseEvent<HTMLCanvasElement>): void => {
    event.preventDefault();
    if (selectedUnits.length === 0) return;
    const { x, y } = toField(event);
    const hit = unitAt(state, x, y, 8);
    const ids = selectedUnits.map((unit) => unit.id);
    if (
      hit &&
      hit.type === 'KING' &&
      hit.side === selectedUnits[0]!.side &&
      hit.state === 'ACTIVE'
    ) {
      // Right-click your own king: guard him (Shift: ride out with him).
      orderUnits(
        state,
        ids.filter((id) => id !== hit.id),
        { kind: event.shiftKey ? 'ESCORT' : 'GUARD', targetId: hit.id },
      );
    } else if (
      hit &&
      hit.side !== selectedUnits[0]!.side &&
      hit.state === 'ACTIVE'
    ) {
      orderUnits(state, ids, { kind: 'ATTACK', targetId: hit.id });
      setFocusId(hit.id);
    } else {
      orderUnits(state, ids, { kind: 'MOVE', x, y });
    }
  };

  const onMove = (event: React.MouseEvent<HTMLCanvasElement>): void => {
    const { x, y } = toField(event);
    const unit = unitAt(state, x, y, 8);
    setHoverId(unit && unit.state !== 'GONE' ? unit.id : null);
  };

  const selectType = (side: SideId, type: UnitType): void => {
    setSelected(
      new Set(
        state.units
          .filter(
            (unit) =>
              unit.side === side &&
              unit.state === 'ACTIVE' &&
              unit.type === type,
          )
          .map((unit) => unit.id),
      ),
    );
  };

  const kingFor = (side: SideId) => {
    const kings = state.units.filter(
      (unit) =>
        unit.side === side && unit.type === 'KING' && unit.state === 'ACTIVE',
    );
    const first = selectedUnits[0];
    return (
      (first
        ? kings.find((king) => king.forceIndex === first.forceIndex)
        : undefined) ?? kings[0]
    );
  };
  const kingsOf = (side: SideId) =>
    state.units.filter(
      (unit) =>
        unit.side === side && unit.type === 'KING' && unit.state === 'ACTIVE',
    );
  const focusUnit =
    focusId !== null
      ? state.units.find((unit) => unit.id === focusId)
      : undefined;
  const result = state.result;
  const summaryA = sideSummary(state, 'A');
  const summaryB = sideSummary(state, 'B');
  const winnerName = result
    ? result.winner === 'DRAW'
      ? 'A bloody draw'
      : `Victory for ${sideNames[result.winner]}`
    : '';
  const settled = result !== null && state.time >= result.time + 3;

  const sideHud = (side: SideId): React.ReactNode => {
    const summary = side === 'A' ? summaryA : summaryB;
    const fraction =
      summary.startMen > 0 ? summary.activeMen / summary.startMen : 0;
    const force = launch.setup[side === 'A' ? 'attackers' : 'defenders'];
    return (
      <div className={`battle-side battle-side-${side}`}>
        <div className="battle-side-title">
          <span
            className="empire-swatch"
            style={{ backgroundColor: force[0]?.color }}
          />
          <strong>{side === 'A' ? 'Attackers' : 'Defenders'}</strong>
          <em>
            {sideNames[side]}
            {commanded[side] ? ' · you' : ' · AI'}
          </em>
        </div>
        <div className="siege-bar">
          <i style={{ width: `${Math.round(fraction * 100)}%` }} />
        </div>
        <div className="battle-side-stats">
          <span>
            {thousands(summary.activeMen)} / {thousands(summary.startMen)}{' '}
            fighting
          </span>
          <span>{thousands(summary.routedMen)} fleeing</span>
          <span>{summary.cannons} cannons</span>
          <span>
            {'\u265A'} {summary.kingsAlive}/{summary.kingsTotal} king
            {summary.kingsTotal === 1 ? '' : 's'}
          </span>
          <span>morale {summary.averageMorale}</span>
        </div>
      </div>
    );
  };

  const selectedIds = selectedUnits.map((unit) => unit.id);

  return (
    <div
      className="siege-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Field battle"
    >
      <div className="siege-modal battle-modal">
        <header className="battle-header">
          <div>
            <span className="panel-kicker">
              FIELD BATTLE / {launch.year} AD
            </span>
            <h2>
              {sideNames.A} <em>against</em> {sideNames.B}
            </h2>
          </div>
          <div className="battle-clock">{formatClock(state.time)}</div>
        </header>
        <div className="battle-huds">
          {sideHud('A')}
          {sideHud('B')}
        </div>

        <div className="battle-stage">
          <canvas
            ref={canvasRef}
            className="battle-canvas"
            width={FIELD_WIDTH}
            height={FIELD_HEIGHT}
            aria-label="Battlefield seen from above"
            onClick={onClick}
            onContextMenu={onContext}
            onMouseMove={onMove}
            onMouseLeave={() => setHoverId(null)}
          />
          {paused && !result && state.time === 0 ? (
            <div className="battle-intro">
              <strong>The armies are deployed</strong>
              <span>
                Click your blocks to select them, right-click the ground to move
                or an enemy to attack. Cannons win battles; keep cavalry away
                from them.
              </span>
              <button
                className="button-primary"
                onClick={() => setPaused(false)}
              >
                Begin the battle
              </button>
            </div>
          ) : null}
          {result && settled ? (
            <div className="battle-result">
              <h3>{winnerName}</h3>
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
                  {forceOutcomes(state).map((outcome) => (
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
                <button className="button-secondary" onClick={onDiscard}>
                  {discardLabel}
                </button>
                <button
                  className="button-primary"
                  onClick={() => onRecord(state)}
                >
                  {recordLabel}
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="battle-controls">
          <div className="battle-row">
            <button
              className="button-secondary"
              onClick={() => setPaused(!paused)}
            >
              {paused ? 'Resume (Space)' : 'Pause (Space)'}
            </button>
            {[1, 2, 4].map((value) => (
              <button
                key={value}
                className={
                  speed === value ? 'button-primary' : 'button-secondary'
                }
                onClick={() => setSpeed(value)}
              >
                {value}×
              </button>
            ))}
            <label className="battle-command">
              <span>You command</span>
              <select
                value={command}
                onChange={(event) =>
                  setCommand(event.currentTarget.value as Command)
                }
              >
                <option value="A">The attackers</option>
                <option value="B">The defenders</option>
                <option value="BOTH">Both armies</option>
                <option value="NONE">Neither (watch)</option>
              </select>
            </label>
          </div>

          {controlledSide ? (
            <div className="battle-row">
              <strong className="battle-orders-title">
                {controlledSide === 'A' ? 'Attackers' : 'Defenders'}
              </strong>
              {commanded.A && commanded.B ? (
                <button
                  className="button-secondary"
                  onClick={() =>
                    setActiveSide(controlledSide === 'A' ? 'B' : 'A')
                  }
                >
                  Switch side
                </button>
              ) : null}
              {(['ADVANCE', 'HOLD', 'RETREAT'] as Stance[]).map((stance) => (
                <button
                  key={stance}
                  className={
                    state.stance[controlledSide] === stance
                      ? 'button-primary'
                      : 'button-secondary'
                  }
                  onClick={() => setStance(state, controlledSide, stance)}
                >
                  {stance === 'ADVANCE'
                    ? 'Advance'
                    : stance === 'HOLD'
                      ? 'Hold the line'
                      : 'Fall back'}
                </button>
              ))}
              <span className="battle-sep" />
              {(['INFANTRY', 'CAVALRY', 'ARCHERS', 'CANNON'] as UnitType[]).map(
                (type) => (
                  <button
                    key={type}
                    className="button-secondary"
                    onClick={() => selectType(controlledSide, type)}
                  >
                    Select {TYPE_LABELS[type].toLowerCase()}
                  </button>
                ),
              )}
            </div>
          ) : null}

          {controlledSide ? (
            <div className="battle-row">
              <span className="muted-copy">
                {selectedUnits.length > 0
                  ? `${selectedUnits.length} block${selectedUnits.length === 1 ? '' : 's'} selected`
                  : 'No blocks selected'}
              </span>
              <button
                className="button-secondary"
                disabled={selectedUnits.length === 0}
                onClick={() => orderUnits(state, selectedIds, { kind: 'HOLD' })}
              >
                Hold position
              </button>
              <button
                className="button-secondary"
                disabled={selectedUnits.length === 0}
                onClick={() => orderUnits(state, selectedIds, { kind: 'NONE' })}
              >
                Follow the army
              </button>
              <span className="battle-sep" />
              <button
                className="button-secondary"
                onClick={() =>
                  orderType(state, controlledSide, 'CAVALRY', {
                    kind: 'ATTACK',
                  })
                }
              >
                Cavalry charge
              </button>
              <button
                className="button-secondary"
                onClick={() =>
                  orderType(state, controlledSide, 'CAVALRY', {
                    kind: 'FLANK',
                    edge: 'TOP',
                  })
                }
              >
                Flank north
              </button>
              <button
                className="button-secondary"
                onClick={() =>
                  orderType(state, controlledSide, 'CAVALRY', {
                    kind: 'FLANK',
                    edge: 'BOTTOM',
                  })
                }
              >
                Flank south
              </button>
              <span className="battle-sep" />
              <button
                className="button-secondary"
                onClick={() =>
                  orderType(state, controlledSide, 'CANNON', { kind: 'NONE' })
                }
              >
                Guns fire at will
              </button>
              <button
                className="button-secondary"
                disabled={
                  !focusUnit ||
                  focusUnit.side === controlledSide ||
                  focusUnit.state !== 'ACTIVE'
                }
                onClick={() =>
                  focusUnit &&
                  orderType(state, controlledSide, 'CANNON', {
                    kind: 'ATTACK',
                    targetId: focusUnit.id,
                  })
                }
              >
                Guns focus on target
              </button>
            </div>
          ) : null}

          {controlledSide && kingsOf(controlledSide).length > 0 ? (
            <div className="battle-row">
              <strong className="battle-orders-title">THE KING</strong>
              <button
                className="button-secondary"
                onClick={() => selectType(controlledSide, 'KING')}
              >
                Select the king
              </button>
              <button
                className="button-secondary"
                disabled={
                  selectedUnits.length === 0 || !kingFor(controlledSide)
                }
                onClick={() => {
                  const king = kingFor(controlledSide);
                  if (king) {
                    orderUnits(
                      state,
                      selectedIds.filter((id) => id !== king.id),
                      { kind: 'GUARD', targetId: king.id },
                    );
                  }
                }}
                title="Selected blocks stay beside the king and defend him."
              >
                Guard the king
              </button>
              <button
                className="button-secondary"
                disabled={
                  selectedUnits.length === 0 || !kingFor(controlledSide)
                }
                onClick={() => {
                  const king = kingFor(controlledSide);
                  if (king) {
                    orderUnits(
                      state,
                      selectedIds.filter((id) => id !== king.id),
                      { kind: 'ESCORT', targetId: king.id },
                    );
                  }
                }}
                title="Selected blocks ride with the king wherever he attacks."
              >
                Escort the king into battle
              </button>
              <span className="battle-sep" />
              <button
                className="button-secondary"
                onClick={() =>
                  orderUnits(
                    state,
                    kingsOf(controlledSide).map((king) => king.id),
                    { kind: 'ATTACK' },
                  )
                }
              >
                The king leads the attack
              </button>
              <button
                className="button-secondary"
                onClick={() =>
                  orderUnits(
                    state,
                    kingsOf(controlledSide).map((king) => king.id),
                    { kind: 'HOLD' },
                  )
                }
              >
                The king holds back
              </button>
              <button
                className="button-secondary"
                onClick={() =>
                  orderUnits(
                    state,
                    kingsOf(controlledSide).map((king) => king.id),
                    {
                      kind: 'MOVE',
                      x: controlledSide === 'A' ? 25 : FIELD_WIDTH - 25,
                      y: FIELD_HEIGHT / 2,
                    },
                  )
                }
              >
                The king withdraws
              </button>
            </div>
          ) : null}

          <div className="battle-row battle-foot">
            <ul className="battle-log" aria-live="polite">
              {state.log.slice(-4).map((entry, index) => (
                <li key={`${entry.time}-${index}`}>
                  <b>{formatClock(entry.time)}</b> {entry.text}
                </li>
              ))}
            </ul>
            <details className="battle-overrule">
              <summary>Overrule fate</summary>
              <button
                className="button-secondary"
                disabled={!!result}
                onClick={() => declareVictory(state, 'A')}
              >
                Attackers win
              </button>
              <button
                className="button-secondary"
                disabled={!!result}
                onClick={() => declareVictory(state, 'B')}
              >
                Defenders win
              </button>
            </details>
            <button className="button-secondary" onClick={onDiscard}>
              Abandon the battle
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
