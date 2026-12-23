import { useState } from 'react';
import {
  aidOffer,
  alliesOfRealm,
  armiesOf,
  armyCannons,
  armySoldiers,
  dailyFood,
  findRoute,
  forecastMarch,
  formatDate,
  judgeArmy,
  militaryOf,
  oddsAgainst,
  orderAttack,
  orderSiege,
  pauseLeft,
  raiseArmy,
  recallGarrison,
  requestTroops,
  reserveStrength,
  sally,
  scoutDefence,
  sendGarrison,
  sendHome,
  sendReinforcements,
  siegeOutlook,
  suggestSupplies,
  travelDays,
  warBetween,
  WORLD_RULES,
  type Levy,
  type MarchPace,
  type RationPolicy,
} from '@empire/domain';
import {
  act,
  closeCampaign,
  downloadCampaign,
  saveNow,
  ui,
  useGame,
  useStore,
} from './store.js';
import {
  Choice,
  Icon,
  Modal,
  Order,
  Row,
  Slider,
  Swatch,
  chance,
  count,
  percent,
  plural,
} from './ui.js';

export function Dialogs() {
  const { dialog } = useStore();
  if (!dialog) return null;
  const close = (): void => ui.dialog(null);
  if (dialog.kind === 'ATTACK') {
    return (
      <AttackPlanner
        key={dialog.provinceId + (dialog.castleId ?? '')}
        {...dialog}
        onClose={close}
      />
    );
  }
  if (dialog.kind === 'REINFORCE') {
    return <Reinforce armyId={dialog.armyId} onClose={close} />;
  }
  if (dialog.kind === 'GARRISON') {
    return <Garrison {...dialog} onClose={close} />;
  }
  if (dialog.kind === 'HELP') return <Help onClose={close} />;
  return <Menu onClose={close} />;
}

/** Sliders for soldiers, guns and supplies, never beyond what exists. */
function LevyForm({
  levy,
  onChange,
  monthsOut,
}: {
  levy: Levy;
  onChange: (levy: Levy) => void;
  monthsOut: number;
}) {
  const game = useGame();
  const realm = game.realms[game.playerId]!;
  const { reserve, store } = realm;
  const [byHand, setByHand] = useState(false);
  const resize = (soldiers: number, cannons: number): void =>
    onChange({
      ...levy,
      soldiers,
      cannons,
      ...(byHand ? {} : suggestSupplies(realm, soldiers, cannons, monthsOut)),
    });
  return (
    <div className="g-levy">
      <Slider
        label="Soldiers"
        value={levy.soldiers}
        max={Math.floor(reserve.soldiers / 50) * 50}
        step={50}
        display={`${count(levy.soldiers)} of ${count(reserve.soldiers)}`}
        onChange={(soldiers) => resize(soldiers, levy.cannons)}
      />
      <Slider
        label="Cannons"
        value={levy.cannons}
        max={reserve.cannons}
        display={`${levy.cannons} of ${reserve.cannons}`}
        onChange={(cannons) => resize(levy.soldiers, cannons)}
      />
      {byHand ? (
        <>
          <Slider
            label="Food"
            value={levy.food}
            max={Math.floor(store.food)}
            step={50}
            display={`${count(levy.food)} of ${count(store.food)}`}
            onChange={(food) => onChange({ ...levy, food })}
          />
          <Slider
            label="Gunpowder"
            value={levy.powder}
            max={Math.floor(store.powder)}
            step={10}
            display={`${count(levy.powder)} of ${count(store.powder)}`}
            onChange={(powder) => onChange({ ...levy, powder })}
          />
          <Slider
            label="Sets of arms"
            value={levy.equipment}
            max={Math.floor(store.equipment)}
            step={50}
            display={`${count(levy.equipment)} of ${count(store.equipment)}`}
            onChange={(equipment) => onChange({ ...levy, equipment })}
          />
        </>
      ) : (
        <p className="g-supplies">
          The wagons carry {count(levy.food)} food, {count(levy.powder)}{' '}
          gunpowder and {count(levy.equipment)} sets of arms.
          <button className="g-link" onClick={() => setByHand(true)}>
            Set by hand
          </button>
        </p>
      )}
    </div>
  );
}

