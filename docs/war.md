# Armies and field battles

> The battle engine, the 3D scenes and the films serve both the campaign and the
> sandbox. The economy, mobilization and war room described here are those of the
> sandbox; [campaign.md](campaign.md) describes how the campaign raises armies.

The world is fictional and classical: the most advanced weapon is the cannon. War is shaped by what each empire can afford, who stands beside it, and how the battle is fought.

## Economy (set by the player)

Each empire has a `EmpireEconomy` (`packages/domain/src/economy.ts`): **treasury**, **income** (gold/year), **granaries** and **harvest** (rations, in thousand-soldier-months), **manpower** (thousands who can be levied), **war readiness** (0-100: health, training, spirit) and **cannons** in the arsenal.

It is event-sourced like everything else: select an empire and press "Set economy" to record a `CUSTOM` event with `metadata.kind = 'ECONOMY_SET'` (target = the empire). `economiesAt(events, empireIds, year)` replays those events, adds income and harvest for each elapsed year, and applies `metadata.economyDeltas` (what campaigns cost and kill). Empires without a recorded economy show placeholder defaults.

It replays in peacetime too: each year readiness climbs back by up to 7 points and manpower by 3% towards the level the player last set.

## The army: six stats that decide the fight

`assessMobilization(economy, mobilization)` (`packages/domain/src/army.ts`) turns a plan into an army. The plan is the number of men and cannons, the distance, and four choices: march pace (careful, steady, forced), rations (half, full, generous), pay (none, half, full, bonus) and days of rest before the fight.

| Stat      | Calculated from                                                     | Effect in battle                      |
| --------- | ------------------------------------------------------------------- | ------------------------------------- |
| Training  | War readiness, and how many of the men are professionals            | Fighting skill, steadiness            |
| Equipment | Whether arms and guns were paid for                                 | Damage dealt and taken, rounds a gun  |
| Food      | Rations carried, forage on the way, losses by the wagons            | How fast men tire                     |
| Freshness | Kilometres, days and pace of the march, minus rest                  | Starting energy, reloading            |
| Health    | Readiness, food, exhaustion and time on campaign                    | Wounds                                |
| Morale    | Pay, food, health, the king, and whether the army defends its homes | Starting morale, how easily it breaks |

- **Kilometres:** big armies with many guns are slow (`marchSpeedKmPerDay`), so the same road costs them more days, food and stragglers.
- **Food:** the road itself eats: wagon losses rise with distance and forage falls with army size. Levying many men leaves harvest to rot.
- **Condition** is the weighted geometric mean of the six, so one terrible stat cannot be hidden by five good ones.
- **Always calculated, always yours:** the planner (`army-planner.tsx`) shows each stat with its reason. Drag a bar to set it by hand; "Use calculated stats" goes back. It can also suggest an army: elite, best affordable or mass levy.

The forecast in the war room (`fightingStrength`, `winChance`) is tuned against simulated battles.

## Alliances

`ALLIANCE` events (actor + target) join two empires; one with `metadata.dissolved` ends it (`alliancesAt`, `alliesOf`). In the war room, a leading empire can bring its allies into a coalition, each raising its own army from its own economy.

## War room and field battle

Cannons are part of every war, in every year. Open the war room from the overview or an empire panel: choose attackers and defenders (each a lead plus allies), size each army, its cavalry/archer mix and its cannons, and watch the army condition react. Distances use the empires' centroids; the battle is fought on the defender's soil.

The battle (`packages/domain/src/battle.ts`, `battle-view.ts` and `battle-scene.tsx` in `apps/web/src/features/war/`) is a real-time 3D scene that fills the window:

- Armies are blocks of men and batteries of cannons. Infantry holds, cavalry charges and flanks, archers shoot, **cannons** outrange everyone. A ball takes time to arrive and bounces through the ranks; under 170 units guns switch to canister. Men tire as they fight and recover when they rest. Flank attacks, charges, routs and army-wide collapse are simulated.
- **Commanding:** click a troop card, a block or drag a box; right-click to move or attack; **right-drag to draw a battle line** and the selected blocks spread along it. Formations: line, square (against cavalry), loose (against guns), wedge (to break through). You command either side, both or neither. Orders also work while paused. Speeds are 1/2x to 4x, and "Controls" lists every key.
- **Watching:** a close-up window follows the best moment on the field and "Cinema" gives it the whole screen. Camera: WASD, Q/E, wheel, middle-drag, or click the small map.
- **Overrule fate** declares either side the winner.
- "Record the battle" writes a `CUSTOM` event with `metadata.battle` (winner, reason, per-empire dead, fled and cannons lost) and `metadata.economyDeltas`, so wars drain treasuries, granaries, manpower and arsenals.

