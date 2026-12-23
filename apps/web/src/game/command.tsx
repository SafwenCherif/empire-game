import { useMemo, useState } from 'react';
import {
  aidOffer,
  alliesOfRealm,
  armiesOf,
  armyCannons,
  armySoldiers,
  callStrength,
  castlesOf,
  checkCalls,
  defendersOf,
  formatDate,
  goalPlace,
  inspectPost,
  isWinter,
  journeyFrom,
  judgeArmy,
  mobilise,
  pauseLeft,
  postKey,
  postsOf,
  provincesOf,
  redistribute,
  requestTroops,
  sally,
  scoutDefence,
  splitArmy,
  suggestGarrisons,
  wantedGarrison,
  weakSpot,
  winChance,
  WORLD_RULES,
  type Call,
  type GameState,
  type Journey,
  type MarchPace,
  type MusterGoal,
  type Post,
  type PostInfo,
  type Troops,
} from '@empire/domain';
import { missionText } from './map-tip.js';
import { act, change, getStore, ui, useGame, useStore } from './store.js';
import {
  Amount,
  chance,
  Choice,
  count,
  Icon,
  Modal,
  Order,
  percent,
  plural,
  Row,
  Swatch,
} from './ui.js';

/**
 * The command windows: calling forces together, dividing an army, spreading
 * the garrisons. They all work on the same list of posts, and nothing moves
 * before the player confirms.
 */

const soldiersOf = (list: readonly Troops[]): number =>
  list.reduce((sum, entry) => sum + entry.soldiers, 0);
const cannonsOf = (list: readonly Troops[]): number =>
  list.reduce((sum, entry) => sum + entry.cannons, 0);

const postIcon = (post: Post) =>
  post.kind === 'ARMY'
    ? 'war'
    : post.kind === 'CASTLE'
      ? 'castle'
      : post.kind === 'CAPITAL'
        ? 'power'
        : 'city';

function whereText(game: GameState, info: PostInfo): string {
  if (info.post.kind === 'ARMY') return missionText(game, info.post.id);
  if (info.post.kind === 'CASTLE') {
    return `Castle in ${game.provinces[info.provinceId]!.name}`;
  }
  return info.post.kind === 'CAPITAL'
    ? 'Reserve, ready to march'
    : 'City garrison';
}

export function goalName(game: GameState, goal: MusterGoal): string {
  if (goal.kind === 'MUSTER') return game.provinces[goal.provinceId]!.name;
  if (goal.kind === 'ARMY') return `the ${game.armies[goal.id]?.name ?? ''}`;
  if (goal.kind === 'CASTLE') return game.castles[goal.id]!.name;
  if (goal.kind === 'CITY') return game.provinces[goal.id]!.name;
  return 'the capital';
}

/** Where help has to go to stop an army that marches against the player. */
export function defenceGoal(
  game: GameState,
  armyId: string,
): MusterGoal | null {
  const mission = game.armies[armyId]?.mission;
  if (!mission) return null;
  return mission.castleId &&
    game.provinces[mission.provinceId]!.ownerId !== game.playerId
    ? { kind: 'CASTLE', id: mission.castleId }
    : { kind: 'MUSTER', provinceId: mission.provinceId };
}

export function defend(armyId: string): void {
  const { game } = getStore();
  const goal = game && defenceGoal(game, armyId);
  if (goal) ui.dialog({ kind: 'MOBILISE', goal, threatId: armyId });
}

// ----------------------------------------------------------- calling forces

interface Pick extends Troops {
  key: string;
}

