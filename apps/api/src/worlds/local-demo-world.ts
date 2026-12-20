import type { World, WorldSimulationInput } from '@empire/domain';

const WORLD_ID = '10000000-0000-4000-8000-000000000001';

const world: World = {
  id: WORLD_ID,
  ownerId: 'f0000000-0000-4000-8000-000000000001',
  name: 'Mediterranean Sandbox',
  description:
    'A blank world for creating territories, empires, and history through time.',
  startYear: 1000,
  currentYear: 1000,
  endYear: 1200,
  status: 'ACTIVE',
};

export function createLocalDemoWorld(): WorldSimulationInput {
  return structuredClone({
    world,
    empires: [],
    territories: [],
    events: [],
  });
}
