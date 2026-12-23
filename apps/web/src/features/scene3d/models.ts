import * as THREE from 'three';
import { assemble, ball, box, cone, tube, type Part } from './shapes.js';

/**
 * Every figure faces +Z, stands on y = 0 and is measured in metres. White
 * team-coloured parts are multiplied by the empire's colour.
 */
const SKIN = 0xd9ab82;
const STEEL = 0xaeb4bd;
const DARK_STEEL = 0x767d88;
const GOLD = 0xe0b040;
const WOOD = 0x6f4d2c;
const LEATHER = 0x5a3a22;
const CLOTH = 0xffffff;
const HALF_TURN = Math.PI;

function legs(color: number, boots: number): Part[] {
  return [-1, 1].flatMap((side): Part[] => {
    const limb = { y: 0.86, swing: 0.62, offset: side > 0 ? HALF_TURN : 0 };
    return [
      { geometry: box(0.17, 0.72, 0.2, side * 0.12, 0.5, 0), color, limb },
      {
        geometry: box(0.18, 0.2, 0.34, side * 0.12, 0.1, 0.05),
        color: boots,
        limb,
      },
    ];
  });
}

function head(y: number, helmet: Part[]): Part[] {
  return [
    { geometry: ball(0.135, 0, y, 0.01, [0.92, 1.1, 1]), color: SKIN },
    ...helmet,
  ];
}

const RIGHT_ARM = { y: 1.42, swing: 0 };

function footSoldier(): THREE.BufferGeometry {
  return assemble([
    ...legs(0x4d4336, LEATHER),
    { geometry: tube(0.24, 0.33, 0.42, 7, 0, 0.88), color: CLOTH, team: 1 },
    { geometry: tube(0.25, 0.23, 0.5, 7, 0, 1.24), color: 0xd8d8d8, team: 1 },
    { geometry: tube(0.13, 0.31, 0.16, 7, 0, 1.5), color: DARK_STEEL },
    { geometry: tube(0.245, 0.25, 0.07, 7, 0, 1.03), color: LEATHER },
    ...head(1.68, [
      { geometry: cone(0.175, 0.26, 7, 0, 1.84, 0), color: STEEL },
      { geometry: tube(0.2, 0.2, 0.05, 7, 0, 1.73), color: DARK_STEEL },
    ]),
    {
      geometry: box(0.12, 0.46, 0.13, -0.33, 1.24, 0.08, [-0.45, 0, 0]),
      color: DARK_STEEL,
      limb: RIGHT_ARM,
      arm: 0.85,
    },
    {
      geometry: tube(0.02, 0.02, 2.7, 4, -0.36, 1.45, 0.22),
      color: WOOD,
      limb: RIGHT_ARM,
      arm: 0.85,
    },
    {
      geometry: cone(0.055, 0.28, 4, -0.36, 2.93, 0.22),
      color: STEEL,
      limb: RIGHT_ARM,
      arm: 0.85,
    },
    {
      geometry: tube(
        0.37,
        0.37,
        0.06,
        9,
        0.26,
        1.18,
        0.33,
        [Math.PI / 2, 0, 0],
        false,
      ),
      color: 0xf2f2f2,
      team: 1,
    },
    { geometry: ball(0.1, 0.26, 1.18, 0.38), color: STEEL },
  ]);
}

/** The king's best men: plate, plume, cloak and a two-handed sword. */
function royalGuard(): THREE.BufferGeometry {
  return assemble([
    ...legs(DARK_STEEL, STEEL),
    { geometry: tube(0.26, 0.36, 0.44, 8, 0, 0.88), color: CLOTH, team: 1 },
    { geometry: tube(0.3, 0.24, 0.52, 8, 0, 1.26), color: 0xc9ced6 },
    { geometry: tube(0.31, 0.31, 0.06, 8, 0, 1.4), color: GOLD },
    { geometry: ball(0.15, -0.33, 1.47, 0), color: GOLD },
    { geometry: ball(0.15, 0.33, 1.47, 0), color: GOLD },
    ...head(1.72, [
      { geometry: tube(0.13, 0.17, 0.3, 8, 0, 1.76), color: 0xd2d7de },
      { geometry: cone(0.14, 0.12, 8, 0, 1.96, 0), color: 0xd2d7de },
      { geometry: box(0.03, 0.06, 0.2, 0, 1.74, 0.1), color: 0x20242b },
      {
        geometry: cone(0.075, 0.5, 5, 0, 2.2, -0.07, [-0.25, 0, 0]),
        color: CLOTH,
        team: 1,
      },
    ]),
    {
      geometry: box(0.56, 1.1, 0.05, 0, 0.98, -0.27, [0.1, 0, 0]),
      color: 0xe6e6e6,
      team: 1,
    },
    ...[-1, 1].map((side): Part => ({
      geometry: box(0.13, 0.48, 0.14, side * 0.3, 1.24, 0.14, [
        -0.75,
        0,
        -side * 0.35,
      ]),
      color: STEEL,
      limb: RIGHT_ARM,
      arm: 0.8,
    })),
    {
      geometry: box(0.07, 1.35, 0.025, 0, 1.95, 0.36),
      color: 0xe4e9f0,
      limb: RIGHT_ARM,
      arm: 0.8,
    },
    {
      geometry: box(0.36, 0.06, 0.06, 0, 1.27, 0.36),
      color: GOLD,
      limb: RIGHT_ARM,
      arm: 0.8,
    },
    {
      geometry: box(0.05, 0.28, 0.05, 0, 1.12, 0.36),
      color: LEATHER,
      limb: RIGHT_ARM,
      arm: 0.8,
    },
  ]);
}