export function Mobilise({
  goal: firstGoal,
  from = [],
  threatId,
  onSent,
  cancel = 'Cancel',
  onClose,
}: {
  goal: MusterGoal;
  from?: Post[];
  threatId?: string;
  onSent?: () => void;
  cancel?: string;
  onClose: () => void;
}) {
  const game = useGame();
  const { version } = useStore();
  const me = game.playerId;
  const threat = threatId ? game.armies[threatId] : undefined;
  const [goal, setGoal] = useState<MusterGoal>(firstGoal);
  const [name, setName] = useState('');
  const [pace, setPace] = useState<MarchPace>(threat ? 'FORCED' : 'STEADY');
  const [picks, setPicks] = useState<Pick[]>(() =>
    from.map((post) => {
      const info = inspectPost(game, me, post);
      return {
        key: postKey(post),
        soldiers: info?.troops.soldiers ?? 0,
        cannons: info?.troops.cannons ?? 0,
      };
    }),
  );
  const posts = useMemo(
    () =>
      postsOf(game, me).filter(
        (info) =>
          info.troops.soldiers + info.troops.cannons > 0 &&
          (goal.kind === 'MUSTER' || postKey(info.post) !== postKey(goal)) &&
          // Whoever already stands in a threatened city defends it anyway.
          !(
            threatId &&
            !info.whole &&
            info.provinceId === goalPlace(game, me, goal)
          ),
      ),
    [game, me, goal, threatId, version],
  );
  const picked = (info: PostInfo): Troops => {
    const pick = picks.find((entry) => entry.key === postKey(info.post));
    return {
      soldiers: Math.min(pick?.soldiers ?? 0, info.troops.soldiers),
      cannons: Math.min(pick?.cannons ?? 0, info.troops.cannons),
    };
  };
  const setPick = (info: PostInfo, next: Partial<Troops>): void => {
    const key = postKey(info.post);
    const before = picked(info);
    const pick: Pick = { key, ...before, ...next };
    if (info.whole && (next.soldiers ?? 0) + (next.cannons ?? 0) > 0) {
      Object.assign(pick, info.troops);
    }
    // Cannons cannot travel alone.
    if (pick.cannons > 0 && pick.soldiers < WORLD_RULES.escort) {
      pick.soldiers = Math.min(info.troops.soldiers, WORLD_RULES.escort);
      if (next.soldiers === 0) pick.cannons = 0;
      if (next.soldiers === 0) pick.soldiers = 0;
    }
    setPicks([...picks.filter((entry) => entry.key !== key), pick]);
  };

  const list = posts.map((info) => {
    const troops = picked(info);
    const asked =
      troops.soldiers + troops.cannons > 0
        ? troops
        : { soldiers: info.troops.soldiers, cannons: info.troops.cannons };
    const road = info.blocked
      ? null
      : journeyFrom(game, me, info.post, goal, asked, pace);
    return { info, troops, road };
  });
  const calls: Call[] = list
    .filter((entry) => entry.troops.soldiers + entry.troops.cannons > 0)
    .map((entry) => ({ from: entry.info.post, ...entry.troops }));
  const problem = checkCalls(game, me, calls, goal);
  const active = list.filter(
    (entry) => entry.troops.soldiers + entry.troops.cannons > 0,
  );
  const last = Math.max(0, ...active.map((entry) => entry.road?.days ?? 0));
  const goalArmy = goal.kind === 'ARMY' ? game.armies[goal.id] : undefined;
  const timedMission =
    threat?.mission ??
    (goalArmy?.mission?.kind === 'ATTACK' ? goalArmy.mission : null);
  const deadline = timedMission
    ? timedMission.arriveDay + WORLD_RULES.battleDays
    : null;
  const inTime = (road: Journey | null): boolean =>
    !!road && (deadline === null || road.arriveDay <= deadline);
  const spare = (info: PostInfo): Troops =>
    info.blocked ||
    (info.post.kind === 'ARMY' && game.armies[info.post.id]!.status === 'SIEGE')
      ? { soldiers: 0, cannons: 0 }
      : { ...info.troops };

  const choose = (test: (entry: (typeof list)[number]) => boolean): void =>
    setPicks(
      list.map((entry) => ({
        key: postKey(entry.info.post),
        ...(entry.road && test(entry)
          ? spare(entry.info)
          : { soldiers: 0, cannons: 0 }),
      })),
    );
  /** Leaves every place the guard it needs, and takes the rest. */
  const chooseSpare = (): void =>
    setPicks(
      list.map((entry) => {
        const free = spare(entry.info);
        const keep =
          entry.info.post.kind === 'ARMY'
            ? 0
            : wantedGarrison(game, entry.info.post);
        const soldiers = Math.max(0, free.soldiers - keep);
        const goes = !!entry.road && inTime(entry.road) && soldiers >= 50;
        return {
          key: postKey(entry.info.post),
          soldiers: goes ? soldiers : 0,
          cannons: goes
            ? Math.floor((free.cannons * soldiers) / Math.max(1, free.soldiers))
            : 0,
        };
      }),
    );

  const warnings = active.flatMap((entry) => {
    const text = weakSpot(game, me, entry.info.post, entry.troops.soldiers);
    return text ? [text] : [];
  });

  const goalInfo = goal.kind === 'MUSTER' ? null : inspectPost(game, me, goal);

  const send = (): void => {
    const result = act((state) =>
      mobilise(
        state,
        me,
        calls,
        goal.kind === 'MUSTER' && name.trim()
          ? { ...goal, name: name.trim() }
          : goal,
        { pace, warId: threat?.warId ?? null },
      ),
    );
    if (!result.ok) return;
    ui.toast(
      'good',
      result.value.lastDay <= game.day
        ? `${count(result.value.soldiers)} soldiers have joined up.`
        : `${count(result.value.soldiers)} soldiers${result.value.cannons ? ` and ${count(result.value.cannons)} cannons` : ''} are on the way. The last arrive on ${formatDate(result.value.lastDay, true)}.`,
    );
    if (threat) {
      change((state) => {
        state.decisions = state.decisions.filter(
          (entry) => entry.kind !== 'THREAT' || entry.armyId !== threat.id,
        );
      });
    }
    const armyId = goal.kind === 'ARMY' ? goal.id : result.value.armyId;
    if (armyId && game.armies[armyId]) ui.select({ kind: 'ARMY', id: armyId });
    onSent?.();
    onClose();
  };

  return (
    <Modal
      wide
      kicker={
        threat
          ? `${game.realms[threat.realmId]!.name} attacks`
          : 'Move soldiers and cannons'
      }
      title={
        threat
          ? `Defend ${goalName(game, goal)}`
          : goal.kind === 'ARMY'
            ? `Reinforce ${goalName(game, goal)}`
            : goal.kind === 'CAPITAL'
              ? 'Return to the capital'
              : goal.kind === 'MUSTER'
                ? 'Gather an army'
                : `Strengthen ${goalName(game, goal)}`
      }
      onClose={onClose}
      footer={
        <>
          <button className="g-button" onClick={onClose}>
            {cancel}
          </button>
          <Order main blocked={problem} onClick={send}>
            Send {count(soldiersOf(calls))} soldiers and{' '}
            {count(cannonsOf(calls))} cannons
          </Order>
        </>
      }
    >
      <div className="g-command">
        <section>
          <div className="g-quick" role="group" aria-label="Quick choices">
            {deadline !== null ? (
              <button onClick={() => choose((entry) => inTime(entry.road))}>
                Everyone who arrives in time
              </button>
            ) : null}
            <button onClick={() => choose(() => true)}>
              All available forces
            </button>
            <button
              title="Every city and castle keeps the guard it needs."
              onClick={chooseSpare}
            >
              Leave garrisons safe
            </button>
            <button
              onClick={() => choose((entry) => entry.info.post.kind === 'ARMY')}
            >
              Field armies only
            </button>
            <button
              onClick={() =>
                choose((entry) => entry.info.post.kind === 'CAPITAL')
              }
            >
              Capital only
            </button>
            <button onClick={() => setPicks([])}>Clear</button>
          </div>
          {list.map(({ info, troops, road }) => (
            <SourceRow
              key={postKey(info.post)}
              game={game}
              info={info}
              troops={troops}
              road={road}
              late={deadline !== null && !!road && !inTime(road)}
              onChange={(next) => setPick(info, next)}
            />
          ))}
          {list.length === 0 ? (
            <p className="g-dim">There is nobody else to call.</p>
          ) : null}
        </section>
        <section className="g-command-side">
          {threat ? (
            <Danger
              game={game}
              threatId={threat.id}
              goal={goal}
              calls={calls.filter((call) =>
                inTime(journeyFrom(game, me, call.from, goal, call, pace)),
              )}
            />
          ) : (
            <GoalPicker
              game={game}
              goal={goal}
              name={name}
              onName={setName}
              onChange={setGoal}
            />
          )}
          <h3>Called up</h3>
          <Row label="Soldiers">{count(soldiersOf(calls))}</Row>
          <Row label="Cannons">{count(cannonsOf(calls))}</Row>
          {goalInfo ? (
            <Row label="Together there">
              {count(goalInfo.troops.soldiers + soldiersOf(calls))} soldiers,{' '}
              {count(goalInfo.troops.cannons + cannonsOf(calls))} cannons
            </Row>
          ) : null}
          {active.length > 0 ? (
            <Row label="The last arrive">
              {last === 0
                ? 'at once'
                : `${formatDate(game.day + last, true)}, in ${plural(last, 'day')}`}
            </Row>
          ) : null}
          <Choice<MarchPace>
            label="Marching pace"
            value={pace}
            options={[
              {
                value: 'CAREFUL',
                label: 'Careful',
                hint: 'Slow; men stay fresh',
              },
              { value: 'STEADY', label: 'Steady' },
              {
                value: 'FORCED',
                label: 'Forced',
                hint: 'Fast; men arrive tired',
              },
            ]}
            onChange={setPace}
          />
          {isWinter(game.day) ? (
            <p className="g-dim">
              It is winter: every road takes a third longer, for your enemies
              too.
            </p>
          ) : null}
          {goalArmy?.status === 'MARCHING' ? (
            <p className="g-dim">
              The {goalArmy.name} is on the march. The columns meet it at{' '}
              {game.provinces[goalPlace(game, me, goal)!]!.name} and follow if
              it moves on.{' '}
              {deadline !== null &&
                'Reach the battle by ' + formatDate(deadline, true) + '.'}
            </p>
          ) : null}
          {warnings.map((text) => (
            <p key={text} className="g-warning">
              {text}
            </p>
          ))}
          {goal.kind === 'ARMY' && !threat ? <Allies armyId={goal.id} /> : null}
        </section>
      </div>
    </Modal>
  );
}

