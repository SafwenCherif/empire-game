import * as THREE from 'three';
import type { CastleTier, SiegeRoundReport } from '@empire/domain';
import { Castle, type Spot } from '../scene3d/castle.js';
import type { Crowd } from '../scene3d/crowd.js';
import { LADDER_HEIGHT, type ModelName } from '../scene3d/models.js';
import { daylightAt } from '../scene3d/sky.js';
import { Stage, type Shot } from '../scene3d/stage.js';
import {
  makeTerrain,
  plantForest,
  rolling,
  scatter,
} from '../scene3d/terrain.js';
import { seeded } from '../scene3d/textures.js';
import { Weather } from '../scene3d/weather.js';

/** What the scene needs to know about the siege as it stands. */
export interface SiegePicture {
  wall: number;
  /** Shares of the men who were there at the start, 0-1. */
  garrison: number;
  army: number;
  citizens: number;
  cannons: number;
  weather: string;
  whiteFlag: boolean;
  captured: boolean;
}

export type SiegeCamera = 'FIELD' | 'GUNS' | 'WALL' | 'TOWN' | 'CAMP';

interface Cut {
  seconds: number;
  label: string;
  shot: (t: number) => Shot;
}

interface Turn {
  report: SiegeRoundReport;
  cuts: Cut[];
  length: number;
  /** The part that shows the besiegers' own order; the rest is news. */
  main: number;
  pace: number;
  clock: number;
  wallBefore: number;
  wallAfter: number;
  losses: number;
  /** Bodies already left on the field by this turn. */
  fallen: Set<string>;
}

interface Ball {
  from: THREE.Vector3;
  to: THREE.Vector3;
  start: number;
  flight: number;
  wall: boolean;
}

interface Body {
  model: ModelName;
  x: number;
  y: number;
  z: number;
  yaw: number;
  color: THREE.Color;
}

const WALL_X = 40;
const GUN_X = -24;
const CAMP_X = -84;
const DAY_SECONDS = 44;
const WHITE = new THREE.Color(0xf6f3ea);
const NEUTRAL = new THREE.Color(0xb8a888);
const CLOTHES = [0xb9a27a, 0x8a5f48, 0x6f7f8c, 0x9a8f5c, 0x7c4a52].map(
  (color) => new THREE.Color(color),
);

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const v = (x: number, y: number, z: number): THREE.Vector3 =>
  new THREE.Vector3(x, y, z);
