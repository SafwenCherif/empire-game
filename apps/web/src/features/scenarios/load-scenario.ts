import { circlePolygon, economySetMetadata } from '@empire/domain';
import type { TerritoryGeometry } from '@empire/domain';
import {
  appendWorldEvent,
  createConquestTerritory,
} from '../../services/worlds-api.js';
import {
  clipDrawnToLand,
  subtractGeometry,
  unionGeometries,
} from '../map/land-clip.js';
import type { Scenario } from './scenarios.js';

export interface LoadedScenario {
  empireIds: Readonly<Record<string, string>>;
}

/**
 * Builds a scenario's empires and territories in an empty world through the
 * normal territory API: each outline is cut to land and around the earlier
 * territories, then recorded as a founding/claim in the scenario's year.
 */
export async function loadScenario(
  worldId: string,
  scenario: Scenario,
): Promise<LoadedScenario> {
  const empireIds: Record<string, string> = {};
  const placed: TerritoryGeometry[] = [];

  for (const step of scenario.territories) {
    const polygon = {
      type: 'Polygon' as const,
      coordinates: [[...step.outline, step.outline[0]!]],
    };
    let geometry = clipDrawnToLand(polygon);
    if (step.keepPoint) {
      // Coastal strongholds can fall just outside the coarse land mask.
      geometry = unionGeometries([
        ...(geometry ? [geometry] : []),
        circlePolygon(step.keepPoint, 4),
      ]);
    }
    const taken = unionGeometries(placed);
    if (geometry && taken) geometry = subtractGeometry(geometry, taken);
    if (!geometry) {
      throw new Error(`${step.name} has no land left to claim.`);
    }

    const empire = scenario.empires.find((entry) => entry.key === step.empire);
    if (!empire) throw new Error(`Unknown empire ${step.empire}.`);
    const existingId = empireIds[empire.key];
    const result = await createConquestTerritory(worldId, {
      name: step.name,
      geometry,
      geometryProcessed: true,
      geometryRevisions: [],
      year: scenario.year,
      defenderEmpireId: null,
      attackerEmpireId: existingId ?? null,
      ...(existingId
        ? {}
        : { newEmpire: { name: empire.name, color: empire.color } }),
    });
    if (result.empire) empireIds[empire.key] = result.empire.id;
    placed.push(geometry);
  }
  // Each empire starts the scenario with its own economy, set by the scenario.
  for (const empire of scenario.empires) {
    const empireId = empireIds[empire.key];
    if (!empireId) continue;
    await appendWorldEvent(worldId, {
      type: 'CUSTOM',
      title: `${empire.name} takes stock of its economy`,
      description: null,
      actorEmpireId: null,
      targetEmpireId: empireId,
      territoryIds: [],
      metadata: economySetMetadata(empire.economy),
      year: scenario.year,
    });
  }
  return { empireIds };
}
