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

A soldier is always at exactly one post: the capital's reserve, a city, a castle,
a field army, or an army of an ally. `militaryOf` adds these up; nothing stores a
total. The capital has no second garrison: its reserve defends it.

`mobilise.ts` is the one command post. `mobilise` calls soldiers and cannons from
any number of posts to one goal: an army, a city, a castle, the capital, or a new
army at a muster point. All calls are checked first, so either every column sets
out or none does. The men travel real roads as columns (`role: 'COLUMN'`) and join
up on arrival. Splitting, merging, renaming, choosing the main army, spreading
garrisons and sending borrowed garrisons back all build on it.

- **Main army and ruler:** one army is the main one. The ruler leads one army at a
  time and has to ride to it.
- **On the road:** a marching army can be halted or given a new order. It turns off
  at the last place it passed and needs the time to get back.
- **Help in time:** a battle lasts up to two days (`battleDays`). Columns that come
  in before it ends take part, on both sides.
- **Supplies:** columns take food, powder and arms from the store they leave.
  Inside the realm the central granaries feed armies; abroad they live from their
  wagons.
- **Winter** (December to February) slows every road, raises what men eat and wears
  down anyone in the open.

## What the economy arms

Recruits need money, willing people and room below the limit the land supports.
Cannons need money, foundries (mines and workshops, `foundryCapacity`) and enough
soldiers to serve them. Soldiers away from home cost a third more, shown as the
cost of war. Everything gathers in the capital. Great parks of artillery help less
and less per gun (`gunScaleFor`).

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
- Beaten defenders do not vanish (`retreat.ts`). The survivors shut themselves up in
  their castle, as far as there is room, or march to another friendly place, or
  both. The player decides for his own; other rulers use `planRetreat`.
- An army that camps at a castle has to be beaten before the castle can be
  besieged, and an army can break a siege in the field.
- When the last city and castle are gone, the realm is annexed: what is left of
  its stores passes on and 15% of its last soldiers join the victor.
- A ruler who has lost every city can still lead a castle's garrison out.

## Castles

A castle has an owner of its own. It keeps 70% of its region's soldiers, gold,
food, powder and guns; the city keeps 30% (`cityShare`). Sieges use the engine in
`siege.ts` with the real garrison and army, week by week on the world's clock.

When a siege begins, by the player or against him, the game asks at once whether he
wants to command it in 3D. He can lead either side. A castle has limited room
(`castleRoom`); a crowded one eats and drinks its stores faster and falls ill. Its
cellars are filled from the realm's granaries, and the guns on its walls need
powder. An intact wall is much harder to storm than a breach (`escalade`). A
garrison that surrenders under a white flag marches home without its guns.

## Friends

Friendship runs from 0 to 100. Envoys and gifts raise it, at a price and with a
pause before the next one. Alliances need more than 75, and the other court still
weighs power, wars, distance and its other allies. Allies lend real soldiers and
share gold, food and powder. Peace leaves conquests where they are and brings a
truce of a year.

## The other rulers

`ai.ts` gives the same orders as the player and pays the same prices: monthly
policy, garrisons, gathering a defence from several posts, courting neighbours, declaring war where the odds and the
friendship allow it, answering threats, relieving sieges and making peace.
Difficulty changes only the player's first army and how bold the neighbours are.

## Advice

`adviceFor` (`advice.ts`) always returns at least one next step. If nothing can
be attacked, it says why and what would help.

## Left for later

Rebellions, revolts and independence movements are not in V3. Satisfaction per
province, `homeId` (who held a place first) and war weariness are stored for them.
