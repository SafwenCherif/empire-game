import { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyFieldBattle,
  assaultChance,
  assessMobilization,
  callReinforcements,
  chooseAttackerAction,
  chooseDefenderAction,
  createSiege,
  decreeSiege,
  fieldBattleSides,
  forceOutcomes,
  playRound,
  reinforcementDelay,
  seasonAt,
  siegeForceOutcomes,
  supplyWeeks,
  type AttackerAction,
  type BattleState,
  type DefenderAction,
  type ForceSpec,
  type SiegeRoundReport,
  type SiegeState,
} from '@empire/domain';
import BattleScene from '../war/battle-scene.js';
import type { BattleLaunch } from '../war/war-room.js';
import {
  Camp,
  CastleArt,
  Landscape,
  Sky,
  SiegeDefs,
  TurnFx,
  VIEW_H,
  VIEW_W,
  WeatherFx,
  skyAt,
} from './siege-art.js';
import { TIER_LABELS } from './siege-labels.js';
import type { ReinforcementCall, SiegeLaunch } from './siege-types.js';

interface SiegeSceneProps {
  launch: SiegeLaunch;
  onFinish: (state: SiegeState, calls: ReinforcementCall[]) => void;
  onAbandon: () => void;
}

type Command = 'A' | 'B' | 'BOTH' | 'NONE';

interface View {
  round: number;
  wall: number;
  garrisonMen: number;
  garrisonMorale: number;
  garrisonFood: number;
  garrisonWater: number;
  waterCapacity: number;
  garrisonHealth: number;
  citizens: number;
  attackerMen: number;
  attackerCondition: number;
  cannons: number;
  ammo: number;
  attackerMorale: number;
  supply: number;
  weather: string;
  outcome: SiegeState['outcome'];
  pending: {
    name: string;
    soldiers: number;
    cannons: number;
    arrivesRound: number;
  }[];
  relief: number | null;
}

function snapshot(state: SiegeState): View {
  return {
    round: state.round,
    wall: Math.round(state.wall),
    garrisonMen: state.garrisonMen,
    garrisonMorale: Math.round(state.garrisonMorale),
    garrisonFood: Math.round(state.garrisonFood * 10) / 10,
    garrisonWater: Math.round(state.garrisonWater * 10) / 10,
    waterCapacity: state.waterCapacity,
    garrisonHealth: Math.round(state.garrisonHealth),
    citizens: state.citizens,
    attackerMen: state.attackerMen,
    attackerCondition: Math.round(state.attackerCondition),
    cannons: state.cannons,
    ammo: Math.round(state.ammo),
    attackerMorale: Math.round(state.attackerMorale),
    supply: Math.round(state.supply * 10) / 10,
    weather: state.weather,
    outcome: state.outcome,
    pending: state.pending.map((entry) => ({
      name: entry.force.name,
      soldiers: entry.force.soldiers,
      cannons: entry.force.cannons,
      arrivesRound: entry.arrivesRound,
    })),
    relief: state.reliefArrivesRound,
  };
}

const reducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** A full day and night passes in this many seconds of real time. */
const DAY_SECONDS = 34;
/** Each siege week also moves the clock on. */
const WEEK_CLOCK = 0.32;

const DEFENDER_LABELS: Record<DefenderAction, string> = {
  FIGHT: 'Hold the walls',
  REPAIR: 'Repair the wall',
  SORTIE: 'Sally out',
  CALL_RELIEF: 'Call for relief',
  OPEN_BATTLE: 'Challenge them to open battle',
  WHITE_FLAG: 'Raise the white flag',
};

const WEATHER_LABELS: Record<string, string> = {
  CLEAR: 'Clear',
  RAIN: 'Rain',
  STORM: 'Storm',
  SNOW: 'Snow',
  HEAT: 'Heat',
};

const SEASON_LABELS = {
  SPRING: 'Spring',
  SUMMER: 'Summer',
  AUTUMN: 'Autumn',
  WINTER: 'Winter',
} as const;