Balance is covered by tests: equal armies are roughly fair, bigger armies, better condition and cannons win, and a coalition fights like one army of the same total size.

## Kings

Each empire in a battle can bring its **king** (a checkbox in the war room; on by default) with a royal guard of 1,200 elite men, shown with a crown and the empire's standard. Soldiers fight harder in sight of their king. If a lead king is **slain** the battle ends (`KING_SLAIN`) and his host dissolves in panic; an allied king's death shakes his own army. Kings stay behind the line unless you order otherwise: **The king leads the attack**, **holds back** or **withdraws**. You choose which blocks stand with him: select blocks, then **Guard the king** (stay beside him and defend him) or **Escort the king into battle** (ride with him wherever he attacks). Right-click your own king with blocks selected to guard him (Shift-right-click to escort). The AI pulls its king back and rallies guards when the enemy nears.

## Capitals

When an empire is founded its capital is placed at a random spot **inside** its founding lands (`randomPointInGeometry`, stored as `Empire.capital`) and drawn as a star on the map. Armies march from the capital while the empire still holds it, otherwise from the middle of its lands (`empireSeat`); that distance feeds the mobilization cost and the army's condition.

## War room modes

- **Resolve instantly:** both armies are commanded by the AI and you get the result (`autoResolveBattle`).
- **March to battle:** straight into the battle scene on the defender's soil.
- **March to battle with simulation:** pick the exact battlefield on a map; each army's distance, cost and condition are recomputed for that place, then both armies march from their capitals across the map, each at its own speed, and meet at the field.
- **The king's march-out:** with "Watch the king lead his army out of the capital first" ticked, a short film (`parade-view.ts`) shows the royal guard, the king, then cavalry, infantry, archers and cannons leaving through a cheering crowd. The length of each column follows the army's real make-up.
- **Naval assault:** tick "Also assault from the sea" (pre-ticked when a drawn land has a coast). A film (`naval-view.ts`) shows the fleet sailing in, its broadsides breaking the sea wall and boats landing troops before the land battle; the attackers start with higher morale and the defenders shaken.

Both films have a Skip button, and Escape skips them too.

## Wars over land

When you draw land that overlaps another empire's, choosing **Conquer overlapping land** with an existing claiming empire offers **Settle it by war (simulation)**. The war room opens with the attacker and the most-affected defender locked in. If the attackers win, the drawn land is claimed as usual. If they lose, you choose: the defenders **keep their lands** (nothing changes) or the defenders **take land from the attackers**: you draw the lands that change hands and they are conquered for the defenders. A single territory conquest can also be "Settled by war".

## The 3D engine

`apps/web/src/features/scene3d/` holds what all scenes share, built on three.js and loaded only when a scene opens. Everything is drawn from code; there are no model or image files.

- `stage.ts`: renderer, light, camera, second camera for close-ups, and a frame loop that lowers its own quality on slow computers (lighter shadows, then none).
- `crowd.ts` and `models.ts`: thousands of figures in one draw call each, animated on the graphics card.
- `castle.ts`: the castle, with a stretch of wall laid stone by stone so it can fall and be rebuilt.
- `sky.ts`, `weather.ts`, `water.ts`, `terrain.ts`, `particles.ts`: day and night, rain and snow, the sea, land, smoke and fire.
- `cinematic.tsx`: the frame around the films. If a computer has no 3D graphics, films are passed over and sieges still play on their numbers.

## In a campaign

- `ForceSpec.exact` fields exactly the soldiers of the army; the royal guard is
  taken from its ranks. `gunScale` weakens single guns, because campaign armies
  bring many more of them, and `cover` is the help of a city's walls.
- Leaving a battle is `concedeBattle`: a defeat with the losses so far.
- **King's view** (V): ride with the king. His guard forms up beside and behind
  him, so that nobody stands between him and the battle.
