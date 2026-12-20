import { useMemo, useState } from 'react';
import {
  alliesOf,
  assessMobilization,
  haversineKm,
  type BattleSetup,
  type Empire,
  type EmpireEconomyState,
  type ForceSpec,
  type Mobilization,
  type MobilizationAssessment,
  type Position,
  type SideId,
} from '@empire/domain';

export interface BattleParticipant {
  empireId: string;
  name: string;
  color: string;
  side: SideId;
  mobilization: Mobilization;
  assessment: MobilizationAssessment;
}

export interface BattleLaunch {
  setup: BattleSetup;
  participants: BattleParticipant[];
  year: number;
  /** The attackers also assault from the sea before the land battle. */
  naval?: boolean;
  /** Where the battle is fought, if the player chose the spot on the map. */
  place?: Position | null;
}

export interface MarchArmy {
  empireId: string;
  name: string;
  color: string;
  side: SideId;
  /** The capital (or middle of the lands) the army marches from. */
  from: Position | null;
}

/** Lets the player pick a battlefield on the map and watch the armies march. */
export interface MarchPlan {
  year: number;
  armies: MarchArmy[];
  defaultPlace: Position | null;
  naval: boolean;
  /** Rebuilds the armies for a chosen place (march distances change). */
  makeLaunch: (place: Position) => BattleLaunch;
}

export type WarStart =
  | { mode: 'DIRECT' | 'INSTANT'; launch: BattleLaunch }
  | { mode: 'MARCH'; plan: MarchPlan };

interface WarRoomProps {
  /** Empires that exist in the viewed year. */
  empires: readonly Empire[];
  economies: Readonly<Record<string, EmpireEconomyState>>;
  alliances: ReadonlySet<string>;
  centroids: Readonly<Record<string, Position | null>>;
  year: number;
  initialAttackerId: string | null;
  /** Pre-selects (and locks) the defender, for wars that settle a drawn land. */
  initialDefenderId?: string | null;
  lockLeads?: boolean;
  /** Where the fight is likely to be (e.g. inside a drawn land). */
  defaultPlace?: Position | null;
  /** Ships the attackers' way in from the sea (the coast was detected). */
  coastal?: boolean;
  note?: string | null;
  onClose: () => void;
  onStart: (request: WarStart) => void;
}

interface Plan {
  soldiers: number;
  cannons: number;
  cavalry: number;
  archers: number;
  king: boolean;
}

const MAX_SOLDIERS = 200;

function defaultPlan(economy: EmpireEconomyState): Plan {
  return {
    soldiers: Math.max(5, Math.round(economy.manpower * 0.3)),
    cannons: Math.min(Math.floor(economy.cannons), 10),
    cavalry: 15,
    archers: 15,
    king: true,
  };
}

function conditionClass(condition: number): string {
  if (condition >= 70) return 'good';
  if (condition >= 45) return 'fair';
  return 'poor';
}