const NEW = 'NEW';

function AttackPlanner({
  provinceId,
  castleId,
  armyId,
  onClose,
}: {
  provinceId: string;
  castleId: string | null;
  armyId?: string;
  onClose: () => void;
}) {
  const game = useGame();
  const { films } = useStore();
  const me = game.realms[game.playerId]!;
  const target = game.provinces[provinceId]!;
  const castle = castleId ? game.castles[castleId]! : null;
  const enemy = game.realms[castle?.ownerId ?? target.ownerId]!;
  const war = warBetween(game, me.id, enemy.id);
  const idle = armiesOf(game, me.id).filter((army) => army.status === 'CAMPED');
  const canLevy = !!me.capitalId && me.reserve.soldiers >= 100;
  const monthsOut = castle ? 5 : 3;
  const [chosen, setChosen] = useState<string>(() =>
    armyId && idle.some((army) => army.id === armyId)
      ? armyId
      : canLevy
        ? NEW
        : (idle[0]?.id ?? NEW),
  );
  const [levy, setLevy] = useState<Levy>(() => {
    const soldiers = Math.floor((me.reserve.soldiers * 0.8) / 50) * 50;
    const cannons = me.reserve.cannons;
    return {
      soldiers,
      cannons,
      ...suggestSupplies(me, soldiers, cannons, monthsOut),
      king: true,
      pace: 'STEADY',
      rations: 'FULL',
    };
  });
  const army = chosen === NEW ? undefined : game.armies[chosen];
  const troops = army
    ? { soldiers: armySoldiers(army), cannons: armyCannons(army) }
    : levy;
  const pace: MarchPace = army?.pace ?? levy.pace ?? 'STEADY';
  const from = army?.provinceId ?? me.capitalId;
  const ownGround = target.ownerId === me.id;
  const route =
    from && castle && ownGround
      ? findRoute(game, me.id, from, provinceId)
      : null;
  const march = !from
    ? null
    : castle && ownGround
      ? route && {
          km: route.km,
          days: travelDays(route, troops.soldiers, troops.cannons, pace),
          naval: false,
          path: route.path,
        }
      : forecastMarch(game, me.id, from, provinceId, troops, pace);
  const scouts = scoutDefence(game, provinceId);
  const strength = army
    ? judgeArmy(game, army).strength
    : reserveStrength(game, me.id, troops);
  const odds = oddsAgainst(strength, scouts);
  const outlook = castle
    ? siegeOutlook(game, castle.id, troops.soldiers)
    : null;
  const food = army?.food ?? levy.food;
  const perDay = army
    ? dailyFood(army)
    : (levy.soldiers * WORLD_RULES.fieldRation) / WORLD_RULES.daysPerMonth;
  const foodDays = food / Math.max(0.01, perDay * 0.75);
  const warnings: string[] = [];
  if (march && foodDays < march.days + 5) {
    warnings.push(
      `Food for ${Math.floor(foodDays)} days, but the march alone takes ${march.days}. The men would go hungry.`,
    );
  }
  if (castle && foodDays - (march?.days ?? 0) < 50) {
    warnings.push('A siege often lasts two months or more. Bring more food.');
  }
  const powder = army?.powder ?? levy.powder;
  if (
    troops.cannons > 0 &&
    powder < troops.cannons * WORLD_RULES.powderPerBattle
  ) {
    warnings.push('There is not enough gunpowder to fire every cannon.');
  }
  if (!army && me.reserve.soldiers - levy.soldiers < 1500) {
    warnings.push('Your capital will be left with almost no reserve.');
  }
  const enemyTotal = militaryOf(game, enemy.id).total;

  const go = (): void => {
    let started = '';
    const result = act((state) => {
      let marching = army ? state.armies[army.id] : undefined;
      if (!marching) {
        const raised = raiseArmy(state, me.id, levy);
        if (!raised.ok) return raised;
        marching = raised.value;
      }
      const order = castle
        ? orderSiege(state, marching.id, castle.id)
        : orderAttack(state, marching.id, provinceId);
      // An order that cannot be carried out sends the new army straight back.
      if (!order.ok && !army) sendHome(state, marching);
      started = marching.id;
      return order;
    });
    if (!result.ok) return;
    ui.dialog(null);
    ui.select({ kind: 'ARMY', id: started });
    if (!army && levy.king && films)
      ui.scene({ kind: 'PARADE', armyId: started });
    else ui.speed('FAST');
  };

  return (
    <Modal
      wide
      kicker={castle ? `Siege in ${target.name}` : `Attack on ${enemy.name}`}
      title={castle?.name ?? target.name}
      onClose={onClose}
      footer={
        <>
          <button className="g-button" onClick={onClose}>
            Not now
          </button>
          <Order
            main
            blocked={
              !from
                ? 'You have no capital and no army to send.'
                : !march
                  ? 'No friendly road leads there.'
                  : troops.soldiers < 100
                    ? 'An army needs at least 100 soldiers.'
                    : null
            }
            onClick={go}
          >
            {war ? 'March' : `Declare war on ${enemy.name} and march`}
          </Order>
        </>
      }
    >
      <div className="g-columns">
        <section>
          <h3>Who marches</h3>
          <div className="g-forces">
            {canLevy ? (
              <button
                className="g-line"
                aria-pressed={chosen === NEW}
                onClick={() => setChosen(NEW)}
              >
                <Icon name="soldiers" />
                <span>
                  A new army from the capital
                  <small>{count(me.reserve.soldiers)} in reserve</small>
                </span>
              </button>
            ) : null}
            {idle.map((entry) => (
              <button
                key={entry.id}
                className="g-line"
                aria-pressed={chosen === entry.id}
                onClick={() => setChosen(entry.id)}
              >
                <Swatch color={me.color} />
                <span>
                  {entry.name}
                  <small>
                    in {game.provinces[entry.provinceId]!.name}, condition{' '}
                    {judgeArmy(game, entry).condition}
                  </small>
                </span>
                <b>{count(armySoldiers(entry))}</b>
              </button>
            ))}
          </div>
          {army ? (
            <>
              <Row label="Soldiers">{count(troops.soldiers)}</Row>
              <Row label="Cannons">{troops.cannons}</Row>
              <Row label="Food">
                {count(army.food)}, {Math.floor(foodDays)} days
              </Row>
              <Row label="Gunpowder">{count(army.powder)}</Row>
            </>
          ) : (
            <>
              <LevyForm levy={levy} onChange={setLevy} monthsOut={monthsOut} />
              <Choice<MarchPace>
                label="Marching pace"
                value={levy.pace ?? 'STEADY'}
                options={[
                  { value: 'CAREFUL', label: 'Careful' },
                  { value: 'STEADY', label: 'Steady' },
                  { value: 'FORCED', label: 'Forced' },
                ]}
                onChange={(next) => setLevy({ ...levy, pace: next })}
              />
              <Choice<RationPolicy>
                label="Rations"
                value={levy.rations ?? 'FULL'}
                options={[
                  { value: 'HALF', label: 'Half' },
                  { value: 'FULL', label: 'Full' },
                  { value: 'GENEROUS', label: 'Generous' },
                ]}
                onChange={(next) => setLevy({ ...levy, rations: next })}
              />
              <label className="g-check">
                <input
                  type="checkbox"
                  checked={!!levy.king}
                  onChange={(event) =>
                    setLevy({ ...levy, king: event.currentTarget.checked })
                  }
                />
                The king rides with them (higher morale, but he can fall)
              </label>
            </>
          )}
        </section>
        <section>
          <h3>What awaits them</h3>
          {castle ? (
            <>
              <Row label="Garrison">
                about {count(castle.garrison.soldiers)}
              </Row>
              <Row label="Walls">
                {castle.defense} of 10, {percent(castle.wall)} standing
              </Row>
              <p>{outlook!.text}</p>
              <p className="g-dim">
                About {count(outlook!.needed)} soldiers could storm it today.
                Cannons open a breach and lower that number.
              </p>
            </>
          ) : (
            <>
              <Row label="Defenders">about {count(scouts.soldiers)}</Row>
              <Row label="Cannons">about {scouts.cannons}</Row>
              <div
                className={`g-odds ${odds > 0.6 ? 'g-odds-good' : odds > 0.35 ? '' : 'g-odds-bad'}`}
              >
                <b>{chance(odds)}</b>
                <span>of such battles are won</span>
              </div>
              <p className="g-dim">
                This counts who is there now. {enemy.name} has about{' '}
                {count(Math.round(enemyTotal / 500) * 500)} soldiers in all and
                may send help before you arrive.
              </p>
              {target.castleIds.some(
                (id) => game.castles[id]!.ownerId === target.ownerId,
              ) ? (
                <p>
                  The city’s castle will not fall with it:{' '}
                  {target.castleIds
                    .filter(
                      (id) => game.castles[id]!.ownerId === target.ownerId,
                    )
                    .map((id) => game.castles[id]!.name)
                    .join(', ')}
                  .
                </p>
              ) : null}
            </>
          )}
          <h3>The road</h3>
          {march ? (
            <>
              <Row label="Distance">{count(march.km)} km</Row>
              <Row label="Arrives">
                {formatDate(game.day + march.days, true)}, in{' '}
                {plural(march.days, 'day')}
              </Row>
              <p className="g-dim">
                {march.path.map((id) => game.provinces[id]!.name).join(' → ')}
                {march.naval
                  ? '. The last step is a landing from the sea.'
                  : ''}
              </p>
            </>
          ) : (
            <p className="g-blocked">No friendly road leads there.</p>
          )}
          {warnings.map((warning) => (
            <p key={warning} className="g-warning">
              {warning}
            </p>
          ))}
        </section>
      </div>
    </Modal>
  );
}

