import { useEffect, useMemo, useState } from 'react';
import {
  CASTLE_TIER_CONTROL_RADIUS_KM,
  alliesOf,
  assessMobilization,
  estimateSiegeOdds,
  haversineKm,
  supplyWeeks,
  type Castle,
  type Empire,
  type EmpireEconomyState,
  type Position,
} from '@empire/domain';
import {
  ArmyPlanner,
  suggestedPlan,
  toMobilization,
  type ArmyPlan,
} from '../war/army-planner.js';
import type { ReinforcementOption, SiegeLaunch } from './siege-types.js';

/** Twelve weeks of food: enough to starve out most castles. */
const SIEGE_FIELD_DAYS = 84;

export interface SiegePreset {
  castleId: string;
  attackerId: string;
  soldiers: number;
  cannons: number;
}

interface SiegeSetupProps {
  player?: string;
  castle: Castle;
  year: number;
  holderId: string | null;
  /** Empires that exist in the viewed year. */
  empires: readonly Empire[];
  economies: Readonly<Record<string, EmpireEconomyState>>;
  centroids: Readonly<Record<string, Position | null>>;
  alliances: ReadonlySet<string>;
  preset: SiegePreset | null;
  busy: boolean;
  error: string | null;
  feedback: string | null;
  onLaySiege: (launch: SiegeLaunch) => void;
  /** Takes the castle at once, with no siege and no scenes. */
  onInstantCapture: (attackerId: string) => void;
}

export function SiegeSetupPanel({
  player,
  castle,
  year,
  holderId,
  empires,
  economies,
  centroids,
  alliances,
  preset,
  busy,
  error,
  feedback,
  onLaySiege,
  onInstantCapture,
}: SiegeSetupProps) {
  const [attackerId, setAttackerId] = useState(preset?.attackerId ?? '');
  const [edited, setEdited] = useState<{
    empireId: string;
    plan: ArmyPlan;
  } | null>(null);

  useEffect(() => {
    setAttackerId(preset?.attackerId ?? '');
    setEdited(null);
  }, [castle.id, preset]);

  const candidates = empires.filter(
    (empire) => (!player || empire.id === player) && empire.id !== holderId,
  );
  const attacker = candidates.find(
    (empire) => empire.id === (player ?? attackerId),
  );
  const economy = attacker ? economies[attacker.id] : undefined;
  const castleAt: Position = castle.position;
  const distanceFor = (empireId: string): number => {
    const home = centroids[empireId];
    return home ? haversineKm(home, castleAt) : 0;
  };

  const attackerDistance = attacker ? distanceFor(attacker.id) : 0;
  const armyPlan = useMemo((): ArmyPlan | null => {
    if (!attacker || !economy) return null;
    if (edited?.empireId === attacker.id) return edited.plan;
    const suggested = suggestedPlan(economy, attackerDistance, 'BALANCED', {
      fieldDays: SIEGE_FIELD_DAYS,
    });
    return preset && preset.attackerId === attacker.id
      ? { ...suggested, soldiers: preset.soldiers, cannons: preset.cannons }
      : suggested;
  }, [attacker, attackerDistance, economy, edited, preset]);
  const plan = useMemo(() => {
    if (!economy || !armyPlan) return null;
    const mobilization = toMobilization(armyPlan, attackerDistance);
    return {
      mobilization,
      assessment: assessMobilization(economy, mobilization),
    };
  }, [armyPlan, attackerDistance, economy]);

  const setup = useMemo(() => {
    if (!attacker || !plan) return null;
    return {
      castle,
      year,
      seed: 'preview',
      forces: [
        {
          empireId: attacker.id,
          name: attacker.name,
          color: attacker.color,
          soldiers: plan.assessment.arriving,
          cannons: plan.assessment.cannons,
          condition: plan.assessment.condition,
          morale: plan.assessment.stats.morale,
          supply: supplyWeeks(plan.assessment),
        },
      ],
    };
  }, [attacker, castle, plan, year]);

  const odds = useMemo(
    () => (setup ? estimateSiegeOdds(setup, 80) : null),
    [setup],
  );

  const lay = (): void => {
    if (!attacker || !plan || !setup || !economy) return;
    const options: ReinforcementOption[] = [
      attacker.id,
      ...alliesOf(alliances, attacker.id),
    ].flatMap((empireId) => {
      const empire = empires.find((entry) => entry.id === empireId);
      const empireEconomy = economies[empireId];
      if (!empire || !empireEconomy || empireId === holderId) return [];
      return [
        {
          empireId,
          name: empire.name,
          color: empire.color,
          economy: empireEconomy,
          distanceKm: distanceFor(empireId),
        },
      ];
    });
    const holder = holderId
      ? empires.find((empire) => empire.id === holderId)
      : undefined;
    onLaySiege({
      castle,
      year,
      attacker: {
        empireId: attacker.id,
        name: attacker.name,
        color: attacker.color,
        mobilization: plan.mobilization,
        assessment: plan.assessment,
      },
      holder: {
        empireId: holder?.id ?? null,
        name: holder?.name ?? null,
        color: holder?.color ?? null,
      },
      setup: { ...setup, seed: Math.random().toString(36).slice(2, 12) },
      reinforcementOptions: options,
    });
  };

  return (
    <div className="local-action">
      <div className="panel-kicker">LOCAL DEMO / SIEGE</div>
      <label htmlFor="siege-attacker">BESIEGING EMPIRE</label>
      <select
        id="siege-attacker"
        value={player ?? attackerId}
        disabled={busy || !!player}
        onChange={(event) => setAttackerId(event.currentTarget.value)}
      >
        <option value="">Choose an empire</option>
        {candidates.map((empire) => (
          <option key={empire.id} value={empire.id}>
            {empire.name}
          </option>
        ))}
      </select>

      {attacker && economy && armyPlan && plan ? (
        <>
          <ArmyPlanner
            calculatedOnly={!!player}
            mode="SIEGE"
            economy={economy}
            distanceKm={attackerDistance}
            plan={armyPlan}
            assessment={plan.assessment}
            disabled={busy}
            onChange={(next) =>
              setEdited({
                empireId: attacker.id,
                plan: player ? { ...next, overrides: {} } : next,
              })
            }
          />
        </>
      ) : null}

      <p className="muted-copy">
        {odds === null
          ? 'Choose a besieging empire to see the odds.'
          : `Estimated chance of taking it with sensible orders: ${Math.round(odds * 100)}%.`}{' '}
        Capturing {castle.name} also brings the land within about{' '}
        {CASTLE_TIER_CONTROL_RADIUS_KM[castle.tier]} km under the besieger;
        enemy land in that circle is conquered. In the siege you can hold to
        prepare, call allies to reinforce, and the garrison may raise the white
        flag.
      </p>
      <button
        className="button-primary"
        disabled={!attacker || busy}
        onClick={lay}
      >
        {busy ? 'Recording…' : 'Lay siege (with scenes)'}
      </button>
      <button
        className="button-secondary"
        disabled={!attacker || busy}
        hidden={!!player}
        onClick={() => !player && attacker && onInstantCapture(attacker.id)}
        title="Skip the simulation: the castle and its land change hands immediately."
      >
        Capture instantly (no simulation)
      </button>
      {error ? (
        <p className="muted-copy map-hint-error" role="alert">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p className="muted-copy" role="status">
          {feedback}
        </p>
      ) : null}
    </div>
  );
}
