import {
  alliesOfRealm,
  areAlliedRealms,
  armiesOf,
  armySoldiers,
  ARMY_STAT_KEYS,
  canAttack,
  castleAccess,
  castlesOf,
  dailyFood,
  formatDate,
  judgeArmy,
  liftSiege,
  mergeArmies,
  militaryOf,
  oddsAgainst,
  orderRelief,
  planMonth,
  populationOf,
  powerOf,
  provinceMonth,
  provincesOf,
  raiseArmy,
  relationLabel,
  relationOf,
  reserveStrength,
  scoutDefence,
  sendHome,
  setLocalTaxes,
  siegeOutlook,
  suggestSupplies,
  warBetween,
  winChance,
  WORLD_RULES,
  type GameState,
  type Province,
  type TaxRates,
} from '@empire/domain';
import { missionText } from './map-tip.js';
import { act, change, ui, useGame, useStore } from './store.js';
import {
  chance,
  Choice,
  count,
  Icon,
  Meter,
  Order,
  percent,
  Row,
  Slider,
  Swatch,
} from './ui.js';

const LINKS = {
  LAND: 'by land',
  STRAIT: 'across a strait',
  SEA: 'by sea',
} as const;

export function RealmLink({ id }: { id: string }) {
  const game = useGame();
  const realm = game.realms[id]!;
  return (
    <button
      className="g-link"
      onClick={() => ui.select({ kind: 'REALM', id }, true)}
    >
      <Swatch color={realm.color} />
      {realm.name}
    </button>
  );
}

export function Inspector() {
  const game = useGame();
  const { selection } = useStore();
  if (!selection) return null;
  const view =
    selection.kind === 'PROVINCE' && game.provinces[selection.id] ? (
      <ProvinceView province={game.provinces[selection.id]!} />
    ) : selection.kind === 'CASTLE' && game.castles[selection.id] ? (
      <CastleView id={selection.id} />
    ) : selection.kind === 'ARMY' && game.armies[selection.id] ? (
      <ArmyView id={selection.id} />
    ) : selection.kind === 'REALM' && game.realms[selection.id] ? (
      <RealmView id={selection.id} />
    ) : null;
  if (!view) return null;
  return (
    <aside className="g-inspector" aria-label="Selection">
      <button
        className="g-close"
        aria-label="Close"
        onClick={() => ui.select(null)}
      >
        ×
      </button>
      {view}
    </aside>
  );
}

// ---------------------------------------------------------------- province

const TAX_PRESETS: { value: string; label: string; taxes: TaxRates | null }[] =
  [
    { value: 'EMPIRE', label: 'As empire', taxes: null },
    { value: 'LOW', label: 'Low', taxes: { citizens: 10, market: 8, port: 7 } },
    {
      value: 'NORMAL',
      label: 'Normal',
      taxes: { ...WORLD_RULES.taxes },
    },
    {
      value: 'HIGH',
      label: 'High',
      taxes: { citizens: 32, market: 24, port: 20 },
    },
  ];

const sameTaxes = (a: TaxRates | null, b: TaxRates | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.citizens === b.citizens &&
    a.market === b.market &&
    a.port === b.port);

function importance(game: GameState, province: Province): string {
  const parts: string[] = [];
  const lands = Object.values(game.provinces);
  const richer = lands.filter(
    (entry) =>
      entry.market + entry.harbour > province.market + province.harbour,
  ).length;
  const share = richer / lands.length;
  parts.push(
    share < 0.05
      ? 'one of the richest trading cities in the world'
      : share < 0.25
        ? 'a wealthy trading city'
        : share < 0.6
          ? 'a middling market town'
          : 'a modest inland economy',
  );
  if (province.port) parts.push('a port that opens sea lanes');
  if (province.links.length >= 5) {
    parts.push(`a crossroads with ${province.links.length} neighbours`);
  }
  return `It is ${parts.join(', ')}.`;
}

