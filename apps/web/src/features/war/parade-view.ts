import * as THREE from 'three';
import type { ForceSpec } from '@empire/domain';
import { Castle } from '../scene3d/castle.js';
import type { Caption, CinematicView } from '../scene3d/cinematic.js';
import type { Crowd } from '../scene3d/crowd.js';
import type { ModelName } from '../scene3d/models.js';
import { Stage, type Shot } from '../scene3d/stage.js';
import {
  makeTerrain,
  plantForest,
  rolling,
  scatter,
} from '../scene3d/terrain.js';
import { seeded } from '../scene3d/textures.js';

/** One contingent in the column, `back` metres behind the lead. */
interface Contingent {
  model: ModelName;
  back: number;
  count: number;
  columns: number;
  across: number;
  deep: number;
  strike: number;
}

interface Scene {
  seconds: number;
  /** The contingent on show, metres behind the lead. */
  focus: number;
  caption: Caption;
  shot: (t: number, lead: number) => Shot;
}

const GATE_X = 60;
const PACE = 2.1;
const ROAD = 4.6;

function ground(x: number, z: number): number {
  const away = Math.max(0, Math.abs(z) - 26);
  return (
    rolling(x, z) * Math.min(1, away / 30) + Math.min(38, away * away * 0.0035)
  );
}

const men = (thousands: number): string =>
  Math.max(100, Math.round(thousands * 10) * 100).toLocaleString('en');

/**
 * The king leads his army out of the capital: his best men first, then the
 * king himself, then horse, foot, archers, guns and wagons, while the town
 * cheers from the roadside.
 */
export class ParadeView implements CinematicView {
  caption: Caption | null = null;
  finished = false;

  private readonly stage: Stage;
  private readonly castle: Castle;
  private readonly color: THREE.Color;
  private readonly crowds = new Map<ModelName, Crowd>();
  private readonly column: Contingent[];
  private readonly onlookers: {
    x: number;
    z: number;
    yaw: number;
    color: THREE.Color;
    phase: number;
  }[] = [];
  private readonly scenes: Scene[];
  private clock = 0;
  private scene = -1;

