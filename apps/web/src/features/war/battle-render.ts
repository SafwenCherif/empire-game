import {
  FIELD_HEIGHT,
  FIELD_WIDTH,
  unitRadius,
  type BattleState,
  type BattleUnit,
} from '@empire/domain';

export interface BattleView {
  selected: ReadonlySet<number>;
  hoverId: number | null;
  focusId: number | null;
}

export interface BattleLayers {
  ground: HTMLCanvasElement;
  bodies: HTMLCanvasElement;
  previousCounts: Map<number, number>;
}

function canvasOf(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = FIELD_WIDTH;
  canvas.height = FIELD_HEIGHT;
  return canvas;
}

export function createLayers(seed: number): BattleLayers {
  const ground = canvasOf();
  const ctx = ground.getContext('2d')!;
  const gradient = ctx.createLinearGradient(0, 0, 0, FIELD_HEIGHT);
  gradient.addColorStop(0, '#3a4a27');
  gradient.addColorStop(0.5, '#445730');
  gradient.addColorStop(1, '#36481f');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
  // Mown stripes and grass flecks so movement reads against the ground.
  let random = seed || 1;
  const next = (): number => {
    random = (random * 1664525 + 1013904223) >>> 0;
    return random / 4294967296;
  };
  for (let x = 0; x < FIELD_WIDTH; x += 80) {
    ctx.fillStyle =
      (x / 80) % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.03)';
    ctx.fillRect(x, 0, 80, FIELD_HEIGHT);
  }
  for (let i = 0; i < 2600; i += 1) {
    ctx.fillStyle =
      next() > 0.5 ? 'rgba(120,150,70,0.35)' : 'rgba(25,40,15,0.35)';
    ctx.fillRect(next() * FIELD_WIDTH, next() * FIELD_HEIGHT, 2, 4);
  }
  // Deployment lines.
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.setLineDash([10, 14]);
  ctx.beginPath();
  ctx.moveTo(FIELD_WIDTH / 2, 0);
  ctx.lineTo(FIELD_WIDTH / 2, FIELD_HEIGHT);
  ctx.stroke();
  ctx.setLineDash([]);
  return { ground, bodies: canvasOf(), previousCounts: new Map() };
}

