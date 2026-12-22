import {
  ARMY_STAT_KEYS,
  suggestArmy,
  type ArmyPresetId,
  type ArmyStatKey,
  type EmpireEconomy,
  type MarchPace,
  type Mobilization,
  type MobilizationAssessment,
  type PayPolicy,
  type RationPolicy,
} from '@empire/domain';
import { TroopIcon, type TroopKind } from './troop-icons.js';
import './war.css';

/** Everything the player decides about an army. */
export interface ArmyPlan {
  soldiers: number;
  cannons: number;
  /** Percent of the army. */
  cavalry: number;
  archers: number;
  king: boolean;
  pace: MarchPace;
  rations: RationPolicy;
  pay: PayPolicy;
  restDays: number;
  /** Days of food carried for the fighting (weeks of siege, for a siege). */
  fieldDays: number;
  overrides: Partial<Record<ArmyStatKey, number>>;
}

export function suggestedPlan(
  economy: EmpireEconomy,
  distanceKm: number,
  preset: ArmyPresetId = 'BALANCED',
  extra: Partial<Mobilization> = {},
): ArmyPlan {
  return {
    ...suggestArmy(economy, distanceKm, preset, extra),
    cavalry: preset === 'ELITE' ? 25 : 15,
    archers: 20,
    king: true,
    fieldDays: extra.fieldDays ?? 15,
    overrides: {},
  };
}

export function toMobilization(
  plan: ArmyPlan,
  distanceKm: number,
  homeSoil = false,
): Mobilization {
  return {
    soldiers: plan.soldiers,
    cannons: plan.cannons,
    distanceKm,
    pace: plan.pace,
    rations: plan.rations,
    pay: plan.pay,
    restDays: plan.restDays,
    fieldDays: plan.fieldDays,
    king: plan.king,
    homeSoil,
    overrides: plan.overrides,
  };
}

const STAT_INFO: Record<ArmyStatKey, { label: string; effect: string }> = {
  training: {
    label: 'Training',
    effect: 'Harder blows, steadier men, faster reloading of the guns.',
  },
  equipment: {
    label: 'Equipment',
    effect: 'Armour saves lives; more powder and shot for every gun.',
  },
  nourishment: {
    label: 'Food',
    effect: 'Well-fed men tire more slowly in battle.',
  },
  stamina: {
    label: 'Freshness',
    effect: 'How much energy the men start the battle with.',
  },
  health: {
    label: 'Health',
    effect: 'Strength, and how fast men recover their breath and courage.',
  },
  morale: {
    label: 'Morale',
    effect: 'How much the army can suffer before it breaks and runs.',
  },
};

const tone = (value: number): string =>
  value >= 70 ? 'good' : value >= 45 ? 'fair' : 'poor';