  constructor(canvas: HTMLCanvasElement, force: ForceSpec, hasKing: boolean) {
    this.stage = new Stage(canvas, (dt) => this.frame(dt));
    const { stage } = this;
    const random = seeded(99);
    this.color = new THREE.Color(force.color);
    stage.setTime(0.64);
    this.castle = new Castle(stage, GATE_X, 'CITADEL');
    this.castle.openGate(true);

    stage.scene.add(
      makeTerrain({
        width: 760,
        depth: 620,
        height: ground,
        paint: (x, z) =>
          Math.abs(z) < ROAD + Math.sin(x * 0.2) * 0.4 && x < GATE_X + 20
            ? new THREE.Color(0xb39b6c)
            : null,
      }),
    );
    plantForest(stage, 620, 17, ground, (roll) => {
      const x = (roll() - 0.5) * 700;
      const z = (roll() - 0.5) * 560;
      return Math.abs(z) < 34 || (x > GATE_X - 30 && Math.abs(z) < 90)
        ? null
        : { x, z };
    });
    scatter(
      stage.crowd('grass', 7000, { shadow: false }),
      7000,
      6,
      ground,
      (roll) => {
        const x = GATE_X - 12 - roll() * 210;
        const z = (roll() - 0.5) * 90;
        return Math.abs(z) < ROAD + 1 ? null : { x, z };
      },
      [0.5, 1.1],
    );
    scatter(
      stage.crowd('bush', 90),
      90,
      8,
      ground,
      (roll) => {
        const z = (roll() - 0.5) * 130;
        return Math.abs(z) < 16 ? null : { x: GATE_X - 20 - roll() * 200, z };
      },
      [0.6, 1.4],
    );

    // Townsfolk line the road, thickest near the gate.
    const clothes = [
      0xb9a27a, 0x8a5f48, 0x6f7f8c, 0x9a8f5c, 0xc9bfa6, 0x7c4a52, 0x5e7560,
    ];
    for (let i = 0; i < 330; i += 1) {
      const side = random() > 0.5 ? 1 : -1;
      const row = Math.floor(random() * 3);
      this.onlookers.push({
        x: GATE_X - 9 - random() ** 1.5 * 150,
        z: side * (ROAD + 2.2 + row * 1.15 + random() * 0.4),
        yaw: side > 0 ? Math.PI : 0,
        color: new THREE.Color(clothes[Math.floor(random() * clothes.length)]),
        phase: random() * 6.28,
      });
    }

    const infantry =
      force.soldiers *
      Math.max(0.2, 1 - force.cavalryShare - force.archerShare);
    const cavalry = force.soldiers * force.cavalryShare;
    const archers = force.soldiers * force.archerShare;
    // More men on the rolls means a longer column, up to what the road shows.
    const show = (thousands: number, most: number): number =>
      Math.round(
        THREE.MathUtils.clamp(thousands * 4.2, thousands > 0 ? 10 : 0, most),
      );
    const guns = Math.min(8, Math.ceil(force.cannons / 3));
    let back = 0;
    const next = (length: number): number => {
      const at = back;
      back += length + 6;
      return at;
    };
    const rows = (count: number, columns: number): number =>
      Math.ceil(count / columns);
    const guard = { count: 40, columns: 5 };
    const horse = { count: show(cavalry, 60), columns: 4 };
    const foot = { count: show(infantry, 210), columns: 6 };
    const bows = { count: show(archers, 96), columns: 6 };
    this.column = [
      {
        model: 'guard',
        back: next(rows(guard.count, guard.columns) * 1.7),
        ...guard,
        across: 1.45,
        deep: 1.7,
        strike: 0.02,
      },
    ];
    if (hasKing) {
      this.column.push({
        model: 'king',
        back: next(6),
        count: 1,
        columns: 1,
        across: 1,
        deep: 1,
        strike: 0.25,
      });
    }
    const kingBack = hasKing ? this.column[1]!.back : 0;
    this.column.push(
      {
        model: 'cavalry',
        back: next(rows(horse.count, horse.columns) * 3.6),
        ...horse,
        across: 1.9,
        deep: 3.6,
        strike: 0.04,
      },
      {
        model: 'infantry',
        back: next(rows(foot.count, foot.columns) * 1.65),
        ...foot,
        across: 1.25,
        deep: 1.65,
        strike: 0.04,
      },
      {
        model: 'archer',
        back: next(rows(bows.count, bows.columns) * 1.65),
        ...bows,
        across: 1.25,
        deep: 1.65,
        strike: 0.02,
      },
      {
        model: 'cannon',
        back: next(guns * 11),
        count: guns,
        columns: 1,
        across: 0,
        deep: 11,
        strike: 0,
      },
      {
        model: 'wagon',
        back: next(4 * 9),
        count: 4,
        columns: 1,
        across: 0,
        deep: 9,
        strike: 0,
      },
    );
    const at = (model: ModelName): number =>
      this.column.find((group) => group.model === model)?.back ?? 0;

    for (const [name, capacity] of [
      ['guard', 60],
      ['king', 2],
      ['cavalry', 70],
      ['infantry', 230],
      ['archer', 110],
      ['cannon', 10],
      ['wagon', 6],
      ['packHorse', 30],
      ['gunner', 50],
      ['banner', 40],
      ['townsfolk', 340],
    ] as const) {
      this.crowds.set(
        name,
        stage.crowd(name, capacity, {
          doubleSided: name === 'banner' || name === 'wagon',
          shiny: name === 'guard' || name === 'king' || name === 'cannon',
        }),
      );
    }

    const v = (x: number, y: number, z: number): THREE.Vector3 =>
      new THREE.Vector3(x, y, z);
    const worth = force.stats?.training ?? force.condition;
    const spirit = force.stats?.morale ?? force.condition;
    const quality =
      worth >= 70
        ? 'Hardened professionals'
        : worth >= 45
          ? 'Half soldiers, half farmers'
          : 'Raw recruits who can barely keep in step';
    const scenes: Scene[] = [
      {
        seconds: 6.5,
        focus: 0,
        caption: {
          title: `${force.name} goes to war`,
          text: `${men(force.soldiers)} men march out of the capital.`,
        },
        shot: (t) => ({
          from: v(GATE_X - 92 + t * 3, 24 - t * 1.6, 46 - t * 2.2),
          at: v(GATE_X + 8, 11, 0),
          fov: 44,
        }),
      },
      {
        seconds: 6.5,
        focus: 0,
        caption: {
          title: 'The royal guard',
          text: 'The best men of the realm walk in front, sworn to die before the king does.',
        },
        shot: (t, lead) => ({
          from: v(lead - 12 - t * 0.5, 1.5, 3.4 - t * 0.35),
          at: v(lead + 3, 1.9, 0),
          fov: 40,
        }),
      },
    ];
    if (hasKing) {
      scenes.push({
        seconds: 8,
        focus: kingBack,
        caption: {
          title: `The king of ${force.name}`,
          text:
            spirit >= 60
              ? 'He raises his sword, and the whole road roars.'
              : 'He raises his sword. The cheers are thin today.',
        },
        shot: (t, lead) => {
          const x = lead + kingBack;
          const angle = 2.25 - t * 0.2;
          return {
            from: v(
              x - Math.sin(angle) * 8,
              2.6 + t * 0.12,
              Math.cos(angle) * -7.4,
            ),
            at: v(x, 2.9, 0),
            fov: 38,
          };
        },
      });
    }
    if (horse.count > 0) {
      scenes.push({
        seconds: 6,
        focus: at('cavalry'),
        caption: {
          title: `${men(cavalry)} cavalry`,
          text: 'The hammer of the army: they strike the flanks and hunt the guns.',
        },
        shot: (t, lead) => ({
          from: v(lead + at('cavalry') - 3 + t * 1.8, 2.1, 7.6),
          at: v(lead + at('cavalry') + 8 + t * 1.2, 2, -1),
          fov: 44,
        }),
      });
    }
    scenes.push({
      seconds: 6,
      focus: at('infantry'),
      caption: {
        title: `${men(infantry)} infantry`,
        text: `${quality}. They hold the line.`,
      },
      shot: (t, lead) => ({
        from: v(lead + at('infantry') - 9, 5.8 + t * 0.4, 8 - t * 0.3),
        at: v(lead + at('infantry') + 13, 1, 0),
        fov: 46,
      }),
    });
    if (bows.count > 0) {
      scenes.push({
        seconds: 5,
        focus: at('archer'),
        caption: {
          title: `${men(archers)} archers`,
          text: 'They thin the enemy before the lines meet.',
        },
        shot: (t, lead) => ({
          from: v(lead + at('archer') + 2 + t * 1.4, 1.9, -7.4),
          at: v(lead + at('archer') + 10, 1.5, 1),
          fov: 42,
        }),
      });
    }
    if (guns > 0) {
      scenes.push({
        seconds: 6,
        focus: at('cannon'),
        caption: {
          title: `${force.cannons} cannons`,
          text: 'Bronze guns drawn by teams of horses. They decide wars.',
        },
        shot: (t, lead) => ({
          from: v(lead + at('cannon') - 1 + t * 1.5, 1.7, 6.2),
          at: v(lead + at('cannon') + 6 + t * 1.2, 1.1, 0),
          fov: 44,
        }),
      });
    }
    scenes.push({
      seconds: 7,
      focus: 0,
      caption: {
        title: 'The road to battle',
        text: 'Behind them come the wagons, and behind the wagons, home.',
      },
      shot: (t, lead) => ({
        from: v(lead - 34, 15 + t * 1.7, 34),
        at: v(lead + 42, 2, 0),
        fov: 48,
      }),
    });
    this.scenes = scenes;
    stage.start();
  }

