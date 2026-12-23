import type { Map as MapLibreMap } from 'maplibre-gl';
import type { CastleTier } from '@empire/domain';

/** Map symbols drawn in code, one per colour, created when first needed. */

const RATIO = 2;

function paper(size: number): {
  ctx: CanvasRenderingContext2D;
  done: () => ImageData;
} {
  const canvas = document.createElement('canvas');
  canvas.width = size * RATIO;
  canvas.height = size * RATIO;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(RATIO, RATIO);
  return {
    ctx,
    done: () => ctx.getImageData(0, 0, size * RATIO, size * RATIO),
  };
}

const INK = '#0f1719';
const CREAM = '#f4ecd6';

function castleIcon(
  color: string,
  tier: CastleTier,
  siege: boolean,
): ImageData {
  const { ctx, done } = paper(44);
  const towers =
    tier === 'CITADEL' ? [7, 17, 27] : tier === 'FORTRESS' ? [9, 25] : [17];
  const outline = (grow: number, fill: string): void => {
    ctx.fillStyle = fill;
    ctx.fillRect(9 - grow, 23 - grow, 26 + grow * 2, 13 + grow * 2);
    for (const x of towers) {
      const top = tier === 'CITADEL' && x === 17 ? 9 : 14;
      ctx.fillRect(x - grow, top - grow, 10 + grow * 2, 36 - top + grow * 2);
      for (const notch of [0, 4, 8]) {
        ctx.fillRect(
          x + notch - 0.4 - grow,
          top - 3 - grow,
          2.8 + grow * 2,
          4 + grow * 2,
        );
      }
    }
  };
  outline(2.2, INK);
  outline(1.1, CREAM);
  outline(0, color);
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(22, 30, 3, Math.PI, 0);
  ctx.lineTo(25, 36);
  ctx.lineTo(19, 36);
  ctx.fill();
  if (siege) {
    // Crossed swords over a red seal: under attack.
    ctx.fillStyle = '#c8432f';
    ctx.strokeStyle = CREAM;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(35, 10, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(31.5, 6.5);
    ctx.lineTo(38.5, 13.5);
    ctx.moveTo(38.5, 6.5);
    ctx.lineTo(31.5, 13.5);
    ctx.stroke();
  }
  return done();
}

function armyIcon(color: string, own: boolean): ImageData {
  const { ctx, done } = paper(40);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(10, 5);
  ctx.lineTo(10, 37);
  ctx.stroke();
  ctx.strokeStyle = CREAM;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(11, 6);
  ctx.lineTo(35, 8);
  ctx.lineTo(29, 14.5);
  ctx.lineTo(35, 21);
  ctx.lineTo(11, 23);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.strokeStyle = own ? CREAM : INK;
  ctx.lineWidth = own ? 2.2 : 1.6;
  ctx.fill();
  ctx.stroke();
  return done();
}

function capitalIcon(color: string): ImageData {
  const { ctx, done } = paper(26);
  ctx.beginPath();
  ctx.arc(13, 13, 10, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = CREAM;
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? 6 : 2.6;
    const angle = (i * Math.PI) / 5 - Math.PI / 2;
    ctx.lineTo(13 + Math.cos(angle) * radius, 13 + Math.sin(angle) * radius);
  }
  ctx.fillStyle = CREAM;
  ctx.fill();
  return done();
}

function cityIcon(port: boolean): ImageData {
  const { ctx, done } = paper(16);
  ctx.beginPath();
  if (port) ctx.rect(4, 4, 8, 8);
  else ctx.arc(8, 8, 4, 0, Math.PI * 2);
  ctx.fillStyle = port ? '#bfe3ee' : '#fbeec4';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.6;
  ctx.fill();
  ctx.stroke();
  return done();
}

/** Icon names carry everything needed to draw them. */
export const castleIconId = (
  color: string,
  tier: CastleTier,
  siege: boolean,
): string => `castle|${color}|${tier}|${siege ? 1 : 0}`;
export const armyIconId = (color: string, own: boolean): string =>
  `army|${color}|${own ? 1 : 0}`;
export const capitalIconId = (color: string): string => `capital|${color}`;

export function ensureIcon(map: MapLibreMap, id: string): void {
  if (map.hasImage(id)) return;
  const [kind, color = '#888888', third = '', fourth = ''] = id.split('|');
  const image =
    kind === 'castle'
      ? castleIcon(color, third as CastleTier, fourth === '1')
      : kind === 'army'
        ? armyIcon(color, third === '1')
        : kind === 'capital'
          ? capitalIcon(color)
          : kind === 'city'
            ? cityIcon(color === 'port')
            : null;
  if (image) map.addImage(id, image, { pixelRatio: RATIO });
}
