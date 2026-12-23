import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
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
import { TIER_LABELS } from './siege-labels.js';
import type { ReinforcementCall, SiegeLaunch } from './siege-types.js';
import { SiegeView, type SiegeCamera } from './siege-view.js';
import './siege.css';

/** A siege that belongs to a campaign: the world decides, the scene shows. */
export interface SiegeLink {
  state: SiegeState;
  /** Plays a week in the world; null when the siege no longer exists. */
  play: (
    attacker: AttackerAction,
    defender: DefenderAction,
  ) => SiegeRoundReport | null;
  /** The two armies as they really are, if it comes to open battle. */
  fieldBattle: () => BattleLaunch;
  settleBattle: (battle: BattleState) => void;
  /** Opens the campaign's own dialog for sending men and supplies. */
  onReinforce: () => void;
  /** Something on the map that waits for an answer, if anything does. */
  notice: string | null;
  /** The side the player commands here. */
  side: 'A' | 'B';
  /** What the besieging staff orders when the player holds the castle. */
  enemyOrder: (defender: DefenderAction) => AttackerAction;
}

interface SiegeSceneProps {
  campaign?: SiegeLink;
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
  /** Guns on the walls that still have powder to fire. */
  wallGuns: number;
  garrisonDead: number;
  attackerDead: number;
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
    wallGuns: state.garrisonPowder === 0 ? 0 : state.garrisonCannons,
    garrisonDead: state.garrisonDead,
    attackerDead: state.attackerDead,
  };
}

const reducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** Each siege week moves sun and moon on by this share of a day. */
const WEEK_CLOCK = 0.32;

/** How long the weekly sequences take, as a multiple of their full length. */
const PACES = [
  { label: 'Full scenes', value: 1 },
  { label: 'Short scenes', value: 0.5 },
  { label: 'No scenes', value: 0 },
] as const;

const CAMERAS: { id: SiegeCamera; label: string }[] = [
  { id: 'FIELD', label: 'Whole field' },
  { id: 'GUNS', label: 'Guns' },
  { id: 'WALL', label: 'Wall' },
  { id: 'TOWN', label: 'Town' },
  { id: 'CAMP', label: 'Camp' },
];

/** One week of the siege, for the strip along the top. */
interface Week {
  round: number;
  wall: number;
  /** Points of the wall gained or lost during the week. */
  change: number;
  attackers: number;
  defenders: number;
  storm: SiegeRoundReport['assault'];
}

/**
 * How much resistance is left in the castle, 0-100: its wall, its men and the
 * stores that keep them going. The weakest of the three counts double.
 */
function holdingPower(state: SiegeState): number {
  const stores = Math.max(
    0,
    Math.min(state.garrisonFood, state.garrisonWater) / 8,
  );
  const parts = [
    state.wall / 100,
    state.garrisonMen / Math.max(1, state.garrisonStartMen + state.reliefUsed),
    Math.min(1, stores),
    state.garrisonMorale / 80,
  ].map((part) => Math.max(0, Math.min(1, part)));
  const sum = parts.reduce((all, part) => all + part, 0);
  return Math.round(((sum + Math.min(...parts)) / (parts.length + 1)) * 100);
}

const men = (value: number): string => Math.round(value).toLocaleString('en');

interface OrderText {
  label: string;
  hint: string;
}

const DEFENDER_ORDERS: Record<DefenderAction, OrderText> = {
  FIGHT: { label: 'Hold the walls', hint: 'Every man at his post' },
  REPAIR: { label: 'Repair the wall', hint: 'Masons fill the breach' },
  SORTIE: { label: 'Sally out', hint: 'Raid the guns, at a price' },
  CALL_RELIEF: { label: 'Call for relief', hint: 'A rider slips out' },
  OPEN_BATTLE: { label: 'Offer open battle', hint: 'Decide it in the field' },
  WHITE_FLAG: { label: 'Raise the white flag', hint: 'Save the people inside' },
};

