import * as THREE from 'three';
import { puffTexture } from './textures.js';

interface Puff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Seconds lived and seconds to live. */
  age: number;
  life: number;
  from: number;
  to: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  /** 0 = smoke and dust, 1 = glowing fire. */
  glow: number;
  drag: number;
  lift: number;
  spin: number;
  turn: number;
}

/**
 * Smoke, dust, fire, sparks and splashes, all drawn in one call. Fire adds
 * light while smoke covers it, in the same pass.
 */
export class Particles {
  readonly mesh: THREE.Mesh;
  /** Colour of the light falling on smoke. */
  readonly light = new THREE.Color(1, 1, 1);
  private readonly pool: Puff[] = [];
  private readonly place: THREE.InstancedBufferAttribute;
  private readonly tint: THREE.InstancedBufferAttribute;
  private readonly shape: THREE.InstancedBufferAttribute;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly texture = puffTexture();

  constructor(private readonly capacity = 2600) {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.geometry.setAttribute('uv', quad.getAttribute('uv'));
    const make = (size: number): THREE.InstancedBufferAttribute => {
      const attribute = new THREE.InstancedBufferAttribute(
        new Float32Array(capacity * size),
        size,
      );
      attribute.setUsage(THREE.DynamicDrawUsage);
      return attribute;
    };
    this.place = make(4);
    this.tint = make(4);
    this.shape = make(2);
    this.geometry.setAttribute('iPlace', this.place);
    this.geometry.setAttribute('iTint', this.tint);
    this.geometry.setAttribute('iShape', this.shape);
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        uMap: { value: this.texture },
        uLight: { value: this.light },
      },
      vertexShader: /* glsl */ `
        attribute vec4 iPlace;
        attribute vec4 iTint;
        attribute vec2 iShape;
        varying vec2 vUv;
        varying vec4 vTint;
        varying float vGlow;
        varying float vUp;
        void main() {
          vUv = uv;
          vTint = iTint;
          vGlow = iShape.y;
          float c = cos(iShape.x), s = sin(iShape.x);
          vec2 q = mat2(c, s, -s, c) * position.xy;
          vUp = q.y;
          vec4 view = viewMatrix * vec4(iPlace.xyz, 1.0);
          view.xy += q * iPlace.w;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uLight;
        varying vec2 vUv;
        varying vec4 vTint;
        varying float vGlow;
        varying float vUp;
        void main() {
          float puff = texture2D(uMap, vUv).a;
          float core = smoothstep(0.5, 0.05, length(vUv - 0.5));
          float shape = mix(puff, core, step(1.5, vGlow));
          float glow = min(vGlow, 1.0);
          float a = shape * vTint.a;
          if (a < 0.004) discard;
          vec3 smoke = vTint.rgb * uLight * (0.78 + vUp * 0.6);
          vec3 color = mix(smoke, vTint.rgb * 2.6, glow);
          // Tone the colour first: multiplying by the cover afterwards keeps thin
          // smoke thin instead of burning it out.
          gl_FragColor = vec4(color, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - glow));
        }`,
    });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  emit(options: Partial<Puff> & { x: number; y: number; z: number }): void {
    if (this.pool.length >= this.capacity) this.pool.shift();
    this.pool.push({
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      life: 1,
      from: 1,
      to: 2,
      r: 1,
      g: 1,
      b: 1,
      alpha: 0.5,
      glow: 0,
      drag: 1,
      lift: 0,
      spin: (Math.random() - 0.5) * 0.8,
      turn: Math.random() * 6.28,
      ...options,
    });
  }

  update(dt: number): void {
    let kept = 0;
    const place = this.place.array as Float32Array;
    const tint = this.tint.array as Float32Array;
    const shape = this.shape.array as Float32Array;
    for (const puff of this.pool) {
      puff.age += dt;
      if (puff.age >= puff.life) continue;
      const slow = Math.exp(-puff.drag * dt);
      puff.vx *= slow;
      puff.vy = puff.vy * slow + puff.lift * dt;
      puff.vz *= slow;
      puff.x += puff.vx * dt;
      puff.y = Math.max(0.05, puff.y + puff.vy * dt);
      puff.z += puff.vz * dt;
      puff.turn += puff.spin * dt;
      if (puff.age >= 0) {
        const t = puff.age / puff.life;
        const grown = 1 - (1 - t) * (1 - t);
        const at = kept * 4;
        place[at] = puff.x;
        place[at + 1] = puff.y;
        place[at + 2] = puff.z;
        place[at + 3] = puff.from + (puff.to - puff.from) * grown;
        tint[at] = puff.r;
        tint[at + 1] = puff.g;
        tint[at + 2] = puff.b;
        tint[at + 3] = puff.alpha * Math.min(1, t * 14) * (1 - t) ** 1.3;
        shape[kept * 2] = puff.turn;
        shape[kept * 2 + 1] = puff.glow;
      } else {
        // Not born yet: keep it, but draw nothing.
        tint[kept * 4 + 3] = 0;
        place[kept * 4 + 3] = 0;
      }
      this.pool[kept] = puff;
      kept += 1;
    }
    this.pool.length = kept;
    this.geometry.instanceCount = kept;
    this.place.needsUpdate = true;
    this.tint.needsUpdate = true;
    this.shape.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }

  // ------------------------------------------------------------- recipes

  /** The blast of a gun: flash, a jet of white smoke, and a lingering bank. */
  muzzle(
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    size = 1,
  ): void {
    const r = Math.random;
    for (let i = 0; i < 7; i += 1) {
      const reach = i * 0.42 * size;
      this.emit({
        x: x + dx * reach,
        y: y + reach * 0.04,
        z: z + dz * reach,
        vx: dx * 9,
        vz: dz * 9,
        life: 0.09 + r() * 0.1,
        from: (1.6 - i * 0.16) * size,
        to: 2.4 * size,
        r: 1,
        g: 0.72 - i * 0.05,
        b: 0.3,
        alpha: 1,
        glow: i < 3 ? 2 : 1,
        drag: 4,
      });
    }
    for (let i = 0; i < 13; i += 1) {
      const push = (5 + r() * 17) * size;
      const grey = 0.82 + r() * 0.16;
      this.emit({
        x: x + dx * i * 0.25,
        y: y + r() * 0.3,
        z: z + dz * i * 0.25,
        vx: dx * push + (r() - 0.5) * 2.4,
        vy: r() * 1.4,
        vz: dz * push + (r() - 0.5) * 2.4,
        life: 3.5 + r() * 5,
        from: 0.8 * size,
        to: (5 + r() * 4.5) * size,
        r: grey,
        g: grey,
        b: grey * 0.98,
        alpha: 0.62,
        drag: 2.7,
        lift: 0.28,
      });
    }
    // The touch-hole spits a little plume straight up.
    this.emit({
      x: x - dx * 2.4,
      y: y + 0.25,
      z: z - dz * 2.4,
      vy: 3.4,
      life: 0.7,
      from: 0.15,
      to: 1.1,
      alpha: 0.7,
      drag: 1.6,
    });
    this.sparks(x, y, z, 7 * size, dx * 11, dz * 11, 9);
  }

  /** Earth, stones and dust thrown up by a cannonball. */
  earth(x: number, y: number, z: number, size = 1): void {
    const r = Math.random;
    for (let i = 0; i < 16; i += 1) {
      const angle = r() * 6.28;
      const out = r() * 3.4 * size;
      const dark = 0.24 + r() * 0.16;
      this.emit({
        x,
        y: y + 0.1,
        z,
        vx: Math.cos(angle) * out,
        vy: (5 + r() * 9) * size,
        vz: Math.sin(angle) * out,
        life: 0.7 + r() * 0.7,
        from: 0.35 * size,
        to: (0.9 + r()) * size,
        r: dark * 1.25,
        g: dark,
        b: dark * 0.68,
        alpha: 0.95,
        drag: 0.6,
        lift: -16,
      });
    }
    this.dust(x, y, z, 7, 2.6 * size, 0.6);
  }

  dust(
    x: number,
    y: number,
    z: number,
    count: number,
    size: number,
    alpha = 0.35,
  ): void {
    const r = Math.random;
    for (let i = 0; i < count; i += 1) {
      const angle = r() * 6.28;
      const out = r() * size;
      const tone = 0.56 + r() * 0.12;
      this.emit({
        x: x + (r() - 0.5) * size * 0.5,
        y: y + 0.2 + r() * 0.4,
        z: z + (r() - 0.5) * size * 0.5,
        vx: Math.cos(angle) * out,
        vy: 0.4 + r() * size * 0.4,
        vz: Math.sin(angle) * out,
        life: 1.4 + r() * 2,
        from: size * 0.35,
        to: size * (1.1 + r() * 0.8),
        r: tone,
        g: tone * 0.88,
        b: tone * 0.68,
        alpha,
        drag: 1.3,
        lift: 0.06,
      });
    }
  }

  /** Splinters of pale stone and a cloud of mortar. */
  stone(
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    size = 1,
  ): void {
    const r = Math.random;
    for (let i = 0; i < 12; i += 1) {
      const tone = 0.6 + r() * 0.25;
      this.emit({
        x,
        y,
        z,
        vx: dx * (2 + r() * 6) + (r() - 0.5) * 6,
        vy: 1 + r() * 7,
        vz: dz * (2 + r() * 6) + (r() - 0.5) * 6,
        life: 0.8 + r() * 0.8,
        from: 0.25 * size,
        to: 0.45 * size,
        r: tone,
        g: tone * 0.95,
        b: tone * 0.86,
        alpha: 1,
        drag: 0.4,
        lift: -15,
      });
    }
    for (let i = 0; i < 8; i += 1) {
      const tone = 0.74 + r() * 0.14;
      this.emit({
        x,
        y,
        z,
        vx: dx * r() * 6 + (r() - 0.5) * 3,
        vy: r() * 2.4,
        vz: dz * r() * 6 + (r() - 0.5) * 3,
        life: 1.6 + r() * 2.4,
        from: 0.9 * size,
        to: (3.4 + r() * 2.6) * size,
        r: tone,
        g: tone * 0.95,
        b: tone * 0.86,
        alpha: 0.6,
        drag: 2,
      });
    }
    this.sparks(x, y, z, 5, dx * 5, dz * 5, 6);
  }

  sparks(
    x: number,
    y: number,
    z: number,
    count: number,
    vx = 0,
    vz = 0,
    speed = 5,
  ): void {
    const r = Math.random;
    for (let i = 0; i < count; i += 1) {
      this.emit({
        x,
        y,
        z,
        vx: vx * r() + (r() - 0.5) * speed,
        vy: r() * speed * 0.8,
        vz: vz * r() + (r() - 0.5) * speed,
        life: 0.25 + r() * 0.45,
        from: 0.14,
        to: 0.05,
        r: 1,
        g: 0.75,
        b: 0.35,
        alpha: 1,
        glow: 2,
        drag: 1,
        lift: -9,
      });
    }
  }

  /** Call every frame for a steady fire; `size` 1 is a campfire. */
  fire(x: number, y: number, z: number, size: number, dt: number): void {
    const r = Math.random;
    if (r() < dt * 26) {
      this.emit({
        x: x + (r() - 0.5) * 0.7 * size,
        y,
        z: z + (r() - 0.5) * 0.7 * size,
        vy: (1.6 + r() * 1.6) * Math.sqrt(size),
        life: 0.45 + r() * 0.4,
        from: 0.85 * size,
        to: 0.2 * size,
        r: 1,
        g: 0.42 + r() * 0.25,
        b: 0.12,
        alpha: 0.85,
        glow: 1,
        drag: 0.4,
      });
    }
    if (r() < dt * 5) {
      const tone = 0.16 + r() * 0.12;
      this.emit({
        x,
        y: y + 1.1 * size,
        z,
        vx: 0.5 + r() * 0.6,
        vy: 1.8 + r(),
        life: 4 + r() * 3,
        from: 0.6 * size,
        to: 4.2 * size,
        r: tone,
        g: tone,
        b: tone * 1.05,
        alpha: 0.42,
        drag: 0.12,
      });
    }
  }

  splash(x: number, y: number, z: number, size = 1): void {
    const r = Math.random;
    for (let i = 0; i < 14; i += 1) {
      this.emit({
        x: x + (r() - 0.5) * size,
        y,
        z: z + (r() - 0.5) * size,
        vx: (r() - 0.5) * 3,
        vy: (5 + r() * 8) * size,
        vz: (r() - 0.5) * 3,
        life: 0.8 + r() * 0.6,
        from: 0.5 * size,
        to: 1.5 * size,
        r: 0.86,
        g: 0.94,
        b: 1,
        alpha: 0.75,
        drag: 0.5,
        lift: -13,
      });
    }
  }
}
