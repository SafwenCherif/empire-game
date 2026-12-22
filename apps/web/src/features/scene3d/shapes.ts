import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** One painted piece of a model, with instructions on how it moves. */
export interface Part {
  geometry: THREE.BufferGeometry;
  color: number;
  /** 0-1: how much of this piece takes the empire's colour. */
  team?: number;
  /** Swings while walking, about a hinge at (y, z). */
  limb?: { y: number; z?: number; swing: number; offset?: number };
  /** Swings while attacking, about the same hinge. */
  arm?: number;
  /** Cloth: how loosely it waves in the wind, per unit away from the pole. */
  cloth?: number;
}

type Turn = readonly [number, number, number];

function place(
  geometry: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  turn?: Turn,
): THREE.BufferGeometry {
  if (turn) {
    geometry.rotateX(turn[0]);
    geometry.rotateY(turn[1]);
    geometry.rotateZ(turn[2]);
  }
  return geometry.translate(x, y, z);
}

export const box = (
  w: number,
  h: number,
  d: number,
  x = 0,
  y = 0,
  z = 0,
  turn?: Turn,
): THREE.BufferGeometry => place(new THREE.BoxGeometry(w, h, d), x, y, z, turn);

export const tube = (
  top: number,
  bottom: number,
  height: number,
  sides: number,
  x = 0,
  y = 0,
  z = 0,
  turn?: Turn,
  open = true,
): THREE.BufferGeometry =>
  place(
    new THREE.CylinderGeometry(top, bottom, height, sides, 1, open),
    x,
    y,
    z,
    turn,
  );

export const cone = (
  radius: number,
  height: number,
  sides: number,
  x = 0,
  y = 0,
  z = 0,
  turn?: Turn,
): THREE.BufferGeometry =>
  place(new THREE.ConeGeometry(radius, height, sides, 1), x, y, z, turn);

export const ball = (
  radius: number,
  x = 0,
  y = 0,
  z = 0,
  scale: Turn = [1, 1, 1],
  detail = 0,
): THREE.BufferGeometry => {
  const geometry = new THREE.IcosahedronGeometry(radius, detail);
  geometry.scale(scale[0], scale[1], scale[2]);
  return geometry.translate(x, y, z);
};

const scratch = new THREE.Color();

/**
 * Welds painted parts into a single geometry that the figure shader can draw
 * thousands of times in one call, limbs, weapons and cloth included.
 */
export function assemble(parts: readonly Part[]): THREE.BufferGeometry {
  const pieces = parts.map((part) => {
    const geometry = part.geometry.index
      ? part.geometry.toNonIndexed()
      : part.geometry;
    geometry.deleteAttribute('uv');
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    const count = geometry.getAttribute('position').count;
    const position = geometry.getAttribute('position');
    const color = new Float32Array(count * 3);
    const limb = new Float32Array(count * 4);
    const extra = new Float32Array(count * 3);
    scratch.set(part.color);
    for (let i = 0; i < count; i += 1) {
      color.set([scratch.r, scratch.g, scratch.b], i * 3);
      limb.set(
        [
          part.limb?.y ?? 0,
          part.limb?.z ?? 0,
          part.limb?.swing ?? 0,
          part.limb?.offset ?? 0,
        ],
        i * 4,
      );
      extra.set(
        [
          part.team ?? 0,
          part.arm ?? 0,
          part.cloth ? part.cloth * Math.abs(position.getX(i)) : 0,
        ],
        i * 3,
      );
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geometry.setAttribute('limb', new THREE.BufferAttribute(limb, 4));
    geometry.setAttribute('extra', new THREE.BufferAttribute(extra, 3));
    return geometry;
  });
  const merged = mergeGeometries(pieces, false);
  if (!merged) throw new Error('A model could not be assembled.');
  return merged;
}
