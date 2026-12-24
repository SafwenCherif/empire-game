import { cue } from './audio.js';
import { useMemo, useState } from 'react';
import {
  activeWarsOf,
  aidOffer,
  alliesOfRealm,
  areAlliedRealms,
  armiesOf,
  armsLimit,
  armyCannons,
  armySoldiers,
  breakAlliance,
  buy,
  canAttack,
  castlesOf,
  declareWar,
  envoyCost,
  formatDate,
  giftEffect,
  haltArmy,
  hostileCastles,
  judgeArmy,
  livingRealms,
  militaryOf,
  onTheRoad,
  pauseLeft,
  PEACE_TEXT,
  planMonth,
  populationOf,
  postKey,
  postsOf,
  powerOf,
  proposePeace,
  provincesOf,
  purchaseLimit,
  purchasePrice,
  rankRealms,
  reachableProvinces,
  relationLabel,
  relationOf,
  requestAlliance,
  requestSupport,
  satisfactionOf,
  lastReport,
  sendEnvoy,
  sendGift,
  sendHome,
  setBudget,
  setFocus,
  setTaxes,
  shiftBudget,
  supportOffer,
  tributeOf,
  wantedGarrison,
  warBetween,
  wealthOf,
  WORLD_RULES,
  type Budget,
  type GameState,
  type LogTone,
  type MilitaryFocus,
  type MonthLedger,
  type PeaceTerms,
  type Purchase,
  type Realm,
  type War,
} from '@empire/domain';
import { CouncilDetails } from './council.js';
import { ArmyLine, RealmLink } from './inspector.js';
import { missionText } from './map-tip.js';
import { act, ui, useGame, useStore, type PanelId } from './store.js';
import {
  Choice,
  count,
  Figure,
  Icon,
  Meter,
  Order,
  percent,
  Row,
  signed,
  Slider,
  Swatch,
} from './ui.js';

const TITLES: Record<PanelId, string> = {
  COUNCIL: 'Your council',
  OVERVIEW: 'Your empire',
  ECONOMY: 'Economy and budget',
  MILITARY: 'Military',
  TERRITORIES: 'Cities and territories',
  CASTLES: 'Castles',
  DIPLOMACY: 'Diplomacy',
  WARS: 'Wars',
  RANKINGS: 'World rankings',
  HISTORY: 'News and history',
};

export function Panel() {
  const { panel } = useStore();
  if (!panel) return null;
  const Body = {
    COUNCIL: CouncilDetails,
    OVERVIEW: Overview,
    ECONOMY: Economy,
    MILITARY: Military,
    TERRITORIES: Territories,
    CASTLES: Castles,
    DIPLOMACY: Diplomacy,
    WARS: Wars,
    RANKINGS: Rankings,
    HISTORY: History,
  }[panel];
  return (
    <aside key={panel} className="g-panel" aria-label={TITLES[panel]}>
      <header>
        <h2>{TITLES[panel]}</h2>
        <button
          className="g-close"
          aria-label="Close"
          onClick={() => ui.panel(panel)}
        >
          ×
        </button>
      </header>
      <div className="g-panel-body">
        <Body />
      </div>
    </aside>
  );
}

const useMe = (): { game: GameState; me: Realm } => {
  const game = useGame();
  return { game, me: game.realms[game.playerId]! };
};

// ---------------------------------------------------------------- overview

function Overview() {
  const { game, me } = useMe();
  const lands = provincesOf(game, me.id);
  const force = militaryOf(game, me.id);
  const power = powerOf(game, me.id);
  const ranking = rankRealms(game);
  const rank = ranking.find((entry) => entry.realm.id === me.id)?.rank ?? 0;
  const ledger = me.ledger ?? planMonth(game, me).ledger;
  const { central, local } = wealthOf(game, me.id);
  const mood = satisfactionOf(game, me.id);
  const away = force.deployed + force.lent;
  return (
    <>
      <div className="g-figures">
        <Figure
          icon="power"
          label="Rank in the world"
          value={`${rank} of ${ranking.length}`}
          note={`Power ${count(power.total)}`}
        />
        <Figure
          icon="soldiers"
          label="Military power"
          value={count(power.military)}
        />
        <Figure
          icon="income"
          label="Economic power"
          value={count(power.economic)}
        />
      </div>
      <section>
        <h3>Land</h3>
        <Row label="Capital">
          {me.capitalId ? game.provinces[me.capitalId]!.name : 'lost'}
        </Row>
        <Row label="Territories and cities">{lands.length}</Row>
        <Row label="Castles">{castlesOf(game, me.id).length}</Row>
        <Row label="Ports">{lands.filter((entry) => entry.port).length}</Row>
        <Row label="Population">{count(populationOf(game, me.id))}</Row>
        <Row label="Satisfaction">{percent(mood)}</Row>
        <Meter value={mood} tone="auto" />
      </section>
      <section>
        <h3>Money</h3>
        <Row label="Treasury">{count(central.gold)} gold</Row>
        <Row
          label="Local reserves"
          hint="Kept in cities and castles. They are lost with the place."
        >
          {count(local.gold)} gold
        </Row>
        <Row label="Income a month">{count(ledger.income.total)}</Row>
        <Row label="Expenses a month">{count(ledger.spent.total)}</Row>
        <Row label="Balance" tone={ledger.balance >= 0 ? 'good' : 'bad'}>
          {signed(ledger.balance)}
        </Row>
      </section>
      <section>
        <h3>Where your soldiers are</h3>
        <Pools />
        {away > 0 ? null : (
          <p className="g-dim">No army is in the field at the moment.</p>
        )}
      </section>
      <section>
        <h3>Allies</h3>
        {alliesOfRealm(game, me.id).length === 0 ? (
          <p className="g-dim">
            None yet. Friendship above {WORLD_RULES.allianceThreshold} lets you
            ask for an alliance.
          </p>
        ) : (
          alliesOfRealm(game, me.id).map((ally) => (
            <p key={ally.id}>
              <RealmLink id={ally.id} />
            </p>
          ))
        )}
      </section>
    </>
  );
}

