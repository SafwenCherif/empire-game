# The campaign (V3)

The campaign lives in `packages/domain/src/world/`. It is plain TypeScript with
no knowledge of the screen: one state object, and functions that change it. The
web app in `apps/web/src/game/` only reads that state and calls those functions.

## One state, one clock

`GameState` (`state.ts`) holds everything: realms, provinces, castles, armies,
wars, battles waiting to be fought, sieges, friendships, alliances, truces, open
questions, reports and news. A saved game is this object as JSON. `audit.ts`
checks that its accounts add up; it runs on every loaded file and in the tests.

`advanceDay` (`clock.ts`) is the only way time passes. Each day, in this order:
rulers answer new threats, armies march and eat, sieges whose week is over are
played, rulers lead their armies, and on the last day of a month every empire
closes its books once. The clock on screen stops while a question is open, a
planning window is open, or a 3D scene is playing. A week commanded in a 3D siege
is a week for the whole world.

All numbers that shape the balance are in `rules.ts`, including the speeds.

## Land

`geography.ts` builds the territorial graph from the map itself. Districts that
share at least 40 km of border are neighbours by land. Touching at a corner is
not enough. Crossings by water are links of their own: straits up to 60 km, and
sea lanes that need a port to sail from, plus a short list of historical
crossings (`STRATEGIC_CROSSINGS`).

An empire may attack only what it can reach: land next to its own, across a
strait, by sea from its port, or around a castle it holds. `reach` and
`canAttack` (`routes.ts`) answer with a reason either way. The rule binds the
computer as well.

## Money and people

Every month `planMonth` (`treasury.ts`) works out a realm's month and
`closeMonth` applies it. The forecast on screen is the same calculation.

- **Income:** citizens, markets and ports are taxed at rates the ruler sets for
  the empire or for one province; mines and crown lands always pay. Contented
  provinces pay more. New conquests take a year to pay in full, a foreign castle
  costs its province a fifth, and very large empires lose a little to distance.
- **Budget:** 40% military, 30% social, 30% savings by default. Soldiers are paid
  first, out of the military share. The rest buys recruits, cannons, arms, food
  and powder. Money that is not needed returns to the treasury, and part of the
  savings stays in cities and castles as local reserves.
- **Satisfaction** drifts towards what taxes, social spending, war weariness,
  hunger and recent conquest deserve. It drives income, recruits and growth.
- **Limits:** recruits need money, willing people and room below the limit of
  soldiers the land can support, so no budget creates an endless army.

## Soldiers

A soldier is always in exactly one place: the reserve in the capital, a field
army, a garrison, or an army of an ally. `militaryOf` adds these up; nothing
stores a total. Orders move men between pools and are refused if the men, guns or
supplies do not exist. Allied contingents keep their own flag, their losses are
counted for their own empire, and the survivors march home by themselves.

Armies carry food, powder and arms. They tire on the road, recover in camp, and
lose men when the wagons are empty. Reinforcements are convoys that need time.

## War as a campaign

A war lists its stages: battles, cities, sieges, castles. After every battle the
report shows losses, what changed and the choices: carry on with the survivors,
rest, send for reinforcements, go home, or negotiate.

- A battle becomes a `PendingBattle` when the army arrives. It is fought in 3D,
  resolved by the same engine, or, between two computer-led realms, by
  `quickBattle`. `settleBattle` writes the result once: dead, deserters, lost
  guns, powder, spoils. The side that holds the field saves nearly half of its
  fallen.
- Taking a city moves only what is in that city. A capital also loses 30% of the
  central stores, and its court flees to the next city.
- An army that camps at a castle has to be beaten before the castle can be
  besieged, and an army can break a siege in the field.
- When the last city and castle are gone, the realm is annexed: what is left of
  its stores passes on and 15% of its last soldiers join the victor.
- A ruler who has lost every city can still lead a castle's garrison out.

## Castles

A castle has an owner of its own. It keeps 70% of its region's soldiers, gold,
food, powder and guns; the city keeps 30% (`cityShare`). Sieges use the engine in
`siege.ts` with the real garrison and army, week by week on the world's clock.

## Friends

Friendship runs from 0 to 100. Envoys and gifts raise it, at a price and with a
pause before the next one. Alliances need more than 75, and the other court still
weighs power, wars, distance and its other allies. Allies lend real soldiers and
share gold, food and powder. Peace leaves conquests where they are and brings a
truce of a year.

## The other rulers

`ai.ts` gives the same orders as the player and pays the same prices: monthly
policy, garrisons, courting neighbours, declaring war where the odds and the
friendship allow it, answering threats, relieving sieges and making peace.
Difficulty changes only the player's first army and how bold the neighbours are.

## Advice

`adviceFor` (`advice.ts`) always returns at least one next step. If nothing can
be attacked, it says why and what would help.

## Left for later

Rebellions, revolts and independence movements are not in V3. Satisfaction per
province, `homeId` (who held a place first) and war weariness are stored for them.
