import * as THREE from 'three';
import { Crowd, type Wind } from './crowd.js';
import { ModelLibrary, type ModelName } from './models.js';
import { Particles } from './particles.js';
import { Sky, daylightAt, type Daylight } from './sky.js';

/** A place for the camera to stand and something for it to look at. */
export interface Shot {
  from: THREE.Vector3;
  at: THREE.Vector3;
  fov?: number;
}

export interface Inset {
  /** CSS pixels, measured from the canvas's top left corner. */
  x: number;
  y: number;
  width: number;
  height: number;
  shot: Shot;
}

/** 2 = everything, 1 = lighter shadows, 0 = no shadows, softer picture. */
export type Quality = 0 | 1 | 2;

const FLASHES = 2;

/**
 * The common ground of every 3D scene: renderer, light, sky, smoke, crowds, a
 * camera that glides instead of jumping, and a frame loop that lowers its own
 * quality when the computer cannot keep up.
 */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.3, 1600);
  readonly wind: Wind = { value: 0 };
  readonly particles = new Particles();
  readonly models = new ModelLibrary();
  readonly renderer: THREE.WebGLRenderer;
  inset: Inset | null = null;
  quality: Quality = 2;
  /** Pixels of panel along the bottom: the picture is centred above them. */
  footer = 0;

  private readonly insetCamera = new THREE.PerspectiveCamera(
    38,
    16 / 9,
    0.3,
    1200,
  );
  private readonly sky: Sky;
  private readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  private readonly ambient = new THREE.HemisphereLight(0xffffff, 0x665533, 1.4);
  private readonly flashes: { light: THREE.PointLight; left: number }[] = [];
  private readonly look = new THREE.Vector3();
  private readonly observer: ResizeObserver;
  private light: Daylight = daylightAt(0.4);
  private shake = 0;
  private raf = 0;
  private last = 0;
  private frameTime = 14;
  private settled = 0;
  private width = 1;
  private height = 1;
  private disposed = false;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly onFrame: (dt: number) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;

    this.sky = new Sky(this.wind);
    this.scene.add(
      this.sky.mesh,
      this.ambient,
      this.sun,
      this.sun.target,
      this.particles.mesh,
    );
    this.scene.fog = new THREE.Fog(0xffffff, 120, 700);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    for (let i = 0; i < FLASHES; i += 1) {
      const light = new THREE.PointLight(0xffb45e, 0, 60, 1.6);
      this.scene.add(light);
      this.flashes.push({ light, left: 0 });
    }

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
    this.setLight(this.light);
    // Lets browser checks inspect and time the running scene.
    if (import.meta.env.DEV) {
      (window as unknown as { __empireStage?: Stage }).__empireStage = this;
    }
  }

  crowd(
    model: ModelName,
    capacity: number,
    options: ConstructorParameters<typeof Crowd>[3] = {},
  ): Crowd {
    const crowd = new Crowd(
      this.models.get(model),
      capacity,
      this.wind,
      options,
    );
    this.scene.add(crowd.mesh);
    return crowd;
  }

  setTime(time: number, weather?: string): Daylight {
    this.setLight(daylightAt(time, weather));
    return this.light;
  }

  private setLight(light: Daylight): void {
    this.light = light;
    this.sky.set(light);
    this.sun.color.copy(light.sunColor);
    this.sun.intensity = light.sunPower;
    this.ambient.color.copy(light.ambientSky);
    this.ambient.groundColor.copy(light.ambientGround);
    this.ambient.intensity = light.ambientPower;
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(light.horizon).lerp(light.middle, 0.35);
    fog.near = 120 / light.haze;
    fog.far = 760 / light.haze;
    this.particles.light
      .copy(light.sunColor)
      .lerp(new THREE.Color(0xffffff), 0.8)
      .multiplyScalar(
        0.3 + 0.75 * (1 - light.night) * Math.min(1, light.sunPower / 2.4),
      );
  }

  /** Keeps the shadows sharp around whatever the camera is looking at. */
  focusShadows(center: THREE.Vector3, radius: number): void {
    const direction = this.light.night > 0.6 ? this.light.moon : this.light.sun;
    const height = Math.max(0.22, direction.y);
    const step = (radius * 2) / 1024;
    const x = Math.round(center.x / step) * step;
    const z = Math.round(center.z / step) * step;
    this.sun.target.position.set(x, 0, z);
    this.sun.position.set(
      x + direction.x * radius * 2.4,
      height * radius * 2.4,
      z + direction.z * radius * 2.4,
    );
    const camera = this.sun.shadow.camera;
    if (Math.abs(camera.right - radius) > 0.5) {
      camera.left = -radius;
      camera.right = radius;
      camera.top = radius;
      camera.bottom = -radius;
      camera.near = 1;
      camera.far = radius * 6;
      camera.updateProjectionMatrix();
    }
  }

  /** Glides towards a shot. `ease` is how quickly it gets there; 0 cuts. */
  aim(shot: Shot, dt: number, ease: number): void {
    const k = ease <= 0 ? 1 : 1 - Math.exp(-dt * ease);
    this.camera.position.lerp(shot.from, k);
    this.look.lerp(shot.at, k);
    const fov = shot.fov ?? 42;
    if (Math.abs(fov - this.camera.fov) > 0.02) {
      this.camera.fov += (fov - this.camera.fov) * k;
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(this.look);
    if (this.shake > 0.002) {
      const s = this.shake;
      this.camera.rotateX((Math.random() - 0.5) * 0.012 * s);
      this.camera.rotateY((Math.random() - 0.5) * 0.012 * s);
      this.shake *= Math.exp(-dt * 5);
    }
  }

  jolt(strength: number): void {
    this.shake = Math.min(1.6, this.shake + strength);
  }

  flash(x: number, y: number, z: number, power = 1): void {
    const free = this.flashes.reduce((a, b) => (a.left <= b.left ? a : b));
    free.light.position.set(x, y, z);
    free.left = power;
  }

  start(): void {
    this.last = performance.now();
    const frame = (now: number): void => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(frame);
      // The first frame may be stamped a moment before the scene was built.
      const elapsed = Math.max(0, now - this.last);
      this.last = now;
      const dt = Math.min(0.06, elapsed / 1000);
      this.wind.value += dt;
      for (const flash of this.flashes) {
        flash.left = Math.max(0, flash.left - dt * 7);
        flash.light.intensity = flash.left * flash.left * 900;
      }
      this.onFrame(dt);
      this.draw();
      this.adapt(elapsed);
    };
    this.raf = requestAnimationFrame(frame);
  }

  private draw(): void {
    const { renderer } = this;
    renderer.shadowMap.needsUpdate = this.quality > 0;
    this.camera.setViewOffset(
      this.width,
      this.height,
      0,
      this.footer / 2,
      this.width,
      this.height,
    );
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, this.width, this.height);
    renderer.render(this.scene, this.camera);
    const inset = this.inset;
    if (!inset || this.quality === 0) return;
    const y = this.height - inset.y - inset.height;
    this.insetCamera.position.copy(inset.shot.from);
    this.insetCamera.fov = inset.shot.fov ?? 38;
    this.insetCamera.aspect = inset.width / inset.height;
    this.insetCamera.updateProjectionMatrix();
    this.insetCamera.lookAt(inset.shot.at);
    renderer.setScissorTest(true);
    renderer.setScissor(inset.x, y, inset.width, inset.height);
    renderer.setViewport(inset.x, y, inset.width, inset.height);
    renderer.render(this.scene, this.insetCamera);
    renderer.setScissorTest(false);
  }

  /** Steps the quality down when frames stay slow for a second or two. */
  private adapt(elapsed: number): void {
    if (document.hidden) return;
    // One long hitch (loading, another window) says little about the hardware.
    this.frameTime += (Math.min(elapsed, 90) - this.frameTime) * 0.04;
    this.settled += 1;
    if (this.settled < 70 || this.quality === 0 || this.frameTime < 27) return;
    this.quality = (this.quality - 1) as Quality;
    this.settled = 0;
    this.frameTime = 16;
    if (this.quality === 1) {
      this.sun.shadow.mapSize.set(1024, 1024);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    } else {
      this.sun.castShadow = false;
    }
    this.resize();
  }

  private resize(): void {
    const width = this.canvas.clientWidth || 1;
    const height = this.canvas.clientHeight || 1;
    this.width = width;
    this.height = height;
    const ratio = [0.75, 1, 1.5][this.quality]!;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, ratio));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    this.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      const materials = Array.isArray(object.material)
        ? object.material
        : [object.material];
      for (const material of materials as THREE.Material[]) {
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) value.dispose();
        }
        material.dispose();
      }
      if (object instanceof THREE.InstancedMesh) object.dispose();
    });
    this.particles.dispose();
    this.models.dispose();
    this.renderer.dispose();
    // Give the graphics memory back at once, unless the canvas lives on (React
    // may take a scene down and set it up again on the same one).
    window.setTimeout(() => {
      if (!this.canvas.isConnected) this.renderer.forceContextLoss();
    });
  }
}
