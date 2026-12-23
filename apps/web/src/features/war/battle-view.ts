import * as THREE from 'three';
import {
  FIELD_HEIGHT,
  FIELD_WIDTH,
  SHOT_SPEED,
  planBattleLine,
  unitRadius,
  type BattleFx,
  type BattleState,
  type BattleUnit,
  type SideId,
} from '@empire/domain';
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

/** Metres per field unit. */
const S = 0.3;
const HALF_W = (FIELD_WIDTH * S) / 2;
const HALF_H = (FIELD_HEIGHT * S) / 2;
/** Roughly how many figures stand for both armies together. */
const FIGURE_BUDGET = 3400;
const GUNS_SHOWN = 4;

export interface Point {
  x: number;
  y: number;
}

export interface BattleUi {
  selected: ReadonlySet<number>;
  hoverId: number | null;
  focusId: number | null;
  /** Rubber band while dragging, in canvas pixels. */
  band: { from: Point; to: Point } | null;
  /** Battle line being drawn with the right button, in field units. */
  line: { from: Point; to: Point } | null;
  showPlates: boolean;
}

interface Figure {
  x: number;
  z: number;
  yaw: number;
  stride: number;
  lag: number;
  shade: number;
  size: number;
}

interface Block {
  unit: BattleUnit;
  model: ModelName;
  color: THREE.Color;
  figures: Figure[];
  slots: { x: number; z: number; face: number; front: number }[];
  slotKey: string;
  menPerFigure: number;
  x: number;
  z: number;
  yaw: number;
  depth: number;
  /** Where a cannonball last struck this block, and when. */
  hit: { x: number; z: number; at: number } | null;
  /** Seconds since each gun of a battery fired. */
  recoil: number[];
}

interface Body {
  model: ModelName;
  color: THREE.Color;
  shade: number;
  size: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  fall: number;
  spin: number;
}

interface Ball {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  start: number;
  flight: number;
  targetId: number;
  bounce: boolean;
}

interface Arrow {
  x: number;
  z: number;
  tx: number;
  tz: number;
  start: number;
  flight: number;
  arc: number;
}

interface Scheduled {
  at: number;
  run: () => void;
}

export interface SubScene {
  title: string;
  shot: Shot;
}

const MODEL: Record<BattleUnit['type'], ModelName> = {
  INFANTRY: 'infantry',
  CAVALRY: 'cavalry',
  ARCHERS: 'archer',
  CANNON: 'gunner',
  KING: 'guard',
};

const toX = (x: number): number => (x - FIELD_WIDTH / 2) * S;
const toZ = (y: number): number => (y - FIELD_HEIGHT / 2) * S;
const wrap = (angle: number): number =>
  Math.atan2(Math.sin(angle), Math.cos(angle));

function ground(x: number, z: number): number {
  const beyond = Math.max(
    0,
    Math.abs(x) - HALF_W - 14,
    Math.abs(z) - HALF_H - 14,
  );
  return rolling(x, z) + Math.min(46, beyond * beyond * 0.0045);
}

/** Draws a running battle in 3D and turns mouse positions into field ones. */
export class BattleView {
  readonly stage: Stage;
  ui: BattleUi = {
    selected: new Set(),
    hoverId: null,
    focusId: null,
    band: null,
    line: null,
    showPlates: true,
  };
  /** What the picture-in-picture is showing; the page draws its caption. */
  subScene: SubScene | null = null;

  /** False once a slow computer has dropped the second camera. */
  get canInset(): boolean {
    return this.stage.quality > 0;
  }

  insetEnabled = true;
  /** Lets the director drive the main camera as well. */
  cinema = false;
  rider: number | null = null;
  heading = 0;
  tilt = 0;
  ride(unit: BattleUnit | null) {
    this.rider = unit?.id ?? null;
    if (unit) {
      this.heading = unit.side === 'A' ? Math.PI / 2 : -Math.PI / 2;
      this.tilt = 0;
    }
    this.cut = true;
  }