function ProvinceView({ province }: { province: Province }) {
  const game = useGame();
  const me = game.playerId;
  const own = province.ownerId === me;
  const owner = game.realms[province.ownerId]!;
  const castles = province.castleIds.map((id) => game.castles[id]!);
  const access = own ? null : canAttack(game, me, province.id);
  const scouts = scoutDefence(game, province.id);
  const armies = armiesOf(game, me).filter(
    (army) => army.provinceId === province.id,
  );
  const month = planMonth(game, owner).provinces.find(
    (entry) => entry.province.id === province.id,
  );
  const reserve = game.realms[me]!.reserve;
  const best = Math.max(
    reserveStrength(game, me, reserve),
    ...armiesOf(game, me)
      .filter((army) => army.status === 'CAMPED')
      .map((army) => judgeArmy(game, army).strength),
  );
  const odds = oddsAgainst(best, scouts);
  return (
    <>
      <header>
        <p>
          {owner.capitalId === province.id
            ? 'Capital'
            : province.port
              ? 'Port city'
              : 'City'}
        </p>
        <h2>{province.name}</h2>
        <RealmLink id={owner.id} />
      </header>

      {access ? (
        <section>
          <Row label="Defenders">about {count(scouts.soldiers)}</Row>
          <Row label="Cannons">about {scouts.cannons}</Row>
          {access.ok ? (
            <Row
              label="Your best force would win"
              tone={odds > 0.6 ? 'good' : odds > 0.35 ? 'dim' : 'bad'}
              hint="Your strongest idle army, or the whole reserve, against the defenders your scouts report."
            >
              {chance(odds)}
            </Row>
          ) : null}
          <Order
            main
            blocked={access.ok ? null : access.reason}
            note={access.reason}
            onClick={() =>
              ui.dialog({
                kind: 'ATTACK',
                provinceId: province.id,
                castleId: null,
              })
            }
          >
            {warBetween(game, me, owner.id)
              ? 'Attack'
              : 'Declare war and attack'}{' '}
            {province.name}
          </Order>
        </section>
      ) : null}

      <section>
        <h3>{own ? 'What it brings you' : 'What it is worth'}</h3>
        <Row label="Population">{count(province.population)}</Row>
        <Row label="Satisfaction">{percent(province.satisfaction)}</Row>
        <Meter value={province.satisfaction} tone="auto" />
        {month ? (
          <>
            <Row
              label="Income a month"
              hint={`Citizens ${count(month.citizens)}, market ${count(month.market)}, port ${count(month.port)}, production ${count(month.production)}`}
            >
              {count(month.income)} gold
            </Row>
            <Row label="Food a month">{count(month.food)}</Row>
          </>
        ) : null}
        <Row
          label="Market"
          hint="How lively trade is. Heavy taxes wear it down."
        >
          {count(province.market)}, {percent(province.marketHealth * 100)}{' '}
          active
        </Row>
        {province.port ? (
          <Row label="Port trade">
            {count(province.harbour)}, {percent(province.portHealth * 100)}{' '}
            active
          </Row>
        ) : null}
        {own ? null : <p className="g-dim">{importance(game, province)}</p>}
        {province.conqueredDay !== null &&
        game.day - province.conqueredDay < 360 ? (
          <p className="g-dim">
            Conquered in {formatDate(province.conqueredDay)}. It pays its full
            taxes a year later.
          </p>
        ) : null}
      </section>

      {own ? <LocalTaxes province={province} /> : null}

      {own ? (
        <section>
          <h3>Garrison and stores</h3>
          <Row label="City garrison">
            {count(province.garrison.soldiers)} soldiers,{' '}
            {province.garrison.cannons} cannons
          </Row>
          <Row
            label="Local reserves"
            hint="Kept in the city. They are lost if the city falls."
          >
            {count(province.store.gold)} gold, {count(province.store.food)} food
          </Row>
          <Order
            onClick={() =>
              ui.dialog({
                kind: 'GARRISON',
                provinceId: province.id,
                castleId: null,
              })
            }
          >
            Change the garrison
          </Order>
        </section>
      ) : null}

      {castles.length > 0 ? (
        <section>
          <h3>Castles in this region</h3>
          {castles.map((castle) => (
            <button
              key={castle.id}
              className="g-line"
              onClick={() => ui.select({ kind: 'CASTLE', id: castle.id })}
            >
              <Icon name="castle" />
              <span>
                {castle.name}
                <small>{game.realms[castle.ownerId]!.name}</small>
              </span>
              <b>{count(castle.garrison.soldiers)}</b>
            </button>
          ))}
        </section>
      ) : null}

      {armies.length > 0 ? (
        <section>
          <h3>Your armies here</h3>
          {armies.map((army) => (
            <ArmyLine key={army.id} id={army.id} />
          ))}
        </section>
      ) : null}

      <section>
        <h3>Neighbours</h3>
        {province.links.map((link) => {
          const near = game.provinces[link.id]!;
          return (
            <button
              key={link.id}
              className="g-line"
              onClick={() => ui.select({ kind: 'PROVINCE', id: link.id }, true)}
            >
              <Swatch color={game.realms[near.ownerId]!.color} />
              <span>
                {near.name}
                <small>
                  {near.ownerId === me
                    ? 'yours'
                    : game.realms[near.ownerId]!.name}
                </small>
              </span>
              <em>
                {LINKS[link.kind]}, {count(link.km)} km
              </em>
            </button>
          );
        })}
      </section>
    </>
  );
}