function Pools({ total = true }: { total?: boolean }) {
  const { game, me } = useMe();
  const force = militaryOf(game, me.id);
  const pools = [
    { label: 'Reserve in the capital', value: force.reserve, tone: 'mint' },
    { label: 'Field armies', value: force.deployed, tone: 'gold' },
    { label: 'Lent to allies', value: force.lent, tone: 'blue' },
    { label: 'City garrisons', value: force.cityGarrisons, tone: 'cream' },
    { label: 'Castle garrisons', value: force.castleGarrisons, tone: 'red' },
  ] as const;
  return (
    <div className="g-pools">
      <div className="g-pool-bar" aria-hidden="true">
        {pools.map((pool) =>
          pool.value > 0 ? (
            <i
              key={pool.label}
              className={`g-fill-${pool.tone}`}
              style={{ flexGrow: pool.value }}
            />
          ) : null,
        )}
      </div>
      {pools.map((pool) => (
        <Row
          key={pool.label}
          label={
            <>
              <i className={`g-dot g-fill-${pool.tone}`} /> {pool.label}
            </>
          }
        >
          {count(pool.value)}
        </Row>
      ))}
      {total ? (
        <div className="g-total">
          <Row label="All soldiers">{count(force.total)}</Row>
        </div>
      ) : null}
    </div>
  );
}

// ----------------------------------------------------------------- economy

const BUDGETS: { label: string; hint: string; budget: Budget }[] = [
  {
    label: 'Balanced',
    hint: 'Steady growth of army, people and treasury',
    budget: { military: 40, social: 30, savings: 30 },
  },
  {
    label: 'Aggressive expansion',
    hint: 'Many recruits, unhappy people, thin savings',
    budget: { military: 70, social: 15, savings: 15 },
  },
  {
    label: 'Economic recovery',
    hint: 'Content people and a growing treasury, few recruits',
    budget: { military: 20, social: 40, savings: 40 },
  },
];

const SHARES = {
  military: 'Military and war preparation',
  social: 'Social and civilian spending',
  savings: 'Treasury savings',
} as const;

const FOCUS = {
  recruits: 'Soldiers',
  cannons: 'Cannons',
  equipment: 'Arms and armour',
  food: 'Food',
  powder: 'Gunpowder',
} as const;

const moodText = (change: number): string =>
  Math.abs(change) < 0.05
    ? 'stays as it is'
    : `${change > 0 ? 'rises' : 'falls'} by ${Math.abs(change).toFixed(1)} a month`;

