import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ALLIANCE_DISSOLVED,
  ARMY_SIZES,
  CASTLE_TIER_CONTROL_RADIUS_KM,
  castleControl,
  castlesAtYear,
  alliancesAt,
  alliesOf,
  campaignDeltas,
  circlePolygon,
  economiesAt,
  economyDeltaMetadata,
  economySetMetadata,
  empireCentroid,
  forceOutcomes,
  estimateSiegeOdds,
  geometryContainsPoint,
  MAX_SIEGE_ENGINES,
  MIN_SIEGE_ENGINES,
  resolveSiege,
  SIEGE_TERRITORY_PREFIX,
  siegeEngineForYear,
  siegeRegion,
  SimulationEngine,
} from '@empire/domain';
import type {
  ArmySize,
  BattleState,
  Castle,
  EmpireEconomy,
  Position,
  SiegeResult,
  TerritoryGeometry,
} from '@empire/domain';
const WorldMap = lazy(() => import('./features/map/world-map.tsx'));
import {
  API_BASE_URL,
  DEMO_WORLD_ID,
  appendWorldEvent,
  type CreateWorldEventInput,
  createConquestTerritory,
  fetchWorldSnapshot,
  IS_LOCAL_DEMO_MODE,
} from './services/worlds-api.js';
import { useSimulatorStore } from './stores/simulator-store.js';
import SiegeScene from './features/siege/siege-scene.js';
import { ARMY_LABELS, ENGINE_LABELS } from './features/siege/siege-labels.js';
import { EmpireWarPanel } from './features/war/empire-war-panel.js';
import { WarRoom, type BattleLaunch } from './features/war/war-room.js';
import BattleScene from './features/war/battle-scene.js';
import { loadScenario } from './features/scenarios/load-scenario.js';
import { SCENARIOS, type Scenario } from './features/scenarios/scenarios.js';
import { YearTimeline } from './features/timeline/year-timeline.js';
import {
  clipDrawnToLand,
  intersectGeometries,
  subtractGeometry,
  unionGeometries,
} from './features/map/land-clip.js';

const REASON_TEXT = {
  ROUT: 'The beaten army broke and fled the field.',
  WITHDRAWAL: 'The beaten army withdrew from the field.',
  ANNIHILATION: 'The beaten army was cut to pieces.',
  EXHAUSTION: 'Night fell with neither army able to finish the other.',
  DECREE: 'The outcome was decreed by the sovereign.',
} as const;

interface SiegePlan {
  castle: Castle;
  attackerId: string;
  holderId: string | null;
  armySize: ArmySize;
  engines: number;
  year: number;
  result: SiegeResult;
}

function formatYear(year: number): string {
  return year < 0 ? `${Math.abs(year)} BC` : `${year} AD`;
}

function formatArea(areaSqKm: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(
    areaSqKm,
  );
}

function eventGlyph(type: string): string {
  if (type === 'CONQUEST') return '⚔';
  if (type === 'TREATY' || type === 'ALLIANCE') return '✳';
  if (type === 'REBELLION') return '⌁';
  return '·';
}