function LocalTaxes({ province }: { province: Province }) {
  const game = useGame();
  const realm = game.realms[province.ownerId]!;
  const taxes = province.taxes ?? realm.taxes;
  const chosen =
    TAX_PRESETS.find((entry) => sameTaxes(entry.taxes, province.taxes))
      ?.value ?? 'OWN';
  const apply = (next: TaxRates | null): void => {
    act((state) => setLocalTaxes(state, realm.id, province.id, next));
  };
  const now = provinceMonth(game, province, taxes).income;
  return (
    <section>
      <h3>Taxes in {province.name}</h3>
      <Choice
        label="Policy"
        value={chosen}
        options={TAX_PRESETS}
        onChange={(value) =>
          apply(TAX_PRESETS.find((entry) => entry.value === value)!.taxes)
        }
      />
      <Slider
        label="Citizens"
        value={taxes.citizens}
        max={WORLD_RULES.maxTax}
        display={percent(taxes.citizens)}
        onChange={(citizens) => apply({ ...taxes, citizens })}
      />
      <Slider
        label="Market"
        value={taxes.market}
        max={WORLD_RULES.maxTax}
        display={percent(taxes.market)}
        onChange={(market) => apply({ ...taxes, market })}
      />
      {province.port ? (
        <Slider
          label="Port"
          value={taxes.port}
          max={WORLD_RULES.maxTax}
          display={percent(taxes.port)}
          onChange={(port) => apply({ ...taxes, port })}
        />
      ) : null}
      <Row label="Brings in">{count(now)} gold a month</Row>
    </section>
  );
}

// ------------------------------------------------------------------ castle