function archer(): THREE.BufferGeometry {
  const bow = new THREE.TorusGeometry(0.72, 0.022, 3, 10, 2.1);
  bow.rotateZ(-1.05);
  bow.rotateY(-Math.PI / 2);
  bow.translate(0.24, 1.3, 0.02);
  return assemble([
    ...legs(0x5b4a34, LEATHER),
    {
      geometry: tube(0.22, 0.31, 0.44, 7, 0, 0.88),
      color: 0xc9c3ae,
      team: 0.75,
    },
    {
      geometry: tube(0.23, 0.21, 0.5, 7, 0, 1.24),
      color: 0xd9d4c2,
      team: 0.75,
    },
    { geometry: tube(0.225, 0.23, 0.06, 7, 0, 1.03), color: LEATHER },
    ...head(1.62, [
      {
        geometry: cone(0.21, 0.36, 7, 0, 1.75, -0.05, [-0.28, 0, 0]),
        color: 0xbdb59c,
        team: 0.6,
      },
    ]),
    {
      geometry: tube(0.08, 0.07, 0.6, 6, -0.14, 1.32, -0.24, [0.15, 0, 0.35]),
      color: LEATHER,
    },
    { geometry: box(0.1, 0.16, 0.1, -0.24, 1.66, -0.28), color: 0xe9e4d2 },
    {
      geometry: box(0.11, 0.46, 0.12, 0.26, 1.3, 0.2, [-1.35, 0, 0]),
      color: 0xbfb79f,
    },
    {
      geometry: box(0.11, 0.44, 0.12, -0.26, 1.34, 0.08, [-0.9, 0, 0.3]),
      color: 0xbfb79f,
      limb: RIGHT_ARM,
      arm: 0.5,
    },
    { geometry: bow, color: 0x8a5a2e },
  ]);
}

function gunner(): THREE.BufferGeometry {
  return assemble([
    ...legs(0x4a4038, LEATHER),
    { geometry: tube(0.23, 0.3, 0.42, 7, 0, 0.88), color: 0xb9ac92 },
    { geometry: tube(0.25, 0.22, 0.5, 7, 0, 1.24), color: 0xdddddd, team: 0.9 },
    { geometry: box(0.36, 0.5, 0.03, 0, 1.05, 0.25), color: LEATHER },
    ...head(1.62, [
      {
        geometry: ball(0.17, 0, 1.72, -0.01, [1, 0.6, 1]),
        color: 0xe8e8e8,
        team: 1,
      },
    ]),
    {
      geometry: box(0.11, 0.46, 0.12, -0.28, 1.24, 0.14, [-0.8, 0, 0]),
      color: SKIN,
      limb: RIGHT_ARM,
      arm: 0.7,
    },
    {
      geometry: box(0.11, 0.46, 0.12, 0.28, 1.24, 0.14, [-0.8, 0, 0]),
      color: SKIN,
      limb: RIGHT_ARM,
      arm: 0.7,
    },
    {
      geometry: tube(0.02, 0.02, 2.1, 4, 0, 1.12, 0.42, [
        0,
        0,
        Math.PI / 2 - 0.5,
      ]),
      color: WOOD,
      limb: RIGHT_ARM,
      arm: 0.7,
    },
    {
      geometry: tube(
        0.07,
        0.07,
        0.24,
        6,
        0.92,
        0.62,
        0.42,
        [0, 0, Math.PI / 2 - 0.5],
        false,
      ),
      color: 0xcfc6b0,
      limb: RIGHT_ARM,
      arm: 0.7,
    },
  ]);
}

function townsfolk(): THREE.BufferGeometry {
  const raised = { y: 1.36, swing: 0 };
  return assemble([
    ...legs(0x4a4038, 0x39291b),
    { geometry: tube(0.2, 0.36, 0.86, 7, 0, 0.78), color: 0xf0f0f0, team: 1 },
    { geometry: tube(0.21, 0.2, 0.36, 7, 0, 1.33), color: 0xcfcfcf, team: 1 },
    ...head(1.62, [
      { geometry: ball(0.155, 0, 1.68, -0.035, [1, 0.95, 1]), color: 0x4a3423 },
    ]),
    {
      geometry: box(0.1, 0.5, 0.11, -0.27, 1.2, 0.05, [-0.4, 0, 0]),
      color: 0xd8d8d8,
      team: 1,
      limb: raised,
      arm: -2.5,
    },
    {
      geometry: box(0.1, 0.5, 0.11, 0.27, 1.2, 0.05, [-0.4, 0, 0]),
      color: 0xd8d8d8,
      team: 1,
      limb: raised,
      arm: -2.5,
    },
  ]);
}

