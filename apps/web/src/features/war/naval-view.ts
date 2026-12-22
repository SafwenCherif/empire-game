import * as THREE from 'three';
import { Castle } from '../scene3d/castle.js';
import type { Caption, CinematicView } from '../scene3d/cinematic.js';
import type { Crowd } from '../scene3d/crowd.js';
import { Stage, type Shot } from '../scene3d/stage.js';
import { makeTerrain, plantForest, scatter } from '../scene3d/terrain.js';
import { makeSea, seaLevel } from '../scene3d/water.js';

export interface NavalForces {
  attackerName: string;
  attackerColor: string;
  defenderName: string;
  defenderColor: string;
  ships: number;
}

const SHORE_X = 34;
const WALL_X = 62;

interface Act {
  seconds: number;
  caption: Caption;
  shot: (t: number) => Shot;
}

interface Ball {
  from: THREE.Vector3;
  to: THREE.Vector3;
  start: number;
  flight: number;
  hits: 'WALL' | 'SEA';
}

/** Beach first, then the slope up to the city. */
function ground(x: number, z: number): number {
  const inland = x - SHORE_X;
  const slope = inland < 0 ? inland * 0.22 : Math.min(2.4, inland * 0.12);
  const hills = Math.max(0, Math.hypot(Math.max(0, x - WALL_X), z) - 78);
  // Hills rise well behind the shore, so the beach runs on along the coast.
  const back = THREE.MathUtils.smoothstep(inland, 14, 150);
  return slope + Math.min(40, hills * hills * 0.004) * back;
}

/** A fleet sails in, silences the sea walls and lands an army. */
export class NavalView implements CinematicView {
  caption: Caption | null = null;
  finished = false;

  private readonly stage: Stage;
  private readonly castle: Castle;
  private readonly ships: Crowd;
  private readonly boats: Crowd;
  private readonly men: Crowd;
  private readonly guards: Crowd;
  private readonly crews: Crowd;
  private readonly banners: Crowd;
  private readonly ours: THREE.Color;
  private readonly theirs: THREE.Color;
  private readonly fleet: { x: number; z: number; delay: number }[] = [];
  private readonly acts: Act[];
  private readonly balls: Ball[] = [];
  private readonly ballMesh: THREE.InstancedMesh;
  private clock = 0;
  private act = -1;
  private nextShot = 6.5;
  private wall = 100;