const ATTACKER_ORDERS: { action: AttackerAction; text: OrderText }[] = [
  {
    action: 'BOMBARD',
    text: { label: 'Bombard', hint: 'Break the wall, burn powder' },
  },
  {
    action: 'BLOCKADE',
    text: { label: 'Tighten the siege', hint: 'Food and water run out faster' },
  },
  {
    action: 'STORM',
    text: { label: 'Storm the walls', hint: 'Win it now, or bleed' },
  },
  {
    action: 'HOLD',
    text: { label: 'Hold and prepare', hint: 'Rest men, make powder' },
  },
];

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
  tone: 'stone' | 'spirit' | 'powder' | 'food' | 'water' | 'health';
}) {
  const percent = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className={`sg-meter${percent < 25 ? ' sg-low' : ''}`}>
      <span>{label}</span>
      <b>{text}</b>
      <div className={`sg-bar sg-${tone}`}>
        <i style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export default function SiegeScene({
  campaign,
  launch,
  onFinish,
  onAbandon,
}: SiegeSceneProps) {
  const quick = useMemo(reducedMotion, []);

  const stateRef = useRef<SiegeState | null>(null);
  if (!stateRef.current) {
    stateRef.current = campaign?.state ?? createSiege(launch.setup);
  }
  const state = stateRef.current;

  const [view, setView] = useState<View>(() => snapshot(state));
  const [report, setReport] = useState<SiegeRoundReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [command, setCommand] = useState<Command>(campaign?.side ?? 'A');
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
  const [pace, setPace] = useState<number>(quick ? 0 : 1);
  const [camera, setCamera] = useState<SiegeCamera>('FIELD');
  const [follow, setFollow] = useState(!quick);
  const [closeUps, setCloseUps] = useState(true);
  const [weeks, setWeeks] = useState<Week[]>([]);
  const [labels, setLabels] = useState({ main: '', inset: '' });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<SiegeView | null>(null);
  const footerRef = useRef<HTMLElement>(null);
  /** The weekly sequence on screen, so it can be cut short. */
  const running = useRef<{ timers: number[]; finish: () => void } | null>(null);

  useEffect(
    () => () => {
      running.current?.timers.forEach((timer) => window.clearTimeout(timer));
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
    if (campaign) {
      campaign.settleBattle(battle);
      setFieldBattle(null);
      setView(snapshot(state));
      if (!state.outcome) setAiDefender(chooseDefenderAction(state));
      setLogTick((value) => value + 1);
      return;
    }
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
    const before = Math.max(1, state.attackerMen);
    const wallBefore = state.wall;
    const result = campaign
      ? campaign.play(attackerAction, defenderAction)
      : playRound(state, attackerAction, defenderAction);
    if (!result) {
      onAbandon();
      return;
    }
    setReport(result);
    setWeeks((list) => [
      ...list.slice(-19),
      {
        round: result.round,
        wall: Math.round(state.wall),
        change: Math.round(state.wall) - Math.round(wallBefore),
        attackers: result.attackerLosses,
        defenders: result.garrisonLosses,
        storm: result.assault,
      },
    ]);
    setBusy(true);
    setReinforceOpen(false);
    const scene = viewRef.current;
    scene?.skipTime(WEEK_CLOCK);
    const seconds =
      scene && pace > 0
        ? scene.play(result, state.wall, result.attackerLosses / before, pace)
        : 0.25;
    const settle = (): void => setView(snapshot(state));
    const finish = (): void => {
      running.current?.timers.forEach((timer) => window.clearTimeout(timer));
      running.current = null;
      viewRef.current?.endTurn();
      settle();
      setBusy(false);
      setDefChoice('FIGHT');
      if (result.fieldBattle) {
        setFieldBattle(campaign ? campaign.fieldBattle() : buildFieldBattle());
      } else if (!state.outcome) {
        setAiDefender(chooseDefenderAction(state));
      }
      setLogTick((value) => value + 1);
    };
    running.current = {
      finish,
      timers: [
        window.setTimeout(settle, seconds * 550),
        window.setTimeout(finish, seconds * 1000),
      ],
    };
  };

  const playAttacker = (action: AttackerAction): void =>
    act(action, defenderIntent);
  const playDefender = (action: DefenderAction): void => {
    if (attackerHuman) {
      setDefChoice(action);
      return;
    }
    act(besiegers(action), action);
  };
  const besiegers = (defender: DefenderAction): AttackerAction =>
    campaign && !attackerHuman
      ? campaign.enemyOrder(defender)
      : chooseAttackerAction(state, defender);
  const playAiWeek = (): void => {
    // Left to itself, the garrison follows its own officers.
    const defender =
      defenderHuman && !campaign
        ? defChoice
        : defenderHuman
          ? chooseDefenderAction(state)
          : aiDefender;
    act(besiegers(defender), defender);
  };

  // "Let the siege run": the besieging staff plays each week while it is on.
  const playAiWeekRef = useRef(playAiWeek);
  playAiWeekRef.current = playAiWeek;
  useEffect(() => {
    if (!auto || busy || view.outcome || fieldBattle) return;
    const timer = window.setTimeout(
      () => playAiWeekRef.current(),
      pace === 0 ? 900 : 500,
    );
    return () => window.clearTimeout(timer);
  }, [auto, busy, view.outcome, fieldBattle, pace]);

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

  // The 3D view -----------------------------------------------------------
  const inField = fieldBattle !== null;
  const { tier } = launch.castle;
  const attackerColor = launch.attacker.color;
  const startSeason = state.startSeason;
  useEffect(() => {
    // The battle has a stage of its own; two at once would be a waste.
    if (inField || !canvasRef.current) return;
    let scene: SiegeView;
    try {
      scene = new SiegeView(canvasRef.current, {
        tier,
        attackerColor,
        defenderColor,
        startTime: (startSeason * 0.07 + 0.3) % 1,
      });
    } catch {
      // Without 3D graphics the siege still plays, on its numbers alone.
      return;
    }
    viewRef.current = scene;
    const watch = window.setInterval(() => {
      scene.setFooter(footerRef.current?.offsetHeight ?? 0);
      setLabels((old) =>
        old.main === scene.label && old.inset === scene.insetLabel
          ? old
          : { main: scene.label, inset: scene.insetLabel },
      );
    }, 120);
    return () => {
      window.clearInterval(watch);
      viewRef.current = null;
      scene.dispose();
    };
  }, [inField, tier, attackerColor, defenderColor, startSeason]);

  useEffect(() => {
    viewRef.current?.set({
      wall: view.wall,
      garrisonMen: view.garrisonMen,
      armyMen: view.attackerMen,
      citizens: view.citizens / Math.max(1, state.citizensStart),
      cannons: view.cannons,
      wallGuns: view.wallGuns,
      week: view.round,
      weather: view.weather,
      whiteFlag: flagShowsWhite,
      captured: captured && !busy,
    });
  }, [view, flagShowsWhite, captured, busy, state, inField]);

  useEffect(() => {
    const scene = viewRef.current;
    if (!scene) return;
    scene.follow = follow;
    scene.closeUps = closeUps;
  }, [follow, closeUps, inField]);

  const lookAt = useCallback((next: SiegeCamera): void => {
    setCamera(next);
    viewRef.current?.look(next);
  }, []);
  const drag = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (event.buttons === 0) return;
    viewRef.current?.turnBy(event.movementX, event.movementY);
  };

  // While a scene plays, the orders step aside for the picture.
  const filming = busy && pace > 0 && follow;
  const attacking = command !== 'B';

  const order = (
    key: string,
    text: OrderText,
    onClick: () => void,
    options: { disabled?: boolean; chosen?: boolean } = {},
  ) => (
    <button
      key={key}
      className="sg-order"
      disabled={busy || done || options.disabled}
      aria-pressed={options.chosen}
      onClick={onClick}
    >
      <strong>{text.label}</strong>
      <span>{text.hint}</span>
    </button>
  );

  return (
    <div
      className="sg"
      role="dialog"
      aria-modal="true"
      aria-label={`Siege of ${launch.castle.name}`}
    >
      {inField ? null : (
        <canvas
          ref={canvasRef}
          className="sg-canvas"
          onPointerDown={(event) =>
            event.currentTarget.setPointerCapture(event.pointerId)
          }
          onPointerMove={drag}
          onWheel={(event) => viewRef.current?.zoomBy(event.deltaY)}
        />
      )}

      <header className="sg-top">
        <div>
          <h2>{launch.castle.name}</h2>
          <p>
            {TIER_LABELS[tier].replace(/^./, (first) => first.toUpperCase())},
            week {view.round + (view.outcome ? 0 : 1)}. {SEASON_LABELS[season]},{' '}
            {(WEATHER_LABELS[view.weather] ?? view.weather).toLowerCase()}.
          </p>
        </div>
        <div className="sg-tools" role="group" aria-label="Camera">
          {CAMERAS.map((entry) => (
            <button
              key={entry.id}
              aria-pressed={camera === entry.id}
              onClick={() => lookAt(entry.id)}
            >
              {entry.label}
            </button>
          ))}
          <button
            aria-pressed={follow}
            onClick={() => setFollow(!follow)}
            title="Cut to the action each week. When off, it plays in the corner while you keep your own view."
          >
            Follow action
          </button>
          <button
            aria-pressed={closeUps}
            onClick={() => setCloseUps(!closeUps)}
          >
            Close-ups
          </button>
          <select
            aria-label="Length of the weekly scenes"
            value={pace}
            onChange={(event) => setPace(Number(event.currentTarget.value))}
          >
            {PACES.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </div>
      </header>

      {view.outcome || filming ? null : (
        <section className="sg-progress" aria-label="Progress of the siege">
          <div>
            <span>Castle’s remaining strength</span>
            <b>{holdingPower(state)}%</b>
            <div className="sg-bar sg-holding">
              <i style={{ width: `${holdingPower(state)}%` }} />
            </div>
          </div>
          <p>
            {chance > 0
              ? `A storm now would carry the walls ${chance}% of the time.`
              : 'A storm now would fail.'}
          </p>
          {weeks.length > 0 ? (
            <ol aria-label="The last weeks">
              {weeks.map((week) => (
                <li
                  key={week.round}
                  className={
                    week.storm
                      ? 'sg-week-storm'
                      : week.round === view.round
                        ? 'sg-week-now'
                        : undefined
                  }
                  title={`Week ${week.round}: wall ${week.wall}%, besiegers lost ${men(week.attackers)}, garrison lost ${men(week.defenders)}`}
                >
                  <i style={{ height: `${Math.max(4, week.wall)}%` }} />
                </li>
              ))}
            </ol>
          ) : null}
        </section>
      )}
      {labels.main ? (
        <p className="sg-shot" key={labels.main}>
          {labels.main}
        </p>
      ) : null}
      {labels.inset ? (
        <div className="sg-inset">
          <span>{labels.inset}</span>
        </div>
      ) : null}

      <section className="sg-side sg-inside" aria-label="Inside the castle">
        <h3>
          <i style={{ background: defenderColor }} />
          {defenderName}
        </h3>
        <Meter
          label="Wall"
          value={view.wall}
          text={`${view.wall}%`}
          tone="stone"
        />
        <Meter
          label={`Garrison, ${men(view.garrisonMen)} men`}
          value={view.garrisonMorale}
          text={`morale ${view.garrisonMorale}`}
          tone="spirit"
        />
        <Meter
          label={`Health, ${(view.citizens / 1000).toFixed(1)}k townsfolk`}
          value={view.garrisonHealth}
          text={`${view.garrisonHealth}%`}
          tone="health"
        />
        <Meter
          label="Food"
          value={Math.max(0, view.garrisonFood)}
          max={24}
          text={`${Math.max(0, Math.round(view.garrisonFood))} weeks`}
          tone="food"
        />
        <Meter
          label="Water"
          value={Math.max(0, view.garrisonWater)}
          max={Math.max(1, view.waterCapacity)}
          text={`${Math.max(0, Math.round(view.garrisonWater))} weeks`}
          tone="water"
        />
        <p className="sg-lost">
          Lost so far: <b>{men(view.garrisonDead)}</b>
          {state.garrisonCannons > 0
            ? `. ${view.wallGuns > 0 ? `${state.garrisonCannons} ${state.garrisonCannons === 1 ? 'cannon' : 'cannons'} on the walls` : 'The guns on the walls are silent'}`
            : ''}
        </p>
        {view.relief !== null ? (
          <p>A relief army arrives in week {view.relief}.</p>
        ) : null}
      </section>

      <section className="sg-side sg-outside" aria-label="The besiegers">
        <h3>
          <i style={{ background: attackerColor }} />
          {attackerName}
        </h3>
        <Meter
          label={`Army, ${men(view.attackerMen)} men`}
          value={view.attackerMorale}
          text={`morale ${view.attackerMorale}`}
          tone="spirit"
        />
        <Meter
          label="Health"
          value={view.attackerCondition}
          text={`${view.attackerCondition}%`}
          tone="health"
        />
        <Meter
          label={`Powder, ${view.cannons} guns`}
          value={view.ammo}
          text={`${view.ammo}%`}
          tone="powder"
        />
        <Meter
          label="Supplies"
          value={Math.max(0, view.supply)}
          max={24}
          text={`${Math.max(0, Math.round(view.supply))} weeks`}
          tone="food"
        />
        <p className="sg-lost">
          Lost so far: <b>{men(view.attackerDead)}</b>
        </p>
        {view.pending.map((entry, index) => (
          <p key={index}>
            {entry.name}: {Math.round(entry.soldiers)}k men and {entry.cannons}{' '}
            guns arrive in week {entry.arrivesRound}.
          </p>
        ))}
      </section>

      {done && view.outcome ? (
        <section className="sg-outcome">
          <h2>{OUTCOME_TEXT[view.outcome].title}</h2>
          <p>
            {OUTCOME_TEXT[view.outcome].line(
              attackerName,
              launch.castle.name,
              state.decidedInField,
            )}
            {state.scripted ? ' (by decree)' : ''}
          </p>
          <table>
            <tbody>
              {outcomes.map((entry) => (
                <tr key={entry.empireId + entry.startMen}>
                  <th scope="row">{entry.name}</th>
                  <td>{men(entry.deadMen)} dead</td>
                  <td>{entry.cannonsLost} guns lost</td>
                </tr>
              ))}
              <tr>
                <th scope="row">{defenderName}</th>
                <td>{men(state.garrisonDead)} dead</td>
                <td>{men(state.citizensDead)} townsfolk</td>
              </tr>
            </tbody>
          </table>
          <div>
            {campaign ? null : (
              <button onClick={onAbandon}>Leave without recording</button>
            )}
            <button className="sg-main" onClick={() => onFinish(state, calls)}>
              {campaign
                ? 'See the consequences'
                : view.outcome === 'HELD'
                  ? 'Record the failed siege'
                  : view.outcome === 'PEACE'
                    ? 'Record the peace'
                    : 'Record the conquest'}
            </button>
          </div>
        </section>
      ) : null}

      {reinforceOpen && option && callPlan ? (
        <section className="sg-call" aria-label="Call reinforcements">
          <h3>Call an army to the siege</h3>
          <label className="sg-field">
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
          <label className="sg-field">
            <span>
              Soldiers: <b>{callSoldiers}k</b> (levy{' '}
              {Math.round(callPlan.assessment.levyShare * 100)}% of manpower)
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
          <label className="sg-field">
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
          <p className="sg-note">
            Arrives in week{' '}
            {state.round + reinforcementDelay(option.distanceKm)} · costs{' '}
            {callPlan.assessment.goldCost} gold and{' '}
            {callPlan.assessment.foodNeed} rations · army condition{' '}
            <b>{callPlan.assessment.condition}%</b>
          </p>
          <ul className="war-warnings">
            {callPlan.assessment.warnings.map((warning) => (
              <li key={warning.text} className={`war-warning-${warning.level}`}>
                {warning.text}
              </li>
            ))}
          </ul>
          {callError ? (
            <p className="sg-note sg-warn" role="alert">
              {callError}
            </p>
          ) : null}
          <div className="sg-call-foot">
            <button onClick={() => setReinforceOpen(false)}>Never mind</button>
            <button
              className="sg-main"
              disabled={busy || done}
              onClick={sendCall}
            >
              Send the call
            </button>
          </div>
        </section>
      ) : null}

      <footer className="sg-bottom" ref={footerRef}>
        <div className="sg-story">
          <p aria-live="polite">{narration}</p>
          {report && !busy ? (
            <ul className="sg-result" aria-label="Result of the week">
              <li>
                Wall{' '}
                <b>
                  {(weeks.at(-1)?.change ?? 0) >= 0 ? '+' : '−'}
                  {Math.abs(weeks.at(-1)?.change ?? 0)}%
                </b>
              </li>
              <li>
                Besiegers <b>−{men(report.attackerLosses)}</b>
              </li>
              <li>
                Garrison <b>−{men(report.garrisonLosses)}</b>
              </li>
            </ul>
          ) : null}
          {busy && pace > 0 ? (
            <button onClick={() => running.current?.finish()}>
              Skip this week
            </button>
          ) : null}
        </div>

        {attackerHuman && !done && !filming ? (
          <div className="sg-orders" role="group" aria-label="Besiegers">
            {whiteFlagUp
              ? order(
                  'peace',
                  {
                    label: 'Accept surrender',
                    hint: 'Peace: every life is spared',
                  },
                  () => act('ACCEPT_PEACE', 'WHITE_FLAG'),
                  { chosen: true },
                )
              : null}
            {battleOffered
              ? order(
                  'battle',
                  {
                    label: 'Accept the battle',
                    hint: 'You command it in the field',
                  },
                  () => act('ACCEPT_BATTLE', 'OPEN_BATTLE'),
                  { chosen: true },
                )
              : null}
            {ATTACKER_ORDERS.map(({ action, text }) =>
              order(
                action,
                action === 'STORM'
                  ? { ...text, hint: `${chance}% chance to take it now` }
                  : text,
                () => playAttacker(action),
                { disabled: action === 'BOMBARD' && view.cannons === 0 },
              ),
            )}
            {order(
              'call',
              { label: 'Call reinforcements', hint: 'Bring a new army here' },
              () =>
                campaign
                  ? campaign.onReinforce()
                  : setReinforceOpen(!reinforceOpen),
              {
                disabled: !campaign && launch.reinforcementOptions.length === 0,
              },
            )}
            {order(
              'withdraw',
              { label: 'Withdraw', hint: 'Lift the siege and go home' },
              () => playAttacker('WITHDRAW'),
            )}
          </div>
        ) : null}

        {defenderHuman && !done && !filming ? (
          <div className="sg-orders" role="group" aria-label="Garrison">
            {(Object.keys(DEFENDER_ORDERS) as DefenderAction[]).map((action) =>
              order(
                action,
                DEFENDER_ORDERS[action],
                () => playDefender(action),
                { chosen: attackerHuman && defChoice === action },
              ),
            )}
          </div>
        ) : null}

        <div className="sg-foot">
          <label hidden={!!campaign}>
            You command{' '}
            <select
              value={command}
              onChange={(event) =>
                setCommand(event.currentTarget.value as Command)
              }
            >
              <option value="A">the besiegers</option>
              <option value="B">the garrison</option>
              <option value="BOTH">both sides</option>
              <option value="NONE">neither (watch)</option>
            </select>
          </label>
          <button
            aria-pressed={auto}
            disabled={!!view.outcome}
            onClick={() => setAuto(!auto)}
            title="The officers play the weeks on their own until you stop them."
          >
            {auto ? 'Stop and take command' : 'Let the siege run'}
          </button>
          {!attackerHuman && !defenderHuman ? (
            <button disabled={busy || !!view.outcome} onClick={playAiWeek}>
              Play one week
            </button>
          ) : null}
          {attackerHuman && defenderHuman ? (
            <span>Pick the garrison’s move, then the besiegers’ order.</span>
          ) : null}
          {campaign ? (
            <span>
              {attacking
                ? 'Each order takes a week, for the whole world.'
                : 'You command the garrison. Each order takes a week.'}
            </span>
          ) : null}
          <details className="sg-log">
            <summary>Chronicle</summary>
            <ul>
              {state.log.slice(-12).map((entry, index) => (
                <li key={`${entry.round}-${index}`}>
                  Week {entry.round}: {entry.text}
                </li>
              ))}
            </ul>
          </details>
          <details hidden={!!campaign} className="sg-fate">
            <summary>Overrule fate</summary>
            <div>
              <button
                disabled={!!view.outcome || busy}
                onClick={() => {
                  decreeSiege(state, 'FALL');
                  setView(snapshot(state));
                }}
              >
                The castle falls
              </button>
              <button
                disabled={!!view.outcome || busy}
                onClick={() => {
                  decreeSiege(state, 'HOLD');
                  setView(snapshot(state));
                }}
              >
                The castle holds
              </button>
            </div>
          </details>
          {campaign?.notice ? (
            <span className="sg-notice">{campaign.notice}</span>
          ) : null}
          <button onClick={onAbandon}>
            {campaign ? 'Back to the map' : 'Abandon the siege'}
          </button>
        </div>
      </footer>

      {fieldBattle ? (
        <BattleScene
          campaign={!!campaign}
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
