import { useSyncExternalStore } from 'react';
import {
  advanceDay,
  createCampaign,
  landChanged,
  readSave,
  WORLD_RULES,
  writeSave,
  type GameState,
  type MusterGoal,
  type NewGame,
  type Outcome,
  type Post,
} from '@empire/domain';
import { DISTRICTS } from './world.js';

export type Speed = 'PAUSED' | 'NORMAL' | 'FAST' | 'VERY_FAST' | 'SKIP';
export type PanelId =
  | 'COUNCIL'
  | 'OVERVIEW'
  | 'ECONOMY'
  | 'MILITARY'
  | 'TERRITORIES'
  | 'CASTLES'
  | 'DIPLOMACY'
  | 'WARS'
  | 'RANKINGS'
  | 'HISTORY';
export type Selection =
  | { kind: 'PROVINCE'; id: string }
  | { kind: 'CASTLE'; id: string }
  | { kind: 'ARMY'; id: string }
  | { kind: 'REALM'; id: string };
export type Dialog =
  | { kind: 'SEARCH' }
  | { kind: 'STATS' }
  | {
      kind: 'ATTACK';
      provinceId: string;
      castleId: string | null;
      /** The army to suggest first. */
      armyId?: string;
    }
  /** The one window that moves soldiers and cannons between any places. */
  | {
      kind: 'MOBILISE';
      goal: MusterGoal;
      /** Forces to have picked already when the window opens. */
      from?: Post[];
      /** The enemy army this is a defence against. */
      threatId?: string;
    }
  | { kind: 'SPLIT'; armyId: string }
  | { kind: 'GARRISONS' }
  /** Leading the garrison of a last castle out into the field. */
  | { kind: 'SALLY'; castleId: string }
  | { kind: 'HELP' }
  | { kind: 'MENU' };
/** A 3D scene that covers the map while it plays. */
export type Scene =
  | { kind: 'BATTLE'; battleId: string }
  | { kind: 'SIEGE'; castleId: string }
  | { kind: 'PARADE'; armyId: string };

export interface Toast {
  id: number;
  tone: 'good' | 'bad' | 'info';
  text: string;
}

interface View {
  panel: PanelId | null;
  selection: Selection | null;
  detail: 'AUTO' | 'OPEN' | 'COMPACT';
}
interface Store extends View {
  trail: View[];
  /** The one world. It is changed in place; `version` tells the views. */
  game: GameState | null;
  founded: boolean;
  version: number;
  speed: Speed;

  dialog: Dialog | null;
  scene: Scene | null;
  toasts: Toast[];
  /** Where the map should fly to; a new object each time. */
  focus: { center: [number, number]; zoom?: number } | null;
  films: boolean;
  saveError: string | null;
}

const SAVE_KEY = 'empire-v4-campaign';
const campaignText = () => readFlag(SAVE_KEY) ?? readFlag('empire-v3-campaign');
const FILMS_KEY = 'empire-v3-films';

const readFlag = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

let store: Store = {
  founded: false,
  game: null,
  version: 0,
  speed: 'PAUSED',
  detail: 'AUTO',
  trail: [],
  panel: null,
  selection: null,
  dialog: null,
  scene: null,
  toasts: [],
  focus: null,
  films: readFlag(FILMS_KEY) !== 'off',
  saveError: null,
};
const listeners = new Set<() => void>();

