import { useEffect, useState } from 'react';
import {
  DEFAULT_ECONOMY,
  type Empire,
  type EmpireEconomy,
  type EmpireEconomyState,
} from '@empire/domain';

interface EmpireWarPanelProps {
  empire: Empire;
  economy: EmpireEconomyState;
  year: number;
  allies: readonly Empire[];
  /** Active empires this one could ally with. */
  candidates: readonly Empire[];
  canEdit: boolean;
  busy: boolean;
  error: string | null;
  onSaveEconomy: (economy: EmpireEconomy) => void;
  onFormAlliance: (otherEmpireId: string) => void;
  onDissolveAlliance: (otherEmpireId: string) => void;
  onOpenWarRoom: () => void;
}

const FIELDS: {
  key: keyof EmpireEconomy;
  label: string;
  hint: string;
  step: number;
  max?: number;
}[] = [
  { key: 'treasury', label: 'Treasury', hint: 'gold in the vaults', step: 100 },
  { key: 'income', label: 'Income', hint: 'gold per year', step: 50 },
  {
    key: 'food',
    label: 'Granaries',
    hint: 'thousand-soldier-months of rations',
    step: 50,
  },
  {
    key: 'harvest',
    label: 'Harvest',
    hint: 'rations gained per year',
    step: 25,
  },
  {
    key: 'manpower',
    label: 'Manpower',
    hint: 'thousands who could be levied',
    step: 5,
  },
  {
    key: 'readiness',
    label: 'War readiness',
    hint: 'health, training and spirit of the warriors (0-100)',
    step: 1,
    max: 100,
  },
  { key: 'cannons', label: 'Cannons', hint: 'guns in the arsenal', step: 1 },
];

function toDraft(economy: EmpireEconomy): Record<keyof EmpireEconomy, string> {
  return Object.fromEntries(
    FIELDS.map(({ key }) => [key, String(Math.round(economy[key]))]),
  ) as Record<keyof EmpireEconomy, string>;
}

export function EmpireWarPanel({
  empire,
  economy,
  year,
  allies,
  candidates,
  canEdit,
  busy,
  error,
  onSaveEconomy,
  onFormAlliance,
  onDissolveAlliance,
  onOpenWarRoom,
}: EmpireWarPanelProps) {
  const [draft, setDraft] = useState(() => toDraft(economy));
  const [allyChoice, setAllyChoice] = useState('');
  const signature = JSON.stringify(
    FIELDS.map(({ key }) => Math.round(economy[key])),
  );

  useEffect(() => {
    setDraft(toDraft(economy));
  }, [empire.id, signature]);

  const parsed = FIELDS.map(({ key, max }) => {
    const value = Number(draft[key]);
    const valid =
      draft[key].trim() !== '' &&
      Number.isFinite(value) &&
      value >= 0 &&
      (max === undefined || value <= max);
    return { key, value, valid };
  });
  const allValid = parsed.every((entry) => entry.valid);

  const save = (): void => {
    if (!allValid) return;
    const values = { ...DEFAULT_ECONOMY };
    for (const entry of parsed) values[entry.key] = entry.value;
    onSaveEconomy(values);
  };

  return (
    <>
      <div className="panel-divider" />
      <div className="local-action war-panel">
        <div className="panel-kicker">ECONOMY &amp; WAR / {year} AD</div>
        {!economy.configured ? (
          <p className="muted-copy">
            This empire&rsquo;s economy has not been set; these are placeholder
            values. Set them to decide how well it can wage war.
          </p>
        ) : (
          <p className="muted-copy">
            Income and harvest are added each year. Campaigns spend gold and
            rations and cost lives.
          </p>
        )}
        <div className="war-grid">
          {FIELDS.map(({ key, label, hint, step, max }) => (
            <label key={key} className="war-field" title={hint}>
              <span>{label}</span>
              <input
                type="number"
                min={0}
                max={max}
                step={step}
                value={draft[key]}
                disabled={!canEdit || busy}
                aria-invalid={!parsed.find((entry) => entry.key === key)?.valid}
                onChange={(event) =>
                  setDraft({ ...draft, [key]: event.currentTarget.value })
                }
              />
              <small>{hint}</small>
            </label>
          ))}
        </div>
        <button
          className="button-primary"
          disabled={!canEdit || busy || !allValid}
          onClick={save}
        >
          {busy ? 'Recording…' : `Set economy for ${year} AD`}
        </button>

        <div className="panel-kicker war-subhead">ALLIANCES</div>
        {allies.length === 0 ? (
          <p className="muted-copy">No allies in {year} AD.</p>
        ) : (
          <ul className="ally-list">
            {allies.map((ally) => (
              <li key={ally.id}>
                <span
                  className="empire-swatch"
                  style={{ backgroundColor: ally.color }}
                />
                <span>{ally.name}</span>
                <button
                  className="button-secondary"
                  disabled={!canEdit || busy}
                  onClick={() => onDissolveAlliance(ally.id)}
                >
                  End
                </button>
              </li>
            ))}
          </ul>
        )}
        {candidates.length > 0 ? (
          <div className="ally-form">
            <select
              aria-label="Empire to ally with"
              value={allyChoice}
              disabled={!canEdit || busy}
              onChange={(event) => setAllyChoice(event.currentTarget.value)}
            >
              <option value="">Ally with…</option>
              {candidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </option>
              ))}
            </select>
            <button
              className="button-secondary"
              disabled={!canEdit || busy || !allyChoice}
              onClick={() => {
                onFormAlliance(allyChoice);
                setAllyChoice('');
              }}
            >
              Form alliance
            </button>
          </div>
        ) : null}

        {error ? (
          <p className="muted-copy map-hint-error" role="alert">
            {error}
          </p>
        ) : null}

        <button className="button-primary" onClick={onOpenWarRoom}>
          Open the war room
        </button>
      </div>
    </>
  );
}