function Reinforce({
  armyId,
  onClose,
}: {
  armyId: string;
  onClose: () => void;
}) {
  const game = useGame();
  const me = game.realms[game.playerId]!;
  const army = game.armies[armyId];
  const allies = alliesOfRealm(game, me.id);
  const [levy, setLevy] = useState<Levy>(() => {
    const soldiers = Math.min(
      Math.floor((me.reserve.soldiers * 0.5) / 50) * 50,
      20_000,
    );
    return {
      soldiers,
      cannons: 0,
      ...suggestSupplies(me, soldiers, 0, 4),
    };
  });
  if (!army) return null;
  const goal =
    army.status === 'MARCHING' && army.mission
      ? army.mission.provinceId
      : army.provinceId;
  const route = me.capitalId
    ? findRoute(game, me.id, me.capitalId, goal, { lastStepOpen: true })
    : null;
  const days = route
    ? travelDays(route, levy.soldiers, levy.cannons, 'STEADY')
    : 0;
  return (
    <Modal
      wide
      kicker={`${army.name}, ${count(armySoldiers(army))} soldiers`}
      title="Reinforcements and supplies"
      onClose={onClose}
      footer={
        <button className="g-button" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="g-columns">
        <section>
          <h3>From your capital</h3>
          <LevyForm levy={levy} onChange={setLevy} monthsOut={4} />
          {route ? (
            <Row label="Arrives">
              {formatDate(game.day + days, true)}, in {plural(days, 'day')}
            </Row>
          ) : null}
          <Order
            main
            blocked={
              !me.capitalId
                ? 'You have no capital to send them from.'
                : !route
                  ? 'No open road leads from the capital to this army.'
                  : levy.soldiers < 50
                    ? 'A convoy needs at least 50 soldiers to guard the road.'
                    : null
            }
            note="They leave the reserve now and are not lost if the army moves: they follow it."
            onClick={() => {
              const result = act(
                (state) => sendReinforcements(state, me.id, armyId, levy),
                `${count(levy.soldiers)} soldiers are on their way.`,
              );
              if (result.ok) onClose();
            }}
          >
            Send them
          </Order>
        </section>
        <section>
          <h3>From your allies</h3>
          {allies.length === 0 ? (
            <p className="g-dim">
              You have no allies yet. Friendship above{' '}
              {WORLD_RULES.allianceThreshold} lets you ask for an alliance.
            </p>
          ) : null}
          {allies.map((ally) => {
            const offer = aidOffer(game, ally.id, me.id);
            const left = pauseLeft(game, 'TROOPS', me.id, ally.id);
            return (
              <div key={ally.id} className="g-ally">
                <strong>
                  <Swatch color={ally.color} /> {ally.name}
                </strong>
                <p>
                  {offer.soldiers > 0
                    ? `${count(offer.soldiers)} soldiers, ${offer.cannons} cannons, ${count(offer.food)} food, ${count(offer.powder)} gunpowder. `
                    : ''}
                  {offer.reason}
                </p>
                <Order
                  blocked={
                    left > 0
                      ? `They can be asked again in ${Math.ceil(left / 30)} months.`
                      : offer.soldiers <= 0
                        ? offer.reason
                        : null
                  }
                  note="They stay soldiers of their own empire and go home after the campaign."
                  onClick={() =>
                    act(
                      (state) => requestTroops(state, me.id, ally.id, armyId),
                      `${ally.name} sends ${count(offer.soldiers)} soldiers.`,
                    )
                  }
                >
                  Ask for help
                </Order>
              </div>
            );
          })}
        </section>
      </div>
    </Modal>
  );
}

function Garrison({
  provinceId,
  castleId,
  onClose,
}: {
  provinceId: string;
  castleId: string | null;
  onClose: () => void;
}) {
  const game = useGame();
  const me = game.realms[game.playerId]!;
  const place = castleId
    ? game.castles[castleId]!
    : game.provinces[provinceId]!;
  const last = !me.capitalId && castleId !== null;
  const [mode, setMode] = useState<'SEND' | 'RECALL'>(last ? 'RECALL' : 'SEND');
  const source = mode === 'SEND' ? me.reserve : place.garrison;
  const [soldiers, setSoldiers] = useState(() =>
    last ? Math.floor((place.garrison.soldiers * 0.8) / 50) * 50 : 500,
  );
  const [cannons, setCannons] = useState(0);
  const men = Math.min(soldiers, source.soldiers);
  const guns = Math.min(cannons, source.cannons);
  const troops = { soldiers: men, cannons: guns };
  return (
    <Modal
      kicker={last ? 'Your last stronghold' : 'Garrison'}
      title={place.name}
      onClose={onClose}
      footer={
        <>
          <button className="g-button" onClick={onClose}>
            Cancel
          </button>
          <Order
            main
            blocked={
              men < 1
                ? 'Choose how many soldiers.'
                : last && men < 100
                  ? 'An army needs at least 100 soldiers.'
                  : null
            }
            onClick={() => {
              const result = act<unknown>(
                (state) =>
                  last
                    ? sally(state, me.id, castleId!, troops)
                    : mode === 'SEND'
                      ? sendGarrison(
                          state,
                          me.id,
                          { provinceId, castleId },
                          troops,
                        )
                      : recallGarrison(
                          state,
                          me.id,
                          { provinceId, castleId },
                          troops,
                        ),
                last
                  ? 'The gates open. Your army stands before the walls.'
                  : mode === 'SEND'
                    ? 'The soldiers are on their way.'
                    : 'The soldiers are on their way to the capital.',
              );
              if (result.ok) onClose();
            }}
          >
            {last ? 'Lead them out' : mode === 'SEND' ? 'Send' : 'Recall'}
          </Order>
        </>
      }
    >
      <p>
        {place.garrison.soldiers.toLocaleString('en')} soldiers and{' '}
        {place.garrison.cannons} cannons hold {place.name}.{' '}
        {last
          ? 'With an army in the field you can retake the city around it.'
          : `${count(me.reserve.soldiers)} soldiers wait in the capital.`}
      </p>
      {last ? null : (
        <Choice
          label="Order"
          value={mode}
          options={[
            { value: 'SEND', label: 'Send from the reserve' },
            { value: 'RECALL', label: 'Recall to the capital' },
          ]}
          onChange={setMode}
        />
      )}
      <Slider
        label="Soldiers"
        value={men}
        max={source.soldiers}
        step={50}
        display={`${count(men)} of ${count(source.soldiers)}`}
        onChange={setSoldiers}
      />
      <Slider
        label="Cannons"
        value={guns}
        max={source.cannons}
        display={`${guns} of ${source.cannons}`}
        onChange={setCannons}
      />
    </Modal>
  );
}

function Menu({ onClose }: { onClose: () => void }) {
  const { films, saveError } = useStore();
  return (
    <Modal title="Menu" onClose={onClose}>
      <p className="g-dim">
        {saveError ??
          'Your campaign is saved in this browser at the end of every month.'}
      </p>
      <Order
        onClick={() => {
          if (saveNow()) ui.toast('good', 'Campaign saved.');
        }}
      >
        Save now
      </Order>
      <Order
        note="A file you can keep, move to another computer, or load later."
        onClick={downloadCampaign}
      >
        Save to a file
      </Order>
      <label className="g-check">
        <input
          type="checkbox"
          checked={films}
          onChange={(event) => ui.films(event.currentTarget.checked)}
        />
        Play the films of the king’s march-out and of landings from the sea
      </label>
      <Order onClick={() => ui.dialog({ kind: 'HELP' })}>How to play</Order>
      <Order
        note="Saves first. You can continue from the start screen."
        onClick={closeCampaign}
      >
        Leave to the start screen
      </Order>
    </Modal>
  );
}

function Help({ onClose }: { onClose: () => void }) {
  return (
    <Modal wide title="How to play" onClose={onClose}>
      <div className="g-help">
        <section>
          <h3>Time</h3>
          <p>
            The clock at the top right runs the whole world. Pause with Space,
            choose a speed with 1, 2 and 3, or press M to skip to the end of the
            month. Time stops by itself whenever you have to decide something.
          </p>
        </section>
        <section>
          <h3>Every month</h3>
          <p>
            Taxes come in and your budget is spent: 40% on the military, 30% on
            your people and 30% into the treasury, until you change it. New
            soldiers and cannons gather in your capital, even while you are at
            war.
          </p>
        </section>
        <section>
          <h3>Conquest</h3>
          <p>
            You can only attack land that touches yours, or that lies across a
            strait or a sea lane from one of your ports. Such land is outlined
            in orange. Every city you take opens the way to its neighbours. An
            empire falls when its last city and its last castle are yours.
          </p>
        </section>
        <section>
          <h3>Armies</h3>
          <p>
            Soldiers are never created for a battle. An army is taken from your
            reserve, eats from its own wagons, and goes on with whoever
            survives. After a battle you can march on, rest, send for
            reinforcements or go home.
          </p>
        </section>
        <section>
          <h3>Castles</h3>
          <p>
            A castle keeps 70% of its region’s soldiers, gold and guns, and does
            not fall with the city. Besiege it: bring cannons, powder and food.
            Sieges go on with the clock, or you command them yourself.
          </p>
        </section>
        <section>
          <h3>Friends</h3>
          <p>
            Envoys and gifts raise friendship. Above 75 you can ask for an
            alliance; allies lend you real soldiers from their own reserve and
            get the survivors back.
          </p>
        </section>
      </div>
    </Modal>
  );
}
