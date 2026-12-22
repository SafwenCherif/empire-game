import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CastleTier } from '@empire/domain';
import type { Crowd } from './crowd.js';
import type { Stage } from './stage.js';
import { seeded, stoneTextures, woodTexture } from './textures.js';

export interface Spot {
  x: number;
  y: number;
  z: number;
}

interface Stone {
  home: THREE.Vector3;
  at: THREE.Vector3;
  speed: THREE.Vector3;
  turn: THREE.Euler;
  spin: THREE.Vector3;
  size: THREE.Vector3;
  loose: boolean;
  resting: boolean;
}

const SIZES: Record<
  CastleTier,
  { half: number; depth: number; wall: number; tower: number; keep: number }
> = {
  CASTLE: { half: 27, depth: 40, wall: 9, tower: 13.5, keep: 19 },
  FORTRESS: { half: 33, depth: 48, wall: 10.5, tower: 16, keep: 25 },
  CITADEL: { half: 40, depth: 58, wall: 12, tower: 18.5, keep: 32 },
};

const COLUMNS = 11;
const ROWS = 8;
const THICK = 3;

/** Gives a box masonry of the same size on every face. */
function stoneBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(w, h, d);
  const uv = geometry.getAttribute('uv');
  const faces = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ] as const;
  for (let i = 0; i < uv.count; i += 1) {
    const [across, up] = faces[Math.floor(i / 4)]!;
    uv.setXY(i, (uv.getX(i) * across) / 6, (uv.getY(i) * up) / 6);
  }
  return geometry.translate(x, y, z);
}

function stoneDrum(
  top: number,
  bottom: number,
  height: number,
  x: number,
  y: number,
  z: number,
): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(top, bottom, height, 18, 1);
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i += 1) {
    uv.setXY(i, (uv.getX(i) * bottom * 6.28) / 6, (uv.getY(i) * height) / 6);
  }
  return geometry.translate(x, y, z);
}

/**
 * A whole castle: curtain walls, corner towers, gatehouse, keep, and a town
 * inside. One stretch of the front wall is laid stone by stone so that it can
 * really be battered down, and rebuilt. The front faces -X.
 */
export class Castle {
  readonly half: number;
  readonly depth: number;
  readonly wallHeight: number;
  /** Standing places along the front wall, in the yard, and round the well. */
  readonly rampart: Spot[] = [];
  readonly yard: Spot[] = [];
  readonly gate: THREE.Vector3;
  readonly breach: THREE.Vector3;
  readonly keepTop: THREE.Vector3;
  readonly towerTops: THREE.Vector3[] = [];

  private readonly stones: Stone[] = [];
  private readonly order: number[];
  private readonly stoneMesh: THREE.InstancedMesh;
  private readonly portcullis: THREE.Mesh;
  private readonly windows: THREE.MeshBasicMaterial;
  private readonly flags: Crowd;
  private gateOpen = 0;
  private gateWanted = 0;
  private standing = COLUMNS * ROWS;

