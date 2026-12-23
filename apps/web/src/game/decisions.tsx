import { useState } from 'react';
import {
  answer,
  slowAdvance,
  slowdownDays,
  haltArmy,
  oddsAgainst,
  armyCannons,
  armySoldiers,
  ARMY_STAT_KEYS,
  callOffAttack,
  coverIn,
  decideMatter,
  findMatter,
  formatDate,
  hostileCastles,
  judgeArmy,
  makePeace,
  militaryOf,
  orderRetreat,
  PEACE_TEXT,
  planRetreat,
  reachableProvinces,
  relationOf,
  resolveByEngine,
  retreatOptions,
  sendHome,
  settleBattle,
  sidesOf,
  siegeOutlook,
  signAlliance,
  strengthOfPools,
  weeksInside,
  winChance,
  yieldCity,
  type BattleReport,
  type Decision,
  type DefenderPool,
  type GameState,
  type RetreatPlan,
} from '@empire/domain';
import { defenceGoal, Mobilise } from './command.js';
import { NextTargets } from './inspector.js';
import { act, change, closeCampaign, ui, useGame, useStore } from './store.js';
import {
  Amount,
  Icon,
  Meter,
  Modal,
  Order,
  Row,
  Slider,
  Swatch,
  chance,
  count,
  percent,
  plural,
  signed,
} from './ui.js';

/** The one open question. The clock waits until it has an answer. */
export function Decisions() {
  const game = useGame();
  const { dialog, scene } = useStore();
  const decision = game.decisions[0];
  if (!decision || dialog || scene) return null;
  switch (decision.kind) {
    case 'COLUMN':
      return <ColumnAlert decision={decision} key={decision.id} />;
    case 'BATTLE':
      return <BattleCall key={decision.id} battleId={decision.battleId} />;
    case 'REPORT': {
      const report = game.reports.find(
        (entry) => entry.id === decision.reportId,
      );
      return report ? (
        <ReportView
          key={decision.id}
          report={report}
          done={() => close(decision.id)}
        />
      ) : (
        <Gone id={decision.id} />
      );
    }
    case 'THREAT':
      return game.armies[decision.armyId]?.mission ? (
        <Threat key={decision.id} decision={decision} />
      ) : (
        <Gone id={decision.id} />
      );
    case 'SIEGE':
      return <SiegeCall key={decision.id} decision={decision} />;
    case 'RETREAT':
      return <RetreatCall key={decision.id} decision={decision} />;
    case 'WAR_DECLARED':
      return <WarDeclared key={decision.id} decision={decision} />;
    case 'PEACE_OFFER':
      return <PeaceOffer key={decision.id} decision={decision} />;
    case 'ALLIANCE_OFFER':
      return <AllianceOffer key={decision.id} decision={decision} />;
    case 'COUNCIL':
      return <Council key={decision.id} decision={decision} />;
    case 'ENDING':
      return <Ending key={decision.id} id={decision.id} />;
  }
}

const close = (id: string): void =>
  change((state) => {
    answer(state, id);
  });

/** A question that events have already overtaken. */
function Gone({ id }: { id: string }) {
  return (
    <Modal title="That matter has settled itself">
      <Order main onClick={() => close(id)}>
        Go on
      </Order>
    </Modal>
  );
}

type Of<K extends Decision['kind']> = Extract<Decision, { kind: K }>;

// ------------------------------------------------------------------ battle