const OUTCOME_TEXT = {
  FALLEN: {
    title: 'The castle falls',
    line: (attacker: string, castle: string, field: boolean) =>
      field
        ? `${castle}'s garrison is beaten in the open field and ${attacker} takes the castle.`
        : `${attacker} storms ${castle}.`,
  },
  SURRENDERED: {
    title: 'The garrison surrenders',
    line: (attacker: string, castle: string) =>
      `${castle} lays down its arms to ${attacker}.`,
  },
  PEACE: {
    title: 'Peace under the white flag',
    line: (attacker: string, castle: string) =>
      `${castle} opens its gates to ${attacker}; every life is spared.`,
  },
  HELD: {
    title: 'The siege is broken',
    line: (_attacker: string, castle: string) =>
      `${castle} stays with its garrison.`,
  },
} as const;

function Meter({
  label,
  value,
  max = 100,
  text,
  tone,
}: {
  label: string;
  value: number;
  max?: number;
  text: string;
  tone: 'wall' | 'morale' | 'ammo' | 'food' | 'water' | 'health';
}) {
  const percent = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="sg2-meter">
      <span>{label}</span>
      <div className={`siege-bar sg2-bar-${tone}`}>
        <i style={{ width: `${percent}%` }} />
      </div>
      <b>{text}</b>
    </div>
  );
}

