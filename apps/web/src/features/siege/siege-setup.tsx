import { useEffect, useMemo, useState } from 'react';
import {
  CASTLE_TIER_CONTROL_RADIUS_KM,
  MAX_SIEGE_SOLDIERS,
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
import type { ReinforcementOption, SiegeLaunch } from './siege-types.js';

export interface SiegePreset {
  castleId: string;
  attackerId: string;
  soldiers: number;
  cannons: number;
}

interface SiegeSetupProps {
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
  const [soldiers, setSoldiers] = useState(preset?.soldiers ?? 30);
  const [cannons, setCannons] = useState(preset?.cannons ?? 8);

  useEffect(() => {
    setAttackerId(preset?.attackerId ?? '');
    if (preset) {
      setSoldiers(preset.soldiers);
      setCannons(preset.cannons);
    }
  }, [castle.id, preset]);

  const candidates = empires.filter((empire) => empire.id !== holderId);
  const attacker = candidates.find((empire) => empire.id === attackerId);
  const economy = attacker ? economies[attacker.id] : undefined;
  const castleAt: Position = castle.position;
  const distanceFor = (empireId: string): number => {
    const home = centroids[empireId];
    return home ? haversineKm(home, castleAt) : 0;
  };

  const attackerDistance = attacker ? distanceFor(attacker.id) : 0;
  const plan = useMemo(() => {
    if (!attacker || !economy) return null;
    const mobilization = {
      soldiers,
      cannons: Math.min(cannons, Math.floor(economy.cannons)),
      distanceKm: attackerDistance,
    };
    const assessment = assessMobilization(economy, mobilization);
    return { mobilization, assessment };
  }, [attacker, attackerDistance, economy, soldiers, cannons]);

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
          soldiers,
          cannons: plan.mobilization.cannons,
          condition: plan.assessment.condition,
          supply: supplyWeeks(plan.assessment),
        },
      ],
    };
  }, [attacker, castle, plan, soldiers, year]);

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
        value={attackerId}
        disabled={busy}
        onChange={(event) => setAttackerId(event.currentTarget.value)}
      >
        <option value="">Choose an empire</option>
        {candidates.map((empire) => (
          <option key={empire.id} value={empire.id}>
            {empire.name}
          </option>
        ))}
      </select>

      {attacker && economy && plan ? (
        <>
          <label className="war-slider">
            <span>
              Soldiers: <b>{soldiers}k</b> (levy{' '}
              {Math.round(plan.assessment.levyShare * 100)}% of manpower)
            </span>
            <input
              type="range"
              min={1}
              max={MAX_SIEGE_SOLDIERS}
              value={soldiers}
              disabled={busy}
              onChange={(event) =>
                setSoldiers(Number(event.currentTarget.value))
              }
            />
          </label>
          <label className="war-slider">
            <span>
              Cannons: <b>{plan.mobilization.cannons}</b> /{' '}
              {Math.floor(economy.cannons)} in the arsenal
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0, Math.floor(economy.cannons))}
              value={plan.mobilization.cannons}
              disabled={busy || economy.cannons < 1}
              onChange={(event) =>
                setCannons(Number(event.currentTarget.value))
              }
            />
          </label>
          <div className="war-condition">
            <span>Army condition</span>
            <div
              className={`siege-bar war-bar-${plan.assessment.condition >= 70 ? 'good' : plan.assessment.condition >= 45 ? 'fair' : 'poor'}`}
            >
              <i style={{ width: `${plan.assessment.condition}%` }} />
            </div>
            <b>{plan.assessment.condition}%</b>
          </div>
          <p className="muted-copy">
            {Math.round(distanceFor(attacker.id))} km from home. Costs{' '}
            {plan.assessment.goldCost} gold and {plan.assessment.foodNeed}{' '}
            rations; carries about {supplyWeeks(plan.assessment)} weeks of
            supplies.
          </p>
          <ul className="war-warnings">
            {plan.assessment.warnings.map((warning) => (
              <li key={warning.text} className={`war-warning-${warning.level}`}>
                {warning.text}
              </li>
            ))}
          </ul>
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
        onClick={() => attacker && onInstantCapture(attacker.id)}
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