function generatedEmpireColor(index: number): string {
  const hue = (index * 137.508) % 360;
  const saturation = 0.62;
  const lightness = 0.52;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const section = hue / 60;
  const secondary = chroma * (1 - Math.abs((section % 2) - 1));
  const [red, green, blue] =
    section < 1
      ? [chroma, secondary, 0]
      : section < 2
        ? [secondary, chroma, 0]
        : section < 3
          ? [0, chroma, secondary]
          : section < 4
            ? [0, secondary, chroma]
            : section < 5
              ? [secondary, 0, chroma]
              : [chroma, 0, secondary];
  const offset = lightness - chroma / 2;
  return `#${[red, green, blue]
    .map((channel) =>
      Math.round((channel + offset) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

export default function App() {
  const snapshot = useSimulatorStore((state) => state.snapshot);
  const isLoading = useSimulatorStore((state) => state.isLoading);
  const error = useSimulatorStore((state) => state.error);
  const selectedTerritoryId = useSimulatorStore(
    (state) => state.selectedTerritoryId,
  );
  const selectedEmpireId = useSimulatorStore((state) => state.selectedEmpireId);
  const timelineYear = useSimulatorStore((state) => state.timelineYear);
  const isPlaying = useSimulatorStore((state) => state.isPlaying);
  const playbackSpeed = useSimulatorStore((state) => state.playbackSpeed);
  const setTimelineYear = useSimulatorStore((state) => state.setTimelineYear);
  const togglePlayback = useSimulatorStore((state) => state.togglePlayback);
  const stepBackward = useSimulatorStore((state) => state.stepBackward);
  const stepForward = useSimulatorStore((state) => state.stepForward);
  const setPlaybackSpeed = useSimulatorStore((state) => state.setPlaybackSpeed);
  const setSnapshot = useSimulatorStore((state) => state.setSnapshot);
  const setLoading = useSimulatorStore((state) => state.setLoading);
  const setError = useSimulatorStore((state) => state.setError);
  const selectTerritory = useSimulatorStore((state) => state.selectTerritory);
  const selectEmpire = useSimulatorStore((state) => state.selectEmpire);
  const selectedCastleId = useSimulatorStore((state) => state.selectedCastleId);
  const selectCastle = useSimulatorStore((state) => state.selectCastle);
  const [attackerEmpireId, setAttackerEmpireId] = useState('');
  const [confirmingConquest, setConfirmingConquest] = useState(false);
  const [conquestBusy, setConquestBusy] = useState(false);
  const [conquestError, setConquestError] = useState<string | null>(null);
  const [conquestFeedback, setConquestFeedback] = useState<string | null>(null);
  const [draftGeometry, setDraftGeometry] = useState<TerritoryGeometry | null>(
    null,
  );
  const [draftYear, setDraftYear] = useState<number | null>(null);
  const [draftOverlapTerritoryIds, setDraftOverlapTerritoryIds] = useState<
    string[]
  >([]);
  const [draftOverlapPolicy, setDraftOverlapPolicy] = useState<
    'RESPECT' | 'CONQUER'
  >('RESPECT');
  const [draftTerritoryName, setDraftTerritoryName] = useState('');

  const [draftAttackerId, setDraftAttackerId] = useState('');
  const [draftCreateEmpire, setDraftCreateEmpire] = useState(false);
  const [draftEmpireName, setDraftEmpireName] = useState('');
  const [draftEmpireColor, setDraftEmpireColor] = useState('#d94343');
  const [drawnConquestBusy, setDrawnConquestBusy] = useState(false);
  const [drawnConquestError, setDrawnConquestError] = useState<string | null>(
    null,
  );
  const [besiegerId, setBesiegerId] = useState('');
  const [armySize, setArmySize] = useState<ArmySize>('FIELD_ARMY');
  const [engineCount, setEngineCount] = useState(3);
  const [siegeMode, setSiegeMode] = useState<'FATE' | 'DECREE'>('FATE');
  const [siegePlan, setSiegePlan] = useState<SiegePlan | null>(null);
  const [warRoom, setWarRoom] = useState<{ attackerId: string | null } | null>(
    null,
  );
  const [battleLaunch, setBattleLaunch] = useState<BattleLaunch | null>(null);
  const [warBusy, setWarBusy] = useState(false);
  const [warError, setWarError] = useState<string | null>(null);
  const [scenarioBusy, setScenarioBusy] = useState(false);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const scenarioPresetRef = useRef<{
    castleId: string;
    attackerId: string;
    armySize: ArmySize;
    engines: number;
  } | null>(null);
  const [besiegeBusy, setBesiegeBusy] = useState(false);
  const [besiegeError, setBesiegeError] = useState<string | null>(null);
  const [besiegeFeedback, setBesiegeFeedback] = useState<{
    castleId: string;
    text: string;
  } | null>(null);
  const simulationEngine = useMemo(
    () => (snapshot ? new SimulationEngine(snapshot) : null),
    [snapshot],
  );
  const reconstructedState = useMemo(() => {
    if (!snapshot || !simulationEngine) return null;
    const year = timelineYear ?? snapshot.world.currentYear;
    return simulationEngine.getWorldState(year);
  }, [simulationEngine, snapshot, timelineYear]);
  const visibleYear = timelineYear ?? snapshot?.world.currentYear ?? null;
  const territoriesForTimeline = useMemo(() => {
    if (!simulationEngine || visibleYear === null) return [];
    return simulationEngine.getTerritoriesForYear(visibleYear);
  }, [simulationEngine, visibleYear]);
  const castleViews = useMemo(() => {
    if (!reconstructedState || visibleYear === null) return [];
    return castlesAtYear(visibleYear).map((castle) => ({
      castle,
      control: castleControl(
        castle,
        territoriesForTimeline,
        reconstructedState.ownership,
      ),
    }));
  }, [reconstructedState, territoriesForTimeline, visibleYear]);
  const economies = useMemo(
    () =>
      snapshot && visibleYear !== null
        ? economiesAt(
            snapshot.events,
            snapshot.empires.map((empire) => empire.id),
            visibleYear,
          )
        : {},
    [snapshot, visibleYear],
  );
  const alliancePairs = useMemo(
    () =>
      snapshot && visibleYear !== null
        ? alliancesAt(snapshot.events, visibleYear)
        : new Set<string>(),
    [snapshot, visibleYear],
  );
  const empireCentroids = useMemo(() => {
    const result: Record<string, Position | null> = {};
    if (!snapshot || !reconstructedState) return result;
    for (const empire of snapshot.empires) {
      result[empire.id] = empireCentroid(
        empire.id,
        territoriesForTimeline,
        reconstructedState.ownership,
      );
    }
    return result;
  }, [reconstructedState, snapshot, territoriesForTimeline]);
  const siegeOdds = useMemo(() => {
    if (!selectedCastleId || !besiegerId || visibleYear === null) return null;
    const castle = castleViews.find(
      (view) => view.castle.id === selectedCastleId,
    )?.castle;
    if (!castle) return null;
    return estimateSiegeOdds({
      castle,
      year: visibleYear,
      armySize,
      engines: engineCount,
    });
  }, [
    armySize,
    besiegerId,
    castleViews,
    engineCount,
    selectedCastleId,
    visibleYear,
  ]);
  const advanceYear = useCallback(() => {
    if (snapshot) stepForward(snapshot.world.endYear);
  }, [snapshot, stepForward]);

  useEffect(() => {
    setAttackerEmpireId('');
    setConfirmingConquest(false);
    setConquestError(null);
    setConquestFeedback(null);
  }, [selectedTerritoryId]);

  useEffect(() => {
    setBesiegeError(null);
    const preset = scenarioPresetRef.current;
    if (preset && preset.castleId === selectedCastleId) {
      // A freshly loaded scenario suggests who should besiege, and how.
      scenarioPresetRef.current = null;
      setBesiegerId(preset.attackerId);
      setArmySize(preset.armySize);
      setEngineCount(preset.engines);
    } else {
      setBesiegerId('');
    }
  }, [selectedCastleId]);

  const loadWorld = useCallback(
    async (signal?: AbortSignal): Promise<boolean> => {
      setLoading(true);
      setError(null);
      try {
        const world = await fetchWorldSnapshot(DEMO_WORLD_ID, signal);
        setSnapshot(world);
        return true;
      } catch (loadError) {
        if (
          loadError instanceof DOMException &&
          loadError.name === 'AbortError'
        ) {
          return false;
        }
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'The world could not be loaded.',
        );
        return false;
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [setError, setLoading, setSnapshot],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadWorld(controller.signal);
    return () => controller.abort();
  }, [loadWorld]);

  if (!snapshot && isLoading) {
    return (
      <main className="state-screen">
        <div className="state-mark">E</div>
        <p className="eyebrow">OPENING THE ATLAS</p>
        <h1>Reconstructing your world</h1>
        <p className="state-copy">
          Loading territories and their recorded history…
        </p>
        <div className="loading-line" />
      </main>
    );
  }

  if (!snapshot || !reconstructedState || !simulationEngine) {
    return (
      <main className="state-screen error-screen">
        <div className="state-mark">E</div>
        <p className="eyebrow">WORLD UNAVAILABLE</p>
        <h1>The atlas could not be opened.</h1>
        <p className="state-copy error-message">
          {error ?? 'The API request failed.'}
        </p>
        <div className="setup-note">
          <strong>Check the local services</strong>
          <span>API: {API_BASE_URL}</span>
          <span>World: {DEMO_WORLD_ID}</span>
          <span>
            {IS_LOCAL_DEMO_MODE
              ? 'Check the local API process and its demo configuration.'
              : 'Set DATABASE_URL, apply the migration, and run the demo seed.'}
          </span>
        </div>
        <button className="button-primary" onClick={() => void loadWorld()}>
          Retry connection
        </button>
      </main>
    );
  }

  const { world, empires, events } = snapshot;
  const state = reconstructedState;
  const year = timelineYear ?? world.currentYear;
  const territories = territoriesForTimeline;
  const selectedTerritory = territories.find(
    (territory) => territory.id === selectedTerritoryId,
  );
  const selectedOwnerId = selectedTerritory
    ? state.ownership[selectedTerritory.id]
    : null;
  const selectedOwner = empires.find((empire) => empire.id === selectedOwnerId);
  const selectedEmpire = empires.find(
    (empire) => empire.id === selectedEmpireId,
  );
  const selectedCastleView = castleViews.find(
    (view) => view.castle.id === selectedCastleId,
  );
  const selectedCastleOwner = selectedCastleView
    ? empires.find(
        (empire) => empire.id === selectedCastleView.control.empireId,
      )
    : undefined;
  const selectedCastleTerritory = selectedCastleView
    ? territories.find(
        (territory) => territory.id === selectedCastleView.control.territoryId,
      )
    : undefined;
  const availableAttackers = empires.filter(
    (empire) =>
      state.activeEmpireIds.includes(empire.id) &&
      empire.id !== selectedOwnerId,
  );
  const selectedAttacker = availableAttackers.find(
    (empire) => empire.id === attackerEmpireId,
  );
  const visibleEvents = events.filter((event) => event.year <= year);
  const recentEvents = [...visibleEvents].reverse().slice(0, 5);
  const ownedTerritories = Object.values(state.ownership).filter(
    Boolean,
  ).length;

  const confirmTerritoryConquest = async (): Promise<void> => {
    if (
      !IS_LOCAL_DEMO_MODE ||
      year !== world.currentYear ||
      !selectedTerritory ||
      !selectedAttacker
    ) {
      return;
    }

    setConquestBusy(true);
    setConquestError(null);
    setConquestFeedback(null);
    try {
      const event = await appendWorldEvent(world.id, {
        type: 'CONQUEST',
        title: selectedOwner
          ? `${selectedAttacker.name} conquers ${selectedTerritory.name}`
          : `${selectedAttacker.name} claims ${selectedTerritory.name}`,
        description: selectedOwner
          ? `${selectedTerritory.name} changes hands after a decisive campaign.`
          : `${selectedTerritory.name} is claimed as free land.`,
        actorEmpireId: selectedAttacker.id,
        targetEmpireId: selectedOwner?.id ?? null,
        territoryIds: [selectedTerritory.id],
        metadata: { result: 'VICTORY', localDemo: true },
      });
      const refreshed = await loadWorld();
      if (!refreshed) {
        setConquestError(
          'The conquest was recorded, but the updated map could not be loaded. Refresh the page to see the result.',
        );
        setConfirmingConquest(false);
        return;
      }
      selectTerritory(selectedTerritory.id);
      setConfirmingConquest(false);
      setConquestFeedback(
        `${selectedAttacker.name} conquered ${selectedTerritory.name} in ${formatYear(event.year)}.`,
      );
    } catch (error) {
      setConquestError(
        error instanceof Error ? error.message : 'The conquest was rejected.',
      );
      setConfirmingConquest(false);
    } finally {
      setConquestBusy(false);
    }
  };

  const postWarEvent = async (
    input: CreateWorldEventInput,
    reselectEmpireId?: string,
    eventYear: number = year,
  ): Promise<boolean> => {
    setWarBusy(true);
    setWarError(null);
    try {
      await appendWorldEvent(world.id, { ...input, year: eventYear });
      const refreshed = await loadWorld();
      if (!refreshed) {
        throw new Error(
          'The event was recorded, but the world could not be reloaded. Refresh the page.',
        );
      }
      setTimelineYear(eventYear);
      if (reselectEmpireId) selectEmpire(reselectEmpireId);
      return true;
    } catch (error) {
      setWarError(
        error instanceof Error ? error.message : 'The event was rejected.',
      );
      return false;
    } finally {
      setWarBusy(false);
    }
  };

  const saveEconomy = (
    empire: { id: string; name: string },
    values: EmpireEconomy,
  ): void => {
    void postWarEvent(
      {
        type: 'CUSTOM',
        title: `${empire.name} reviews its economy`,
        description: `Treasury ${Math.round(values.treasury)}, income ${Math.round(values.income)}, manpower ${Math.round(values.manpower)}k, readiness ${Math.round(values.readiness)}, cannons ${Math.round(values.cannons)}.`,
        actorEmpireId: null,
        targetEmpireId: empire.id,
        territoryIds: [],
        metadata: economySetMetadata(values),
      },
      empire.id,
    );
  };

  const changeAlliance = (
    empire: { id: string; name: string },
    otherId: string,
    dissolve: boolean,
  ): void => {
    const other = empires.find((entry) => entry.id === otherId);
    if (!other) return;
    void postWarEvent(
      {
        type: 'ALLIANCE',
        title: dissolve
          ? `${empire.name} and ${other.name} end their alliance`
          : `${empire.name} and ${other.name} form an alliance`,
        description: null,
        actorEmpireId: empire.id,
        targetEmpireId: other.id,
        territoryIds: [],
        metadata: dissolve ? { ...ALLIANCE_DISSOLVED } : {},
      },
      empire.id,
    );
  };

  const recordBattle = async (
    launch: BattleLaunch,
    battle: BattleState,
  ): Promise<void> => {
    const result = battle.result;
    if (!result) return;
    const outcomes = forceOutcomes(battle);
    const deltas: Record<string, Partial<EmpireEconomy>> = {};
    for (const participant of launch.participants) {
      const outcome = outcomes.find(
        (entry) => entry.empireId === participant.empireId,
      );
      deltas[participant.empireId] = campaignDeltas(participant.assessment, {
        deadThousands: (outcome?.deadMen ?? 0) / 1000,
        cannonsLost: outcome?.lostCannons ?? 0,
      });
    }
    const leadA = launch.participants.find((entry) => entry.side === 'A')!;
    const leadB = launch.participants.find((entry) => entry.side === 'B')!;
    const winner =
      result.winner === 'DRAW' ? null : result.winner === 'A' ? leadA : leadB;
    const loser = winner === leadA ? leadB : leadA;
    const ok = await postWarEvent(
      {
        type: 'CUSTOM',
        title: winner
          ? `${winner.name} defeats ${loser.name} in the field`
          : `${leadA.name} and ${leadB.name} fight an indecisive battle`,
        description: `${REASON_TEXT[result.reason]} Fought with ${launch.participants
          .map((entry) => `${entry.name} (${entry.mobilization.soldiers}k)`)
          .join(', ')}.`,
        actorEmpireId: (winner ?? leadA).empireId,
        targetEmpireId: (winner ? loser : leadB).empireId,
        territoryIds: [],
        metadata: {
          battle: {
            winner: result.winner,
            reason: result.reason,
            seconds: Math.round(result.time),
            decreed: result.reason === 'DECREE',
            forces: outcomes.map((outcome) => ({
              empireId: outcome.empireId,
              name: outcome.name,
              side: outcome.side,
              startMen: outcome.startMen,
              deadMen: outcome.deadMen,
              fledMen: outcome.fledMen,
              startCannons: outcome.startCannons,
              lostCannons: outcome.lostCannons,
            })),
          },
          ...economyDeltaMetadata(deltas),
        },
      },
      undefined,
      launch.year,
    );
    if (ok) setBattleLaunch(null);
  };

  const startScenario = async (scenario: Scenario): Promise<void> => {
    if (!IS_LOCAL_DEMO_MODE) return;
    setScenarioBusy(true);
    setScenarioError(null);
    try {
      const { empireIds } = await loadScenario(world.id, scenario);
      const attackerId = empireIds[scenario.focus.besiegerEmpire];
      if (attackerId) {
        scenarioPresetRef.current = {
          castleId: scenario.focus.castleId,
          attackerId,
          armySize: scenario.focus.armySize,
          engines: scenario.focus.engines,
        };
      }
      const refreshed = await loadWorld();
      if (!refreshed) {
        throw new Error(
          'The scenario was created, but the map could not be reloaded. Refresh the page.',
        );
      }
      setTimelineYear(scenario.year);
      selectCastle(scenario.focus.castleId);
    } catch (error) {
      scenarioPresetRef.current = null;
      setScenarioError(
        error instanceof Error ? error.message : 'The scenario failed to load.',
      );
    } finally {
      setScenarioBusy(false);
    }
  };

  const layHostSiege = (): void => {
    if (!IS_LOCAL_DEMO_MODE || !selectedCastleView || !besiegerId) return;
    const castle = selectedCastleView.castle;
    const seed = Math.random().toString(36).slice(2, 12);
    setBesiegeError(null);
    setBesiegeFeedback(null);
    setSiegePlan({
      castle,
      attackerId: besiegerId,
      holderId: selectedCastleView.control.empireId,
      armySize,
      engines: engineCount,
      year,
      result: resolveSiege(
        { castle, year, armySize, engines: engineCount },
        seed,
        { scripted: siegeMode === 'DECREE' },
      ),
    });
  };

  const settleSiege = async (plan: SiegePlan): Promise<void> => {
    setSiegePlan(null);
    if (plan.result.outcome === 'HELD') {
      await recordFailedSiege(plan);
    } else {
      await captureCastle(plan);
    }
  };

  const recordFailedSiege = async (plan: SiegePlan): Promise<void> => {
    const attacker = empires.find((empire) => empire.id === plan.attackerId);
    if (!attacker) return;
    setBesiegeBusy(true);
    try {
      await appendWorldEvent(world.id, {
        type: 'CUSTOM',
        title: `${attacker.name} fails to take ${plan.castle.name}`,
        description: `${plan.castle.name} withstands a siege by ${attacker.name} and its garrison holds.`,
        actorEmpireId: attacker.id,
        targetEmpireId: plan.holderId,
        territoryIds: [],
        metadata: {
          siege: {
            castleId: plan.castle.id,
            castleName: plan.castle.name,
            outcome: 'HELD',
            armySize: plan.armySize,
            engines: plan.engines,
            seed: plan.result.seed,
          },
        },
        year: plan.year,
      });
      const refreshed = await loadWorld();
      if (!refreshed) {
        setBesiegeError(
          'The failed siege was recorded, but the updated map could not be loaded. Refresh the page to see it.',
        );
        return;
      }
      setTimelineYear(plan.year);
      selectCastle(plan.castle.id);
      setBesiegeFeedback({
        castleId: plan.castle.id,
        text: `${attacker.name} fails to take ${plan.castle.name} in ${formatYear(plan.year)}.`,
      });
    } catch (error) {
      setBesiegeError(
        error instanceof Error
          ? error.message
          : 'The failed siege could not be recorded.',
      );
    } finally {
      setBesiegeBusy(false);
    }
  };

  const captureCastle = async (plan: SiegePlan): Promise<void> => {
    const castle = plan.castle;
    const attacker = empires.find((empire) => empire.id === plan.attackerId);
    if (!attacker || plan.result.outcome === 'HELD') return;
    const year = plan.year;

    setBesiegeBusy(true);
    setBesiegeError(null);
    setBesiegeFeedback(null);
    try {
      // The land that falls with the castle: a circle sized by its tier, cut
      // to real land, always keeping the castle's own ground.
      const landAround = clipDrawnToLand(siegeRegion(castle));
      const region = unionGeometries([
        ...(landAround ? [landAround] : []),
        circlePolygon(castle.position, 3),
      ])!;

      const ownMask = unionGeometries(
        territories
          .filter((territory) => state.ownership[territory.id] === attacker.id)
          .map((territory) => territory.geometry),
      );
      const claimGeometry = ownMask
        ? subtractGeometry(region, ownMask)
        : region;
      if (
        !claimGeometry ||
        !geometryContainsPoint(claimGeometry, castle.position)
      ) {
        throw new Error(
          `${castle.name} already stands on land held by ${attacker.name}.`,
        );
      }

      // Enemy land inside the circle is taken, not respected. Cut with the
      // plain circle (not the land-clipped one) so no coastal slivers of the
      // old owner's land survive inside the captured zone.
      const captureZone = unionGeometries([siegeRegion(castle), region])!;
      const geometryRevisions = territories.flatMap((territory) => {
        const ownerId = state.ownership[territory.id] ?? null;
        if (
          ownerId === null ||
          ownerId === attacker.id ||
          territory.areaSqKm <= 0 ||
          intersectGeometries(captureZone, territory.geometry) === null
        ) {
          return [];
        }
        return [
          {
            territoryId: territory.id,
            geometry: subtractGeometry(territory.geometry, captureZone),
          },
        ];
      });

      const result = await createConquestTerritory(world.id, {
        name: `${SIEGE_TERRITORY_PREFIX}${castle.name}`,
        geometry: claimGeometry,
        geometryProcessed: true,
        geometryRevisions,
        year,
        defenderEmpireId: null,
        attackerEmpireId: attacker.id,
        siege: {
          castleId: castle.id,
          outcome: plan.result.outcome,
          armySize: plan.armySize,
          engines: plan.engines,
          seed: plan.result.seed,
          scripted: plan.result.scripted,
        },
      });
      const refreshed = await loadWorld();
      if (!refreshed) {
        setBesiegeError(
          'The siege was recorded, but the updated map could not be loaded. Refresh the page to see it.',
        );
        return;
      }
      setTimelineYear(year);
      selectCastle(castle.id);
      const event = result.events.find((entry) => entry.type === 'CONQUEST');
      setBesiegeFeedback({
        castleId: castle.id,
        text: event?.title
          ? `${event.title} in ${formatYear(event.year)}.`
          : `${attacker.name} captured ${castle.name}.`,
      });
    } catch (error) {
      setBesiegeError(
        error instanceof Error
          ? error.message
          : 'The siege could not be recorded.',
      );
    } finally {
      setBesiegeBusy(false);
    }
  };

  const createDrawnConquest = async (): Promise<void> => {
    if (
      !IS_LOCAL_DEMO_MODE ||
      !draftGeometry ||
      draftYear !== year ||
      !draftTerritoryName.trim() ||
      (draftCreateEmpire ? !draftEmpireName.trim() : !draftAttackerId)
    ) {
      return;
    }

    setDrawnConquestBusy(true);
    setDrawnConquestError(null);
    setConquestFeedback(null);
    try {
      const attackerId = draftCreateEmpire ? null : draftAttackerId;
      const sameEmpireTerritories = attackerId
        ? territories.filter(
            (territory) => state.ownership[territory.id] === attackerId,
          )
        : [];
      const enemyTerritories = territories.filter((territory) => {
        const ownerId = state.ownership[territory.id] ?? null;
        return (
          draftOverlapTerritoryIds.includes(territory.id) &&
          ownerId !== null &&
          ownerId !== attackerId
        );
      });

      let claimGeometry: TerritoryGeometry | null = draftGeometry;
      const sameEmpireMask = unionGeometries(
        sameEmpireTerritories.map((territory) => territory.geometry),
      );
      if (sameEmpireMask)
        claimGeometry = subtractGeometry(claimGeometry, sameEmpireMask);
      if (draftOverlapPolicy === 'RESPECT') {
        const enemyMask = unionGeometries(
          enemyTerritories.map((territory) => territory.geometry),
        );
        if (claimGeometry && enemyMask) {
          claimGeometry = subtractGeometry(claimGeometry, enemyMask);
        }
      }
      if (!claimGeometry) {
        throw new Error(
          'This drawing adds no new land after respecting the existing empire borders.',
        );
      }

      const geometryRevisions =
        draftOverlapPolicy === 'CONQUER'
          ? enemyTerritories.flatMap((territory) => {
              const geometry = subtractGeometry(
                territory.geometry,
                draftGeometry!,
              );
              return geometry === undefined
                ? []
                : [{ territoryId: territory.id, geometry }];
            })
          : [];
      const result = await createConquestTerritory(world.id, {
        name: draftTerritoryName,
        geometry: claimGeometry,
        geometryProcessed: true,
        geometryRevisions,
        year: draftYear,
        defenderEmpireId: null,
        attackerEmpireId: draftCreateEmpire ? null : draftAttackerId,
        ...(draftCreateEmpire
          ? {
              newEmpire: {
                name: draftEmpireName.trim(),
                color: draftEmpireColor,
              },
            }
          : {}),
      });
      const refreshed = await loadWorld();
      if (!refreshed) {
        setDrawnConquestError(
          'Territory and conquest were recorded, but the updated map could not be loaded. Refresh the page to see them.',
        );
        return;
      }
      setTimelineYear(year);
      setDraftGeometry(null);
      setDraftYear(null);
      setDraftOverlapTerritoryIds([]);
      selectTerritory(result.territory.id);
      const conquest = result.events.find((event) => event.type === 'CONQUEST');
      const claimantName =
        result.empire?.name ?? draftAttackerName ?? 'The empire';
      setConquestFeedback(
        `${claimantName} ${enemyTerritories.length > 0 && draftOverlapPolicy === 'CONQUER' ? 'conquered neighboring land and expanded' : 'expanded'} in ${formatYear(conquest?.year ?? year)}.`,
      );
    } catch (error) {
      setDrawnConquestError(
        error instanceof Error
          ? error.message
          : 'The drawn territory could not be created.',
      );
    } finally {
      setDrawnConquestBusy(false);
    }
  };

  const draftAttackerName = empires.find(
    (empire) => empire.id === draftAttackerId,
  )?.name;
  const draftClaimantId = draftCreateEmpire ? null : draftAttackerId || null;
  const draftAffectedTerritoryIds = draftOverlapTerritoryIds.filter(
    (territoryId) => (state.ownership[territoryId] ?? null) !== draftClaimantId,
  );
  const shouldShowBorderChoice =
    draftCreateEmpire || !draftAttackerId
      ? draftOverlapTerritoryIds.length > 0
      : draftAffectedTerritoryIds.length > 0;

  return (
    <main className="simulator-shell">
      <header className="simulator-topbar">
        <a className="brand" href="/" aria-label="Empire home">
          <span className="brand-mark">E</span>
          <span>EMPIRE</span>
        </a>
        <div className="world-heading">
          <span className="eyebrow">WORLD / SANDBOX</span>
          <h1>{world.name}</h1>
        </div>
        <div className="topbar-status">
          <span
            className="read-only-badge"
            title={
              IS_LOCAL_DEMO_MODE
                ? 'Uses local seeded data; API demo edits reset when it restarts.'
                : 'Public read-only demo world.'
            }
          >
            <span /> {IS_LOCAL_DEMO_MODE ? 'LOCAL DEMO' : 'DEMO WORLD'}
          </span>
          <span className="year-badge">{formatYear(year)}</span>
        </div>
      </header>

      <section className="workspace" aria-label="World map and details">
        <div className="map-panel">
          <div className="map-caption">
            <span className="map-caption-dot" />
            <span>EMPIRE TERRITORIES</span>
            <span className="caption-divider">/</span>
            <span>{territories.length} MAPPED</span>
          </div>
          <Suspense
            fallback={
              <div className="map-loading">Preparing the map renderer…</div>
            }
          >
            <WorldMap
              territories={territories}
              empires={empires}
              ownership={state.ownership}
              castles={castleViews}
              selectedCastleId={selectedCastleId}
              onSelectCastle={selectCastle}
              selectedTerritoryId={selectedTerritoryId}
              focusedEmpireId={selectedEmpireId}
              canDraw={IS_LOCAL_DEMO_MODE && world.status === 'ACTIVE'}
              onSelectTerritory={selectTerritory}
              onDrawComplete={(geometry) => {
                let clipped: TerritoryGeometry | null;
                try {
                  clipped = clipDrawnToLand(geometry);
                } catch (error) {
                  setDraftGeometry(null);
                  setDrawnConquestError(
                    error instanceof Error
                      ? `Could not process the drawn boundary: ${error.message}`
                      : 'Could not process the drawn boundary.',
                  );
                  return;
                }
                if (!clipped) {
                  setDraftGeometry(null);
                  setDrawnConquestError(
                    'The drawn shape does not overlap land. Draw over global land, including unclaimed areas.',
                  );
                  return;
                }
                const overlappingTerritoryIds = territories
                  .filter((territory) => {
                    const ownerId = state.ownership[territory.id] ?? null;
                    return (
                      ownerId !== null &&
                      territory.areaSqKm > 0 &&
                      intersectGeometries(clipped, territory.geometry) !== null
                    );
                  })
                  .map((territory) => territory.id);
                setDraftGeometry(clipped);
                setDraftYear(year);
                setDraftOverlapTerritoryIds(overlappingTerritoryIds);
                setDraftOverlapPolicy('RESPECT');
                setDraftTerritoryName('');
                const canClaimForSelectedEmpire =
                  selectedEmpireId !== null &&
                  state.activeEmpireIds.includes(selectedEmpireId);
                setDraftAttackerId(
                  canClaimForSelectedEmpire ? selectedEmpireId : '',
                );
                setDraftCreateEmpire(!canClaimForSelectedEmpire);
                setDraftEmpireName('');
                setDraftEmpireColor(generatedEmpireColor(empires.length));
                setDrawnConquestError(null);
              }}
            />
          </Suspense>
          <div className="map-hint">
            {drawnConquestError ? (
              <span className="map-hint-error" role="alert">
                {drawnConquestError}
              </span>
            ) : (
              <>
                Select territory <span>·</span> Draw land and found empires
              </>
            )}
          </div>
        </div>

        <aside className="info-panel" aria-label="World information">
          {draftGeometry ? (
            <section className="detail-section territory-draft-form">
              <div className="panel-kicker">NEW TERRITORY / CLAIM</div>
              <div className="detail-title-row">
                <h2>Define the drawn land</h2>
                <button
                  className="icon-button"
                  aria-label="Discard drawn territory"
                  onClick={() => {
                    setDraftGeometry(null);
                    setDraftYear(null);
                    setDraftOverlapTerritoryIds([]);
                  }}
                  disabled={drawnConquestBusy}
                >
                  ×
                </button>
              </div>
              <p className="muted-copy">
                This territory will be added to the world in{' '}
                {formatYear(draftYear ?? year)}. Found a new empire here, or
                assign it to an existing empire.
              </p>
              <label
                className="form-field-label"
                htmlFor="drawn-territory-name"
              >
                TERRITORY NAME
              </label>
              <input
                id="drawn-territory-name"
                className="text-input"
                value={draftTerritoryName}
                maxLength={100}
                onChange={(event) =>
                  setDraftTerritoryName(event.currentTarget.value)
                }
                placeholder="e.g. New March"
                disabled={drawnConquestBusy}
              />
              {draftYear !== year ? (
                <p className="action-error" role="alert">
                  The timeline moved to another year. Return to{' '}
                  {formatYear(draftYear ?? year)} to finish this drawing, or
                  discard it and draw again.
                </p>
              ) : null}
              <label className="empire-create-toggle">
                <input
                  type="checkbox"
                  checked={draftCreateEmpire}
                  onChange={(event) => {
                    setDraftCreateEmpire(event.currentTarget.checked);
                    if (event.currentTarget.checked) setDraftAttackerId('');
                  }}
                  disabled={drawnConquestBusy}
                />
                Found a new empire in this territory
              </label>
              {shouldShowBorderChoice ? (
                <div className="overlap-choice" role="alert">
                  <strong>Existing empire borders overlap this shape</strong>
                  <p>
                    Choose whether to respect neighboring borders or conquer the
                    overlapping land. The affected empires are{' '}
                    {[
                      ...new Set(
                        draftAffectedTerritoryIds
                          .map((id) => {
                            const ownerId = state.ownership[id];
                            return empires.find(
                              (empire) => empire.id === ownerId,
                            )?.name;
                          })
                          .filter((name): name is string => Boolean(name)),
                      ),
                    ].join(', ')}
                    .
                  </p>
                  <div className="overlap-choice-actions">
                    <button
                      className={`button-secondary ${draftOverlapPolicy === 'RESPECT' ? 'selected' : ''}`}
                      type="button"
                      aria-pressed={draftOverlapPolicy === 'RESPECT'}
                      onClick={() => setDraftOverlapPolicy('RESPECT')}
                      disabled={drawnConquestBusy}
                    >
                      Respect their borders
                    </button>
                    <button
                      className={`button-secondary ${draftOverlapPolicy === 'CONQUER' ? 'selected' : ''}`}
                      type="button"
                      aria-pressed={draftOverlapPolicy === 'CONQUER'}
                      onClick={() => setDraftOverlapPolicy('CONQUER')}
                      disabled={drawnConquestBusy}
                    >
                      Conquer overlapping land
                    </button>
                  </div>
                  <small>
                    {draftOverlapPolicy === 'RESPECT'
                      ? 'Your new territory will be clipped at their current borders.'
                      : 'Their borders will retreat where your new territory takes land; earlier years remain unchanged.'}
                  </small>
                </div>
              ) : null}
              {draftCreateEmpire ? (
                <>
                  <label className="form-field-label" htmlFor="new-empire-name">
                    EMPIRE NAME
                  </label>
                  <input
                    id="new-empire-name"
                    className="text-input"
                    value={draftEmpireName}
                    maxLength={100}
                    onChange={(event) =>
                      setDraftEmpireName(event.currentTarget.value)
                    }
                    placeholder="e.g. Kingdom of the Marches"
                    disabled={drawnConquestBusy}
                  />
                  <label
                    className="form-field-label"
                    htmlFor="new-empire-color"
                  >
                    EMPIRE COLOR
                  </label>
                  <input
                    id="new-empire-color"
                    className="color-input"
                    type="color"
                    value={draftEmpireColor}
                    onChange={(event) =>
                      setDraftEmpireColor(event.currentTarget.value)
                    }
                    disabled={drawnConquestBusy}
                  />
                </>
              ) : (
                <>
                  <label className="form-field-label" htmlFor="drawn-attacker">
                    CLAIMING EMPIRE
                  </label>
                  <select
                    id="drawn-attacker"
                    className="select-input"
                    value={draftAttackerId}
                    onChange={(event) =>
                      setDraftAttackerId(event.currentTarget.value)
                    }
                    disabled={drawnConquestBusy}
                  >
                    <option value="">Choose the claiming empire</option>
                    {empires
                      .filter((empire) =>
                        state.activeEmpireIds.includes(empire.id),
                      )
                      .map((empire) => (
                        <option key={empire.id} value={empire.id}>
                          {empire.name}
                        </option>
                      ))}
                  </select>
                </>
              )}
              <button
                className="button-primary"
                disabled={
                  drawnConquestBusy ||
                  draftYear !== year ||
                  !draftTerritoryName.trim() ||
                  (draftCreateEmpire
                    ? !draftEmpireName.trim()
                    : !draftAttackerId)
                }
                onClick={() => void createDrawnConquest()}
              >
                {drawnConquestBusy
                  ? 'Recording events…'
                  : draftCreateEmpire
                    ? 'Found empire and claim land'
                    : draftOverlapPolicy === 'CONQUER'
                      ? 'Create and conquer land'
                      : 'Create and claim land'}
              </button>
              {drawnConquestError ? (
                <p className="action-error" role="alert">
                  {drawnConquestError}
                </p>
              ) : null}
            </section>
          ) : selectedCastleView ? (
            <section className="detail-section">
              <div className="panel-kicker">
                {selectedCastleView.castle.tier} / SELECTED
              </div>
              <div className="detail-title-row">
                <h2>{selectedCastleView.castle.name}</h2>
                <button
                  className="icon-button"
                  aria-label="Clear selection"
                  onClick={() => selectCastle(null)}
                >
                  ×
                </button>
              </div>
              <div className="owner-card">
                <span
                  className="empire-swatch large"
                  style={{
                    backgroundColor: selectedCastleOwner?.color ?? '#777972',
                  }}
                />
                <div>
                  <span className="field-label">HELD BY</span>
                  <strong>
                    {selectedCastleOwner?.name ?? 'No empire (unclaimed land)'}
                  </strong>
                </div>
              </div>
              <div className="fact-row">
                <span>Region</span>
                <strong>{selectedCastleView.castle.region}</strong>
              </div>
              <div className="fact-row">
                <span>Fortified since</span>
                <strong>
                  {formatYear(selectedCastleView.castle.foundedYear)}
                </strong>
              </div>
              <div className="fact-row">
                <span>Defense</span>
                <strong>{selectedCastleView.castle.defense} / 10</strong>
              </div>
              {selectedCastleTerritory ? (
                <div className="fact-row">
                  <span>Territory</span>
                  <strong>{selectedCastleTerritory.name}</strong>
                </div>
              ) : null}
              <div className="panel-divider" />
              {IS_LOCAL_DEMO_MODE ? (
                <div className="local-action">
                  <div className="panel-kicker">LOCAL DEMO / SIEGE</div>
                  <label htmlFor="siege-attacker">BESIEGING EMPIRE</label>
                  <select
                    id="siege-attacker"
                    value={besiegerId}
                    disabled={besiegeBusy}
                    onChange={(event) => {
                      setBesiegerId(event.currentTarget.value);
                      setBesiegeError(null);
                      setBesiegeFeedback(null);
                    }}
                  >
                    <option value="">Choose an empire</option>
                    {empires
                      .filter(
                        (empire) =>
                          state.activeEmpireIds.includes(empire.id) &&
                          empire.id !== selectedCastleView.control.empireId,
                      )
                      .map((empire) => (
                        <option key={empire.id} value={empire.id}>
                          {empire.name}
                        </option>
                      ))}
                  </select>
                  <label htmlFor="siege-army">ARMY</label>
                  <select
                    id="siege-army"
                    value={armySize}
                    disabled={besiegeBusy}
                    onChange={(event) =>
                      setArmySize(event.currentTarget.value as ArmySize)
                    }
                  >
                    {ARMY_SIZES.map((size) => (
                      <option key={size} value={size}>
                        {ARMY_LABELS[size]}
                      </option>
                    ))}
                  </select>
                  <label htmlFor="siege-engines">
                    SIEGE ENGINES (
                    {ENGINE_LABELS[siegeEngineForYear(year)].plural}):{' '}
                    {engineCount}
                  </label>
                  <input
                    id="siege-engines"
                    type="range"
                    min={MIN_SIEGE_ENGINES}
                    max={MAX_SIEGE_ENGINES}
                    value={engineCount}
                    disabled={besiegeBusy}
                    onChange={(event) =>
                      setEngineCount(Number(event.currentTarget.value))
                    }
                  />
                  <label htmlFor="siege-mode">OUTCOME</label>
                  <select
                    id="siege-mode"
                    value={siegeMode}
                    disabled={besiegeBusy}
                    onChange={(event) =>
                      setSiegeMode(
                        event.currentTarget.value as 'FATE' | 'DECREE',
                      )
                    }
                  >
                    <option value="FATE">Let the battle decide</option>
                    <option value="DECREE">Historical decree: it falls</option>
                  </select>
                  <p className="muted-copy">
                    {siegeMode === 'DECREE'
                      ? 'The castle will fall; the scene plays out as a historical record.'
                      : siegeOdds === null
                        ? 'Choose a besieging empire to see the odds.'
                        : `Estimated chance of taking it: ${Math.round(siegeOdds * 100)}%.`}{' '}
                    Capturing {selectedCastleView.castle.name} also brings the
                    land within about{' '}
                    {
                      CASTLE_TIER_CONTROL_RADIUS_KM[
                        selectedCastleView.castle.tier
                      ]
                    }{' '}
                    km under the besieger; enemy land in that circle is
                    conquered.
                  </p>
                  <button
                    className="button-primary"
                    disabled={!besiegerId || besiegeBusy}
                    onClick={layHostSiege}
                  >
                    {besiegeBusy ? 'Recording…' : 'Lay siege'}
                  </button>
                  {besiegeError ? (
                    <p className="muted-copy map-hint-error" role="alert">
                      {besiegeError}
                    </p>
                  ) : null}
                  {besiegeFeedback?.castleId ===
                  selectedCastleView.castle.id ? (
                    <p className="muted-copy" role="status">
                      {besiegeFeedback.text}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : selectedTerritory ? (
            <section className="detail-section">
              <div className="panel-kicker">TERRITORY / SELECTED</div>
              <div className="detail-title-row">
                <h2>{selectedTerritory.name}</h2>
                <button
                  className="icon-button"
                  aria-label="Clear selection"
                  onClick={() => selectTerritory(null)}
                >
                  ×
                </button>
              </div>
              <div className="owner-card">
                <span
                  className="empire-swatch large"
                  style={{ backgroundColor: selectedOwner?.color ?? '#777972' }}
                />
                <div>
                  <span className="field-label">CURRENT OWNER</span>
                  <strong>{selectedOwner?.name ?? 'Neutral territory'}</strong>
                </div>
              </div>
              <div className="fact-row">
                <span>Area</span>
                <strong>{formatArea(selectedTerritory.areaSqKm)} km²</strong>
              </div>
              <div className="fact-row">
                <span>World year</span>
                <strong>{formatYear(year)}</strong>
              </div>
              <div className="panel-divider" />
              {IS_LOCAL_DEMO_MODE ? (
                <div className="local-action">
                  <div className="panel-kicker">
                    LOCAL DEMO / {selectedOwner ? 'CONQUEST' : 'CLAIM'}
                  </div>
                  <label htmlFor="conquest-attacker">ATTACKING EMPIRE</label>
                  <select
                    id="conquest-attacker"
                    value={attackerEmpireId}
                    disabled={conquestBusy || year !== world.currentYear}
                    onChange={(event) => {
                      setAttackerEmpireId(event.currentTarget.value);
                      setConfirmingConquest(false);
                      setConquestError(null);
                      setConquestFeedback(null);
                    }}
                  >
                    <option value="">Choose an empire</option>
                    {availableAttackers.map((empire) => (
                      <option key={empire.id} value={empire.id}>
                        {empire.name}
                      </option>
                    ))}
                  </select>
                  {year !== world.currentYear ? (
                    <p className="muted-copy">
                      Return to the simulation year (
                      {formatYear(world.currentYear)}) to record a new event.
                    </p>
                  ) : confirmingConquest && selectedAttacker ? (
                    <>
                      <p className="muted-copy" role="status">
                        {selectedAttacker.name} will{' '}
                        {selectedOwner
                          ? `conquer ${selectedTerritory.name} from ${selectedOwner.name}`
                          : `claim ${selectedTerritory.name} as free land`}{' '}
                        in {formatYear(world.currentYear)}.
                      </p>
                      <div className="conquest-actions">
                        <button
                          className="button-primary"
                          disabled={conquestBusy}
                          onClick={() => void confirmTerritoryConquest()}
                        >
                          {conquestBusy
                            ? 'Recording…'
                            : selectedOwner
                              ? 'Confirm conquest'
                              : 'Confirm claim'}
                        </button>
                        <button
                          className="button-secondary"
                          disabled={conquestBusy}
                          onClick={() => setConfirmingConquest(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      className="button-primary"
                      disabled={!selectedAttacker || conquestBusy}
                      onClick={() => setConfirmingConquest(true)}
                    >
                      {selectedOwner ? 'Prepare conquest' : 'Prepare claim'}
                    </button>
                  )}
                  {conquestError ? (
                    <p className="action-error" role="alert">
                      {conquestError}
                    </p>
                  ) : conquestFeedback ? (
                    <p className="action-success" role="status">
                      {conquestFeedback}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="muted-copy">
                  Scrub the timeline or play the recorded events to see this
                  territory change hands over time.
                </p>
              )}
            </section>
          ) : selectedEmpire ? (
            <section className="detail-section">
              <div className="panel-kicker">EMPIRE / SELECTED</div>
              <div className="detail-title-row">
                <h2>{selectedEmpire.name}</h2>
                <button
                  className="icon-button"
                  aria-label="Clear selection"
                  onClick={() => selectEmpire(null)}
                >
                  ×
                </button>
              </div>
              <div className="owner-card">
                <span
                  className="empire-swatch large"
                  style={{ backgroundColor: selectedEmpire.color }}
                />
                <div>
                  <span className="field-label">TERRITORIES HELD</span>
                  <strong>
                    {state.empireStatistics[selectedEmpire.id]
                      ?.territoryCount ?? 0}
                  </strong>
                </div>
              </div>
              <div className="fact-row">
                <span>Area</span>
                <strong>
                  {formatArea(
                    state.empireStatistics[selectedEmpire.id]?.areaSqKm ?? 0,
                  )}{' '}
                  km²
                </strong>
              </div>
              <div className="fact-row">
                <span>Conquests</span>
                <strong>
                  {state.empireStatistics[selectedEmpire.id]?.conquests ?? 0}
                </strong>
              </div>
              {IS_LOCAL_DEMO_MODE && economies[selectedEmpire.id] ? (
                <EmpireWarPanel
                  empire={selectedEmpire}
                  economy={economies[selectedEmpire.id]!}
                  year={year}
                  allies={alliesOf(alliancePairs, selectedEmpire.id).flatMap(
                    (id) => empires.filter((empire) => empire.id === id),
                  )}
                  candidates={empires.filter(
                    (empire) =>
                      empire.id !== selectedEmpire.id &&
                      state.activeEmpireIds.includes(empire.id) &&
                      !alliancePairs.has(
                        [empire.id, selectedEmpire.id].sort().join('|'),
                      ),
                  )}
                  canEdit={state.activeEmpireIds.includes(selectedEmpire.id)}
                  busy={warBusy}
                  error={warError}
                  onSaveEconomy={(values) =>
                    saveEconomy(selectedEmpire, values)
                  }
                  onFormAlliance={(id) =>
                    changeAlliance(selectedEmpire, id, false)
                  }
                  onDissolveAlliance={(id) =>
                    changeAlliance(selectedEmpire, id, true)
                  }
                  onOpenWarRoom={() =>
                    setWarRoom({ attackerId: selectedEmpire.id })
                  }
                />
              ) : null}
              <div className="panel-divider" />
              <p className="muted-copy">
                Select the empire again to return to the world overview.
              </p>
            </section>
          ) : (
            <>
              <section className="overview-section">
                <div className="panel-kicker">WORLD / OVERVIEW</div>
                <h2>{formatYear(year)}</h2>
                <p className="muted-copy">
                  A snapshot reconstructed from the world’s event history.
                </p>
                <div className="overview-stats">
                  <div>
                    <strong>{empires.length}</strong>
                    <span>EMPIRES</span>
                  </div>
                  <div>
                    <strong>{ownedTerritories}</strong>
                    <span>CLAIMED AREAS</span>
                  </div>
                  <div>
                    <strong>{events.length}</strong>
                    <span>EVENTS</span>
                  </div>
                </div>
              </section>

              {IS_LOCAL_DEMO_MODE && empires.length === 0 ? (
                <section className="detail-section">
                  <div className="panel-kicker">SCENARIOS</div>
                  {SCENARIOS.map((scenario) => (
                    <div className="local-action" key={scenario.id}>
                      <strong>
                        {scenario.title}, {formatYear(scenario.year)}
                      </strong>
                      <p className="muted-copy">{scenario.summary}</p>
                      <button
                        className="button-primary"
                        disabled={scenarioBusy}
                        onClick={() => void startScenario(scenario)}
                      >
                        {scenarioBusy ? 'Setting the stage…' : 'Load scenario'}
                      </button>
                    </div>
                  ))}
                  {scenarioError ? (
                    <p className="muted-copy map-hint-error" role="alert">
                      {scenarioError}
                    </p>
                  ) : null}
                </section>
              ) : null}

              {IS_LOCAL_DEMO_MODE && state.activeEmpireIds.length >= 2 ? (
                <section className="detail-section">
                  <div className="panel-kicker">WAR ROOM</div>
                  <p className="muted-copy">
                    Raise armies from the empires&rsquo; treasuries and
                    granaries, call allies, and fight a battle in the open
                    field.
                  </p>
                  <button
                    className="button-primary"
                    onClick={() => setWarRoom({ attackerId: null })}
                  >
                    Open the war room
                  </button>
                </section>
              ) : null}

              <section className="empire-section">
                <div className="section-heading">
                  <span className="panel-kicker">POLITICAL ENTITIES</span>
                  <span className="section-count">{empires.length}</span>
                </div>
                <ul className="empire-list">
                  {empires.map((empire) => {
                    const statistics = state.empireStatistics[empire.id];
                    return (
                      <li key={empire.id}>
                        <button
                          className="empire-row"
                          onClick={() => selectEmpire(empire.id)}
                        >
                          <span
                            className="empire-swatch"
                            style={{ backgroundColor: empire.color }}
                          />
                          <span className="empire-name">{empire.name}</span>
                          <span className="empire-count">
                            {statistics?.territoryCount ?? 0}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section className="territory-section">
                <div className="section-heading">
                  <span className="panel-kicker">SELECT A TERRITORY</span>
                  <span className="section-count">{territories.length}</span>
                </div>
                <ul className="territory-list">
                  {territories.map((territory) => {
                    const ownerId = state.ownership[territory.id];
                    const owner = empires.find(
                      (empire) => empire.id === ownerId,
                    );
                    return (
                      <li key={territory.id}>
                        <button
                          className="territory-row"
                          aria-pressed={selectedTerritoryId === territory.id}
                          onClick={() => selectTerritory(territory.id)}
                        >
                          <span
                            className="territory-row-swatch"
                            style={{
                              backgroundColor: owner?.color ?? '#777972',
                            }}
                          />
                          <span className="territory-row-copy">
                            <strong>{territory.name}</strong>
                            <small>{owner?.name ?? 'Unclaimed'}</small>
                          </span>
                          <span className="territory-row-action">SELECT</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </>
          )}

          <section className="events-section">
            <div className="section-heading">
              <span className="panel-kicker">RECENT HISTORY</span>
              <span className="section-count">{recentEvents.length}</span>
            </div>
            {recentEvents.length === 0 ? (
              <p className="muted-copy empty-copy">
                No events have been recorded yet.
              </p>
            ) : (
              <ol className="event-list">
                {recentEvents.map((event) => {
                  const actor = empires.find(
                    (empire) => empire.id === event.actorEmpireId,
                  );
                  const targetTerritory = territories.find((territory) =>
                    event.territoryIds.includes(territory.id),
                  );
                  return (
                    <li key={event.id}>
                      <button
                        className="event-row"
                        onClick={() => {
                          setTimelineYear(event.year);
                          if (targetTerritory)
                            selectTerritory(targetTerritory.id);
                          else if (actor) selectEmpire(actor.id);
                        }}
                      >
                        <span className="event-glyph">
                          {eventGlyph(event.type)}
                        </span>
                        <span className="event-copy">
                          <strong>{event.title}</strong>
                          <small>
                            {formatYear(event.year)}
                            {actor ? ` · ${actor.name}` : ''}
                          </small>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </aside>
      </section>

      <YearTimeline
        world={world}
        events={events}
        year={year}
        isPlaying={isPlaying}
        playbackSpeed={playbackSpeed}
        onYearChange={setTimelineYear}
        onTogglePlayback={togglePlayback}
        onStepBackward={stepBackward}
        onStepForward={advanceYear}
        onJumpToStart={() => setTimelineYear(world.startYear)}
        onJumpToEnd={() => setTimelineYear(world.endYear)}
        onPlaybackSpeedChange={setPlaybackSpeed}
      />
      {warRoom ? (
        <WarRoom
          empires={empires.filter((empire) =>
            state.activeEmpireIds.includes(empire.id),
          )}
          economies={economies}
          alliances={alliancePairs}
          centroids={empireCentroids}
          year={year}
          initialAttackerId={warRoom.attackerId}
          onClose={() => setWarRoom(null)}
          onStart={(launch) => {
            setWarRoom(null);
            setBattleLaunch(launch);
          }}
        />
      ) : null}
      {battleLaunch ? (
        <BattleScene
          launch={battleLaunch}
          onDiscard={() => setBattleLaunch(null)}
          onRecord={(battle) => void recordBattle(battleLaunch, battle)}
        />
      ) : null}
      {siegePlan ? (
        <SiegeScene
          castle={siegePlan.castle}
          result={siegePlan.result}
          armySize={siegePlan.armySize}
          engines={siegePlan.engines}
          attackerName={
            empires.find((empire) => empire.id === siegePlan.attackerId)
              ?.name ?? 'The besiegers'
          }
          attackerColor={
            empires.find((empire) => empire.id === siegePlan.attackerId)
              ?.color ?? '#c9c6b4'
          }
          defenderName={
            empires.find((empire) => empire.id === siegePlan.holderId)?.name ??
            null
          }
          defenderColor={
            empires.find((empire) => empire.id === siegePlan.holderId)?.color ??
            null
          }
          onFinish={() => void settleSiege(siegePlan)}
        />
      ) : null}
    </main>
  );
}
