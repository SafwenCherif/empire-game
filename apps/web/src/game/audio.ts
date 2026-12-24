import type { getStore } from './store.js';

export type Theme =
  | 'title'
  | 'peace'
  | 'crown'
  | 'plans'
  | 'road'
  | 'battle'
  | 'victory'
  | 'defeat';
type Effect =
  | 'paper'
  | 'coin'
  | 'seal'
  | 'horse'
  | 'horn'
  | 'march'
  | 'steel'
  | 'cannon'
  | 'sea'
  | 'crowd';

export function themeFor({
  game,
  scene,
  dialog,
}: ReturnType<typeof getStore>): Theme {
  if (!game) return 'title';
  if (scene) return scene.kind === 'PARADE' ? 'road' : 'battle';
  if (
    dialog?.kind === 'ATTACK' ||
    dialog?.kind === 'MOBILISE' ||
    dialog?.kind === 'SALLY'
  )
    return 'plans';
  const decision = game.decisions[0];
  if (decision?.kind === 'ENDING')
    return game.ending === 'VICTORY' ? 'victory' : 'defeat';
  if (decision?.kind === 'REPORT') {
    const winner = game.reports.find(
      (r) => r.id === decision.reportId,
    )?.winnerId;
    if (winner != null) return winner === game.playerId ? 'victory' : 'defeat';
  }
  if (
    decision &&
    ['THREAT', 'COLUMN', 'WAR_DECLARED', 'BATTLE', 'SIEGE', 'RETREAT'].includes(
      decision.kind,
    )
  )
    return 'plans';
  for (const id in game.armies) {
    const army = game.armies[id]!;
    if (
      army.realmId === game.playerId &&
      army.status === 'MARCHING' &&
      army.mission &&
      ['ATTACK', 'SIEGE', 'RELIEVE'].includes(army.mission.kind)
    )
      return 'road';
  }
  return 'peace';
}

const key = 'empire-v4-audio';
const defaults = { music: 38, effects: 55, muted: false };
function read() {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    const valid = (x: number) => Number.isInteger(x) && x >= 0 && x <= 100;
    if (
      valid(value.music) &&
      valid(value.effects) &&
      typeof value.muted === 'boolean'
    )
      return value as typeof defaults;
  } catch {
    /* Preferences are optional. */
  }
  return defaults;
}
export let levels = read();
let context: AudioContext | undefined;
let music: GainNode, effects: GainNode;
let theme: Theme = 'title';
let active: { source: AudioBufferSourceNode; gain: GainNode } | undefined;
let revision = 0;
let timer: number | undefined;
const cooldown = new Map<Effect, number>();
const cache = new Map<string, Promise<AudioBuffer>>();
function buffer(ctx: AudioContext, name: string) {
  const found = cache.get(name);
  if (found) return found;
  const request = fetch('/audio/' + name + '.mp3')
    .then((response) => {
      if (!response.ok) throw Error(name);
      return response.arrayBuffer();
    })
    .then((bytes) => ctx.decodeAudioData(bytes));
  cache.set(name, request);
  if (cache.size > 5) cache.delete(cache.keys().next().value!);
  void request.catch(() => {
    if (cache.get(name) === request) cache.delete(name);
  });
  return request;
}
function mix() {
  if (!context) return;
  music.gain.setTargetAtTime(
    levels.muted ? 0 : levels.music / 100,
    context.currentTime,
    0.03,
  );
  effects.gain.setTargetAtTime(
    levels.muted ? 0 : levels.effects / 100,
    context.currentTime,
    0.03,
  );
}
export function configure(next: typeof defaults) {
  const wasOff = levels.muted || !levels.music;
  levels = next;
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    /* Session only. */
  }
  mix();
  if (wasOff !== (levels.muted || !levels.music)) restart();
}
export function cue(name: Effect) {
  const ctx = context;
  if (!ctx || levels.muted || !levels.effects || document.hidden) return;
  const now = performance.now();
  if (now < (cooldown.get(name) ?? 0)) return;
  cooldown.set(
    name,
    now +
      (['cannon', 'steel', 'horse', 'march', 'sea'].includes(name)
        ? 2000
        : 350),
  );
  void buffer(ctx, name)
    .then((data) => {
      if (
        ctx !== context ||
        levels.muted ||
        document.hidden ||
        performance.now() - now > 1200
      )
        return;
      const source = ctx.createBufferSource();
      source.buffer = data;
      source.connect(effects);
      source.start();
    })
    .catch(() => {
      /* Missing audio must never block an order. */
    });
}

function restart() {
  const token = ++revision;
  window.clearTimeout(timer);
  const ctx = context;
  if (!ctx) return;
  if (active) {
    const now = ctx.currentTime;
    const current = active.gain.gain.value;
    active.gain.gain.cancelScheduledValues(now);
    active.gain.gain.setValueAtTime(current, now);
    active.gain.gain.setTargetAtTime(0, now, 0.18);
    active.source.stop(now + 0.9);
    active = undefined;
  }
  if (!levels.music || levels.muted) return;
  const play = async (track: Theme) => {
    if (token !== revision) return;
    const data = await buffer(ctx, track);
    if (token !== revision) return;
    const source = ctx.createBufferSource(),
      gain = ctx.createGain();
    source.buffer = data;
    source.connect(gain).connect(music);
    active = { source, gain };
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + 0.7);
    gain.gain.setValueAtTime(1, now + data.duration - 1);
    gain.gain.linearRampToValueAtTime(0, now + data.duration);
    source.onended = () => {
      if (token !== revision) return;
      active = undefined;
      if (track === 'crown') theme = 'peace';
      if (track === 'victory' || track === 'defeat') return;
      const pause = {
        peace: 10000,
        title: 6000,
        plans: 3500,
        road: 1700,
        battle: 350,
        crown: 750,
      };
      timer = window.setTimeout(
        () => start(track === 'crown' ? 'peace' : track),
        pause[track],
      );
    };
    source.start();
  };
  function start(track: Theme) {
    void play(track).catch(() => {
      /* Offline. */
    });
  }
  start(theme);
}
export function score(next: Theme) {
  if (next === theme) return;
  theme = next;
  restart();
}
export function listen() {
  function unlock() {
    if (!window.AudioContext || document.hidden) return;
    if (!context) {
      try {
        context = new AudioContext();
      } catch {
        return;
      }
      music = context.createGain();
      effects = context.createGain();
      music.connect(context.destination);
      effects.connect(context.destination);
      mix();
      restart();
    }
    if (context.state !== 'running') void context.resume().catch(() => {});
  }
  function visibility() {
    if (document.hidden) void context?.suspend().catch(() => {});
    else if (context) unlock();
  }
  window.addEventListener('click', unlock, true);
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    window.removeEventListener('click', unlock, true);
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    document.removeEventListener('visibilitychange', visibility);
    revision++;
    window.clearTimeout(timer);
    void context?.close().catch(() => {});
    context = active = undefined;
    cache.clear();
    cooldown.clear();
    theme = 'title';
  };
}
