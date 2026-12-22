import * as THREE from 'three';

/** A small repeatable random source, so every scene looks the same each time. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, random: () => number) => void,
  seed: number,
  color = true,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  draw(canvas.getContext('2d')!, seeded(seed));
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Light and dark blades; multiplied over the terrain's own colours. */
export function grassTexture(): THREE.CanvasTexture {
  return canvasTexture(
    512,
    (ctx, random) => {
      ctx.fillStyle = '#c9c9c0';
      ctx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 9000; i += 1) {
        const shade = 150 + random() * 105;
        ctx.strokeStyle = `rgba(${shade}, ${shade + 6}, ${shade - 22}, 0.35)`;
        ctx.lineWidth = 0.8 + random();
        const x = random() * 512;
        const y = random() * 512;
        const angle = random() * Math.PI;
        const length = 4 + random() * 9;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
        ctx.stroke();
      }
    },
    11,
  );
}

/** Coursed masonry with worn edges, used for colour and for relief. */
export function stoneTextures(): {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const paint =
    (relief: boolean) =>
    (ctx: CanvasRenderingContext2D, random: () => number): void => {
      ctx.fillStyle = relief ? '#303030' : '#6e685b';
      ctx.fillRect(0, 0, 512, 512);
      const rows = 12;
      const height = 512 / rows;
      for (let row = 0; row < rows; row += 1) {
        const columns = 6;
        const width = 512 / columns;
        const shift = row % 2 ? width / 2 : 0;
        for (let column = 0; column <= columns; column += 1) {
          const jitter = random();
          const tone = 142 + jitter * 48;
          const x = column * width - shift + 2;
          const y = row * height + 2;
          const w = width - 4 - random() * 3;
          const h = height - 4 - random() * 2;
          ctx.fillStyle = relief
            ? `rgb(${170 + jitter * 70}, ${170 + jitter * 70}, ${170 + jitter * 70})`
            : `rgb(${tone + 8}, ${tone + 2}, ${tone - 16})`;
          ctx.beginPath();
          ctx.roundRect(x, y, w, h, 6);
          ctx.fill();
          for (let speck = 0; speck < 26; speck += 1) {
            const dark = random() > 0.5;
            ctx.fillStyle = dark
              ? 'rgba(0,0,0,0.10)'
              : 'rgba(255,255,255,0.08)';
            ctx.fillRect(
              x + random() * w,
              y + random() * h,
              1 + random() * 5,
              1 + random() * 4,
            );
          }
        }
      }
    };
  return {
    map: canvasTexture(512, paint(false), 5),
    bump: canvasTexture(512, paint(true), 5, false),
  };
}

export function woodTexture(): THREE.CanvasTexture {
  return canvasTexture(
    256,
    (ctx, random) => {
      ctx.fillStyle = '#8a6a45';
      ctx.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 260; i += 1) {
        const dark = random() > 0.45;
        ctx.strokeStyle = dark
          ? 'rgba(50,30,12,0.22)'
          : 'rgba(225,190,140,0.18)';
        ctx.lineWidth = 0.6 + random() * 1.8;
        const y = random() * 256;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(
          80,
          y + random() * 8 - 4,
          170,
          y + random() * 8 - 4,
          256,
          y,
        );
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(30,16,6,0.55)';
      for (let plank = 0; plank < 4; plank += 1)
        ctx.fillRect(0, plank * 64, 256, 2.5);
    },
    21,
  );
}

/** A lumpy cloud of smoke with ragged edges. */
export function puffTexture(): THREE.CanvasTexture {
  return canvasTexture(
    128,
    (ctx, random) => {
      ctx.clearRect(0, 0, 128, 128);
      for (let i = 0; i < 46; i += 1) {
        const angle = random() * Math.PI * 2;
        const distance = Math.pow(random(), 0.7) * 34;
        const x = 64 + Math.cos(angle) * distance;
        const y = 64 + Math.sin(angle) * distance;
        const radius = 10 + random() * 18;
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, 'rgba(255,255,255,0.20)');
        gradient.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 128, 128);
      }
    },
    8,
  );
}