  constructor(canvas: HTMLCanvasElement, forces: NavalForces) {
    this.stage = new Stage(canvas, (dt) => this.frame(dt));
    const { stage } = this;
    this.ours = new THREE.Color(forces.attackerColor);
    this.theirs = new THREE.Color(forces.defenderColor);
    const light = stage.setTime(0.63);
    this.castle = new Castle(stage, WALL_X, 'FORTRESS');
    const sand = new THREE.Color(0xd8c590);
    const wet = new THREE.Color(0xa8925f);
    stage.scene.add(
      makeTerrain({
        width: 700,
        depth: 1150,
        height: ground,
        segments: 190,
        paint: (x) =>
          x < SHORE_X + 3
            ? wet.clone()
            : x < SHORE_X + 19
              ? sand.clone()
              : null,
      }),
      makeSea(stage.wind, light, SHORE_X),
    );
    plantForest(stage, 500, 23, ground, (roll) => {
      const x = SHORE_X + 30 + roll() * 280;
      const z = (roll() - 0.5) * 560;
      return Math.abs(z) < 62 && x < WALL_X + 75 ? null : { x, z };
    });
    scatter(
      stage.crowd('rock', 60),
      60,
      4,
      ground,
      (roll) => ({ x: SHORE_X + 2 + roll() * 12, z: (roll() - 0.5) * 260 }),
      [0.6, 2.4],
    );

    const count = THREE.MathUtils.clamp(Math.round(forces.ships), 3, 9);
    for (let i = 0; i < count; i += 1) {
      const row = i % 3;
      this.fleet.push({
        x: -34 - row * 19 - Math.floor(i / 3) * 14,
        z: (row - 1) * 47 + (Math.floor(i / 3) - (count > 3 ? 0.5 : 0)) * 21,
        delay: i * 0.5,
      });
    }
    this.ships = stage.crowd('ship', 10, { doubleSided: true });
    this.boats = stage.crowd('rowingBoat', 14, { doubleSided: true });
    this.men = stage.crowd('infantry', 320);
    this.guards = stage.crowd('archer', 60);
    this.crews = stage.crowd('gunner', 120);
    this.banners = stage.crowd('banner', 20, { doubleSided: true });
    this.ballMesh = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.32, 1),
      new THREE.MeshLambertMaterial({ color: 0x17171b }),
      120,
    );
    this.ballMesh.frustumCulled = false;
    stage.scene.add(this.ballMesh);

    const v = (x: number, y: number, z: number): THREE.Vector3 =>
      new THREE.Vector3(x, y, z);
    const first = this.fleet[1] ?? this.fleet[0]!;
    this.acts = [
      {
        seconds: 6.5,
        caption: {
          title: 'Sails on the horizon',
          text: `The fleet of ${forces.attackerName} bears down on ${forces.defenderName}.`,
        },
        shot: (t) => ({
          from: v(WALL_X - 8 - t * 1.2, 21, 30),
          at: v(-60, 5, -4),
          fov: 42,
        }),
      },
      {
        seconds: 5.5,
        caption: {
          title: 'Broadside',
          text: 'The gun decks open fire on the sea wall.',
        },
        shot: (t) => ({
          from: v(first.x + 23, 5.5 + t * 0.4, first.z + 27 - t * 1.4),
          at: v(first.x + 2, 5, first.z),
          fov: 46,
        }),
      },
      {
        seconds: 5,
        caption: {
          title: 'The wall gives way',
          text: 'Stone by stone, the shot tears a gap in the defences.',
        },
        shot: (t) => ({
          from: v(WALL_X - 31 + t * 0.8, 6 + t * 0.5, -36 + t * 0.8),
          at: v(WALL_X, 6, -16),
          fov: 44,
        }),
      },
      {
        seconds: 6,
        caption: {
          title: 'To the boats',
          text: 'The soldiers row for the beach under fire from the ramparts.',
        },
        shot: (t) => ({
          from: v(-4 + t * 3.2, 3.4, 20 - t * 0.6),
          at: v(24 + t * 2.2, 1.4, -1),
          fov: 48,
        }),
      },
      {
        seconds: 7,
        caption: {
          title: 'The landing',
          text: 'They storm ashore and form up beneath the broken wall.',
        },
        shot: (t) => ({
          from: v(SHORE_X - 6 + t * 0.7, 5 + t * 0.7, 32 - t * 0.9),
          at: v(WALL_X - 14, 3, -7),
          fov: 46,
        }),
      },
      {
        seconds: 5,
        caption: {
          title: 'The coast is taken',
          text: 'Now the army turns inland, where the real battle waits.',
        },
        shot: (t) => ({
          from: v(-34 - t * 1.6, 27 + t * 0.9, 62),
          at: v(38, 3, -4),
          fov: 46,
        }),
      },
    ];
    stage.start();
  }

  dispose(): void {
    this.stage.dispose();
  }

  private frame(dt: number): void {
    this.clock += dt;
    const t = this.clock;
    let start = 0;
    let index = this.acts.length - 1;
    for (let i = 0; i < this.acts.length - 1; i += 1) {
      if (t < start + this.acts[i]!.seconds) {
        index = i;
        break;
      }
      start += this.acts[i]!.seconds;
    }
    const act = this.acts[index]!;
    this.finished = index === this.acts.length - 1 && t - start > act.seconds;
    this.caption = act.caption;
    const shot = act.shot(Math.min(t - start, act.seconds + 6));
    shot.from.y = Math.max(shot.from.y, ground(shot.from.x, shot.from.z) + 1.6);
    this.stage.aim(shot, dt, index === this.act ? 9 : 0);
    this.act = index;
    this.stage.focusShadows(shot.at, 70);

    const wind = this.stage.wind.value;
    const { particles } = this.stage;
    this.ships.begin();
    for (const [i, ship] of this.fleet.entries()) {
      const arrive = Math.min(1, Math.max(0, (t - ship.delay) / 9));
      const glide = 1 - (1 - arrive) ** 2.4;
      const x = ship.x - (1 - glide) * 95;
      const z = ship.z;
      const y = seaLevel(x, z, wind) - 0.5;
      // Bows on while sailing in, then they swing round to show their guns.
      const yaw = Math.PI / 2 - Math.max(0, glide - 0.62) * 2.63 * 1.5;
      this.ships.add(
        x,
        y,
        z,
        yaw,
        1,
        0,
        0,
        0,
        i,
        this.ours,
        1,
        Math.sin(wind * 0.8 + i) * 0.03,
      );
      if (Math.random() < dt * 7 && arrive < 1) {
        particles.emit({
          x: x + 15,
          y: 0.6,
          z: z + (Math.random() - 0.5) * 6,
          vx: -2,
          vy: 1.2,
          life: 1.6,
          from: 1,
          to: 3.4,
          alpha: 0.5,
        });
      }
    }
    this.ships.end();

    if (t > this.nextShot && t < 27) {
      this.nextShot = t + 0.11 + Math.random() * 0.13;
      this.broadside();
      if (Math.random() < 0.18) this.answer();
    }
    this.moveBalls();
    // The gap opens only while the shot is landing on it.
    if (t > 8.2) this.wall = Math.max(16, 100 - (t - 8.2) * 9.5);
    this.castle.setWall(this.wall);
    if (t > 12) {
      particles.fire(WALL_X + 14, 4.6, -24, 2.2, dt);
      particles.fire(WALL_X + 21, 4.4, 21, 1.8, dt);
    }

    this.land(t);
    this.guards.begin();
    const holding = t < 20 ? 34 : Math.max(8, 34 - (t - 20) * 3);
    for (let i = 0; i < holding; i += 1) {
      const spot = this.castle.rampart[(i * 7) % this.castle.rampart.length]!;
      this.guards.add(
        spot.x,
        spot.y,
        spot.z,
        -Math.PI / 2,
        1,
        0,
        0,
        0.7,
        t * 3 + i,
        this.theirs,
      );
    }
    this.guards.end();
    particles.update(dt);
    this.castle.update(dt, 0, this.theirs);
  }

  private broadside(): void {
    const ship = this.fleet[Math.floor(Math.random() * this.fleet.length)]!;
    if (this.clock - ship.delay < 6.2) return;
    const along = (Math.random() - 0.5) * 17;
    const from = new THREE.Vector3(
      ship.x + 5.6,
      2.4 + Math.random() * 0.4,
      ship.z + along,
    );
    const to = new THREE.Vector3(
      WALL_X - 1.6,
      2 + Math.random() * 8,
      this.castle.breach.z +
        (Math.random() - 0.5) * (Math.random() < 0.7 ? 15 : 52),
    );
    const direction = to.clone().sub(from).setY(0).normalize();
    this.stage.particles.muzzle(
      from.x,
      from.y,
      from.z,
      direction.x,
      direction.z,
      1.25,
    );
    this.stage.flash(from.x + 2, from.y + 1, from.z);
    this.stage.jolt(0.1);
    if (this.balls.length < 110)
      this.balls.push({
        from,
        to,
        start: this.clock,
        flight: 0.9,
        hits: 'WALL',
      });
  }

  /** The city still has guns of its own. */
  private answer(): void {
    const from = new THREE.Vector3(
      WALL_X - 2,
      this.castle.wallHeight + 1.2,
      12 + Math.random() * 18,
    );
    const target = this.fleet[Math.floor(Math.random() * this.fleet.length)]!;
    const to = new THREE.Vector3(
      target.x + 11 + Math.random() * 14,
      0,
      target.z + (Math.random() - 0.5) * 32,
    );
    this.stage.particles.muzzle(from.x, from.y, from.z, -1, 0);
    this.balls.push({ from, to, start: this.clock, flight: 1.1, hits: 'SEA' });
  }

  private moveBalls(): void {
    const matrix = new THREE.Matrix4();
    let shown = 0;
    for (let i = this.balls.length - 1; i >= 0; i -= 1) {
      const ball = this.balls[i]!;
      const t = (this.clock - ball.start) / ball.flight;
      if (t >= 1) {
        this.balls.splice(i, 1);
        if (ball.hits === 'WALL') {
          this.stage.particles.stone(
            ball.to.x - 0.4,
            ball.to.y,
            ball.to.z,
            -1,
            0,
            1.1,
          );
          this.stage.jolt(0.12);
        } else this.stage.particles.splash(ball.to.x, 0.3, ball.to.z, 1.5);
        continue;
      }
      const at = ball.from.clone().lerp(ball.to, t);
      at.y += Math.sin(t * Math.PI) * 7;
      matrix.makeTranslation(at.x, at.y, at.z);
      this.ballMesh.setMatrixAt(shown, matrix);
      shown += 1;
    }
    this.ballMesh.count = shown;
    this.ballMesh.instanceMatrix.needsUpdate = true;
  }

  private land(t: number): void {
    const wind = this.stage.wind.value;
    this.boats.begin();
    this.men.begin();
    this.crews.begin();
    this.banners.begin();
    const boats = 10;
    for (let i = 0; i < boats; i += 1) {
      const launch = 14.5 + (i % 5) * 0.55 + Math.floor(i / 5) * 2.6;
      const row = THREE.MathUtils.clamp((t - launch) / 8.2, 0, 1);
      if (t < launch) continue;
      const z = ((i % 5) - 2) * 9.5 + Math.floor(i / 5) * 4;
      const x = -22 + (SHORE_X + 0.8 + 22) * row;
      const y = Math.max(seaLevel(x, z, wind) - 0.1, ground(x, z) + 0.1);
      this.boats.add(
        x,
        y,
        z,
        Math.PI / 2,
        1,
        t * 3.4,
        row < 1 ? 1 : 0,
        0,
        i,
        this.ours,
      );
      const ashore = Math.max(0, t - launch - 8.2);
      for (let m = 0; m < 14; m += 1) {
        const seat = {
          x: x + (m % 5) * 1.05 - 2.2,
          z: z + (m % 2 ? 0.45 : -0.45),
        };
        if (ashore <= m * 0.12) {
          this.men.add(
            seat.x,
            y + 0.15,
            seat.z,
            Math.PI / 2,
            0.92,
            0,
            0,
            0.12,
            t + m,
            this.ours,
          );
          continue;
        }
        // Up the beach and into line below the breach.
        const run = Math.min(1, (ashore - m * 0.12) / 6);
        const post = {
          x: WALL_X - 15 - Math.floor(i / 5) * 5 - (m % 2) * 1.8,
          z: this.castle.breach.z + 21 + ((i % 5) - 2) * 10.5 + (m - 7) * 0.72,
        };
        const mx = seat.x + (post.x - seat.x) * run;
        const mz = seat.z + (post.z - seat.z) * run;
        this.men.add(
          mx,
          ground(mx, mz),
          mz,
          Math.PI / 2,
          1,
          t * 10 + m,
          run < 1 ? 1 : 0,
          run < 1 ? 0.2 : 0.6,
          t * 4 + m,
          this.ours,
          0.9 + (m % 4) * 0.05,
        );
      }
      if (ashore > 0.5) {
        const run = Math.min(1, ashore / 6);
        const bx = x + (WALL_X - 16 - x) * run;
        const bz =
          z + (this.castle.breach.z + 21 + ((i % 5) - 2) * 10.5 - z) * run;
        this.banners.add(
          bx,
          ground(bx, bz),
          bz,
          0.4,
          1,
          0,
          0,
          0,
          i,
          this.ours,
          1.1,
        );
      }
      if (row < 1 && Math.random() < 0.05) {
        this.stage.particles.emit({
          x,
          y: 0.4,
          z: z + 2,
          vy: 1,
          life: 0.8,
          from: 0.4,
          to: 1.5,
          alpha: 0.5,
        });
      }
    }
    // Sailors at work on every deck.
    for (const [s, ship] of this.fleet.entries()) {
      if (t - ship.delay < 6.6) continue;
      for (let m = 0; m < 10; m += 1) {
        this.crews.add(
          ship.x + 2.4,
          3.2 + seaLevel(ship.x, ship.z, wind) - 0.5,
          ship.z - 8 + m * 1.8,
          Math.PI / 2,
          1,
          0,
          0,
          0.7,
          t * 4 + m + s,
          this.ours,
        );
      }
    }
    this.boats.end();
    this.men.end();
    this.crews.end();
    this.banners.end();
  }
}