function SourceRow({
  game,
  info,
  troops,
  road,
  late,
  onChange,
}: {
  game: GameState;
  info: PostInfo;
  troops: Troops;
  road: Journey | null;
  late: boolean;
  onChange: (next: Partial<Troops>) => void;
}) {
  const open = troops.soldiers + troops.cannons > 0;
  const shut = info.blocked ?? (road ? null : 'No open road leads there.');
  const besieging =
    info.post.kind === 'ARMY' && game.armies[info.post.id]!.status === 'SIEGE';
  return (
    <div className={`g-source${open ? ' g-source-open' : ''}`}>
      <div className="g-source-head">
        <Icon name={postIcon(info.post)} />
        <span>
          <strong>{info.name}</strong>
          <small>{whereText(game, info)}</small>
        </span>
        <b>
          {count(info.troops.soldiers)}
          <small>{count(info.troops.cannons)} cannons</small>
        </b>
        {shut ? (
          <em className="g-blocked">{shut}</em>
        ) : (
          <>
            <em className={late ? 'g-bad' : undefined}>
              {road!.days === 0
                ? 'already there'
                : `${plural(road!.days, 'day')}${late ? ', too late' : ''}`}
            </em>
            <button
              className="g-button"
              onClick={() =>
                onChange(
                  open
                    ? { soldiers: 0, cannons: 0 }
                    : besieging
                      ? {
                          soldiers: Math.floor(info.troops.soldiers / 2),
                          cannons: 0,
                        }
                      : { ...info.troops },
                )
              }
            >
              {open ? 'Remove' : besieging ? 'Call half' : 'Call all'}
            </button>
          </>
        )}
      </div>
      {open && !shut ? (
        info.whole ? (
          <p className="g-dim">
            It is marching, so it can only be called as a whole. Halt it first
            to divide it.
          </p>
        ) : (
          <>
            <Amount
              label="Soldiers"
              value={troops.soldiers}
              max={info.troops.soldiers}
              step={50}
              onChange={(soldiers) => onChange({ soldiers })}
            />
            {info.troops.cannons > 0 ? (
              <Amount
                label="Cannons"
                value={troops.cannons}
                max={info.troops.cannons}
                onChange={(cannons) => onChange({ cannons })}
              />
            ) : null}
          </>
        )
      ) : null}
    </div>
  );
}