function horse(
  coat: number,
  mane: number,
  cloth: number,
  clothTeam: number,
): Part[] {
  const hip = (side: number, front: boolean): Part[] => {
    const z = front ? 0.62 : -0.66;
    const limb = {
      y: 1.12,
      z,
      swing: 0.75,
      offset: (front ? 0 : Math.PI * 0.8) + (side > 0 ? 0.6 : 0),
    };
    return [
      {
        geometry: box(0.19, 0.62, 0.24, side * 0.2, 0.86, z),
        color: coat,
        limb,
      },
      {
        geometry: box(0.13, 0.56, 0.14, side * 0.2, 0.32, z - 0.03),
        color: coat,
        limb,
      },
      {
        geometry: box(0.17, 0.12, 0.2, side * 0.2, 0.06, z),
        color: 0x241a12,
        limb,
      },
    ];
  };
  return [
    { geometry: ball(0.52, 0, 1.3, -0.52, [0.78, 0.86, 1.02], 1), color: coat },
    { geometry: ball(0.5, 0, 1.3, 0.42, [0.76, 0.9, 1.02], 1), color: coat },
    {
      geometry: tube(0.38, 0.38, 1.05, 8, 0, 1.3, -0.05, [Math.PI / 2, 0, 0]),
      color: coat,
    },
    {
      geometry: tube(0.17, 0.3, 0.92, 7, 0, 1.82, 0.88, [0.72, 0, 0]),
      color: coat,
    },
    {
      geometry: box(0.24, 0.27, 0.42, 0, 2.2, 1.24, [0.45, 0, 0]),
      color: coat,
    },
    {
      geometry: box(0.17, 0.19, 0.34, 0, 2.06, 1.52, [0.6, 0, 0]),
      color: coat,
    },
    { geometry: cone(0.05, 0.16, 4, -0.08, 2.42, 1.1), color: coat },
    { geometry: cone(0.05, 0.16, 4, 0.08, 2.42, 1.1), color: coat },
    {
      geometry: box(0.07, 0.86, 0.2, 0, 1.98, 0.66, [0.72, 0, 0]),
      color: mane,
    },
    {
      geometry: box(0.12, 0.82, 0.16, 0, 1.06, -1.1, [0.28, 0, 0]),
      color: mane,
      limb: { y: 1.45, z: -1.02, swing: 0.16 },
    },
    ...hip(-1, true),
    ...hip(1, true),
    ...hip(-1, false),
    ...hip(1, false),
    {
      geometry: tube(0.43, 0.54, 0.62, 8, 0, 1.33, -0.12),
      color: cloth,
      team: clothTeam,
    },
    { geometry: box(0.46, 0.14, 0.56, 0, 1.74, -0.08), color: LEATHER },
  ];
}

function rider(tunic: number, tunicTeam: number, armour: number): Part[] {
  return [
    ...[-1, 1].map((side): Part => ({
      geometry: box(0.17, 0.72, 0.22, side * 0.4, 1.48, 0.06, [
        -0.25,
        0,
        side * 0.16,
      ]),
      color: 0x4d4336,
    })),
    {
      geometry: tube(0.25, 0.25, 0.56, 7, 0, 2.06),
      color: tunic,
      team: tunicTeam,
    },
    { geometry: tube(0.14, 0.3, 0.17, 7, 0, 2.36), color: armour },
    { geometry: ball(0.135, 0, 2.55, 0.01, [0.92, 1.1, 1]), color: SKIN },
  ];
}

const LANCE = { y: 2.24, z: 0, swing: 0 };

function cavalryman(): THREE.BufferGeometry {
  return assemble([
    ...horse(0x6b4327, 0x2a1a10, 0xededed, 1),
    ...rider(0xdedede, 1, DARK_STEEL),
    { geometry: cone(0.18, 0.28, 7, 0, 2.71, 0), color: STEEL },
    {
      geometry: box(0.12, 0.44, 0.13, -0.34, 2.1, 0.14, [-0.9, 0, 0]),
      color: DARK_STEEL,
      limb: LANCE,
      arm: 0.5,
    },
    {
      geometry: tube(0.026, 0.026, 3.3, 4, -0.4, 2.45, 0.6, [0.42, 0, 0]),
      color: WOOD,
      limb: LANCE,
      arm: 0.5,
    },
    {
      geometry: cone(0.06, 0.32, 4, -0.4, 4.08, 1.35, [0.42, 0, 0]),
      color: STEEL,
      limb: LANCE,
      arm: 0.5,
    },
    {
      geometry: tube(
        0.33,
        0.33,
        0.06,
        9,
        0.38,
        2.05,
        0.14,
        [Math.PI / 2, 0.5, 0],
        false,
      ),
      color: 0xf2f2f2,
      team: 1,
    },
  ]);
}

function kingOnHorse(): THREE.BufferGeometry {
  const spikes = Array.from({ length: 7 }, (_, index): Part => {
    const angle = (index / 7) * Math.PI * 2;
    return {
      geometry: cone(
        0.045,
        0.17,
        4,
        Math.sin(angle) * 0.15,
        2.86,
        Math.cos(angle) * 0.15,
      ),
      color: GOLD,
    };
  });
  return assemble([
    ...horse(0xf1eee6, 0xd8d2c4, 0xffffff, 1),
    { geometry: tube(0.55, 0.56, 0.07, 8, 0, 1.04, -0.12), color: GOLD },
    {
      geometry: box(0.27, 0.05, 0.46, 0, 2.3, 1.24, [0.45, 0, 0]),
      color: GOLD,
    },
    ...rider(0xe7c25a, 0, GOLD),
    { geometry: tube(0.17, 0.155, 0.12, 9, 0, 2.72), color: GOLD },
    ...spikes,
    { geometry: ball(0.05, 0, 2.74, 0.17), color: 0xc42b2b },
    // A royal cloak over the horse's back.
    {
      geometry: box(0.74, 0.08, 0.9, 0, 1.92, -0.62, [0.62, 0, 0]),
      color: 0xa81f2e,
    },
    {
      geometry: box(0.6, 0.62, 0.07, 0, 2.12, -0.24, [0.2, 0, 0]),
      color: 0xa81f2e,
    },
    {
      geometry: box(0.76, 0.1, 0.12, 0, 1.62, -1.0, [0.62, 0, 0]),
      color: 0xf4efe2,
    },
    {
      geometry: box(0.12, 0.46, 0.13, -0.34, 2.36, 0.1, [-2.2, 0, 0]),
      color: GOLD,
      limb: LANCE,
      arm: 0.6,
    },
    {
      geometry: box(0.07, 1.15, 0.02, -0.36, 3.2, 0.3, [0.25, 0, 0]),
      color: 0xeef2f7,
      limb: LANCE,
      arm: 0.6,
    },
    {
      geometry: box(0.28, 0.06, 0.06, -0.36, 2.62, 0.16),
      color: GOLD,
      limb: LANCE,
      arm: 0.6,
    },
  ]);
}

