import { checkState } from './audit.js';
import { done, refuse, type GameState, type Outcome } from './state.js';

export const writeSave = (state: GameState): string => JSON.stringify(state);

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
    return problems.length > 0
      ? refuse(`This saved game is damaged: ${problems[0]}`)
      : done(state);
  } catch {
    return refuse('This saved game is damaged: parts of it are missing.');
  }
}