/** Where the called forces go, when the player may still choose. */
function GoalPicker({
  game,
  goal,
  name,
  onName,
  onChange,
}: {
  game: GameState;
  goal: MusterGoal;
  name: string;
  onName: (name: string) => void;
  onChange: (goal: MusterGoal) => void;
}) {
  const me = game.playerId;
  const value =
    goal.kind === 'MUSTER' ? `MUSTER:${goal.provinceId}` : postKey(goal);
  const lands = provincesOf(game, me);
  const read = (text: string): MusterGoal => {
    if (text === 'CAPITAL') return { kind: 'CAPITAL' };
    const at = text.indexOf(':');
    const [kind, id] = [text.slice(0, at), text.slice(at + 1)];
    return kind === 'MUSTER'
      ? { kind, provinceId: id }
      : { kind: kind as 'CITY' | 'CASTLE' | 'ARMY', id };
  };
  return (
    <>
      <h3>Where they go</h3>
      <select
        className="g-select"
        aria-label="Destination"
        value={value}
        onChange={(event) => onChange(read(event.currentTarget.value))}
      >
        <optgroup label="Join an army">
          {armiesOf(game, me)
            .filter(
              (army) =>
                army.role !== 'COLUMN' ||
                (goal.kind === 'ARMY' && goal.id === army.id),
            )
            .map((army) => (
              <option key={army.id} value={`ARMY:${army.id}`}>
                {army.name} ({count(armySoldiers(army))})
              </option>
            ))}
        </optgroup>
        <optgroup label="Form a new army">
          {lands.map((entry) => (
            <option key={entry.id} value={`MUSTER:${entry.id}`}>
              A new army in {entry.name}
            </option>
          ))}
          {goal.kind === 'MUSTER' &&
          !lands.some((entry) => entry.id === goal.provinceId) ? (
            <option value={value}>
              {game.provinces[goal.provinceId]!.name}
            </option>
          ) : null}
        </optgroup>
        <optgroup label="Garrison">
          <option value="CAPITAL">The capital</option>
          {lands
            .filter((entry) => entry.id !== game.realms[me]!.capitalId)
            .map((entry) => (
              <option key={entry.id} value={`CITY:${entry.id}`}>
                City of {entry.name}
              </option>
            ))}
          {castlesOf(game, me).map((castle) => (
            <option key={castle.id} value={`CASTLE:${castle.id}`}>
              {castle.name}
            </option>
          ))}
        </optgroup>
      </select>
      {goal.kind === 'MUSTER' ? (
        <label className="g-name">
          Name of the army
          <input
            type="text"
            maxLength={32}
            placeholder="Chosen for you if left empty"
            value={name}
            onChange={(event) => onName(event.currentTarget.value)}
          />
        </label>
      ) : null}
    </>
  );
}

