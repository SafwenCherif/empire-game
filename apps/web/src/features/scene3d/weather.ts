import * as THREE from 'three';
import type { Stage } from './stage.js';

const BOX = 70;

/** Rain, snow and lightning that follow the camera wherever it goes. */
export class Weather {
  private readonly drops: THREE.LineSegments;
  private readonly flakes: THREE.Points;
  private readonly uniforms = {
    uTime: { value: 0 },
    uEye: { value: new THREE.Vector3() },
    uColor: { value: new THREE.Color(0xc6d4e6) },
  };
  private untilBolt = 4;
  private kind = 'CLEAR';

  constructor(private readonly stage: Stage) {
    const count = 5200;
    const line = new Float32Array(count * 6);
    const end = new Float32Array(count * 2);
    const dots = new Float32Array(3600 * 3);
    for (let i = 0; i < count; i += 1) {
      const [x, y, z] = [
        Math.random() * BOX,
        Math.random() * BOX,
        Math.random() * BOX,
      ];
      line.set([x, y, z, x, y, z], i * 6);
      end.set([0, 1], i * 2);
    }
    for (let i = 0; i < dots.length; i += 1) dots[i] = Math.random() * BOX;
    const rain = new THREE.BufferGeometry();
    rain.setAttribute('position', new THREE.BufferAttribute(line, 3));
    rain.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    const snow = new THREE.BufferGeometry();
    snow.setAttribute('position', new THREE.BufferAttribute(dots, 3));
    const wrap = /* glsl */ `
      uniform float uTime; uniform vec3 uEye;
      vec3 around(vec3 p) {
        vec3 corner = uEye - vec3(${BOX / 2}.0);
        return corner + mod(p - corner, vec3(${BOX}.0));
      }`;
    this.drops = new THREE.LineSegments(
      rain,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: this.uniforms,
        vertexShader: `${wrap}
          attribute float aEnd;
          void main() {
            vec3 p = around(position + vec3(-uTime * 9.0, -uTime * 46.0, 0.0));
            p += vec3(0.24, 1.25, 0.0) * aEnd;
            gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
          }`,
        fragmentShader: `uniform vec3 uColor; void main() { gl_FragColor = vec4(uColor, 0.24); }`,
      }),
    );
    this.flakes = new THREE.Points(
      snow,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: this.uniforms,
        vertexShader: `${wrap}
          void main() {
            vec3 drift = vec3(sin(uTime * 0.7 + position.z), 0.0, cos(uTime * 0.6 + position.x)) * 1.4;
            vec3 p = around(position + drift + vec3(-uTime * 2.4, -uTime * 3.6, 0.0));
            vec4 view = viewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * view;
            gl_PointSize = 105.0 / max(4.0, -view.z);
          }`,
        fragmentShader: `void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          gl_FragColor = vec4(1.0, 1.0, 1.0, 0.8 * (1.0 - d * 1.7));
        }`,
      }),
    );
    for (const mesh of [this.drops, this.flakes]) {
      mesh.frustumCulled = false;
      mesh.renderOrder = 8;
      mesh.visible = false;
      stage.scene.add(mesh);
    }
  }

  set(kind: string): void {
    this.kind = kind;
    this.drops.visible = kind === 'RAIN' || kind === 'STORM';
    this.flakes.visible = kind === 'SNOW';
  }

  update(dt: number): void {
    this.uniforms.uTime.value += dt;
    this.uniforms.uEye.value.copy(this.stage.camera.position);
    const { renderer } = this.stage;
    renderer.toneMappingExposure +=
      (0.95 - renderer.toneMappingExposure) * (1 - Math.exp(-dt * 9));
    if (this.kind !== 'STORM') return;
    this.untilBolt -= dt;
    if (this.untilBolt < 0) {
      this.untilBolt = 3 + Math.random() * 8;
      renderer.toneMappingExposure = 2.6;
    }
  }
}
