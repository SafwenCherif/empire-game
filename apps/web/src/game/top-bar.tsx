import {
  castlesOf,
  dateOf,
  militaryOf,
  MONTH_NAMES,
  populationOf,
  powerOf,
  provincesOf,
  satisfactionOf,
} from '@empire/domain';
import { isHeld, ui, useGame, useStore, type PanelId } from './store.js';
import {
  Modal,
  count,
  Icon,
  plural,
  signed,
  Swatch,
  type IconName,
} from './ui.js';

const TABS: { id: PanelId; label: string }[] = [
  { id: 'OVERVIEW', label: 'Empire' },
  { id: 'ECONOMY', label: 'Economy' },
  { id: 'MILITARY', label: 'Military' },
  { id: 'TERRITORIES', label: 'Territories' },
  { id: 'CASTLES', label: 'Castles' },
  { id: 'DIPLOMACY', label: 'Diplomacy' },
  { id: 'WARS', label: 'Wars' },
  { id: 'RANKINGS', label: 'Rankings' },
  { id: 'HISTORY', label: 'History' },
];

const SPEEDS = [
  { id: 'PAUSED', sign: '❚❚', label: 'Pause (Space)' },
  { id: 'NORMAL', sign: '▶', label: 'Normal speed (1)' },
  { id: 'FAST', sign: '▶▶', label: 'Fast (2)' },
  { id: 'VERY_FAST', sign: '▶▶▶', label: 'Very fast (3)' },
] as const;

function Stat({
  icon,
  label,
  value,
  note,
  tone,
  panel,
  hint,
}: {
  icon: IconName;
  label: string;
  value: string;
  note?: string;
  tone?: 'good' | 'bad';
  panel: PanelId;
  hint: string;
}) {
  return (
    <button
      className="g-stat"
      title={hint}
      onClick={() => {
        ui.dialog(null);
        ui.openPanel(panel);
      }}
    >
      <Icon name={icon} />
      <span>{label}</span>
      <b className={tone ? `g-${tone}` : undefined}>{value}</b>
      {note ? (
        <small className={tone ? `g-${tone}` : undefined}>{note}</small>
      ) : null}
    </button>
  );
}

export function TopBar() {
  const game = useGame();
  const store = useStore();
  const realm = game.realms[game.playerId]!;
  const force = militaryOf(game, realm.id);

  const ledger = realm.ledger;
  const wars = Object.values(game.wars).filter(
    (war) =>
      war.endDay === null &&
      (war.attackerId === realm.id || war.defenderId === realm.id),
  ).length;
  const date = dateOf(game.day);
  const held = isHeld(store);
  return (
    <header className="g-top">
      <div className="g-top-main">
        <button
          className="g-title"
          title="Menu: save, load, options"
          onClick={() => ui.dialog({ kind: 'MENU' })}
        >
          <Swatch color={realm.color} />
          <strong>{realm.name}</strong>
          <small>Menu</small>
        </button>
        <div className="g-stats">
          <Stat
            icon="gold"
            label="Treasury"
            value={count(realm.store.gold)}
            {...(ledger ? { note: `${signed(ledger.balance)} a month` } : {})}
            {...(ledger && ledger.balance < 0 ? { tone: 'bad' as const } : {})}
            panel="ECONOMY"
            hint="Gold in the central treasury, and what the last month added or cost."
          />

          <Stat
            icon="soldiers"
            label="Soldiers"
            value={count(force.total)}

            panel="MILITARY"
            hint="All soldiers. Open Military for the distribution."
          />

          <Stat
            icon="food"
            label="Food"
            value={count(realm.store.food)}
            {...(ledger
              ? { note: `${signed(ledger.foodChange)} a month` }
              : {})}
            {...(realm.store.food < 1 ? { tone: 'bad' as const } : {})}
            panel="ECONOMY"
            hint="Food in the central granaries."
          />
        </div>
        <div className="g-tools">
          <button
            aria-haspopup="dialog"
            onClick={() => ui.dialog({ kind: 'SEARCH' })}
          >
            Search /
          </button>
          <button
            aria-haspopup="dialog"
            onClick={() => ui.dialog({ kind: 'STATS' })}
          >
            Indicators
          </button>
        </div>
        <div className="g-clock">
          <time title={`Day ${date.day}`}>
            <b>
              {MONTH_NAMES[date.month]} {date.year}
            </b>
            <span style={{ width: `${(date.day / 30) * 100}%` }} />
          </time>
          <div role="group" aria-label="Speed of time">
            {SPEEDS.map((speed) => (
              <button
                key={speed.id}
                title={speed.label}
                aria-label={speed.label}
                aria-pressed={
                  store.speed === speed.id ||
                  (speed.id === 'VERY_FAST' && store.speed === 'SKIP')
                }
                onClick={() => ui.speed(speed.id)}
              >
                {speed.sign}
              </button>
            ))}
            <button
              title="Skip to the end of the month, or until something needs you (M)"
              onClick={() => ui.speed('SKIP')}
            >
              +1 month
            </button>
          </div>
          {held && store.speed !== 'PAUSED' ? (
            <small>Waiting for your answer</small>
          ) : null}
        </div>
      </div>
      <nav className="g-tabs" aria-label="Management">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            aria-pressed={store.panel === tab.id}
            onClick={() => ui.panel(tab.id)}
          >
            {tab.label}
            {tab.id === 'WARS' && wars > 0 ? <i>{wars}</i> : null}
          </button>
        ))}
        <button
          className="g-help-tab"
          onClick={() => ui.dialog({ kind: 'HELP' })}
        >
          How to play
        </button>
      </nav>
    </header>
  );
}

export function Indicators() {
  const game = useGame();
  const realm = game.realms[game.playerId]!;
  const ledger = realm.ledger;
  const mood = satisfactionOf(game, realm.id);
  const force = militaryOf(game, realm.id);
  return (
    <Modal title="Empire indicators" onClose={() => ui.dialog(null)}>
      <div className="g-indicators">
        <Stat
          icon="people"
          label="Population"
          value={count(populationOf(game, realm.id))}
          note={`${plural(provincesOf(game, realm.id).length, 'city', 'cities')}, ${plural(castlesOf(game, realm.id).length, 'castle')}`}
          panel="TERRITORIES"
          hint="Civilians in all of your territories."
        />
        <Stat
          icon="cannons"
          label="Cannons"
          value={count(force.cannons)}
          note={`${count(realm.store.powder)} powder`}
          panel="MILITARY"
          hint="All cannons of the empire, and gunpowder in the arsenal."
        />
        <Stat
          icon="mood"
          label="Satisfaction"
          value={`${Math.round(mood)}%`}
          {...(ledger
            ? {
                note:
                  Math.abs(ledger.satisfactionChange) < 0.05
                    ? 'steady'
                    : `${ledger.satisfactionChange > 0 ? 'rising' : 'falling'}`,
              }
            : {})}
          {...(mood < 45 ? { tone: 'bad' as const } : {})}
          panel="ECONOMY"
          hint="How content your people are. It drives taxes, recruits and growth."
        />
        <Stat
          icon="power"
          label="Power"
          value={count(powerOf(game, realm.id).total)}
          panel="RANKINGS"
          hint="Military and economic power together."
        />
      </div>
    </Modal>
  );
}
