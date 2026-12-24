import { cue } from './audio.js';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  armyCannons,
  armySoldiers,
  assessMobilization,
  besiegerOrder,
  battleSetup,
  concludeSiege,
  dateOf,
  DEFAULT_ECONOMY,
  findCastle,
  forceOutcomes,
  garrisonStats,
  judgeArmy,
  outcomeOf,
  playSiegeWeek,
  refreshSiege,
  settleBattle,
  settleFieldBattle,
  WORLD_RULES,
  type BattleState,
  type FieldArmy,
  type ForceSpec,
  type GameState,
} from '@empire/domain';
import type { SiegeLaunch } from '../features/siege/siege-types.js';
import type { SiegeLink } from '../features/siege/siege-scene.js';
import type { BattleLaunch } from '../features/war/war-room.js';
import { change, getStore, passDays, ui, useGame, useStore } from './store.js';

const BattleScene = lazy(() => import('../features/war/battle-scene.js'));
const SiegeScene = lazy(() => import('../features/siege/siege-scene.js'));
const NavalScene = lazy(() => import('../features/war/naval-scene.js'));
const ParadeScene = lazy(() => import('../features/war/parade-scene.js'));

const Loading = () => <div className="g-scene-loading">Setting the scene…</div>;

/** The 3D scenes, which show and change the same world as the map. */
export function Scenes() {
  const { scene } = useStore();
  if (!scene) return null;
  return (
    <Suspense fallback={<Loading />}>
      {scene.kind === 'BATTLE' ? (
        <BattleStage key={scene.battleId} battleId={scene.battleId} />
      ) : scene.kind === 'SIEGE' ? (
        <SiegeStage key={scene.castleId} castleId={scene.castleId} />
      ) : (
        <ParadeStage key={scene.armyId} armyId={scene.armyId} />
      )}
    </Suspense>
  );
}

function BattleStage({ battleId }: { battleId: string }) {
  const game = useGame();
  const { films } = useStore();
  const battle = game.battles[battleId];
  const [landing, setLanding] = useState(!!battle?.naval && films);
  useEffect(() => {
    if (landing) cue('sea');
  }, [landing]);
  // Drawn up once: the armies on the field do not change while they fight.
  const [launch] = useState<BattleLaunch | null>(() => {
    const setup = battle ? battleSetup(game, battle) : null;
    return setup
      ? { setup, participants: [], year: dateOf(game.day).year }
      : null;
  });
  useEffect(() => {
    if (!launch) ui.scene(null);
  }, [launch]);
  if (!launch || !battle) return null;
  if (landing) {
    return (
      <NavalScene
        attackerName={launch.setup.attackers[0]!.name}
        attackerColor={launch.setup.attackers[0]!.color}
        defenderName={launch.setup.defenders[0]!.name}
        defenderColor={launch.setup.defenders[0]!.color}
        ships={launch.setup.attackers.reduce(
          (sum, force) => sum + force.soldiers / 2.5,
          3,
        )}
        onDone={() => setLanding(false)}
      />
    );
  }
  return (
    <BattleScene
      campaign
      onSound={cue}
      launch={launch}
      initialCommand={battle.attackerId === game.playerId ? 'A' : 'B'}
      recordLabel="See the consequences"
      onDiscard={() => ui.scene(null)}
      onRecord={(state) => {
        change((world) => {
          settleBattle(world, battleId, outcomeOf(state));
        });
        ui.scene(null);
      }}
    />
  );
}

const specOf = (
  game: GameState,
  army: FieldArmy,
  realmId: string,
  troops: { soldiers: number; cannons: number },
): ForceSpec => {
  const { stats, condition } = judgeArmy(game, army);
  const realm = game.realms[realmId]!;
  return {
    empireId: realmId,
    name: realm.name,
    color: realm.color,
    soldiers: troops.soldiers / 1000,
    cavalryShare: 0.16,
    archerShare: 0.2,
    cannons: troops.cannons,
    condition,
    stats,
    exact: true,
    king: army.king && realmId === army.realmId,
  };
};

function ParadeStage({ armyId }: { armyId: string }) {
  const game = useGame();
  const army = game.armies[armyId];
  const [force] = useState<ForceSpec | null>(() =>
    army
      ? specOf(game, army, army.realmId, {
          soldiers: armySoldiers(army),
          cannons: armyCannons(army),
        })
      : null,
  );
  useEffect(() => {
    if (!force) ui.scene(null);
  }, [force]);
  if (!force) return null;
  return (
    <ParadeScene
      force={force}
      onDone={() => {
        ui.scene(null);
        ui.speed('FAST');
      }}
    />
  );
}