  dispose(): void {
    this.stage.dispose();
  }

  private frame(dt: number): void {
    this.clock += dt;
    // The camera cuts between places along a column that never stops.
    let start = 0;
    let index = this.scenes.length - 1;
    for (let i = 0; i < this.scenes.length; i += 1) {
      if (this.clock < start + this.scenes[i]!.seconds) {
        index = i;
        break;
      }
      if (i < this.scenes.length - 1) start += this.scenes[i]!.seconds;
    }
    const scene = this.scenes[index]!;
    const local = this.clock - start;
    this.finished = index === this.scenes.length - 1 && local > scene.seconds;
    this.caption = scene.caption;
    // The first shot shows them coming through the gate; later ones find the
    // contingent on show outside the walls, and the last the whole column.
    const last = index === this.scenes.length - 1;
    const walked =
      index === 0
        ? 14 + this.clock * PACE
        : (last ? 185 : 46 + scene.focus) + local * PACE;
    const lead = GATE_X - walked;
    const shot = scene.shot(Math.min(local, scene.seconds + 4), lead);
    shot.from.y += ground(shot.from.x, shot.from.z);
    this.stage.aim(shot, dt, index === this.scene ? 9 : 0);
    this.scene = index;

    for (const crowd of this.crowds.values()) crowd.begin();
    const stride = this.clock * 5.1;
    for (const group of this.column) this.march(group, lead, stride);
    const people = this.crowds.get('townsfolk')!;
    for (const person of this.onlookers) {
      const near = Math.max(
        0,
        1 - Math.abs(person.x - (lead + scene.focus + 12)) / 70,
      );
      const hop =
        Math.abs(Math.sin(this.clock * 4.6 + person.phase)) * 0.16 * near;
      people.add(
        person.x,
        ground(person.x, person.z) + hop,
        person.z,
        person.yaw + Math.sin(person.phase) * 0.35,
        0.97,
        0,
        0,
        near,
        this.clock * 7 + person.phase,
        person.color,
        1,
      );
    }
    for (const crowd of this.crowds.values()) crowd.end();

    const { particles } = this.stage;
    if (Math.random() < dt * 9) {
      particles.dust(
        lead + scene.focus + 6 + Math.random() * 40,
        0.1,
        (Math.random() - 0.5) * 5,
        1,
        1.7,
        0.18,
      );
    }
    particles.update(dt);
    this.castle.update(dt, 0, this.color);
    this.stage.focusShadows(shot.at, index === 0 ? 85 : 42);
  }

