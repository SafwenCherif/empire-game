import * as THREE from 'three';
import type { Crowd } from './crowd.js';
import type { Stage } from './stage.js';
import { grassTexture, seeded } from './textures.js';

export type HeightAt = (x: number, z: number) => number;

interface TerrainOptions {
  width: number;
  depth: number;
  height: HeightAt;
  /** Paints the ground; return a colour, or null for ordinary grass. */
  paint?: (x: number, z: number, height: number) => THREE.Color | null;
  segments?: number;
}

const GRASS = [0x7d8a4c, 0x8f9a57, 0xa39f63, 0x6f8046].map(
  (color) => new THREE.Color(color),
);

/** Smooth hills made from a few layered waves; cheap enough for every man. */
export function rolling(x: number, z: number): number {
  return (
    Math.sin(x * 0.021 + 1.3) * Math.cos(z * 0.027) * 1.5 +
    Math.sin(x * 0.055 + z * 0.041) * 0.55 +
    Math.cos(z * 0.083 - x * 0.017) * 0.3
  );
}

export function makeTerrain(options: TerrainOptions): THREE.Mesh {
  const segments = options.segments ?? 150;
  const geometry = new THREE.PlaneGeometry(
    options.width,
    options.depth,
    segments,
    Math.round((segments * options.depth) / options.width),
  );
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const random = seeded(77);
  const color = new THREE.Color();
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const y = options.height(x, z);
    position.setY(i, y);
    const patch =
      0.5 +
      0.5 *
        Math.sin(x * 0.05 + Math.sin(z * 0.031) * 2.2) *
        Math.cos(z * 0.043 + 0.6);
    color.copy(GRASS[0]!).lerp(GRASS[1]!, patch);
    color.lerp(GRASS[2 + (i % 2)]!, random() * 0.4);
    const painted = options.paint?.(x, z, y);
    if (painted) color.copy(painted);
    color.multiplyScalar(0.93 + random() * 0.12);
    colors.set([color.r, color.g, color.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const map = grassTexture();
  map.repeat.set(options.width / 11, options.depth / 11);
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshLambertMaterial({ vertexColors: true, map }),
  );
  mesh.receiveShadow = true;
  return mesh;
}

/** Fills a crowd once with things that never move: trees, tents, tufts. */
export function scatter(
  crowd: Crowd,
  count: number,
  seed: number,
  height: HeightAt,
  spot: (random: () => number) => { x: number; z: number } | null,
  size: [number, number],
  color: THREE.ColorRepresentation = 0xffffff,
): void {
  const random = seeded(seed);
  const tint = new THREE.Color(color);
  crowd.begin();
  let tries = 0;
  for (let placed = 0; placed < count && tries < count * 8; tries += 1) {
    const at = spot(random);
    if (!at) continue;
    placed += 1;
    crowd.add(
      at.x,
      height(at.x, at.z) - 0.05,
      at.z,
      random() * 6.28,
      size[0] + random() * (size[1] - size[0]),
      0,
      0,
      0,
      random() * 6.28,
      tint,
      0.82 + random() * 0.36,
    );
  }
  crowd.end();
}

/** Mixed woods around the edge of a scene. */
export function plantForest(
  stage: Stage,
  count: number,
  seed: number,
  height: HeightAt,
  spot: (random: () => number) => { x: number; z: number } | null,
): void {
  const broad = stage.crowd('broadleaf', Math.ceil(count / 2));
  const pine = stage.crowd('pine', Math.ceil(count / 2));
  scatter(broad, Math.floor(count / 2), seed, height, spot, [0.9, 2]);
  scatter(pine, Math.floor(count / 2), seed + 9, height, spot, [0.9, 2.2]);
}
