import { armySoldiers, type GameState, type Troops } from './state.js';

/**
 * The accounts of the world: nothing negative, nothing counted twice, nobody
 * owned by an empire that no longer exists. Used on saved games and in tests.
 */
export function checkState(state: GameState): string[] {
  const problems: string[] = [];
  const sound = (label: string, value: number): void => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      problems.push(`${label} is not a number.`);
    } else if (value < -1e-6) problems.push(`${label} is below zero.`);
  };
  const whole = (label: string, troops: Troops): void => {
    for (const key of ['soldiers', 'cannons'] as const) {
      sound(`${label} ${key}`, troops[key]);
      if (!Number.isInteger(troops[key])) {
        problems.push(`${label} ${key} is not a whole number.`);
      }
    }
  };
  if (!state.realms[state.playerId]) problems.push('The player is missing.');
  sound('The date', state.day);
  if (state.monthsDone !== Math.floor(state.day / 30)) {
    problems.push('The calendar does not match the months played.');
  }

  for (const realm of Object.values(state.realms)) {
    whole(`${realm.name} reserve`, realm.reserve);
    for (const [key, value] of Object.entries(realm.store)) {
      sound(`${realm.name} ${key}`, value);
    }
    const { military, social, savings } = realm.budget;
    if (Math.abs(military + social + savings - 100) > 0.01) {
      problems.push(`The budget of ${realm.name} is not 100%.`);
    }
    if (realm.capitalId !== null) {
      if (state.provinces[realm.capitalId]?.ownerId !== realm.id) {
        problems.push(`${realm.name} does not hold its capital.`);
      }
    }
  }
  for (const province of Object.values(state.provinces)) {
    const owner = state.realms[province.ownerId];
    if (!owner?.alive) {
      problems.push(`${province.name} belongs to a fallen empire.`);
    }
    whole(`${province.name} garrison`, province.garrison);
    sound(`${province.name} population`, province.population);
    sound(`${province.name} satisfaction`, province.satisfaction);
    for (const [key, value] of Object.entries(province.store)) {
      sound(`${province.name} ${key}`, value);
    }
    for (const link of province.links) {
      const back = state.provinces[link.id]?.links.some(
        (entry) => entry.id === province.id,
      );
      if (!back) problems.push(`A road from ${province.name} leads nowhere.`);
    }
  }
  for (const castle of Object.values(state.castles)) {
    if (!state.realms[castle.ownerId]?.alive) {
      problems.push(`${castle.name} belongs to a fallen empire.`);
    }
    if (!state.provinces[castle.provinceId]?.castleIds.includes(castle.id)) {
      problems.push(`${castle.name} stands nowhere.`);
    }
    whole(`${castle.name} garrison`, castle.garrison);
    for (const [key, value] of Object.entries(castle.store)) {
      sound(`${castle.name} ${key}`, value);
    }
  }
  for (const army of Object.values(state.armies)) {
    if (!state.realms[army.realmId]?.alive) {
      problems.push(`An army serves a fallen empire.`);
    }
    if (!state.provinces[army.provinceId]) {
      problems.push(`The ${army.name} is nowhere.`);
    }
    for (const part of army.contingents) {
      whole(`${army.name} contingent`, part);
      if (!state.realms[part.realmId]?.alive) {
        problems.push('Soldiers of a fallen empire are still marching.');
      }
    }
    if (army.status === 'MARCHING' && !army.mission) {
      problems.push(`The ${army.name} marches without orders.`);
    }
    for (const key of ['food', 'powder', 'equipment'] as const) {
      sound(`${army.name} ${key}`, army[key]);
    }
  }
  for (const siege of Object.values(state.sieges)) {
    const army = state.armies[siege.armyId];
    if (!army || army.status !== 'SIEGE' || armySoldiers(army) <= 0) {
      problems.push('A siege has no besiegers.');
    }
  }
  for (const battle of Object.values(state.battles)) {
    if (state.armies[battle.armyId]?.status !== 'BATTLE') {
      problems.push('A battle has no attacker.');
    }
  }
  return problems;
}