function CastleView({ id }: { id: string }) {
  const game = useGame();
  const me = game.playerId;
  const castle = game.castles[id]!;
  const province = game.provinces[castle.provinceId]!;
  const own = castle.ownerId === me;
  const siege = game.sieges[id];
  const besieger = siege ? game.armies[siege.armyId] : undefined;
  const mine = besieger?.realmId === me;
  const access = own ? null : castleAccess(game, me, id);
  const outlook = siegeOutlook(
    game,
    id,
    Math.max(
      game.realms[me]!.reserve.soldiers,
      ...armiesOf(game, me)
        .filter((army) => army.status === 'CAMPED')
        .map(armySoldiers),
    ),
  );
  return (
    <>
      <header>
        <p>
          {
            { CITADEL: 'Citadel', FORTRESS: 'Fortress', CASTLE: 'Castle' }[
              castle.tier
            ]
          }
          , {castle.region}
        </p>
        <h2>{castle.name}</h2>
        <RealmLink id={castle.ownerId} />
      </header>
      <section>
        <Row label="Region">
          <button
            className="g-link"
            onClick={() => ui.select({ kind: 'PROVINCE', id: province.id })}
          >
            {province.name}
          </button>
        </Row>
        <Row label="The city belongs to">
          {province.ownerId === me
            ? 'you'
            : game.realms[province.ownerId]!.name}
        </Row>
        <Row label="Garrison">
          {own ? '' : 'about '}
          {count(castle.garrison.soldiers)} soldiers, {castle.garrison.cannons}{' '}
          cannons
        </Row>
        <Row label="Strength of the walls" hint="1 to 10">
          {castle.defense} of 10
        </Row>
        <Row label="Wall standing">{percent(castle.wall)}</Row>
        <Meter value={castle.wall} tone="cream" />
        {own ? (
          <Row label="Stores">
            {count(castle.store.gold)} gold, {count(castle.store.food)} food,{' '}
            {count(castle.store.powder)} powder
          </Row>
        ) : null}
      </section>
      {siege && besieger ? (
        <section>
          <h3>Under siege</h3>
          <p>
            {game.realms[besieger.realmId]!.name} has been here since{' '}
            {formatDate(siege.startDay, true)}. {siege.lastNotes[0] ?? ''}
          </p>
          {own && besieger ? <Relief castleId={id} /> : null}
          {mine ? (
            <Order
              main
              onClick={() => ui.scene({ kind: 'SIEGE', castleId: id })}
            >
              Command the siege
            </Order>
          ) : null}
          {mine ? (
            <Order onClick={() => ui.select({ kind: 'ARMY', id: besieger.id })}>
              Orders for the army
            </Order>
          ) : null}
        </section>
      ) : null}
      {own ? (
        <section>
          <Order
            onClick={() =>
              ui.dialog({
                kind: 'GARRISON',
                provinceId: province.id,
                castleId: id,
              })
            }
          >
            {game.realms[me]!.capitalId
              ? 'Change the garrison'
              : 'Lead the garrison out'}
          </Order>
        </section>
      ) : siege ? null : (
        <section>
          <p>{outlook.text}</p>
          <Order
            main
            blocked={access!.ok ? null : access!.reason}
            note={access!.reason}
            onClick={() =>
              ui.dialog({
                kind: 'ATTACK',
                provinceId: province.id,
                castleId: id,
              })
            }
          >
            Besiege {castle.name}
          </Order>
          {province.ownerId === me ? (
            <p className="g-dim">
              While it holds out, {province.name} pays a fifth less.
            </p>
          ) : null}
        </section>
      )}
    </>
  );
}

/** Who could break the siege of one of your castles. */
function Relief({ castleId }: { castleId: string }) {
  const game = useGame();
  const me = game.realms[game.playerId]!;
  const besieger = game.armies[game.sieges[castleId]!.armyId]!;
  const enemy = judgeArmy(game, besieger).strength;
  const idle = armiesOf(game, me.id).filter((army) => army.status === 'CAMPED');
  const levy = {
    soldiers: Math.floor((me.reserve.soldiers * 0.8) / 50) * 50,
    cannons: Math.floor(me.reserve.cannons * 0.8),
  };
  return (
    <>
      <p>
        The besiegers have about{' '}
        {count(Math.round(armySoldiers(besieger) / 100) * 100)} soldiers. Beat
        them in the field and the siege is over.
      </p>
      {idle.map((army) => (
        <Order
          key={army.id}
          main
          note={`${count(armySoldiers(army))} soldiers. They would win ${chance(winChance(judgeArmy(game, army).strength, enemy))} of such battles.`}
          onClick={() =>
            act(
              (state) => orderRelief(state, army.id, castleId),
              `The ${army.name} marches to the relief.`,
            )
          }
        >
          Relieve it with the {army.name}
        </Order>
      ))}
      <Order
        blocked={
          !me.capitalId
            ? 'You have no capital to send soldiers from.'
            : levy.soldiers < 300
              ? 'The reserve is too small to help.'
              : null
        }
        note={`They would win ${chance(winChance(reserveStrength(game, me.id, levy), enemy))} of such battles.`}
        onClick={() =>
          act((state) => {
            const realm = state.realms[state.playerId]!;
            const raised = raiseArmy(state, realm.id, {
              ...levy,
              ...suggestSupplies(realm, levy.soldiers, levy.cannons, 2),
            });
            if (!raised.ok) return raised;
            const order = orderRelief(state, raised.value.id, castleId);
            if (!order.ok) sendHome(state, raised.value);
            return order;
          }, 'A relief army leaves the capital.')
        }
      >
        Send {count(levy.soldiers)} soldiers from the capital
      </Order>
    </>
  );
}