function shade(hex: string, factor: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return hex;
  const value = parseInt(match[1]!, 16);
  const channel = (shift: number): number =>
    Math.max(0, Math.min(255, Math.round(((value >> shift) & 255) * factor)));
  return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`;
}

function stampBodies(layers: BattleLayers, state: BattleState): void {
  const ctx = layers.bodies.getContext('2d')!;
  for (const unit of state.units) {
    const before = layers.previousCounts.get(unit.id) ?? unit.count;
    const lost = before - unit.count;
    layers.previousCounts.set(unit.id, unit.count);
    if (lost < 20 || unit.type === 'CANNON') continue;
    const radius = unitRadius(unit);
    const dots = Math.min(40, Math.ceil(lost / 40));
    for (let i = 0; i < dots; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const distance = Math.random() * radius * 1.1;
      ctx.fillStyle =
        Math.random() > 0.35 ? 'rgba(30,14,12,0.55)' : 'rgba(120,28,22,0.45)';
      ctx.fillRect(
        unit.x + Math.cos(angle) * distance,
        unit.y + Math.sin(angle) * distance,
        2.5,
        2.5,
      );
    }
  }
}

function drawUnit(
  ctx: CanvasRenderingContext2D,
  state: BattleState,
  unit: BattleUnit,
  view: BattleView,
): void {
  const color = state.forces[unit.side][unit.forceIndex]?.color ?? '#cccccc';
  const radius = unitRadius(unit);
  const frontage = radius * 1.95;
  const depth = unit.type === 'CAVALRY' ? radius * 0.8 : radius * 1.0;
  const routing = unit.state === 'ROUTING';

  ctx.save();
  ctx.translate(unit.x, unit.y);
  ctx.globalAlpha = routing ? 0.5 : 1;
  ctx.rotate(unit.heading);

  if (unit.type === 'CANNON') {
    const guns = Math.min(4, Math.max(1, Math.round(unit.count)));
    for (let i = 0; i < guns; i += 1) {
      const oy = (i - (guns - 1) / 2) * 11;
      ctx.fillStyle = '#4a3822';
      ctx.beginPath();
      ctx.arc(-3, oy, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#b08a55';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#6b707c';
      ctx.strokeStyle = '#17171a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.rect(-3, oy - 3, 20, 6);
      ctx.fill();
      ctx.stroke();
    }
    ctx.strokeStyle = shade(color, 1.2);
    ctx.lineWidth = 2;
    ctx.strokeRect(-radius, -radius, radius * 2, radius * 2);
  } else {
    ctx.fillStyle = shade(color, unit.type === 'ARCHERS' ? 0.95 : 0.8);
    ctx.fillRect(-depth / 2, -frontage / 2, depth, frontage);
    ctx.strokeStyle = shade(color, 0.45);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-depth / 2, -frontage / 2, depth, frontage);

    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 1;
    if (unit.type === 'INFANTRY') {
      for (let row = -frontage / 2 + 5; row < frontage / 2; row += 6) {
        ctx.beginPath();
        ctx.moveTo(-depth / 2 + 2, row);
        ctx.lineTo(depth / 2 - 2, row);
        ctx.stroke();
      }
    } else if (unit.type === 'CAVALRY') {
      for (let row = -frontage / 2; row < frontage / 2; row += 9) {
        ctx.beginPath();
        ctx.moveTo(-depth / 2, row);
        ctx.lineTo(depth / 2, row + 7);
        ctx.stroke();
      }
    } else {
      for (let row = -frontage / 2 + 4; row < frontage / 2; row += 7) {
        for (let col = -depth / 2 + 4; col < depth / 2; col += 7) {
          ctx.fillRect(col, row, 2, 2);
        }
      }
    }
  }

  // Facing marker.
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.moveTo(depth / 2 + 7, 0);
  ctx.lineTo(depth / 2, -4);
  ctx.lineTo(depth / 2, 4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Selection, hover and focus rings.
  const ring = (stroke: string, grow: number, dash: number[]): void => {
    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.arc(unit.x, unit.y, radius + grow, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };
  if (view.selected.has(unit.id)) ring('#ffffff', 5, [6, 4]);
  else if (view.hoverId === unit.id) ring('rgba(255,255,255,0.5)', 4, []);
  if (view.focusId === unit.id) ring('#ff6b4a', 8, [3, 3]);

  // Strength and morale bars.
  if (unit.state !== 'GONE') {
    const width = Math.max(22, radius * 1.8);
    const x = unit.x - width / 2;
    const y = unit.y - radius - 11;
    const strength = Math.max(0, Math.min(1, unit.count / unit.maxCount));
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(x, y, width, 4);
    ctx.fillStyle =
      strength > 0.5 ? '#8cc6ac' : strength > 0.25 ? '#e0b25a' : '#c4573f';
    ctx.fillRect(x, y, width * strength, 4);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(x, y + 5, width, 2);
    ctx.fillStyle =
      unit.morale > 45 ? '#8fb8e8' : unit.morale > 25 ? '#e0b25a' : '#c4573f';
    ctx.fillRect(x, y + 5, (width * Math.max(0, unit.morale)) / 100, 2);
  }
}

function drawFx(ctx: CanvasRenderingContext2D, state: BattleState): void {
  for (const fx of state.fx) {
    const t = (state.time - fx.born) / fx.ttl;
    if (t < 0 || t > 1) continue;
    if (fx.kind === 'shot') {
      const x = fx.x + (fx.x2 - fx.x) * t;
      const y = fx.y + (fx.y2 - fx.y) * t - Math.sin(t * Math.PI) * 26;
      ctx.fillStyle = '#16161a';
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,230,170,0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(
        fx.x + (fx.x2 - fx.x) * Math.max(0, t - 0.15),
        fx.y +
          (fx.y2 - fx.y) * Math.max(0, t - 0.15) -
          Math.sin(Math.max(0, t - 0.15) * Math.PI) * 26,
      );
      ctx.lineTo(x, y);
      ctx.stroke();
    } else if (fx.kind === 'arrow') {
      const x = fx.x + (fx.x2 - fx.x) * t;
      const y = fx.y + (fx.y2 - fx.y) * t - Math.sin(t * Math.PI) * 16;
      ctx.strokeStyle = 'rgba(240,230,190,0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - (fx.x2 - fx.x) * 0.02, y - (fx.y2 - fx.y) * 0.02);
      ctx.stroke();
    } else if (fx.kind === 'impact') {
      const radius = 5 + 24 * t;
      const gradient = ctx.createRadialGradient(
        fx.x,
        fx.y,
        0,
        fx.x,
        fx.y,
        radius,
      );
      gradient.addColorStop(0, `rgba(255,240,190,${0.95 * (1 - t)})`);
      gradient.addColorStop(0.5, `rgba(255,150,60,${0.7 * (1 - t)})`);
      gradient.addColorStop(1, 'rgba(120,60,30,0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(fx.x, fx.y, radius, 0, Math.PI * 2);
      ctx.fill();
    } else if (fx.kind === 'smoke') {
      ctx.fillStyle = `rgba(225,225,225,${0.5 * (1 - t)})`;
      ctx.beginPath();
      ctx.arc(fx.x + t * 14, fx.y - t * 18, 8 + 26 * t, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = `rgba(255,220,120,${0.9 * (1 - t)})`;
      ctx.fillRect(fx.x - 2 + t * 6, fx.y - 2 - t * 6, 3, 3);
      ctx.fillRect(fx.x + 3 - t * 5, fx.y + t * 5, 2, 2);
    }
  }
}

export function drawBattle(
  ctx: CanvasRenderingContext2D,
  layers: BattleLayers,
  state: BattleState,
  view: BattleView,
): void {
  stampBodies(layers, state);
  ctx.clearRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
  ctx.drawImage(layers.ground, 0, 0);
  ctx.drawImage(layers.bodies, 0, 0);

  const live = state.units.filter((unit) => unit.state !== 'GONE');
  // Cannons and archers first so blocks of men sit on top of them.
  const order = { CANNON: 0, ARCHERS: 1, INFANTRY: 2, CAVALRY: 3 } as const;
  live.sort((a, b) => order[a.type] - order[b.type]);
  for (const unit of live) drawUnit(ctx, state, unit, view);
  drawFx(ctx, state);
}
