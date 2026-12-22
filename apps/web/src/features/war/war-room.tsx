import { useMemo, useState } from 'react';
import {
  alliesOf,
  assessMobilization,
  fightingStrength,
  haversineKm,
  type BattleSetup,
  type Empire,
  type EmpireEconomyState,
  type MarchPace,
  type ForceSpec,
  type Mobilization,
  type MobilizationAssessment,
  type Position,
  type SideId,
  winChance,
} from '@empire/domain';
import {
  ArmyPlanner,
  suggestedPlan,
  toMobilization,
  type ArmyPlan,
} from './army-planner.js';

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
  /** Show the king leading his army out before anything else. */
  parade?: boolean;
}

export interface MarchArmy {
  empireId: string;
  name: string;
  color: string;
  side: SideId;
  /** The capital (or middle of the lands) the army marches from. */
  from: Position | null;
  soldiers: number;
  cannons: number;
  pace: MarchPace;
}

/** Lets the player pick a battlefield on the map and watch the armies march. */
export interface MarchPlan {
  year: number;
  armies: MarchArmy[];
  defaultPlace: Position | null;
  naval: boolean;
  /** The army to show marching out first, or null to go straight to the map. */
  parade: ForceSpec | null;
  /** Rebuilds the armies for a chosen place (march distances change). */
  makeLaunch: (place: Position) => BattleLaunch;
}

export type WarStart =
  | { mode: 'DIRECT' | 'INSTANT'; launch: BattleLaunch }
  | { mode: 'MARCH'; plan: MarchPlan };