function SiegeStage({ castleId }: { castleId: string }) {
  const game = useGame();
  const store = useStore();
  const siege = game.sieges[castleId];
  const army = siege ? game.armies[siege.armyId] : undefined;

  useEffect(() => {
    const world = getStore().game;
    const current = world?.sieges[castleId];
    if (!world || !current) {
      ui.scene(null);
      return;
    }
    // While the player is here in person, the clock does not play for him.
    current.commanded = true;
    return () => {
      const later = getStore().game?.sieges[castleId];
      if (!later) return;
      later.commanded = false;
      later.nextDay = world.day + 7;
    };
  }, [castleId]);

  const launch = useMemo<SiegeLaunch | null>(() => {
    if (!siege || !army) return null;
    refreshSiege(game, siege);
    const castle = game.castles[castleId]!;
    const holder = game.realms[castle.ownerId]!;
    const realm = game.realms[army.realmId]!;
    const mobilization = { soldiers: 1, cannons: 0, distanceKm: 0 };
    return {
      castle: findCastle(castleId) ?? siege.engine.castle,
      year: dateOf(game.day).year,
      attacker: {
        empireId: realm.id,
        name: realm.name,
        color: realm.color,
        mobilization,
        assessment: assessMobilization(DEFAULT_ECONOMY, mobilization),
      },
      holder: { empireId: holder.id, name: holder.name, color: holder.color },
      setup: {
        castle: siege.engine.castle,
        year: siege.engine.year,
        forces: siege.engine.forces,
        seed: siege.engine.seed,
      },
      reinforcementOptions: [],
    };
    // The siege keeps its own running state; this is only its opening.
    // The castle is the scene's key, so a new siege is a new component.
  }, [castleId]);

  // Something on the map ended the siege: a relief army, a peace, a fall.
  const over = !siege || !army;
  useEffect(() => {
    if (!over) return;
    if (getStore().scene?.kind === 'SIEGE') {
      ui.scene(null);
      ui.toast('info', 'The siege is over.');
    }
  }, [over]);

  if (!launch || !siege || !army) return null;
  const waiting = game.decisions.filter(
    (entry) => entry.kind !== 'REPORT',
  ).length;

  const attacking = army.realmId === game.playerId;
  const link: SiegeLink = {
    state: siege.engine,
    side: attacking ? 'A' : 'B',
    enemyOrder: (defender) =>
      besiegerOrder(getStore().game!, castleId, defender),
    play: (attacker, defender) => {
      const world = getStore().game!;
      const report = playSiegeWeek(world, castleId, attacker, defender);
      if (!report) return null;
      if (attacker === 'BOMBARD') cue('cannon');
      else if (attacker === 'STORM' || report.fieldBattle) cue('steel');
      const current = world.sieges[castleId]!;
      // A week passes for the whole world, not only here.
      if (!current.engine.outcome && !report.fieldBattle) passDays(7);
      const after = world.sieges[castleId];
      if (after && !after.engine.outcome) refreshSiege(world, after);
      return report;
    },
    fieldBattle: () => {
      const world = getStore().game!;
      const castle = world.castles[castleId]!;
      const owner = world.realms[castle.ownerId]!;
      const stats = garrisonStats(world, owner.id);
      return {
        year: launch.year,
        participants: [],
        setup: {
          attackers: army.contingents.map((part) =>
            specOf(world, army, part.realmId, part),
          ),
          defenders: [
            {
              empireId: owner.id,
              name: owner.name,
              color: owner.color,
              soldiers: Math.max(0.05, castle.garrison.soldiers / 1000),
              cavalryShare: 0.1,
              archerShare: 0.25,
              cannons: castle.garrison.cannons,
              condition: stats.morale,
              stats,
              exact: true,
              king: false,
            },
          ],
          seed: `${siege.engine.seed}|field|${siege.engine.round}`,
          gunScale: WORLD_RULES.gunScale,
        },
      };
    },
    settleBattle: (battle: BattleState) => {
      const world = getStore().game!;
      const winner = battle.result?.winner ?? 'DRAW';
      const sum = (side: 'A' | 'B', key: 'deadMen' | 'lostCannons'): number =>
        forceOutcomes(battle)
          .filter((entry) => entry.side === side)
          .reduce((total, entry) => total + entry[key], 0);
      // Whoever holds the field saves nearly half of the fallen.
      settleFieldBattle(world, castleId, {
        winner:
          winner === 'A' ? 'ATTACKERS' : winner === 'B' ? 'GARRISON' : 'DRAW',
        attackerDead: sum('A', 'deadMen') * (winner === 'B' ? 0.85 : 0.55),
        garrisonDead: sum('B', 'deadMen') * (winner === 'A' ? 0.85 : 0.55),
        cannonsLost: sum('A', 'lostCannons'),
      });
      change(() => undefined);
    },
    onReinforce: () =>
      ui.dialog({ kind: 'MOBILISE', goal: { kind: 'ARMY', id: army.id } }),
    notice:
      waiting > 0
        ? `${waiting} ${waiting === 1 ? 'matter waits' : 'matters wait'} for you on the map.`
        : null,
  };

  return (
    <div className={store.dialog ? 'g-scene-behind' : undefined}>
      <SiegeScene
        campaign={link}
        launch={launch}
        onAbandon={() => ui.scene(null)}
        onFinish={() => {
          change((world) => {
            concludeSiege(world, castleId);
          });
          ui.scene(null);
        }}
      />
    </div>
  );
}