  private march(group: Contingent, lead: number, stride: number): void {
    const crowd = this.crowds.get(group.model)!;
    const yaw = -Math.PI / 2;
    const banner = this.crowds.get('banner')!;
    for (let i = 0; i < group.count; i += 1) {
      const row = Math.floor(i / group.columns);
      const column = i % group.columns;
      const x = lead + group.back + row * group.deep;
      const z = (column - (group.columns - 1) / 2) * group.across;
      if (x > GATE_X + 16) continue;
      const y = ground(x, z);
      const step =
        stride + (group.model === 'cavalry' ? i * 0.9 : (row % 2) * 0.12);
      if (group.model === 'cannon' || group.model === 'wagon') {
        const horses = this.crowds.get('packHorse')!;
        for (const [ahead, side] of [
          [4.6, -0.7],
          [4.6, 0.7],
          [7.4, -0.7],
          [7.4, 0.7],
        ] as const) {
          horses.add(
            x - ahead,
            ground(x - ahead, side),
            side,
            yaw,
            1,
            stride + ahead + side,
            0.55,
            0,
            0,
            this.color,
          );
        }
        // Guns are towed muzzle to the rear.
        crowd.add(
          x,
          y,
          z,
          group.model === 'cannon' ? Math.PI / 2 : yaw,
          1.05,
          0,
          0,
          0,
          0,
          this.color,
        );
        for (const side of [-2.1, 2.1]) {
          this.crowds
            .get('gunner')!
            .add(
              x + 0.5,
              ground(x, side),
              side,
              yaw,
              1,
              stride + side,
              0.8,
              0.05,
              i,
              this.color,
            );
        }
        continue;
      }
      const scale = group.model === 'king' ? 1.08 : 1;
      crowd.add(
        x,
        y,
        z,
        yaw,
        scale,
        step,
        group.model === 'cavalry' || group.model === 'king' ? 0.5 : 0.85,
        group.strike,
        this.clock * 1.4 + i,
        this.color,
        0.9 + ((i * 37) % 20) / 100,
      );
      const flagged =
        group.model === 'guard'
          ? row === 0
          : row % 7 === 0 && (column === 0 || column === group.columns - 1);
      if (flagged && group.model !== 'king') {
        const side =
          column === 0 ? -0.75 : column === group.columns - 1 ? 0.75 : 0;
        banner.add(
          x + 0.3,
          y,
          z + side,
          0.5,
          group.model === 'guard' ? 1.1 : 0.95,
          0,
          0,
          0,
          i,
          this.color,
          1.1,
        );
      }
    }
  }
}
