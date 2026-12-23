import { restoreIntelligence } from './intelligence.js';
import { checkState } from './audit.js';
import {
  done,
  foldCapital,
  livingRealms,
  refuse,
  type GameState,
  type Outcome,
} from './state.js';
import { planMonth } from './treasury.js';

/**
 * The saved form of a campaign. Fractions beyond a thousandth mean nothing
 * here, and the monthly books of other empires can be worked out again.
 */
export function writeSave(state: GameState): string {
  const realms = Object.fromEntries(
    Object.entries(state.realms).map(([id, realm]) => [
      id,
      id === state.playerId ? realm : { ...realm, ledger: null },
    ]),
  );
  return JSON.stringify({ ...state, realms }, (_key, value: unknown) =>
    typeof value === 'number' && !Number.isInteger(value)
      ? Math.round(value * 1000) / 1000
      : value,
  );
}

/**
 * Reads a saved campaign. A file that is damaged, or whose numbers do not add
 * up, is turned away with a reason instead of being loaded halfway.
 */
export function readSave(text: string): Outcome<GameState> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return refuse('This file is not a saved game (it is not valid JSON).');
  }
  const state = data as GameState;
  if (typeof data !== 'object' || data === null) {
    return refuse('This file is not a saved game.');
  }
  if (state.format !== 'empire-campaign') {
    return refuse('This file is not a saved V3 campaign.');
  }
  if (state.version !== 1) {
    return refuse(
      'This campaign was saved by a different version of the game.',
    );
  }
  try {
    const problems = checkState(state);
    if (problems.length > 0) {
      return refuse(`This saved game is damaged: ${problems[0]}`);
    }
    for (const realm of livingRealms(state)) {
      // Campaigns saved before capitals had one common reserve.
      foldCapital(state, realm);
      if (realm.ledger?.spent.war === undefined) {
        realm.ledger = planMonth(state, realm).ledger;
      }
    }
    restoreIntelligence(state);
    return done(state);
  } catch {
    return refuse('This saved game is damaged: parts of it are missing.');
  }
}