export function WarRoom({
  empires,
  economies,
  alliances,
  centroids,
  year,
  initialAttackerId,
  initialDefenderId = null,
  lockLeads = false,
  defaultPlace = null,
  coastal = false,
  note = null,
  onClose,
  onStart,
}: WarRoomProps) {
  const [leads, setLeads] = useState<Record<SideId, string>>({
    A: initialAttackerId ?? '',
    B: initialDefenderId ?? '',
  });
  const [naval, setNaval] = useState(coastal);
  const [joined, setJoined] = useState<Record<SideId, string[]>>({
    A: [],
    B: [],
  });
  const [plans, setPlans] = useState<Record<string, Plan>>({});

  const empireById = useMemo(
    () => new Map(empires.map((empire) => [empire.id, empire])),
    [empires],
  );

  const planOf = (empireId: string): Plan =>
    plans[empireId] ?? defaultPlan(economies[empireId]!);

  const setPlan = (empireId: string, patch: Partial<Plan>): void =>
    setPlans({ ...plans, [empireId]: { ...planOf(empireId), ...patch } });

  const participantIds = (side: SideId): string[] =>
    leads[side] ? [leads[side], ...joined[side]] : [];

  const buildParticipants = (
    battlefield: Position | null,
  ): BattleParticipant[] =>
    (['A', 'B'] as const).flatMap((side) =>
      participantIds(side).flatMap((empireId) => {
        const empire = empireById.get(empireId);
        const economy = economies[empireId];
        if (!empire || !economy) return [];
        const plan = planOf(empireId);
        const home = centroids[empireId] ?? null;
        const distanceKm =
          battlefield && home && empireId !== leads.B
            ? haversineKm(home, battlefield)
            : 0;
        const mobilization: Mobilization = {
          soldiers: plan.soldiers,
          cannons: plan.cannons,
          distanceKm,
        };
        return [
          {
            empireId,
            name: empire.name,
            color: empire.color,
            side,
            mobilization,
            assessment: assessMobilization(economy, mobilization),
          },
        ];
      }),
    );

  const defenderSeat = leads.B ? (centroids[leads.B] ?? null) : null;
  const participants = buildParticipants(defenderSeat);
  const ready =
    leads.A !== '' &&
    leads.B !== '' &&
    leads.A !== leads.B &&
    (['A', 'B'] as const).every((side) =>
      participants.some(
        (entry) => entry.side === side && entry.mobilization.soldiers > 0,
      ),
    );

  const launchFor = (place: Position | null): BattleLaunch => {
    const people = place ? buildParticipants(place) : participants;
    const toSpec = (entry: BattleParticipant): ForceSpec => {
      const plan = planOf(entry.empireId);
      return {
        empireId: entry.empireId,
        name: entry.name,
        color: entry.color,
        soldiers: entry.mobilization.soldiers,
        king: plan.king,
        cavalryShare: plan.cavalry / 100,
        archerShare: plan.archers / 100,
        cannons: Math.min(
          entry.mobilization.cannons,
          Math.floor(economies[entry.empireId]!.cannons),
        ),
        condition: entry.assessment.condition,
      };
    };
    return {
      year,
      participants: people,
      naval,
      place,
      setup: {
        attackers: people.filter((entry) => entry.side === 'A').map(toSpec),
        defenders: people.filter((entry) => entry.side === 'B').map(toSpec),
        seed: Math.random().toString(36).slice(2, 12),
      },
    };
  };

  const start = (mode: 'DIRECT' | 'INSTANT'): void => {
    if (!ready) return;
    onStart({ mode, launch: launchFor(null) });
  };

  const march = (): void => {
    if (!ready) return;
    onStart({
      mode: 'MARCH',
      plan: {
        year,
        naval,
        defaultPlace: defaultPlace ?? defenderSeat,
        armies: participants.map((entry) => ({
          empireId: entry.empireId,
          name: entry.name,
          color: entry.color,
          side: entry.side,
          from: centroids[entry.empireId] ?? null,
        })),
        makeLaunch: (place) => launchFor(place),
      },
    });
  };

  const sideColumn = (side: SideId): React.ReactNode => {
    const other: SideId = side === 'A' ? 'B' : 'A';
    const lead = leads[side];
    const allyChoices = lead
      ? alliesOf(alliances, lead).filter(
          (id) =>
            empireById.has(id) &&
            id !== leads[other] &&
            !joined[other].includes(id),
        )
      : [];
    return (
      <section
        className="war-side"
        aria-label={side === 'A' ? 'Attackers' : 'Defenders'}
      >
        <h3>{side === 'A' ? 'Attackers' : 'Defenders'}</h3>
        <label className="war-field">
          <span>
            {side === 'A'
              ? 'Leading empire'
              : 'Defending empire (the battle is fought on its soil)'}
          </span>
          <select
            value={lead}
            disabled={lockLeads}
            onChange={(event) => {
              setLeads({ ...leads, [side]: event.currentTarget.value });
              setJoined({ ...joined, [side]: [] });
            }}
          >
            <option value="">Choose an empire</option>
            {empires
              .filter(
                (empire) =>
                  empire.id !== leads[other] &&
                  !joined[other].includes(empire.id),
              )
              .map((empire) => (
                <option key={empire.id} value={empire.id}>
                  {empire.name}
                </option>
              ))}
          </select>
        </label>
        {lead ? (
          allyChoices.length > 0 ? (
            <fieldset className="war-allies">
              <legend>Allies who join the coalition</legend>
              {allyChoices.map((id) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    checked={joined[side].includes(id)}
                    onChange={(event) =>
                      setJoined({
                        ...joined,
                        [side]: event.currentTarget.checked
                          ? [...joined[side], id]
                          : joined[side].filter((entry) => entry !== id),
                      })
                    }
                  />
                  {empireById.get(id)?.name}
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="muted-copy">
              No allies available. Form alliances from an empire&rsquo;s panel.
            </p>
          )
        ) : null}
        {participants
          .filter((entry) => entry.side === side)
          .map((entry) => {
            const economy = economies[entry.empireId]!;
            const plan = planOf(entry.empireId);
            const a = entry.assessment;
            return (
              <article className="war-card" key={entry.empireId}>
                <header>
                  <span
                    className="empire-swatch"
                    style={{ backgroundColor: entry.color }}
                  />
                  <strong>{entry.name}</strong>
                  <em>
                    {Math.round(entry.mobilization.distanceKm)} km from the
                    field
                  </em>
                </header>
                <dl className="war-economy">
                  <div>
                    <dt>Treasury</dt>
                    <dd>{Math.round(economy.treasury)}</dd>
                  </div>
                  <div>
                    <dt>Granaries</dt>
                    <dd>{Math.round(economy.food)}</dd>
                  </div>
                  <div>
                    <dt>Manpower</dt>
                    <dd>{Math.round(economy.manpower)}k</dd>
                  </div>
                  <div>
                    <dt>Readiness</dt>
                    <dd>{Math.round(economy.readiness)}</dd>
                  </div>
                  <div>
                    <dt>Cannons</dt>
                    <dd>{Math.floor(economy.cannons)}</dd>
                  </div>
                </dl>
                {!economy.configured ? (
                  <p className="muted-copy">
                    Economy not set: placeholder values.
                  </p>
                ) : null}
                <label className="war-slider">
                  <span>
                    Soldiers: <b>{plan.soldiers}k</b>
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={MAX_SOLDIERS}
                    value={plan.soldiers}
                    onChange={(event) =>
                      setPlan(entry.empireId, {
                        soldiers: Number(event.currentTarget.value),
                      })
                    }
                  />
                </label>
                <label className="war-slider">
                  <span>
                    Cannons:{' '}
                    <b>{Math.min(plan.cannons, Math.floor(economy.cannons))}</b>{' '}
                    / {Math.floor(economy.cannons)}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, Math.floor(economy.cannons))}
                    value={Math.min(plan.cannons, Math.floor(economy.cannons))}
                    disabled={economy.cannons < 1}
                    onChange={(event) =>
                      setPlan(entry.empireId, {
                        cannons: Number(event.currentTarget.value),
                      })
                    }
                  />
                </label>
                <label className="war-slider">
                  <span>
                    Cavalry: <b>{plan.cavalry}%</b>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={40}
                    value={plan.cavalry}
                    onChange={(event) =>
                      setPlan(entry.empireId, {
                        cavalry: Number(event.currentTarget.value),
                      })
                    }
                  />
                </label>
                <label className="war-slider">
                  <span>
                    Archers: <b>{plan.archers}%</b>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={40}
                    value={plan.archers}
                    onChange={(event) =>
                      setPlan(entry.empireId, {
                        archers: Number(event.currentTarget.value),
                      })
                    }
                  />
                </label>
                <label className="war-allies war-king">
                  <input
                    type="checkbox"
                    checked={plan.king}
                    onChange={(event) =>
                      setPlan(entry.empireId, {
                        king: event.currentTarget.checked,
                      })
                    }
                  />
                  The king rides to war with a royal guard
                </label>
                <div className="war-assess">
                  <div className="war-condition">
                    <span>Army condition</span>
                    <div
                      className={`siege-bar war-bar-${conditionClass(a.condition)}`}
                    >
                      <i style={{ width: `${a.condition}%` }} />
                    </div>
                    <b>{a.condition}%</b>
                  </div>
                  <p className="muted-copy">
                    Costs {a.goldCost} gold and {a.foodNeed} rations over{' '}
                    {a.campaignMonths.toFixed(1)} months. Levy:{' '}
                    {Math.round(a.levyShare * 100)}% of manpower.
                  </p>
                  <ul className="war-warnings">
                    {a.warnings.map((warning) => (
                      <li
                        key={warning.text}
                        className={`war-warning-${warning.level}`}
                      >
                        {warning.text}
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            );
          })}
      </section>
    );
  };

  return (
    <div
      className="siege-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="War room"
    >
      <div className="siege-modal warroom-modal">
        <header className="siege-header">
          <div>
            <span className="panel-kicker">WAR ROOM / {year} AD</span>
            <h2>Raise the armies</h2>
          </div>
          <button
            className="icon-button"
            aria-label="Close war room"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <p className="muted-copy warroom-intro">
          Armies are paid for from each empire&rsquo;s treasury and fed from its
          granaries. A poor or overstretched empire sends hungry, unpaid troops
          who fight badly, however many they are.
        </p>
        {note ? <p className="war-context-note">{note}</p> : null}
        <div className="warroom-columns">
          {sideColumn('A')}
          {sideColumn('B')}
        </div>
        <label className="war-allies war-king">
          <input
            type="checkbox"
            checked={naval}
            onChange={(event) => setNaval(event.currentTarget.checked)}
          />
          Also assault from the sea: a fleet bombards the coast and lands troops
          before the battle on land{coastal ? ' (the coast was detected)' : ''}
        </label>
        <div className="siege-actions">
          <button className="button-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="button-secondary"
            disabled={!ready}
            onClick={() => start('INSTANT')}
            title="No scenes: fight the whole battle at once and see the result."
          >
            Resolve instantly
          </button>
          <button
            className="button-primary"
            disabled={!ready}
            onClick={() => start('DIRECT')}
          >
            March to battle
          </button>
          <button
            className="button-primary"
            disabled={!ready}
            onClick={march}
            title="Pick the battlefield on the map and watch both armies march there from their capitals."
          >
            March to battle with simulation
          </button>
        </div>
      </div>
    </div>
  );
}