// -------------------------------------------------------------------- army

export function ArmyLine({ id }: { id: string }) {
  const game = useGame();
  const army = game.armies[id]!;
  return (
    <button
      className="g-line"
      onClick={() => ui.select({ kind: 'ARMY', id }, true)}
    >
      <Swatch color={game.realms[army.realmId]!.color} />
      <span>
        {army.name}
        <small>{missionText(game, id)}</small>
      </span>
      <b>{count(armySoldiers(army))}</b>
    </button>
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

function ArmyView({ id }: { id: string }) {
  const game = useGame();
  const me = game.playerId;
  const army = game.armies[id]!;
  const own = army.realmId === me;
  const realm = game.realms[army.realmId]!;
  const judged = judgeArmy(game, army);
  const siege = Object.values(game.sieges).find((entry) => entry.armyId === id);
  const camped = army.status === 'CAMPED';
  const atHome = camped && army.provinceId === realm.capitalId;
  const others = armiesOf(game, me).filter(
    (other) =>
      other.id !== id &&
      other.provinceId === army.provinceId &&
      other.status === 'CAMPED',
  );
  const days = army.food / Math.max(0.01, dailyFood(army));
  const busy = camped
    ? null
    : army.status === 'MARCHING'
      ? 'The army is on the march.'
      : army.status === 'SIEGE'
        ? 'Lift the siege first.'
        : 'The army is about to give battle.';
  return (
    <>
      <header>
        <p>{own ? 'Your army' : 'Foreign army'}</p>
        <h2>{army.name}</h2>
        <RealmLink id={army.realmId} />
      </header>
      <section>
        <p>{missionText(game, id)}.</p>
        {army.contingents.map((part) => (
          <Row
            key={part.realmId}
            label={
              part.realmId === army.realmId ? (
                'Own soldiers'
              ) : (
                <>
                  <Swatch color={game.realms[part.realmId]!.color} />{' '}
                  {game.realms[part.realmId]!.name}
                </>
              )
            }
          >
            {count(part.soldiers)}, {part.cannons} cannons
          </Row>
        ))}
        {own ? (
          <>
            <Row label="Food" tone={days < 14 ? 'bad' : undefined!}>
              {count(army.food)}, {Math.floor(days)} days
            </Row>
            <Row label="Gunpowder">{count(army.powder)}</Row>
            <Row label="Arms">
              for{' '}
              {percent(
                Math.min(
                  100,
                  (army.equipment / Math.max(1, armySoldiers(army))) * 100,
                ),
              )}{' '}
              of the men
            </Row>
          </>
        ) : null}
      </section>
      {own ? (
        <>
          <section>
            <h3>Condition {judged.condition}</h3>
            {ARMY_STAT_KEYS.map((key) => (
              <div
                key={key}
                className="g-condition"
                title={judged.reasons[key]}
              >
                <span>{STAT_LABELS[key]}</span>
                <Meter value={judged.stats[key]} tone="auto" />
                <b>{judged.stats[key]}</b>
              </div>
            ))}
            <Choice
              label="Marching pace"
              value={army.pace}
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
              onChange={(pace) =>
                change((state) => {
                  state.armies[id]!.pace = pace;
                })
              }
            />
            <Choice
              label="Rations"
              value={army.rations}
              options={[
                {
                  value: 'HALF',
                  label: 'Half',
                  hint: 'Food lasts twice as long',
                },
                { value: 'FULL', label: 'Full' },
                { value: 'GENEROUS', label: 'Generous' },
              ]}
              onChange={(rations) =>
                change((state) => {
                  state.armies[id]!.rations = rations;
                })
              }
            />
          </section>
          <section>
            <h3>Orders</h3>
            {siege ? (
              <>
                <Order
                  main
                  onClick={() =>
                    ui.scene({ kind: 'SIEGE', castleId: siege.castleId })
                  }
                >
                  Command the siege in person
                </Order>
                <Choice
                  label="Standing order"
                  value={siege.standingOrder}
                  options={[
                    { value: 'STAFF', label: 'Staff decides' },
                    { value: 'BOMBARD', label: 'Bombard' },
                    { value: 'BLOCKADE', label: 'Starve' },
                    { value: 'STORM', label: 'Storm' },
                    { value: 'HOLD', label: 'Rest' },
                  ]}
                  onChange={(order) =>
                    change((state) => {
                      state.sieges[siege.castleId]!.standingOrder = order;
                    })
                  }
                />
                <Order
                  onClick={() =>
                    change((state) =>
                      liftSiege(
                        state,
                        siege.castleId,
                        `The siege of ${state.castles[siege.castleId]!.name} is lifted.`,
                      ),
                    )
                  }
                >
                  Lift the siege
                </Order>
              </>
            ) : (
              <NextTargets armyId={id} blocked={busy} />
            )}
            <Order
              blocked={
                army.status === 'BATTLE' ? 'Decide the battle first.' : null
              }
              onClick={() => ui.dialog({ kind: 'REINFORCE', armyId: id })}
            >
              Send reinforcements and supplies
            </Order>
            {others.map((other) => (
              <Order
                key={other.id}
                blocked={busy}
                onClick={() =>
                  act(
                    (state) => mergeArmies(state, other.id, id),
                    `The ${other.name} joins the ${army.name}.`,
                  )
                }
              >
                Take in the {other.name} ({count(armySoldiers(other))})
              </Order>
            ))}
            <Order
              blocked={busy}
              note={
                atHome
                  ? 'The soldiers join the reserve at once.'
                  : 'Survivors, cannons and supplies rejoin the reserve. Allies go home too.'
              }
              onClick={() => act((state) => sendHome(state, state.armies[id]!))}
            >
              {atHome ? 'Disband into the reserve' : 'Return to the capital'}
            </Order>
          </section>
        </>
      ) : null}
    </>
  );
}

/** Where this army can go from here, best odds first. */
export function NextTargets({
  armyId,
  blocked,
  onChosen,
}: {
  armyId: string;
  blocked: string | null;
  /** Called before the planning dialog opens. */
  onChosen?: () => void;
}) {
  const game = useGame();
  const me = game.playerId;
  const army = game.armies[armyId]!;
  const { strength } = judgeArmy(game, army);
  const near = new Set(
    provincesOf(game, me).flatMap((entry) =>
      entry.links.map((link) => link.id),
    ),
  );
  const cities = [...near]
    .map((id) => game.provinces[id]!)
    .filter((entry) => entry.ownerId !== me && canAttack(game, me, entry.id).ok)
    .map((entry) => ({
      entry,
      war: !!warBetween(game, me, entry.ownerId),
      odds: oddsAgainst(strength, scoutDefence(game, entry.id)),
    }))
    .sort((a, b) => Number(b.war) - Number(a.war) || b.odds - a.odds)
    .slice(0, 5);
  const castles = Object.values(game.castles)
    .filter(
      (castle) =>
        castle.ownerId !== me &&
        !game.sieges[castle.id] &&
        (game.provinces[castle.provinceId]!.ownerId === me ||
          warBetween(game, me, castle.ownerId)) &&
        castleAccess(game, me, castle.id).ok,
    )
    .slice(0, 4);
  const plan = (provinceId: string, castleId: string | null): void => {
    onChosen?.();
    ui.dialog({ kind: 'ATTACK', provinceId, castleId, armyId });
  };
  if (blocked) return <p className="g-blocked">{blocked}</p>;
  return (
    <div className="g-targets">
      {castles.map((castle) => (
        <button
          key={castle.id}
          className="g-line"
          onClick={() => plan(castle.provinceId, castle.id)}
        >
          <Icon name="castle" />
          <span>
            Besiege {castle.name}
            <small>
              {siegeOutlook(game, castle.id, armySoldiers(army)).text}
            </small>
          </span>
        </button>
      ))}
      {cities.map(({ entry, odds, war }) => (
        <button
          key={entry.id}
          className="g-line"
          onClick={() => plan(entry.id, null)}
        >
          <Icon name="war" />
          <span>
            Attack {entry.name}
            <small>
              {game.realms[entry.ownerId]!.name}
              {war ? '' : ' (means war)'}
            </small>
          </span>
          <b className={odds > 0.6 ? 'g-good' : odds < 0.35 ? 'g-bad' : ''}>
            {chance(odds)}
          </b>
        </button>
      ))}
      {cities.length + castles.length === 0 ? (
        <p className="g-dim">
          No enemy territory can be reached right now. Truces, alliances or
          geography stand in the way.
        </p>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------- realm

function RealmView({ id }: { id: string }) {
  const game = useGame();
  const me = game.playerId;
  const realm = game.realms[id]!;
  const lands = provincesOf(game, id);
  const power = powerOf(game, id);
  const own = id === me;
  const force = militaryOf(game, id);
  const relation = relationOf(game, me, id);
  const war = warBetween(game, me, id);
  return (
    <>
      <header>
        <p>{own ? 'Your empire' : 'Foreign empire'}</p>
        <h2>{realm.name}</h2>
        <p>
          {realm.capitalId
            ? `Capital: ${game.provinces[realm.capitalId]!.name}`
            : 'No capital left'}
        </p>
      </header>
      {realm.alive ? (
        <>
          <section>
            {own ? null : (
              <>
                <Row label="Friendship">
                  {Math.round(relation)},{' '}
                  {relationLabel(relation).toLowerCase()}
                </Row>
                <Meter value={relation} tone="auto" />
                <Row label="State">
                  {war
                    ? 'At war with you'
                    : areAlliedRealms(game, me, id)
                      ? 'Your ally'
                      : 'At peace'}
                </Row>
              </>
            )}
            <Row label="Soldiers">
              {own ? '' : 'about '}
              {count(own ? force.total : Math.round(force.total / 500) * 500)}
            </Row>
            <Row label="Cannons">
              {own ? '' : 'about '}
              {force.cannons}
            </Row>
            <Row label="Population">{count(populationOf(game, id))}</Row>
            <Row label="Power" hint="Military and economic power">
              {count(power.total)} ({count(power.military)} military)
            </Row>
            <Row label="Allies">
              {alliesOfRealm(game, id)
                .map((ally) => ally.name)
                .join(', ') || 'none'}
            </Row>
            {own ? null : (
              <Order main onClick={() => ui.openPanel('DIPLOMACY')}>
                Open diplomacy
              </Order>
            )}
          </section>
          <section>
            <h3>
              {lands.length} {lands.length === 1 ? 'city' : 'cities'},{' '}
              {castlesOf(game, id).length} castles
            </h3>
            {[...lands]
              .map((entry) => ({
                entry,
                access: canAttack(game, me, entry.id),
              }))
              .sort((a, b) => Number(b.access.ok) - Number(a.access.ok))
              .map(({ entry, access }) => (
                <button
                  key={entry.id}
                  className="g-line"
                  title={own ? undefined : access.reason}
                  onClick={() =>
                    ui.select({ kind: 'PROVINCE', id: entry.id }, true)
                  }
                >
                  <Icon name={entry.port ? 'port' : 'city'} />
                  <span>
                    {entry.name}
                    {own ? null : (
                      <small className={access.ok ? 'g-good' : undefined}>
                        {access.ok ? 'Within reach' : 'Out of reach'}
                      </small>
                    )}
                  </span>
                  <b>{count(entry.population)}</b>
                </button>
              ))}
          </section>
        </>
      ) : (
        <section>
          <p>
            This empire has fallen
            {realm.conqueredBy
              ? ` to ${game.realms[realm.conqueredBy]!.name}`
              : ''}
            .
          </p>
        </section>
      )}
    </>
  );
}