/** A steady pseudo-random number for figure `i`. */
const chance = (i: number, salt = 1): number => {
  const s = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

function ground(x: number, z: number): number {
  const away = Math.max(0, Math.hypot((x + 15) * 0.75, z) - 92);
  return (
    rolling(x, z) * Math.min(1, away / 40) + Math.min(42, away * away * 0.0032)
  );
}

/** The siege as a living place: castle, town, trenches, guns and camp. */
export class SiegeView {
  /** The label of the shot on screen, and of the close-up window. */
  label = '';
  insetLabel = '';
  /** When on, the camera cuts to the action; otherwise it plays in the inset. */
  follow = true;
  closeUps = true;
  night = 0;

  private readonly stage: Stage;
  private readonly castle: Castle;
  private readonly weather: Weather;
  private readonly terrain: THREE.Mesh;
  private readonly crowds = new Map<ModelName, Crowd>();
  private readonly ballMesh: THREE.InstancedMesh;
  private readonly balls: Ball[] = [];
  private readonly bodies: Body[] = [];
  private readonly guns: {
    x: number;
    z: number;
    yaw: number;
    fired: number;
  }[] = [];
  private readonly ours: THREE.Color;
  private readonly theirs: THREE.Color;
  private picture: SiegePicture = {
    wall: 100,
    garrison: 1,
    army: 1,
    citizens: 1,
    cannons: 0,
    weather: 'CLEAR',
    whiteFlag: false,
    captured: false,
  };
  private shownWall = 100;
  private readonly snow = { value: 0 };
  private turn: Turn | null = null;
  private clock = 0;
  private day: number;
  private camera: SiegeCamera = 'FIELD';
  private orbit = { yaw: 0, pitch: 0.36, distance: 112, x: 6, y: 5, z: 0 };
  private cutIndex = -1;
  private touched = 0;

  constructor(
    canvas: HTMLCanvasElement,
    options: {
      tier: CastleTier;
      attackerColor: string;
      defenderColor: string;
      startTime: number;
    },
  ) {
    this.stage = new Stage(canvas, (dt) => this.frame(dt));
    const { stage } = this;
    this.ours = new THREE.Color(options.attackerColor);
    this.theirs = new THREE.Color(options.defenderColor);
    this.day = options.startTime;
    this.castle = new Castle(stage, WALL_X, options.tier);
    this.weather = new Weather(stage);
    this.look('FIELD');

    this.terrain = makeTerrain({
      width: 760,
      depth: 700,
      height: ground,
      segments: 180,
      paint: (x, z) => {
        if (x < WALL_X && x > CAMP_X - 40 && Math.abs(z) < 3.4) {
          return new THREE.Color(0xa58d60);
        }
        // Trodden earth round the guns and through the camp.
        const mud =
          Math.hypot((x - GUN_X) / 9, z / 34) < 1 ||
          Math.hypot((x - CAMP_X) / 22, z / 44) < 1;
        return mud && rolling(x * 5, z * 5) > -0.2
          ? new THREE.Color(0x8d7a52)
          : null;
      },
    });
    // Snow settles over grass, mud and road alike.
    const soil = this.terrain.material as THREE.MeshLambertMaterial;
    const compile = soil.onBeforeCompile.bind(soil);
    soil.onBeforeCompile = (shader, renderer) => {
      compile(shader, renderer);
      shader.uniforms.uSnow = this.snow;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uSnow;')
        .replace(
          '#include <color_fragment>',
          '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.85, 0.92), uSnow);',
        );
    };
    stage.scene.add(this.terrain);
    const clear = (x: number, z: number): boolean =>
      Math.hypot((x + 15) * 0.75, z) < 88;
    plantForest(stage, 900, 41, ground, (roll) => {
      const x = (roll() - 0.5) * 640;
      const z = (roll() - 0.5) * 600;
      return clear(x, z) ? null : { x, z };
    });
    scatter(
      stage.crowd('grass', 7000, { shadow: false }),
      7000,
      12,
      ground,
      (roll) => {
        const x = CAMP_X + roll() * (WALL_X - CAMP_X - 3);
        const z = (roll() - 0.5) * 170;
        return Math.abs(z) < 4.5 || Math.hypot((x - GUN_X) / 8, z / 30) < 1
          ? null
          : { x, z };
      },
      [0.5, 1.1],
    );
    const around = (roll: () => number): { x: number; z: number } | null => {
      const x = CAMP_X + roll() * 118;
      const z = (roll() - 0.5) * 190;
      return Math.abs(z) < 48 ? null : { x, z };
    };
    scatter(stage.crowd('bush', 70), 70, 9, ground, around, [0.6, 1.5]);
    scatter(stage.crowd('rock', 60), 60, 5, ground, around, [0.5, 1.7]);

    const sizes: [ModelName, number][] = [
      ['infantry', 520],
      ['archer', 170],
      ['cavalry', 120],
      ['gunner', 90],
      ['guard', 30],
      ['king', 3],
      ['townsfolk', 130],
      ['banner', 50],
      ['cannon', 14],
      ['wagon', 14],
      ['packHorse', 40],
      ['tent', 40],
      ['keg', 60],
      ['gabion', 60],
      ['ladder', 24],
    ];
    for (const [name, capacity] of sizes) {
      this.crowds.set(
        name,
        stage.crowd(name, capacity, {
          doubleSided: ['banner', 'wagon', 'tent'].includes(name),
          shiny: ['king', 'guard', 'cannon'].includes(name),
        }),
      );
    }
    this.ballMesh = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.26, 1),
      new THREE.MeshLambertMaterial({ color: 0x16161a }),
      80,
    );
    this.ballMesh.frustumCulled = false;
    this.ballMesh.count = 0;
    stage.scene.add(this.ballMesh);
    stage.start();
  }

  dispose(): void {
    this.stage.dispose();
  }

  /** Height of the panel along the bottom, in pixels. */
  setFooter(pixels: number): void {
    this.stage.footer = pixels;
  }

  set(picture: SiegePicture): void {
    this.picture = picture;
    this.weather.set(picture.weather);
    const wanted = Math.min(10, Math.ceil(picture.cannons / 3));
    if (wanted !== this.guns.length) {
      this.guns.length = 0;
      for (let i = 0; i < wanted; i += 1) {
        const z = (i - (wanted - 1) / 2) * 6.6 - 6;
        const x = GUN_X + (i % 2) * 1.4;
        const to = this.castle.breach;
        const aim = to.z + (z - to.z) * 0.1;
        this.guns.push({ x, z, yaw: Math.atan2(to.x - x, aim - z), fired: -9 });
      }
    }
  }

  /** Points the player's own camera at a part of the siege. */
  look(camera: SiegeCamera): void {
    this.camera = camera;
    this.cutIndex = -1;
    const wall = this.castle.breach;
    this.orbit = {
      FIELD: { yaw: -0.5, pitch: 0.36, distance: 112, x: 8, y: 5, z: 0 },
      GUNS: { yaw: -0.5, pitch: 0.2, distance: 26, x: GUN_X + 5, y: 2, z: -6 },
      WALL: {
        yaw: 0.45,
        pitch: 0.16,
        distance: 40,
        x: WALL_X,
        y: 6,
        z: wall.z,
      },
      TOWN: {
        yaw: -0.4,
        pitch: 0.75,
        distance: 46,
        x: WALL_X + 18,
        y: 2,
        z: 2,
      },
      CAMP: { yaw: 2.5, pitch: 0.25, distance: 44, x: CAMP_X, y: 3, z: 0 },
    }[camera];
  }

  turnBy(dx: number, dy: number): void {
    this.orbit.yaw += dx * 0.005;
    this.orbit.pitch = Math.max(
      0.06,
      Math.min(1.35, this.orbit.pitch + dy * 0.004),
    );
    this.touched = this.clock;
  }

  zoomBy(amount: number): void {
    this.orbit.distance = Math.max(
      14,
      Math.min(210, this.orbit.distance * Math.exp(amount * 0.0012)),
    );
    this.touched = this.clock;
  }

  /** Each siege week also moves sun and moon on. */
  skipTime(share: number): void {
    this.day = (this.day + share) % 1;
  }

  /**
   * Stages one week and returns how many seconds it takes. `pace` under 1
   * plays it faster.
   */
  play(
    report: SiegeRoundReport,
    wallAfter: number,
    lossShare: number,
    pace = 1,
  ): number {
    const { cuts: script, main } = this.direct(report);
    const cuts = script.map((cut) => ({
      ...cut,
      seconds: cut.seconds * pace,
    }));
    const length = cuts.reduce((sum, cut) => sum + cut.seconds, 0);
    this.turn = {
      report,
      cuts,
      length,
      main: main * pace,
      pace,
      clock: 0,
      wallBefore: this.shownWall,
      wallAfter,
      losses: Math.max(0.05, Math.min(0.5, lossShare * 4)),
      fallen: new Set(),
    };
    this.cutIndex = -1;
    return length;
  }

  endTurn(): void {
    if (this.turn) this.shownWall = this.turn.wallAfter;
    this.turn = null;
    this.cutIndex = -1;
  }

  // --------------------------------------------------------------- directing

  private direct(report: SiegeRoundReport): { cuts: Cut[]; main: number } {
    const wall = this.castle.breach;
    const top = this.castle.wallHeight;
    const cuts: Cut[] = [];
    const add = (seconds: number, label: string, shot: Cut['shot']): void => {
      cuts.push({ seconds, label, shot });
    };
    switch (report.attackerAction) {
      case 'BOMBARD':
        add(2.8, 'The battery opens fire', (t) => ({
          from: v(GUN_X - 8 + t * 0.6, 3.1, -25 + t * 0.5),
          at: v(GUN_X + 9, 2.4, -2),
          fov: 44,
        }));
        add(3, 'The shot strikes home', (t) => ({
          from: v(WALL_X - 27, 5 + t * 0.5, wall.z + 15 - t),
          at: v(WALL_X, top * 0.5, wall.z),
          fov: 42,
        }));
        add(2.2, 'Smoke over the field', (t) => ({
          from: v(-52 - t, 19 + t, -44),
          at: v(18, 3, -4),
          fov: 46,
        }));
        break;
      case 'STORM':
        add(3, 'Over the open ground', (t) => ({
          from: v(-13 + t * 14.5, 3.4, wall.z + 21),
          at: v(-10 + t * 15, 1.6, wall.z),
          fov: 48,
        }));
        add(3, 'Ladders against the wall', (t) => ({
          from: v(WALL_X - 17 + t, 2.2 + t * 0.7, 31 - t),
          at: v(WALL_X - 1, top * 0.72, 16),
          fov: 46,
        }));
        add(3, 'The fight for the breach', (t) => ({
          from: v(WALL_X - 21, 7.5 + t * 0.5, wall.z + 13 - t),
          at: v(WALL_X + 2, 3, wall.z),
          fov: 44,
        }));
        add(
          2.6,
          report.assault === 'SUCCEEDED'
            ? 'They are inside the walls'
            : 'The attack is thrown back',
          (t) => ({
            from: v(-34, 24 + t, 47),
            at: v(WALL_X - 8, 4, -2),
            fov: 44,
          }),
        );
        break;
      case 'BLOCKADE':
        add(3, 'Riders close every road', (t) => ({
          from: v(-6 + t * 2, 2.6, 62),
          at: v(14 + t * 3, 3, 44),
          fov: 48,
        }));
        add(3, 'The town rations its water', (t) => ({
          from: v(WALL_X + 6 + t * 0.4, 5.2, 15 - t * 0.5),
          at: v(WALL_X + 15, 1.2, 2),
          fov: 46,
        }));
        add(2, 'Nothing gets in or out', (t) => ({
          from: v(-60, 52 + t * 2, 72),
          at: v(34, 0, 0),
          fov: 46,
        }));
        break;
      case 'WITHDRAW':
        add(3.4, 'The army turns for home', (t) => ({
          from: v(-46 - t * 2, 3.4, 15),
          at: v(-62 - t * 3, 2, 0),
          fov: 46,
        }));
        add(3, 'The walls still stand', (t) => ({
          from: v(-112, 17 + t, 34),
          at: v(18, 5, 0),
          fov: 40,
        }));
        break;
      case 'ACCEPT_PEACE':
        add(3.4, 'The gates open', (t) => ({
          from: v(6 + t * 1.4, 2.6, 9 - t * 0.4),
          at: v(WALL_X - 4, 4, 0),
          fov: 44,
        }));
        add(3.4, 'Every life is spared', (t) => ({
          from: v(WALL_X - 24, 10 + t, -19),
          at: v(WALL_X - 6, 3, 1),
          fov: 46,
        }));
        break;
      case 'ACCEPT_BATTLE':
        add(3, 'The challenge is accepted', (t) => ({
          from: v(4 + t, 2.4, 8),
          at: v(20, 2.6, 0),
          fov: 42,
        }));
        add(2.6, 'Both armies form up', (t) => ({
          from: v(-50, 18 + t * 1.4, 44),
          at: v(16, 2, 0),
          fov: 46,
        }));
        break;
      default:
        add(3, 'The camp digs in', (t) => ({
          from: v(CAMP_X + 27 - t, 4, 21 - t * 0.5),
          at: v(CAMP_X + 4, 1.8, 2),
          fov: 46,
        }));
        add(2.6, 'Crews tend their guns', (t) => ({
          from: v(GUN_X + 9, 2.4, -20 + t),
          at: v(GUN_X, 1.4, -6),
          fov: 44,
        }));
    }
    const defence: Partial<Record<string, Cut>> = {
      SORTIE: {
        seconds: 3.6,
        label: 'The garrison sallies out',
        shot: (t) => ({
          from: v(GUN_X - 11, 4.2, 14 - t),
          at: v(GUN_X + 14, 2, 0),
          fov: 48,
        }),
      },
      REPAIR: {
        seconds: 2.8,
        label: 'Masons close the breach',
        shot: (t) => ({
          from: v(WALL_X - 19, 4.4, wall.z - 12 + t),
          at: v(WALL_X, 3.6, wall.z),
          fov: 42,
        }),
      },
      CALL_RELIEF: {
        seconds: 2.8,
        label: 'A rider slips out for help',
        shot: (t) => ({
          from: v(WALL_X - 24 - t * 3, 2.2, 27 + t * 3),
          at: v(WALL_X - 10 - t * 6, 1.8, 10 + t * 8),
          fov: 44,
        }),
      },
    };
    let main = cuts.reduce((sum, cut) => sum + cut.seconds, 0);
    const reply = defence[report.defenderAction];
    if (reply) {
      // A sally is the news of the week; quieter work comes last.
      if (report.defenderAction === 'SORTIE') {
        cuts.splice(1, 1, reply);
        main = cuts.reduce((sum, cut) => sum + cut.seconds, 0);
      } else cuts.push(reply);
    }
    if (report.reinforcementsArrived.length > 0) {
      add(
        3,
        `${report.reinforcementsArrived.join(' and ')} joins the siege`,
        (t) => ({
          from: v(CAMP_X - 12 + t, 4.2, 19),
          at: v(CAMP_X - 26 + t * 3, 2, 0),
          fov: 46,
        }),
      );
    }
    if (report.reliefArrived) {
      add(3, 'A relief army reaches the castle', (t) => ({
        from: v(WALL_X - 42, 9 + t, -72),
        at: v(WALL_X - 14, 2, -44),
        fov: 46,
      }));
    }
    return { cuts, main };
  }

  private shotFromOrbit(): Shot {
    const { yaw, pitch, distance, x, y, z } = this.orbit;
    // The camera sways a little until the player takes hold of it.
    const idle = this.touched > 0 && this.clock - this.touched < 12 ? 0 : 1;
    const sway = Math.sin(this.clock * 0.09) * 0.14 * idle;
    const flat = Math.cos(pitch) * distance;
    const from = v(
      x - Math.cos(yaw + sway) * flat,
      y + Math.sin(pitch) * distance,
      z - Math.sin(yaw + sway) * flat,
    );
    return { from, at: v(x, y, z), fov: 42 };
  }

  /** Small scenes for the close-up window while nothing else happens. */
  private vignette(): Cut {
    const list: Cut[] = [
      {
        seconds: 0,
        label: 'Inside the walls',
        shot: (t) => ({
          from: v(WALL_X + 6, 4.6, 13 - t * 0.4),
          at: v(WALL_X + 15, 1.2, 2),
          fov: 46,
        }),
      },
      {
        seconds: 0,
        label: 'On the ramparts',
        shot: (t) => ({
          from: v(WALL_X - 7, this.castle.wallHeight + 2.4, 25 - t * 0.4),
          at: v(WALL_X, this.castle.wallHeight + 0.6, 14),
          fov: 42,
        }),
      },
      {
        seconds: 0,
        label: 'The besiegers’ camp',
        shot: (t) => ({
          from: v(CAMP_X + 15, 3, 13 - t * 0.4),
          at: v(CAMP_X + 2, 1.4, 2),
          fov: 46,
        }),
      },
      {
        seconds: 0,
        label: 'The battery',
        shot: (t) => ({
          from: v(GUN_X - 6, 2.7, -21 + t * 0.4),
          at: v(GUN_X + 3, 1.6, -7),
          fov: 44,
        }),
      },
    ];
    const usable = this.guns.length > 0 ? list : list.slice(0, 3);
    return usable[Math.floor(this.clock / 8) % usable.length]!;
  }

  private frame(dt: number): void {
    this.clock += dt;
    // Nights pass twice as fast as days: there is less to see.
    const speed = this.night > 0.5 ? 2.2 : 1;
    this.day = (this.day + (dt * speed) / DAY_SECONDS) % 1;
    const light = daylightAt(this.day, this.picture.weather);
    this.night = light.night;
    this.stage.setTime(this.day, this.picture.weather);
    this.weather.update(dt);
    const snow = this.picture.weather === 'SNOW' ? 0.86 : 0;
    this.snow.value += (snow - this.snow.value) * (1 - Math.exp(-dt * 1.4));

    const { turn } = this;
    if (turn) {
      turn.clock = Math.min(turn.length, turn.clock + dt);
      const falling = turn.report.wallDamage > 0;
      const share = clamp01(
        (turn.clock / turn.length - (falling ? 0.12 : 0.3)) / 0.55,
      );
      this.shownWall = mix(turn.wallBefore, turn.wallAfter, share);
    } else {
      this.shownWall = this.picture.wall;
    }
    this.castle.setWall(this.shownWall);

    // Which shot goes on the big screen, and which in the corner?
    let start = 0;
    let index = -1;
    if (turn) {
      index = turn.cuts.findIndex((cut) => {
        if (turn.clock < start + cut.seconds) return true;
        start += cut.seconds;
        return false;
      });
      if (index < 0) {
        index = turn.cuts.length - 1;
        start = turn.length - turn.cuts[index]!.seconds;
      }
    }
    const cut = turn ? turn.cuts[index]! : null;
    const own = this.shotFromOrbit();
    const directed =
      cut && this.follow ? cut.shot((turn!.clock - start) / turn!.pace) : null;
    const main = directed ?? own;
    main.from.y = Math.max(main.from.y, ground(main.from.x, main.from.z) + 1.3);
    const key = directed ? index : -2;
    this.stage.aim(main, dt, key === this.cutIndex ? 7 : 0);
    this.cutIndex = key;
    this.label = directed ? cut!.label : '';

    const small = directed
      ? null
      : cut
        ? {
            label: cut.label,
            shot: cut.shot((turn!.clock - start) / turn!.pace),
          }
        : (() => {
            const view = this.vignette();
            return { label: view.label, shot: view.shot(this.clock % 8) };
          })();
    const { clientWidth: width, clientHeight: height } = this.stage.canvas;
    if (small && this.closeUps && this.stage.quality > 0 && width > 900) {
      const w = Math.round(Math.min(340, width * 0.24));
      small.shot.from.y = Math.max(
        small.shot.from.y,
        ground(small.shot.from.x, small.shot.from.z) + 1.2,
      );
      this.stage.inset = {
        x: width - w - 18,
        y: 76,
        width: w,
        height: Math.min(Math.round(w * 0.56), height * 0.4),
        shot: small.shot,
      };
      this.insetLabel = small.label;
    } else {
      this.stage.inset = null;
      this.insetLabel = '';
    }
    this.stage.focusShadows(
      main.at,
      directed || this.camera !== 'FIELD' ? 58 : 105,
    );

    this.populate(dt);
    this.moveBalls();
    this.stage.particles.update(dt);
    this.castle.update(
      dt,
      this.night,
      this.picture.whiteFlag
        ? WHITE
        : this.picture.captured
          ? this.ours
          : this.theirs,
    );
  }

  // ------------------------------------------------------------------ people

  private populate(dt: number): void {
    for (const crowd of this.crowds.values()) crowd.begin();
    const report = this.turn?.report;
    this.castle.openGate(
      this.picture.captured ||
        report?.defenderAction === 'SORTIE' ||
        report?.defenderAction === 'CALL_RELIEF' ||
        report?.defenderAction === 'OPEN_BATTLE' ||
        report?.attackerAction === 'ACCEPT_PEACE',
    );
    this.camp(dt);
    this.battery(dt);
    this.army();
    this.garrison(dt);
    if (this.turn) this.events(this.turn, dt);
    if (this.picture.captured) this.occupation();
    for (const body of this.bodies) {
      this.put(body.model, body.x, body.y, body.z, body.yaw, body.color, {
        fall: Math.PI / 2,
        shade: 0.75,
      });
    }
    for (const crowd of this.crowds.values()) crowd.end();
  }

  private put(
    model: ModelName,
    x: number,
    y: number,
    z: number,
    yaw: number,
    color: THREE.Color,
    pose: {
      gait?: number;
      stride?: number;
      strike?: number;
      phase?: number;
      shade?: number;
      fall?: number;
      scale?: number;
    } = {},
  ): void {
    this.crowds
      .get(model)!
      .add(
        x,
        y,
        z,
        yaw,
        pose.scale ?? 1,
        pose.stride ?? 0,
        pose.gait ?? 0,
        pose.strike ?? 0,
        pose.phase ?? 0,
        color,
        pose.shade ?? 1,
        pose.fall ?? 0,
      );
  }

  private leaveBody(key: string, body: Body): void {
    const { turn } = this;
    if (!turn || turn.fallen.has(key)) return;
    turn.fallen.add(key);
    this.bodies.push(body);
    if (this.bodies.length > 90) this.bodies.shift();
    this.stage.particles.dust(body.x, body.y, body.z, 2, 1.1, 0.25);
  }

  private camp(dt: number): void {
    const { particles } = this.stage;
    const leaving = this.turn?.report.attackerAction === 'WITHDRAW';
    const random = seeded(5);
    const tents = Math.round(10 + this.picture.army * 20);
    for (let i = 0; i < tents; i += 1) {
      const x = CAMP_X - 14 + (i % 5) * 8.4 + random() * 1.6;
      const side = Math.floor(i / 5) % 2 ? 1 : -1;
      const z = side * (11 + Math.floor(i / 10) * 8.6 + random() * 1.4);
      const y = ground(x, z);
      this.put('tent', x, y, z, side > 0 ? Math.PI : 0, this.ours, {
        scale: 0.95 + random() * 0.2,
      });
    }
    this.put('tent', CAMP_X - 22, 0, 0, Math.PI / 2, this.ours, { scale: 2 });
    this.put('banner', CAMP_X - 15, 0, 4.6, 0.6, this.ours, { scale: 1.6 });
    this.put('banner', CAMP_X - 15, 0, -4.6, 0.6, this.ours, { scale: 1.6 });
    if (!leaving) {
      this.put('king', CAMP_X - 11, 0, 0, Math.PI / 2, this.ours, {
        strike: 0.05,
        phase: this.clock,
        stride: this.clock * 0.6,
        gait: 0.04,
      });
      for (let i = 0; i < 8; i += 1) {
        this.put(
          'guard',
          CAMP_X - 12 + (i % 4) * 2.2,
          0,
          i < 4 ? -3 : 3,
          Math.PI / 2,
          this.ours,
        );
      }
    }
    for (let i = 0; i < 6; i += 1) {
      this.put(
        'wagon',
        CAMP_X + 2 + i * 5.2,
        0,
        39 + (i % 2) * 2.4,
        1.2 + i * 0.3,
        this.ours,
      );
    }
    for (let i = 0; i < 22; i += 1) {
      this.put(
        'keg',
        GUN_X - 11 - (i % 3),
        0,
        -18 + (i % 11) * 1.05,
        i,
        NEUTRAL,
      );
    }
    // Fires, with men warming themselves round each one.
    const spots = [
      [CAMP_X + 4, 3.5],
      [CAMP_X + 13, -4],
      [CAMP_X - 3, -4.5],
      [CAMP_X + 22, 4],
    ] as const;
    const wet = ['RAIN', 'STORM'].includes(this.picture.weather);
    for (const [n, [x, z]] of spots.entries()) {
      particles.fire(x, 0.25, z, wet ? 0.45 : 0.8, dt);
      if (leaving) continue;
      for (let i = 0; i < 6; i += 1) {
        const a = i * 1.05 + n;
        this.put(
          i % 3 ? 'infantry' : 'gunner',
          x + Math.cos(a) * 2,
          0,
          z + Math.sin(a) * 2,
          -a - Math.PI / 2,
          this.ours,
          { strike: 0.12, phase: this.clock * 1.3 + i * 2 },
        );
      }
    }
    // Sentries with torches walk the lines after dark.
    if (this.night > 0.35 && !wet) {
      for (let i = 0; i < 5; i += 1) {
        const spot = this.castle.rampart[i * 12 + 4];
        if (spot) particles.fire(spot.x - 1, spot.y + 1.6, spot.z, 0.32, dt);
      }
    }
  }

  private battery(dt: number): void {
    const { turn } = this;
    const firing = turn?.report.attackerAction === 'BOMBARD';
    const overrun = turn?.report.defenderAction === 'SORTIE';
    this.guns.forEach((gun, i) => {
      if (firing && turn) {
        // Two salvos rolling down the line, whatever the pace of the week.
        const beat = turn.main / 8;
        const due = [0.35 + i * 0.13, 3.1 + i * 0.13].map((t) => t * beat);
        for (const at of due) {
          if (turn.clock >= at && turn.clock - dt < at) this.fire(gun);
        }
      }
      const since = this.clock - gun.fired;
      const kick = since < 1.6 ? Math.exp(-since * 2.6) * 1.5 : 0;
      const [dx, dz] = [Math.sin(gun.yaw), Math.cos(gun.yaw)];
      this.put(
        'cannon',
        gun.x - dx * kick,
        0,
        gun.z - dz * kick,
        gun.yaw,
        this.ours,
        { scale: 1.15 },
      );
      for (const side of [-1, 1]) {
        this.put(
          'gabion',
          gun.x + dx * 2.4 + dz * side * 1.7,
          0,
          gun.z + dz * 2.4 - dx * side * 1.7,
          i,
          NEUTRAL,
          { scale: 1.05 },
        );
      }
      if (turn?.report.attackerAction === 'WITHDRAW') return;
      const busy = firing || turn?.report.attackerAction === 'HOLD';
      for (let m = 0; m < 5; m += 1) {
        const side = m % 2 ? 1 : -1;
        const back = m === 4 ? -3.1 : -0.7 - Math.floor(m / 2) * 1.5;
        this.put(
          'gunner',
          gun.x + dx * back + dz * side * (m === 4 ? 0.3 : 1.55),
          0,
          gun.z + dz * back - dx * side * (m === 4 ? 0.3 : 1.55),
          gun.yaw + (m === 4 ? 0 : side * -0.7),
          this.ours,
          {
            strike: overrun ? 0.9 : busy ? 0.55 : 0.08,
            phase: this.clock * (busy ? 3.4 : 1.1) + m * 1.7 + i,
          },
        );
      }
    });
  }

  private fire(gun: {
    x: number;
    z: number;
    yaw: number;
    fired: number;
  }): void {
    gun.fired = this.clock;
    const [dx, dz] = [Math.sin(gun.yaw), Math.cos(gun.yaw)];
    const from = v(gun.x + dx * 2.2, 1.35, gun.z + dz * 2.2);
    const low = 1 + Math.random() * this.castle.wallHeight * 0.75;
    const to = v(
      WALL_X - 1.6,
      low,
      this.castle.breach.z + (Math.random() - 0.5) * 13,
    );
    this.stage.particles.muzzle(from.x, from.y, from.z, dx, dz, 1.1);
    this.stage.flash(from.x + dx, 2, from.z + dz);
    this.stage.jolt(0.14);
    this.balls.push({ from, to, start: this.clock, flight: 0.62, wall: true });
  }

  /** The castle has guns of its own and uses them. */
  private answer(): void {
    const spot = this.rampartSpot(Math.floor(Math.random() * 60));
    const from = v(spot.x - 1.6, spot.y + 1.1, spot.z);
    const to = v(GUN_X + 5 + Math.random() * 14, 0, (Math.random() - 0.5) * 56);
    this.stage.particles.muzzle(from.x, from.y, from.z, -1, 0, 0.8);
    this.balls.push({ from, to, start: this.clock, flight: 0.8, wall: false });
  }

  private moveBalls(): void {
    const matrix = new THREE.Matrix4();
    let shown = 0;
    for (let i = this.balls.length - 1; i >= 0; i -= 1) {
      const ball = this.balls[i]!;
      const t = (this.clock - ball.start) / ball.flight;
      if (t >= 1) {
        this.balls.splice(i, 1);
        const { particles } = this.stage;
        if (ball.wall) {
          particles.stone(ball.to.x - 0.4, ball.to.y, ball.to.z, -1, 0, 1);
          this.stage.jolt(0.1);
        } else particles.earth(ball.to.x, 0, ball.to.z, 1);
        continue;
      }
      if (shown >= 80) continue;
      const at = ball.from.clone().lerp(ball.to, t);
      at.y += Math.sin(t * Math.PI) * 3.4;
      matrix.makeTranslation(at.x, at.y, at.z);
      this.ballMesh.setMatrixAt(shown, matrix);
      shown += 1;
    }
    this.ballMesh.count = shown;
    this.ballMesh.instanceMatrix.needsUpdate = true;
  }

  /** The besieging regiments, drawn up between the guns and the camp. */
  private army(): void {
    const { turn, picture } = this;
    const action = turn?.report.attackerAction;
    if (action === 'WITHDRAW' && turn) {
      this.column('infantry', 150, 5, -34 - turn.clock * 5, 0, -1, this.ours);
      this.column('cavalry', 28, 3, -92 - turn.clock * 5, 0, -1, this.ours);
      return;
    }
    if (picture.captured) return;
    const storming = action === 'STORM';
    const blocks = 6;
    const each = Math.round(8 + picture.army * 42);
    for (let b = storming ? 3 : 0; b < blocks; b += 1) {
      const cx = -42 - Math.floor(b / 3) * 13;
      const cz = ((b % 3) - 1) * 26 + (b >= 3 ? 6 : 0);
      const model = b === 4 ? 'archer' : 'infantry';
      for (let i = 0; i < each; i += 1) {
        const row = Math.floor(i / 10);
        const x = cx - row * 1.5 + (chance(i, b) - 0.5) * 0.3;
        const z = cz + ((i % 10) - 4.5) * 1.35 + (chance(i, b + 9) - 0.5) * 0.3;
        this.put(model, x, ground(x, z), z, Math.PI / 2, this.ours, {
          strike: 0.05,
          phase: this.clock + i,
          shade: 0.9 + chance(i, 3) * 0.2,
        });
      }
      this.put('banner', cx + 1.4, 0, cz, 0.5, this.ours, { scale: 1.1 });
    }
    // Horsemen patrol round the castle; in a tight blockade there are more.
    const tight = action === 'BLOCKADE';
    const riders = Math.round((tight ? 64 : 14) * Math.max(0.3, picture.army));
    for (let i = 0; i < riders; i += 1) {
      const troop = Math.floor(i / 8);
      const lap =
        this.clock * (tight ? 0.13 : 0.045) + troop * 0.785 + (i % 8) * 0.038;
      const rx = 74 + (i % 2) * 2.4;
      const rz = 57 + (i % 2) * 2.4;
      const x = WALL_X + 22 + Math.cos(lap) * rx;
      const z = Math.sin(lap) * rz;
      this.put(
        'cavalry',
        x,
        ground(x, z),
        z,
        Math.atan2(-Math.sin(lap) * rx, Math.cos(lap) * rz),
        this.ours,
        {
          stride: this.clock * (tight ? 9 : 4.5) + i,
          gait: tight ? 0.9 : 0.45,
        },
      );
    }
  }

  private rampartSpot(i: number): Spot {
    const { rampart } = this.castle;
    return rampart[
      (((i * 29) % rampart.length) + rampart.length) % rampart.length
    ]!;
  }

  /** True where the wall is too broken to stand on. */
  private gap(z: number): boolean {
    return (
      this.shownWall < 82 &&
      Math.abs(z - this.castle.breach.z) < 7.5 * (1.15 - this.shownWall / 100)
    );
  }

  private garrison(dt: number): void {
    const { picture, turn } = this;
    const { particles } = this.stage;
    const fighting =
      turn?.report.attackerAction === 'STORM' ||
      turn?.report.attackerAction === 'BOMBARD';
    if (!picture.captured) {
      const men = Math.round(8 + picture.garrison * 48);
      for (let i = 0; i < men; i += 1) {
        const spot = this.rampartSpot(i);
        if (this.gap(spot.z)) continue;
        this.put(
          i % 3 ? 'archer' : 'infantry',
          spot.x,
          spot.y,
          spot.z,
          -Math.PI / 2,
          this.theirs,
          {
            strike: fighting ? 0.8 : 0.06,
            phase: this.clock * (fighting ? 4 : 1) + i,
          },
        );
      }
      if (turn && turn.report.attackerAction === 'BOMBARD') {
        if (Math.random() < dt * 1.7) this.answer();
      }
    }
    // Life in the yard: queues at the well, thinner as the siege bites.
    const people = Math.round(8 + picture.citizens * 46);
    const cheer = picture.captured ? 0 : turn ? 0.1 : 0.05;
    this.castle.yard.slice(0, people).forEach((spot, i) => {
      const wander = Math.sin(this.clock * 0.3 + i * 2.4);
      this.put(
        'townsfolk',
        spot.x + wander * 1.2,
        spot.y,
        spot.z + Math.cos(this.clock * 0.27 + i) * 1.2,
        this.clock * 0.3 + i * 2.4,
        CLOTHES[i % CLOTHES.length]!,
        {
          gait: 0.35,
          stride: this.clock * 4 + i,
          strike: cheer,
          phase: this.clock + i,
          scale: i % 6 === 0 ? 0.68 : 0.98,
        },
      );
    });
    if (this.shownWall < 45) {
      const fire = 1.1 + (45 - this.shownWall) * 0.03;
      particles.fire(WALL_X + 19, 4.8, -this.castle.half + 9, fire, dt);
    }
  }

  /** Marches a column along x. `way` is +1 towards the castle. */
  private column(
    model: ModelName,
    count: number,
    columns: number,
    headX: number,
    z: number,
    way: 1 | -1,
    color: THREE.Color,
  ): void {
    const mounted = model === 'cavalry';
    const deep = mounted ? 3.4 : 1.6;
    for (let i = 0; i < count; i += 1) {
      const row = Math.floor(i / columns);
      const x = headX - way * row * deep;
      const mz =
        z + ((i % columns) - (columns - 1) / 2) * (mounted ? 1.9 : 1.3);
      this.put(model, x, ground(x, mz), mz, (way * Math.PI) / 2, color, {
        stride: this.clock * 6 + (mounted ? i : 0),
        gait: mounted ? 0.55 : 0.85,
        strike: 0.04,
      });
      if (row % 7 === 0 && i % columns === 0) {
        this.put('banner', x, ground(x, mz), mz - 0.8, 0.5, color, {
          scale: 1.05,
        });
      }
    }
  }

  // ------------------------------------------------------------------ events

  private events(turn: Turn, dt: number): void {
    const { report } = turn;
    const t = turn.clock / turn.length;
    const act = Math.min(1, turn.clock / turn.main);
    if (report.attackerAction === 'STORM') this.storm(turn, act, dt);
    if (report.defenderAction === 'SORTIE') this.sortie(act, dt);
    if (report.defenderAction === 'REPAIR') this.masons();
    if (report.defenderAction === 'CALL_RELIEF') {
      const ride = clamp01((turn.clock - turn.main) / (2.8 * turn.pace));
      const x = WALL_X - 6 - ride * 46;
      const z = 2 + ride * 62;
      this.put('cavalry', x, ground(x, z), z, -0.65, this.theirs, {
        stride: this.clock * 11,
        gait: 1,
      });
    }
    if (report.reinforcementsArrived.length > 0) {
      const head = CAMP_X - 38 + t * 26;
      this.column('cavalry', 18, 3, head, 0, 1, this.ours);
      this.column('infantry', 90, 5, head - 24, 0, 1, this.ours);
    }
    if (report.reliefArrived) {
      this.column('cavalry', 24, 3, WALL_X - 46 + t * 34, -46, 1, this.theirs);
      this.column('infantry', 80, 5, WALL_X - 76 + t * 34, -46, 1, this.theirs);
    }
    if (
      report.attackerAction === 'ACCEPT_PEACE' ||
      report.attackerAction === 'ACCEPT_BATTLE'
    ) {
      // The two sides meet halfway between the gate and the guns.
      const meet = clamp01(t * 2.2);
      this.put('king', mix(-20, 17, meet), 0, 0, Math.PI / 2, this.ours, {
        stride: this.clock * 6,
        gait: meet < 1 ? 0.6 : 0,
        strike: report.attackerAction === 'ACCEPT_BATTLE' ? 0.6 : 0.05,
        phase: this.clock * 2,
      });
      const herald =
        report.attackerAction === 'ACCEPT_PEACE' ? WHITE : this.theirs;
      const hx = mix(WALL_X - 4, 24, meet);
      for (let i = 0; i < 9; i += 1) {
        const x = hx + Math.floor(i / 3) * 1.8;
        const z = ((i % 3) - 1) * 1.6;
        this.put('infantry', x, 0, z, -Math.PI / 2, this.theirs, {
          stride: this.clock * 6,
          gait: meet < 1 ? 0.8 : 0,
        });
        if (i < 3) this.put('banner', x - 0.6, 0, z, 0.5, herald);
      }
      if (report.attackerAction === 'ACCEPT_BATTLE') {
        const out = WALL_X - 6 - t * 16;
        this.column('infantry', 70, 7, out, 12, -1, this.theirs);
        this.column('infantry', 70, 7, out, -12, -1, this.theirs);
      }
    }
  }

  private storm(turn: Turn, t: number, dt: number): void {
    const won = turn.report.assault === 'SUCCEEDED';
    const breach = this.castle.breach;
    const height = this.castle.wallHeight;
    const { half } = this.castle;
    const lean = -0.24;
    const lanes = [9.5, 14.5, 19.5, 24.5, -(half - 4)].filter(
      (z) => Math.abs(z) < half - 3,
    );
    const foot = WALL_X - 1.6 - Math.sin(-lean) * LADDER_HEIGHT;
    const run = 0.3;
    for (const [i, z] of lanes.entries()) {
      // Carried flat, then raised against the wall.
      const carry = clamp01(t / (run * 0.92));
      const raise = clamp01((t - run * 0.92) / 0.07);
      const down =
        !won && t > 0.82 && i % 2 === 0 ? clamp01((t - 0.82) * 9) : 0;
      this.put(
        'ladder',
        mix(-16, foot, carry),
        1.1 * (1 - raise),
        z,
        Math.PI / 2,
        NEUTRAL,
        {
          fall: mix(-1.5, 0, raise) * -1 - lean * raise - down * 1.6,
        },
      );
    }
    const men = 210;
    const open = this.shownWall < 72;
    for (let i = 0; i < men; i += 1) {
      const toBreach = open ? i % 5 < 3 : i % 9 === 0;
      const lane = lanes[i % lanes.length]!;
      const wait = chance(i, 4) * 0.12;
      const x0 = -15 - (i % 9) * 1.5 - chance(i, 5) * 3;
      const z0 = (toBreach ? breach.z : lane * 0.8) + (chance(i, 6) - 0.5) * 26;
      const spread = (chance(i, 7) - 0.5) * (toBreach ? 9 : 5);
      const x1 = toBreach ? WALL_X - 4 : foot - 1 - chance(i, 8) * 4;
      const z1 = (toBreach ? breach.z : lane) + spread;
      const color = this.ours;
      const dies = chance(i, 11) < turn.losses;
      const fate = 0.16 + chance(i, 12) * 0.66;
      const at = dies ? Math.min(t, fate) : t;
      const rush = clamp01((at - wait) / run);
      let x = mix(x0, x1, rush);
      let y = 0;
      let z = mix(z0, z1, rush);
      let gait = rush > 0 && rush < 1 ? 1 : 0;
      let strike = rush < 1 ? 0.15 : 0.9;
      let yaw = Math.PI / 2;
      const after = at - wait - run;
      if (after > 0) {
        if (toBreach && open) {
          const push = clamp01(after / 0.24);
          x = mix(x1, WALL_X + (won ? 6 + (i % 14) : (i % 5) * 0.7 - 1), push);
          z = mix(z1, breach.z + spread * 0.62, push);
          y = push > 0.05 && push < 0.95 ? 0.7 : 0.2;
          gait = push < 1 ? 0.8 : 0.1;
        } else if (!toBreach && i % 4 !== 3) {
          // One after another up the rungs.
          const climb = clamp01((after - (i % 12) * 0.022) / 0.17);
          if (climb > 0) {
            x = mix(foot, WALL_X - 1.4, climb);
            z = lane;
            y = climb * height;
            gait = climb < 1 ? 0.7 : 0;
            if (climb >= 1) {
              z = lane + spread * 0.9;
              x = WALL_X - 0.6 + (i % 3) * 0.5;
              y = height;
            }
          }
        }
        if (!won && at > 0.76) {
          // Thrown back: those still alive run for the lines.
          const flee = clamp01((at - 0.76) / 0.24);
          x = mix(x, x0 + 6, flee);
          z = mix(z, z0, flee);
          y *= Math.max(0, 1 - flee * 5);
          gait = 1;
          strike = 0;
          yaw = -Math.PI / 2;
        }
      }
      if (dies && t >= fate) {
        this.leaveBody(`storm${i}`, {
          model: 'infantry',
          x: y > 1 ? foot - 1.5 : x,
          y: 0.16,
          z,
          yaw: chance(i, 13) * 6.28,
          color,
        });
        continue;
      }
      this.put('infantry', x, y, z, yaw, color, {
        stride: this.clock * 11 + i,
        gait,
        strike,
        phase: this.clock * 7 + i * 1.7,
        shade: 0.9 + chance(i, 3) * 0.2,
      });
      if (i % 30 === 0) this.put('banner', x - 0.5, y, z, 0.5, color);
    }
    if (t > run && t < 0.8) {
      const { particles } = this.stage;
      if (Math.random() < dt * 22) {
        particles.sparks(
          WALL_X - 1,
          (Math.random() < 0.5 ? height : 0) + 1.5,
          Math.random() < 0.5
            ? breach.z + (Math.random() - 0.5) * 8
            : lanes[Math.floor(Math.random() * lanes.length)]!,
          5,
        );
      }
      if (Math.random() < dt * 8) {
        particles.dust(
          WALL_X - 5,
          0.2,
          breach.z + (Math.random() - 0.5) * 14,
          2,
          1.8,
          0.3,
        );
      }
      if (Math.random() < dt * 1.6) this.answer();
    }
  }

  private sortie(t: number, dt: number): void {
    const out = clamp01((t - 0.08) / 0.3);
    const back = clamp01((t - 0.72) / 0.28);
    for (let i = 0; i < 74; i += 1) {
      const mounted = i < 34;
      const late = chance(i, 21) * 0.18;
      const go = clamp01(out * 1.18 - late) * (1 - clamp01(back * 1.18 - late));
      const post = v(
        GUN_X + 4 + chance(i, 22) * 7,
        0,
        -6 + (chance(i, 23) - 0.5) * Math.max(16, this.guns.length * 6.6),
      );
      // Everyone squeezes through the gate before fanning out.
      const fan = clamp01((go - 0.18) / 0.82);
      const x = mix(WALL_X + 5, post.x, go);
      const z = mix((i % 3) - 1, post.z, fan * fan * (3 - 2 * fan));
      const dies = chance(i, 24) < 0.16;
      if (dies && t > 0.45 + chance(i, 25) * 0.2) {
        this.leaveBody(`sortie${i}`, {
          model: 'infantry',
          x: post.x,
          y: 0.16,
          z: post.z,
          yaw: i,
          color: this.theirs,
        });
        continue;
      }
      const moving = go > 0.01 && go < 0.99;
      this.put(
        mounted ? 'cavalry' : 'infantry',
        x,
        0,
        z,
        back > 0 ? Math.PI / 2 : -Math.PI / 2,
        this.theirs,
        {
          stride: this.clock * 11 + i,
          gait: moving ? 1 : 0.15,
          strike: moving ? 0.3 : 0.95,
          phase: this.clock * 7 + i,
        },
      );
    }
    if (t > 0.36 && t < 0.74 && Math.random() < dt * 24) {
      this.stage.particles.sparks(
        GUN_X + 4 + Math.random() * 6,
        1.4,
        -6 + (Math.random() - 0.5) * 34,
        5,
      );
      this.stage.particles.dust(
        GUN_X + 6,
        0.2,
        (Math.random() - 0.5) * 34,
        1,
        1.8,
        0.3,
      );
    }
  }

  private masons(): void {
    const { breach } = this.castle;
    for (let i = 0; i < 16; i += 1) {
      const high = i % 3 === 0;
      const z = breach.z + (i - 7.5) * 0.95;
      this.put(
        'townsfolk',
        WALL_X - 3 - (i % 2) * 1.2,
        high ? 3.1 : 0,
        z,
        Math.PI / 2,
        CLOTHES[i % CLOTHES.length]!,
        { strike: 0.9, phase: this.clock * 6 + i },
      );
    }
    for (const dz of [-5, 0, 5]) {
      this.put('ladder', WALL_X - 4.3, 0, breach.z + dz, Math.PI / 2, NEUTRAL, {
        fall: 0.24,
        scale: 0.8,
      });
    }
  }

  /** The victors hold the wall, the gate and the yard. */
  private occupation(): void {
    for (let i = 0; i < 40; i += 1) {
      const spot = this.rampartSpot(i);
      if (this.gap(spot.z)) continue;
      this.put('infantry', spot.x, spot.y, spot.z, -Math.PI / 2, this.ours, {
        strike: 0.75,
        phase: this.clock * 4 + i,
      });
      if (i % 6 === 0) {
        this.put('banner', spot.x, spot.y, spot.z + 0.7, 0.5, this.ours, {
          scale: 1.2,
        });
      }
    }
    this.column('guard', 24, 4, WALL_X - 6, 0, 1, this.ours);
    this.put('king', WALL_X - 24, 0, 0, Math.PI / 2, this.ours, {
      strike: 0.5,
      phase: this.clock * 2,
    });
    for (let i = 0; i < 140; i += 1) {
      const side = i % 2 ? 1 : -1;
      this.put(
        'infantry',
        WALL_X - 10 - Math.floor(i / 10) * 1.6,
        0,
        side * (5 + (Math.floor(i / 2) % 5) * 1.4),
        Math.PI / 2,
        this.ours,
        { strike: 0.7, phase: this.clock * 4 + i },
      );
    }
  }
}