/** What is coming, who is there, and what the called forces would change. */
function Danger({
  game,
  threatId,
  goal,
  calls,
}: {
  game: GameState;
  threatId: string;
  goal: MusterGoal;
  calls: readonly Call[];
}) {
  const threat = game.armies[threatId]!;
  const enemy = game.realms[threat.realmId]!;
  const mission = threat.mission;
  const castle = mission?.castleId ? game.castles[mission.castleId] : null;
  const place = mission?.provinceId ?? goalPlace(game, game.playerId, goal)!;
  const there = scoutDefence(game, place);
  const pools = castle ? [] : defendersOf(game, game.provinces[place]!);
  const now = castle
    ? castle.garrison
    : {
        soldiers: soldiersOf(pools.map((pool) => pool.troops)),
        cannons: cannonsOf(pools.map((pool) => pool.troops)),
      };
  const danger = judgeArmy(game, threat).strength;
  const help = calls.reduce(
    (sum, call) => sum + callStrength(game, game.playerId, call) * 0.94,
    0,
  );
  const before = winChance(castle ? 0 : there.strength, danger);
  const after = winChance((castle ? 0 : there.strength) + help, danger);
  return (
    <>
      <h3>The threat</h3>
      <Row label="Attacker">
        <Swatch color={enemy.color} /> {enemy.name}
      </Row>
      <Row label="Target">
        {castle?.name ?? `City of ${game.provinces[place]!.name}`}
      </Row>
      <Row label="Enemy army">
        about {count(Math.round(armySoldiers(threat) / 100) * 100)} soldiers,{' '}
        {armyCannons(threat)} cannons
      </Row>
      <Row label="They arrive">
        {mission
          ? `${formatDate(mission.arriveDay, true)}, in ${plural(Math.max(0, mission.arriveDay - game.day), 'day')}`
          : 'now'}
      </Row>
      <Row label="Defenders there now">
        {count(now.soldiers)} soldiers, {now.cannons} cannons
      </Row>
      <Row label="Help that arrives in time">
        {count(soldiersOf(calls))} soldiers, {count(cannonsOf(calls))} cannons
      </Row>
      <div
        className={`g-odds ${after > 0.6 ? 'g-odds-good' : after > 0.35 ? '' : 'g-odds-bad'}`}
      >
        <b>{chance(after)}</b>
        <span>
          {castle
            ? 'chance to beat them in the field before the siege closes.'
            : `chance to hold the city. Without help it is ${chance(before)}.`}
        </span>
      </div>
      <p className="g-dim">
        A battle lasts up to {WORLD_RULES.battleDays} days: columns that come in
        during that time still take part.
      </p>
    </>
  );
}

