import * as THREE from 'three';
import type { Wind } from './crowd.js';

/** Everything about the light at one moment: sky, sun, moon, fog and mood. */
export interface Daylight {
  top: THREE.Color;
  middle: THREE.Color;
  horizon: THREE.Color;
  sun: THREE.Vector3;
  moon: THREE.Vector3;
  sunColor: THREE.Color;
  sunPower: number;
  ambientSky: THREE.Color;
  ambientGround: THREE.Color;
  ambientPower: number;
  /** 0 (day) to 1 (night). */
  night: number;
  clouds: number;
  haze: number;
}

const STOPS = [
  { t: 0, top: 0x050a1c, middle: 0x0e1a38, horizon: 0x24365a },
  { t: 0.2, top: 0x24365f, middle: 0x7d5f7c, horizon: 0xe39a66 },
  { t: 0.29, top: 0x3a6cad, middle: 0x8fb4d8, horizon: 0xf0d9ae },
  { t: 0.5, top: 0x2f6cb3, middle: 0x7fb2de, horizon: 0xd3e6ee },
  { t: 0.71, top: 0x35609f, middle: 0xa9a7b5, horizon: 0xf3cb90 },
  { t: 0.8, top: 0x262d5c, middle: 0x96506d, horizon: 0xf09250 },
  { t: 0.9, top: 0x0d1634, middle: 0x232f5b, horizon: 0x4a4b74 },
  { t: 1, top: 0x050a1c, middle: 0x0e1a38, horizon: 0x24365a },
] as const;

/** `time` runs from 0 to 1: 0 is midnight, 0.25 sunrise, 0.5 noon. */
export function daylightAt(time: number, weather = 'CLEAR'): Daylight {
  const t = ((time % 1) + 1) % 1;
  const index = Math.max(
    0,
    STOPS.findIndex((stop, at) => t >= stop.t && t <= (STOPS[at + 1]?.t ?? 1)),
  );
  const from = STOPS[index]!;
  const to = STOPS[index + 1] ?? from;
  const mix = (t - from.t) / Math.max(0.0001, to.t - from.t);
  const blend = (a: number, b: number): THREE.Color =>
    new THREE.Color(a).lerp(new THREE.Color(b), mix);
  const top = blend(from.top, to.top);
  const middle = blend(from.middle, to.middle);
  const horizon = blend(from.horizon, to.horizon);

  const angle = (t - 0.25) * Math.PI * 2;
  const height = Math.sin(angle);
  const sun = new THREE.Vector3(Math.cos(angle), height, 0.45).normalize();
  const moon = new THREE.Vector3(
    -Math.cos(angle),
    -height * 0.9,
    0.35,
  ).normalize();
  const night = THREE.MathUtils.clamp(0.42 - height * 2.6, 0, 1);

  const gloom =
    weather === 'STORM'
      ? 0.72
      : weather === 'RAIN'
        ? 1.5
        : weather === 'SNOW'
          ? 0.45
          : 0;
  const grey = new THREE.Color(
    weather === 'SNOW' ? 0x9aa5b2 : 0x565f6b,
  ).multiplyScalar(1 - night * 0.62);
  top.lerp(grey, gloom);
  middle.lerp(grey, gloom);
  horizon.lerp(grey, gloom * 0.85);

  const low = 1 - THREE.MathUtils.clamp(height * 2.2, 0, 1);
  const sunColor = new THREE.Color(0xfff3dc).lerp(
    new THREE.Color(0xff9a4a),
    low,
  );
  // The sun fades out before the moon takes over, so the light never jumps.
  const moonlit = night > 0.6;
  const strength = moonlit ? (night - 0.6) / 0.4 : 1 - night / 0.6;
  if (moonlit) sunColor.set(0x9db6ff);
  return {
    top,
    middle,
    horizon,
    sun,
    moon,
    sunColor,
    sunPower:
      (moonlit
        ? 1.5
        : 0.5 + 2.9 * THREE.MathUtils.clamp(height * 1.8 + 0.2, 0, 1)) *
      strength *
      (1 - gloom * 0.72),
    ambientSky: middle.clone().lerp(new THREE.Color(0xffffff), 0.35),
    ambientGround: new THREE.Color(0x5a5236).multiplyScalar(1 - night * 0.7),
    ambientPower: 1.5 + night * 0.7,
    night,
    clouds: 0.42 + gloom * 0.6,
    haze: 1 + gloom * 1.4,
  };
}