function Economy() {
  const { game, me } = useMe();
  const { version } = useStore();
  // The forecast is the month itself, worked out in advance.
  const { ledger } = useMemo(() => planMonth(game, me), [game, me, version]);
  const { income, allocated, spent } = ledger;
  const military =
    spent.upkeep +
    spent.war +
    spent.recruits +
    spent.cannons +
    spent.equipment +
    spent.food +
    spent.powder;
  const current = BUDGETS.find(
    (entry) =>
      entry.budget.military === me.budget.military &&
      entry.budget.social === me.budget.social,
  )?.label;
  return (
    <>
      <section>
        <h3>Forecast for this month</h3>
        <div className="g-figures">
          <Figure
            icon="income"
            label="Income"
            value={count(income.total)}
            note="gold"
          />
          <Figure
            icon="gold"
            label="Balance"
            value={signed(ledger.balance)}
            tone={ledger.balance >= 0 ? 'good' : 'bad'}
            note={`Treasury ${count(ledger.treasury)}`}
          />
          <Figure
            icon="soldiers"
            label="Recruits"
            value={`+${count(ledger.recruits)}`}
          />
          <Figure
            icon="cannons"
            label="Cannons"
            value={`+${ledger.cannons.toFixed(1)}`}
          />
          <Figure
            icon="food"
            label="Food"
            value={signed(ledger.foodChange)}
            tone={ledger.foodChange >= 0 ? 'good' : 'bad'}
          />
          <Figure
            icon="mood"
            label="Satisfaction"
            value={percent(ledger.satisfaction)}
            note={moodText(ledger.satisfactionChange)}
          />
        </div>
        {ledger.notes.map((note) => (
          <p key={note} className="g-warning">
            {note}
          </p>
        ))}
      </section>

      <section>
        <h3>Budget</h3>
        <div className="g-presets">
          {BUDGETS.map((entry) => (
            <button
              key={entry.label}
              title={entry.hint}
              aria-pressed={current === entry.label}
              onClick={() =>
                act((state) =>
                  setBudget(state.realms[state.playerId]!, entry.budget),
                )
              }
            >
              <strong>{entry.label}</strong>
              <small>{entry.hint}</small>
            </button>
          ))}
        </div>
        {(Object.keys(SHARES) as (keyof Budget)[]).map((key) => (
          <Slider
            key={key}
            label={SHARES[key]}
            value={me.budget[key]}
            max={100}
            display={`${me.budget[key]}% (${count(allocated[key])})`}
            onChange={(value) =>
              act((state) => {
                const realm = state.realms[state.playerId]!;
                return setBudget(realm, shiftBudget(realm.budget, key, value));
              })
            }
          />
        ))}
        <p className="g-dim">
          The shares always add up to 100%. Moving one makes room in the others.
        </p>
        <ArmyOutlook />
      </section>

      <section>
        <h3>Where the money goes</h3>
        <table className="g-table">
          <thead>
            <tr>
              <th />
              <th>Allocated</th>
              <th>Spent</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Military</th>
              <td>{count(allocated.military)}</td>
              <td>{count(military)}</td>
            </tr>
            <tr className="g-sub">
              <th scope="row">Pay and upkeep</th>
              <td />
              <td>{count(spent.upkeep)}</td>
            </tr>
            <tr className="g-sub">
              <th scope="row">Armies at war</th>
              <td />
              <td>{count(spent.war)}</td>
            </tr>
            <tr className="g-sub">
              <th scope="row">Recruits</th>
              <td />
              <td>{count(spent.recruits)}</td>
            </tr>
            <tr className="g-sub">
              <th scope="row">Cannons</th>
              <td />
              <td>{count(spent.cannons)}</td>
            </tr>
            <tr className="g-sub">
              <th scope="row">Arms, food and powder</th>
              <td />
              <td>{count(spent.equipment + spent.food + spent.powder)}</td>
            </tr>
            <tr>
              <th scope="row">Social</th>
              <td>{count(allocated.social)}</td>
              <td>{count(spent.social)}</td>
            </tr>
            <tr>
              <th scope="row">Savings</th>
              <td>{count(allocated.savings)}</td>
              <td>{count(spent.local)}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td>{count(income.total)}</td>
              <td>{count(spent.total)}</td>
            </tr>
          </tfoot>
        </table>
        <p className="g-dim">
          Upkeep is paid first, out of the military share. Military money that
          is not needed goes back to the treasury. A part of the savings stays
          in your cities and castles as local reserves.
        </p>
      </section>

      <section>
        <h3>Taxes</h3>
        <Slider
          label="Citizens"
          value={me.taxes.citizens}
          max={WORLD_RULES.maxTax}
          display={`${me.taxes.citizens}% (${count(income.citizens)})`}
          note="The largest income. Above 20% people grow unhappy quickly."
          onChange={(citizens) =>
            act((state) => {
              const realm = state.realms[state.playerId]!;
              return setTaxes(realm, { ...realm.taxes, citizens });
            })
          }
        />
        <Slider
          label="Markets"
          value={me.taxes.market}
          max={WORLD_RULES.maxTax}
          display={`${me.taxes.market}% (${count(income.market)})`}
          note="Above 18% trade slowly moves elsewhere."
          onChange={(market) =>
            act((state) => {
              const realm = state.realms[state.playerId]!;
              return setTaxes(realm, { ...realm.taxes, market });
            })
          }
        />
        <Slider
          label="Ports"
          value={me.taxes.port}
          max={WORLD_RULES.maxTax}
          display={`${me.taxes.port}% (${count(income.port)})`}
          note="Above 15% ships choose other harbours."
          onChange={(port) =>
            act((state) => {
              const realm = state.realms[state.playerId]!;
              return setTaxes(realm, { ...realm.taxes, port });
            })
          }
        />
        <Row
          label="Crown lands, mines and workshops"
          hint="Not taxed: this income always comes in."
        >
          {count(income.production)}
        </Row>
        <p className="g-dim">
          A single city can have taxes of its own: select it on the map.
        </p>
      </section>

      <section>
        <h3>What the military share buys</h3>
        {(Object.keys(FOCUS) as (keyof MilitaryFocus)[]).map((key) => (
          <Slider
            key={key}
            label={FOCUS[key]}
            value={me.focus[key]}
            max={100}
            display={me.focus[key]}
            onChange={(value) =>
              act((state) => {
                const realm = state.realms[state.playerId]!;
                return setFocus(realm, { ...realm.focus, [key]: value });
              })
            }
          />
        ))}
        <p className="g-dim">
          These are weights: twice the number gets twice the money.
        </p>
      </section>

      <section>
        <h3>Food</h3>
        <Row label="In the granaries">{count(me.store.food)}</Row>
        <Row label="Harvest">+{count(ledger.foodHarvest)}</Row>
        <Row label="Bought">+{count(ledger.foodBought)}</Row>
        <Row label="Eaten by soldiers at home">−{count(ledger.foodEaten)}</Row>
        <Row label="Spoiled">−{count(ledger.foodSpoiled)}</Row>
      </section>
    </>
  );
}

/** What the present policy gives the army, and what a change would do. */
function ArmyOutlook() {
  const { game, me } = useMe();
  const { version } = useStore();
  const rows = useMemo(() => {
    const now = planMonth(game, me).ledger;
    const clampTax = (value: number): number =>
      Math.max(0, Math.min(WORLD_RULES.maxTax, value));
    const option = (label: string, ledger: MonthLedger) => ({ label, ledger });
    const list = [option('Now', now)];
    if (me.budget.military <= 90) {
      list.push(
        option(
          'Military share 10 points higher',
          planMonth(game, me, {
            budget: shiftBudget(me.budget, 'military', me.budget.military + 10),
          }).ledger,
        ),
      );
    }
    if (me.budget.military >= 10) {
      list.push(
        option(
          'Military share 10 points lower',
          planMonth(game, me, {
            budget: shiftBudget(me.budget, 'military', me.budget.military - 10),
          }).ledger,
        ),
      );
    }
    list.push(
      option(
        'Citizen tax 5 points higher',
        planMonth(game, me, {
          taxes: {
            ...me.taxes,
            citizens: clampTax(me.taxes.citizens + 5),
          },
        }).ledger,
      ),
    );
    return list;
  }, [game, me, version]);
  return (
    <>
      <h4>What the army gets each month</h4>
      <table className="g-table">
        <thead>
          <tr>
            <th />
            <th>Soldiers</th>
            <th>Cannons</th>
            <th>Powder</th>
            <th>Treasury</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, ledger }) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>+{count(ledger.recruits)}</td>
              <td>+{ledger.cannons.toFixed(1)}</td>
              <td>+{count(ledger.powder)}</td>
              <td className={ledger.balance < 0 ? 'g-bad' : undefined}>
                {signed(ledger.balance)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="g-dim">
        It is the gold that counts, not the share: a richer empire arms more men
        with the same percentage. Mines and workshops decide how many cannons
        can be cast, and the population how many men enlist.
      </p>
    </>
  );
}