function Allies({ armyId }: { armyId: string }) {
  const game = useGame();
  const me = game.playerId;
  const allies = alliesOfRealm(game, me);
  if (allies.length === 0) {
    return (
      <>
        <h3>Allies</h3>
        <p className="g-dim">
          You have no allies yet. Friendship above{' '}
          {WORLD_RULES.allianceThreshold} lets you ask for an alliance.
        </p>
      </>
    );
  }
  return (
    <>
      <h3>Allies</h3>
      {allies.map((ally) => {
        const offer = aidOffer(game, ally.id, me);
        const left = pauseLeft(game, 'TROOPS', me, ally.id);
        return (
          <Order
            key={ally.id}
            blocked={
              left > 0
                ? `${ally.name} can be asked again in ${Math.ceil(left / 30)} months.`
                : offer.soldiers <= 0
                  ? offer.reason
                  : null
            }
            note={`They stay soldiers of their own empire and go home after the campaign.`}
            onClick={() =>
              act(
                (state) => requestTroops(state, me, ally.id, armyId),
                `${ally.name} sends ${count(offer.soldiers)} soldiers.`,
              )
            }
          >
            Ask {ally.name} for {count(offer.soldiers)} soldiers
          </Order>
        );
      })}
    </>
  );
}

// ------------------------------------------------------------- dividing one

