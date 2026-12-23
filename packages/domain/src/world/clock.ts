import { updateScouts } from './intelligence.js';
import { governRealm, leadArmies, respondToThreats } from './ai.js';
import { raiseMatters } from './council.js';
import { driftRelations } from './diplomacy.js';
import { militaryOf, powerOf } from './forces.js';
import { WORLD_RULES } from './rules.js';
import { advanceSieges } from './sieges.js';
import { livingRealms, provincesOf, type GameState } from './state.js';
import { closeMonth } from './treasury.js';
import { advanceArmies } from './war.js';

/**
 * The one clock of the world. Every change that takes time happens inside
 * `advanceDay`, in a fixed order, so marches, sieges, recruits, taxes and the
 * plans of other rulers can never drift apart.
 */
export function advanceDay(state: GameState): void {
  if (state.ending === 'DEFEAT') return;
  state.day += 1;
  respondToThreats(state);
  advanceArmies(state);
  advanceSieges(state);
  leadArmies(state);
  const month = Math.floor(state.day / WORLD_RULES.daysPerMonth);
  // Counted, not merely detected: a month is closed exactly once.
  while (state.monthsDone < month) closeWorldMonth(state);
  updateScouts(state);
}

function closeWorldMonth(state: GameState): void {
  state.monthsDone += 1;
  const realms = livingRealms(state);
  for (const realm of realms) closeMonth(state, realm);
  driftRelations(state);
  for (const realm of realms) governRealm(state, realm);
  raiseMatters(state);
  for (const [key, day] of Object.entries(state.cooldowns)) {
    if (day < state.day) delete state.cooldowns[key];
  }
  for (const [key, day] of Object.entries(state.truces)) {
    if (day < state.day) delete state.truces[key];
  }
  // Wars long over are kept only if the player fought in them.
  for (const war of Object.values(state.wars)) {
    const own = [war.attackerId, war.defenderId].includes(state.playerId);
    if (war.endDay !== null && !own && state.day - war.endDay > 360) {
      delete state.wars[war.id];
    }
  }
  const player = state.realms[state.playerId]!;
  if (player.alive) {
    player.history.push({
      day: state.day,
      power: powerOf(state, player.id).total,
      gold: Math.round(player.store.gold),
      soldiers: militaryOf(state, player.id).total,
      provinces: provincesOf(state, player.id).length,
      income: Math.round(player.ledger?.income.total ?? 0),
    });
    if (player.history.length > 240) player.history.shift();
  }
}

/** Runs the world until something needs the player, or for so many days. */
export function advanceUntil(
  state: GameState,
  days: number,
  stop: (state: GameState) => boolean = (now) => now.decisions.length > 0,
): number {
  let passed = 0;
  while (passed < days && !stop(state)) {
    advanceDay(state);
    passed += 1;
  }
  return passed;
}
