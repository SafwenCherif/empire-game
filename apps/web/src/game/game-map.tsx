import { useMemo, useState } from 'react';
import {
  activeWarsOf,
  armySoldiers,
  CASTLE_TIER_CONTROL_RADIUS_KM,
  canAttack,
  circlePolygon,
  livingRealms,
  provincesOf,
  reachableProvinces,
  type FieldArmy,
  type GameState,
  type Position,
} from '@empire/domain';
import MapCanvas, { type MapModel, type MapPick } from './map-canvas.js';
import { ui, useGame, useStore } from './store.js';
import { MapTip } from './map-tip.js';

/** Where an army is right now on its road. */
export function positionOf(game: GameState, army: FieldArmy): Position {
  const { mission } = army;
  const here = game.provinces[army.provinceId]!.center;
  if (!mission || mission.path.length < 2) return here;
  const points = mission.path.map((id) => game.provinces[id]!.center);
  const lengths = points
    .slice(1)
    .map((to, i) => Math.hypot(to[0] - points[i]![0], to[1] - points[i]![1]));
  const total = lengths.reduce((sum, length) => sum + length, 0) || 1;
  const days = Math.max(1, mission.arriveDay - mission.startDay);
  // Stop just short of a city that still has to be fought for.
  const share = Math.min(0.93, (game.day - mission.startDay) / days);
  let left = share * total;
  for (let i = 0; i < lengths.length; i += 1) {
    if (left <= lengths[i]!) {
      const t = left / (lengths[i] || 1);
      const [a, b] = [points[i]!, points[i + 1]!];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    left -= lengths[i]!;
  }
  return points[points.length - 1]!;
}

export const shortCount = (value: number): string =>
  value >= 10_000
    ? `${Math.round(value / 1000)}k`
    : value >= 1000
      ? `${(value / 1000).toFixed(1)}k`
      : String(Math.round(value));

/** The middle of the largest connected part of an empire, for its name. */
function labelSpot(game: GameState, realmId: string): Position {
  const lands = provincesOf(game, realmId);
  const own = new Set(lands.map((entry) => entry.id));
  let best: string[] = [];
  while (own.size > 0) {
    const [first] = own;
    const part = [first!];
    own.delete(first!);
    for (let at = 0; at < part.length; at += 1) {
      for (const link of game.provinces[part[at]!]!.links) {
        if (link.kind !== 'SEA' && own.delete(link.id)) part.push(link.id);
      }
    }
    if (part.length > best.length) best = part;
  }
  const centers = best.map((id) => game.provinces[id]!.center);
  const sum = centers.reduce(
    (all, at) => [all[0] + at[0], all[1] + at[1]] as [number, number],
    [0, 0] as [number, number],
  );
  // A little above the city, so the two names do not collide.
  return [sum[0] / centers.length, sum[1] / centers.length + 0.55];
}

function buildModel(
  game: GameState,
  selection: ReturnType<typeof useStore>['selection'],
  landKey: string,
  labels: MapModel['labels'],
  ports: ReadonlySet<string>,
): MapModel {
  const me = game.playerId;
  const enemies = new Set(
    activeWarsOf(game, me).map((war) =>
      war.attackerId === me ? war.defenderId : war.attackerId,
    ),
  );
  const selectedProvince =
    selection?.kind === 'PROVINCE'
      ? selection.id
      : selection?.kind === 'CASTLE'
        ? (game.castles[selection.id]?.provinceId ?? null)
        : null;
  const shownRealm =
    selection?.kind === 'REALM'
      ? selection.id
      : selectedProvince
        ? game.provinces[selectedProvince]!.ownerId
        : null;
  // Choosing a foreign empire brings out all of its land.
  const emphasis =
    shownRealm && shownRealm !== me
      ? new Set([
          ...provincesOf(game, shownRealm).map((entry) => entry.id),
          ...provincesOf(game, me).map((entry) => entry.id),
        ])
      : null;
  const targets = new Set(
    reachableProvinces(game, me)
      .filter(
        (entry) =>
          (!emphasis || entry.ownerId === shownRealm) &&
          canAttack(game, me, entry.id).ok,
      )
      .map((entry) => entry.id),
  );
  const important = (army: FieldArmy): boolean =>
    army.realmId === me ||
    army.contingents.some((part) => part.realmId === me) ||
    enemies.has(army.realmId) ||
    game.provinces[army.provinceId]!.ownerId === me ||
    (army.mission !== null &&
      game.provinces[army.mission.provinceId]!.ownerId === me);
  const armies = Object.values(game.armies);
  return {
    owner: (id) => {
      const realm = game.realms[game.provinces[id]!.ownerId]!;
      return { id: realm.id, color: realm.color };
    },
    landKey,
    ownId: me,
    ports,
    capitals: livingRealms(game).flatMap((realm) =>
      realm.capitalId
        ? [{ provinceId: realm.capitalId, color: realm.color }]
        : [],
    ),
    labels,
    castles: Object.values(game.castles).map((castle) => ({
      id: castle.id,
      name: castle.name,
      at: castle.position,
      tier: castle.tier,
      color: game.realms[castle.ownerId]!.color,
      siege: !!game.sieges[castle.id],
    })),
    zones: Object.values(game.castles)
      .filter(
        (castle) =>
          castle.ownerId !== game.provinces[castle.provinceId]!.ownerId,
      )
      .map((castle) => ({
        color: game.realms[castle.ownerId]!.color,
        ring: circlePolygon(
          castle.position,
          CASTLE_TIER_CONTROL_RADIUS_KM[castle.tier] * 0.4,
        ).coordinates[0]!,
      })),
    armies: armies.map((army) => ({
      id: army.id,
      at: positionOf(game, army),
      color: game.realms[army.realmId]!.color,
      own: army.realmId === me,
      important: important(army),
      text: shortCount(armySoldiers(army)),
    })),
    routes: armies
      .filter((army) => army.mission && important(army))
      .map((army) => ({
        points: army.mission!.path.map((id) => game.provinces[id]!.center),
        own: army.realmId === me,
      }))
      .filter((route) => route.points.length > 1),
    selectedId: selectedProvince,
    emphasis,
    targets,
  };
}

export function GameMap() {
  const game = useGame();
  const { version, selection, focus } = useStore();
  const [tip, setTip] = useState<{
    pick: MapPick;
    x: number;
    y: number;
  } | null>(null);
  const landKey = Object.values(game.provinces)
    .map((entry) => entry.ownerId)
    .join();
  const labels = useMemo(
    () =>
      livingRealms(game)
        .filter((realm) => realm.capitalId)
        .map((realm) => ({
          id: realm.id,
          name: realm.name,
          at: labelSpot(game, realm.id),
          size: Math.min(3.4, Math.sqrt(provincesOf(game, realm.id).length)),
        })),
    // Names move only when land changes hands.
    [game, landKey],
  );
  const ports = useMemo(
    () =>
      new Set(
        Object.values(game.provinces)
          .filter((entry) => entry.port)
          .map((entry) => entry.id),
      ),
    [game],
  );
  const model = useMemo(
    () => buildModel(game, selection, landKey, labels, ports),
    [game, version, selection, landKey, labels, ports],
  );
  return (
    <>
      <MapCanvas
        model={model}
        focus={focus}
        onPick={(pick) => ui.select(pick)}
        onHover={(pick, x, y) => setTip(pick ? { pick, x, y } : null)}
      />
      {tip ? <MapTip pick={tip.pick} x={tip.x} y={tip.y} /> : null}
    </>
  );
}
