import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FIELD_HEIGHT,
  FIELD_WIDTH,
  concedeBattle,
  createBattle,
  declareVictory,
  forceOutcomes,
  formationsFor,
  orderBattleLine,
  orderGroupMove,
  orderType,
  orderUnits,
  setFormation,
  setStance,
  sideSummary,
  stepBattle,
  unitAt,
  type BattleState,
  type BattleUnit,
  type Formation,
  type SideId,
  type Stance,
  type UnitType,
} from '@empire/domain';
import { BattleView, type Point } from './battle-view.js';
import { TroopIcon } from './troop-icons.js';
import type { BattleLaunch } from './war-room.js';
import './battle.css';

type Command = 'A' | 'B' | 'BOTH' | 'NONE';

interface BattleSceneProps {
  onSound?: (name: 'horse' | 'steel' | 'cannon') => void;
  /**
   * Fought as part of a campaign: you command your own side, nothing can be
   * decreed, and giving the battle up means losing it.
   */
  campaign?: boolean;
  launch: BattleLaunch;
  /** Which side(s) you command at the start (default: the attackers). */
  initialCommand?: Command;
  recordLabel?: string;
  discardLabel?: string;
  onRecord: (state: BattleState) => void;
  onDiscard: () => void;
}

const STEP = 0.1;
const SPEEDS = [0.5, 1, 2, 4];
const CARD_TYPES: readonly { type: UnitType; label: string }[] = [
  { type: 'INFANTRY', label: 'Infantry' },
  { type: 'ARCHERS', label: 'Archers' },
  { type: 'CAVALRY', label: 'Cavalry' },
  { type: 'CANNON', label: 'Cannons' },
  { type: 'KING', label: 'King' },
];
const FORMATIONS: Record<Formation, { label: string; hint: string }> = {
  LINE: { label: 'Line', hint: 'The all-rounder.' },
  SQUARE: {
    label: 'Square',
    hint: 'Stops cavalry and cannot be flanked. Slow, and an easy target for cannons.',
  },
  LOOSE: {
    label: 'Loose',
    hint: 'Halves losses to cannons, but fights weakly hand to hand.',
  },
  WEDGE: { label: 'Wedge', hint: 'Makes the charge bite deeper.' },
};
const STANCES: readonly { stance: Stance; label: string; hint: string }[] = [
  {
    stance: 'ADVANCE',
    label: 'Advance',
    hint: 'Everyone without orders attacks.',
  },
  {
    stance: 'HOLD',
    label: 'Hold',
    hint: 'Everyone without orders stands and recovers.',
  },
  {
    stance: 'RETREAT',
    label: 'Retreat',
    hint: 'Leave the field and save the army.',
  },
];
const REASONS = {
  ROUT: 'The beaten army broke and fled the field.',
  WITHDRAWAL: 'The beaten army withdrew from the field.',
  ANNIHILATION: 'The beaten army was cut to pieces.',
  EXHAUSTION: 'Night fell with neither army able to finish the other.',
  DECREE: 'The outcome was decreed by the sovereign.',
  KING_SLAIN: 'The king was slain and his host dissolved in panic.',
} as const;

const thousands = (value: number): string =>
  `${(Math.round(value / 100) / 10).toFixed(1)}k`;