function ColumnAlert({ decision }: { decision: Of<'COLUMN'> }) {
  const game = useGame();
  const [support, setSupport] = useState(false);
  const army = game.armies[decision.armyId];
  const m = army?.mission;
  if (!army || m?.kind !== 'ATTACK') return <Gone id={decision.id} />;
  if (support)
    return (
      <Mobilise
        goal={{ kind: 'ARMY', id: army.id }}
        onClose={() => setSupport(false)}
        onSent={() => close(decision.id)}
      />
    );
  return (
    <Modal
      title={'Column spotted near ' + game.provinces[m.provinceId]!.name}
      kicker={formatDate(decision.day, true)}
    >
      <p>
        Scouts sighted roughly {count(decision.soldiers)} soldiers on the
        approach. Their orders are unknown. Your arrival is due{' '}
        {formatDate(m.arriveDay, true)}.
      </p>
      <Order main onClick={() => close(decision.id)}>
        Continue the march
      </Order>
      <Order
        note="Careful pace reduces daily fatigue but gives reinforcements more time."
        onClick={() => {
          if (act((state) => slowAdvance(state, army.id)).ok)
            close(decision.id);
        }}
      >
        Slow down (+{slowdownDays(m, game.day)} days)
      </Order>
      <Order
        note="Choose troops and check their arrival dates."
        onClick={() => setSupport(true)}
      >
        Request support
      </Order>
      <Order
        note="Return to friendly ground. The war continues."
        onClick={() => {
          if (act((state) => haltArmy(state, army.id)).ok) close(decision.id);
        }}
      >
        Break off the attack
      </Order>
    </Modal>
  );
}

const STAT_LABELS = {
  training: 'Training',
  equipment: 'Equipment',
  nourishment: 'Food',
  stamina: 'Freshness',
  health: 'Health',
  morale: 'Morale',
} as const;

function Side({
  title,
  pools,
  game,
  exact,
}: {
  title: string;
  pools: DefenderPool[];
  game: GameState;
  /** Whether the player knows the numbers, or only what scouts say. */
  exact: boolean;
}) {
  const soldiers = pools.reduce((sum, pool) => sum + pool.troops.soldiers, 0);
  const cannons = pools.reduce((sum, pool) => sum + pool.troops.cannons, 0);
  const names = {
    GARRISON: 'City garrison',
    RESERVE: 'Reserve of the capital',
    ARMY: 'Army',
  } as const;
  const stats = [...pools].sort(
    (a, b) => b.troops.soldiers - a.troops.soldiers,
  )[0]?.stats;
  return (
    <section>
      <h3>{title}</h3>
      <p className="g-big">
        {exact ? '' : 'about '}
        {count(exact ? soldiers : Math.round(soldiers / 100) * 100)} soldiers
      </p>
      <p>{cannons} cannons</p>
      {pools.map((pool, index) => (
        <Row
          key={index}
          label={
            <>
              <Swatch color={game.realms[pool.realmId]!.color} />{' '}
              {pool.army?.name ?? names[pool.kind]}
            </>
          }
        >
          {count(pool.troops.soldiers)}
        </Row>
      ))}
      {exact && stats ? (
        <p className="g-dim">
          {ARMY_STAT_KEYS.map(
            (key) => `${STAT_LABELS[key]} ${stats[key]}`,
          ).join(', ')}
        </p>
      ) : null}
    </section>
  );
}