// ---------------------------------------------------------------- military

const GOODS: { kind: Purchase; label: string; step: number }[] = [
  { kind: 'soldiers', label: 'Soldiers', step: 50 },
  { kind: 'cannons', label: 'Cannons', step: 1 },
  { kind: 'food', label: 'Food', step: 500 },
  { kind: 'powder', label: 'Gunpowder', step: 100 },
  { kind: 'equipment', label: 'Sets of arms', step: 100 },
];

function Military() {
  const { game, me } = useMe();
  const force = militaryOf(game, me.id);
  const limit = armsLimit(game, me);
  const field = [
    ...armiesOf(game, me.id).filter((army) => army.role !== 'COLUMN'),
    ...Object.values(game.armies).filter(
      (army) =>
        army.realmId !== me.id &&
        army.contingents.some((part) => part.realmId === me.id),
    ),
  ].sort(
    (a, b) =>
      Number(b.role === 'MAIN') - Number(a.role === 'MAIN') ||
      armySoldiers(b) - armySoldiers(a),
  );
  const columns = onTheRoad(game, me.id).filter(
    (army) => army.role === 'COLUMN',
  );
  const places = postsOf(game, me.id).filter(
    (info) => info.post.kind === 'CITY' || info.post.kind === 'CASTLE',
  );
  const home = me.capitalId ?? provincesOf(game, me.id)[0]?.id;
  return (
    <>
      <section>
        <h3>All forces of the empire</h3>
        <div className="g-figures g-two">
          <Figure
            icon="soldiers"
            label="Soldiers"
            value={count(force.total)}
            note={`of ${count(limit)} the empire can support`}
          />
          <Figure
            icon="cannons"
            label="Cannons"
            value={count(force.cannons)}
            note={`training ${Math.round(me.training)} of 100`}
          />
        </div>
        <Pools total={false} />
        {home ? (
          <Order
            main
            note="Call men and cannons from any army, city or castle to one place."
            onClick={() =>
              ui.dialog({
                kind: 'MOBILISE',
                goal: field[0]
                  ? { kind: 'ARMY', id: field[0].id }
                  : { kind: 'MUSTER', provinceId: home },
              })
            }
          >
            Gather forces
          </Order>
        ) : null}
        <div className="g-pair">
          <Order
            blocked={home ? null : 'You hold no city to gather in.'}
            onClick={() =>
              ui.dialog({
                kind: 'MOBILISE',
                goal: { kind: 'MUSTER', provinceId: home! },
                from: me.capitalId ? [{ kind: 'CAPITAL' }] : [],
              })
            }
          >
            Form a new army
          </Order>
          <Order onClick={() => ui.dialog({ kind: 'GARRISONS' })}>
            Spread garrisons
          </Order>
        </div>
      </section>

      <section>
        <h3>Field armies</h3>
        {field.length === 0 ? (
          <p className="g-dim">
            None. All of your soldiers are in the capital, cities and castles.
          </p>
        ) : null}
        {field.map((army) => (
          <ArmyCard key={army.id} id={army.id} />
        ))}
      </section>

      {columns.length > 0 ? (
        <section>
          <h3>On the road</h3>
          {columns.map((army) => (
            <ArmyLine key={army.id} id={army.id} />
          ))}
        </section>
      ) : null}

      {me.capitalId ? (
        <section>
          <Order
            onClick={ui.capital}
            note="Review supplies, recruitment and budget."
          >
            Open the capital
          </Order>
        </section>
      ) : null}

      <section>
        <h3>City and castle garrisons</h3>
        {places.length === 0 ? (
          <p className="g-dim">
            Your capital is your only place so far. Its reserve defends it.
          </p>
        ) : (
          <table className="g-table g-places">
            <thead>
              <tr>
                <th>Place</th>
                <th>Soldiers</th>
                <th>Cannons</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {places.map((info) => (
                <tr key={postKey(info.post)}>
                  <th scope="row">
                    <button
                      className="g-link"
                      onClick={() => {
                        if (info.post.kind === 'CASTLE') {
                          ui.select({ kind: 'CASTLE', id: info.post.id }, true);
                        } else {
                          ui.select(
                            { kind: 'PROVINCE', id: info.provinceId },
                            true,
                          );
                        }
                      }}
                    >
                      <Icon
                        name={info.post.kind === 'CASTLE' ? 'castle' : 'city'}
                      />
                      {info.name}
                    </button>
                    {info.blocked ? (
                      <small className="g-bad">under siege</small>
                    ) : info.troops.soldiers <
                      wantedGarrison(game, info.post) ? (
                      <small className="g-warning">weak</small>
                    ) : null}
                  </th>
                  <td>{count(info.troops.soldiers)}</td>
                  <td>{count(info.troops.cannons)}</td>
                  <td>
                    <button
                      className="g-link"
                      disabled={!!info.blocked}
                      onClick={() =>
                        ui.dialog({ kind: 'MOBILISE', goal: info.post })
                      }
                    >
                      Send men
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h3>Buy now, from the treasury</h3>
        <p className="g-dim">
          For emergencies: nearly twice as expensive as the monthly budget. Your
          treasury holds {count(me.store.gold)} gold. What you buy waits in the
          capital.
        </p>
        {GOODS.map((good) => (
          <Buy key={good.kind} {...good} />
        ))}
      </section>
    </>
  );
}

/** One army with the orders used most often. */
function ArmyCard({ id }: { id: string }) {
  const { game, me } = useMe();
  const army = game.armies[id]!;
  const own = army.realmId === me.id;
  const siege = Object.values(game.sieges).find((entry) => entry.armyId === id);
  return (
    <div className="g-army-card">
      <button
        className="g-card"
        onClick={() => ui.select({ kind: 'ARMY', id }, true)}
      >
        <span className="g-card-head">
          <Swatch color={game.realms[army.realmId]!.color} />
          <strong>{army.name}</strong>
          {army.role === 'MAIN' ? <em>Main army</em> : null}
          {army.king && own ? <em>You lead it</em> : null}
        </span>
        <span className="g-card-facts">
          <span>
            <b>{count(armySoldiers(army))}</b> soldiers
          </span>
          <span>
            <b>{count(armyCannons(army))}</b> cannons
          </span>
          <span>condition {judgeArmy(game, army).condition}</span>
        </span>
        <small>{missionText(game, id)}</small>
      </button>
      {own ? (
        <div className="g-card-orders">
          {siege ? (
            <button
              onClick={() =>
                ui.scene({ kind: 'SIEGE', castleId: siege.castleId })
              }
            >
              Go to the siege
            </button>
          ) : null}
          <button
            onClick={() =>
              ui.dialog({ kind: 'MOBILISE', goal: { kind: 'ARMY', id } })
            }
          >
            Reinforce
          </button>
          {army.status === 'MARCHING' ? (
            <button onClick={() => act((state) => haltArmy(state, id))}>
              Halt
            </button>
          ) : (
            <button onClick={() => ui.dialog({ kind: 'SPLIT', armyId: id })}>
              Divide
            </button>
          )}
          {siege || !me.capitalId ? null : (
            <button
              onClick={() => act((state) => sendHome(state, state.armies[id]!))}
            >
              Go home
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Buy({ kind, label, step }: (typeof GOODS)[number]) {
  const { game, me } = useMe();
  const [amount, setAmount] = useState(0);
  const limit = purchaseLimit(game, me, kind);
  const top = Math.floor(limit / step) * step;
  const chosen = Math.min(amount, top);
  return (
    <div className="g-buy">
      <Slider
        label={label}
        value={chosen}
        max={top}
        step={step}
        display={
          chosen > 0
            ? `${count(chosen)} for ${count(chosen * purchasePrice(kind))} gold`
            : top > 0
              ? `up to ${count(top)}`
              : 'none this month'
        }
        onChange={setAmount}
      />
      <button
        className="g-button"
        disabled={chosen <= 0}
        onClick={() => {
          const result = act(
            (state) => buy(state, state.playerId, kind, chosen),
            `${count(chosen)} ${label.toLowerCase()} bought.`,
          );
          if (result.ok) {
            cue('coin');
            setAmount(0);
          }
        }}
      >
        Buy
      </button>
    </div>
  );
}

// ------------------------------------------------------------- territories

function Territories() {
  const { game, me } = useMe();
  const { version } = useStore();
  const months = useMemo(
    () => planMonth(game, me).provinces,
    [game, me, version],
  );
  const total = months.reduce((sum, entry) => sum + entry.income, 0);
  const near = reachableProvinces(game, me.id);
  return (
    <>
      <section>
        <h3>Yours</h3>
        {[...months]
          .sort((a, b) => b.income - a.income)
          .map((entry) => {
            const { province } = entry;
            return (
              <button
                key={province.id}
                className="g-card"
                onClick={() =>
                  ui.select({ kind: 'PROVINCE', id: province.id }, true)
                }
              >
                <span className="g-card-head">
                  <Icon name={province.port ? 'port' : 'city'} />
                  <strong>{province.name}</strong>
                  {me.capitalId === province.id ? <em>Capital</em> : null}
                  {hostileCastles(game, province).length > 0 ? (
                    <em className="g-bad">Enemy castle</em>
                  ) : null}
                </span>
                <span className="g-card-facts">
                  <span>{count(province.population)} people</span>
                  <span>
                    {count(entry.income)} gold,{' '}
                    {percent((entry.income / Math.max(1, total)) * 100)} of all
                  </span>
                  <span>{percent(province.satisfaction)} content</span>
                  <span>{count(province.garrison.soldiers)} guards</span>
                  <span>
                    Tax {entry.taxes.citizens}%
                    {province.taxes ? ' (own policy)' : ''}
                  </span>
                </span>
              </button>
            );
          })}
        {months.length === 0 ? (
          <p className="g-dim">You have lost every city.</p>
        ) : null}
      </section>
      <section>
        <h3>Within reach</h3>
        <p className="g-dim">
          An empire can only attack land that touches its own, across a strait,
          or by sea from a port.
        </p>
        {near
          .map((entry) => ({
            entry,
            access: canAttack(game, me.id, entry.id),
            scouts: lastReport(game, entry.id)?.local,
          }))
          .sort(
            (a, b) =>
              Number(b.access.ok) - Number(a.access.ok) ||
              (a.scouts?.strength ?? Infinity) -
                (b.scouts?.strength ?? Infinity),
          )
          .map(({ entry, access, scouts }) => (
            <button
              key={entry.id}
              className="g-line"
              onClick={() =>
                ui.select({ kind: 'PROVINCE', id: entry.id }, true)
              }
            >
              <Swatch color={game.realms[entry.ownerId]!.color} />
              <span>
                {entry.name}
                <small>
                  {access.ok ? game.realms[entry.ownerId]!.name : access.reason}
                </small>
              </span>
              <b>{scouts ? count(scouts.soldiers) : '?'}</b>
            </button>
          ))}
      </section>
    </>
  );
}

// ----------------------------------------------------------------- castles

function Castles() {
  const { game, me } = useMe();
  const own = castlesOf(game, me.id);
  const near = new Set([
    ...provincesOf(game, me.id).map((entry) => entry.id),
    ...reachableProvinces(game, me.id).map((entry) => entry.id),
  ]);
  const others = Object.values(game.castles).filter(
    (castle) => castle.ownerId !== me.id && near.has(castle.provinceId),
  );
  const line = (id: string) => {
    const castle = game.castles[id]!;
    const siege = game.sieges[id];
    return (
      <button
        key={id}
        className="g-line"
        onClick={() => ui.select({ kind: 'CASTLE', id }, true)}
      >
        <Swatch color={game.realms[castle.ownerId]!.color} />
        <span>
          {castle.name}
          <small>
            {game.provinces[castle.provinceId]!.name}, walls {castle.defense} of
            10{siege ? ', under siege' : ''}
          </small>
        </span>
        <b>{count(castle.garrison.soldiers)}</b>
      </button>
    );
  };
  return (
    <>
      <p className="g-dim">
        A castle keeps 70% of the soldiers, gold and guns of its region. It does
        not fall with the city: it has to be besieged.
      </p>
      <section>
        <h3>Yours</h3>
        {own.map((castle) => line(castle.id))}
        {own.length === 0 ? <p className="g-dim">None.</p> : null}
      </section>
      <section>
        <h3>In your land and next to it</h3>
        {others.map((castle) => line(castle.id))}
        {others.length === 0 ? (
          <p className="g-dim">No foreign castle is close.</p>
        ) : null}
      </section>
    </>
  );
}

// --------------------------------------------------------------- diplomacy

function Diplomacy() {
  const { game, me } = useMe();
  const { selection } = useStore();
  const [search, setSearch] = useState('');
  const neighbours = new Set(
    reachableProvinces(game, me.id).map((entry) => entry.ownerId),
  );
  const chosenId =
    selection?.kind === 'REALM' &&
    selection.id !== me.id &&
    game.realms[selection.id]?.alive
      ? selection.id
      : null;
  const query = search.trim().toLocaleLowerCase();
  const others = livingRealms(game)
    .filter((realm) => realm.id !== me.id)
    .filter((realm) =>
      query
        ? realm.name.toLocaleLowerCase().includes(query)
        : neighbours.has(realm.id) ||
          areAlliedRealms(game, me.id, realm.id) ||
          !!warBetween(game, me.id, realm.id) ||
          relationOf(game, me.id, realm.id) > 70,
    )
    .sort(
      (a, b) => relationOf(game, me.id, b.id) - relationOf(game, me.id, a.id),
    )
    .slice(0, 40);
  return (
    <>
      {chosenId ? <Court key={chosenId} id={chosenId} /> : null}
      <section>
        <h3>{query ? 'Found' : 'Neighbours and friends'}</h3>
        <input
          className="g-input"
          type="search"
          placeholder="Search every empire"
          aria-label="Search every empire"
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        {others.map((realm) => {
          const relation = relationOf(game, me.id, realm.id);
          return (
            <button
              key={realm.id}
              className="g-line"
              aria-pressed={realm.id === chosenId}
              onClick={() => ui.select({ kind: 'REALM', id: realm.id }, true)}
            >
              <Swatch color={realm.color} />
              <span>
                {realm.name}
                <small>
                  {warBetween(game, me.id, realm.id)
                    ? 'at war with you'
                    : areAlliedRealms(game, me.id, realm.id)
                      ? 'your ally'
                      : relationLabel(relation).toLowerCase()}
                </small>
              </span>
              <b>{Math.round(relation)}</b>
            </button>
          );
        })}
      </section>
    </>
  );
}

const GIFTS = [2000, 5000, 10_000, 25_000];

function Court({ id }: { id: string }) {
  const { game, me } = useMe();
  const realm = game.realms[id]!;
  const relation = relationOf(game, me.id, id);
  const allied = areAlliedRealms(game, me.id, id);
  const war = warBetween(game, me.id, id);
  const [breaking, setBreaking] = useState(false);
  const wait = (days: number): string | null =>
    days > 0
      ? `Possible again in ${Math.ceil(days / 30)} ${days > 30 ? 'months' : 'month'}.`
      : null;
  const envoy = envoyCost(game, id);
  const envoyWait = wait(pauseLeft(game, 'ENVOY', me.id, id));
  const giftWait = wait(pauseLeft(game, 'GIFT', me.id, id));
  const askWait = wait(pauseLeft(game, 'ALLIANCE', me.id, id));
  const helpWait = wait(pauseLeft(game, 'MONEY', me.id, id));
  const peaceWait = wait(pauseLeft(game, 'PEACE', me.id, id));
  const aid = allied ? aidOffer(game, id, me.id) : null;
  const armies = armiesOf(game, me.id);
  const border = provincesOf(game, id).some(
    (entry) => canAttack(game, me.id, entry.id).ok,
  );
  return (
    <section className="g-court">
      <h3>
        <Swatch color={realm.color} /> {realm.name}
      </h3>
      <Row label="Friendship">
        {Math.round(relation)} of 100, {relationLabel(relation).toLowerCase()}
      </Row>
      <Meter value={relation} tone="auto" />
      <Row label="Power">
        {count(powerOf(game, id).total)} (yours{' '}
        {count(powerOf(game, me.id).total)})
      </Row>
      {war ? (
        <PeaceOffers war={war} otherId={id} wait={peaceWait} />
      ) : (
        <>
          <Order
            blocked={
              envoyWait ??
              (me.store.gold < envoy ? `Costs ${count(envoy)} gold.` : null)
            }
            note={`${count(envoy)} gold. Friendship rises by ${Math.max(3, Math.round(11 - relation * 0.07))}.`}
            onClick={() =>
              act(
                (state) => sendEnvoy(state, me.id, id),
                `Your envoys are welcomed by ${realm.name}.`,
              )
            }
          >
            Send envoys
          </Order>
          <div className="g-gifts">
            <span>Send a gift</span>
            {GIFTS.map((gold) => (
              <button
                key={gold}
                className="g-button"
                disabled={!!giftWait || me.store.gold < gold}
                title={giftWait ?? `Friendship +${giftEffect(game, id, gold)}`}
                onClick={() =>
                  act(
                    (state) => sendGift(state, me.id, id, gold),
                    `${realm.name} accepts your gift.`,
                  )
                }
              >
                {gold / 1000}k<small>+{giftEffect(game, id, gold)}</small>
              </button>
            ))}
            {giftWait ? <small className="g-blocked">{giftWait}</small> : null}
          </div>
          {allied ? (
            <>
              <h4>What your ally can give</h4>
              {(['gold', 'food', 'powder'] as const).map((kind) => {
                const amount = supportOffer(game, id, me.id, kind);
                return (
                  <Order
                    key={kind}
                    blocked={
                      helpWait ??
                      (amount < 100 ? 'They have too little to share.' : null)
                    }
                    note="Costs 9 friendship. Once a year."
                    onClick={() =>
                      act(
                        (state) => requestSupport(state, me.id, id, kind),
                        `${realm.name} sends ${count(amount)} ${kind === 'powder' ? 'gunpowder' : kind}.`,
                      )
                    }
                  >
                    Ask for {count(amount)}{' '}
                    {kind === 'powder' ? 'gunpowder' : kind}
                  </Order>
                );
              })}
              <Order
                blocked={
                  aid && aid.soldiers > 0
                    ? armies.length === 0
                      ? 'Send an army of your own first: allies join it in the field.'
                      : null
                    : (aid?.reason ?? null)
                }
                note={aid?.reason}
                onClick={() =>
                  ui.dialog({
                    kind: 'MOBILISE',
                    goal: { kind: 'ARMY', id: armies[0]!.id },
                  })
                }
              >
                Ask for soldiers
              </Order>
              <Order
                danger
                note={
                  breaking
                    ? 'Friendship falls by 40, and your other allies will trust you less.'
                    : undefined
                }
                onClick={() => {
                  if (!breaking) setBreaking(true);
                  else {
                    act((state) => breakAlliance(state, me.id, id));
                    setBreaking(false);
                  }
                }}
              >
                {breaking ? 'Yes, break the alliance' : 'Break the alliance'}
              </Order>
            </>
          ) : (
            <Order
              blocked={
                Math.floor(relation) <= WORLD_RULES.allianceThreshold
                  ? `Friendship must be above ${WORLD_RULES.allianceThreshold}. It is ${Math.floor(relation)}.`
                  : askWait
              }
              note="They weigh your power, your wars and their other allies."
              onClick={() => act((state) => requestAlliance(state, me.id, id))}
            >
              Ask for an alliance
            </Order>
          )}
          <Order
            danger
            blocked={
              allied
                ? 'Break the alliance first.'
                : border
                  ? null
                  : (provincesOf(game, id)
                      .map((entry) => canAttack(game, me.id, entry.id))
                      .find((entry) => entry.from.length > 0)?.reason ??
                    'None of their land borders yours, so there is nowhere to attack.')
            }
            note="Better: select a border city and attack. That declares war by itself."
            onClick={() => act((state) => declareWar(state, me.id, id))}
          >
            Declare war
          </Order>
        </>
      )}
    </section>
  );
}

function PeaceOffers({
  war,
  otherId,
  wait,
}: {
  war: War;
  otherId: string;
  wait: string | null;
}) {
  const { game, me } = useMe();
  const gold = (terms: PeaceTerms): number =>
    terms === 'WHITE'
      ? 0
      : tributeOf(terms === 'OFFER_TRIBUTE' ? me : game.realms[otherId]!);
  return (
    <>
      <p>At war since {formatDate(war.startDay)}.</p>
      {(['WHITE', 'DEMAND_TRIBUTE', 'OFFER_TRIBUTE'] as const).map((terms) => (
        <Order
          key={terms}
          blocked={wait}
          note={PEACE_TEXT[terms].hint}
          onClick={() =>
            act((state) => proposePeace(state, me.id, otherId, terms))
          }
        >
          {PEACE_TEXT[terms].label}
          {gold(terms) > 0 ? ` (${count(gold(terms))} gold)` : ''}
        </Order>
      ))}
    </>
  );
}

// -------------------------------------------------------------------- wars

function Wars() {
  const { game, me } = useMe();
  const active = activeWarsOf(game, me.id);
  const past = Object.values(game.wars)
    .filter(
      (war) =>
        war.endDay !== null &&
        (war.attackerId === me.id || war.defenderId === me.id),
    )
    .sort((a, b) => b.endDay! - a.endDay!);
  return (
    <>
      {active.length === 0 ? (
        <section>
          <p>You are at peace with everyone.</p>
          <Order onClick={() => ui.openPanel('TERRITORIES')}>
            See what is within reach
          </Order>
        </section>
      ) : null}
      {active.map((war) => (
        <WarCard key={war.id} war={war} />
      ))}
      {past.length > 0 ? (
        <section>
          <h3>Past wars</h3>
          {past.slice(0, 12).map((war) => {
            const other =
              war.attackerId === me.id ? war.defenderId : war.attackerId;
            return (
              <details key={war.id} className="g-past">
                <summary>
                  {game.realms[other]!.name}, {formatDate(war.startDay)} to{' '}
                  {formatDate(war.endDay!)}
                </summary>
                <Stages war={war} />
              </details>
            );
          })}
        </section>
      ) : null}
    </>
  );
}

function WarCard({ war }: { war: War }) {
  const { game, me } = useMe();
  const otherId = war.attackerId === me.id ? war.defenderId : war.attackerId;
  const lands = provincesOf(game, otherId);
  const castles = castlesOf(game, otherId);
  const wait = pauseLeft(game, 'PEACE', me.id, otherId);
  const armies = armiesOf(game, me.id).filter((army) => army.warId === war.id);
  return (
    <section className="g-war">
      <h3>
        War with <RealmLink id={otherId} />
      </h3>
      <p>
        {war.attackerId === me.id ? 'You attacked' : 'They attacked'} in{' '}
        {formatDate(war.startDay)}.
      </p>
      <table className="g-table">
        <thead>
          <tr>
            <th />
            <th>You</th>
            <th>They</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Soldiers now</th>
            <td>{count(militaryOf(game, me.id).total)}</td>
            <td>
              ~{count(Math.round(militaryOf(game, otherId).total / 500) * 500)}
            </td>
          </tr>
          <tr>
            <th scope="row">Soldiers lost</th>
            <td>{count(war.losses[me.id] ?? 0)}</td>
            <td>{count(war.losses[otherId] ?? 0)}</td>
          </tr>
          <tr>
            <th scope="row">Places taken</th>
            <td>{war.gains[me.id]?.length ?? 0}</td>
            <td>{war.gains[otherId]?.length ?? 0}</td>
          </tr>
        </tbody>
      </table>
      <Row label="They still hold">
        {lands.length} cities, {castles.length} castles
      </Row>
      <p className="g-dim">
        The empire falls when all of them are yours:{' '}
        {[...lands, ...castles].map((entry) => entry.name).join(', ')}.
      </p>
      {armies.map((army) => (
        <ArmyLine key={army.id} id={army.id} />
      ))}
      <PeaceOffers
        war={war}
        otherId={otherId}
        wait={
          wait > 0
            ? `They will hear you again in ${Math.ceil(wait / 30)} ${wait > 30 ? 'months' : 'month'}.`
            : null
        }
      />
      <h4>The campaign so far</h4>
      <Stages war={war} />
    </section>
  );
}

function Stages({ war }: { war: War }) {
  return (
    <ol className="g-stages">
      {[...war.stages].reverse().map((entry, index) => (
        <li key={index} className={`g-stage-${entry.kind.toLowerCase()}`}>
          <time>{formatDate(entry.day, true)}</time>
          {entry.text}
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------- rankings

function Rankings() {
  const { game, me } = useMe();
  const { version } = useStore();
  const ranking = useMemo(() => rankRealms(game), [game, version]);
  const mine = ranking.findIndex((entry) => entry.realm.id === me.id);
  const shown = ranking.filter(
    (_, index) => index < 15 || Math.abs(index - mine) <= 3,
  );
  return (
    <section>
      <table className="g-table g-ranking">
        <thead>
          <tr>
            <th>Rank</th>
            <th>Empire</th>
            <th>Cities</th>
            <th>Military</th>
            <th>Economy</th>
            <th>Power</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((entry) => (
            <tr
              key={entry.realm.id}
              className={entry.realm.id === me.id ? 'g-mine' : undefined}
            >
              <td>{entry.rank}</td>
              <th scope="row">
                <RealmLink id={entry.realm.id} />
              </th>
              <td>{provincesOf(game, entry.realm.id).length}</td>
              <td>{count(entry.military)}</td>
              <td>{count(entry.economic)}</td>
              <td>{count(entry.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// ----------------------------------------------------------------- history

function History() {
  const { game } = useMe();
  const [all, setAll] = useState<'OWN' | 'ALL'>('OWN');
  const [tone, setTone] = useState<LogTone | 'ANY'>('ANY');
  const entries = game.log
    .filter(
      (entry) =>
        (all === 'ALL' || entry.own) && (tone === 'ANY' || entry.tone === tone),
    )
    .slice(-150)
    .reverse();
  return (
    <section>
      <Choice
        label="Show"
        value={all}
        options={[
          { value: 'OWN', label: 'My empire' },
          { value: 'ALL', label: 'The whole world' },
        ]}
        onChange={setAll}
      />
      <Choice
        label="Kind"
        value={tone}
        options={[
          { value: 'ANY', label: 'All' },
          { value: 'war', label: 'War' },
          { value: 'good', label: 'Good' },
          { value: 'bad', label: 'Bad' },
          { value: 'info', label: 'Other' },
        ]}
        onChange={setTone}
      />
      <ol className="g-news g-news-long">
        {entries.map((entry) => (
          <li key={entry.id} className={`g-news-${entry.tone}`}>
            <time>{formatDate(entry.day, true)}</time>
            {entry.provinceId ? (
              <button
                className="g-link"
                onClick={() =>
                  ui.select({ kind: 'PROVINCE', id: entry.provinceId! }, true)
                }
              >
                {entry.text}
              </button>
            ) : (
              entry.text
            )}
          </li>
        ))}
        {entries.length === 0 ? <li>Nothing of this kind yet.</li> : null}
      </ol>
    </section>
  );
}