const number = new Intl.NumberFormat('en');

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; hint: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="ap-choice" role="group" aria-label={label}>
      <span>{label}</span>
      <div>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            title={option.hint}
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Slider({
  label,
  value,
  display,
  min = 0,
  max,
  onChange,
}: {
  label: string;
  value: number;
  display: string;
  min?: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="ap-slider">
      <span>
        {label} <b>{display}</b>
      </span>
      <input
        type="range"
        min={min}
        max={Math.max(min, max)}
        value={Math.min(value, Math.max(min, max))}
        disabled={max <= min}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

/** Cost against what the realm has: how much of the bar is left matters. */
function Ledger({
  label,
  need,
  have,
  detail,
}: {
  label: string;
  need: number;
  have: number;
  detail: string;
}) {
  const share = have > 0 ? need / have : need > 0 ? 9 : 0;
  return (
    <div className={`ap-ledger ${share > 1 ? 'short' : ''}`} title={detail}>
      <span>{label}</span>
      <div className="ap-track">
        <i style={{ width: `${Math.min(100, share * 100)}%` }} />
      </div>
      <b>
        {number.format(Math.round(need))} / {number.format(Math.round(have))}
      </b>
    </div>
  );
}

interface ArmyPlannerProps {
  calculatedOnly?: boolean;
  economy: EmpireEconomy;
  distanceKm: number;
  homeSoil?: boolean;
  plan: ArmyPlan;
  assessment: MobilizationAssessment;
  /** A siege plans weeks of food instead of a cavalry and archer mix. */
  mode?: 'BATTLE' | 'SIEGE';
  disabled?: boolean;
  onChange: (plan: ArmyPlan) => void;
}

export function ArmyPlanner({
  calculatedOnly,
  economy,
  distanceKm,
  homeSoil = false,
  plan,
  assessment: a,
  mode = 'BATTLE',
  disabled = false,
  onChange,
}: ArmyPlannerProps) {
  const set = (patch: Partial<ArmyPlan>): void =>
    onChange({ ...plan, ...patch });
  const useSuggestion = (preset: ArmyPresetId): void => {
    const next = suggestArmy(economy, distanceKm, preset, {
      homeSoil,
      fieldDays: plan.fieldDays,
      king: plan.king,
    });
    set({ ...next, overrides: {} });
  };
  const infantry = Math.max(20, 100 - plan.cavalry - plan.archers);
  const mix: { kind: TroopKind; label: string; share: number }[] = [
    { kind: 'INFANTRY', label: 'Infantry', share: infantry },
    { kind: 'ARCHERS', label: 'Archers', share: plan.archers },
    { kind: 'CAVALRY', label: 'Cavalry', share: plan.cavalry },
  ];
  const manual = Object.keys(plan.overrides).length > 0;

  return (
    <fieldset className="ap" disabled={disabled}>
      <div className="ap-presets">
        <span>Suggest an army</span>
        <button
          type="button"
          onClick={() => useSuggestion('ELITE')}
          title="Few professional soldiers, well fed and well paid."
        >
          Elite
        </button>
        <button
          type="button"
          onClick={() => useSuggestion('BALANCED')}
          title="The strongest army this realm can truly pay and feed."
        >
          Best affordable
        </button>
        <button
          type="button"
          onClick={() => useSuggestion('MASS')}
          title="Every man who can carry a spear, whatever it costs."
        >
          Mass levy
        </button>
      </div>

      <Slider
        label="Soldiers"
        value={plan.soldiers}
        display={`${plan.soldiers}k of ${Math.round(economy.manpower)}k men`}
        min={1}
        max={Math.max(1, Math.round(economy.manpower))}
        onChange={(soldiers) => set({ soldiers })}
      />
      <Slider
        label="Cannons"
        value={Math.min(plan.cannons, Math.floor(economy.cannons))}
        display={`${a.cannons} of ${Math.floor(economy.cannons)}`}
        max={Math.floor(economy.cannons)}
        onChange={(cannons) => set({ cannons })}
      />

      {mode === 'BATTLE' ? (
        <>
          <div className="ap-mix" aria-label="Army composition">
            {mix.map((entry) => (
              <div
                key={entry.kind}
                className={`ap-mix-${entry.kind.toLowerCase()}`}
                style={{ flexGrow: entry.share }}
                hidden={entry.share <= 0}
              >
                <TroopIcon kind={entry.kind} />
                <span>
                  <b>{((a.arriving * entry.share) / 100).toFixed(1)}k</b>
                  {entry.label}
                </span>
              </div>
            ))}
          </div>
          <div className="ap-pair">
            <Slider
              label="Cavalry"
              value={plan.cavalry}
              display={`${plan.cavalry}%`}
              max={40}
              onChange={(cavalry) => set({ cavalry })}
            />
            <Slider
              label="Archers"
              value={plan.archers}
              display={`${plan.archers}%`}
              max={40}
              onChange={(archers) => set({ archers })}
            />
          </div>
        </>
      ) : (
        <Slider
          label="Food for the siege"
          value={Math.round(plan.fieldDays / 7)}
          display={`${Math.round(plan.fieldDays / 7)} weeks`}
          min={2}
          max={36}
          onChange={(weeks) => set({ fieldDays: weeks * 7 })}
        />
      )}

      <Choice
        label="March"
        value={plan.pace}
        onChange={(pace) => set({ pace })}
        options={[
          {
            value: 'CAREFUL',
            label: 'Careful',
            hint: 'Slow, but the men arrive fresh. Costs more food and pay.',
          },
          {
            value: 'STEADY',
            label: 'Steady',
            hint: 'The normal pace of an army on the road.',
          },
          {
            value: 'FORCED',
            label: 'Forced',
            hint: 'Fast and cheap, but it exhausts and scatters the men.',
          },
        ]}
      />
      <Choice
        label="Rations"
        value={plan.rations}
        onChange={(rations) => set({ rations })}
        options={[
          {
            value: 'HALF',
            label: 'Half',
            hint: 'Saves the granaries. Hungry men sicken, tire and desert.',
          },
          {
            value: 'FULL',
            label: 'Full',
            hint: 'A full ration for every man, every day.',
          },
          {
            value: 'GENEROUS',
            label: 'Generous',
            hint: 'Meat and wine: 30% more food, and stronger men.',
          },
        ]}
      />
      <Choice
        label="Pay"
        value={plan.pay}
        onChange={(pay) => set({ pay })}
        options={[
          {
            value: 'NONE',
            label: 'None',
            hint: 'Free, but unpaid men lose heart and slip away.',
          },
          { value: 'HALF', label: 'Half', hint: 'Half now, half promised.' },
          { value: 'FULL', label: 'Full', hint: 'The agreed wage.' },
          {
            value: 'BONUS',
            label: 'Bonus',
            hint: 'Half as much again: men fight harder for a rich king.',
          },
        ]}
      />
      <Slider
        label="Rest before the fight"
        value={plan.restDays}
        display={plan.restDays === 1 ? '1 day' : `${plan.restDays} days`}
        max={14}
        onChange={(restDays) => set({ restDays })}
      />

      <div className="ap-road">
        <b>{Math.round(distanceKm)} km</b>
        <span>
          {distanceKm < 1
            ? 'The army fights at home.'
            : `${Math.ceil(a.marchDays)} days on the road at ${Math.round(a.kmPerDay)} km a day. ${a.arriving.toFixed(1)}k of ${Math.round(a.soldiers)}k men arrive.`}
        </span>
      </div>
      <Ledger
        label="Gold"
        need={a.goldCost}
        have={economy.treasury}
        detail={`Arms ${a.gold.arms}, guns ${a.gold.guns}, pay ${a.gold.pay}`}
      />
      <Ledger
        label="Food"
        need={a.foodNeed}
        have={economy.food}
        detail={`${Math.round(a.campaignDays)} days there and back; ${Math.round(a.foragedShare * 100)}% foraged, ${Math.round(a.roadLossShare * 100)}% lost by the wagons`}
      />

      <div className="ap-stats">
        <div className="ap-condition">
          <span>Army condition</span>
          <strong className={`ap-${tone(a.condition)}`}>{a.condition}</strong>
          {manual ? (
            <button type="button" onClick={() => set({ overrides: {} })}>
              Use calculated stats
            </button>
          ) : (
            <em>
              {calculatedOnly
                ? 'Statistiques calculées selon les ressources.'
                : 'Calculated. Drag a stat to set it yourself.'}
            </em>
          )}
        </div>
        {ARMY_STAT_KEYS.map((key) => {
          const overridden = plan.overrides[key] !== undefined;
          return (
            <div
              key={key}
              className={`ap-stat ap-${tone(a.stats[key])} ${overridden ? 'manual' : ''}`}
              title={STAT_INFO[key].effect}
            >
              <span>{STAT_INFO[key].label}</span>
              <div className="ap-stat-bar">
                <i style={{ width: `${a.stats[key]}%` }} />
                {overridden ? (
                  <u style={{ left: `${a.calculated[key]}%` }} />
                ) : null}
                <input
                  type="range"
                  min={1}
                  max={100}
                  disabled={calculatedOnly}
                  value={a.stats[key]}
                  aria-label={`${STAT_INFO[key].label} (set by hand)`}
                  onChange={(event) =>
                    set({
                      overrides: {
                        ...plan.overrides,
                        [key]: Number(event.currentTarget.value),
                      },
                    })
                  }
                />
              </div>
              <b>{a.stats[key]}</b>
              <small>
                {overridden
                  ? `Set by hand (calculated ${a.calculated[key]}).`
                  : a.reasons[key]}
              </small>
            </div>
          );
        })}
      </div>

      {a.warnings.length > 0 ? (
        <ul className="war-warnings">
          {a.warnings.map((warning) => (
            <li key={warning.text} className={`war-warning-${warning.level}`}>
              {warning.text}
            </li>
          ))}
        </ul>
      ) : null}
    </fieldset>
  );
}
