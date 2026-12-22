import * as THREE from 'three';

/** Shared clock for wind and water; every scene advances its own. */
export interface Wind {
  value: number;
}

const DECLARE = /* glsl */ `
attribute vec4 limb;
attribute vec3 extra;
attribute vec4 iAnim;
attribute vec3 iColor;
uniform float uWind;
`;

const MOVE = /* glsl */ `
{
  float angle = limb.z * sin(iAnim.x + limb.w) * iAnim.y
    + extra.y * iAnim.z * (0.45 + 0.75 * sin(iAnim.w));
  float s = sin(angle);
  float c = cos(angle);
  vec3 q = transformed - vec3(0.0, limb.x, limb.y);
  transformed = vec3(q.x, c * q.y - s * q.z, s * q.y + c * q.z)
    + vec3(0.0, limb.x, limb.y);
  transformed.y += abs(sin(iAnim.x)) * iAnim.y * 0.055;
  float blow = uWind * 5.0 + iAnim.w + extra.z * 3.2;
  transformed.z += sin(blow) * extra.z * 0.16;
  transformed.y += cos(blow * 0.7) * extra.z * 0.05;
}
`;

function animate(material: THREE.Material, wind: Wind, tint: boolean): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = wind;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${DECLARE}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${MOVE}`);
    if (tint) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <color_vertex>',
        '#include <color_vertex>\nvColor.rgb = mix(vColor.rgb, vColor.rgb * iColor, extra.x);',
      );
    }
  };
  material.customProgramCacheKey = () => `figure-${tint}`;
}

/**
 * Draws a great many copies of one model in a single call. Positions are
 * rewritten every frame; legs, weapons and cloth are animated on the graphics
 * card, so a field full of men stays smooth.
 */
export class Crowd {
  readonly mesh: THREE.InstancedMesh;
  private readonly anim: THREE.InstancedBufferAttribute;
  private readonly tint: THREE.InstancedBufferAttribute;
  private used = 0;

  constructor(
    source: THREE.BufferGeometry,
    readonly capacity: number,
    wind: Wind,
    options: { shadow?: boolean; doubleSided?: boolean; shiny?: boolean } = {},
  ) {
    // Shared models are cloned so each crowd can own its instance buffers.
    const geometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(source.attributes)) {
      geometry.setAttribute(name, attribute);
    }
    this.anim = new THREE.InstancedBufferAttribute(
      new Float32Array(capacity * 4),
      4,
    );
    this.tint = new THREE.InstancedBufferAttribute(
      new Float32Array(capacity * 3),
      3,
    );
    this.anim.setUsage(THREE.DynamicDrawUsage);
    this.tint.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('iAnim', this.anim);
    geometry.setAttribute('iColor', this.tint);

    const side = options.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
    const material = options.shiny
      ? new THREE.MeshStandardMaterial({
          vertexColors: true,
          side,
          roughness: 0.55,
          metalness: 0.35,
        })
      : new THREE.MeshLambertMaterial({ vertexColors: true, side });
    animate(material, wind, true);
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    if (options.shadow !== false) {
      this.mesh.castShadow = true;
      const depth = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
      });
      animate(depth, wind, false);
      this.mesh.customDepthMaterial = depth;
    }
    this.mesh.receiveShadow = true;
  }

  begin(): void {
    this.used = 0;
  }

  /**
   * Adds one figure. `stride` is the phase of its walk and `gait` how far the
   * legs swing; `strike`/`strikePhase` do the same for the weapon arm; `fall`
   * tips it over (radians).
   */
  add(
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale: number,
    stride: number,
    gait: number,
    strike: number,
    strikePhase: number,
    color: THREE.Color,
    shade = 1,
    fall = 0,
  ): void {
    const at = this.used;
    if (at >= this.capacity) return;
    this.used += 1;
    const m = this.mesh.instanceMatrix.array as Float32Array;
    const o = at * 16;
    const cy = Math.cos(yaw) * scale;
    const sy = Math.sin(yaw) * scale;
    const cf = Math.cos(fall);
    const sf = Math.sin(fall);
    m[o] = cy;
    m[o + 1] = 0;
    m[o + 2] = -sy;
    m[o + 3] = 0;
    m[o + 4] = sy * sf;
    m[o + 5] = cf * scale;
    m[o + 6] = cy * sf;
    m[o + 7] = 0;
    m[o + 8] = sy * cf;
    m[o + 9] = -sf * scale;
    m[o + 10] = cy * cf;
    m[o + 11] = 0;
    m[o + 12] = x;
    m[o + 13] = y;
    m[o + 14] = z;
    m[o + 15] = 1;
    const a = this.anim.array as Float32Array;
    a[at * 4] = stride;
    a[at * 4 + 1] = gait;
    a[at * 4 + 2] = strike;
    a[at * 4 + 3] = strikePhase;
    const t = this.tint.array as Float32Array;
    t[at * 3] = color.r * shade;
    t[at * 3 + 1] = color.g * shade;
    t[at * 3 + 2] = color.b * shade;
  }

  end(): void {
    this.mesh.count = this.used;
    if (this.used === 0) return;
    for (const [attribute, size] of [
      [this.mesh.instanceMatrix, 16],
      [this.anim, 4],
      [this.tint, 3],
    ] as const) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.used * size);
      attribute.needsUpdate = true;
    }
  }
}