interface WarRoomProps {
  ally?: string;
  friendship?: number;
  player?: string;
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

export function WarRoom({
  ally,
  friendship = 0,
  player,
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
  const [parade, setParade] = useState(true);
  const [joined, setJoined] = useState<Record<SideId, string[]>>({
    A: ally && initialAttackerId === player && friendship >= 60 ? [ally] : [],
    B: [],
  });
  const [plans, setPlans] = useState<Record<string, ArmyPlan>>({});

  const empireById = useMemo(
    () => new Map(empires.map((empire) => [empire.id, empire])),
    [empires],
  );

  const defenderSeat = leads.B ? (centroids[leads.B] ?? null) : null;
  const expectedPlace = defaultPlace ?? defenderSeat;
  const distanceTo = (empireId: string, place: Position | null): number => {
    const home = centroids[empireId] ?? null;
    return home && place ? haversineKm(home, place) : 0;
  };

  // Until the player touches an army, suggest the best one its realm can bear.
  const planOf = (empireId: string): ArmyPlan => {
    const plan =
      plans[empireId] ??
      suggestedPlan(
        economies[empireId]!,
        distanceTo(empireId, expectedPlace),
        'BALANCED',
        { homeSoil: empireId === leads.B, king: true },
      );

    if (!player || player === empireId) return plan;
    if (empireId === ally) {
      const supply = economies[empireId]!;
      const soldiers = Math.max(
        0,
        Math.floor(
          (Math.min(
            supply.manpower * 0.35,
            supply.food / 3,
            supply.treasury / 12,
          ) *
            friendship) /
            100,
        ),
      );
      return {
        ...plan,
        king: false,
        soldiers,
        cannons: Math.min(
          Math.floor((supply.cannons * friendship) / 400),
          soldiers,
        ),
      };
    }
    // Only the expeditionary corps goes abroad. Keep garrisons at home.
    const defending = empireId === leads.B;
    const soldiers = Math.min(
      plan.soldiers,
      Math.max(
        1,
        Math.floor(economies[empireId]!.manpower * (defending ? 0.65 : 0.25)),
      ),
      Math.max(
        1,
        Math.ceil(economies[player]!.manpower * (defending ? 0.75 : 0.48)),
      ),
    );
    return {
      ...plan,
      soldiers,
      cannons: Math.min(plan.cannons, Math.ceil(soldiers * 0.45)),
    };
  };
  const setPlan = (empireId: string, patch: Partial<ArmyPlan>): void =>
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
        if (empireId === ally && !plan.soldiers) return [];
        const mobilization = toMobilization(
          plan,
          distanceTo(empireId, battlefield),
          empireId === leads.B,
        );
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

  const participants = buildParticipants(expectedPlace);
  const ready =
    leads.A !== '' &&
    leads.B !== '' &&
    leads.A !== leads.B &&
    (['A', 'B'] as const).every((side) =>
      participants.some(
        (entry) => entry.side === side && entry.mobilization.soldiers > 0,
      ),
    );

  const strengthOf = (side: SideId): number =>
    participants
      .filter((entry) => entry.side === side)
      .reduce(
        (sum, { assessment }) =>
          sum +
          fightingStrength(
            assessment.arriving,
            assessment.cannons,
            assessment.stats,
          ),
        0,
      );
  const strength = { A: strengthOf('A'), B: strengthOf('B') };

  const launchFor = (place: Position | null): BattleLaunch => {
    const people = place ? buildParticipants(place) : participants;
    const toSpec = (entry: BattleParticipant): ForceSpec => {
      const plan = planOf(entry.empireId);
      return {
        empireId: entry.empireId,
        name: entry.name,
        color: entry.color,
        // Only the men who survive the road can fight.
        soldiers: entry.assessment.arriving,
        king: plan.king,
        cavalryShare: plan.cavalry / 100,
        archerShare: plan.archers / 100,
        cannons: entry.assessment.cannons,
        stats: entry.assessment.stats,
        condition: entry.assessment.condition,
      };
    };
    return {
      year,
      participants: people,
      naval,
      parade,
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
    onStart({ mode, launch: launchFor(player ? expectedPlace : null) });
  };

  const march = (): void => {
    if (!ready) return;
    onStart({
      mode: 'MARCH',
      plan: {
        year,
        naval,
        parade: parade ? (launchFor(null).setup.attackers[0] ?? null) : null,
        defaultPlace: expectedPlace,
        armies: participants.map((entry) => ({
          empireId: entry.empireId,
          name: entry.name,
          color: entry.color,
          side: entry.side,
          from: centroids[entry.empireId] ?? null,
          soldiers: entry.assessment.soldiers,
          cannons: entry.assessment.cannons,
          pace: planOf(entry.empireId).pace,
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
        {lead && !player ? (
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
                {player && player !== entry.empireId ? (
                  <p className="muted-copy">
                    Ordinateur · {plan.soldiers} k soldats mobilisés
                  </p>
                ) : (
                  <>
                    <ArmyPlanner
                      calculatedOnly={!!player}
                      economy={economy}
                      distanceKm={entry.mobilization.distanceKm}
                      homeSoil={entry.empireId === leads.B}
                      plan={plan}
                      assessment={a}
                      onChange={(next) =>
                        setPlan(
                          entry.empireId,
                          player ? { ...next, overrides: {} } : next,
                        )
                      }
                    />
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
                      The king rides to war with a royal guard (+morale)
                    </label>
                  </>
                )}{' '}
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
          Distance, numbers, food and pay decide what shape an army is in when
          it reaches the field, and every stat changes how it fights.
        </p>
        {note ? <p className="war-context-note">{note}</p> : null}
        <div className="warroom-columns">
          {sideColumn('A')}
          {sideColumn('B')}
        </div>
        {ready ? (
          <div className="forecast" aria-label="Forecast">
            <div className="forecast-bar">
              {(['A', 'B'] as const).map((side) => (
                <i
                  key={side}
                  style={{
                    flexGrow: strength[side],
                    background: participants.find((p) => p.side === side)
                      ?.color,
                  }}
                />
              ))}
            </div>
            <p>
              <span>
                Attackers worth <b>{Math.round(strength.A)}k</b> good soldiers
              </span>
              <span>
                Attackers win about{' '}
                <b>{Math.round(winChance(strength.A, strength.B) * 100)}%</b> of
                such battles
              </span>
              <span>
                Defenders worth <b>{Math.round(strength.B)}k</b>
              </span>
            </p>
          </div>
        ) : null}
        <label className="war-allies war-king">
          <input
            type="checkbox"
            checked={parade}
            onChange={(event) => setParade(event.currentTarget.checked)}
          />
          Watch the king lead his army out of the capital first
        </label>
        <label className="war-allies war-king">
          <input
            type="checkbox"
            disabled={!!player && player !== leads.A}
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