function packHorse(): THREE.BufferGeometry {
  return assemble(horse(0x7d5a3a, 0x3a2616, 0x6a5137, 0));
}

/** A swallow-tailed banner on a tall pole. */
function banner(): THREE.BufferGeometry {
  const cloth = new THREE.PlaneGeometry(2.1, 1.3, 9, 3);
  const position = cloth.getAttribute('position');
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i) + 1.05;
    const y = position.getY(i);
    position.setX(i, x > 2.05 ? x - 0.45 * (1 - Math.abs(y) / 0.65) : x);
  }
  cloth.translate(0.03, 4.1, 0);
  const stripe = new THREE.PlaneGeometry(1.7, 0.26, 7, 1);
  stripe.translate(0.9, 4.1, 0.02);
  const back = stripe.clone().rotateY(0);
  back.translate(0, 0, -0.04);
  return assemble([
    { geometry: tube(0.035, 0.045, 4.9, 5, 0, 2.45), color: WOOD },
    { geometry: ball(0.09, 0, 4.95, 0), color: GOLD },
    { geometry: cloth, color: 0xffffff, team: 1, cloth: 1 },
    { geometry: stripe, color: 0xf3e6bd, cloth: 1 },
    { geometry: back, color: 0xf3e6bd, cloth: 1 },
  ]);
}

function wheel(x: number, radius: number, z = 0): Part[] {
  const rim = new THREE.TorusGeometry(radius, 0.065, 5, 18);
  rim.rotateY(Math.PI / 2);
  rim.translate(x, radius, z);
  return [
    { geometry: rim, color: 0x59401f },
    {
      geometry: tube(
        0.1,
        0.1,
        0.2,
        8,
        x,
        radius,
        z,
        [0, 0, Math.PI / 2],
        false,
      ),
      color: 0x3b2a16,
    },
    ...Array.from({ length: 5 }, (_, index): Part => ({
      geometry: box(0.05, radius * 1.9, 0.07, x, radius, z, [
        (index * Math.PI) / 5,
        0,
        0,
      ]),
      color: 0x6d4e29,
    })),
  ];
}

/** A bronze field gun: ringed barrel, trunnions, carriage and spoked wheels. */
function cannon(): THREE.BufferGeometry {
  const profile = (
    [
      [0, -1.12],
      [0.07, -1.1],
      [0.1, -1.03],
      [0.05, -0.97],
      [0.2, -0.92],
      [0.25, -0.88],
      [0.25, -0.78],
      [0.225, -0.74],
      [0.215, -0.2],
      [0.235, -0.17],
      [0.235, -0.08],
      [0.2, -0.05],
      [0.165, 1.0],
      [0.185, 1.03],
      [0.185, 1.09],
      [0.165, 1.12],
      [0.16, 1.34],
      [0.215, 1.42],
      [0.215, 1.5],
      [0.105, 1.5],
      [0.095, 1.2],
    ] as const
  ).map(([r, y]) => new THREE.Vector2(r, y));
  const barrel = new THREE.LatheGeometry(profile, 14);
  barrel.rotateX(Math.PI / 2);
  barrel.rotateX(-0.07);
  barrel.translate(0, 1.02, 0.28);
  return assemble([
    { geometry: barrel, color: 0x8d7440 },
    {
      geometry: tube(
        0.07,
        0.07,
        0.62,
        8,
        0,
        1.0,
        0.22,
        [0, 0, Math.PI / 2],
        false,
      ),
      color: 0x7a6335,
    },
    {
      geometry: box(0.09, 0.34, 1.5, -0.24, 0.82, -0.1, [-0.12, 0, 0]),
      color: 0x6a4a26,
    },
    {
      geometry: box(0.09, 0.34, 1.5, 0.24, 0.82, -0.1, [-0.12, 0, 0]),
      color: 0x6a4a26,
    },
    {
      geometry: box(0.42, 0.2, 1.9, 0, 0.42, -1.35, [-0.3, 0, 0]),
      color: 0x5d4020,
    },
    { geometry: box(0.3, 0.1, 0.5, 0, 0.13, -2.2), color: 0x3a3a3e },
    {
      geometry: tube(
        0.07,
        0.07,
        1.6,
        8,
        0,
        0.66,
        0.1,
        [0, 0, Math.PI / 2],
        false,
      ),
      color: 0x3b2a16,
    },
    ...wheel(-0.72, 0.66, 0.1),
    ...wheel(0.72, 0.66, 0.1),
  ]);
}