  private readonly rig: {
    x: number;
    z: number;
    distance: number;
    yaw: number;
    pitch: number;
  };
  private readonly crowds = new Map<ModelName, Crowd>();
  private readonly fallen = new Map<ModelName, Crowd>();
  private readonly blocks = new Map<number, Block>();
  private readonly bodies: Body[] = [];
  private readonly resting: Body[] = [];
  private readonly balls: Ball[] = [];
  private readonly arrows: Arrow[] = [];
  private readonly planned: Scheduled[] = [];
  private readonly ballMesh: THREE.InstancedMesh;
  private readonly arrowMesh: THREE.InstancedMesh;
  private readonly overlay: CanvasRenderingContext2D;
  private readonly random = seeded(4242);
  private readonly raycaster = new THREE.Raycaster();
  private clock = 0;
  private lastFx = 0;
  private direction: { until: number; make: () => SubScene | null } | null =
    null;
  private readonly recent: BattleFx[] = [];
  private restingDirty = false;
  private cut = true;
  private wasCinema = false;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly overlayCanvas: HTMLCanvasElement,
    private readonly state: BattleState,
    /** Called once a frame, before drawing, with real seconds. */
    private readonly advance: (dt: number) => number,
    viewpoint: SideId | null,
  ) {
    this.overlay = overlayCanvas.getContext('2d')!;
    this.stage = new Stage(canvas, (dt) => this.frame(dt));
    this.rig =
      viewpoint === 'B'
        ? { x: 150, z: 0, distance: 98, yaw: -Math.PI / 2, pitch: 0.42 }
        : viewpoint === 'A'
          ? { x: -150, z: 0, distance: 98, yaw: Math.PI / 2, pitch: 0.42 }
          : { x: 0, z: 10, distance: 215, yaw: Math.PI, pitch: 0.66 };
    // The hour is drawn from the battle's own seed: morning to late afternoon.
    this.stage.setTime(0.32 + ((state.rng >>> 8) % 1000) / 1000 / 2.6);
    this.buildField();

    const capacity: Partial<Record<ModelName, number>> = {
      infantry: 2900,
      archer: 1100,
      cavalry: 1000,
      gunner: 420,
      guard: 200,
      king: 12,
      banner: 220,
      cannon: 120,
    };
    for (const [name, count] of Object.entries(capacity)) {
      this.crowds.set(
        name as ModelName,
        this.stage.crowd(name as ModelName, count, {
          doubleSided: name === 'banner',
          shiny: name === 'cannon' || name === 'king' || name === 'guard',
        }),
      );
    }
    for (const name of [
      'infantry',
      'archer',
      'cavalry',
      'gunner',
      'guard',
    ] as const) {
      this.fallen.set(
        name,
        this.stage.crowd(name, name === 'infantry' ? 700 : 260, {
          shadow: false,
        }),
      );
    }
    this.ballMesh = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.2, 1),
      new THREE.MeshLambertMaterial({ color: 0x17171b }),
      160,
    );
    this.arrowMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.035, 0.035, 0.95),
      new THREE.MeshLambertMaterial({ color: 0xd9cba4 }),
      900,
    );
    for (const mesh of [this.ballMesh, this.arrowMesh]) {
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.stage.scene.add(mesh);
    }
    this.muster();
    this.stage.start();
  }

  dispose(): void {
    this.stage.dispose();
  }

  // ----------------------------------------------------------------- set-up

  private buildField(): void {
    const { stage } = this;
    const trampled = new THREE.Color(0x857650);
    stage.scene.add(
      makeTerrain({
        width: 900,
        depth: 720,
        height: ground,
        segments: 190,
        paint: (x, z) => {
          // A cart road wanders across the field.
          const road = Math.abs(z - Math.sin(x * 0.018) * 22 - 14);
          if (road < 2.6) return new THREE.Color(0x9a8558);
          // Worn, dry patches where the armies will meet.
          const worn =
            Math.sin(x * 0.09 + 2) * Math.cos(z * 0.075) +
            Math.sin(x * 0.21 - z * 0.17) * 0.4;
          return worn > 0.82 && Math.abs(x) < HALF_W && Math.abs(z) < HALF_H
            ? trampled.clone()
            : null;
        },
      }),
    );
    const outside = (random: () => number): { x: number; z: number } | null => {
      const x = (random() - 0.5) * 760;
      const z = (random() - 0.5) * 600;
      const clear = Math.abs(x) < HALF_W + 12 && Math.abs(z) < HALF_H + 10;
      return clear ? null : { x, z };
    };
    plantForest(stage, 1300, 3, ground, outside);
    scatter(
      stage.crowd('grass', 9000, { shadow: false }),
      9000,
      5,
      ground,
      (random) => ({
        x: (random() - 0.5) * (HALF_W * 2 + 60),
        z: (random() - 0.5) * (HALF_H * 2 + 50),
      }),
      [0.55, 1.05],
      0xb9c78a,
    );
    const anywhere = (random: () => number): { x: number; z: number } => ({
      x: (random() - 0.5) * (HALF_W * 2 + 120),
      z: (random() - 0.5) * (HALF_H * 2 + 90),
    });
    scatter(stage.crowd('bush', 150), 150, 31, ground, anywhere, [0.5, 1.3]);
    scatter(stage.crowd('rock', 170), 170, 47, ground, anywhere, [0.4, 1.4]);
    // Each army has a camp behind it.
    const tents = stage.crowd('tent', 44, { doubleSided: true });
    tents.begin();
    for (const side of ['A', 'B'] as const) {
      const dir = side === 'A' ? -1 : 1;
      const color = new THREE.Color(
        this.state.forces[side][0]?.color ?? '#999',
      );
      for (let i = 0; i < 22; i += 1) {
        const x = dir * (HALF_W + 20 + (i % 3) * 11 + this.random() * 4);
        const z = (Math.floor(i / 3) - 3.5) * 13 + this.random() * 5;
        tents.add(
          x,
          ground(x, z) - 0.1,
          z,
          -dir * (Math.PI / 2),
          1.15,
          0,
          0,
          0,
          i,
          color,
        );
      }
    }
    tents.end();
  }

  private muster(): void {
    const men = this.state.units
      .filter((unit) => unit.type !== 'CANNON' && unit.type !== 'KING')
      .reduce((sum, unit) => sum + unit.count, 0);
    const perFigure = Math.max(12, men / FIGURE_BUDGET);
    for (const unit of this.state.units) {
      const force = this.state.forces[unit.side][unit.forceIndex];
      const color = new THREE.Color(force?.color ?? '#999999');
      const guns = Math.min(GUNS_SHOWN, Math.max(1, Math.round(unit.count)));
      const count =
        unit.type === 'CANNON'
          ? guns * 4
          : unit.type === 'KING'
            ? 18
            : Math.max(
                4,
                Math.round(
                  unit.count /
                    (perFigure * (unit.type === 'CAVALRY' ? 1.9 : 1)),
                ),
              );
      const x = toX(unit.x);
      const z = toZ(unit.y);
      const yaw = Math.PI / 2 - unit.heading;
      const block: Block = {
        unit,
        model: MODEL[unit.type],
        color,
        figures: [],
        slots: [],
        slotKey: '',
        menPerFigure: unit.maxCount / count,
        x,
        z,
        yaw,
        depth: 0,
        hit: null,
        recoil: Array.from({ length: guns }, () => 99),
      };
      for (let i = 0; i < count; i += 1) {
        block.figures.push({
          x,
          z,
          yaw,
          stride: this.random() * 6.28,
          lag: 0.75 + this.random() * 0.5,
          shade: 0.82 + this.random() * 0.34,
          size: 0.95 + this.random() * 0.12,
        });
      }
      this.arrange(block);
      block.figures.forEach((figure, index) => {
        const slot = block.slots[index]!;
        figure.x = x + slot.x * Math.cos(yaw) + slot.z * Math.sin(yaw);
        figure.z = z - slot.x * Math.sin(yaw) + slot.z * Math.cos(yaw);
      });
      this.blocks.set(unit.id, block);
    }
  }

  /** Works out where each man stands within his block. */
  private arrange(block: Block): void {
    const { unit, figures } = block;
    const ridden = unit.id === this.rider;
    const key = `${figures.length}|${unit.formation}|${ridden}`;
    if (key === block.slotKey) return;
    block.slotKey = key;
    const n = figures.length;
    const slots: Block['slots'] = [];
    if (unit.type === 'CANNON') {
      const guns = block.recoil.length;
      for (let i = 0; i < n; i += 1) {
        const gun = i % guns;
        const role = Math.floor(i / guns);
        const across = (gun - (guns - 1) / 2) * 5.2;
        const spots = [
          { x: 1.25, z: 1.9 },
          { x: -1.25, z: -0.6 },
          { x: 1.35, z: -2.4 },
          { x: -0.9, z: -3.8 },
        ];
        const spot = spots[role % 4]!;
        slots.push({
          x: across + spot.x,
          z: spot.z,
          face: role === 0 ? Math.PI : 0,
          front: role,
        });
      }
      block.depth = 5;
    } else if (unit.type === 'KING') {
      // Six of the guard ride point; the rest ring the king. Seen through
      // his own eyes, they form two files beside and behind him instead, so
      // that nobody stands between the king and the battle.
      for (let i = 0; i < n; i += 1) {
        if (ridden) {
          const file = i % 2 === 0 ? -1 : 1;
          const rank = Math.floor(i / 2);
          slots.push({
            x: file * (3.6 + (rank % 2) * 1.9),
            z: 0.6 - Math.floor(rank / 2) * 2.4,
            face: 0,
            front: rank === 0 ? 0 : 1,
          });
        } else if (i < 6)
          slots.push({ x: (i - 2.5) * 1.7, z: 6.4, face: 0, front: 0 });
        else {
          const angle = ((i - 6) / Math.max(1, n - 6)) * Math.PI * 2;
          slots.push({
            x: Math.sin(angle) * 4.6,
            z: Math.cos(angle) * 3.4,
            face: angle,
            front: 1,
          });
        }
      }
      block.depth = 9;
    } else if (unit.formation === 'SQUARE') {
      let left = n;
      for (let ring = 0; left > 0; ring += 1) {
        const side = Math.max(2.2, Math.sqrt(n) * 0.95 - ring * 1.7);
        const room = Math.max(4, Math.floor((side * 8) / 1.5));
        const here = Math.min(left, room);
        for (let i = 0; i < here; i += 1) {
          const at = (i / here) * 4;
          const edge = Math.floor(at);
          const along = (at - edge) * 2 - 1;
          const [x, z] = [
            [along * side, side],
            [side, -along * side],
            [-along * side, -side],
            [-side, along * side],
          ][edge]!;
          slots.push({ x: x!, z: z!, face: (edge * Math.PI) / 2, front: ring });
        }
        left -= here;
      }
      block.depth = Math.sqrt(n) * 1.9;
    } else if (unit.formation === 'WEDGE') {
      let row = 0;
      for (let placed = 0; placed < n; row += 1) {
        const width = Math.min(n - placed, row * 2 + 1);
        for (let i = 0; i < width; i += 1) {
          slots.push({
            x: (i - (width - 1) / 2) * 2,
            z: -row * 2.7,
            face: 0,
            front: row,
          });
        }
        placed += width;
      }
      const shift = (row * 2.7) / 2;
      for (const slot of slots) slot.z += shift;
      block.depth = row * 2.7;
    } else {
      const horse = unit.type === 'CAVALRY';
      const loose = unit.formation === 'LOOSE' ? 1.5 : 1;
      const across = (horse ? 1.9 : 1.35) * loose;
      const deep = (horse ? 3.3 : 1.65) * loose;
      const columns = Math.max(
        2,
        Math.ceil(Math.sqrt(n * (horse ? 2.8 : 2.4))),
      );
      const rows = Math.ceil(n / columns);
      for (let i = 0; i < n; i += 1) {
        const row = Math.floor(i / columns);
        const width = row === rows - 1 ? n - row * columns : columns;
        slots.push({
          x:
            ((i % columns) - (width - 1) / 2) * across +
            ((row % 2) - 0.5) * 0.3,
          z: ((rows - 1) / 2 - row) * deep,
          face: 0,
          front: row,
        });
      }
      block.depth = rows * deep;
    }
    block.slots = slots;
  }

  // ------------------------------------------------------------ every frame

  private frame(dt: number): void {
    const passed = this.advance(dt);
    this.clock += passed;
    this.readEvents();
    for (let i = this.planned.length - 1; i >= 0; i -= 1) {
      if (this.planned[i]!.at <= this.clock) {
        const [due] = this.planned.splice(i, 1);
        due!.run();
      }
    }
    for (const crowd of this.crowds.values()) crowd.begin();
    for (const block of this.blocks.values()) this.moveBlock(block, passed);
    this.moveBodies(passed);
    this.moveShots(passed);
    for (const crowd of this.crowds.values()) crowd.end();
    this.stage.particles.update(passed);
    this.moveCamera(dt);
    this.drawOverlay();
  }

  private readEvents(): void {
    for (const fx of this.state.fx) {
      if (fx.id <= this.lastFx) continue;
      this.lastFx = fx.id;
      if (fx.kind === 'shot' || fx.kind === 'canister') this.fire(fx);
      else if (fx.kind === 'arrow') this.volley(fx);
      else if (fx.kind === 'clash') {
        const x = toX(fx.x) + (this.random() - 0.5) * 12;
        const z = toZ(fx.y) + (this.random() - 0.5) * 12;
        const y = ground(x, z);
        this.stage.particles.sparks(x, y + 1.5, z, 5);
        this.stage.particles.dust(x, y, z, 1, 2.6, 0.22);
      }
      if (fx.kind !== 'arrow') {
        this.recent.push(fx);
        if (this.recent.length > 40) this.recent.shift();
      }
    }
  }

  /** A battery fires gun after gun, not all at once. */
  private fire(fx: BattleFx): void {
    const block = this.blocks.get(fx.unitId);
    if (!block) return;
    const canister = fx.kind === 'canister';
    const flight = canister
      ? 0.15
      : Math.hypot(fx.x2 - fx.x, fx.y2 - fx.y) / SHOT_SPEED;
    block.recoil.forEach((_, gun) => {
      this.planned.push({
        at: this.clock + gun * 0.16 + this.random() * 0.07,
        run: () => {
          const muzzle = this.gunPlace(block, gun, 1.95);
          const aimX = toX(fx.x2) + (this.random() - 0.5) * 9;
          const aimZ = toZ(fx.y2) + (this.random() - 0.5) * 9;
          const length = Math.hypot(aimX - muzzle.x, aimZ - muzzle.z) || 1;
          const dx = (aimX - muzzle.x) / length;
          const dz = (aimZ - muzzle.z) / length;
          block.recoil[gun] = 0;
          this.stage.particles.muzzle(muzzle.x, muzzle.y, muzzle.z, dx, dz);
          this.stage.particles.dust(
            muzzle.x,
            ground(muzzle.x, muzzle.z),
            muzzle.z,
            2,
            1.8,
            0.3,
          );
          this.stage.flash(muzzle.x + dx, muzzle.y + 0.6, muzzle.z + dz);
          const near = this.stage.camera.position.distanceTo(
            new THREE.Vector3(muzzle.x, muzzle.y, muzzle.z),
          );
          this.stage.jolt(Math.min(0.55, 16 / Math.max(14, near)));
          if (canister) {
            for (let i = 0; i < 9; i += 1) {
              const reach = length * (0.8 + this.random() * 0.4);
              const x = muzzle.x + dx * reach + (this.random() - 0.5) * 11;
              const z = muzzle.z + dz * reach + (this.random() - 0.5) * 11;
              this.planned.push({
                at: this.clock + 0.12 + this.random() * 0.1,
                run: () => {
                  this.stage.particles.dust(x, ground(x, z), z, 1, 1.1, 0.5);
                  this.strike(fx.targetId, x, z);
                },
              });
            }
          } else if (this.balls.length < 150) {
            this.balls.push({
              ...muzzle,
              tx: aimX,
              tz: aimZ,
              start: this.clock,
              flight: Math.max(0.12, flight),
              targetId: fx.targetId,
              bounce: false,
            });
          }
        },
      });
    });
  }

  private strike(targetId: number, x: number, z: number): void {
    const target = this.blocks.get(targetId);
    if (target) target.hit = { x, z, at: this.clock };
  }

  private gunPlace(
    block: Block,
    gun: number,
    forward: number,
  ): { x: number; y: number; z: number } {
    const across = (gun - (block.recoil.length - 1) / 2) * 5.2;
    const s = Math.sin(block.yaw);
    const c = Math.cos(block.yaw);
    const x = block.x + across * c + forward * s;
    const z = block.z - across * s + forward * c;
    return { x, y: ground(x, z) + 1.15, z };
  }

  private volley(fx: BattleFx): void {
    const block = this.blocks.get(fx.unitId);
    if (!block) return;
    const count = Math.min(14, 4 + Math.floor(block.figures.length / 3));
    for (let i = 0; i < count && this.arrows.length < 880; i += 1) {
      const from =
        block.figures[Math.floor(this.random() * block.figures.length)];
      if (!from) continue;
      const tx = toX(fx.x2) + (this.random() - 0.5) * 14;
      const tz = toZ(fx.y2) + (this.random() - 0.5) * 14;
      const length = Math.hypot(tx - from.x, tz - from.z);
      this.arrows.push({
        x: from.x,
        z: from.z,
        tx,
        tz,
        start: this.clock + this.random() * 0.45,
        flight: 0.55 + length / 62,
        arc: 2.5 + length * 0.16,
      });
    }
  }

  private moveBlock(block: Block, dt: number): void {
    const { unit, figures } = block;
    if (unit.state === 'GONE' && figures.length === 0) return;
    const k = 1 - Math.exp(-dt * 9);
    block.x += (toX(unit.x) - block.x) * k;
    block.z += (toZ(unit.y) - block.z) * k;
    block.yaw +=
      wrap(Math.PI / 2 - unit.heading - block.yaw) * (1 - Math.exp(-dt * 5));

    const crew = unit.type === 'CANNON';
    const alive =
      unit.state === 'GONE' && unit.goneReason === 'DEAD'
        ? 0
        : crew
          ? Math.ceil(
              (unit.count / unit.maxCount) * block.recoil.length - 0.05,
            ) * 4
          : Math.ceil(unit.count / block.menPerFigure - 0.3);
    if (unit.state === 'GONE' && unit.goneReason === 'FLED') {
      figures.length = 0;
      return;
    }
    while (figures.length > Math.max(0, alive)) this.kill(block);
    this.arrange(block);

    const s = Math.sin(block.yaw);
    const c = Math.cos(block.yaw);
    const routing = unit.state === 'ROUTING';
    const foe =
      unit.engagedWith !== null && !routing
        ? this.blocks.get(unit.engagedWith)
        : undefined;
    // The sim keeps blocks apart as circles; fighting men close that gap.
    let pushX = 0;
    let pushZ = 0;
    if (foe) {
      const dx = foe.x - block.x;
      const dz = foe.z - block.z;
      const length = Math.hypot(dx, dz) || 1;
      const gap = Math.max(0, length - block.depth / 2 - foe.depth / 2) / 2;
      pushX = (dx / length) * gap;
      pushZ = (dz / length) * gap;
    }
    const crowd = this.crowds.get(block.model)!;
    const cavalry = unit.type === 'CAVALRY';
    const top = (cavalry ? 15 : 6.5) * (routing ? 1.3 : 1);
    const reloading = crew && unit.cooldown > 0.8;
    figures.forEach((figure, index) => {
      const slot = block.slots[index]!;
      let tx = block.x + slot.x * c + slot.z * s;
      let tz = block.z - slot.x * s + slot.z * c;
      const engaged = foe !== undefined && slot.front < 3;
      if (foe) {
        const eager = slot.front === 0 ? 1.12 : slot.front === 1 ? 1 : 0.86;
        const wave = Math.sin(this.clock * 1.6 + index * 1.7) * 0.5;
        tx += pushX * eager + (pushX ? wave * c : 0);
        tz += pushZ * eager - (pushZ ? wave * s : 0);
      }
      if (routing) {
        tx += Math.sin(index * 12.9) * 7;
        tz += Math.cos(index * 7.7) * 9;
      }
      const dx = tx - figure.x;
      const dz = tz - figure.z;
      const distance = Math.hypot(dx, dz);
      let speed = 0;
      if (dt > 0 && distance > 0.04) {
        speed = Math.min(
          distance / dt,
          Math.min(top, 1.2 + distance * 2.6) * figure.lag,
        );
        figure.x += (dx / distance) * speed * dt;
        figure.z += (dz / distance) * speed * dt;
      }
      const moving = speed > 0.5;
      const facing =
        foe && engaged
          ? Math.atan2(foe.x - block.x, foe.z - block.z)
          : moving && (distance > 1.1 || routing)
            ? Math.atan2(dx, dz)
            : block.yaw + slot.face;
      figure.yaw += wrap(facing - figure.yaw) * (1 - Math.exp(-dt * 7));
      figure.stride +=
        dt * Math.min(cavalry ? 11 : 10, speed * (cavalry ? 1.05 : 2.5));
      const gait = Math.min(1, speed / (cavalry ? 5 : 2.4));
      const strike = engaged
        ? slot.front === 0
          ? 1
          : 0.6
        : unit.type === 'ARCHERS' && unit.lastShot > this.state.time - 1.2
          ? 0.8
          : reloading && slot.front !== 2
            ? 0.75
            : cavalry && unit.charge > 0
              ? 0.5
              : 0.06;
      // While they change places, or when he looks round, guards right in
      // front of the king's eyes are left out of the picture.
      if (unit.id === this.rider) {
        const ax = figure.x - block.x;
        const az = figure.z - block.z;
        const side = Math.abs(wrap(Math.atan2(ax, az) - this.heading));
        if (side < 0.85 && Math.hypot(ax, az) < 14) return;
      }
      crowd.add(
        figure.x,
        ground(figure.x, figure.z),
        figure.z,
        figure.yaw,
        figure.size,
        figure.stride,
        gait,
        strike,
        this.clock * (engaged ? 6.5 : 3.2) * figure.lag + index,
        block.color,
        figure.shade,
        routing ? 0.16 : 0,
      );
    });
    if (
      cavalry &&
      dt > 0 &&
      unit.state === 'ACTIVE' &&
      this.random() < dt * 5
    ) {
      const lead = figures[Math.floor(this.random() * figures.length)];
      if (
        lead &&
        Math.hypot(toX(unit.x) - block.x, toZ(unit.y) - block.z) > 0.25
      ) {
        this.stage.particles.dust(
          lead.x,
          ground(lead.x, lead.z),
          lead.z,
          1,
          2.6,
          0.3,
        );
      }
    }

    if (figures.length === 0) return;
    if (crew) {
      const guns = this.crowds.get('cannon')!;
      const standing = Math.ceil(figures.length / 4);
      for (let gun = 0; gun < standing; gun += 1) {
        const since = (block.recoil[gun] = block.recoil[gun]! + dt);
        // Leaps back, then the crew heaves it forward again.
        const kick =
          since < 0.09 ? since / 0.09 : Math.exp(-(since - 0.09) * 0.9);
        const at = this.gunPlace(block, gun, -kick * 1.7);
        const hop = since < 0.3 ? Math.sin((since / 0.3) * Math.PI) * 0.16 : 0;
        guns.add(
          at.x,
          at.y - 1.15 + hop,
          at.z,
          block.yaw,
          1.12,
          0,
          0,
          0,
          0,
          block.color,
          1,
          -hop * 0.35,
        );
      }
    }
    if (unit.type === 'KING' && unit.id !== this.rider) {
      const mount = this.crowds.get('king')!;
      const gait = Math.min(
        1,
        Math.hypot(toX(unit.x) - block.x, toZ(unit.y) - block.z) * 4,
      );
      mount.add(
        block.x,
        ground(block.x, block.z),
        block.z,
        block.yaw,
        1.18,
        this.clock * 7,
        gait,
        foe ? 1 : 0.12,
        this.clock * 4,
        block.color,
      );
    }
    const lead = figures[0]!;
    // The king's own standard would hang right across his view.
    if (unit.id === this.rider) return;
    this.crowds
      .get('banner')!
      .add(
        lead.x - s * 0.7,
        ground(lead.x, lead.z),
        lead.z - c * 0.7,
        block.yaw + 0.5,
        unit.type === 'KING' ? 1.5 : 1.05,
        0,
        0,
        0,
        unit.id,
        block.color,
        1.1,
        routing ? 0.5 : 0,
      );
  }

  private kill(block: Block): void {
    const { figures } = block;
    const struck =
      block.hit && this.clock - block.hit.at < 0.6 ? block.hit : null;
    let index = 0;
    if (struck) {
      let best = Infinity;
      figures.forEach((figure, at) => {
        const d = Math.hypot(figure.x - struck.x, figure.z - struck.z);
        if (d < best) {
          best = d;
          index = at;
        }
      });
    } else {
      // Men in the front ranks fall first.
      index = Math.floor(this.random() ** 2.2 * figures.length);
    }
    const figure = figures[index]!;
    const last = figures.pop()!;
    if (index < figures.length) figures[index] = last;
    const away = struck
      ? Math.atan2(figure.x - struck.x, figure.z - struck.z)
      : this.random() * 6.28;
    const force = struck ? 3.5 + this.random() * 5 : 0.7;
    this.bodies.push({
      model: block.model,
      color: block.color,
      shade: figure.shade * 0.72,
      size: figure.size,
      x: figure.x,
      y: ground(figure.x, figure.z),
      z: figure.z,
      vx: Math.sin(away) * force,
      vy: struck ? 4 + this.random() * 6 : 0.4,
      vz: Math.cos(away) * force,
      yaw: figure.yaw,
      fall: 0,
      spin:
        (this.random() > 0.35 ? -1 : 1) *
        (struck ? 7 : 3.4 + this.random() * 2),
    });
  }

  private moveBodies(dt: number): void {
    for (let i = this.bodies.length - 1; i >= 0; i -= 1) {
      const body = this.bodies[i]!;
      body.vy -= 15 * dt;
      body.x += body.vx * dt;
      body.y += body.vy * dt;
      body.z += body.vz * dt;
      body.fall += body.spin * dt;
      const floor = ground(body.x, body.z);
      const landed = body.y <= floor && body.vy < 0;
      const flat = Math.abs(body.fall) >= Math.PI / 2;
      if (landed) {
        body.y = floor;
        body.vx *= 0.4;
        body.vz *= 0.4;
        body.vy = 0;
      }
      if (landed && flat) {
        body.fall = (Math.sign(body.fall) * Math.PI) / 2;
        body.y = floor + 0.16;
        this.bodies.splice(i, 1);
        this.resting.push(body);
        if (this.resting.length > 900) this.resting.shift();
        this.restingDirty = true;
        continue;
      }
      this.crowds
        .get(body.model)!
        .add(
          body.x,
          body.y,
          body.z,
          body.yaw,
          body.size,
          0,
          0,
          0,
          0,
          body.color,
          body.shade,
          body.fall,
        );
    }
    if (!this.restingDirty) return;
    this.restingDirty = false;
    for (const crowd of this.fallen.values()) crowd.begin();
    for (const body of this.resting) {
      this.fallen
        .get(body.model)!
        .add(
          body.x,
          body.y,
          body.z,
          body.yaw,
          body.size,
          1,
          0.5,
          0,
          0,
          body.color,
          body.shade,
          body.fall,
        );
    }
    for (const crowd of this.fallen.values()) crowd.end();
  }

  private moveShots(dt: number): void {
    const matrix = new THREE.Matrix4();
    let shown = 0;
    for (let i = this.balls.length - 1; i >= 0; i -= 1) {
      const ball = this.balls[i]!;
      const t = (this.clock - ball.start) / ball.flight;
      const length = Math.hypot(ball.tx - ball.x, ball.tz - ball.z);
      if (t >= 1) {
        this.balls.splice(i, 1);
        const y = ground(ball.tx, ball.tz);
        this.stage.particles.earth(ball.tx, y, ball.tz, ball.bounce ? 0.55 : 1);
        this.strike(ball.targetId, ball.tx, ball.tz);
        if (!ball.bounce) {
          // Round shot skips on through the ranks behind.
          const on = 9 + this.random() * 13;
          this.balls.push({
            ...ball,
            x: ball.tx,
            y: y + 0.3,
            z: ball.tz,
            tx: ball.tx + ((ball.tx - ball.x) / length) * on,
            tz: ball.tz + ((ball.tz - ball.z) / length) * on,
            start: this.clock,
            flight: 0.38,
            bounce: true,
          });
        }
        continue;
      }
      const x = ball.x + (ball.tx - ball.x) * t;
      const z = ball.z + (ball.tz - ball.z) * t;
      const arc = ball.bounce ? 2.2 : 1.5 + length * 0.055;
      const y =
        ball.y +
        (ground(ball.tx, ball.tz) - ball.y) * t +
        Math.sin(t * Math.PI) * arc;
      matrix.makeTranslation(x, y, z);
      this.ballMesh.setMatrixAt(shown, matrix);
      shown += 1;
      if (dt > 0) {
        this.stage.particles.emit({
          x,
          y,
          z,
          life: 0.5,
          from: 0.3,
          to: 0.9,
          alpha: 0.28,
          r: 0.85,
          g: 0.85,
          b: 0.85,
        });
      }
    }
    this.ballMesh.count = shown;
    this.ballMesh.instanceMatrix.needsUpdate = true;

    const from = new THREE.Vector3();
    const next = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    let flying = 0;
    for (let i = this.arrows.length - 1; i >= 0; i -= 1) {
      const arrow = this.arrows[i]!;
      const raw = (this.clock - arrow.start) / arrow.flight;
      if (raw < 0) continue;
      if (this.clock - arrow.start > arrow.flight + 7) {
        this.arrows.splice(i, 1);
        continue;
      }
      const at = (t: number, out: THREE.Vector3): THREE.Vector3 => {
        const x = arrow.x + (arrow.tx - arrow.x) * t;
        const z = arrow.z + (arrow.tz - arrow.z) * t;
        return out.set(
          x,
          ground(x, z) + 1.5 * (1 - t) + Math.sin(t * Math.PI) * arrow.arc,
          z,
        );
      };
      const t = Math.min(1, raw);
      at(t, from);
      at(t - 0.03, next);
      // lookAt points -Z at the target; an arrow has no front to get wrong.
      matrix.lookAt(from, next, up).setPosition(from);
      this.arrowMesh.setMatrixAt(flying, matrix);
      flying += 1;
    }
    this.arrowMesh.count = flying;
    this.arrowMesh.instanceMatrix.needsUpdate = true;
  }

  // ----------------------------------------------------------------- camera

  private rigShot(): Shot {
    const { x, z, distance, yaw, pitch } = this.rig;
    const at = new THREE.Vector3(x, ground(x, z) + 1, z);
    const flat = Math.cos(pitch) * distance;
    const from = new THREE.Vector3(
      x - Math.sin(yaw) * flat,
      at.y + Math.sin(pitch) * distance,
      z - Math.cos(yaw) * flat,
    );
    from.y = Math.max(from.y, ground(from.x, from.z) + 1.7);
    return { from, at };
  }

  private moveCamera(dt: number): void {
    const rider = this.rider === null ? null : this.blocks.get(this.rider);
    if (rider && rider.unit.state === 'ACTIVE') {
      const x = rider.x,
        z = rider.z;
      const from = new THREE.Vector3(x, ground(x, z) + 3.05, z);
      const at = from
        .clone()
        .add(
          new THREE.Vector3(
            Math.sin(this.heading),
            Math.tan(this.tilt),
            Math.cos(this.heading),
          ).multiplyScalar(12),
        );
      this.stage.aim({ from, at }, dt, 0);
      this.stage.inset = null;
      this.stage.focusShadows(from, 55);
      return;
    }
    this.direct();
    if (this.cinema !== this.wasCinema) {
      this.wasCinema = this.cinema;
      this.cut = true;
    }
    if (this.cinema && this.subScene) {
      this.stage.aim(this.subScene.shot, dt, this.cut ? 0 : 3.2);
      this.stage.inset = null;
    } else {
      this.stage.aim(this.rigShot(), dt, this.cut ? 0 : 7.5);
    }
    this.cut = false;
    const radius = THREE.MathUtils.clamp(
      this.stage.camera.position.y * 1.55 + 26,
      34,
      190,
    );
    const at =
      this.cinema && this.subScene
        ? this.subScene.shot.at
        : new THREE.Vector3(this.rig.x, 0, this.rig.z);
    this.stage.focusShadows(at, radius);
  }

  /** Chooses what the picture-in-picture shows, a few seconds at a time. */
  private direct(): void {
    if (!this.insetEnabled && !this.cinema) {
      this.subScene = null;
      this.stage.inset = null;
      return;
    }
    if (!this.direction || this.clock > this.direction.until) {
      this.direction = this.chooseScene();
      if (this.cinema) this.cut = true;
    }
    this.subScene = this.direction?.make() ?? null;
    if (!this.subScene) this.direction = null;
  }

  private chooseScene(): { until: number; make: () => SubScene | null } | null {
    const fresh = this.recent.filter((fx) => fx.born > this.state.time - 5);
    const options: { until: number; make: () => SubScene | null }[] = [];
    const behind = (
      block: Block,
      back: number,
      up: number,
      side: number,
      ahead: number,
    ): Shot => {
      const s = Math.sin(block.yaw);
      const c = Math.cos(block.yaw);
      const from = new THREE.Vector3(
        block.x - s * back + c * side,
        0,
        block.z - c * back - s * side,
      );
      from.y = ground(from.x, from.z) + up;
      const at = new THREE.Vector3(block.x + s * ahead, 0, block.z + c * ahead);
      at.y = ground(at.x, at.z) + 1.2;
      return { from, at, fov: 46 };
    };
    const live = (id: number): Block | null => {
      const block = this.blocks.get(id);
      return block && block.unit.state !== 'GONE' && block.figures.length > 0
        ? block
        : null;
    };
    const guns = [...this.blocks.values()].filter(
      (block) =>
        block.unit.type === 'CANNON' &&
        block.unit.state === 'ACTIVE' &&
        block.unit.ammo > 0 &&
        fresh.some((fx) => fx.unitId === block.unit.id),
    );
    if (guns.length > 0) {
      const id = guns[Math.floor(this.random() * guns.length)]!.unit.id;
      const side = this.random() > 0.5 ? 1 : -1;
      const close = this.random() > 0.4;
      options.push({
        until: this.clock + 7,
        make: () => {
          const block = live(id);
          if (!block) return null;
          return {
            title: 'The guns',
            shot: close
              ? behind(block, 5.5, 2.3, side * 6.5, 7)
              : behind(block, -11, 1.6, side * 5, -2),
          };
        },
      });
    }
    const charge = fresh.filter((fx) => fx.kind === 'charge').pop();
    if (charge) {
      options.push({
        until: this.clock + 6,
        make: () => {
          const block = live(charge.unitId);
          return block
            ? { title: 'Cavalry charge', shot: behind(block, 13, 3.6, 4, 16) }
            : null;
        },
      });
    }
    const clash = fresh.filter((fx) => fx.kind === 'clash').pop();
    if (clash) {
      const start = this.clock;
      options.push({
        until: this.clock + 6,
        make: () => {
          const x = toX(clash.x);
          const z = toZ(clash.y);
          const angle = clash.id + (this.clock - start) * 0.14;
          const from = new THREE.Vector3(
            x + Math.sin(angle) * 13,
            0,
            z + Math.cos(angle) * 13,
          );
          from.y = ground(from.x, from.z) + 3;
          return {
            title: 'The thick of the fight',
            shot: {
              from,
              at: new THREE.Vector3(x, ground(x, z) + 1.2, z),
              fov: 44,
            },
          };
        },
      });
    }
    const kings = [...this.blocks.values()].filter(
      (block) => block.unit.type === 'KING' && block.unit.state === 'ACTIVE',
    );
    if (kings.length > 0 && (options.length === 0 || this.random() < 0.3)) {
      const id = kings[Math.floor(this.random() * kings.length)]!.unit.id;
      const start = this.clock;
      const name =
        this.state.forces[kings.find((k) => k.unit.id === id)!.unit.side][
          this.blocks.get(id)!.unit.forceIndex
        ]?.name;
      options.push({
        until: this.clock + 6,
        make: () => {
          const block = live(id);
          if (!block) return null;
          const angle = block.yaw + 0.7 + (this.clock - start) * 0.1;
          const from = new THREE.Vector3(
            block.x + Math.sin(angle) * 11,
            0,
            block.z + Math.cos(angle) * 11,
          );
          from.y = ground(from.x, from.z) + 2.6;
          return {
            title: `The king of ${name ?? 'the realm'}`,
            shot: {
              from,
              at: new THREE.Vector3(
                block.x,
                ground(block.x, block.z) + 2.3,
                block.z,
              ),
              fov: 36,
            },
          };
        },
      });
    }
    return options[Math.floor(this.random() * options.length)] ?? null;
  }

  /** Moves the player's camera to whatever the inset is showing. */
  jumpToSubScene(): void {
    const at = this.subScene?.shot.at;
    if (at)
      this.lookAt(
        { x: at.x / S + FIELD_WIDTH / 2, y: at.z / S + FIELD_HEIGHT / 2 },
        38,
      );
  }

  lookAt(point: Point, distance?: number): void {
    this.rig.x = THREE.MathUtils.clamp(toX(point.x), -HALF_W, HALF_W);
    this.rig.z = THREE.MathUtils.clamp(toZ(point.y), -HALF_H, HALF_H);
    if (distance) this.rig.distance = distance;
  }

  /** Slides the camera over the ground, in screen directions (-1 to 1). */
  pan(right: number, forward: number, dt: number): void {
    const speed = (26 + this.rig.distance * 1.05) * dt;
    const s = Math.sin(this.rig.yaw);
    const c = Math.cos(this.rig.yaw);
    this.rig.x = THREE.MathUtils.clamp(
      this.rig.x + (forward * s - right * c) * speed,
      -HALF_W - 20,
      HALF_W + 20,
    );
    this.rig.z = THREE.MathUtils.clamp(
      this.rig.z + (forward * c + right * s) * speed,
      -HALF_H - 20,
      HALF_H + 20,
    );
  }

  turn(yaw: number, pitch: number): void {
    if (this.rider !== null) {
      this.heading += yaw;
      this.tilt = THREE.MathUtils.clamp(this.tilt - pitch, -0.7, 0.7);
      return;
    }
    this.rig.yaw += yaw;
    this.rig.pitch = THREE.MathUtils.clamp(this.rig.pitch + pitch, 0.14, 1.35);
  }

  zoom(factor: number): void {
    this.rig.distance = THREE.MathUtils.clamp(
      this.rig.distance * factor,
      14,
      290,
    );
  }

  // ------------------------------------------------- between screen and field

  /** The spot on the field under a canvas pixel. */
  fieldAt(px: number, py: number): Point | null {
    const { canvas, camera } = this.stage;
    this.raycaster.setFromCamera(
      new THREE.Vector2(
        (px / canvas.clientWidth) * 2 - 1,
        1 - (py / canvas.clientHeight) * 2,
      ),
      camera,
    );
    const { origin, direction } = this.raycaster.ray;
    if (direction.y > -0.01) return null;
    let t = -origin.y / direction.y;
    for (let i = 0; i < 4; i += 1) {
      const x = origin.x + direction.x * t;
      const z = origin.z + direction.z * t;
      t = (ground(x, z) - origin.y) / direction.y;
    }
    return {
      x: (origin.x + direction.x * t) / S + FIELD_WIDTH / 2,
      y: (origin.z + direction.z * t) / S + FIELD_HEIGHT / 2,
    };
  }

  private readonly projected = new THREE.Vector3();

  /** Where a spot on the field appears on the canvas; null when off screen. */
  project(x: number, y: number, up = 0): Point | null {
    const wx = toX(x);
    const wz = toZ(y);
    const p = this.projected
      .set(wx, ground(wx, wz) + up, wz)
      .project(this.stage.camera);
    if (p.z > 1) return null;
    const { clientWidth, clientHeight } = this.stage.canvas;
    return {
      x: ((p.x + 1) / 2) * clientWidth,
      y: ((1 - p.y) / 2) * clientHeight,
    };
  }

  /** Units whose plate or feet fall inside a rectangle on the canvas. */
  unitsIn(from: Point, to: Point): number[] {
    const [left, right] = [Math.min(from.x, to.x), Math.max(from.x, to.x)];
    const [top, bottom] = [Math.min(from.y, to.y), Math.max(from.y, to.y)];
    return this.state.units
      .filter((unit) => unit.state === 'ACTIVE')
      .filter((unit) => {
        const p = this.project(unit.x, unit.y, 1);
        return p && p.x >= left && p.x <= right && p.y >= top && p.y <= bottom;
      })
      .map((unit) => unit.id);
  }

  /** The unit whose plate is under the pointer, if any. */
  plateAt(px: number, py: number): number | null {
    if (!this.ui.showPlates) return null;
    let best: number | null = null;
    let nearest = 17;
    for (const unit of this.state.units) {
      if (unit.state !== 'ACTIVE') continue;
      const p = this.project(unit.x, unit.y, 6.6);
      if (!p) continue;
      const d = Math.hypot(p.x - px, p.y - py);
      if (d < nearest) {
        nearest = d;
        best = unit.id;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- overlay

  private drawOverlay(): void {
    const canvas = this.overlayCanvas;
    const ratio = Math.min(2, window.devicePixelRatio);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (
      canvas.width !== Math.round(width * ratio) ||
      canvas.height !== Math.round(height * ratio)
    ) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const ctx = this.overlay;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (this.cinema) return;
    const { ui } = this;

    const ring = (
      x: number,
      y: number,
      radius: number,
      color: string,
      line: number,
      dash: number[] = [],
    ): void => {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i <= 26; i += 1) {
        const a = (i / 26) * Math.PI * 2;
        const p = this.project(
          x + Math.cos(a) * radius,
          y + Math.sin(a) * radius,
          0.2,
        );
        if (!p) return;
        if (started) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
        started = true;
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = line;
      ctx.setLineDash(dash);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    const link = (from: Point, to: Point, color: string): void => {
      const a = this.project(from.x, from.y, 0.4);
      const b = this.project(to.x, to.y, 0.4);
      if (!a || !b) return;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = -this.stage.wind.value * 22;
      ctx.stroke();
      ctx.setLineDash([]);
    };
    const facing = (
      x: number,
      y: number,
      face: number,
      radius: number,
      color: string,
    ): void => {
      const s = Math.sin(face);
      const c = Math.cos(face);
      const corners = [
        [-s * radius, c * radius],
        [c * radius * 0.9, s * radius * 0.9],
        [s * radius, -c * radius],
      ].map(([dx, dy]) => this.project(x + dx!, y + dy!, 0.2));
      if (corners.some((corner) => !corner)) return;
      ctx.beginPath();
      corners.forEach((corner, i) =>
        i ? ctx.lineTo(corner!.x, corner!.y) : ctx.moveTo(corner!.x, corner!.y),
      );
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
    };

    for (const unit of this.state.units) {
      if (unit.state !== 'ACTIVE') continue;
      const radius = unitRadius(unit);
      const chosen = ui.selected.has(unit.id);
      if (chosen) {
        ring(unit.x, unit.y, radius, 'rgba(255, 246, 214, 0.95)', 2);
        const order = unit.order;
        if (
          order.kind === 'MOVE' &&
          order.x !== undefined &&
          order.y !== undefined
        ) {
          link(unit, { x: order.x, y: order.y }, 'rgba(190, 240, 210, 0.75)');
          if (order.face !== undefined)
            facing(
              order.x,
              order.y,
              order.face,
              radius,
              'rgba(190, 240, 210, 0.9)',
            );
          else
            ring(
              order.x,
              order.y,
              radius * 0.6,
              'rgba(190, 240, 210, 0.8)',
              1.4,
            );
        } else if (order.kind === 'ATTACK' && order.targetId !== undefined) {
          const target = this.state.units.find(
            (other) => other.id === order.targetId,
          );
          if (target?.state === 'ACTIVE')
            link(unit, target, 'rgba(255, 130, 100, 0.8)');
        }
      } else if (ui.hoverId === unit.id) {
        ring(unit.x, unit.y, radius, 'rgba(255, 255, 255, 0.55)', 1.5);
      }
      if (ui.focusId === unit.id)
        ring(
          unit.x,
          unit.y,
          radius + 5,
          'rgba(255, 107, 74, 0.95)',
          2.5,
          [6, 5],
        );
    }

    if (ui.line) {
      const chosen = this.state.units.filter(
        (unit) => ui.selected.has(unit.id) && unit.state === 'ACTIVE',
      );
      for (const slot of planBattleLine(chosen, ui.line.from, ui.line.to)) {
        const unit = chosen.find((entry) => entry.id === slot.id)!;
        facing(
          slot.x,
          slot.y,
          slot.face,
          unitRadius(unit),
          'rgba(255, 236, 170, 0.95)',
        );
      }
    }

    if (ui.showPlates) {
      for (const unit of this.state.units) {
        if (unit.state === 'GONE') continue;
        const block = this.blocks.get(unit.id);
        const p = this.project(unit.x, unit.y, 6.6);
        if (!p || !block || p.x < -20 || p.y < -20 || p.x > width + 20)
          continue;
        this.drawPlate(ctx, p, unit, block, ui.selected.has(unit.id));
      }
    }

    // Keep labels off the close-up window.
    const inset = this.stage.inset;
    if (inset) ctx.clearRect(inset.x, inset.y, inset.width, inset.height);

    if (ui.band) {
      const { from, to } = ui.band;
      ctx.fillStyle = 'rgba(190, 240, 210, 0.12)';
      ctx.strokeStyle = 'rgba(190, 240, 210, 0.9)';
      ctx.lineWidth = 1.2;
      const w = to.x - from.x;
      const h = to.y - from.y;
      ctx.fillRect(from.x, from.y, w, h);
      ctx.strokeRect(from.x, from.y, w, h);
    }
  }

  private drawPlate(
    ctx: CanvasRenderingContext2D,
    p: Point,
    unit: BattleUnit,
    block: Block,
    chosen: boolean,
  ): void {
    const w = 30;
    const x = Math.round(p.x - w / 2);
    const y = Math.round(p.y - 12);
    ctx.globalAlpha = unit.state === 'ROUTING' ? 0.45 : 1;
    ctx.fillStyle = chosen ? '#fff3cf' : 'rgba(8, 14, 13, 0.82)';
    ctx.fillRect(x - 1.5, y - 1.5, w + 3, 23);
    ctx.fillStyle = `#${block.color.getHexString()}`;
    ctx.fillRect(x, y, w, 11);
    ctx.fillStyle = '#fff';
    ctx.font = '700 9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label =
      unit.type === 'KING'
        ? '\u265A'
        : unit.type === 'CANNON'
          ? `${Math.max(1, Math.round(unit.count))}g`
          : `${(unit.count / 1000).toFixed(1)}k`;
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = 2;
    ctx.fillText(label, p.x, y + 6);
    ctx.shadowBlur = 0;
    const bar = (row: number, share: number, color: string): void => {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.fillRect(x, y + 12 + row * 3, w, 2.2);
      ctx.fillStyle = color;
      ctx.fillRect(
        x,
        y + 12 + row * 3,
        w * THREE.MathUtils.clamp(share, 0, 1),
        2.2,
      );
    };
    const strength = unit.count / unit.maxCount;
    bar(
      0,
      strength,
      strength > 0.5 ? '#86d0a8' : strength > 0.25 ? '#ecc05c' : '#e0624a',
    );
    bar(1, unit.morale / 100, unit.morale > 40 ? '#8dbdf2' : '#ef8b5a');
    bar(2, unit.energy / 100, '#e6d98a');
    ctx.globalAlpha = 1;
  }

  /** The whole field from above, with the camera's view marked on it. */
  drawMinimap(canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d')!;
    const kx = canvas.width / FIELD_WIDTH;
    const ky = canvas.height / FIELD_HEIGHT;
    ctx.fillStyle = '#39461f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const unit of this.state.units) {
      if (unit.state === 'GONE') continue;
      const block = this.blocks.get(unit.id);
      ctx.globalAlpha = unit.state === 'ROUTING' ? 0.4 : 1;
      ctx.fillStyle = block ? `#${block.color.getHexString()}` : '#ccc';
      const r = Math.max(2.4, unitRadius(unit) * kx);
      if (unit.type === 'CANNON')
        ctx.fillRect(unit.x * kx - 1.6, unit.y * ky - 3, 3.2, 6);
      else ctx.fillRect(unit.x * kx - r, unit.y * ky - r, r * 2, r * 2);
      if (this.ui.selected.has(unit.id) || unit.type === 'KING') {
        ctx.strokeStyle = unit.type === 'KING' ? '#f2c84b' : '#fff';
        ctx.strokeRect(
          unit.x * kx - r - 1,
          unit.y * ky - r - 1,
          r * 2 + 2,
          r * 2 + 2,
        );
      }
    }
    ctx.globalAlpha = 1;
    const { clientWidth, clientHeight } = this.stage.canvas;
    const corners = [
      this.fieldAt(0, clientHeight * 0.32),
      this.fieldAt(clientWidth, clientHeight * 0.32),
      this.fieldAt(clientWidth, clientHeight),
      this.fieldAt(0, clientHeight),
    ];
    if (corners.every(Boolean)) {
      ctx.beginPath();
      corners.forEach((corner, i) =>
        i
          ? ctx.lineTo(corner!.x * kx, corner!.y * ky)
          : ctx.moveTo(corner!.x * kx, corner!.y * ky),
      );
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255, 246, 214, 0.9)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }
}