  constructor(
    private readonly stage: Stage,
    readonly x: number,
    tier: CastleTier,
  ) {
    const size = SIZES[tier];
    this.half = size.half;
    this.depth = size.depth;
    this.wallHeight = size.wall;
    const { half, depth, wall, tower, keep } = {
      ...size,
      wall: size.wall,
    };
    const random = seeded(size.half * 7);
    const textures = stoneTextures();
    const stone = new THREE.MeshStandardMaterial({
      map: textures.map,
      bumpMap: textures.bump,
      bumpScale: 1.6,
      roughness: 0.95,
    });
    const roofing = new THREE.MeshLambertMaterial({ color: 0x8e4a38 });
    const wood = new THREE.MeshLambertMaterial({ map: woodTexture() });
    const dark = new THREE.MeshBasicMaterial({ color: 0x0b0907 });
    this.windows = new THREE.MeshBasicMaterial({ color: 0x18120c });

    const masonry: THREE.BufferGeometry[] = [];
    const roofs: THREE.BufferGeometry[] = [];
    const lit: THREE.BufferGeometry[] = [];
    const timber: THREE.BufferGeometry[] = [];
    const merlons = (
      fromX: number,
      fromZ: number,
      toX: number,
      toZ: number,
      y: number,
    ): void => {
      const length = Math.hypot(toX - fromX, toZ - fromZ);
      const count = Math.floor(length / 2.1);
      for (let i = 0; i < count; i += 1) {
        const t = (i + 0.5) / count;
        masonry.push(
          stoneBox(
            1.05,
            1.25,
            1.05,
            fromX + (toX - fromX) * t,
            y + 0.62,
            fromZ + (toZ - fromZ) * t,
          ),
        );
      }
    };
    const window = (
      wx: number,
      wy: number,
      wz: number,
      wide = 0.55,
      tall = 1.4,
    ): void => {
      lit.push(new THREE.BoxGeometry(0.16, tall, wide).translate(wx, wy, wz));
    };

    // Front wall: solid stretches around a section of loose stones.
    const gateHalf = 5.4;
    const breachWidth = 15;
    const breachMid = -(gateHalf + 3.2 + breachWidth / 2);
    const breachFrom = breachMid - breachWidth / 2;
    const breachTo = breachMid + breachWidth / 2;
    const solid = (from: number, to: number): void => {
      if (to - from < 0.2) return;
      masonry.push(
        stoneBox(THICK, wall, to - from, x, wall / 2, (from + to) / 2),
      );
      merlons(x - 1.05, from, x - 1.05, to, wall);
    };
    solid(-half, breachFrom);
    solid(breachTo, -gateHalf);
    solid(gateHalf, half);
    // Side and back walls.
    for (const side of [-1, 1]) {
      masonry.push(
        stoneBox(depth, wall, THICK, x + depth / 2, wall / 2, side * half),
      );
      merlons(x, side * (half + 1), x + depth, side * (half + 1), wall);
    }
    masonry.push(stoneBox(THICK, wall, half * 2, x + depth, wall / 2, 0));

    // Corner towers with tiled caps.
    for (const [tx, tz] of [
      [x, -half],
      [x, half],
      [x + depth, -half],
      [x + depth, half],
    ] as const) {
      masonry.push(stoneDrum(4.3, 4.9, tower, tx, tower / 2, tz));
      masonry.push(stoneDrum(5, 4.4, 1.5, tx, tower + 0.6, tz));
      for (let i = 0; i < 10; i += 1) {
        const a = (i / 10) * Math.PI * 2;
        masonry.push(
          stoneBox(
            1.15,
            1.3,
            1.15,
            tx + Math.cos(a) * 4.4,
            tower + 1.95,
            tz + Math.sin(a) * 4.4,
          ),
        );
      }
      roofs.push(
        new THREE.ConeGeometry(4.3, 6.2, 18).translate(tx, tower + 4.6, tz),
      );
      this.towerTops.push(new THREE.Vector3(tx, tower + 7.4, tz));
      window(tx - 4.72, tower * 0.42, tz);
      window(tx - 4.55, tower * 0.75, tz);
    }

    // Gatehouse.
    const gateTall = wall + 4.5;
    for (const side of [-1, 1]) {
      masonry.push(
        stoneDrum(2.7, 3, gateTall, x - 1.2, gateTall / 2, side * 4.3),
      );
      masonry.push(
        stoneDrum(3.2, 2.8, 1.1, x - 1.2, gateTall + 0.4, side * 4.3),
      );
      roofs.push(
        new THREE.ConeGeometry(2.9, 4.2, 14).translate(
          x - 1.2,
          gateTall + 3.1,
          side * 4.3,
        ),
      );
      window(x - 4.05, gateTall * 0.62, side * 4.3, 0.45, 1.3);
    }
    masonry.push(
      stoneBox(
        5.2,
        gateTall - 6.4,
        6.4,
        x + 0.5,
        6.4 + (gateTall - 6.4) / 2,
        0,
      ),
    );
    merlons(x - 2, -3, x - 2, 3, gateTall);
    this.gate = new THREE.Vector3(x - 3, 0, 0);
    const opening = new THREE.Mesh(new THREE.BoxGeometry(0.3, 6.4, 5.4), dark);
    opening.position.set(x + 3, 3.2, 0);
    const bars: THREE.BufferGeometry[] = [];
    for (let i = -3; i <= 3; i += 1)
      bars.push(
        new THREE.BoxGeometry(0.16, 6.4, 0.16).translate(0, 0, i * 0.78),
      );
    for (let i = -3; i <= 3; i += 1)
      bars.push(
        new THREE.BoxGeometry(0.14, 0.16, 5.3).translate(0, i * 0.9, 0),
      );
    this.portcullis = new THREE.Mesh(
      mergeGeometries(bars)!,
      new THREE.MeshLambertMaterial({ color: 0x46403a }),
    );
    this.portcullis.position.set(x - 1.9, 3.2, 0);
    timber.push(new THREE.BoxGeometry(9, 0.35, 5).translate(x - 7, 0.22, 0));

    // The keep and its turrets.
    const kx = x + depth * 0.62;
    const kw = 7.2;
    masonry.push(stoneBox(kw * 2, keep, kw * 2, kx, keep / 2, 0));
    masonry.push(stoneBox(kw * 2 + 1.4, 1.2, kw * 2 + 1.4, kx, keep + 0.4, 0));
    for (const side of [-1, 1]) {
      merlons(kx - kw, side * (kw + 0.2), kx + kw, side * (kw + 0.2), keep + 1);
      merlons(
        kx + side * (kw + 0.2),
        -kw,
        kx + side * (kw + 0.2),
        kw,
        keep + 1,
      );
      for (const end of [-1, 1]) {
        masonry.push(
          stoneDrum(2, 2.1, keep + 4, kx + end * kw, (keep + 4) / 2, side * kw),
        );
        roofs.push(
          new THREE.ConeGeometry(2.5, 4.4, 12).translate(
            kx + end * kw,
            keep + 6.1,
            side * kw,
          ),
        );
      }
    }
    roofs.push(
      new THREE.ConeGeometry(kw * 1.15, 7, 4)
        .rotateY(Math.PI / 4)
        .translate(kx, keep + 4.4, 0),
    );
    this.keepTop = new THREE.Vector3(kx, keep + 7.4, 0);
    for (let row = 0; row < 3; row += 1) {
      for (const wz of [-4, 0, 4])
        window(kx - kw - 0.05, keep * (0.36 + row * 0.22), wz, 0.9, 1.9);
    }

    // A little town in the yard.
    const houses = tier === 'CITADEL' ? 11 : tier === 'FORTRESS' ? 8 : 6;
    for (let i = 0; i < houses; i += 1) {
      const side = i % 2 ? 1 : -1;
      const hx = x + 11 + Math.floor(i / 2) * 7.6;
      const hz = side * (half - 8.5 - random() * 2);
      const w = 4.6 + random() * 1.4;
      const h = 3.2 + random() * 1.3;
      timber.push(new THREE.BoxGeometry(w, h, 5.6).translate(hx, h / 2, hz));
      roofs.push(
        new THREE.CylinderGeometry(0.05, w * 0.78, 2.8, 4, 1)
          .rotateY(Math.PI / 4)
          .scale(1, 1, 1.25)
          .translate(hx, h + 1.4, hz),
      );
      window(hx - w / 2 - 0.05, h * 0.55, hz, 0.8, 0.9);
    }
    const wellX = x + 15;
    masonry.push(stoneDrum(1.5, 1.6, 1.1, wellX, 0.55, 2));
    timber.push(
      new THREE.BoxGeometry(0.2, 2.6, 0.2).translate(wellX, 1.7, 0.6),
    );
    timber.push(
      new THREE.BoxGeometry(0.2, 2.6, 0.2).translate(wellX, 1.7, 3.4),
    );
    roofs.push(
      new THREE.CylinderGeometry(0.05, 2.3, 1.1, 4)
        .rotateY(Math.PI / 4)
        .translate(wellX, 3.4, 2),
    );
    for (let i = 0; i < 60; i += 1) {
      const a = random() * Math.PI * 2;
      const reach = 2.6 + random() * 9;
      this.yard.push({
        x: wellX + Math.cos(a) * reach,
        y: 0.05,
        z: 2 + Math.sin(a) * reach * 1.25,
      });
    }
    // The fighting platform along the front wall.
    for (let i = 0; i < 64; i += 1) {
      const z = -half + 5 + ((half * 2 - 10) * i) / 63;
      if (Math.abs(z) > gateHalf + 0.6)
        this.rampart.push({ x: x - 0.1, y: wall, z });
    }

    const add = (
      parts: THREE.BufferGeometry[],
      material: THREE.Material,
    ): void => {
      const mesh = new THREE.Mesh(
        mergeGeometries(
          parts.map((part) => (part.index ? part.toNonIndexed() : part)),
        )!,
        material,
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      stage.scene.add(mesh);
    };
    add(masonry, stone);
    add(roofs, roofing);
    add(timber, wood);
    const glow = new THREE.Mesh(mergeGeometries(lit)!, this.windows);
    stage.scene.add(glow, opening, this.portcullis);

    // Loose stones, laid in courses.
    const sw = breachWidth / COLUMNS;
    const sh = wall / ROWS;
    this.breach = new THREE.Vector3(x - THICK / 2, wall * 0.5, breachMid);
    this.stoneMesh = new THREE.InstancedMesh(
      stoneBox(1, 1, 1, 0, 0, 0),
      new THREE.MeshStandardMaterial({
        map: textures.map,
        bumpMap: textures.bump,
        bumpScale: 1.4,
        roughness: 0.95,
      }),
      COLUMNS * ROWS,
    );
    this.stoneMesh.castShadow = true;
    this.stoneMesh.receiveShadow = true;
    this.stoneMesh.frustumCulled = false;
    stage.scene.add(this.stoneMesh);
    const priority: { index: number; score: number }[] = [];
    for (let row = 0; row < ROWS; row += 1) {
      for (let column = 0; column < COLUMNS; column += 1) {
        const home = new THREE.Vector3(
          x,
          sh * (row + 0.5),
          breachFrom + sw * (column + 0.5),
        );
        const index = this.stones.length;
        this.stones.push({
          home,
          at: home.clone(),
          speed: new THREE.Vector3(),
          turn: new THREE.Euler(),
          spin: new THREE.Vector3(),
          size: new THREE.Vector3(THICK, sh, sw),
          loose: false,
          resting: true,
        });
        priority.push({
          index,
          score:
            (ROWS - row) * 1.1 +
            Math.abs(column - (COLUMNS - 1) / 2) * 1.25 +
            random() * 1.4,
        });
      }
    }
    this.order = priority
      .sort((a, b) => a.score - b.score)
      .map((entry) => entry.index);
    this.drawStones();
    this.flags = stage.crowd('banner', 8, { doubleSided: true });
  }

  /** Percent of the wall still standing; stones fall or are laid again. */
  setWall(percent: number): void {
    const total = this.stones.length;
    const gone = Math.round(
      ((100 - THREE.MathUtils.clamp(percent, 0, 100)) / 100) * total * 0.94,
    );
    this.standing = total - gone;
    this.order.forEach((index, rank) => {
      const stone = this.stones[index]!;
      const loose = rank < gone;
      if (loose === stone.loose) return;
      stone.loose = loose;
      stone.resting = false;
      if (loose) {
        stone.speed.set(
          -3 - Math.random() * 6,
          1 + Math.random() * 3.5,
          (Math.random() - 0.5) * 4,
        );
        stone.spin.set(
          Math.random() * 5 - 2.5,
          Math.random() * 4 - 2,
          Math.random() * 5 - 2.5,
        );
        if (Math.random() < 0.35) {
          this.stage.particles.stone(
            stone.at.x - 1.5,
            stone.at.y,
            stone.at.z,
            -1,
            0,
            0.9,
          );
        }
      }
    });
  }

  openGate(open: boolean): void {
    this.gateWanted = open ? 1 : 0;
  }

  update(dt: number, night: number, flag: THREE.Color): void {
    this.windows.color.setRGB(
      0.09 + night * 1.7,
      0.07 + night * 0.95,
      0.05 + night * 0.32,
    );
    this.gateOpen +=
      (this.gateWanted - this.gateOpen) * (1 - Math.exp(-dt * 2.2));
    this.portcullis.position.y = 3.2 + this.gateOpen * 5.6;

    let moved = false;
    for (const stone of this.stones) {
      if (stone.resting) continue;
      moved = true;
      if (!stone.loose) {
        // Masons lift it back into place.
        const k = 1 - Math.exp(-dt * 2.6);
        stone.at.lerp(stone.home, k);
        stone.turn.set(
          stone.turn.x * (1 - k),
          stone.turn.y * (1 - k),
          stone.turn.z * (1 - k),
        );
        if (stone.at.distanceTo(stone.home) < 0.03) {
          stone.at.copy(stone.home);
          stone.turn.set(0, 0, 0);
          stone.resting = true;
        }
        continue;
      }
      stone.speed.y -= 17 * dt;
      stone.at.addScaledVector(stone.speed, dt);
      stone.turn.x += stone.spin.x * dt;
      stone.turn.y += stone.spin.y * dt;
      stone.turn.z += stone.spin.z * dt;
      // Rubble heaps up at the foot of the wall.
      const heap = Math.max(
        0.35,
        2.1 - Math.abs(stone.at.x - (this.x - 3)) * 0.42,
      );
      if (stone.at.y < heap && stone.speed.y < 0) {
        stone.at.y = heap;
        if (stone.speed.y < -7)
          this.stage.particles.dust(stone.at.x, heap, stone.at.z, 2, 2.2, 0.4);
        stone.speed.y *= -0.22;
        stone.speed.x *= 0.45;
        stone.speed.z *= 0.45;
        stone.spin.multiplyScalar(0.4);
        if (Math.abs(stone.speed.y) < 0.8) stone.resting = true;
      }
    }
    if (moved) this.drawStones();

    this.flags.begin();
    this.flags.add(
      this.keepTop.x,
      this.keepTop.y - 0.6,
      0,
      0.6,
      2.3,
      0,
      0,
      0,
      0,
      flag,
    );
    this.towerTops.forEach((top, index) => {
      this.flags.add(
        top.x,
        top.y - 0.4,
        top.z,
        0.6,
        1.2,
        0,
        0,
        0,
        index * 2,
        flag,
      );
    });
    this.flags.end();
  }

  get wallStanding(): number {
    return this.standing / this.stones.length;
  }

  private drawStones(): void {
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    this.stones.forEach((stone, index) => {
      quaternion.setFromEuler(stone.turn);
      matrix.compose(stone.at, quaternion, stone.size);
      this.stoneMesh.setMatrixAt(index, matrix);
    });
    this.stoneMesh.instanceMatrix.needsUpdate = true;
  }
}