function wagon(): THREE.BufferGeometry {
  const hood = new THREE.CylinderGeometry(
    0.95,
    0.95,
    2.7,
    9,
    1,
    true,
    -Math.PI / 2,
    Math.PI,
  );
  hood.rotateX(Math.PI / 2);
  hood.rotateZ(Math.PI / 2 + Math.PI / 2);
  hood.translate(0, 1.35, 0);
  return assemble([
    { geometry: box(1.7, 0.16, 3, 0, 0.92, 0), color: 0x6a4a26 },
    { geometry: box(0.1, 0.5, 3, -0.85, 1.2, 0), color: 0x7a5730 },
    { geometry: box(0.1, 0.5, 3, 0.85, 1.2, 0), color: 0x7a5730 },
    { geometry: hood, color: 0xe2d9c0 },
    { geometry: ball(0.42, 0.3, 1.35, 1.2, [1, 0.8, 1]), color: 0xb59b6a },
    { geometry: ball(0.4, -0.35, 1.32, 1.1, [1, 0.8, 1]), color: 0xa98f5f },
    { geometry: box(0.1, 0.1, 2.2, 0, 0.8, 2.4), color: 0x5d4020 },
    ...wheel(-1, 0.6, -0.95),
    ...wheel(1, 0.6, -0.95),
    ...wheel(-1, 0.52, 1),
    ...wheel(1, 0.52, 1),
  ]);
}

function tent(): THREE.BufferGeometry {
  return assemble([
    { geometry: tube(0.1, 2.2, 1.5, 9, 0, 2.35), color: 0xe8dfc6 },
    { geometry: tube(2.2, 2.1, 1.65, 9, 0, 0.82), color: 0xf0e8d2 },
    { geometry: tube(2.24, 2.24, 0.2, 9, 0, 1.6), color: 0xffffff, team: 1 },
    { geometry: box(0.9, 1.5, 0.08, 0, 0.75, 2.08), color: 0x2b2117 },
    { geometry: tube(0.04, 0.04, 1.3, 4, 0, 3.7), color: WOOD },
    {
      geometry: (() => {
        const flag = new THREE.PlaneGeometry(0.95, 0.5, 5, 1);
        return flag.translate(0.5, 4.1, 0);
      })(),
      color: 0xffffff,
      team: 1,
      cloth: 1,
    },
  ]);
}

function barrelKeg(): THREE.BufferGeometry {
  return assemble([
    { geometry: tube(0.28, 0.34, 0.45, 9, 0, 0.67), color: 0x7a5a33 },
    {
      geometry: tube(0.34, 0.28, 0.45, 9, 0, 0.22, 0, undefined, false),
      color: 0x7a5a33,
    },
    {
      geometry: tube(0.28, 0.28, 0.02, 9, 0, 0.89, 0, undefined, false),
      color: 0x92703f,
    },
    { geometry: tube(0.355, 0.355, 0.06, 9, 0, 0.5), color: 0x3a3a3e },
    { geometry: tube(0.315, 0.315, 0.05, 9, 0, 0.76), color: 0x3a3a3e },
    { geometry: tube(0.315, 0.315, 0.05, 9, 0, 0.14), color: 0x3a3a3e },
  ]);
}

/** Wicker baskets of earth that shield the gun crews. */
function gabion(): THREE.BufferGeometry {
  return assemble([
    { geometry: tube(0.62, 0.55, 1.25, 10, 0, 0.62), color: 0x8a6c41 },
    {
      geometry: tube(0.6, 0.6, 0.05, 10, 0, 1.2, 0, undefined, false),
      color: 0x4c3a24,
    },
    { geometry: tube(0.65, 0.65, 0.08, 10, 0, 0.95), color: 0x6d5230 },
    { geometry: tube(0.61, 0.61, 0.08, 10, 0, 0.45), color: 0x6d5230 },
  ]);
}

function broadleaf(): THREE.BufferGeometry {
  return assemble([
    { geometry: tube(0.22, 0.4, 3, 6, 0, 1.5), color: 0x5a4028 },
    {
      geometry: ball(2.1, 0, 4.4, 0, [1, 0.86, 1], 1),
      color: 0x4d7434,
      cloth: 0.05,
    },
    {
      geometry: ball(1.5, 1.2, 3.8, 0.4, [1, 0.8, 1], 1),
      color: 0x44692e,
      cloth: 0.05,
    },
    {
      geometry: ball(1.6, -1.1, 4, -0.5, [1, 0.8, 1], 1),
      color: 0x3c6029,
      cloth: 0.05,
    },
    {
      geometry: ball(1.2, 0.2, 5.6, -0.2, [1, 0.8, 1], 1),
      color: 0x5b843d,
      cloth: 0.05,
    },
  ]);
}

function pine(): THREE.BufferGeometry {
  return assemble([
    { geometry: tube(0.16, 0.3, 2, 5, 0, 1), color: 0x503822 },
    { geometry: cone(1.9, 2.8, 8, 0, 3, 0), color: 0x2f5233, cloth: 0.03 },
    { geometry: cone(1.5, 2.6, 8, 0, 4.6, 0), color: 0x356039, cloth: 0.03 },
    { geometry: cone(1.05, 2.4, 8, 0, 6.1, 0), color: 0x3d6b40, cloth: 0.03 },
  ]);
}

