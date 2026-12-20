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

Open the war room from the overview or an empire panel: choose attackers and defenders (each a lead plus allies), size each army, its cavalry/archer mix and its cannons, and watch the army condition react. Distances use the empires' centroids; the battle is fought on the defender's soil.

The battle (`packages/domain/src/battle.ts`, `apps/web/src/features/war/`) is a real-time top-down scene:

- Armies are blocks of men and batteries of cannons. Infantry holds, cavalry charges and flanks, archers shoot, **cannons** outrange everyone and shatter morale. Flank and rear attacks, cavalry charges, routs and army-wide collapse are simulated; a rout spreads panic.
- You command the attackers, the defenders, both, or neither (an AI runs any side you do not). Orders: advance / hold / fall back, select blocks and right-click to move or attack, cavalry charge or flank north/south, guns fire at will or focus on a chosen target. Pause and 1x/2x/4x speed.
- **Overrule fate** declares either side the winner.
- "Record the battle" writes a `CUSTOM` event with `metadata.battle` (winner, reason, per-empire dead, fled and cannons lost) and `metadata.economyDeltas`, so wars drain treasuries, granaries, manpower and arsenals.

Balance is covered by tests: equal armies are roughly fair, bigger armies, better condition and cannons win, and a coalition fights like one army of the same total size.
