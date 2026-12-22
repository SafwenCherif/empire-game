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
  castleControl,
  castlesAtYear,
  alliancesAt,
  autoResolveBattle,
  haversineKm,
  alliesOf,
  campaignDeltas,
  circlePolygon,
  economiesAt,
  economyDeltaMetadata,
  empireCapital,
  economySetMetadata,
  empireSeat,
  forceOutcomes,
  geometryCentroid,
  geometryContainsPoint,
  SIEGE_TERRITORY_PREFIX,
  siegeForceOutcomes,
  siegeRegion,
  SimulationEngine,
} from '@empire/domain';
import type {
  BattleState,
  ForceSpec,
  Castle,
  EmpireEconomy,
  Position,
  SiegeOutcome,
  SiegeState,
  TerritoryGeometry,
} from '@empire/domain';
import {
  lastCouncil,
  budget,
  strategy,
  population,
  type Council,
  type Invasion,
} from './solo-policy.js';
const WorldMap = lazy(() => import('./features/map/world-map.tsx'));
const MarchScene = lazy(() => import('./features/war/march-scene.tsx'));
// The 3D scenes pull in a large graphics library, so they load when needed.
const SiegeScene = lazy(() => import('./features/siege/siege-scene.tsx'));
const NavalScene = lazy(() => import('./features/war/naval-scene.tsx'));
const ParadeScene = lazy(() => import('./features/war/parade-scene.tsx'));
const BattleScene = lazy(() => import('./features/war/battle-scene.tsx'));
import {
  API_BASE_URL,
  DEMO_WORLD_ID,
  appendWorldEvent,
  type CreateWorldEventInput,
  createConquestTerritory,
  fetchWorldSnapshot,
  FRESH_START,
  resetWorld,
  IS_LOCAL_DEMO_MODE,
} from './services/worlds-api.js';
import { useSimulatorStore } from './stores/simulator-store.js';
import { SiegeSetupPanel } from './features/siege/siege-setup.js';
import type {
  ReinforcementCall,
  SiegeLaunch,
} from './features/siege/siege-types.js';
import { EmpireWarPanel } from './features/war/empire-war-panel.js';
import {
  WarRoom,
  type BattleLaunch,
  type MarchPlan,
  type WarStart,
} from './features/war/war-room.js';
import {
  BattleSummary,
  WarDefeatDialog,
} from './features/war/battle-summary.js';
import { chronicle } from './chronicle.js';
import { atlas, places, realm, homeland, spoils } from './atlas.js';

import { YearTimeline } from './features/timeline/year-timeline.js';
import {
  clipDrawnToLand,
  approxAreaSqKm,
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
  KING_SLAIN: 'The king of the beaten army was slain and its host dissolved.',
} as const;

interface WarRoomRequest {
  attackerId: string | null;
  defenderId?: string | null;
  lock?: boolean;
  note?: string | null;
  coastal?: boolean;
  defaultPlace?: Position | null;
}

/** What a war is fought over: it decides what happens when the battle ends. */
type WarContext =
  | { kind: 'DRAWN_LAND'; attackerId: string; defenderId: string }
  | { kind: 'TERRITORY'; attackerId: string; defenderId: string };

/** A fleet's opening assault shakes the defenders and heartens the attackers. */
function withNavalBonus(launch: BattleLaunch): BattleLaunch {
  if (!launch.naval) return launch;
  return {
    ...launch,
    setup: {
      ...launch.setup,
      attackers: launch.setup.attackers.map((force) => ({
        ...force,
        moraleBonus: (force.moraleBonus ?? 0) + 6,
      })),
      defenders: launch.setup.defenders.map((force) => ({
        ...force,
        moraleBonus: (force.moraleBonus ?? 0) - 12,
      })),
    },
  };
}

interface SiegeRecord {
  castle: Castle;
  attackerId: string;
  holderId: string | null;
  year: number;
  outcome: SiegeOutcome;
  siege: {
    soldiers: number;
    cannons: number;
    weeks: number;
    reinforcements: number;
    seed: string;
    scripted: boolean;
    decidedInField: boolean;
  };
  deltas: Record<string, Partial<EmpireEconomy>>;
}

