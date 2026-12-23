import {
  answer,
  armiesOf,
  armyCannons,
  armySoldiers,
  ARMY_STAT_KEYS,
  callOffAttack,
  coverIn,
  decideMatter,
  defendersOf,
  findMatter,
  findRoute,
  formatDate,
  judgeArmy,
  makePeace,
  militaryOf,
  orderMove,
  PEACE_TEXT,
  raiseArmy,
  reachableProvinces,
  relationOf,
  resolveByEngine,
  scoutDefence,
  sendHome,
  settleBattle,
  sidesOf,
  signAlliance,
  strengthOfPools,
  suggestSupplies,
  travelDays,
  winChance,
  yieldCity,
  type BattleReport,
  type Decision,
  type DefenderPool,
  type GameState,
} from '@empire/domain';
import { NextTargets } from './inspector.js';
import { act, change, closeCampaign, ui, useGame, useStore } from './store.js';
import { Modal, Order, Row, Swatch, chance, count, plural } from './ui.js';

/** The one open question. The clock waits until it has an answer. */
export function Decisions() {
  const game = useGame();
  const { dialog, scene } = useStore();
  const decision = game.decisions[0];
  if (!decision || dialog || scene) return null;
  switch (decision.kind) {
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
                  ui.dialog({ kind: 'REINFORCE', armyId: army.id });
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

function Threat({ decision }: { decision: Of<'THREAT'> }) {
  const game = useGame();
  const me = game.realms[game.playerId]!;
  const army = game.armies[decision.armyId]!;
  const mission = army.mission!;
  const city = game.provinces[decision.provinceId]!;
  const enemy = game.realms[army.realmId]!;
  const soldiers = armySoldiers(army);
  const castle = mission.castleId ? game.castles[mission.castleId]! : null;
  const goal = castle?.name ?? city.name;
  const atCapital = !castle && me.capitalId === city.id;
  const defence = scoutDefence(game, city.id);
  const here = defendersOf(game, city).reduce(
    (sum, pool) => sum + pool.troops.soldiers,
    0,
  );
  const helpers = {
    soldiers: Math.floor((me.reserve.soldiers * 0.7) / 50) * 50,
    cannons: Math.floor(me.reserve.cannons * 0.7),
  };
  const route =
    me.capitalId && !atCapital
      ? findRoute(game, me.id, me.capitalId, city.id)
      : null;
  const days = route
    ? travelDays(route, helpers.soldiers, helpers.cannons, 'FORCED')
    : 0;
  const left = mission.arriveDay - game.day;
  const near = armiesOf(game, me.id)
    .filter(
      (entry) => entry.status === 'CAMPED' && entry.provinceId !== city.id,
    )
    .flatMap((entry) => {
      const road = findRoute(game, me.id, entry.provinceId, city.id);
      if (!road) return [];
      const time = travelDays(
        road,
        armySoldiers(entry),
        armyCannons(entry),
        'FORCED',
      );
      return time <= left ? [{ entry, time }] : [];
    });
  const strength = judgeArmy(game, army).strength;
  return (
    <Modal
      kicker={formatDate(game.day, true)}
      title={
        castle
          ? `${enemy.name} marches to besiege ${goal}`
          : `${enemy.name} marches on ${goal}`
      }
      footer={
        <Order main onClick={() => close(decision.id)}>
          {atCapital ? 'We are ready' : 'Trust the garrison'}
        </Order>
      }
    >
      <Row label="Enemy army">
        about {count(Math.round(soldiers / 100) * 100)} soldiers,{' '}
        {armyCannons(army)} cannons
      </Row>
      <Row label="They arrive">
        {formatDate(mission.arriveDay, true)}, in {plural(left, 'day')}
      </Row>
      <Row label={`Defenders in ${goal}`}>
        {count(castle ? castle.garrison.soldiers : here)}
      </Row>
      {castle ? (
        <p>
          A castle can hold out for months. An army camped in {city.name} stops
          the enemy before the siege begins; one sent later can still break it.
        </p>
      ) : (
        <Row
          label="They would hold"
          tone={winChance(defence.strength, strength) > 0.5 ? 'good' : 'bad'}
        >
          {chance(winChance(defence.strength, strength))} of such attacks
        </Row>
      )}
      {atCapital ? (
        <p>
          This is your capital: the whole reserve of{' '}
          {count(me.reserve.soldiers)} soldiers will fight for it.
        </p>
      ) : (
        <Order
          blocked={
            !route
              ? 'No road from the capital is open.'
              : helpers.soldiers < 300
                ? 'The reserve is too small to help.'
                : days > left
                  ? `Even on a forced march the reserve needs ${days} days.`
                  : null
          }
          note={
            route && route.km > 0
              ? `A forced march of ${plural(days, 'day')}. They arrive tired, but in time.`
              : 'They camp outside the walls at once and bar the way.'
          }
          onClick={() => {
            const result = act((state) => {
              const raised = raiseArmy(state, me.id, {
                ...helpers,
                ...suggestSupplies(me, helpers.soldiers, helpers.cannons, 2),
                pace: 'FORCED',
              });
              if (!raised.ok) return raised;
              return orderMove(state, raised.value.id, city.id);
            }, 'The reserve is on the road.');
            if (result.ok) close(decision.id);
          }}
        >
          Send {count(helpers.soldiers)} soldiers and {helpers.cannons} cannons
          from the capital
        </Order>
      )}
      {near.map(({ entry, time }) => (
        <Order
          key={entry.id}
          note={`${count(armySoldiers(entry))} soldiers, there in ${time} days.`}
          onClick={() => {
            const result = act((state) => {
              state.armies[entry.id]!.pace = 'FORCED';
              return orderMove(state, entry.id, city.id);
            }, `The ${entry.name} turns towards ${city.name}.`);
            if (result.ok) close(decision.id);
          }}
        >
          Send the {entry.name}
        </Order>
      ))}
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
