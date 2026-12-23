import {
  armyCannons,
  armySoldiers,
  canAttack,
  castleAccess,
  formatDate,
  relationLabel,
  relationOf,
  lastReport,
  armyVisible,
  warBetween,
  type GameState,
} from '@empire/domain';
import type { MapPick } from './map-canvas.js';
import { useGame } from './store.js';
import { count, Swatch } from './ui.js';

export function missionText(game: GameState, armyId: string): string {
  const army = game.armies[armyId]!;
  const where = game.provinces[army.provinceId]!.name;
  const { mission } = army;
  if (army.status === 'BATTLE') return `Ready to give battle from ${where}`;
  if (army.status === 'SIEGE') {
    const siege = Object.values(game.sieges).find(
      (entry) => entry.armyId === armyId,
    );
    return siege
      ? `Besieging ${game.castles[siege.castleId]!.name}, week ${siege.engine.round + 1}`
      : `Camped in ${where}`;
  }
  if (!mission) return `Camped in ${where}`;
  const goal = game.provinces[mission.provinceId]!.name;
  const castle = mission.castleId ? game.castles[mission.castleId] : null;
  const verb = {
    ATTACK: `Marching on ${goal}`,
    SIEGE: `Marching to besiege ${castle?.name ?? goal}`,
    RELIEVE: `Marching to relieve ${castle?.name ?? goal}`,
    RETURN: `Going home to ${goal}`,
    GARRISON: `On the way to garrison ${castle?.name ?? goal}`,
    JOIN: `Bringing reinforcements to ${goal}`,
    MOVE: `Marching to ${goal}`,
  }[mission.kind];
  return `${verb}, arrives ${formatDate(mission.arriveDay, true)}`;
}

/** What the pointer is over, and whether it can be attacked. */
export function MapTip({
  pick,
  x,
  y,
}: {
  pick: MapPick;
  x: number;
  y: number;
}) {
  const game = useGame();
  const me = game.playerId;
  const style = {
    left: 'clamp(0px, ' + (x + 16) + 'px, 100% - 280px)',
    top: 'clamp(0px, ' + (y + 16) + 'px, 100% - 200px)',
  };
  if (pick.kind === 'ARMY') {
    const army = game.armies[pick.id];
    if (!army || !armyVisible(game, army)) return null;
    const realm = game.realms[army.realmId]!;
    return (
      <div className="g-tip" style={style}>
        <strong>
          <Swatch color={realm.color} /> {army.name}
        </strong>
        <p>{realm.name}</p>
        <p>
          {count(armySoldiers(army))} soldiers, {armyCannons(army)} cannons
        </p>
        <p>{missionText(game, army.id)}.</p>
      </div>
    );
  }
  const castle = pick.kind === 'CASTLE' ? game.castles[pick.id] : undefined;
  const province = game.provinces[castle?.provinceId ?? pick.id];
  if (!province) return null;
  const owner = game.realms[castle?.ownerId ?? province.ownerId]!;
  const access = castle
    ? castleAccess(game, me, castle.id)
    : canAttack(game, me, province.id);
  const defence = castle ? null : lastReport(game, province.id);
  return (
    <div className="g-tip" style={style}>
      <strong>{castle?.name ?? province.name}</strong>
      <p>
        <Swatch color={owner.color} /> {owner.name}
        {owner.id === me
          ? ''
          : warBetween(game, me, owner.id)
            ? ' (at war with you)'
            : ` (${relationLabel(relationOf(game, me, owner.id)).toLowerCase()})`}
      </p>
      {owner.id === me ? null : (
        <>
          <p>
            {castle
              ? `Garrison: about ${count(castle.garrison.soldiers)}. Wall: ${Math.round(castle.wall)}%.`
              : defence
                ? `About ${count(defence.local.soldiers)} defenders on ${formatDate(defence.day, true)}.`
                : 'No border report.'}
          </p>
          <p className={access.ok ? 'g-good' : 'g-blocked'}>
            {access.ok ? `Can be ${castle ? 'besieged' : 'attacked'}. ` : ''}
            {access.reason}
          </p>
        </>
      )}
      {!castle && province.castleIds.length > 0 ? (
        <p>
          Castle:{' '}
          {province.castleIds.map((id) => game.castles[id]!.name).join(', ')}
        </p>
      ) : null}
    </div>
  );
}