function set(change: Partial<Store>): void {
  store = { ...store, ...change };
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Views read the whole store: it changes at most a few times a second. */
export function useStore(): Store {
  return useSyncExternalStore(subscribe, () => store);
}
export const getStore = (): Store => store;

/** The running game. Only used below the start screen. */
export function useGame(): GameState {
  const { game } = useStore();
  if (!game) throw new Error('No campaign is running.');
  return game;
}

// ----------------------------------------------------------------- actions

function navigate(next: Partial<View>) {
  const { panel, selection, detail, trail } = store;
  set({ ...next, trail: [...trail.slice(-19), { panel, selection, detail }] });
}
export const ui = {
  back(): void {
    const previous = store.trail.at(-1);
    if (!previous) {
      set({ selection: null, panel: null, detail: 'AUTO' });
      return;
    }
    set({ ...previous, trail: store.trail.slice(0, -1) });
    if (previous.selection) ui.flyTo(previous.selection);
  },
  panel(panel: PanelId | null): void {
    if (!panel || panel === store.panel) set({ panel: null, detail: 'AUTO' });
    else ui.openPanel(panel);
  },
  openPanel(panel: PanelId): void {
    navigate({ panel, detail: 'AUTO' });
  },
  detail(open: boolean): void {
    if (open) navigate({ detail: 'OPEN' });
    else set({ detail: 'COMPACT' });
  },
  capital(): void {
    const id = store.game?.realms[store.game.playerId]?.capitalId;
    if (id) ui.select({ kind: 'PROVINCE', id }, true);
    else ui.toast('info', 'You hold no capital.');
  },
  select(selection: Selection | null, fly = false): void {
    if (!selection) {
      set({ selection: null, detail: 'AUTO' });
      return;
    }
    navigate({ selection, detail: 'OPEN' });
    if (fly) ui.flyTo(selection);
  },
  flyTo(selection: Selection): void {
    const { game } = store;
    if (!game) return;
    const place =
      selection.kind === 'PROVINCE'
        ? game.provinces[selection.id]?.center
        : selection.kind === 'CASTLE'
          ? game.castles[selection.id]?.position
          : selection.kind === 'ARMY'
            ? game.provinces[game.armies[selection.id]?.provinceId ?? '']
                ?.center
            : game.provinces[game.realms[selection.id]?.capitalId ?? '']
                ?.center;
    if (place) set({ focus: { center: [place[0], place[1]] } });
  },
  dialog(dialog: Dialog | null): void {
    set({ dialog });
  },
  scene(scene: Scene | null): void {
    set({ scene, version: store.version + 1 });
  },
  speed(speed: Speed): void {
    set({ speed });
  },
  films(films: boolean): void {
    try {
      localStorage.setItem(FILMS_KEY, films ? 'on' : 'off');
    } catch {
      // The choice then only lasts until the page is closed.
    }
    set({ films });
  },
  toast(tone: Toast['tone'], text: string): void {
    const toast = { id: Date.now() + Math.random(), tone, text };
    set({ toasts: [...store.toasts.slice(-3), toast] });
    window.setTimeout(
      () =>
        set({ toasts: store.toasts.filter((entry) => entry.id !== toast.id) }),
      tone === 'bad' ? 7000 : 4500,
    );
  },
};

/**
 * Gives an order to the world. A refused order changes nothing and tells the
 * player why; every order goes through here, so every refusal is explained.
 */
export function act<T>(
  order: (game: GameState) => Outcome<T>,
  success?: string,
): Outcome<T> {
  const { game } = store;
  if (!game) return { ok: false, reason: 'No campaign is running.' };
  const result = order(game);
  if (!result.ok) ui.toast('bad', result.reason);
  else if (result.message ?? success) {
    ui.toast('good', result.message ?? success!);
  }
  set({ version: store.version + 1 });
  return result;
}

/** Changes the world without a verdict (answering a question, for example). */
export function change(edit: (game: GameState) => void): void {
  if (!store.game) return;
  edit(store.game);
  set({ version: store.version + 1 });
}

// ------------------------------------------------------ starting and saving

function open(game: GameState, founded = false): void {
  landChanged(game);
  const home = game.realms[game.playerId]?.capitalId;
  set({
    game,
    founded,
    version: store.version + 1,
    speed: 'PAUSED',
    detail: 'AUTO',
    trail: [],
    panel: null,
    selection: home ? { kind: 'PROVINCE', id: home } : null,
    dialog: null,
    scene: null,
    toasts: [],
    focus: home ? { center: [...game.provinces[home]!.center], zoom: 5 } : null,
  });
  savedMonth = game.monthsDone;
}

export function startCampaign(options: Omit<NewGame, 'seed'>): void {
  const seed = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  open(createCampaign(DISTRICTS, { ...options, seed }), true);
  saveNow();
}

export function saveNow(): boolean {
  const { game } = store;
  if (!game) return false;
  try {
    localStorage.setItem(SAVE_KEY, writeSave(game));
    if (store.saveError) set({ saveError: null });
    return true;
  } catch {
    set({
      saveError:
        'This browser has no room for the automatic save. Save to a file from the menu.',
    });
    return false;
  }
}

export interface SavedInfo {
  name: string;
  color: string;
  day: number;
}
/** A glance at the automatic save, for the start screen. */
export function savedCampaign(): SavedInfo | null {
  const text = campaignText();
  if (!text) return null;
  try {
    const game = JSON.parse(text) as GameState;
    const realm = game.realms[game.playerId]!;
    return { name: realm.name, color: realm.color, day: game.day };
  } catch {
    return null;
  }
}

export function continueCampaign(): Outcome<GameState> {
  const text = campaignText();
  if (!text) return { ok: false, reason: 'There is no saved campaign.' };
  return loadCampaign(text);
}

export function loadCampaign(text: string): Outcome<GameState> {
  const result = readSave(text);
  if (result.ok) {
    for (const siege of Object.values(result.value.sieges)) {
      siege.commanded = false;
    }
    open(result.value);
  }
  return result;
}

export function downloadCampaign(): void {
  const { game } = store;
  if (!game) return;
  const realm = game.realms[game.playerId]!;
  const url = URL.createObjectURL(
    new Blob([writeSave(game)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `${realm.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-${WORLD_RULES.startYear + Math.floor(game.day / 360)}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function closeCampaign(): void {
  saveNow();
  set({ game: null, speed: 'PAUSED', scene: null, dialog: null, panel: null });
}

// ------------------------------------------------------------------- clock

/** Whether time may pass: never while the player is being asked something. */
export const isHeld = (now: Store = store): boolean =>
  !now.game ||
  now.game.decisions.length > 0 ||
  now.scene !== null ||
  now.dialog !== null ||
  now.game.ending === 'DEFEAT';

let savedMonth = 0;
let clockUsers = 0;
let raf = 0;
let last = 0;
let owed = 0;
let shown = 0;
/** Longest the world may work in one frame, so the map stays smooth. */
const FRAME_BUDGET = 14;

function tick(now: number): void {
  raf = requestAnimationFrame(tick);
  const passed = Math.min(250, now - last);
  last = now;
  const { game, speed } = store;
  if (!game || speed === 'PAUSED' || isHeld()) {
    owed = 0;
    // "Skip ahead" has done its work once something needs an answer.
    if (speed === 'SKIP') set({ speed: 'PAUSED' });
    return;
  }
  const start = performance.now();
  let moved = false;
  if (speed === 'SKIP') {
    const month = game.monthsDone;
    while (
      performance.now() - start < FRAME_BUDGET &&
      game.decisions.length === 0 &&
      game.monthsDone === month
    ) {
      advanceDay(game);
      moved = true;
    }
    if (game.monthsDone !== month || game.decisions.length > 0) {
      set({ speed: 'PAUSED', version: store.version + 1 });
      shown = now;
    }
  } else {
    owed += passed / WORLD_RULES.speeds[speed];
    while (
      owed >= 1 &&
      performance.now() - start < FRAME_BUDGET &&
      game.decisions.length === 0
    ) {
      advanceDay(game);
      owed -= 1;
      moved = true;
    }
    owed = Math.min(owed, 3);
  }
  // The panels need no more than a few updates a second.
  if (moved && (now - shown > 120 || game.decisions.length > 0)) {
    shown = now;
    set({ version: store.version + 1 });
  }
  if (game.monthsDone !== savedMonth) {
    savedMonth = game.monthsDone;
    saveNow();
  }
}

/** Starts the one clock; mounting twice still runs only one. */
export function runClock(): () => void {
  clockUsers += 1;
  if (clockUsers === 1) {
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }
  return () => {
    clockUsers -= 1;
    if (clockUsers === 0) cancelAnimationFrame(raf);
  };
}

/** Lets the world live on for a while during a scene (a week of a siege). */
export function passDays(days: number): void {
  if (!store.game) return;
  for (let day = 0; day < days; day += 1) advanceDay(store.game);
  set({ version: store.version + 1 });
}