/** A three-masted warship, about 34 metres long, bows towards +Z. */
function ship(): THREE.BufferGeometry {
  // The hull is lofted from a few cross-sections, stern to bow.
  const ribs = [
    { z: -15, w: 3.3, top: 7.2, keel: 0.6 },
    { z: -13, w: 4.1, top: 6.6, keel: -0.8 },
    { z: -8, w: 4.7, top: 4.6, keel: -1.6 },
    { z: 0, w: 5, top: 3.8, keel: -1.8 },
    { z: 7, w: 4.5, top: 4, keel: -1.6 },
    { z: 12, w: 2.9, top: 5, keel: -0.8 },
    { z: 16.5, w: 0.02, top: 6.2, keel: 1.2 },
  ];
  const ring = (rib: (typeof ribs)[number]): [number, number, number][] => [
    [-rib.w, rib.top, rib.z],
    [-rib.w * 1.08, rib.top * 0.45, rib.z],
    [-rib.w * 0.62, rib.keel * 0.6, rib.z],
    [0, rib.keel, rib.z],
    [rib.w * 0.62, rib.keel * 0.6, rib.z],
    [rib.w * 1.08, rib.top * 0.45, rib.z],
    [rib.w, rib.top, rib.z],
  ];
  const side: number[] = [];
  const deck: number[] = [];
  /** The gilded band under the rail. */
  const trim: number[] = [];
  const quad = (
    out: number[],
    a: number[],
    b: number[],
    c: number[],
    d: number[],
  ): void => {
    out.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  for (let i = 0; i < ribs.length - 1; i += 1) {
    const a = ring(ribs[i]!);
    const b = ring(ribs[i + 1]!);
    for (let j = 0; j < 6; j += 1)
      quad(side, a[j]!, a[j + 1]!, b[j + 1]!, b[j]!);
    for (const [edge, wale] of [
      [0, 1],
      [6, 5],
    ] as const) {
      const band = (
        rib: [number, number, number][],
        share: number,
      ): number[] => {
        const [top, below] = [rib[edge]!, rib[wale]!];
        const mix = (axis: 0 | 1): number =>
          top[axis] + (below[axis] - top[axis]) * share;
        return [mix(0) + Math.sign(edge - 3) * 0.06, mix(1), top[2]];
      };
      quad(trim, band(a, 0.1), band(a, 0.26), band(b, 0.26), band(b, 0.1));
    }
    const low = (p: [number, number, number]): number[] => [
      p[0],
      p[1] - 0.9,
      p[2],
    ];
    quad(deck, low(a[0]!), low(b[0]!), low(b[6]!), low(a[6]!));
  }
  const stern = ring(ribs[0]!);
  for (let j = 1; j < 6; j += 1)
    side.push(...stern[0]!, ...stern[j + 1]!, ...stern[j]!);
  const mesh = (points: number[]): THREE.BufferGeometry => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(points), 3),
    );
    geometry.computeVertexNormals();
    return geometry;
  };
  const sail = (
    width: number,
    height: number,
    y: number,
    z: number,
  ): THREE.BufferGeometry => {
    const cloth = new THREE.PlaneGeometry(width, height, 6, 4);
    const position = cloth.getAttribute('position');
    for (let i = 0; i < position.count; i += 1) {
      const u = position.getX(i) / width;
      const v = position.getY(i) / height;
      position.setZ(
        i,
        (1 - (u * 2) ** 2) * (1 - (v * 2) ** 2 * 0.8) * width * 0.2,
      );
      position.setX(i, position.getX(i) * (1 - (v + 0.5) * 0.16));
    }
    cloth.computeVertexNormals();
    return cloth.translate(0, y, z);
  };
  const masts: Part[] = (
    [
      [-9.5, 19, 7.4],
      [0.5, 25, 9.6],
      [9, 21, 8.2],
    ] as const
  ).flatMap(([z, height, width]): Part[] => [
    {
      geometry: tube(0.16, 0.34, height, 7, 0, height / 2 + 2, z),
      color: 0x6a4a28,
    },
    {
      geometry: box(width * 1.08, 0.2, 0.2, 0, height * 0.6 + 2, z),
      color: 0x5a3e22,
    },
    {
      geometry: box(width * 0.82, 0.18, 0.18, 0, height * 0.94 + 2, z),
      color: 0x5a3e22,
    },
    {
      geometry: sail(width, height * 0.4, height * 0.4 + 2, z + 0.25),
      color: 0xf4ecd8,
    },
    {
      geometry: sail(width * 0.8, height * 0.3, height * 0.78 + 2, z + 0.25),
      color: 0xf4ecd8,
    },
    {
      geometry: box(
        width * 0.86,
        height * 0.09,
        0.05,
        0,
        height * 0.42 + 2,
        z + 0.28 + width * 0.19,
      ),
      color: 0xffffff,
      team: 1,
    },
    ...[-1, 1].flatMap((sideways): Part[] =>
      [-1.4, 0, 1.4].map((lean): Part => {
        // Shrouds from the mast head down to the rail.
        const from = new THREE.Vector3(0, height * 0.92 + 2, z);
        const to = new THREE.Vector3(sideways * 4.4, 3.6, z + lean);
        const rope = new THREE.CylinderGeometry(
          0.035,
          0.035,
          from.distanceTo(to),
          3,
          1,
          true,
        );
        rope.applyQuaternion(
          new THREE.Quaternion().setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            from.clone().sub(to).normalize(),
          ),
        );
        rope.translate(
          (from.x + to.x) / 2,
          (from.y + to.y) / 2,
          (from.z + to.z) / 2,
        );
        return { geometry: rope, color: 0x2e2418 };
      }),
    ),
  ]);
  const ports: Part[] = [-1, 1].flatMap((sideways): Part[] =>
    Array.from({ length: 8 }, (_, index): Part[] => {
      const z = -8.5 + index * 2.3;
      return [
        {
          geometry: box(0.24, 0.75, 0.8, sideways * 4.95, 1.75, z),
          color: 0x15100a,
        },
        {
          geometry: tube(
            0.16,
            0.2,
            1.3,
            7,
            sideways * 5.3,
            1.7,
            z,
            [0, 0, Math.PI / 2],
            false,
          ),
          color: 0x3c3c42,
        },
      ];
    }).flat(),
  );
  const pennant = new THREE.PlaneGeometry(4.6, 1, 9, 1).translate(
    2.3,
    27.6,
    0.5,
  );
  return assemble([
    { geometry: mesh(side), color: 0x8a5a32 },
    { geometry: mesh(deck), color: 0xa98755 },
    { geometry: mesh(trim), color: 0xd8b45a },
    { geometry: box(6.9, 2.2, 3.8, 0, 6.7, -12.6), color: 0x7a5230 },
    { geometry: box(6.1, 0.9, 0.2, 0, 6.6, -14.95), color: 0xf2cf7a },
    {
      geometry: tube(0.1, 0.24, 9, 6, 0, 7.4, 19, [1.2, 0, 0]),
      color: 0x6a4a28,
    },
    ...masts,
    ...ports,
    { geometry: pennant, color: 0xffffff, team: 1, cloth: 0.45 },
  ]);
}

