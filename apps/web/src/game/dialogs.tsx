import { SoundSettings } from './campaign-audio.js';
import { cue } from './audio.js';
import { Indicators } from './top-bar.js';
import { Search } from './navigation.js';
import { useState } from 'react';
import {
  armiesOf,
  armyCannons,
  armySoldiers,
  dailyFood,
  findRoute,
  forecastMarch,
  formatDate,
  isWinter,
  judgeArmy,
  attackEstimate,
  levyStrength,
  defaultExpedition,
  patrolCost,
  sendScouts,
  advanceUntil,
  orderAttack,
  orderSiege,
  raiseArmy,
  sendHome,
  siegeOutlook,
  suggestSupplies,
  travelDays,
  warBetween,
  WORLD_RULES,
  type Levy,
  type MarchPace,
  type RationPolicy,
} from '@empire/domain';
import { Garrisons, Mobilise, Sally, Split } from './command.js';
import {
  act,
  closeCampaign,
  downloadCampaign,
  saveNow,
  ui,
  useGame,
  useStore,
} from './store.js';
import { missionText } from './map-tip.js';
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
  if (dialog.kind === 'SEARCH') return <Search />;
  if (dialog.kind === 'STATS') return <Indicators />;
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
  if (dialog.kind === 'MOBILISE') {
    return (
      <Mobilise key={JSON.stringify(dialog.goal)} {...dialog} onClose={close} />
    );
  }
  if (dialog.kind === 'SPLIT') {
    return <Split armyId={dialog.armyId} onClose={close} />;
  }
  if (dialog.kind === 'GARRISONS') return <Garrisons onClose={close} />;
  if (dialog.kind === 'SALLY') {
    return <Sally castleId={dialog.castleId} onClose={close} />;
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
  const idle = armiesOf(game, me.id)
    .filter(
      (army) =>
        army.role !== 'COLUMN' &&
        (army.status === 'CAMPED' || army.status === 'MARCHING'),
    )
    .sort((a, b) => armySoldiers(b) - armySoldiers(a));
  const canLevy = !!me.capitalId && me.reserve.soldiers >= 100;
  const monthsOut = castle ? 5 : 3;
  const [chosen, setChosen] = useState<string>(() =>
    armyId && idle.some((army) => army.id === armyId)
      ? armyId
      : // An army that already stands is used before another one is raised.
        (idle.find((army) => army.status === 'CAMPED')?.id ??
        (canLevy ? NEW : (idle[0]?.id ?? NEW))),
  );
  const [levy, setLevy] = useState<Levy>(() => {
    const { soldiers, cannons } = defaultExpedition(game).levy;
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
          days: travelDays(
            route,
            troops.soldiers,
            troops.cannons,
            pace,
            isWinter(game.day),
          ),
          naval: false,
          path: route.path,
        }
      : forecastMarch(game, me.id, from, provinceId, troops, pace);

  const strength = army
    ? judgeArmy(game, army).strength
    : levyStrength(game, levy);
  const info =
    !castle && march
      ? attackEstimate(game, provinceId, strength, march.days)
      : null;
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
  const patrol = game.intelligence?.patrol;
  function scout() {
    const result = act((state) => {
      const sent = sendScouts(state, provinceId);
      if (sent.ok) advanceUntil(state, patrolCost.days);
      return sent;
    });
    if (!result.ok) return;
    cue('horse');
    ui.speed('PAUSED');
    if (
      game.decisions.length ||
      target.ownerId === me.id ||
      game.ending === 'DEFEAT'
    )
      onClose();
    saveNow();
    ui.toast(
      'info',
      game.intelligence?.patrol
        ? 'Patrol underway. Resume time after the decision.'
        : 'Patrol back. Review the updated attack plan.',
    );
  }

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
                  Raise a new army in the capital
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
                    {missionText(game, entry.id)}, condition{' '}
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
              <Order
                note="Call men and cannons from the capital, garrisons or other armies first."
                onClick={() =>
                  ui.dialog({
                    kind: 'MOBILISE',
                    goal: { kind: 'ARMY', id: army.id },
                  })
                }
              >
                Reinforce it first
              </Order>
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
              {info ? (
                <>
                  <p>
                    {formatDate(info.day, true)} · {info.source}
                  </p>
                  <Row label="Reported garrison">
                    ~{count(info.local.soldiers)} · {info.local.cannons} guns
                  </Row>
                  <div className="g-odds">
                    <b>{chance(info.odds)}</b>
                    <span>
                      against local defenders alone, at departure strength
                    </span>
                  </div>
                  <p>
                    {info.relief ? (
                      <>
                        <strong>{chance(info.relief.odds)} with relief</strong>{' '}
                        · +{count(info.relief.soldiers)} within{' '}
                        {info.relief.days} days at forced pace.
                      </>
                    ) : (
                      'No relief in the observed scenario.'
                    )}
                  </p>
                  <p className="g-dim">
                    After one day, 75% of the capital and half of nearby posts
                    could march. Help can join up to {WORLD_RULES.battleDays}{' '}
                    days into battle. Other forces and march fatigue may change
                    the odds.
                  </p>
                </>
              ) : (
                <p>No estimate available.</p>
              )}
              <Order
                blocked={
                  patrol
                    ? 'Patrol due ' + formatDate(patrol.due, true)
                    : me.store.food < patrolCost.food
                      ? 'Not enough food.'
                      : null
                }
                note="Time advances. Refreshes the report and extends the watch for seven days."
                onClick={scout}
              >
                Send scouts · {patrolCost.days} days · {patrolCost.food} food
              </Order>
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

function Menu({ onClose }: { onClose: () => void }) {
  const { films, saveError } = useStore();
  return (
    <Modal title="Menu" onClose={onClose}>
      <SoundSettings />
      <p className="g-dim">
        {saveError ??
          'Your campaign is saved in this browser at the end of every month.'}
      </p>
      <Order
        onClick={() => {
          if (saveNow()) {
            cue('seal');
            ui.toast('good', 'Campaign saved.');
          }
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
            Your empire has one body of soldiers, spread over armies, the
            capital, cities and castles. The Military panel shows all of them.
            “Gather forces” calls any number of men and cannons from any of
            these places to one point; they need time on the road. Armies can be
            divided, joined, renamed and turned around at any time.
          </p>
        </section>
        <section>
          <h3>Castles</h3>
          <p>
            A castle keeps 70% of its region’s soldiers, gold and guns, and does
            not fall with the city: beaten defenders can shut themselves up in
            it. Bring cannons, powder and food. When a siege begins you can go
            there and command it week by week, from either side of the wall.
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