export default function SiegeScene({
  launch,
  onFinish,
  onAbandon,
}: SiegeSceneProps) {
  const quick = useMemo(reducedMotion, []);
  const impactMs = quick ? 200 : 1500;
  const turnMs = quick ? 400 : 3000;

  const stateRef = useRef<SiegeState | null>(null);
  if (!stateRef.current) stateRef.current = createSiege(launch.setup);
  const state = stateRef.current;

  const [view, setView] = useState<View>(() => snapshot(state));
  const [report, setReport] = useState<SiegeRoundReport | null>(null);
  const [turnKey, setTurnKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [command, setCommand] = useState<Command>('A');
  const [defChoice, setDefChoice] = useState<DefenderAction>('FIGHT');
  const [aiDefender, setAiDefender] = useState<DefenderAction>(() =>
    chooseDefenderAction(state),
  );
  const [auto, setAuto] = useState(false);
  const [calls, setCalls] = useState<ReinforcementCall[]>([]);
  const [reinforceOpen, setReinforceOpen] = useState(false);
  const [callEmpire, setCallEmpire] = useState(
    launch.reinforcementOptions[0]?.empireId ?? '',
  );
  const [callSoldiers, setCallSoldiers] = useState(20);
  const [callCannons, setCallCannons] = useState(4);
  const [callError, setCallError] = useState<string | null>(null);
  const [fieldBattle, setFieldBattle] = useState<BattleLaunch | null>(null);
  const [, setLogTick] = useState(0);
  const timers = useRef<number[]>([]);

  // The sun and moon follow a clock that runs on its own and jumps ahead each week.
  const [clock, setClock] = useState(() => {
    const first = (state.startSeason * 0.07 + 0.23) % 1;
    return first;
  });
  useEffect(() => {
    const interval = window.setInterval(() => {
      setClock((value) => (value + 0.1 / DAY_SECONDS) % 1);
    }, 100);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(
    () => () => {
      for (const timer of timers.current) window.clearTimeout(timer);
    },
    [],
  );

  const attackerHuman = command === 'A' || command === 'BOTH';
  const defenderHuman = command === 'B' || command === 'BOTH';
  const defenderIntent: DefenderAction = defenderHuman ? defChoice : aiDefender;
  const done = view.outcome !== null && !busy && fieldBattle === null;
  const idle = !view.outcome && !busy;
  const whiteFlagUp = idle && defenderIntent === 'WHITE_FLAG';
  const battleOffered = idle && defenderIntent === 'OPEN_BATTLE';

  const attackerName = launch.attacker.name;
  const defenderName = launch.holder.name ?? 'the garrison';
  const defenderColor = launch.holder.color ?? '#8a8672';
  const sky = skyAt(clock, view.weather);
  const season = seasonAt(state, view.round);

  const buildFieldBattle = (): BattleLaunch => {
    const sides = fieldBattleSides(state);
    const totalSoldiers =
      state.forces.reduce((sum, force) => sum + force.soldiers, 0) || 1;
    const attackers: ForceSpec[] = state.forces.map((force) => ({
      empireId: force.empireId,
      name: force.name,
      color: force.color,
      soldiers: Math.max(
        1,
        Math.round((sides.attackerSoldiers * force.soldiers) / totalSoldiers),
      ),
      cavalryShare: 0.15,
      archerShare: 0.15,
      cannons: Math.round(
        (sides.attackerCannons * force.soldiers) / totalSoldiers,
      ),
      condition: sides.attackerCondition,
      king: true,
    }));
    const defenders: ForceSpec[] = [
      {
        empireId: launch.holder.empireId ?? 'garrison',
        name: launch.holder.name ?? 'The garrison',
        color: defenderColor,
        soldiers: sides.garrisonSoldiers,
        cavalryShare: 0.1,
        archerShare: 0.25,
        cannons: sides.garrisonCannons,
        condition: sides.garrisonCondition,
        king: false,
      },
    ];
    return {
      year: launch.year,
      participants: [],
      setup: {
        attackers,
        defenders,
        seed: `${state.seed}-field-${state.round}`,
      },
    };
  };

  const finishFieldBattle = (battle: BattleState): void => {
    const result = battle.result;
    const outcomes = forceOutcomes(battle);
    const sum = (side: 'A' | 'B', key: 'deadMen' | 'lostCannons'): number =>
      outcomes
        .filter((entry) => entry.side === side)
        .reduce((total, entry) => total + entry[key], 0);
    applyFieldBattle(state, {
      winner:
        result?.winner === 'A'
          ? 'ATTACKERS'
          : result?.winner === 'B'
            ? 'GARRISON'
            : 'DRAW',
      attackerDead: sum('A', 'deadMen'),
      garrisonDead: sum('B', 'deadMen'),
      cannonsLost: sum('A', 'lostCannons'),
    });
    setFieldBattle(null);
    setView(snapshot(state));
    if (!state.outcome) setAiDefender(chooseDefenderAction(state));
    setLogTick((value) => value + 1);
  };

  const act = (
    attackerAction: AttackerAction,
    defenderAction: DefenderAction,
  ): void => {
    if (busy || state.outcome) return;
    const result = playRound(state, attackerAction, defenderAction);
    setReport(result);
    setTurnKey((value) => value + 1);
    setBusy(true);
    setReinforceOpen(false);
    setClock((value) => (value + WEEK_CLOCK) % 1);
    timers.current.push(
      window.setTimeout(() => setView(snapshot(state)), impactMs),
      window.setTimeout(() => {
        setBusy(false);
        setDefChoice('FIGHT');
        if (result.fieldBattle) {
          setFieldBattle(buildFieldBattle());
        } else if (!state.outcome) {
          setAiDefender(chooseDefenderAction(state));
        }
        setLogTick((value) => value + 1);
      }, turnMs),
    );
  };

  const playAttacker = (action: AttackerAction): void =>
    act(action, defenderIntent);
  const playDefender = (action: DefenderAction): void => {
    if (attackerHuman) {
      setDefChoice(action);
      return;
    }
    act(chooseAttackerAction(state, action), action);
  };
  const playAiWeek = (): void => {
    const defender = defenderHuman ? defChoice : aiDefender;
    act(chooseAttackerAction(state, defender), defender);
  };

  // "Let the siege run": the besieging staff plays each week while it is on.
  const playAiWeekRef = useRef(playAiWeek);
  playAiWeekRef.current = playAiWeek;
  useEffect(() => {
    if (!auto || busy || view.outcome || fieldBattle) return;
    const timer = window.setTimeout(
      () => playAiWeekRef.current(),
      quick ? 100 : 700,
    );
    return () => window.clearTimeout(timer);
  }, [auto, busy, view.outcome, fieldBattle, quick]);

  useEffect(() => {
    if (view.outcome) setAuto(false);
  }, [view.outcome]);

  // Reinforcement planning --------------------------------------------------
  const option = launch.reinforcementOptions.find(
    (entry) => entry.empireId === callEmpire,
  );
  const spent = useMemo(() => {
    const totals = new Map<
      string,
      { gold: number; food: number; men: number }
    >();
    const add = (
      empireId: string,
      gold: number,
      food: number,
      men: number,
    ): void => {
      const current = totals.get(empireId) ?? { gold: 0, food: 0, men: 0 };
      totals.set(empireId, {
        gold: current.gold + gold,
        food: current.food + food,
        men: current.men + men,
      });
    };
    add(
      launch.attacker.empireId,
      launch.attacker.assessment.goldPaid,
      launch.attacker.assessment.foodEaten,
      launch.attacker.mobilization.soldiers,
    );
    for (const call of calls) {
      add(
        call.force.empireId,
        call.assessment.goldPaid,
        call.assessment.foodEaten,
        call.mobilization.soldiers,
      );
    }
    return totals;
  }, [calls, launch]);

  const callPlan = useMemo(() => {
    if (!option) return null;
    const used = spent.get(option.empireId) ?? { gold: 0, food: 0, men: 0 };
    const economy = {
      ...option.economy,
      treasury: Math.max(0, option.economy.treasury - used.gold),
      food: Math.max(0, option.economy.food - used.food),
      manpower: Math.max(0, option.economy.manpower - used.men),
    };
    const cannons = Math.min(callCannons, Math.floor(economy.cannons));
    const mobilization = {
      soldiers: callSoldiers,
      cannons,
      distanceKm: option.distanceKm,
      fieldDays: 42,
    };
    return {
      economy,
      mobilization,
      assessment: assessMobilization(economy, mobilization),
    };
  }, [callCannons, callSoldiers, option, spent]);

  const sendCall = (): void => {
    if (!option || !callPlan || done || state.outcome) return;
    if (calls.length >= 10) {
      setCallError('No more columns can be called to this siege.');
      return;
    }
    setCallError(null);
    const force = {
      empireId: option.empireId,
      name: option.name,
      color: option.color,
      soldiers: callPlan.assessment.arriving,
      cannons: callPlan.assessment.cannons,
      condition: callPlan.assessment.condition,
      morale: callPlan.assessment.stats.morale,
      supply: supplyWeeks(callPlan.assessment),
    };
    callReinforcements(state, force, option.distanceKm);
    setCalls([
      ...calls,
      {
        force,
        mobilization: callPlan.mobilization,
        assessment: callPlan.assessment,
        distanceKm: option.distanceKm,
      },
    ]);
    setView(snapshot(state));
    setReinforceOpen(false);
  };

  // Narration -------------------------------------------------------------
  const lastLog = state.log[state.log.length - 1]?.text ?? '';
  const narration =
    view.outcome && !busy
      ? OUTCOME_TEXT[view.outcome].line(
          attackerName,
          launch.castle.name,
          state.decidedInField,
        )
      : busy && report
        ? report.notes.join(' ')
        : whiteFlagUp
          ? 'A white flag is raised over the walls! The garrison begs for terms to spare the people inside.'
          : battleOffered
            ? 'The gates open and a herald rides out: the garrison challenges you to battle in the open field.'
            : report
              ? report.notes.join(' ')
              : lastLog;

  const captured =
    view.outcome === 'FALLEN' ||
    view.outcome === 'SURRENDERED' ||
    view.outcome === 'PEACE';
  const flagShowsWhite =
    whiteFlagUp ||
    (busy && report?.defenderAction === 'WHITE_FLAG') ||
    view.outcome === 'PEACE';
  const chance = Math.round(assaultChance(state) * 100);
  const outcomes = view.outcome ? siegeForceOutcomes(state) : [];
  const scheduleNight = sky.night;

  return (
    <div
      className="siege-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Siege of ${launch.castle.name}`}
    >
      <div className="siege-modal sg2-modal">
        <header className="siege-header">
          <div>
            <span className="panel-kicker">
              SIEGE / {TIER_LABELS[launch.castle.tier].toUpperCase()} / WEEK{' '}
              {view.round + (view.outcome ? 0 : 1)} /{' '}
              {SEASON_LABELS[season].toUpperCase()} /{' '}
              {(WEATHER_LABELS[view.weather] ?? view.weather).toUpperCase()}
            </span>
            <h2>{launch.castle.name}</h2>
          </div>
          <div className="siege-vs">
            <span style={{ color: launch.attacker.color }}>{attackerName}</span>
            <em>besieges</em>
            <span style={{ color: defenderColor }}>{defenderName}</span>
          </div>
        </header>

        <div className="sg2-stage">
          <svg
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            className="sg2-svg"
            role="img"
            aria-label="Animated siege scene"
            style={{
              ['--sg2-stone' as string]:
                scheduleNight > 0.6 ? '#6c6a70' : '#9a9482',
            }}
          >
            <SiegeDefs />
            <Sky palette={sky} weather={view.weather} />
            <Landscape night={sky.night} />
            <CastleArt
              castle={launch.castle}
              wall={view.wall}
              garrison={view.garrisonMen}
              flagColor={defenderColor}
              whiteFlag={flagShowsWhite}
              capturedColor={captured && !busy ? launch.attacker.color : null}
              night={sky.night}
              shakeKey={turnKey}
              shaking={
                busy &&
                (report?.attackerAction === 'BOMBARD' ||
                  report?.attackerAction === 'STORM')
              }
            />
            <Camp
              men={view.attackerMen}
              cannons={view.cannons}
              ammo={view.ammo}
              color={launch.attacker.color}
              fireKey={turnKey}
              firing={busy && report?.attackerAction === 'BOMBARD'}
              night={sky.night}
            />
            <TurnFx
              report={busy ? report : null}
              turnKey={turnKey}
              cannons={view.cannons}
              attackerColor={launch.attacker.color}
              defenderColor={defenderColor}
              captured={captured && !busy}
            />
            {sky.night > 0.3 ? (
              <rect
                width={VIEW_W}
                height={VIEW_H}
                fill="#050a1c"
                opacity={sky.night * 0.3}
                pointerEvents="none"
              />
            ) : null}
            <WeatherFx weather={view.weather} />
          </svg>

          {done && view.outcome ? (
            <div
              className={`siege-banner siege-banner-${view.outcome.toLowerCase()}`}
            >
              <strong>{OUTCOME_TEXT[view.outcome].title}</strong>
              <span>
                {OUTCOME_TEXT[view.outcome].line(
                  attackerName,
                  launch.castle.name,
                  state.decidedInField,
                )}
                {state.scripted ? ' (by decree)' : ''}
              </span>
              <table className="sg2-casualties">
                <tbody>
                  {outcomes.map((entry) => (
                    <tr key={entry.empireId + entry.startMen}>
                      <td>{entry.name}</td>
                      <td>{(entry.deadMen / 1000).toFixed(1)}k lost</td>
                      <td>{entry.cannonsLost} guns lost</td>
                    </tr>
                  ))}
                  <tr>
                    <td>{defenderName}</td>
                    <td>{(state.garrisonDead / 1000).toFixed(1)}k lost</td>
                    <td>{(state.citizensDead / 1000).toFixed(1)}k townsfolk</td>
                  </tr>
                </tbody>
              </table>
              <div className="siege-actions">
                <button className="button-secondary" onClick={onAbandon}>
                  Leave without recording
                </button>
                <button
                  className="button-primary"
                  onClick={() => onFinish(state, calls)}
                >
                  {view.outcome === 'HELD'
                    ? 'Record the failed siege'
                    : view.outcome === 'PEACE'
                      ? 'Record the peace'
                      : 'Record the conquest'}
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="sg2-hud">
          <Meter
            label="WALL"
            value={view.wall}
            text={`${view.wall}%`}
            tone="wall"
          />
          <Meter
            label="GARRISON"
            value={view.garrisonMorale}
            text={`${(view.garrisonMen / 1000).toFixed(1)}k · morale ${view.garrisonMorale}`}
            tone="morale"
          />
          <Meter
            label="HEALTH IN"
            value={view.garrisonHealth}
            text={`${view.garrisonHealth}% · ${(view.citizens / 1000).toFixed(1)}k townsfolk`}
            tone="health"
          />
          <Meter
            label="FOOD IN"
            value={Math.max(0, view.garrisonFood)}
            max={24}
            text={`${Math.max(0, Math.round(view.garrisonFood))} wk`}
            tone="food"
          />
          <Meter
            label="WATER IN"
            value={Math.max(0, view.garrisonWater)}
            max={Math.max(1, view.waterCapacity)}
            text={`${Math.max(0, Math.round(view.garrisonWater))} wk`}
            tone="water"
          />
          <Meter
            label="YOUR ARMY"
            value={view.attackerMorale}
            text={`${(view.attackerMen / 1000).toFixed(1)}k · ${view.cannons} guns`}
            tone="morale"
          />
          <Meter
            label="ARMY HEALTH"
            value={view.attackerCondition}
            text={`${view.attackerCondition}%`}
            tone="health"
          />
          <Meter
            label="POWDER"
            value={view.ammo}
            text={`${view.ammo}%`}
            tone="ammo"
          />
          <Meter
            label="SUPPLIES"
            value={Math.max(0, view.supply)}
            max={24}
            text={`${Math.max(0, Math.round(view.supply))} wk`}
            tone="food"
          />
        </div>

        {view.pending.length > 0 || view.relief !== null ? (
          <ul className="sg2-incoming">
            {view.pending.map((entry, index) => (
              <li key={index}>
                {entry.name}: {Math.round(entry.soldiers)}k men, {entry.cannons}{' '}
                guns arrive in week {entry.arrivesRound}
              </li>
            ))}
            {view.relief !== null ? (
              <li>A relief army marches to the castle (week {view.relief}).</li>
            ) : null}
          </ul>
        ) : null}

        <p className="siege-narration" aria-live="polite">
          {narration}
        </p>

        <div className="sg2-controls">
          <div className="battle-row">
            <label className="battle-command">
              <span>You command</span>
              <select
                value={command}
                onChange={(event) =>
                  setCommand(event.currentTarget.value as Command)
                }
              >
                <option value="A">The besiegers</option>
                <option value="B">The garrison</option>
                <option value="BOTH">Both sides</option>
                <option value="NONE">Neither (watch)</option>
              </select>
            </label>
            <button
              className={auto ? 'button-primary' : 'button-secondary'}
              disabled={!!view.outcome}
              onClick={() => setAuto(!auto)}
              title="Let the besieging staff play the weeks on its own; press again to pause and take command."
            >
              {auto ? 'Pause (take command)' : 'Let the siege run'}
            </button>
            {!attackerHuman && !defenderHuman ? (
              <button
                className="button-secondary"
                disabled={busy || !!view.outcome}
                onClick={playAiWeek}
              >
                Play the week
              </button>
            ) : null}
            <span className="muted-copy sg2-chance">
              Storm odds right now: {chance}%
            </span>
          </div>

          {attackerHuman ? (
            <div className="battle-row">
              <strong className="battle-orders-title">BESIEGERS</strong>
              {whiteFlagUp ? (
                <>
                  <span className="sg2-flag-notice">
                    The garrison offers terms!
                  </span>
                  <button
                    className="button-primary"
                    disabled={busy}
                    onClick={() => act('ACCEPT_PEACE', 'WHITE_FLAG')}
                  >
                    Accept surrender (spare lives)
                  </button>
                  <span className="muted-copy">or refuse and press on:</span>
                </>
              ) : null}
              {battleOffered ? (
                <>
                  <span className="sg2-flag-notice">
                    The garrison challenges you to open battle!
                  </span>
                  <button
                    className="button-primary"
                    disabled={busy}
                    onClick={() => act('ACCEPT_BATTLE', 'OPEN_BATTLE')}
                  >
                    Accept: fight in the open field
                  </button>
                  <span className="muted-copy">
                    or refuse and keep the siege:
                  </span>
                </>
              ) : null}
              <button
                className="button-secondary"
                disabled={busy || done || view.cannons === 0}
                onClick={() => playAttacker('BOMBARD')}
              >
                Bombard
              </button>
              <button
                className="button-secondary"
                disabled={busy || done}
                onClick={() => playAttacker('BLOCKADE')}
                title="Cut foragers, wells and aqueducts: the castle runs out of food and water twice as fast."
              >
                Tighten the siege
              </button>
              <button
                className="button-secondary"
                disabled={busy || done}
                onClick={() => playAttacker('STORM')}
              >
                Storm the walls
              </button>
              <button
                className="button-secondary"
                disabled={busy || done}
                onClick={() => playAttacker('HOLD')}
              >
                Hold &amp; prepare
              </button>
              <button
                className="button-secondary"
                disabled={
                  busy || done || launch.reinforcementOptions.length === 0
                }
                onClick={() => setReinforceOpen(!reinforceOpen)}
              >
                Call reinforcements
              </button>
              <button
                className="button-secondary"
                disabled={busy || done}
                onClick={() => playAttacker('WITHDRAW')}
              >
                Withdraw
              </button>
            </div>
          ) : null}

          {defenderHuman ? (
            <div className="battle-row">
              <strong className="battle-orders-title">GARRISON</strong>
              {(
                [
                  'FIGHT',
                  'REPAIR',
                  'SORTIE',
                  'CALL_RELIEF',
                  'OPEN_BATTLE',
                  'WHITE_FLAG',
                ] as DefenderAction[]
              ).map((action) => (
                <button
                  key={action}
                  className={
                    defChoice === action && attackerHuman
                      ? 'button-primary'
                      : 'button-secondary'
                  }
                  disabled={busy || done}
                  onClick={() => playDefender(action)}
                >
                  {DEFENDER_LABELS[action]}
                </button>
              ))}
              {attackerHuman ? (
                <span className="muted-copy">
                  Pick the garrison&rsquo;s move, then give the besiegers&rsquo;
                  order.
                </span>
              ) : null}
            </div>
          ) : null}

          {reinforceOpen && option && callPlan ? (
            <section className="sg2-reinforce" aria-label="Call reinforcements">
              <h3>Call an army to the siege</h3>
              <label className="war-field">
                <span>Which empire sends it</span>
                <select
                  value={callEmpire}
                  onChange={(event) => setCallEmpire(event.currentTarget.value)}
                >
                  {launch.reinforcementOptions.map((entry) => (
                    <option key={entry.empireId} value={entry.empireId}>
                      {entry.name} ({Math.round(entry.distanceKm)} km away)
                    </option>
                  ))}
                </select>
              </label>
              <label className="war-slider">
                <span>
                  Soldiers: <b>{callSoldiers}k</b> (levy{' '}
                  {Math.round(callPlan.assessment.levyShare * 100)}% of
                  manpower)
                </span>
                <input
                  type="range"
                  min={1}
                  max={200}
                  value={callSoldiers}
                  onChange={(event) =>
                    setCallSoldiers(Number(event.currentTarget.value))
                  }
                />
              </label>
              <label className="war-slider">
                <span>
                  Cannons: <b>{callPlan.mobilization.cannons}</b> /{' '}
                  {Math.floor(callPlan.economy.cannons)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, Math.floor(callPlan.economy.cannons))}
                  value={callPlan.mobilization.cannons}
                  disabled={callPlan.economy.cannons < 1}
                  onChange={(event) =>
                    setCallCannons(Number(event.currentTarget.value))
                  }
                />
              </label>
              <p className="muted-copy">
                Arrives in week{' '}
                {state.round + reinforcementDelay(option.distanceKm)} · costs{' '}
                {callPlan.assessment.goldCost} gold and{' '}
                {callPlan.assessment.foodNeed} rations · army condition{' '}
                <b>{callPlan.assessment.condition}%</b>
              </p>
              <ul className="war-warnings">
                {callPlan.assessment.warnings.map((warning) => (
                  <li
                    key={warning.text}
                    className={`war-warning-${warning.level}`}
                  >
                    {warning.text}
                  </li>
                ))}
              </ul>
              {callError ? (
                <p className="muted-copy map-hint-error" role="alert">
                  {callError}
                </p>
              ) : null}
              <div className="siege-actions">
                <button
                  className="button-secondary"
                  onClick={() => setReinforceOpen(false)}
                >
                  Never mind
                </button>
                <button
                  className="button-primary"
                  disabled={busy || done}
                  onClick={sendCall}
                >
                  Send the call
                </button>
              </div>
            </section>
          ) : null}

          <div className="battle-row battle-foot">
            <ul className="battle-log" aria-live="polite">
              {state.log.slice(-4).map((entry, index) => (
                <li key={`${entry.round}-${index}`}>
                  <b>W{entry.round}</b> {entry.text}
                </li>
              ))}
            </ul>
            <details className="battle-overrule">
              <summary>Overrule fate</summary>
              <button
                className="button-secondary"
                disabled={!!view.outcome || busy}
                onClick={() => {
                  decreeSiege(state, 'FALL');
                  setView(snapshot(state));
                }}
              >
                The castle falls
              </button>
              <button
                className="button-secondary"
                disabled={!!view.outcome || busy}
                onClick={() => {
                  decreeSiege(state, 'HOLD');
                  setView(snapshot(state));
                }}
              >
                The castle holds
              </button>
            </details>
            <button className="button-secondary" onClick={onAbandon}>
              Abandon the siege
            </button>
          </div>
        </div>
      </div>

      {fieldBattle ? (
        <BattleScene
          launch={fieldBattle}
          initialCommand={
            command === 'B' ? 'B' : command === 'NONE' ? 'NONE' : command
          }
          recordLabel="Return to the siege"
          discardLabel="Withdraw behind the walls"
          onDiscard={() => {
            setFieldBattle(null);
            if (!state.outcome) setAiDefender(chooseDefenderAction(state));
          }}
          onRecord={finishFieldBattle}
        />
      ) : null}
    </div>
  );
}