function rowingBoat(): THREE.BufferGeometry {
  return assemble([
    {
      geometry: tube(1.25, 0.75, 0.9, 8, 0, 0.35, 0).scale(1, 1, 2.7),
      color: 0x73502c,
    },
    {
      geometry: tube(1.12, 1.12, 0.06, 8, 0, 0.3, 0, undefined, false).scale(
        1,
        1,
        2.7,
      ),
      color: 0x9b7a4b,
    },
    ...[-1, 1].flatMap((side): Part[] =>
      [-1.4, 0, 1.4].map((z): Part => ({
        geometry: box(2.6, 0.06, 0.12, side * 2.1, 0.62, z, [
          0,
          0,
          side * -0.22,
        ]),
        color: 0xa98a5a,
        limb: { y: 0.8, z, swing: 0.5 },
      })),
    ),
  ]);
}

/** Leans against a wall: tip it with `fall`. */
export const LADDER_HEIGHT = 12;

function ladder(): THREE.BufferGeometry {
  const h = LADDER_HEIGHT;
  return assemble([
    { geometry: box(0.12, h, 0.12, -0.42, h / 2, 0), color: 0x8a6a40 },
    { geometry: box(0.12, h, 0.12, 0.42, h / 2, 0), color: 0x8a6a40 },
    ...Array.from({ length: 22 }, (_, index): Part => ({
      geometry: box(0.84, 0.09, 0.09, 0, ((index + 0.5) * h) / 22, 0),
      color: 0x9c7a4c,
    })),
  ]);
}

/** Height of the platform of a siege tower, where the drawbridge hangs. */
export const TOWER_DECK = 10.4;

/** A timber tower on wheels, clad in raw hides, taller than a curtain wall. */
function siegeTower(): THREE.BufferGeometry {
  const storeys = [0, 1, 2, 3].map((floor) => ({
    y: 1.1 + floor * 3.1,
    half: 2.35 - floor * 0.16,
  }));
  return assemble([
    { geometry: box(5.6, 0.45, 5.9, 0, 0.95, 0), color: 0x86633a },
    ...[-1, 1].flatMap((side): Part[] =>
      [-2.1, 0, 2.1].map((z): Part => ({
        geometry: tube(
          0.85,
          0.85,
          0.34,
          10,
          side * 2.95,
          0.85,
          z,
          [0, 0, Math.PI / 2],
          false,
        ),
        color: 0x4a3320,
      })),
    ),
    ...storeys.flatMap(({ y, half }, floor): Part[] => [
      // Hides on three sides; the back is open, with ladders inside.
      {
        geometry: box(0.16, 2.9, half * 2, -half, y + 1.55, 0),
        color: floor % 2 ? 0xb98a5e : 0xa87a50,
      },
      {
        geometry: box(0.16, 2.9, half * 2, half, y + 1.55, 0),
        color: floor % 2 ? 0xb08257 : 0xbd9166,
      },
      {
        geometry: box(half * 2, 2.9, 0.16, 0, y + 1.55, half),
        color: floor % 2 ? 0xb4875c : 0xa4764a,
      },
      { geometry: box(half * 2.1, 0.2, half * 2.1, 0, y, 0), color: 0x8f6a40 },
      ...[-1, 1].flatMap((a): Part[] =>
        [-1, 1].map((b): Part => ({
          geometry: box(0.3, 3.2, 0.3, a * half, y + 1.6, b * half),
          color: 0x7a5733,
        })),
      ),
      {
        geometry: box(0.7, 0.5, 0.1, 0, y + 1.9, half + 0.12),
        color: 0x1a120a,
      },
    ]),
    // The fighting deck with its drawbridge towards the wall.
    {
      geometry: box(4.4, 0.24, 4.4, 0, TOWER_DECK + 3.1, 0),
      color: 0x6f5030,
    },
    {
      geometry: box(3, 0.18, 4.6, 0, TOWER_DECK + 0.4, 4.2, [0.08, 0, 0]),
      color: 0x8b6a42,
    },
    ...[-1, 1].map((side): Part => ({
      geometry: box(0.16, 1.1, 4.4, side * 2.15, TOWER_DECK + 3.7, 0),
      color: 0x7a5636,
    })),
    {
      geometry: box(2.6, 1.7, 0.07, 0, TOWER_DECK - 1.6, 2.35),
      color: CLOTH,
      team: 1,
    },
  ]);
}

