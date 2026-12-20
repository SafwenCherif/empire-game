# Economy, alliances and field battles (v1, Phase 5)

The world is fictional and classical: the most advanced weapon is the cannon. War is shaped by what each empire can afford, who stands beside it, and how the battle is fought.

## Economy (set by the player)

Each empire has a `EmpireEconomy` (`packages/domain/src/economy.ts`): **treasury**, **income** (gold/year), **granaries** and **harvest** (rations, in thousand-soldier-months), **manpower** (thousands who can be levied), **war readiness** (0-100: health, training, spirit) and **cannons** in the arsenal.

It is event-sourced like everything else: select an empire and press "Set economy" to record a `CUSTOM` event with `metadata.kind = 'ECONOMY_SET'` (target = the empire). `economiesAt(events, empireIds, year)` replays those events, adds income and harvest for each elapsed year, and applies `metadata.economyDeltas` (what campaigns cost and kill). Empires without a recorded economy show placeholder defaults.

## Mobilization: why big armies of poor empires fail

`assessMobilization(economy, { soldiers, cannons, distanceKm })` costs a campaign (soldiers, cannons, hauling over distance, rations for `3 + km/250` months) and derives the army's **condition** (0-100) from the empire's readiness minus penalties for an unpaid treasury, empty granaries, levying more than 35% of manpower, and a long march. Condition scales the army's morale, speed and fighting strength in battle, so an 80k army from a poor, overstretched empire can be worth far less than a well-fed 40k one. Cannons fielded are capped by the arsenal.

## Alliances

`ALLIANCE` events (actor + target) join two empires; one with `metadata.dissolved` ends it (`alliancesAt`, `alliesOf`). In the war room, a leading empire can bring its allies into a coalition, each raising its own army from its own economy.

## War room and field battle

Cannons are part of every war, in every year. Open the war room from the overview or an empire panel: choose attackers and defenders (each a lead plus allies), size each army, its cavalry/archer mix and its cannons, and watch the army condition react. Distances use the empires' centroids; the battle is fought on the defender's soil.

The battle (`packages/domain/src/battle.ts`, `apps/web/src/features/war/`) is a real-time top-down scene:

- Armies are blocks of men and batteries of cannons. Infantry holds, cavalry charges and flanks, archers shoot, **cannons** outrange everyone and shatter morale. Flank and rear attacks, cavalry charges, routs and army-wide collapse are simulated; a rout spreads panic.
- You command the attackers, the defenders, both, or neither (an AI runs any side you do not). Orders: advance / hold / fall back, select blocks and right-click to move or attack, cavalry charge or flank north/south, guns fire at will or focus on a chosen target. Pause and 1x/2x/4x speed.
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
- **March to battle with simulation:** pick the exact battlefield on a map; each army's distance, cost and condition are recomputed for that place, then both armies march from their capitals across the map (28 km a day) and meet at the field.
- **Naval assault:** tick "Also assault from the sea" (pre-ticked when a drawn land has a coast). An automated scene shows the fleet sailing in, bombarding the sea walls and landing troops before the land battle; the attackers start with higher morale and the defenders shaken.

## Wars over land

When you draw land that overlaps another empire's, choosing **Conquer overlapping land** with an existing claiming empire offers **Settle it by war (simulation)**. The war room opens with the attacker and the most-affected defender locked in. If the attackers win, the drawn land is claimed as usual. If they lose, you choose: the defenders **keep their lands** (nothing changes) or the defenders **take land from the attackers**: you draw the lands that change hands and they are conquered for the defenders. A single territory conquest can also be "Settled by war".
