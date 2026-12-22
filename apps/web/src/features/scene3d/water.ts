import * as THREE from 'three';
import type { Wind } from './crowd.js';
import type { Daylight } from './sky.js';

const WAVES = /* glsl */ `
  float swell(vec2 p, float t) {
    return sin(p.x * 0.09 + t * 0.9) * 0.36
      + sin(p.y * 0.13 - t * 0.7 + p.x * 0.05) * 0.26
      + sin((p.x + p.y) * 0.31 + t * 1.5) * 0.1
      + sin((p.x * 0.8 - p.y) * 0.62 - t * 1.9) * 0.05;
  }`;

/** How high the sea stands at a point: ships ride on the same waves. */
export function seaLevel(x: number, z: number, t: number): number {
  return (
    Math.sin(x * 0.09 + t * 0.9) * 0.36 +
    Math.sin(z * 0.13 - t * 0.7 + x * 0.05) * 0.26 +
    Math.sin((x + z) * 0.31 + t * 1.5) * 0.1
  );
}

export function makeSea(
  wind: Wind,
  light: Daylight,
  /** The sea meets the beach around this x; foam gathers there. */
  shoreX: number,
): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(1300, 1100, 200, 170).rotateX(
    -Math.PI / 2,
  );
  const material = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: {
      uTime: wind,
      uSun: { value: light.sun },
      uSunColor: { value: light.sunColor },
      uSky: { value: light.middle },
      uFog: { value: light.horizon.clone().lerp(light.middle, 0.35) },
      uShore: { value: shoreX },
    },
    vertexShader: `
      uniform float uTime; varying vec3 vWorld; ${WAVES}
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        w.y += swell(w.xz, uTime);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uShore; uniform vec3 uSun, uSunColor, uSky, uFog;
      varying vec3 vWorld;
      ${WAVES}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
      }
      float surface(vec2 p) {
        return swell(p, uTime) + noise(p * 0.9 + uTime * 0.6) * 0.16
          + noise(p * 2.3 - uTime * 0.9) * 0.07 + noise(p * 5.1 + uTime) * 0.025;
      }
      void main() {
        float e = 0.22;
        float h = surface(vWorld.xz);
        vec3 n = normalize(vec3(h - surface(vWorld.xz + vec2(e, 0.0)), e, h - surface(vWorld.xz + vec2(0.0, e))));
        vec3 view = normalize(cameraPosition - vWorld);
        float fresnel = 0.04 + 0.8 * pow(1.0 - max(dot(n, view), 0.0), 4.0);
        float shallow = smoothstep(uShore - 34.0, uShore + 2.0, vWorld.x);
        vec3 deep = mix(vec3(0.012, 0.085, 0.13), vec3(0.09, 0.33, 0.33), shallow);
        deep *= 0.6 + 0.7 * max(dot(n, uSun), 0.0);
        vec3 color = mix(deep, uSky, fresnel);
        vec3 half_ = normalize(uSun + view);
        color += uSunColor * pow(max(dot(n, half_), 0.0), 240.0) * 2.2;
        float crest = smoothstep(0.86, 1.12, h + noise(vWorld.xz * 1.6) * 0.42);
        float surf = smoothstep(uShore - 6.0, uShore + 1.0, vWorld.x + sin(vWorld.z * 0.21 + uTime * 0.8) * 2.4)
          * smoothstep(0.35, 0.62, noise(vWorld.xz * vec2(1.4, 0.7) + vec2(-uTime * 0.7, 0.0)));
        color = mix(color, vec3(0.93, 0.97, 1.0), max(crest * 0.4, surf * 0.62));
        float far = smoothstep(150.0, 640.0, distance(cameraPosition, vWorld));
        color = mix(color, uFog, far);
        gl_FragColor = vec4(color, mix(0.97, 0.7, shallow));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(geometry, material);
}