function SceneLoading() {
  return (
    <div className="scene-loading" role="status">
      Setting the scene…
    </div>
  );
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
  const [siegeLaunch, setSiegeLaunch] = useState<SiegeLaunch | null>(null);

  const [warRoom, setWarRoom] = useState<WarRoomRequest | null>(null);
  const [warContext, setWarContext] = useState<WarContext | null>(null);
  const [marchPlan, setMarchPlan] = useState<MarchPlan | null>(null);
  /** The king's march-out, and what follows it. */
  const [parade, setParade] = useState<{
    force: ForceSpec;
    next: () => void;
  } | null>(null);
  const [navalLaunch, setNavalLaunch] = useState<BattleLaunch | null>(null);
  const [instantBattle, setInstantBattle] = useState<{
    launch: BattleLaunch;
    battle: BattleState;
  } | null>(null);
  const [warDefeat, setWarDefeat] = useState<{
    attackerId: string;
    defenderId: string;
    draw: boolean;
  } | null>(null);
  const [draftCoastal, setDraftCoastal] = useState(false);
  const [draftCounter, setDraftCounter] = useState<{
    claimantId: string;
    victimId: string;
  } | null>(null);
  const counterDrawRef = useRef<{
    claimantId: string;
    victimId: string;
  } | null>(null);
  const [drawRequest, setDrawRequest] = useState(0);
  const [battleLaunch, setBattleLaunch] = useState<BattleLaunch | null>(null);
  const [warBusy, setWarBusy] = useState(false);
  const [warError, setWarError] = useState<string | null>(null);
  const [capitalId, setCapitalId] = useState('');
  const [realmName, setRealmName] = useState('');
  const [realmColor, setRealmColor] = useState('#19845e');
  const [focusCity, setFocusCity] = useState<Position>();
  const [searchCity, setSearchCity] = useState('');
  const [free, setFree] = useState(false);
  const [group, setGroup] = useState<string[]>([]);
  const [friend, setFriend] = useState('');
  const [supporter, setSupporter] = useState('');
  const [scenarioBusy, setScenarioBusy] = useState(false);
  const [scenarioError, setScenarioError] = useState<string | null>(null);

  const [besiegeBusy, setBesiegeBusy] = useState(false);
  const [besiegeError, setBesiegeError] = useState<string | null>(null);
  const [besiegeFeedback, setBesiegeFeedback] = useState<{
    castleId: string;
    text: string;
  } | null>(null);
  const [tax, setTax] = useState(20);
  const [policy, setPolicy] = useState('repos');
  const [objective, setObjective] = useState<Invasion | null>(null);
  const mandate = useMemo(
    () => snapshot && lastCouncil(snapshot.events),
    [snapshot],
  );
  const council = mandate?.metadata.soloV2 as Council | undefined;
  const player = council?.player;
  const [backup, setBackup] = useState(() => {
    try {
      return !!localStorage.getItem('empire-v2-last');
    } catch {
      return false;
    }
  });
  const [backupError, setBackupError] = useState(false);
  useEffect(() => {
    if (!snapshot || !mandate || !player) return;
    const { world, empires, territories, events } = snapshot;
    try {
      localStorage.setItem(
        'empire-v2-last',
        JSON.stringify({
          format: 'empire-timeline',
          version: 1,
          year: mandate.year,
          world,
          empires,
          territories,
          events,
        }),
      );
      setBackup(true);
      setBackupError(false);
    } catch {
      setBackupError(true);
    }
  }, [snapshot, mandate, player]);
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
  // Where each empire's army marches from: its capital while it still holds
  // it, otherwise the middle of its lands.
  const empireCentroids = useMemo(() => {
    const result: Record<string, Position | null> = {};
    if (!snapshot || !reconstructedState) return result;
    for (const empire of snapshot.empires) {
      result[empire.id] = empireSeat(
        empire,
        territoriesForTimeline,
        reconstructedState.ownership,
      );
    }
    return result;
  }, [reconstructedState, snapshot, territoriesForTimeline]);
  const capitalMarkers = useMemo(() => {
    if (!snapshot || !reconstructedState) return [];
    return snapshot.empires.flatMap((empire) => {
      const position = empireCapital(
        empire,
        territoriesForTimeline,
        reconstructedState.ownership,
      );
      return position && reconstructedState.activeEmpireIds.includes(empire.id)
        ? [
            {
              empireId: empire.id,
              name: empire.name,
              color: empire.color,
              position,
            },
          ]
        : [];
    });
  }, [reconstructedState, snapshot, territoriesForTimeline]);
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
  }, [selectedCastleId]);

  const [fileBusy, setFileBusy] = useState(false);
  const [fileMessage, setFileMessage] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const loadWorld = useCallback(
    async (signal?: AbortSignal): Promise<boolean> => {
      setLoading(true);
      setError(null);
      try {
        const world = await fetchWorldSnapshot(DEMO_WORLD_ID, signal);
        setSnapshot(world);
        const latest = lastCouncil(world.events);
        if (latest) {
          setTimelineYear(latest.year);
          setTax((latest.metadata.soloV2 as Council).tax ?? 20);
        }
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
    [setError, setLoading, setSnapshot, setTimelineYear],
  );

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      // Every page load starts from a blank world (once per page, not per
      // hot-reload), unless VITE_FRESH_START=false.
      const page = window as unknown as { __empireFreshStart?: boolean };
      if (IS_LOCAL_DEMO_MODE && FRESH_START && !page.__empireFreshStart) {
        page.__empireFreshStart = true;
        try {
          await resetWorld(DEMO_WORLD_ID);
        } catch {
          // The normal load below reports an unreachable API.
        }
      }
      await loadWorld(controller.signal);
    })();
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
  function downloadGame() {
    const { world, empires, territories, events } = snapshot!;
    const blob = new Blob(
      [
        JSON.stringify({
          format: 'empire-timeline',
          version: 1,
          year,
          world,
          empires,
          territories,
          events,
        }),
      ],
      { type: 'application/json' },
    );
    if (blob.size > 16 * 1024 * 1024) {
      setFileMessage('La partie dépasse la limite de 16 Mo.');
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download =
      'Empire-' +
      year +
      '-' +
      new Date().toISOString().replace(/[:.]/g, '-') +
      '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    setFileMessage('Téléchargement demandé · An ' + year);
  }
  async function importGame(file: File) {
    setFileBusy(true);
    setFileMessage('');
    try {
      if (file.size > 16 * 1024 * 1024)
        throw Error('Fichier trop volumineux (16 Mo maximum).');
      const raw = await file.text();
      const save = JSON.parse(raw);
      if (
        save?.format !== 'empire-timeline' ||
        save.version !== 1 ||
        !Number.isSafeInteger(save.year) ||
        !Array.isArray(save.empires) ||
        !Array.isArray(save.events) ||
        save.events.some((event: { metadata?: { soloV2?: Council } }) => {
          const c = event?.metadata?.soloV2;
          if (c === undefined) return false;
          const exists = (id: string) =>
            save.empires.some((e: { id: string }) => e.id === id);
          return (
            !c ||
            !exists(c.player) ||
            typeof c.report !== 'string' ||
            ![10, 20, 30].includes(c.tax) ||
            !c.people ||
            !c.people[c.player] ||
            Object.values(c.people).some(
              (s) =>
                ![s.population, s.support, s.fatigue].every(Number.isFinite) ||
                s.population < 0 ||
                s.support < 0 ||
                s.support > 100 ||
                s.fatigue < 0 ||
                s.fatigue > 100,
            ) ||
            (c.pending !== null &&
              (!exists(c.pending.attacker) ||
                !save.territories.some(
                  (t: { id: string }) => t.id === c.pending?.territory,
                )))
          );
        })
      )
        throw Error('Fichier incompatible.');
      if (
        !window.confirm(
          'Charger la partie de l’an ' +
            save.year +
            ' (' +
            save.empires.length +
            ' empires) ? La partie en cours sera remplacée. Pense à la sauvegarder avant.',
        )
      )
        return;
      const response = await fetch(
        API_BASE_URL +
          '/worlds/' +
          encodeURIComponent(DEMO_WORLD_ID) +
          '/restore',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: raw,
        },
      );
      if (!response.ok)
        throw Error('Sauvegarde refusée. Vérifie le fichier et sa version.');
      const loaded = await response.json();
      setSnapshot(loaded);
      setGroup([]);
      setFriend('');
      setSupporter('');
      setFocusCity(undefined);
      setTax(
        (lastCouncil(loaded.events)?.metadata.soloV2 as Council | undefined)
          ?.tax ?? 20,
      );
      setPolicy('repos');
      setObjective(null);
      setTimelineYear(save.year);
      setFileMessage('Partie chargée · An ' + save.year);
    } catch (e) {
      setFileMessage(
        e instanceof SyntaxError
          ? 'JSON invalide.'
          : e instanceof Error
            ? e.message
            : 'Chargement impossible.',
      );
    } finally {
      setFileBusy(false);
    }
  }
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

  const founding = IS_LOCAL_DEMO_MODE && !free && !empires.length;
  const capital = places.get(capitalId);
  function pickCity(id: string | null) {
    setCapitalId(id ?? '');
    setFocusCity(id ? places.get(id)?.center : undefined);
    setScenarioError(null);
  }
  const active = empires.filter(
    (e) =>
      state.activeEmpireIds.includes(e.id) &&
      Object.values(state.ownership).includes(e.id),
  );
  const me = active.find((e) => e.id === player);
  const foreign = active.filter(
    (e) =>
      e.id !== player && !alliancePairs.has([player, e.id].sort().join('|')),
  );
  const present = year === mandate?.year && !isPlaying;
  const pending = council?.pending;
  const society = player && council ? council.people[player] : undefined;
  const busy =
    warBusy || scenarioBusy || fileBusy || besiegeBusy || !!draftGeometry;
  const finished =
    !!player && present && (!me || active.length === 1 || !society?.support);
  const canOrder = !!player && present && !finished && !busy && !pending;
  const startSolo = async (id: string, at = year) => {
    const solo: Council = {
      player: id,
      people: {},
      pending: null,
      report:
        'Votre règne commence. Sélectionnez une province ennemie ou un château sur la carte.',
      tax: 20,
    };
    const source =
      at === year && snapshot && snapshot.empires.some((e) => e.id === id)
        ? snapshot
        : await fetchWorldSnapshot(world.id);
    const initial = economiesAt(
      source.events,
      source.empires.map((e) => e.id),
      at,
    );
    for (const e of source.empires)
      solo.people[e.id] = population(initial[e.id]!);
    setPolicy('repos');
    setTax(20);
    await postWarEvent(
      {
        type: 'CUSTOM',
        title: 'Début du règne',
        description: null,
        actorEmpireId: id,
        targetEmpireId: null,
        territoryIds: [],
        metadata: {
          soloV2: solo,
          ...economyDeltaMetadata(
            Object.fromEntries(source.empires.map((e) => [e.id, {}])),
          ),
        },
      },
      id,
      at,
    );
  };
  function fight(inv: Invasion) {
    const t = territories.find((t) => t.id === inv.territory);
    if (!t) return;
    const defender = state.ownership[t.id];
    if (!defender || defender === inv.attacker) return;
    if (inv.attacker === player && partners.some((e) => e.id === supporter))
      inv = { ...inv, ally: supporter };
    setObjective(inv);
    setWarRoom({
      attackerId: inv.attacker,
      defenderId: defender,
      lock: true,
      defaultPlace: places.get(t.id)?.center ?? geometryCentroid(t.geometry),
      note:
        'Enjeu : ' +
        [
          t.name,
          ...(inv.group ?? []).map(
            (id) => territories.find((x) => x.id === id)?.name,
          ),
        ].join(', ') +
        ' · Vous commandez uniquement votre empire.',
    });
  }
  const lands = (id: string) =>
    territories.filter((t) => state.ownership[t.id] === id);
  const fought = (id: string) =>
    events.some(
      (e) =>
        e.year === year &&
        (e.metadata.battle || e.metadata.siege) &&
        [e.actorEmpireId, e.targetEmpireId].includes(id),
    );
  const canCampaign = canOrder && !!player && !fought(player);
  const pact = (id: string) =>
    !!player && alliancePairs.has([player, id].sort().join('|'));
  const partners = active.filter((e) => pact(e.id));
  const relation = (id: string) => council?.relations?.[id] ?? 35;
  const contacts = active
    .filter((e) => e.id !== player)
    .sort((a, b) => {
      const pos = (player && empireCentroids[player]) || ([0, 0] as Position);
      return (
        haversineKm(pos, empireCentroids[a.id] ?? pos) -
        haversineKm(pos, empireCentroids[b.id] ?? pos)
      );
    });
  const contact =
    contacts.find((e) => e.id === friend) ??
    contacts.find((e) => e.id === selectedOwnerId) ??
    contacts[0];
  const trust = contact ? relation(contact.id) : 0;
  const gift = contact
    ? Math.min(
        Math.floor(economies[contact.id]!.treasury * 0.18),
        Math.floor(trust * 1.8),
      )
    : 0;
  async function talk(action: 'gift' | 'join' | 'break' | 'aid') {
    if (!contact || !player || !council || !canOrder) return;
    const id = contact.id;
    const next = {
      ...council,
      relations: { ...council.relations },
      lastAid: { ...council.lastAid },
      envoys: { ...council.envoys },
    };
    const delta: Record<string, Partial<EmpireEconomy>> = {};
    if (action === 'gift') {
      if (economies[player]!.treasury < 65 || next.envoys[id] === year) return;
      delta[player] = { treasury: -65 };
      delta[id] = { treasury: 65 };
      next.envoys[id] = year;
      next.relations[id] = Math.min(100, trust + 20);
      next.report = 'Ambassade reçue · Amitié +20';
    } else if (action === 'aid') {
      if (!pact(id) || next.lastAid[id] === year || gift <= 0) return;
      next.lastAid[id] = year;
      delta[player] = { treasury: gift };
      delta[id] = { treasury: -gift };
      next.report =
        contact.name + ' finance votre couronne : +' + gift + ' or.';
    } else if (action === 'join') {
      if (trust < 60) return;
      next.report = 'Pacte militaire avec ' + contact.name + '.';
    } else {
      next.relations[id] = 10;
      setSupporter('');
      next.report = 'Pacte rompu · ' + contact.name;
    }
    await postWarEvent({
      type: action === 'join' || action === 'break' ? 'ALLIANCE' : 'CUSTOM',
      actorEmpireId: player,
      targetEmpireId: id,
      title: next.report,
      description: null,
      territoryIds: [],
      metadata: {
        soloV2: next,
        ...economyDeltaMetadata(delta),
        ...(action === 'break' ? ALLIANCE_DISSOLVED : {}),
      },
    });
  }
  const nearTargets =
    selectedTerritory && selectedOwnerId && selectedOwnerId !== player
      ? lands(selectedOwnerId)
          .filter((t) => t.id !== selectedTerritory.id)
          .map((t) => {
            const at = places.get(t.id)?.center ?? geometryCentroid(t.geometry),
              from =
                places.get(selectedTerritory.id)?.center ??
                geometryCentroid(selectedTerritory.geometry);
            return { t, d: at && from ? haversineKm(at, from) : Infinity };
          })
          .filter((x) => x.d < 650)
          .sort((a, b) => a.d - b.d)
          .slice(0, 4)
          .map((x) => x.t)
      : [];
  const extra = nearTargets.filter((t) => group.includes(t.id)).slice(0, 2);
  const ownLand = player ? lands(player) : [];
  const dilemma =
    council?.atlas && me && society && council.decisionYear !== year
      ? chronicle(
          places.get(me.capitalTerritoryId ?? '')?.name ?? me.name,
          year - (council.founded ?? world.startYear),
          ownLand.length,
          society.support,
        )
      : null;
  async function decide(index: number) {
    const choice = dilemma?.choices[index];
    if (!choice || !me || !council || !society || !canOrder) return;
    const eco = economies[me.id]!;
    if (eco.treasury < choice.gold || eco.food < choice.food) return;
    const updated = {
      ...council,
      decisionYear: year,
      report: choice.label,
      people: {
        ...council.people,
        [me.id]: {
          ...society,
          support: Math.max(0, Math.min(100, society.support + choice.support)),
        },
      },
    };
    await postWarEvent({
      type: 'CUSTOM',
      title: dilemma!.title,
      actorEmpireId: me.id,
      targetEmpireId: null,
      territoryIds: [],
      description: choice.label,
      metadata: {
        soloV2: updated,
        ...economyDeltaMetadata({
          [me.id]: {
            treasury: -choice.gold,
            food: -choice.food,
            ...choice.benefit,
          },
        }),
      },
    });
  }
  const preview =
    me && society
      ? budget(
          economies[me.id]!,
          society,
          tax,
          policy,
          fought(me.id),
          lands(me.id).length,
          year + 1,
        )
      : null;
  async function govern() {
    if (
      !canOrder ||
      !council ||
      !me ||
      year >= world.endYear ||
      preview?.spent !== preview?.investment
    )
      return;
    const next: Council = {
      ...council,
      people: { ...council.people },
      pending: null,
      report: '',
      tax,
    };
    const deltas: Record<string, Partial<EmpireEconomy>> = {};
    const reports: string[] = [];
    const neighbors = foreign
      .map((e) => ({
        e,
        d: haversineKm(
          empireCentroids[e.id] ?? [0, 0],
          empireCentroids[me.id] ?? [0, 0],
        ),
      }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 4);
    const enemy = neighbors.find(
      ({ e }) =>
        strategy(
          economies[e.id]!,
          council.people[e.id] ?? population(economies[e.id]!),
          economies[me.id]!,
          year + 1,
        ).attack &&
        !fought(e.id) &&
        (council.relations?.[e.id] ?? 0) < 60,
    )?.e;
    for (const e of active) {
      const id = e.id,
        eco = economies[id]!,
        s = council.people[id] ?? population(eco);
      const ai = strategy(eco, s, economies[me.id]!, year + 1);
      const own = id === me.id;
      const action = own ? policy : ai.policy;
      const b = budget(
        eco,
        s,
        own ? tax : ai.tax,
        action,
        fought(id),
        lands(id).length,
        year + 1,
      );
      next.people[id] = b.people;
      deltas[id] = b.delta;
      if (own)
        reports.push(
          'Solde ' +
            Math.round(b.balance) +
            ' or · Blé ' +
            Math.round(b.food) +
            (b.hunger ? ' · Famine' : '') +
            (b.debt ? ' · Soldes impayées' : ''),
        );
      else if (neighbors.some((n) => n.e.id === id)) {
        const seat = empireCentroids[id];
        const distance = (t: (typeof territories)[number]) =>
          seat ? haversineKm(seat, geometryCentroid(t.geometry) ?? seat) : 0;
        const goal = lands(me.id).sort((a, b) => distance(a) - distance(b))[0];
        if (
          ai.attack &&
          enemy === e &&
          (!council.atlas ||
            (year - (council.founded ?? world.startYear)) % 3 === 1) &&
          goal &&
          !next.pending &&
          !fought(id)
        ) {
          next.pending = { attacker: id, territory: goal.id };
          reports.push(e.name + ' attaque ' + goal.name + ' !');
        } else
          reports.push(
            e.name + ' · ' + (b.spent ? action : 'reconstitution des réserves'),
          );
      }
    }
    next.report = reports.join(' · ');
    const ok = await postWarEvent(
      {
        type: 'CUSTOM',
        title: 'Conseil de l’an ' + (year + 1),
        description: next.report,
        actorEmpireId: me.id,
        targetEmpireId: null,
        territoryIds: [],
        metadata: { soloV2: next, ...economyDeltaMetadata(deltas) },
      },
      me.id,
      year + 1,
    );
    if (ok && next.pending) fight(next.pending);
  }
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
    const stake =
      council && objective && objective.attacker === leadA.empireId
        ? territories.find(
            (t) =>
              t.id === objective.territory &&
              state.ownership[t.id] === leadB.empireId,
          )
        : undefined;
    const gain = stake && result.winner === 'A';
    const claimed = stake
      ? [
          stake,
          ...territories
            .filter(
              (t) =>
                t.id !== stake.id &&
                objective?.group?.includes(t.id) &&
                state.ownership[t.id] === leadB.empireId,
            )
            .slice(0, 2),
        ]
      : [];
    const annexed = gain && claimed.length === lands(leadB.empireId).length;
    const people = { ...council?.people };
    let booty = '';
    if (stake) {
      const from = leadB.empireId,
        to = leadA.empireId;
      const extraCost = claimed.length - 1;
      addDelta(deltas, to, {
        treasury: -90 * extraCost,
        food: -30 * extraCost,
      });
      if (gain) {
        const src = people[from],
          dest = people[to];
        if (src && dest) {
          const moved = Math.round(
            (src.population * claimed.length) / lands(from).length,
          );
          people[from] = { ...src, population: src.population - moved };
          people[to] = { ...dest, population: dest.population + moved };
        }
        if (annexed) {
          const loot = spoils(deltas, from, to, economies[from]!);
          booty =
            ' Empire annexé : ' +
            Math.floor(loot.treasury!) +
            ' or, ' +
            Math.floor(loot.food!) +
            ' blé, ' +
            loot.cannons +
            ' canons et ' +
            loot.manpower!.toFixed(1) +
            ' k soldats intégrés.';
        } else {
          const stock = economies[from]!,
            ratio = claimed.length / lands(from).length;
          for (const k of ['income', 'harvest'] as const) {
            const amount = Math.floor(stock[k] * ratio);
            addDelta(deltas, to, { [k]: amount });
            addDelta(deltas, from, { [k]: -amount });
          }
        }
      }
    }
    const ok = await postWarEvent(
      {
        type: gain ? 'CONQUEST' : 'CUSTOM',
        title: winner
          ? `${winner.name} defeats ${loser.name} in the field`
          : `${leadA.name} and ${leadB.name} fight an indecisive battle`,
        description: `${REASON_TEXT[result.reason]} Fought with ${launch.participants
          .map((entry) => `${entry.name} (${entry.mobilization.soldiers}k)`)
          .join(', ')}.`,
        actorEmpireId: (winner ?? leadA).empireId,
        targetEmpireId: (winner ? loser : leadB).empireId,
        territoryIds: gain ? claimed.map((t) => t.id) : [],
        metadata: {
          ...(gain ? { result: 'VICTORY' } : {}),
          ...(council && stake
            ? {
                soloV2: {
                  ...council,
                  people,
                  relations: {
                    ...council.relations,
                    [player === leadA.empireId
                      ? leadB.empireId
                      : leadA.empireId]: 0,
                  },
                  pending: null,
                  report:
                    claimed.map((t) => t.name).join(', ') +
                    ' · ' +
                    (gain
                      ? leadA.name + ' remporte la campagne.' + booty
                      : 'La défense tient.'),
                },
              }
            : {}),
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
              kingFate: outcome.kingFate,
            })),
          },
          ...economyDeltaMetadata(deltas),
        },
      },
      undefined,
      launch.year,
    );
    if (ok) {
      setBattleLaunch(null);
      setInstantBattle(null);
      setObjective(null);
      setGroup([]);
      await afterBattle(battle);
    }
  };

  const discardDraft = (): void => {
    setDraftGeometry(null);
    setDraftYear(null);
    setDraftOverlapTerritoryIds([]);
    counterDrawRef.current = null;
    setDraftCounter(null);
  };

  /** What a finished war does to the land it was fought over. */
  const afterBattle = async (battle: BattleState): Promise<void> => {
    const context = warContext;
    setWarContext(null);
    if (!context) return;
    const winner = battle.result?.winner;
    if (context.kind === 'DRAWN_LAND') {
      if (winner === 'A') {
        await createDrawnConquest();
      } else {
        setWarDefeat({
          attackerId: context.attackerId,
          defenderId: context.defenderId,
          draw: winner === 'DRAW',
        });
      }
    } else if (winner === 'A') {
      await confirmTerritoryConquest();
    }
  };

  const proceedToBattle = (launch: BattleLaunch): void => {
    if (launch.naval) setNavalLaunch(launch);
    else setBattleLaunch(launch);
  };

  const withParade = (force: ForceSpec | null, next: () => void): void => {
    if (force) setParade({ force, next });
    else next();
  };

  const handleWarStart = (request: WarStart): void => {
    setWarRoom(null);
    if (request.mode === 'MARCH') {
      const { plan } = request;
      withParade(plan.parade, () => setMarchPlan(plan));
    } else if (request.mode === 'INSTANT') {
      const launch = request.launch;
      setInstantBattle({
        launch,
        battle: autoResolveBattle(withNavalBonus(launch).setup),
      });
    } else {
      const { launch } = request;
      withParade(
        launch.parade ? (launch.setup.attackers[0] ?? null) : null,
        () => proceedToBattle(launch),
      );
    }
  };

  /** Settles a drawn land by war: the winner decides who gets it. */
  const openDrawnWar = (): void => {
    if (!draftGeometry || !draftAttackerId) return;
    const areaByOwner = new Map<string, number>();
    for (const id of draftAffectedTerritoryIds) {
      const ownerId = state.ownership[id];
      const territory = territories.find((entry) => entry.id === id);
      if (ownerId && territory) {
        areaByOwner.set(
          ownerId,
          (areaByOwner.get(ownerId) ?? 0) + territory.areaSqKm,
        );
      }
    }
    const defenderId = [...areaByOwner.entries()].sort(
      (a, b) => b[1] - a[1],
    )[0]?.[0];
    if (!defenderId) return;
    const attacker = empires.find((empire) => empire.id === draftAttackerId);
    const defender = empires.find((empire) => empire.id === defenderId);
    setWarContext({
      kind: 'DRAWN_LAND',
      attackerId: draftAttackerId,
      defenderId,
    });
    setWarRoom({
      attackerId: draftAttackerId,
      defenderId,
      lock: true,
      coastal: draftCoastal,
      defaultPlace: geometryCentroid(draftGeometry),
      note: `War decides this land. If ${attacker?.name ?? 'the attacker'} wins it takes the drawn land; if it loses, ${defender?.name ?? 'the defender'} either keeps its lands or takes some from ${attacker?.name ?? 'the attacker'}.`,
    });
  };

  /** Settles the conquest of one existing territory by war. */
  const openTerritoryWar = (): void => {
    if (!selectedTerritory || !selectedOwner || !selectedAttacker) return;
    setWarContext({
      kind: 'TERRITORY',
      attackerId: selectedAttacker.id,
      defenderId: selectedOwner.id,
    });
    setWarRoom({
      attackerId: selectedAttacker.id,
      defenderId: selectedOwner.id,
      lock: true,
      defaultPlace: geometryCentroid(selectedTerritory.geometry),
      note: `War decides ${selectedTerritory.name}: if ${selectedAttacker.name} wins the battle it conquers the territory.`,
    });
  };

  const startCounterDraw = (claimantId: string, victimId: string): void => {
    discardDraft();
    counterDrawRef.current = { claimantId, victimId };
    setDrawRequest((value) => value + 1);
  };

  async function found() {
    if (!capital || busy || empires.length || year >= world.endYear) return;
    setScenarioBusy(true);
    setScenarioError(null);
    try {
      const data = realm(world, capital, realmName, realmColor, year);
      const response = await fetch(
        API_BASE_URL + '/worlds/' + encodeURIComponent(world.id) + '/restore',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
      );
      if (!response.ok)
        throw Error(
          'La création du monde a échoué. Réessaie avec une autre capitale.',
        );
      setSnapshot(await response.json());
      setTimelineYear(year);
      selectTerritory(capital.id);
      setFocusCity([...capital.center]);
      setFileMessage('');
      setTax(20);
      setPolicy('repos');
    } catch (e) {
      setScenarioError(
        e instanceof Error ? e.message : 'Échec de la création.',
      );
    } finally {
      setScenarioBusy(false);
    }
  }
  const addDelta = (
    deltas: Record<string, Partial<EmpireEconomy>>,
    empireId: string,
    change: Partial<EmpireEconomy>,
  ): void => {
    const current = deltas[empireId] ?? {};
    const next: Partial<EmpireEconomy> = { ...current };
    for (const key of Object.keys(change) as (keyof EmpireEconomy)[]) {
      next[key] = (current[key] ?? 0) + (change[key] ?? 0);
    }
    deltas[empireId] = next;
  };

  /** What a siege cost each empire: the march, the dead and the lost guns. */
  const siegeDeltas = (
    launch: SiegeLaunch,
    finished: SiegeState,
    calls: readonly ReinforcementCall[],
  ): Record<string, Partial<EmpireEconomy>> => {
    const deltas: Record<string, Partial<EmpireEconomy>> = {};
    const outcomes = siegeForceOutcomes(finished);
    const used = new Set<number>([0]);
    addDelta(
      deltas,
      launch.attacker.empireId,
      campaignDeltas(launch.attacker.assessment, {
        deadThousands: (outcomes[0]?.deadMen ?? 0) / 1000,
        cannonsLost: outcomes[0]?.cannonsLost ?? 0,
      }),
    );
    for (const call of calls) {
      const index = finished.forces.findIndex(
        (force, at) =>
          !used.has(at) &&
          force.empireId === call.force.empireId &&
          force.soldiers === call.force.soldiers &&
          force.cannons === call.force.cannons,
      );
      if (index >= 0) {
        used.add(index);
        addDelta(
          deltas,
          call.force.empireId,
          campaignDeltas(call.assessment, {
            deadThousands: (outcomes[index]?.deadMen ?? 0) / 1000,
            cannonsLost: outcomes[index]?.cannonsLost ?? 0,
          }),
        );
      } else {
        // A column recalled on the road still ate into the treasury.
        addDelta(deltas, call.force.empireId, {
          treasury: -Math.round(call.assessment.goldCost * 0.4),
        });
      }
    }
    if (launch.holder.empireId) {
      addDelta(deltas, launch.holder.empireId, {
        manpower: -finished.garrisonDead / 1000,
      });
    }
    return deltas;
  };

  const settleSiege = async (
    launch: SiegeLaunch,
    finished: SiegeState,
    calls: readonly ReinforcementCall[],
  ): Promise<void> => {
    setSiegeLaunch(null);
    if (!finished.outcome) return;
    const record: SiegeRecord = {
      castle: launch.castle,
      attackerId: launch.attacker.empireId,
      holderId: launch.holder.empireId,
      year: launch.year,
      outcome: finished.outcome,
      siege: {
        soldiers: Math.round(finished.attackerStartMen / 1000),
        cannons: finished.forces.reduce((sum, force) => sum + force.cannons, 0),
        weeks: finished.round,
        reinforcements: finished.forces.length - 1,
        seed: finished.seed,
        scripted: finished.scripted,
        decidedInField: finished.decidedInField,
      },
      deltas: siegeDeltas(launch, finished, calls),
    };
    if (record.outcome === 'HELD') await recordFailedSiege(record);
    else await captureCastle(record);
  };

  const recordFailedSiege = async (record: SiegeRecord): Promise<void> => {
    const attacker = empires.find((empire) => empire.id === record.attackerId);
    if (!attacker) return;
    setBesiegeBusy(true);
    try {
      await appendWorldEvent(world.id, {
        type: 'CUSTOM',
        title: `${attacker.name} fails to take ${record.castle.name}`,
        description: `${record.castle.name} withstands a ${record.siege.weeks}-week siege by ${attacker.name} and its garrison holds.`,
        actorEmpireId: attacker.id,
        targetEmpireId: record.holderId,
        territoryIds: [],
        metadata: {
          siege: {
            castleId: record.castle.id,
            castleName: record.castle.name,
            outcome: 'HELD',
            ...record.siege,
          },
          ...economyDeltaMetadata(record.deltas),
        },
        year: record.year,
      });
      const refreshed = await loadWorld();
      if (!refreshed) {
        setBesiegeError(
          'The failed siege was recorded, but the updated map could not be loaded. Refresh the page to see it.',
        );
        return;
      }
      setTimelineYear(record.year);
      selectCastle(record.castle.id);
      setBesiegeFeedback({
        castleId: record.castle.id,
        text: `${attacker.name} fails to take ${record.castle.name} in ${formatYear(record.year)}.`,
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

  const captureCastle = async (record: SiegeRecord): Promise<void> => {
    const castle = record.castle;
    const attacker = empires.find((empire) => empire.id === record.attackerId);
    if (!attacker || record.outcome === 'HELD') return;
    const year = record.year;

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
          outcome: record.outcome,
          ...record.siege,
        },
        economyDeltas: record.deltas,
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
      discardDraft();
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
          <span className="eyebrow">
            {player ? 'V2 / RÈGNE' : 'V2 / MONDE'}
          </span>
          <h1>{founding ? 'Atlas du monde' : (me?.name ?? world.name)}</h1>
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
            <span />{' '}
            {player
              ? 'V2 · SOLO'
              : IS_LOCAL_DEMO_MODE
                ? 'V2 · LIBRE'
                : 'DEMO WORLD'}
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
            <span>
              {founding ? atlas.length : territories.length} DISTRICTS
            </span>
          </div>
          <Suspense
            fallback={
              <div className="map-loading">Preparing the map renderer…</div>
            }
          >
            <WorldMap
              focusCity={focusCity}
              territories={founding ? atlas : territories}
              empires={empires}
              ownership={state.ownership}
              castles={founding ? [] : castleViews}
              capitals={capitalMarkers}
              drawRequest={drawRequest}
              selectedCastleId={selectedCastleId}
              onSelectCastle={selectCastle}
              selectedTerritoryId={
                founding ? capitalId || null : selectedTerritoryId
              }
              focusedEmpireId={selectedEmpireId}
              canDraw={
                !founding &&
                !player &&
                IS_LOCAL_DEMO_MODE &&
                world.status === 'ACTIVE'
              }
              onSelectTerritory={
                founding
                  ? pickCity
                  : (id) => {
                      setGroup([]);
                      selectTerritory(id);
                    }
              }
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
                // A shape that reaches into the sea has a coast to attack from.
                setDraftCoastal(
                  approxAreaSqKm(clipped) < approxAreaSqKm(geometry) * 0.97,
                );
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
                const counter = counterDrawRef.current;
                if (counter) {
                  // The victors of a war claim land back from the vanquished.
                  const victim = empires.find(
                    (empire) => empire.id === counter.victimId,
                  );
                  setDraftCounter(counter);
                  setDraftAttackerId(counter.claimantId);
                  setDraftCreateEmpire(false);
                  setDraftOverlapPolicy('CONQUER');
                  setDraftTerritoryName(
                    `Lands taken from ${victim?.name ?? 'the vanquished'}`,
                  );
                }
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
                {founding
                  ? 'Choisis ton premier district sur la carte.'
                  : player
                    ? 'Sélectionnez une province ennemie ou un château pour attaquer.'
                    : 'Select territory · Draw land and found empires'}
              </>
            )}
          </div>
        </div>

        <aside className="info-panel" aria-label="World information">
          {IS_LOCAL_DEMO_MODE && (
            <section className="detail-section">
              {founding && (
                <div className="local-action">
                  <div className="panel-kicker">CHAPITRE I · LA FONDATION</div>
                  <h2>Où fonder ton empire ?</h2>
                  <p className="muted-copy">
                    Clique sur un district ou choisis ta capitale. Tes premiers
                    colons peuvent occuper au maximum 5 000 km².
                  </p>
                  <label>
                    Capitale
                    <select
                      value={capitalId}
                      onChange={(e) => pickCity(e.target.value)}
                    >
                      <option value="">Choisir une ville…</option>
                      {[...atlas]
                        .sort((a, b) => a.name.localeCompare(b.name))
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  {capital && (
                    <>
                      <div className="fact-row">
                        <strong>{capital.name}</strong>
                        <span>
                          {formatArea(homeland(capital).areaSqKm)} km²
                        </span>
                      </div>
                      <label>
                        Nom de l’empire
                        <input
                          className="text-input"
                          maxLength={44}
                          value={realmName}
                          onChange={(e) => setRealmName(e.target.value)}
                          placeholder={'Empire de ' + capital.name}
                        />
                      </label>
                      <label>
                        Bannière{' '}
                        <input
                          type="color"
                          value={realmColor}
                          onChange={(e) => setRealmColor(e.target.value)}
                        />
                      </label>
                      <button
                        className="button-primary"
                        disabled={busy || isPlaying || year >= world.endYear}
                        onClick={() => void found()}
                      >
                        {busy ? 'Fondation…' : 'Fonder mon empire'}
                      </button>
                    </>
                  )}
                  {scenarioError && <p role="alert">{scenarioError}</p>}
                  <button
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => setFree(true)}
                  >
                    Mode libre · dessin manuel
                  </button>
                </div>
              )}
              {free && !empires.length && (
                <button
                  className="button-secondary"
                  disabled={busy}
                  onClick={() => setFree(false)}
                >
                  Choisir une capitale
                </button>
              )}
              {!player && active.length >= 2 && (
                <details className="local-action">
                  <summary>Jouer en solo dans ce monde</summary>
                  {active.map((e) => (
                    <button
                      key={e.id}
                      disabled={
                        busy || isPlaying || events.some((v) => v.year > year)
                      }
                      className="button-secondary"
                      onClick={() => void startSolo(e.id)}
                    >
                      {e.name}
                    </button>
                  ))}
                  <p className="muted-copy">
                    Positionne la chronologie après le dernier événement avant
                    de choisir.
                  </p>
                </details>
              )}
              {player && council && mandate && (
                <div className="local-action">
                  <div className="panel-kicker">
                    CONSEIL · {empires.find((e) => e.id === player)?.name}
                  </div>
                  {!present ? (
                    <button
                      className="button-primary"
                      onClick={() => {
                        if (isPlaying) togglePlayback();
                        setTimelineYear(mandate.year);
                      }}
                    >
                      Revenir au règne · {mandate.year}
                    </button>
                  ) : (
                    <>
                      <p className="muted-copy" role="status">
                        {council.report}
                      </p>
                      {finished ? (
                        <strong>
                          {me && society?.support ? 'Victoire' : 'Défaite'}
                        </strong>
                      ) : (
                        me &&
                        society &&
                        preview && (
                          <>
                            <div className="fact-row">
                              <span>Trésor / blé</span>
                              <strong>
                                {Math.round(economies[player]!.treasury)} /{' '}
                                {Math.round(economies[player]!.food)}
                              </strong>
                            </div>
                            <div className="fact-row">
                              <span>Civils / mobilisables</span>
                              <strong>
                                {society.population} k /{' '}
                                {Math.round(economies[player]!.manpower)} k
                              </strong>
                            </div>
                            <div className="fact-row">
                              <span>Soutien / fatigue</span>
                              <strong>
                                {Math.round(society.support)} % /{' '}
                                {society.fatigue} %
                              </strong>
                            </div>
                            <div className="fact-row">
                              <span>Canons / préparation</span>
                              <strong>
                                {economies[player]!.cannons} /{' '}
                                {Math.round(economies[player]!.readiness)} %
                              </strong>
                            </div>
                            <div className="fact-row">
                              <span>Districts / revenus</span>
                              <strong>
                                {ownLand.length} /{' '}
                                {Math.round(economies[player]!.income)} or
                              </strong>
                            </div>
                            {council.atlas && (
                              <p className="muted-copy">
                                {ownLand.length < 3
                                  ? 'I · Fonde ta première province : ' +
                                    ownLand.length +
                                    '/3 districts.'
                                  : !partners.length
                                    ? 'II · Obtiens un pacte militaire.'
                                    : ownLand.length < 10
                                      ? 'III · Deviens une puissance régionale : ' +
                                        ownLand.length +
                                        '/10.'
                                      : 'IV · Étends ton influence sur les autres continents.'}
                              </p>
                            )}
                            {dilemma && !pending && (
                              <div className="crown-choice">
                                <strong>{dilemma.title}</strong>
                                <p>{dilemma.story}</p>
                                {dilemma.choices.map((c, i) => (
                                  <button
                                    key={i}
                                    className="button-secondary"
                                    disabled={
                                      busy ||
                                      economies[player]!.treasury < c.gold ||
                                      economies[player]!.food < c.food
                                    }
                                    onClick={() => void decide(i)}
                                  >
                                    {c.label}
                                  </button>
                                ))}
                                <small>
                                  Décision facultative · cette année uniquement
                                </small>
                              </div>
                            )}
                            {contact && !pending && (
                              <details className="local-action">
                                <summary>
                                  Diplomatie · {partners.length} allié(s)
                                </summary>
                                <select
                                  aria-label="Cour étrangère"
                                  value={contact.id}
                                  onChange={(e) => setFriend(e.target.value)}
                                >
                                  {contacts.map((e) => (
                                    <option key={e.id} value={e.id}>
                                      {e.name} · {relation(e.id)} %
                                    </option>
                                  ))}
                                </select>
                                <p className="muted-copy">
                                  Amitié {trust} % · Pacte dès 60 %. Plus la
                                  confiance monte, plus le soutien augmente.
                                </p>
                                <button
                                  className="button-secondary"
                                  disabled={
                                    busy ||
                                    trust >= 100 ||
                                    council.envoys?.[contact.id] === year ||
                                    economies[player]!.treasury < 65
                                  }
                                  onClick={() => void talk('gift')}
                                >
                                  Ambassade · 65 or (+20)
                                </button>
                                {pact(contact.id) ? (
                                  <>
                                    <button
                                      className="button-secondary"
                                      disabled={
                                        busy ||
                                        !gift ||
                                        council.lastAid?.[contact.id] === year
                                      }
                                      onClick={() => void talk('aid')}
                                    >
                                      Demander {gift} or
                                    </button>
                                    <button
                                      className="button-secondary"
                                      disabled={busy}
                                      onClick={() => void talk('break')}
                                    >
                                      Rompre le pacte
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    className="button-primary"
                                    disabled={busy || trust < 60}
                                    onClick={() => void talk('join')}
                                  >
                                    Proposer une alliance
                                  </button>
                                )}
                              </details>
                            )}
                            {partners.length > 0 && !pending && (
                              <label>
                                Coalition offensive
                                <select
                                  value={supporter}
                                  onChange={(e) => setSupporter(e.target.value)}
                                >
                                  <option value="">Combattre seul</option>
                                  {partners.map((e) => (
                                    <option key={e.id} value={e.id}>
                                      {e.name} · {relation(e.id)} %
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}
                            {pending ? (
                              <>
                                <button
                                  className="button-primary"
                                  disabled={busy}
                                  onClick={() => fight(pending)}
                                >
                                  Défendre la province
                                </button>
                                <button
                                  className="button-secondary"
                                  disabled={busy}
                                  onClick={() => {
                                    if (
                                      confirm('Céder la province sans combat ?')
                                    )
                                      void postWarEvent({
                                        type: 'CONQUEST',
                                        title: 'Retraite',
                                        description: null,
                                        actorEmpireId: pending.attacker,
                                        targetEmpireId: player,
                                        territoryIds: [pending.territory],
                                        metadata: {
                                          result: 'VICTORY',
                                          soloV2: {
                                            ...council,
                                            pending: null,
                                            report: 'Province cédée.',
                                          },
                                        },
                                      });
                                  }}
                                >
                                  Se retirer
                                </button>
                              </>
                            ) : (
                              <>
                                <details>
                                  <summary>Règles du règne</summary>
                                  <p className="muted-copy">
                                    Sélectionne une province ennemie pour
                                    attaquer, ou un château pour lancer un
                                    siège. Une campagne par an. L’impôt élevé
                                    réduit le soutien. La guerre fatigue la
                                    population. Les pénuries et les soldes
                                    impayées réduisent les effectifs. Garde au
                                    moins une province et du soutien. Conquiers
                                    les terres rivales pour gagner.
                                  </p>
                                </details>
                                <label>
                                  Impôts
                                  <select
                                    value={tax}
                                    onChange={(e) => setTax(+e.target.value)}
                                  >
                                    {[10, 20, 30].map((t) => (
                                      <option key={t} value={t}>
                                        {t} %
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <label>
                                  Budget
                                  <select
                                    value={policy}
                                    onChange={(e) => setPolicy(e.target.value)}
                                  >
                                    <option value="repos">Épargner</option>
                                    <option value="aide">Aide civile</option>
                                    <option value="fermes">Agriculture</option>
                                    <option value="arsenal">
                                      Arsenal · effort double
                                    </option>
                                    <option value="armée">
                                      Recrutement et canons
                                    </option>
                                  </select>
                                </label>
                                {!canCampaign && !busy && (
                                  <p className="muted-copy">
                                    Armée en récupération jusqu’à la prochaine
                                    année.
                                  </p>
                                )}
                                <p className="muted-copy">
                                  Prévision · {Math.round(preview.balance)} or /{' '}
                                  {Math.round(preview.food)} blé.{' '}
                                  {preview.investment > 0
                                    ? 'Coût du programme : ' +
                                      preview.investment +
                                      ' or.'
                                    : ''}{' '}
                                  {preview.hunger ? 'Risque de famine.' : ''}{' '}
                                  {preview.debt ? 'Soldes impayées.' : ''}
                                </p>
                                <button
                                  className="button-primary"
                                  disabled={
                                    !canOrder ||
                                    year >= world.endYear ||
                                    preview.spent !== preview.investment
                                  }
                                  onClick={() => void govern()}
                                >
                                  {year >= world.endYear
                                    ? 'Fin de la chronologie'
                                    : 'Fin d’année · ' + (year + 1)}
                                </button>
                                {selectedTerritory &&
                                  foreign.some(
                                    (e) => e.id === selectedOwnerId,
                                  ) && (
                                    <>
                                      <strong>{selectedOwner?.name}</strong>
                                      {nearTargets.length > 0 && (
                                        <details>
                                          <summary>
                                            Campagne groupée · 3 districts
                                            maximum
                                          </summary>
                                          <p className="muted-copy">
                                            Chaque district supplémentaire
                                            engage 90 or et 30 blé, même en cas
                                            de défaite.
                                          </p>
                                          {nearTargets.map((t) => (
                                            <label key={t.id}>
                                              <input
                                                type="checkbox"
                                                checked={extra.includes(t)}
                                                disabled={
                                                  !extra.includes(t) &&
                                                  extra.length >= 2
                                                }
                                                onChange={(e) =>
                                                  setGroup(
                                                    e.target.checked
                                                      ? [...group, t.id]
                                                      : group.filter(
                                                          (id) => id !== t.id,
                                                        ),
                                                  )
                                                }
                                              />
                                              {t.name}
                                            </label>
                                          ))}
                                        </details>
                                      )}
                                      <button
                                        className="button-secondary"
                                        disabled={
                                          !canCampaign ||
                                          economies[player]!.treasury <
                                            extra.length * 90 ||
                                          economies[player]!.food <
                                            extra.length * 30
                                        }
                                        onClick={() =>
                                          fight({
                                            attacker: player,
                                            territory: selectedTerritory.id,
                                            group: extra.map((t) => t.id),
                                          })
                                        }
                                      >
                                        Attaquer · {selectedTerritory.name}{' '}
                                        {extra.length
                                          ? ' + ' + extra.length
                                          : ''}
                                      </button>
                                    </>
                                  )}
                              </>
                            )}
                          </>
                        )
                      )}
                    </>
                  )}
                  {warError && <p role="alert">{warError}</p>}
                </div>
              )}
              {player && (
                <p className="muted-copy">
                  {backupError
                    ? 'Stockage plein. Exporte en JSON.'
                    : 'Sauvegarde automatique après chaque événement.'}
                </p>
              )}
              {!player && backup && (
                <button
                  className="button-secondary"
                  disabled={busy}
                  onClick={() =>
                    void importGame(
                      new File(
                        [localStorage.getItem('empire-v2-last') ?? ''],
                        'reprise.json',
                      ),
                    )
                  }
                >
                  Reprendre le dernier règne
                </button>
              )}
              {player && (
                <button
                  className="button-secondary"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      !confirm(
                        'Revenir au monde vide ? Exporte ton règne en JSON avant de commencer une nouvelle partie.',
                      )
                    )
                      return;
                    try {
                      setFileMessage('');
                      await resetWorld(world.id);
                      setFree(false);
                      setCapitalId('');
                      setGroup([]);
                      setFriend('');
                      setSupporter('');
                      setFocusCity(undefined);
                      await loadWorld();
                      setObjective(null);
                      setPolicy('repos');
                      setTax(20);
                    } catch {
                      setFileMessage('Réinitialisation impossible.');
                    }
                  }}
                >
                  Nouvelle partie
                </button>
              )}
              <div className="panel-kicker">PARTIE · JSON</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="button-primary"
                  disabled={fileBusy || scenarioBusy}
                  onClick={downloadGame}
                >
                  Sauvegarder
                </button>
                <button
                  className="button-primary"
                  disabled={
                    fileBusy || scenarioBusy || !!draftGeometry || isPlaying
                  }
                  onClick={() => fileInput.current?.click()}
                >
                  Charger
                </button>
              </div>
              <input
                hidden
                type="file"
                ref={fileInput}
                accept=".json,application/json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void importGame(f);
                }}
              />
              <div role="status" className="muted-copy">
                {fileBusy
                  ? 'Chargement…'
                  : isPlaying
                    ? 'Mets en pause pour charger.'
                    : draftGeometry
                      ? 'Termine le tracé pour charger.'
                      : fileMessage}
              </div>
            </section>
          )}
          {draftGeometry ? (
            <section className="detail-section territory-draft-form">
              <div className="panel-kicker">NEW TERRITORY / CLAIM</div>
              <div className="detail-title-row">
                <h2>Define the drawn land</h2>
                <button
                  className="icon-button"
                  aria-label="Discard drawn territory"
                  onClick={discardDraft}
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
              {draftCounter ? (
                <p className="war-context-note war-counter-note">
                  The victors of the war take land back:{' '}
                  {
                    empires.find(
                      (empire) => empire.id === draftCounter.claimantId,
                    )?.name
                  }{' '}
                  claims this shape from{' '}
                  {
                    empires.find(
                      (empire) => empire.id === draftCounter.victimId,
                    )?.name
                  }
                  .
                </p>
              ) : null}
              <label
                className="empire-create-toggle"
                hidden={draftCounter !== null}
              >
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
                    disabled={drawnConquestBusy || draftCounter !== null}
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
              {!draftCreateEmpire &&
              !draftCounter &&
              draftAttackerId &&
              draftOverlapPolicy === 'CONQUER' &&
              draftAffectedTerritoryIds.length > 0 ? (
                <div className="war-draft-option">
                  <button
                    className="button-secondary"
                    disabled={drawnConquestBusy || draftYear !== year}
                    onClick={openDrawnWar}
                    title="Fight a war over this land instead of simply taking it."
                  >
                    Settle it by war (simulation)
                  </button>
                  <small className="muted-copy">
                    Raise armies and fight the battle
                    {draftCoastal
                      ? ' (the coast can also be attacked from the sea)'
                      : ''}
                    . The winner decides who owns the drawn land.
                  </small>
                </div>
              ) : null}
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
              {IS_LOCAL_DEMO_MODE &&
              (!player ||
                (canCampaign &&
                  selectedCastleView.control.empireId !== player)) ? (
                <SiegeSetupPanel
                  player={player}
                  castle={selectedCastleView.castle}
                  year={year}
                  holderId={selectedCastleView.control.empireId}
                  empires={empires.filter((empire) =>
                    state.activeEmpireIds.includes(empire.id),
                  )}
                  economies={economies}
                  centroids={empireCentroids}
                  alliances={alliancePairs}
                  preset={null}
                  busy={besiegeBusy}
                  error={besiegeError}
                  feedback={
                    besiegeFeedback?.castleId === selectedCastleView.castle.id
                      ? besiegeFeedback.text
                      : null
                  }
                  onInstantCapture={(attackerId) =>
                    void captureCastle({
                      castle: selectedCastleView.castle,
                      attackerId,
                      holderId: selectedCastleView.control.empireId,
                      year,
                      outcome: 'FALLEN',
                      siege: {
                        soldiers: 0,
                        cannons: 0,
                        weeks: 0,
                        reinforcements: 0,
                        seed: 'instant',
                        scripted: true,
                        decidedInField: false,
                      },
                      deltas: {},
                    })
                  }
                  onLaySiege={(launch) => {
                    setBesiegeError(null);
                    setBesiegeFeedback(null);
                    setSiegeLaunch(launch);
                  }}
                />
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
              {IS_LOCAL_DEMO_MODE && !player ? (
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
                    <>
                      <button
                        className="button-primary"
                        disabled={!selectedAttacker || conquestBusy}
                        onClick={() => setConfirmingConquest(true)}
                      >
                        {selectedOwner ? 'Prepare conquest' : 'Prepare claim'}
                      </button>
                      {selectedOwner ? (
                        <button
                          className="button-secondary"
                          disabled={!selectedAttacker || conquestBusy}
                          onClick={openTerritoryWar}
                          title="Raise armies and decide this conquest in battle."
                        >
                          Settle it by war
                        </button>
                      ) : null}
                    </>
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
              {IS_LOCAL_DEMO_MODE && !player && economies[selectedEmpire.id] ? (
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

              {IS_LOCAL_DEMO_MODE &&
              !player &&
              state.activeEmpireIds.length >= 2 ? (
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
                {territories.length > 60 && (
                  <input
                    className="text-input"
                    type="search"
                    aria-label="Rechercher un district"
                    placeholder="Rechercher parmi les districts…"
                    value={searchCity}
                    onChange={(e) => setSearchCity(e.target.value)}
                  />
                )}
                <ul className="territory-list">
                  {territories
                    .filter(
                      (t) =>
                        !searchCity ||
                        t.name
                          .toLocaleLowerCase()
                          .includes(searchCity.toLocaleLowerCase()),
                    )
                    .slice(0, 60)
                    .map((territory) => {
                      const ownerId = state.ownership[territory.id];
                      const owner = empires.find(
                        (empire) => empire.id === ownerId,
                      );
                      return (
                        <li key={territory.id}>
                          <button
                            className="territory-row"
                            aria-pressed={selectedTerritoryId === territory.id}
                            onClick={() => {
                              setGroup([]);
                              selectTerritory(territory.id);
                              setFocusCity(places.get(territory.id)?.center);
                            }}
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
        onTogglePlayback={
          player && present
            ? () => {
                if (pending) fight(pending);
                else if (canOrder && preview?.spent === preview?.investment)
                  void govern();
              }
            : togglePlayback
        }
        onStepBackward={stepBackward}
        onStepForward={
          player && present
            ? () => {
                if (pending) fight(pending);
                else if (canOrder && preview?.spent === preview?.investment)
                  void govern();
              }
            : advanceYear
        }
        onJumpToStart={() => setTimelineYear(world.startYear)}
        onJumpToEnd={() => setTimelineYear(world.endYear)}
        onPlaybackSpeedChange={setPlaybackSpeed}
      />
      {warRoom ? (
        <WarRoom
          ally={objective?.ally}
          friendship={objective?.ally ? relation(objective.ally) : 0}
          player={player}
          empires={empires.filter((empire) =>
            state.activeEmpireIds.includes(empire.id),
          )}
          economies={economies}
          alliances={alliancePairs}
          centroids={empireCentroids}
          year={year}
          initialAttackerId={warRoom.attackerId}
          initialDefenderId={warRoom.defenderId ?? null}
          lockLeads={warRoom.lock ?? false}
          defaultPlace={warRoom.defaultPlace ?? null}
          coastal={warRoom.coastal ?? false}
          note={warRoom.note ?? null}
          onClose={() => {
            setWarRoom(null);
            setWarContext(null);
          }}
          onStart={handleWarStart}
        />
      ) : null}
      {marchPlan ? (
        <Suspense fallback={null}>
          <MarchScene
            plan={marchPlan}
            onCancel={() => {
              setMarchPlan(null);
              setWarContext(null);
            }}
            onDone={(launch) => {
              setMarchPlan(null);
              proceedToBattle(launch);
            }}
          />
        </Suspense>
      ) : null}
      {parade ? (
        <Suspense fallback={<SceneLoading />}>
          <ParadeScene
            force={parade.force}
            onDone={() => {
              setParade(null);
              parade.next();
            }}
          />
        </Suspense>
      ) : null}
      {navalLaunch ? (
        <Suspense fallback={<SceneLoading />}>
          <NavalScene
            attackerName={
              navalLaunch.setup.attackers[0]?.name ?? 'the attackers'
            }
            attackerColor={navalLaunch.setup.attackers[0]?.color ?? '#c9c6b4'}
            defenderName={
              navalLaunch.setup.defenders[0]?.name ?? 'the defenders'
            }
            defenderColor={navalLaunch.setup.defenders[0]?.color ?? '#8a8672'}
            ships={navalLaunch.setup.attackers.reduce(
              (sum, force) => sum + force.soldiers / 11,
              0,
            )}
            onDone={() => {
              const launch = navalLaunch;
              setNavalLaunch(null);
              setBattleLaunch(withNavalBonus(launch));
            }}
          />
        </Suspense>
      ) : null}
      {instantBattle ? (
        <BattleSummary
          locked={!!player}
          launch={instantBattle.launch}
          battle={instantBattle.battle}
          busy={warBusy}
          onDiscard={() => {
            setInstantBattle(null);
            setWarContext(null);
          }}
          onRecord={() =>
            void recordBattle(instantBattle.launch, instantBattle.battle)
          }
        />
      ) : null}
      {warDefeat ? (
        <WarDefeatDialog
          attackerName={
            empires.find((empire) => empire.id === warDefeat.attackerId)
              ?.name ?? 'The attackers'
          }
          defenderName={
            empires.find((empire) => empire.id === warDefeat.defenderId)
              ?.name ?? 'the defenders'
          }
          draw={warDefeat.draw}
          onKeep={() => {
            setWarDefeat(null);
            discardDraft();
          }}
          onCounter={() => {
            const defeat = warDefeat;
            setWarDefeat(null);
            startCounterDraw(defeat.defenderId, defeat.attackerId);
          }}
        />
      ) : null}
      {battleLaunch ? (
        <Suspense fallback={<SceneLoading />}>
          <BattleScene
            locked={!!player}
            initialCommand={
              player &&
              battleLaunch.participants.some(
                (p) => p.side === 'B' && p.empireId === player,
              )
                ? 'B'
                : 'A'
            }
            launch={battleLaunch}
            onDiscard={() => {
              setBattleLaunch(null);
              setWarContext(null);
            }}
            onRecord={(battle) => void recordBattle(battleLaunch, battle)}
          />
        </Suspense>
      ) : null}
      {siegeLaunch ? (
        <Suspense fallback={<SceneLoading />}>
          <SiegeScene
            locked={!!player}
            launch={siegeLaunch}
            onAbandon={() => setSiegeLaunch(null)}
            onFinish={(finished, calls) =>
              void settleSiege(siegeLaunch, finished, calls)
            }
          />
        </Suspense>
      ) : null}
    </main>
  );
}