export function Split({
  armyId,
  onClose,
}: {
  armyId: string;
  onClose: () => void;
}) {
  const game = useGame();
  const army = game.armies[armyId];
  const own = army?.contingents.find((part) => part.realmId === game.playerId);
  const [soldiers, setSoldiers] = useState(() =>
    Math.floor((own?.soldiers ?? 0) / 3),
  );
  const [cannons, setCannons] = useState(() =>
    Math.floor((own?.cannons ?? 0) / 3),
  );
  const [name, setName] = useState('');
  if (!army || !own) return null;
  const share = percent((soldiers / Math.max(1, own.soldiers)) * 100);
  return (
    <Modal
      kicker={game.provinces[army.provinceId]!.name}
      title={`Divide the ${army.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="g-button" onClick={onClose}>
            Cancel
          </button>
          <Order
            main
            blocked={
              soldiers < 100
                ? 'A new army needs at least 100 soldiers.'
                : own.soldiers - soldiers < WORLD_RULES.escort
                  ? `At least ${WORLD_RULES.escort} soldiers must stay with the old army.`
                  : null
            }
            onClick={() => {
              const result = act((state) =>
                splitArmy(state, armyId, { soldiers, cannons }, name),
              );
              if (!result.ok) return;
              ui.toast('good', `The ${result.value.name} is ready for orders.`);
              ui.select({ kind: 'ARMY', id: result.value.id });
              onClose();
            }}
          >
            Form the new army
          </Order>
        </>
      }
    >
      <label className="g-name">
        Name of the new army
        <input
          type="text"
          maxLength={32}
          placeholder="Chosen for you if left empty"
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </label>
      <Amount
        label="Soldiers"
        value={soldiers}
        max={own.soldiers}
        step={50}
        onChange={setSoldiers}
      />
      <Amount
        label="Cannons"
        value={cannons}
        max={own.cannons}
        onChange={setCannons}
      />
      <table className="g-table">
        <thead>
          <tr>
            <th />
            <th>Soldiers</th>
            <th>Cannons</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{army.name} keeps</th>
            <td>{count(own.soldiers - soldiers)}</td>
            <td>{count(own.cannons - cannons)}</td>
          </tr>
          <tr>
            <th scope="row">{name.trim() || 'New army'} gets</th>
            <td>{count(soldiers)}</td>
            <td>{count(cannons)}</td>
          </tr>
        </tbody>
      </table>
      <p className="g-dim">
        The new army also takes {share} of the food and arms, and the powder for
        its cannons.
      </p>
    </Modal>
  );
}

// --------------------------------------------------------------- garrisons

export function Garrisons({ onClose }: { onClose: () => void }) {
  const game = useGame();
  const me = game.playerId;
  const realm = game.realms[me]!;
  const places = postsOf(game, me).filter(
    (info) => info.post.kind === 'CITY' || info.post.kind === 'CASTLE',
  );
  const now = Object.fromEntries(
    places.map((info) => [postKey(info.post), { ...info.troops }]),
  );
  const [wish, setWish] = useState<Record<string, Troops>>(now);
  const wanted = (info: PostInfo): Troops =>
    wish[postKey(info.post)] ?? info.troops;
  const present = places.map((info) => info.troops);
  const planned = places.map(wanted);
  const drawn = {
    soldiers: soldiersOf(planned) - soldiersOf(present),
    cannons: cannonsOf(planned) - cannonsOf(present),
  };
  const spread = (total: number): void => {
    const plan = suggestGarrisons(game, me, total);
    setWish(
      Object.fromEntries(
        places.map((info) => [
          postKey(info.post),
          {
            soldiers: plan[postKey(info.post)] ?? info.troops.soldiers,
            cannons: info.troops.cannons,
          },
        ]),
      ),
    );
  };
  const changed = places.some((info) => {
    const next = wanted(info);
    return (
      next.soldiers !== info.troops.soldiers ||
      next.cannons !== info.troops.cannons
    );
  });
  return (
    <Modal
      wide
      kicker="Cities and castles"
      title="Spread the garrisons"
      onClose={onClose}
      footer={
        <>
          <button className="g-button" onClick={onClose}>
            Cancel
          </button>
          <Order
            main
            blocked={
              !changed
                ? 'Nothing has been changed yet.'
                : drawn.soldiers > realm.reserve.soldiers
                  ? `The capital has only ${count(realm.reserve.soldiers)} soldiers to give.`
                  : drawn.cannons > realm.reserve.cannons
                    ? `The capital has only ${count(realm.reserve.cannons)} cannons to give.`
                    : null
            }
            onClick={() => {
              if (act((state) => redistribute(state, me, wish)).ok) onClose();
            }}
          >
            Send them out
          </Order>
        </>
      }
    >
      {places.length === 0 ? (
        <p>Your capital is your only place so far. Its reserve defends it.</p>
      ) : null}
      <div className="g-quick" role="group" aria-label="Quick choices">
        <button onClick={() => spread(soldiersOf(present))}>
          Spread fairly, borders first
        </button>
        <button
          onClick={() =>
            spread(soldiersOf(present) + Math.floor(realm.reserve.soldiers / 4))
          }
        >
          Add a quarter of the capital’s reserve
        </button>
        <button
          title="Every place keeps the guard it needs; the rest goes to the capital."
          onClick={() =>
            setWish(
              Object.fromEntries(
                places.map((info) => [
                  postKey(info.post),
                  {
                    soldiers: Math.min(
                      info.troops.soldiers,
                      wantedGarrison(game, info.post),
                    ),
                    cannons: info.troops.cannons,
                  },
                ]),
              ),
            )
          }
        >
          Only what is needed
        </button>
        <button onClick={() => setWish(now)}>Undo changes</button>
      </div>
      <table className="g-table g-garrisons">
        <thead>
          <tr>
            <th>Place</th>
            <th>Soldiers now</th>
            <th>Soldiers wanted</th>
            <th>Cannons now</th>
            <th>Cannons wanted</th>
          </tr>
        </thead>
        <tbody>
          {places.map((info) => {
            const key = postKey(info.post);
            const next = wanted(info);
            const put = (part: Partial<Troops>): void =>
              setWish({ ...wish, [key]: { ...next, ...part } });
            const weak = next.soldiers < wantedGarrison(game, info.post);
            const most =
              info.post.kind === 'CASTLE'
                ? WORLD_RULES.castleRoom[game.castles[info.post.id]!.tier]
                : 1e6;
            const field = (
              label: string,
              value: number,
              max: number,
              onValue: (value: number) => void,
            ) => (
              <input
                type="number"
                aria-label={`${label} wanted in ${info.name}`}
                min={0}
                max={max}
                step={label === 'Soldiers' ? 100 : 1}
                value={value}
                disabled={!!info.blocked}
                onChange={(event) =>
                  onValue(
                    Math.max(
                      0,
                      Math.min(
                        max,
                        Math.floor(Number(event.currentTarget.value)) || 0,
                      ),
                    ),
                  )
                }
              />
            );
            return (
              <tr key={key}>
                <th scope="row">
                  <Icon name={postIcon(info.post)} /> {info.name}
                  {info.blocked ? (
                    <small className="g-blocked">{info.blocked}</small>
                  ) : weak ? (
                    <small className="g-warning">
                      Weak: about {count(wantedGarrison(game, info.post))} are
                      needed
                    </small>
                  ) : null}
                </th>
                <td>{count(info.troops.soldiers)}</td>
                <td>
                  {field('Soldiers', next.soldiers, most, (soldiers) =>
                    put({ soldiers }),
                  )}
                </td>
                <td>{count(info.troops.cannons)}</td>
                <td>
                  {field('Cannons', next.cannons, 1e5, (cannons) =>
                    put({ cannons }),
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Row label="In the capital afterwards">
        {count(realm.reserve.soldiers - drawn.soldiers)} soldiers,{' '}
        {count(realm.reserve.cannons - drawn.cannons)} cannons
      </Row>
      <p className="g-dim">
        Men go straight from where there are too many to where there are too
        few, and need time on the road. Columns carry at least{' '}
        {WORLD_RULES.escort} soldiers.
      </p>
    </Modal>
  );
}

// ------------------------------------------------------------ last castle

export function Sally({
  castleId,
  onClose,
}: {
  castleId: string;
  onClose: () => void;
}) {
  const game = useGame();
  const castle = game.castles[castleId]!;
  const [soldiers, setSoldiers] = useState(() =>
    Math.floor(castle.garrison.soldiers * 0.8),
  );
  const [cannons, setCannons] = useState(0);
  return (
    <Modal
      kicker="Your last stronghold"
      title={castle.name}
      onClose={onClose}
      footer={
        <>
          <button className="g-button" onClick={onClose}>
            Cancel
          </button>
          <Order
            main
            blocked={
              soldiers < 100 ? 'An army needs at least 100 soldiers.' : null
            }
            onClick={() => {
              const result = act(
                (state) =>
                  sally(state, state.playerId, castleId, { soldiers, cannons }),
                'The gates open. Your army stands before the walls.',
              );
              if (result.ok) onClose();
            }}
          >
            Lead them out
          </Order>
        </>
      }
    >
      <p>With an army in the field you can retake the city around it.</p>
      <Amount
        label="Soldiers"
        value={Math.min(soldiers, castle.garrison.soldiers)}
        max={castle.garrison.soldiers}
        step={50}
        onChange={setSoldiers}
      />
      <Amount
        label="Cannons"
        value={Math.min(cannons, castle.garrison.cannons)}
        max={castle.garrison.cannons}
        onChange={setCannons}
      />
    </Modal>
  );
}