function BattleCall({ battleId }: { battleId: string }) {
  const game = useGame();
  const battle = game.battles[battleId];
  const sides = battle ? sidesOf(game, battle) : null;
  if (!battle || !sides) return null;
  const me = game.playerId;
  const attacking = battle.attackerId === me;
  const place = game.provinces[battle.provinceId]!;
  const attackerWins = winChance(
    strengthOfPools(sides.attackers),
    strengthOfPools(sides.defenders) * coverIn(game, battle),
  );
  const mine = attacking ? attackerWins : 1 - attackerWins;
  const castle = battle.field ? game.castles[battle.field.castleId]! : null;
  const enemy = game.realms[attacking ? battle.defenderId : battle.attackerId]!;
  const before = battle.briefing;
  const defending = sides.defenders.reduce(
    (sum, p) => sum + p.troops.soldiers,
    0,
  );
  const field = sides.defenders
    .filter((p) => p.kind === 'ARMY')
    .reduce((sum, p) => sum + p.troops.soldiers, 0);
  const current = sides.army;
  const instant = (): void =>
    change((state) => {
      const outcome = resolveByEngine(state, battleId);
      if (outcome) settleBattle(state, battleId, outcome);
    });
  return (
    <Modal
      wide
      kicker={`${formatDate(battle.day, true)}${battle.naval ? ', landing from the sea' : ''}`}
      title={
        castle
          ? battle.field!.relief
            ? attacking
              ? `Your army reaches the besiegers of ${castle.name}`
              : `${enemy.name} comes to relieve ${castle.name}`
            : attacking
              ? `An army guards ${castle.name}`
              : `${enemy.name} means to besiege ${castle.name}`
          : attacking
            ? `Your army stands before ${place.name}`
            : `${enemy.name} attacks ${place.name}`
      }
      footer={
        <>
          {attacking ? (
            <Order
              note="The army stays where it is, a little disheartened."
              onClick={() => act((state) => callOffAttack(state, battleId))}
            >
              Call it off
            </Order>
          ) : (
            <Order
              note={
                castle
                  ? battle.field!.relief
                    ? 'You lift the siege and avoid the battle.'
                    : 'Your army falls back and the castle is surrounded.'
                  : 'Your soldiers withdraw. The city and what is in it are lost.'
              }
              onClick={() => act((state) => yieldCity(state, battleId))}
            >
              {castle ? 'Fall back' : 'Give up the city'}
            </Order>
          )}
          <Order
            note="Both staffs fight it out by themselves."
            onClick={instant}
          >
            Resolve instantly
          </Order>
          <Order
            main
            note="You give the orders on the field."
            onClick={() => ui.scene({ kind: 'BATTLE', battleId })}
          >
            Command the battle
          </Order>
        </>
      }
    >
      <div
        className={`g-odds ${mine > 0.6 ? 'g-odds-good' : mine > 0.35 ? '' : 'g-odds-bad'}`}
      >
        <b>{chance(mine)}</b>
        <span>
          of such battles would go your way.{' '}
          {castle
            ? 'Nobody has walls to stand behind here.'
            : 'Walls and streets help the defenders.'}
        </span>
      </div>
      {attacking && before ? (
        <section>
          <h3>Arrival report</h3>
          <p>
            {formatDate(before.day, true)} · {before.source} at departure.
            Against ~{count(before.local.soldiers)} local defenders,{' '}
            {chance(before.odds)}.{' '}
            {before.relief
              ? 'With possible relief of ' +
                count(before.relief.soldiers) +
                ', ' +
                chance(before.relief.odds) +
                '.'
              : 'No relief in the observed scenario.'}
          </p>
          <p>
            Now facing {count(defending)} (
            {signed(defending - before.local.soldiers)} vs. estimate).{' '}
            {count(defending - field)} local troops and {count(field)} field
            troops are present. The difference can include reinforcements and
            scouting error.
          </p>
          <p>
            Your march · {count(before.soldiers)} →{' '}
            {count(armySoldiers(current))} soldiers · fatigue{' '}
            {count(before.fatigue)} → {count(current.fatigue)} · health{' '}
            {count(before.health)} → {count(current.health)} · base morale{' '}
            {count(before.morale)} → {count(current.morale)}. Combat morale
            includes leadership and home ground bonuses.
          </p>
          <p>
            With your current condition against the original estimate alone,{' '}
            {chance(
              oddsAgainst(strengthOfPools(sides.attackers), before.local),
            )}
            . Against everyone now present, {chance(mine)}.
          </p>
        </section>
      ) : null}
      <div className="g-columns">
        <Side
          title={attacking ? 'You attack with' : 'You defend with'}
          pools={attacking ? sides.attackers : sides.defenders}
          game={game}
          exact
        />
        <Side
          title={enemy.name}
          pools={attacking ? sides.defenders : sides.attackers}
          game={game}
          exact={false}
        />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ report

function ReportView({
  report,
  done,
}: {
  report: BattleReport;
  done: () => void;
}) {
  const game = useGame();
  const me = game.playerId;
  const won = report.winnerId === me;
  const army = report.armyId ? game.armies[report.armyId] : undefined;
  const war = game.wars[report.warId];
  const open = war?.endDay === null;
  const place = game.provinces[report.provinceId]!;
  const enemyId =
    report.attackerId === me ? report.defenderId : report.attackerId;
  const enemy = game.realms[enemyId]!;
  const targets = reachableProvinces(game, me);
  const held =
    report.captured === 'CITY' && won ? hostileCastles(game, place)[0] : null;
  const spoils = Object.entries(report.spoils).filter(
    ([, value]) => value >= 1,
  );
  return (
    <Modal
      wide
      kicker={`${formatDate(report.day, true)}, ${place.name}`}
      title={
        report.winnerId === null
          ? `${report.title}: no victor`
          : won
            ? report.captured
              ? `${report.captured === 'CASTLE' ? game.castles[report.castleId!]!.name : place.name} is yours`
              : `${report.title}: victory`
            : `${report.title}: defeat`
      }
      footer={
        <Order main onClick={done}>
          {army ? 'Rest here for now' : 'Back to the map'}
        </Order>
      }
    >
      <div className="g-columns">
        <section>
          <h3>Losses</h3>
          <table className="g-table">
            <thead>
              <tr>
                <th />
                <th>Before</th>
                <th>Killed</th>
                <th>Fled for good</th>
                <th>Now</th>
                <th>Cannons lost</th>
              </tr>
            </thead>
            <tbody>
              {report.forces.map((force) => (
                <tr key={`${force.side}${force.realmId}`}>
                  <th scope="row">
                    <Swatch color={force.color} /> {force.name}
                  </th>
                  <td>{count(force.before)}</td>
                  <td>{count(force.killed)}</td>
                  <td>{count(force.deserted)}</td>
                  <td>
                    <b>{count(force.after)}</b>
                  </td>
                  <td>
                    {force.cannonsLost} of {force.cannonsBefore}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {report.kind === 'BATTLE' ? (
            <p className="g-dim">
              {count(
                report.forces.reduce((sum, force) => sum + force.recovered, 0),
              )}{' '}
              wounded are back in the ranks and not counted as killed.
            </p>
          ) : null}
          {won && spoils.length > 0 ? (
            <>
              <h3>Spoils</h3>
              <p>
                {spoils
                  .map(
                    ([key, value]) =>
                      `${count(value)} ${{ gold: 'gold', food: 'food', powder: 'gunpowder', equipment: 'sets of arms', soldiers: 'soldiers', cannons: 'cannons' }[key]}`,
                  )
                  .join(', ')}
              </p>
            </>
          ) : null}
        </section>
        <section>
          <h3>What changed</h3>
          <ul className="g-changes">
            {report.consequences.map((line) => (
              <li key={line}>{line}</li>
            ))}
            {enemy.alive ? (
              <li>
                {enemy.name} still has about{' '}
                {count(Math.round(militaryOf(game, enemyId).total / 500) * 500)}{' '}
                soldiers
                {open ? '. The war goes on.' : '.'}
              </li>
            ) : null}
            {report.captured && won ? (
              <li>
                {targets.length} foreign territories now border your empire.
              </li>
            ) : null}
          </ul>
        </section>
      </div>
      {held && army ? (
        <section className="g-callout">
          <Icon name="castle" />
          <p>
            <strong>{held.name} still holds out</strong> with about{' '}
            {count(Math.round(held.garrison.soldiers / 100) * 100)} soldiers.{' '}
            {siegeOutlook(game, held.id, armySoldiers(army)).text}
          </p>
          <Order
            main
            onClick={() => {
              done();
              ui.dialog({
                kind: 'ATTACK',
                provinceId: place.id,
                castleId: held.id,
                armyId: army.id,
              });
            }}
          >
            Besiege it now
          </Order>
        </section>
      ) : null}
      <section className="g-next">
        <h3>What now?</h3>
        {army ? (
          <div className="g-columns">
            <div>
              <h4>Carry on with the {army.name}</h4>
              <p className="g-dim">
                {count(armySoldiers(army))} soldiers, {armyCannons(army)}{' '}
                cannons, condition {judgeArmy(game, army).condition}.
              </p>
              <NextTargets armyId={army.id} blocked={null} onChosen={done} />
            </div>
            <div>
              <h4>Or</h4>
              <Order
                note="Real soldiers and supplies from your capital or your allies."
                onClick={() => {
                  done();
                  ui.dialog({
                    kind: 'MOBILISE',
                    goal: { kind: 'ARMY', id: army.id },
                  });
                }}
              >
                Send for reinforcements
              </Order>
              <Order
                note="Survivors rejoin the reserve. What you conquered stays yours."
                onClick={() => {
                  done();
                  act((state) => sendHome(state, state.armies[army.id]!));
                }}
              >
                Return to the capital
              </Order>
              {open ? (
                <Order
                  note="See the state of the war and offer terms."
                  onClick={() => {
                    done();
                    ui.openPanel('WARS');
                  }}
                >
                  Negotiate peace
                </Order>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="g-row-orders">
            {open ? (
              <Order
                note={`Strike back at ${enemy.name}, or make peace.`}
                onClick={() => {
                  done();
                  ui.openPanel('WARS');
                }}
              >
                Open the war
              </Order>
            ) : null}
            <Order
              note="Cities you could attack next, with their defenders."
              onClick={() => {
                done();
                ui.openPanel('TERRITORIES');
              }}
            >
              See what is within reach
            </Order>
            <Order
              note="Recruit, buy cannons and move garrisons."
              onClick={() => {
                done();
                ui.openPanel('MILITARY');
              }}
            >
              Strengthen the army
            </Order>
          </div>
        )}
      </section>
    </Modal>
  );
}

// ------------------------------------------------------------ other matters

/** An enemy army is on its way: gather whoever can still get there. */
function Threat({ decision }: { decision: Of<'THREAT'> }) {
  const game = useGame();
  const goal = defenceGoal(game, decision.armyId);
  if (!goal) return <Gone id={decision.id} />;
  const atCapital =
    goal.kind === 'MUSTER' &&
    goal.provinceId === game.realms[game.playerId]!.capitalId;
  return (
    <Mobilise
      goal={goal}
      threatId={decision.armyId}
      cancel={atCapital ? 'The capital is ready' : 'Trust the garrison'}
      onClose={() => close(decision.id)}
    />
  );
}

/** A siege has begun, by the player or against him: go there or delegate. */
function SiegeCall({ decision }: { decision: Of<'SIEGE'> }) {
  const game = useGame();
  const me = game.playerId;
  const { castleId } = decision;
  const siege = game.sieges[castleId];
  const army = siege ? game.armies[siege.armyId] : undefined;
  if (!siege || !army) return <Gone id={decision.id} />;
  const castle = game.castles[castleId]!;
  const attacking = army.realmId === me;
  const enemy = game.realms[attacking ? castle.ownerId : army.realmId]!;
  const { engine } = siege;
  const men = castle.garrison.soldiers;
  return (
    <Modal
      wide
      kicker={formatDate(game.day, true)}
      title={
        attacking
          ? `Your army surrounds ${castle.name}`
          : `${enemy.name} surrounds ${castle.name}`
      }
      footer={
        <>
          <Order
            note={
              attacking
                ? 'The siege goes on week by week with the clock. You can go there at any time.'
                : 'The garrison defends itself. You can go there at any time.'
            }
            onClick={() => close(decision.id)}
          >
            Leave it to the officers
          </Order>
          <Order
            main
            note="Go to the castle and give the orders yourself, in 3D."
            onClick={() => {
              close(decision.id);
              ui.scene({ kind: 'SIEGE', castleId });
            }}
          >
            {attacking ? 'Command the siege' : 'Command the defence'}
          </Order>
        </>
      }
    >
      <div className="g-columns">
        <section>
          <h3>{attacking ? 'Your army' : enemy.name}</h3>
          <Row label="Soldiers">
            {attacking ? '' : 'about '}
            {count(
              attacking
                ? armySoldiers(army)
                : Math.round(armySoldiers(army) / 100) * 100,
            )}
          </Row>
          <Row label="Cannons">{armyCannons(army)}</Row>
          {attacking ? (
            <>
              <Row label="Food">{Math.floor(engine.supply)} weeks</Row>
              <Row label="Gunpowder">{count(army.powder)}</Row>
            </>
          ) : null}
        </section>
        <section>
          <h3>{castle.name}</h3>
          <Row label="Defenders">
            {attacking ? 'about ' : ''}
            {count(attacking ? Math.round(men / 100) * 100 : men)}
          </Row>
          <Row label="Cannons on the walls">{castle.garrison.cannons}</Row>
          <Row label="Wall standing">{percent(castle.wall)}</Row>
          <Meter value={castle.wall} tone="cream" />
          <Row label="Food in the cellars">
            {attacking ? 'about ' : ''}
            {Math.max(0, Math.round(engine.garrisonFood))} weeks
          </Row>
          <Row label="Water">
            {attacking ? 'about ' : ''}
            {Math.max(0, Math.round(engine.garrisonWater))} weeks
          </Row>
        </section>
      </div>
      <p>
        {attacking
          ? siegeOutlook(game, castleId, armySoldiers(army)).text
          : 'An army of yours can break the siege in the field: open the castle on the map to send one.'}{' '}
        {men > 0
          ? 'A crowded castle eats its stores faster than a small garrison.'
          : ''}
      </p>
    </Modal>
  );
}

/** A city is lost, but its defenders live: where do they go? */
function RetreatCall({ decision }: { decision: Of<'RETREAT'> }) {
  const game = useGame();
  const options = retreatOptions(game, decision.armyId);
  const [plan, setPlan] = useState<RetreatPlan>(() =>
    planRetreat(game, decision.armyId),
  );
  if (!options) return <Gone id={decision.id} />;
  const { army, castle, soldiers, cannons, shut, refuges } = options;
  const me = game.playerId;
  const city = game.provinces[decision.provinceId]!;
  const most = shut ? 0 : Math.min(options.room, soldiers);
  const inside = Math.min(plan.inside.soldiers, most);
  const guns = inside > 0 ? Math.min(plan.inside.cannons, cannons) : 0;
  const leaving = soldiers - inside;
  const refuge =
    refuges.find(
      (entry) =>
        entry.kind === plan.refuge?.kind && entry.id === plan.refuge.id,
    ) ?? refuges[0];
  const share = leaving > 0 ? plan.supplies : 1;
  const food = castle
    ? weeksInside(
        castle.store.food + army.food * share,
        castle.garrison.soldiers + inside,
      )
    : 0;
  return (
    <Modal
      wide
      kicker={`${city.name}, ${formatDate(game.day, true)}`}
      title={`${count(soldiers)} of your soldiers got away`}
      footer={
        <>
          <Order
            note="As many inside as walls and cellars can keep for three months."
            onClick={() => setPlan(planRetreat(game, decision.armyId))}
          >
            Ask the officers for a plan
          </Order>
          <Order
            main
            onClick={() => {
              const result = act((state) =>
                orderRetreat(state, me, decision.armyId, {
                  inside: { soldiers: inside, cannons: guns },
                  supplies: share,
                  refuge: refuge ? { kind: refuge.kind, id: refuge.id } : null,
                }),
              );
              if (result.ok) close(decision.id);
            }}
          >
            Give the order
          </Order>
        </>
      }
    >
      <p>
        {city.name} is in enemy hands, but its defenders are not beaten for
        good. They saved {count(cannons)} cannons, {count(army.food)} food and{' '}
        {count(army.powder)} gunpowder.
      </p>
      <div className="g-columns">
        <section>
          <h3>{castle ? `Into ${castle.name}` : 'No castle here'}</h3>
          {castle && !shut ? (
            <>
              <Row label="Garrison already inside">
                {count(castle.garrison.soldiers)}
              </Row>
              <Row label="Room for">{count(options.room)} more</Row>
              <Amount
                label="Soldiers"
                value={inside}
                max={most}
                step={50}
                onChange={(next) =>
                  setPlan({
                    ...plan,
                    inside: { ...plan.inside, soldiers: next },
                  })
                }
              />
              <Amount
                label="Cannons"
                value={guns}
                max={inside > 0 ? cannons : 0}
                onChange={(next) =>
                  setPlan({
                    ...plan,
                    inside: { ...plan.inside, cannons: next },
                  })
                }
              />
              {leaving > 0 ? (
                <Slider
                  label="Food, powder and arms taken inside"
                  value={Math.round(plan.supplies * 100)}
                  max={100}
                  step={5}
                  display={percent(plan.supplies * 100)}
                  onChange={(value) =>
                    setPlan({ ...plan, supplies: value / 100 })
                  }
                />
              ) : null}
              <Row
                label="Food inside lasts"
                tone={food < 6 ? 'bad' : food > 12 ? 'good' : 'dim'}
              >
                {plural(Math.floor(food), 'week')}
              </Row>
            </>
          ) : (
            <p className="g-blocked">{shut}</p>
          )}
        </section>
        <section>
          <h3>Away from here</h3>
          <Row label="Soldiers who march away">{count(leaving)}</Row>
          <Row label="Cannons with them">{count(cannons - guns)}</Row>
          {refuges.map((entry) => (
            <button
              key={entry.kind + entry.id}
              className="g-line"
              aria-pressed={entry === refuge}
              onClick={() =>
                setPlan({ ...plan, refuge: { kind: entry.kind, id: entry.id } })
              }
            >
              <Icon name={entry.kind === 'CASTLE' ? 'castle' : 'city'} />
              <span>
                {entry.name}
                <small>
                  {entry.capital
                    ? 'Your capital: they join the reserve'
                    : `${count(entry.km)} km`}
                </small>
              </span>
              <b>{plural(entry.days, 'day')}</b>
            </button>
          ))}
          {refuges.length === 0 ? (
            <p className="g-blocked">
              You hold no other city. Whoever stays outside the castle goes home
              for good.
            </p>
          ) : null}
        </section>
      </div>
      {castle ? (
        <p className="g-dim">
          While the castle holds, the enemy loses a fifth of what the city earns
          and you keep a foothold to come back from. Until it is surrounded you
          can still send men in or call them out.
        </p>
      ) : null}
    </Modal>
  );
}

function WarDeclared({ decision }: { decision: Of<'WAR_DECLARED'> }) {
  const game = useGame();
  const war = game.wars[decision.warId]!;
  const enemy = game.realms[war.attackerId]!;
  return (
    <Modal
      kicker={formatDate(game.day, true)}
      title={`${enemy.name} declares war on you`}
      footer={
        <>
          <Order
            onClick={() => {
              close(decision.id);
              ui.openPanel('MILITARY');
            }}
          >
            Prepare the army
          </Order>
          <Order
            main
            onClick={() => {
              close(decision.id);
              ui.select({ kind: 'REALM', id: enemy.id }, true);
            }}
          >
            Look at the enemy
          </Order>
        </>
      }
    >
      <p>
        They have about{' '}
        {count(Math.round(militaryOf(game, enemy.id).total / 500) * 500)}{' '}
        soldiers in all. You have {count(militaryOf(game, game.playerId).total)}
        . It takes a ruler about a month to gather an army, so there is time to
        recruit, strengthen garrisons, or strike first.
      </p>
    </Modal>
  );
}

function PeaceOffer({ decision }: { decision: Of<'PEACE_OFFER'> }) {
  const game = useGame();
  const from = game.realms[decision.fromId]!;
  const war = game.wars[decision.warId];
  if (!war || war.endDay !== null) return <Gone id={decision.id} />;
  return (
    <Modal
      kicker={formatDate(game.day, true)}
      title={`${from.name} offers peace`}
      footer={
        <>
          <Order onClick={() => close(decision.id)}>Refuse</Order>
          <Order
            main
            onClick={() =>
              change((state) => {
                answer(state, decision.id);
                makePeace(state, war, decision.fromId, decision.terms);
              })
            }
          >
            Accept
          </Order>
        </>
      }
    >
      <p>
        {decision.terms === 'OFFER_TRIBUTE'
          ? `They pay you about ${count(decision.gold)} gold, and everyone keeps what they hold now.`
          : PEACE_TEXT.WHITE.hint}{' '}
        A truce of one year follows, in which neither side may attack.
      </p>
      <Row label="You took">
        {war.gains[game.playerId]?.join(', ') || 'nothing'}
      </Row>
      <Row label="They took">
        {war.gains[decision.fromId]?.join(', ') || 'nothing'}
      </Row>
    </Modal>
  );
}

function AllianceOffer({ decision }: { decision: Of<'ALLIANCE_OFFER'> }) {
  const game = useGame();
  const from = game.realms[decision.fromId]!;
  if (!from.alive) return <Gone id={decision.id} />;
  return (
    <Modal
      title={`${from.name} offers you an alliance`}
      footer={
        <>
          <Order onClick={() => close(decision.id)}>Decline</Order>
          <Order
            main
            onClick={() =>
              change((state) => {
                answer(state, decision.id);
                signAlliance(state, state.playerId, decision.fromId);
              })
            }
          >
            Accept
          </Order>
        </>
      }
    >
      <p>
        Your friendship stands at{' '}
        {Math.round(relationOf(game, game.playerId, from.id))}. Allies can lend
        each other soldiers, gold and food, and never attack each other.
      </p>
    </Modal>
  );
}

function Council({ decision }: { decision: Of<'COUNCIL'> }) {
  const game = useGame();
  const realm = game.realms[game.playerId]!;
  const matter = findMatter(decision.matter);
  if (!matter) return <Gone id={decision.id} />;
  const capital = realm.capitalId
    ? game.provinces[realm.capitalId]!.name
    : realm.name;
  return (
    <Modal
      kicker="Your council"
      title={matter.title}
      footer={
        <Order onClick={() => close(decision.id)}>Leave it as it is</Order>
      }
    >
      <p>{matter.story(capital)}</p>
      {matter.choices.map((choice, index) => (
        <Order
          key={choice.label}
          blocked={
            choice.gold && realm.store.gold < choice.gold
              ? `Costs ${count(choice.gold)} gold. You have ${count(realm.store.gold)}.`
              : choice.food && realm.store.food < choice.food
                ? 'The granaries do not hold that much.'
                : null
          }
          note={choice.effect}
          onClick={() => {
            const result = act((state) =>
              decideMatter(state, matter.id, index),
            );
            if (result.ok) close(decision.id);
          }}
        >
          {choice.label}
        </Order>
      ))}
    </Modal>
  );
}

function Ending({ id }: { id: string }) {
  const game = useGame();
  const realm = game.realms[game.playerId]!;
  const won = game.ending === 'VICTORY';
  const best = Math.max(0, ...realm.history.map((entry) => entry.provinces));
  return (
    <Modal
      kicker={formatDate(game.day)}
      title={won ? 'The world is yours' : `${realm.name} has fallen`}
      footer={
        <>
          {won ? <Order onClick={() => close(id)}>Rule on</Order> : null}
          <Order main onClick={closeCampaign}>
            {won ? 'Leave to the start screen' : 'Start again'}
          </Order>
        </>
      }
    >
      <p>
        {won
          ? 'Every city and every castle flies your banner.'
          : `Your last city and your last castle are lost${realm.conqueredBy ? ` to ${game.realms[realm.conqueredBy]!.name}` : ''}.`}{' '}
        At its height your empire held {best} {best === 1 ? 'city' : 'cities'}.
      </p>
    </Modal>
  );
}