/** A dome with a blended sky, drifting clouds, sun, moon and stars. */
export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: Record<string, THREE.IUniform>;

  constructor(wind: Wind) {
    this.uniforms = {
      uTop: { value: new THREE.Color() },
      uMiddle: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uMoon: { value: new THREE.Vector3(0, -1, 0) },
      uSunColor: { value: new THREE.Color() },
      uNight: { value: 0 },
      uClouds: { value: 0.4 },
      uWind: wind,
    };
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vDirection;
        void main() {
          vDirection = normalize(position);
          vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop, uMiddle, uHorizon, uSun, uMoon, uSunColor;
        uniform float uNight, uClouds, uWind;
        varying vec3 vDirection;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),
                     mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
        }
        float cloud(vec2 p) {
          return noise(p) * 0.52 + noise(p * 2.1 + 7.0) * 0.27
               + noise(p * 4.3 + 3.0) * 0.14 + noise(p * 9.0) * 0.07;
        }
        void main() {
          vec3 d = normalize(vDirection);
          float h = max(d.y, 0.0);
          vec3 color = mix(uHorizon, uMiddle, smoothstep(0.0, 0.22, h));
          color = mix(color, uTop, smoothstep(0.16, 0.75, h));
          float toSun = max(dot(d, uSun), 0.0);
          float day = 1.0 - uNight;
          color += uSunColor * pow(toSun, 9.0) * 0.28 * day;
          color += uSunColor * pow(toSun, 90.0) * 0.55 * day;
          color += vec3(1.0, 0.95, 0.82) * smoothstep(0.99935, 0.9997, toSun) * 5.0 * day;
          float toMoon = max(dot(d, uMoon), 0.0);
          float disc = smoothstep(0.99955, 0.99972, toMoon);
          color += vec3(0.75, 0.82, 1.0) * (disc * 1.6 + pow(toMoon, 260.0) * 0.35) * uNight;
          vec2 grid = d.xz / (abs(d.y) + 0.35) * 130.0;
          float star = step(0.9965, hash(floor(grid)));
          vec2 cell = fract(grid) - 0.5;
          color += star * smoothstep(0.35, 0.0, length(cell)) * uNight * smoothstep(0.02, 0.3, h) * (1.0 - disc);
          if (d.y > 0.015) {
            vec2 p = d.xz / (d.y + 0.12) * 1.15 + vec2(uWind * 0.012, uWind * 0.004);
            float c = smoothstep(1.0 - uClouds, 1.0 - uClouds + 0.32, cloud(p * 1.6));
            vec3 lit = mix(vec3(0.98), uSunColor, 0.35) * mix(1.0, 0.16, uNight);
            lit = mix(lit, uMiddle * 0.75, smoothstep(0.55, 1.05, uClouds));
            lit += uSunColor * pow(toSun, 14.0) * 0.4 * day;
            color = mix(color, lit, c * smoothstep(0.015, 0.16, d.y) * 0.82);
          }
          gl_FragColor = vec4(color, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 20), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  set(light: Daylight): void {
    this.uniforms.uTop!.value.copy(light.top);
    this.uniforms.uMiddle!.value.copy(light.middle);
    this.uniforms.uHorizon!.value.copy(light.horizon);
    this.uniforms.uSun!.value.copy(light.sun);
    this.uniforms.uMoon!.value.copy(light.moon);
    this.uniforms.uSunColor!.value.copy(
      light.night > 0.6 ? new THREE.Color(0xffb070) : light.sunColor,
    );
    this.uniforms.uNight!.value = light.night;
    this.uniforms.uClouds!.value = light.clouds;
  }
}