/** An iron-shod beam under a pitched roof, pushed against the gate. */
function batteringRam(): THREE.BufferGeometry {
  return assemble([
    ...[-1, 1].flatMap((side): Part[] => [
      {
        geometry: box(0.16, 2.5, 6.4, side * 0.86, 3.05, 0, [
          0,
          0,
          side * 0.86,
        ]),
        color: 0xa87c50,
      },
      ...[-2.4, 0, 2.4].flatMap((z): Part[] => [
        { geometry: box(0.24, 2.4, 0.24, side * 1.5, 1.4, z), color: 0x7a5733 },
        {
          geometry: tube(
            0.55,
            0.55,
            0.26,
            9,
            side * 1.75,
            0.55,
            z,
            [0, 0, Math.PI / 2],
            false,
          ),
          color: 0x4a3320,
        },
      ]),
    ]),
    {
      geometry: tube(0.34, 0.34, 7.6, 8, 0, 1.55, 0.8, [Math.PI / 2, 0, 0]),
      color: 0x6a4a2a,
    },
    {
      geometry: cone(0.46, 1, 8, 0, 1.55, 5.05, [Math.PI / 2, 0, 0]),
      color: DARK_STEEL,
    },
    {
      geometry: tube(0.4, 0.4, 0.3, 8, 0, 1.55, 4.4, [Math.PI / 2, 0, 0]),
      color: STEEL,
    },
  ]);
}

/** A wooden shield on props: archers shoot from behind it. */
function mantlet(): THREE.BufferGeometry {
  return assemble([
    { geometry: box(2.3, 1.9, 0.14, 0, 1, 0, [-0.2, 0, 0]), color: 0xa67a4e },
    { geometry: box(2.4, 0.14, 0.18, 0, 1.5, 0.02), color: 0x7a5733 },
    { geometry: box(2.4, 0.14, 0.18, 0, 0.6, 0.18), color: 0x7a5733 },
    ...[-0.8, 0.8].map((x): Part => ({
      geometry: box(0.12, 1.7, 0.12, x, 0.75, -0.55, [0.75, 0, 0]),
      color: 0x7a5733,
    })),
  ]);
}

function grassTuft(): THREE.BufferGeometry {
  const blades = Array.from({ length: 6 }, (_, index): Part => {
    const angle = index * 1.05;
    const [sx, cz] = [Math.sin(angle), Math.cos(angle)];
    const [x, z] = [sx * 0.15, cz * 0.15];
    const tip = [x + sx * 0.18, 0.42 + (index % 3) * 0.13, z + cz * 0.18];
    // Both faces are drawn with an upward normal, so blades never go black.
    const left = [x - cz * 0.05, 0, z + sx * 0.05];
    const right = [x + cz * 0.05, 0, z - sx * 0.05];
    const blade = new THREE.BufferGeometry();
    blade.setAttribute(
      'position',
      new THREE.BufferAttribute(
        new Float32Array([
          ...left,
          ...right,
          ...tip,
          ...right,
          ...left,
          ...tip,
        ]),
        3,
      ),
    );
    blade.setAttribute(
      'normal',
      new THREE.BufferAttribute(
        new Float32Array(Array.from({ length: 6 }, () => [0, 1, 0]).flat()),
        3,
      ),
    );
    return {
      geometry: blade,
      color: index % 2 ? 0xa3ad62 : 0x8d9c52,
      cloth: 0.5,
    };
  });
  return assemble(blades);
}

function bush(): THREE.BufferGeometry {
  return assemble([
    { geometry: ball(0.8, 0, 0.5, 0, [1.1, 0.75, 1], 1), color: 0x5c7437 },
    { geometry: ball(0.6, 0.7, 0.42, 0.2, [1, 0.75, 1], 1), color: 0x6b8340 },
    { geometry: ball(0.55, -0.6, 0.4, 0.35, [1, 0.8, 1], 1), color: 0x4f6630 },
  ]);
}

function rock(): THREE.BufferGeometry {
  return assemble([
    { geometry: ball(0.6, 0, 0.14, 0, [1.2, 0.62, 0.9]), color: 0x9a968a },
    { geometry: ball(0.36, 0.7, 0.08, 0.25, [1, 0.7, 1.1]), color: 0x878377 },
  ]);
}

const BUILDERS = {
  infantry: footSoldier,
  guard: royalGuard,
  archer,
  gunner,
  townsfolk,
  cavalry: cavalryman,
  king: kingOnHorse,
  packHorse,
  banner,
  cannon,
  wagon,
  tent,
  keg: barrelKeg,
  gabion,
  broadleaf,
  pine,
  grass: grassTuft,
  bush,
  rock,
  ship,
  rowingBoat,
  ladder,
  siegeTower,
  batteringRam,
  mantlet,
} as const;

export type ModelName = keyof typeof BUILDERS;

/** Models are built once per scene and shared by all of its crowds. */
export class ModelLibrary {
  private readonly built = new Map<ModelName, THREE.BufferGeometry>();

  get(name: ModelName): THREE.BufferGeometry {
    let geometry = this.built.get(name);
    if (!geometry) {
      geometry = BUILDERS[name]();
      this.built.set(name, geometry);
    }
    return geometry;
  }

  dispose(): void {
    for (const geometry of this.built.values()) geometry.dispose();
    this.built.clear();
  }
}