function formatClock(seconds: number): string {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

const average = (
  units: readonly BattleUnit[],
  pick: (unit: BattleUnit) => number,
): number => {
  const weight = units.reduce((sum, unit) => sum + unit.count, 0);
  return weight > 0
    ? units.reduce((sum, unit) => sum + pick(unit) * unit.count, 0) / weight
    : 0;
};

export default function BattleScene({
  campaign = false,
  onSound,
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
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<BattleView | null>(null);

  const [paused, setPaused] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [command, setCommand] = useState<Command>(initialCommand);
  const [activeSide, setActiveSide] = useState<SideId>(
    initialCommand === 'B' ? 'B' : 'A',
  );
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [focusId, setFocusId] = useState<number | null>(null);
  const [plates, setPlates] = useState(true);
  const [riding, ride] = useState(false);
  const [cinema, setCinema] = useState(false);
  const [inset, setInset] = useState(true);
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [, setTick] = useState(0);

  const pausedRef = useRef(paused);
  const speedRef = useRef(speed);
  pausedRef.current = paused;
  speedRef.current = speed;

  const commanded: Record<SideId, boolean> = {
    A: command === 'A' || command === 'BOTH',
    B: command === 'B' || command === 'BOTH',
  };
  state.ai.A = !commanded.A;
  state.ai.B = !commanded.B;
  const side: SideId | null = commanded[activeSide]
    ? activeSide
    : commanded.A
      ? 'A'
      : commanded.B
        ? 'B'
        : null;

  const names = useMemo(
    () => ({
      A: launch.setup.attackers.map((force) => force.name).join(' + '),
      B: launch.setup.defenders.map((force) => force.name).join(' + '),
    }),
    [launch],
  );
  const colors = {
    A: launch.setup.attackers[0]?.color ?? '#999',
    B: launch.setup.defenders[0]?.color ?? '#999',
  };

  // The view owns the frame loop; the page only refreshes its panels.
  useEffect(() => {
    let left = 0;
    let view: BattleView;
    try {
      view = new BattleView(
        canvasRef.current!,
        overlayRef.current!,
        state,
        (dt) => {
          if (pausedRef.current) return 0;
          if (state.result && state.time > state.result.time + 9) return 0;
          const firstFx = state.nextFx;
          const passed = dt * speedRef.current;
          left += passed;
          for (let guard = 0; left >= STEP && guard < 12; guard += 1) {
            stepBattle(state, STEP);
            left -= STEP;
          }
          if (onSound && state.nextFx !== firstFx) {
            for (const fx of state.fx) {
              if (fx.id < firstFx || fx.kind === 'arrow') continue;
              onSound(
                fx.kind === 'charge'
                  ? 'horse'
                  : fx.kind === 'clash'
                    ? 'steel'
                    : 'cannon',
              );
            }
          }
          left = Math.min(left, STEP);
          return passed;
        },
        initialCommand === 'B' ? 'B' : initialCommand === 'NONE' ? null : 'A',
      );
    } catch (error) {
      setFailed(error instanceof Error ? error.message : 'Unknown error');
      return;
    }
    viewRef.current = view;
    const panels = window.setInterval(() => {
      setTick((value) => value + 1);
      if (minimapRef.current) view.drawMinimap(minimapRef.current);
    }, 180);
    return () => {
      window.clearInterval(panels);
      viewRef.current = null;
      view.dispose();
    };
  }, [state, initialCommand, onSound]);

  const view = viewRef.current;
  if (view) {
    view.ui.selected = selected;
    view.ui.focusId = focusId;
    view.ui.showPlates = plates;
    view.insetEnabled = inset;
    view.cinema = cinema;
  }

  // Sub-scene window: keep the renderer's rectangle on top of the frame.
  const insetRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let raf = 0;
    const track = (): void => {
      const current = viewRef.current;
      const frame = insetRef.current;
      const canvas = canvasRef.current;
      if (current) {
        if (frame && canvas && current.subScene && !current.cinema) {
          const a = canvas.getBoundingClientRect();
          const b = frame.getBoundingClientRect();
          current.stage.inset = {
            x: b.left - a.left + 2,
            y: b.top - a.top + 2,
            width: Math.max(1, b.width - 4),
            height: Math.max(1, b.height - 4),
            shot: current.subScene.shot,
          };
        } else current.stage.inset = null;
      }
      raf = requestAnimationFrame(track);
    };
    raf = requestAnimationFrame(track);
    return () => cancelAnimationFrame(raf);
  }, []);

  const chosen = state.units.filter(
    (unit) =>
      selected.has(unit.id) && unit.state === 'ACTIVE' && commanded[unit.side],
  );
  const ids = chosen.map((unit) => unit.id);
  const mine = side
    ? state.units.filter(
        (unit) => unit.side === side && unit.state === 'ACTIVE',
      )
    : [];
  const kings = mine.filter((unit) => unit.type === 'KING');
  const kingOf =
    kings.find((king) => king.forceIndex === chosen[0]?.forceIndex) ?? kings[0];
  const royal = mine.find((u) => u.type === 'KING' && u.forceIndex === 0);
  const royalId = royal?.id;
  const mounted = riding && !!royal && !state.result;
  useEffect(() => {
    const unit = state.units.find((u) => u.id === royalId);
    viewRef.current?.ride(mounted && unit ? unit : null);
    if (mounted && unit) {
      setCinema(false);
      setSelected(new Set([unit.id]));
      setPaused(false);
      setInset(false);
      setPlates(false);
    }
    if (!mounted && riding) ride(false);
  }, [mounted, royalId, state, riding]);
  // Through the king's eyes the horizon belongs above the order panel.
  const bottomRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const current = viewRef.current;
    if (!current) return;
    current.stage.footer = mounted ? (bottomRef.current?.offsetHeight ?? 0) : 0;
  }, [mounted]);

  const focus =
    focusId === null
      ? undefined
      : state.units.find((unit) => unit.id === focusId);
  const result = state.result;
  const settled = result !== null && state.time >= result.time + 3.5;

  const selectWhere = (
    test: (unit: BattleUnit) => boolean,
    add = false,
  ): void =>
    setSelected(
      new Set([
        ...(add ? selected : []),
        ...mine.filter(test).map((unit) => unit.id),
      ]),
    );
  const guard = (kind: 'GUARD' | 'ESCORT'): void => {
    if (kingOf) {
      orderUnits(
        state,
        ids.filter((id) => id !== kingOf.id),
        { kind, targetId: kingOf.id },
      );
    }
  };

  // ---------------------------------------------------------------- pointer
  const drag = useRef<{
    button: number;
    start: Point;
    last: Point;
    field: Point | null;
    moved: boolean;
  } | null>(null);

  const local = (event: React.PointerEvent | React.WheelEvent): Point => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const unitUnder = (point: Point): BattleUnit | null => {
    if (!view) return null;
    const plate = view.plateAt(point.x, point.y);
    if (plate !== null)
      return state.units.find((unit) => unit.id === plate) ?? null;
    const at = view.fieldAt(point.x, point.y);
    return at ? unitAt(state, at.x, at.y, 6) : null;
  };

  const onPointerDown = (event: React.PointerEvent): void => {
    if (!view) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = local(event);
    drag.current = {
      button: event.button,
      start,
      last: start,
      field: view.fieldAt(start.x, start.y),
      moved: false,
    };
  };

  const onPointerMove = (event: React.PointerEvent): void => {
    if (!view) return;
    const point = local(event);
    const held = drag.current;
    if (!held) {
      const unit = unitUnder(point);
      view.ui.hoverId = unit && unit.state === 'ACTIVE' ? unit.id : null;
      return;
    }
    if (Math.hypot(point.x - held.start.x, point.y - held.start.y) > 6)
      held.moved = true;
    if (!held.moved) return;
    if (held.button === 1) {
      view.turn(
        (point.x - held.last.x) * -0.0052,
        (point.y - held.last.y) * 0.004,
      );
    } else if (held.button === 0 && side) {
      view.ui.band = { from: held.start, to: point };
    } else if (held.button === 0) {
      view.turn(
        (point.x - held.last.x) * -0.0052,
        (point.y - held.last.y) * 0.004,
      );
    } else if (held.button === 2 && held.field && ids.length > 0) {
      const to = view.fieldAt(point.x, point.y);
      if (to) view.ui.line = { from: held.field, to };
    }
    held.last = point;
  };

  const onPointerUp = (event: React.PointerEvent): void => {
    const held = drag.current;
    drag.current = null;
    if (!view || !held) return;
    const point = local(event);
    const { band, line } = view.ui;
    view.ui.band = null;
    view.ui.line = null;
    if (held.button === 0 && band) {
      const inside = new Set(view.unitsIn(band.from, band.to));
      selectWhere((unit) => inside.has(unit.id), event.shiftKey);
      return;
    }
    if (held.button === 0 && !held.moved) {
      const unit = unitUnder(point);
      if (!unit || unit.state !== 'ACTIVE') {
        if (!event.shiftKey) setSelected(new Set());
        setFocusId(null);
      } else if (commanded[unit.side]) {
        setActiveSide(unit.side);
        if (event.detail >= 2) {
          setSelected(
            new Set(
              state.units
                .filter(
                  (other) =>
                    other.side === unit.side &&
                    other.type === unit.type &&
                    other.state === 'ACTIVE',
                )
                .map((other) => other.id),
            ),
          );
        } else {
          const next = new Set(event.shiftKey ? selected : []);
          if (event.shiftKey && next.has(unit.id)) next.delete(unit.id);
          else next.add(unit.id);
          setSelected(next);
        }
      } else {
        setFocusId(unit.id);
      }
      return;
    }
    if (held.button !== 2 || ids.length === 0) return;
    if (held.moved && line) {
      orderBattleLine(state, ids, line.from, line.to);
      return;
    }
    const unit = unitUnder(point);
    if (unit && unit.state === 'ACTIVE' && unit.side !== chosen[0]!.side) {
      orderUnits(state, ids, { kind: 'ATTACK', targetId: unit.id });
      setFocusId(unit.id);
    } else if (unit?.type === 'KING' && unit.state === 'ACTIVE') {
      guard(event.shiftKey ? 'ESCORT' : 'GUARD');
    } else {
      const at = view.fieldAt(point.x, point.y);
      if (at) orderGroupMove(state, ids, at.x, at.y);
    }
  };

  // --------------------------------------------------------------- keyboard
  const keys = useRef(new Set<string>());
  const shortcuts = useRef<(event: KeyboardEvent) => void>(() => undefined);
  shortcuts.current = (event) => {
    const key = event.key.toLowerCase();
    const type = CARD_TYPES[Number(key) - 1]?.type;
    if (key === 'v' && royal) {
      if (!event.repeat) ride(!riding);
    } else if (mounted && royal && key === 'f') {
      const target = state.units
        .filter((u) => u.side !== royal.side && u.state === 'ACTIVE')
        .sort(
          (a, b) =>
            Math.hypot(a.x - royal.x, a.y - royal.y) -
            Math.hypot(b.x - royal.x, b.y - royal.y),
        )[0];
      if (target)
        orderUnits(state, [royal.id], { kind: 'ATTACK', targetId: target.id });
    } else if (mounted && key === 'escape') {
      ride(false);
    } else if (key === ' ') setPaused((value) => !value);
    else if (event.ctrlKey && key === 'a')
      selectWhere((unit) => unit.type !== 'KING');
    else if (type) selectWhere((unit) => unit.type === type, event.shiftKey);
    else if (key === '+' || key === '=')
      setSpeed(
        (value) =>
          SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(value) + 1)]!,
      );
    else if (key === '-')
      setSpeed((value) => SPEEDS[Math.max(0, SPEEDS.indexOf(value) - 1)]!);
    else if (key === 'h') orderUnits(state, ids, { kind: 'HOLD' });
    else if (key === 'f') orderUnits(state, ids, { kind: 'ATTACK' });
    else if (key === 'g') guard('GUARD');
    else if (key === 'c') setCinema((value) => !value);
    else if (key === 'escape') {
      setSelected(new Set());
      setCinema(false);
      setHelpOpen(false);
    } else return;
    event.preventDefault();
  };
  useEffect(() => {
    const typing = (event: KeyboardEvent): boolean =>
      event.target instanceof HTMLElement &&
      ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName);
    const held = keys.current;
    const down = (event: KeyboardEvent): void => {
      if (typing(event)) return;
      held.add(event.key.toLowerCase());
      shortcuts.current(event);
    };
    const up = (event: KeyboardEvent): void => {
      held.delete(event.key.toLowerCase());
    };
    const drop = (): void => held.clear();
    let raf = 0;
    let moving = false;
    let last = performance.now();
    const glide = (now: number): void => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const on = (...options: string[]): number =>
        options.some((name) => held.has(name)) ? 1 : 0;
      const right = on('d', 'arrowright') - on('a', 'arrowleft');
      const forward = on('w', 'arrowup') - on('s', 'arrowdown');
      const view = viewRef.current;
      const king =
        view && view.rider !== null
          ? state.units.find((u) => u.id === view.rider && u.state === 'ACTIVE')
          : null;
      if (king && view) {
        const z = on('w', 'z', 'arrowup') - on('s', 'arrowdown');
        if (right || z) {
          const s = Math.sin(view.heading),
            c = Math.cos(view.heading);
          orderUnits(state, [king.id], {
            kind: 'MOVE',
            x: Math.max(
              1,
              Math.min(FIELD_WIDTH - 1, king.x + 18 * (z * s - right * c)),
            ),
            y: Math.max(
              1,
              Math.min(FIELD_HEIGHT - 1, king.y + 18 * (z * c + right * s)),
            ),
          });
          moving = true;
        } else if (moving) {
          if (king.order.kind === 'MOVE')
            orderUnits(state, [king.id], { kind: 'HOLD' });
          moving = false;
        }
      } else if (right || forward) view?.pan(right, forward, dt);
      const turn = on('q') - on('e');
      if (turn) viewRef.current?.turn(turn * dt * 1.5, 0);
      raf = requestAnimationFrame(glide);
    };
    raf = requestAnimationFrame(glide);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', drop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', drop);
    };
  }, []);

  const summary = { A: sideSummary(state, 'A'), B: sideSummary(state, 'B') };
  const has = (type: UnitType): boolean =>
    chosen.some((unit) => unit.type === type);
  const formations = [
    ...new Set(chosen.flatMap((unit) => formationsFor(unit.type))),
  ];
  const foeIsTarget = focus && focus.state === 'ACTIVE' && focus.side !== side;

  const sideHead = (which: SideId) => (
    <div className={`bt-side bt-side-${which}`}>
      <strong>
        <i style={{ background: colors[which] }} />
        {names[which]}
      </strong>
      <span>
        {thousands(summary[which].activeMen)} men, {summary[which].cannons} guns
        {summary[which].routedMen > 0
          ? `, ${thousands(summary[which].routedMen)} fleeing`
          : ''}
      </span>
    </div>
  );

  return (
    <div
      className={`bt ${cinema ? 'bt-cinema' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Field battle"
    >
      <canvas ref={canvasRef} className="bt-canvas" />
      <canvas
        ref={overlayRef}
        className={`bt-canvas bt-overlay ${foeIsTarget || !side ? '' : 'bt-command'}`}
        aria-label="Battlefield. Drag to select, right-click to give orders."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          if (view) view.ui.hoverId = null;
        }}
        onContextMenu={(event) => event.preventDefault()}
        onWheel={(event) => view?.zoom(Math.exp(event.deltaY * 0.0011))}
      />

      <header className="bt-top">
        {sideHead('A')}
        <div className="bt-balance">
          <div>
            <i
              style={{
                flexGrow: Math.max(1, summary.A.activeMen),
                background: colors.A,
              }}
            />
            <i
              style={{
                flexGrow: Math.max(1, summary.B.activeMen),
                background: colors.B,
              }}
            />
          </div>
          <span>
            {launch.year} AD <b>{formatClock(state.time)}</b>
          </span>
        </div>
        {sideHead('B')}
      </header>

      <div className="bt-tools">
        <button onClick={() => setPaused(!paused)} title="Space">
          {paused ? 'Resume' : 'Pause'}
        </button>
        <div className="bt-speeds" role="group" aria-label="Speed">
          {SPEEDS.map((value) => (
            <button
              key={value}
              aria-pressed={speed === value}
              onClick={() => setSpeed(value)}
            >
              {value === 0.5 ? '½' : value}×
            </button>
          ))}
        </div>
        <button
          aria-pressed={mounted}
          disabled={!royal || !!state.result}
          title="V: see the battle through the king's eyes"
          onClick={() => ride(!riding)}
        >
          {mounted ? 'Field view' : 'King’s view'}
        </button>
        <button
          disabled={mounted}
          aria-pressed={cinema}
          onClick={() => setCinema(!cinema)}
          title="C"
        >
          Cinema
        </button>
        <button aria-pressed={inset} onClick={() => setInset(!inset)}>
          Close-ups
        </button>
        <button aria-pressed={plates} onClick={() => setPlates(!plates)}>
          Labels
        </button>
        <select
          disabled={campaign || mounted}
          aria-label="You command"
          value={command}
          onChange={(event) => {
            setCommand(event.currentTarget.value as Command);
            setSelected(new Set());
          }}
        >
          <option value="A">Command the attackers</option>
          <option value="B">Command the defenders</option>
          <option value="BOTH">Command both</option>
          <option value="NONE">Only watch</option>
        </select>
        <button aria-expanded={helpOpen} onClick={() => setHelpOpen(!helpOpen)}>
          Controls
        </button>
      </div>

      {mounted ? (
        <p className="bt-ride">
          Arrows: ride. Q and E: look round. F: charge the nearest enemy. H:
          halt. V: back to the field.
        </p>
      ) : null}
      {helpOpen ? (
        <dl className="bt-help">
          <dt>Drag</dt>
          <dd>Select blocks (Shift adds, double-click takes all of a kind)</dd>
          <dt>Right-click</dt>
          <dd>Move there, or attack an enemy</dd>
          <dt>Right-drag</dt>
          <dd>Draw a battle line; the blocks form up along it</dd>
          <dt>W A S D</dt>
          <dd>Move the camera; Q and E turn it, the wheel zooms</dd>
          <dt>Middle-drag</dt>
          <dd>Turn and tilt the camera</dd>
          <dt>1 to 5</dt>
          <dd>Infantry, archers, cavalry, cannons, king</dd>
          <dt>H, F, G</dt>
          <dd>Hold, attack, guard the king</dd>
          <dt>V</dt>
          <dd>Ride with the king and see through his eyes</dd>
          <dt>Space, + and -</dt>
          <dd>Pause (you can still give orders), change speed</dd>
        </dl>
      ) : null}

      <ul className="bt-log" aria-live="polite">
        {state.log.slice(-4).map((entry, index) => (
          <li key={`${entry.time}-${index}`}>
            <b>{formatClock(entry.time)}</b> {entry.text}
          </li>
        ))}
      </ul>

      {inset && !cinema && view?.canInset && view.subScene ? (
        <button
          ref={insetRef}
          className="bt-inset"
          title="Move the camera there"
          onClick={() => view.jumpToSubScene()}
        >
          <span>{view.subScene.title}</span>
        </button>
      ) : null}
      {cinema && view?.subScene ? (
        <p className="bt-caption">{view.subScene.title}</p>
      ) : null}

      <footer className="bt-bottom" ref={bottomRef}>
        <canvas
          ref={minimapRef}
          className="bt-minimap"
          width={240}
          height={135}
          aria-label="Map of the field. Click to move the camera."
          onPointerDown={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            view?.lookAt({
              x: ((event.clientX - rect.left) / rect.width) * FIELD_WIDTH,
              y: ((event.clientY - rect.top) / rect.height) * FIELD_HEIGHT,
            });
          }}
        />
        {side ? (
          <>
            <div className="bt-cards" role="group" aria-label="Your troops">
              {CARD_TYPES.map(({ type, label }, index) => {
                const troops = mine.filter((unit) => unit.type === type);
                const all = state.units.filter(
                  (unit) => unit.side === side && unit.type === type,
                );
                if (all.length === 0) return null;
                const now = troops.reduce((sum, unit) => sum + unit.count, 0);
                const start = all.reduce((sum, unit) => sum + unit.maxCount, 0);
                const on =
                  troops.length > 0 &&
                  troops.every((unit) => selected.has(unit.id));
                return (
                  <button
                    key={type}
                    className="bt-card"
                    aria-pressed={on}
                    disabled={troops.length === 0}
                    title={`Select all ${label.toLowerCase()} (${index + 1})`}
                    onClick={(event) =>
                      selectWhere((unit) => unit.type === type, event.shiftKey)
                    }
                    onDoubleClick={() => {
                      const first = troops[0];
                      if (first) view?.lookAt(first, 45);
                    }}
                  >
                    <TroopIcon kind={type} />
                    <strong>{label}</strong>
                    <em>
                      {type === 'CANNON'
                        ? `${Math.round(now)} guns`
                        : type === 'KING'
                          ? troops.length > 0
                            ? 'in the field'
                            : 'lost'
                          : thousands(now)}
                    </em>
                    <Bar
                      label="Strength"
                      value={(now / Math.max(1, start)) * 100}
                      tone="strength"
                    />
                    <Bar
                      label="Morale"
                      value={average(troops, (u) => u.morale)}
                      tone="morale"
                    />
                    <Bar
                      label="Energy"
                      value={average(troops, (u) => u.energy)}
                      tone="energy"
                    />
                  </button>
                );
              })}
            </div>

            <div className="bt-orders">
              {chosen.length === 0 ? (
                <>
                  <p>
                    <b>Whole army</b> Orders for everyone without their own.
                  </p>
                  <div>
                    {STANCES.map(({ stance, label, hint }) => (
                      <button
                        key={stance}
                        title={hint}
                        aria-pressed={state.stance[side] === stance}
                        onClick={() => setStance(state, side, stance)}
                      >
                        {label}
                      </button>
                    ))}
                    {commanded.A && commanded.B ? (
                      <button
                        onClick={() => {
                          setActiveSide(side === 'A' ? 'B' : 'A');
                          setSelected(new Set());
                        }}
                      >
                        Switch side
                      </button>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <p>
                    <b>
                      {chosen.length} {chosen.length === 1 ? 'block' : 'blocks'}
                    </b>{' '}
                    Right-click to move or attack; right-drag to draw a line.
                  </p>
                  <div>
                    <button
                      title="F"
                      onClick={() => orderUnits(state, ids, { kind: 'ATTACK' })}
                    >
                      Attack
                    </button>
                    <button
                      title="H: stand, and recover energy"
                      onClick={() => orderUnits(state, ids, { kind: 'HOLD' })}
                    >
                      Hold and rest
                    </button>
                    <button
                      title="Follow the orders of the whole army again"
                      onClick={() => orderUnits(state, ids, { kind: 'NONE' })}
                    >
                      Rejoin army
                    </button>
                    {has('CAVALRY') ? (
                      <>
                        <button
                          title="Sweep round one end of the field and strike from behind"
                          onClick={() =>
                            orderUnits(state, ids, {
                              kind: 'FLANK',
                              edge: 'TOP',
                            })
                          }
                        >
                          Flank {side === 'A' ? 'left' : 'right'}
                        </button>
                        <button
                          title="Sweep round the other end of the field"
                          onClick={() =>
                            orderUnits(state, ids, {
                              kind: 'FLANK',
                              edge: 'BOTTOM',
                            })
                          }
                        >
                          Flank {side === 'A' ? 'right' : 'left'}
                        </button>
                      </>
                    ) : null}
                    {has('CANNON') ? (
                      <button
                        disabled={!foeIsTarget}
                        title="Click an enemy block first"
                        onClick={() =>
                          focus &&
                          orderType(state, side, 'CANNON', {
                            kind: 'ATTACK',
                            targetId: focus.id,
                          })
                        }
                      >
                        All guns on target
                      </button>
                    ) : null}
                    {has('KING') ? (
                      <button
                        title="Pull the king back to safety"
                        onClick={() =>
                          orderUnits(
                            state,
                            chosen
                              .filter((unit) => unit.type === 'KING')
                              .map((unit) => unit.id),
                            {
                              kind: 'MOVE',
                              x: side === 'A' ? 25 : FIELD_WIDTH - 25,
                              y: FIELD_HEIGHT / 2,
                            },
                          )
                        }
                      >
                        King to the rear
                      </button>
                    ) : null}
                    {kingOf && chosen.some((unit) => unit.type !== 'KING') ? (
                      <>
                        <button title="G" onClick={() => guard('GUARD')}>
                          Guard the king
                        </button>
                        <button
                          title="Ride with the king wherever he attacks"
                          onClick={() => guard('ESCORT')}
                        >
                          Escort him
                        </button>
                      </>
                    ) : null}
                  </div>
                  {formations.length > 1 ? (
                    <div
                      className="bt-formations"
                      role="group"
                      aria-label="Formation"
                    >
                      {formations.map((formation) => (
                        <button
                          key={formation}
                          title={FORMATIONS[formation].hint}
                          aria-pressed={chosen
                            .filter(
                              (unit) => formationsFor(unit.type).length > 1,
                            )
                            .every((unit) => unit.formation === formation)}
                          onClick={() => setFormation(state, ids, formation)}
                        >
                          {FORMATIONS[formation].label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </>
        ) : (
          <p className="bt-watching">
            You are watching. Drag to turn the camera, use the wheel to zoom.
          </p>
        )}
        <div className="bt-leave">
          <details hidden={campaign}>
            <summary>Overrule fate</summary>
            <button
              disabled={!!result}
              onClick={() => declareVictory(state, 'A')}
            >
              Attackers win
            </button>
            <button
              disabled={!!result}
              onClick={() => declareVictory(state, 'B')}
            >
              Defenders win
            </button>
          </details>
          {campaign ? (
            leaving && !result ? (
              <>
                <span>
                  Everyone who fell stays fallen, and the day is lost.
                </span>
                <button onClick={() => setLeaving(false)}>Keep fighting</button>
                <button
                  className="bt-yield"
                  onClick={() => {
                    setLeaving(false);
                    setPaused(false);
                    concedeBattle(state, initialCommand === 'B' ? 'B' : 'A');
                  }}
                >
                  Give up the field
                </button>
              </>
            ) : (
              <button
                disabled={!!result}
                onClick={() => setLeaving(true)}
                title="Withdraw from the battle. It counts as a defeat."
              >
                Withdraw
              </button>
            )
          ) : (
            <button onClick={onDiscard}>Leave battle</button>
          )}
        </div>
      </footer>

      {failed ? (
        <div className="bt-panel">
          <h2>The battle cannot be drawn</h2>
          <p>
            This browser could not start 3D graphics ({failed}). Go back and
            choose “Resolve instantly”.
          </p>
          <button onClick={onDiscard}>Go back</button>
        </div>
      ) : null}
      {paused && !result && state.time === 0 && !failed ? (
        <div className="bt-panel bt-start">
          <h2>
            {names.A} <em>against</em> {names.B}
          </h2>
          <p>
            Look around and place your troops before you begin: orders work
            while the battle is paused.
          </p>
          <button className="bt-go" onClick={() => setPaused(false)}>
            Begin the battle
          </button>
        </div>
      ) : null}
      {result && settled ? (
        <div className="bt-panel">
          <h2>
            {result.winner === 'DRAW'
              ? 'A bloody draw'
              : `Victory for ${names[result.winner]}`}
          </h2>
          <p>{REASONS[result.reason]}</p>
          <table>
            <thead>
              <tr>
                <th>Empire</th>
                <th>Fought</th>
                <th>{campaign ? 'Killed or wounded' : 'Dead'}</th>
                <th>Fled</th>
                <th>Guns lost</th>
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
          <div>
            {campaign ? null : (
              <button onClick={onDiscard}>{discardLabel}</button>
            )}
            <button className="bt-go" onClick={() => onRecord(state)}>
              {recordLabel}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Bar({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'strength' | 'morale' | 'energy';
}) {
  return (
    <span
      className={`bt-bar bt-bar-${tone}`}
      title={`${label} ${Math.round(value)}`}
    >
      <i style={{ width: `${Math.min(100, value)}%` }} />
    </span>
  );
}
