import type { Castle, SiegeRoundReport } from '@empire/domain';

/** Everything here draws in a 1000 x 500 SVG; the ground line is y = 410. */
export const VIEW_W = 1000;
export const VIEW_H = 500;
export const GROUND = 410;
const WALL_FACE_X = 572;

export interface SkyPalette {
  top: string;
  mid: string;
  low: string;
  /** 0 (bright day) to 1 (dark night): drives windows, torches and stars. */
  night: number;
  sunX: number;
  sunY: number;
  sunVisible: boolean;
  moonX: number;
  moonY: number;
  moonVisible: boolean;
}

/** Colour stops over one day: 0 is midnight, 0.5 is noon. */
const DAY_STOPS: readonly {
  t: number;
  top: string;
  mid: string;
  low: string;
}[] = [
  { t: 0, top: '#05091a', mid: '#0d1630', low: '#1b2a4d' },
  { t: 0.2, top: '#1f2c4f', mid: '#8a5a72', low: '#e29a6a' },
  { t: 0.3, top: '#3d6aa5', mid: '#86b0d6', low: '#e8d9b8' },
  { t: 0.5, top: '#3f78b8', mid: '#8dbbe0', low: '#d9ecf3' },
  { t: 0.7, top: '#3a5f9a', mid: '#b9a2a0', low: '#f2c48a' },
  { t: 0.8, top: '#262a58', mid: '#a24f6a', low: '#f19558' },
  { t: 0.9, top: '#0e1530', mid: '#25305a', low: '#4a4a72' },
  { t: 1, top: '#05091a', mid: '#0d1630', low: '#1b2a4d' },
];

function hexToRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function mix(a: string, b: string, amount: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const channel = (x: number, y: number): number =>
    Math.round(x + (y - x) * amount);
  return `rgb(${channel(ar, br)}, ${channel(ag, bg)}, ${channel(ab, bb)})`;
}

/**
 * The sky at a time of day (0-1, wrapping): colours blend between dawn, noon,
 * dusk and night, and the sun and moon follow arcs across the sky.
 */
export function skyAt(time: number, weather: string = 'CLEAR'): SkyPalette {
  const t = ((time % 1) + 1) % 1;
  let from = DAY_STOPS[0]!;
  let to = DAY_STOPS[1]!;
  for (let index = 0; index < DAY_STOPS.length - 1; index += 1) {
    if (t >= DAY_STOPS[index]!.t && t <= DAY_STOPS[index + 1]!.t) {
      from = DAY_STOPS[index]!;
      to = DAY_STOPS[index + 1]!;
      break;
    }
  }
  const amount = (t - from.t) / Math.max(0.0001, to.t - from.t);
  // Bad weather greys and darkens the sky.
  const gloom =
    weather === 'STORM'
      ? 0.55
      : weather === 'RAIN' || weather === 'SNOW'
        ? 0.35
        : 0;
  const grey = (color: string): string =>
    gloom > 0 ? mixRgb(color, '#4a4f58', gloom) : color;
  const daylight = Math.max(
    0,
    Math.min(1, Math.sin((t - 0.25) * Math.PI * 2) * 1.4 + 0.2),
  );
  const sunU = (t - 0.2) / 0.6;
  const moonT = (t + 0.5) % 1;
  const moonU = (moonT - 0.2) / 0.6;
  return {
    top: grey(mix(from.top, to.top, amount)),
    mid: grey(mix(from.mid, to.mid, amount)),
    low: grey(mix(from.low, to.low, amount)),
    night: 1 - daylight,
    sunX: 70 + sunU * 860,
    sunY: 335 - Math.sin(Math.max(0, Math.min(1, sunU)) * Math.PI) * 270,
    sunVisible: sunU >= -0.05 && sunU <= 1.05,
    moonX: 70 + moonU * 860,
    moonY: 335 - Math.sin(Math.max(0, Math.min(1, moonU)) * Math.PI) * 250,
    moonVisible: moonU >= -0.05 && moonU <= 1.05,
  };
}

function mixRgb(color: string, hex: string, amount: number): string {
  const parts = color.match(/\d+/g)?.map(Number) ?? [0, 0, 0];
  const [br, bg, bb] = hexToRgb(hex);
  const channel = (x: number, y: number): number =>
    Math.round(x + (y - x) * amount);
  return `rgb(${channel(parts[0] ?? 0, br)}, ${channel(parts[1] ?? 0, bg)}, ${channel(parts[2] ?? 0, bb)})`;
}

export function SiegeDefs() {
  return (
    <defs>
      <pattern
        id="sg2-stone"
        width="26"
        height="14"
        patternUnits="userSpaceOnUse"
      >
        <rect width="26" height="14" fill="var(--sg2-stone)" />
        <path
          d="M0 0.5H26M0 7.5H26M13 0V7M6 7V14M20 7V14"
          stroke="rgba(0,0,0,0.22)"
          strokeWidth="1"
          fill="none"
        />
      </pattern>
      <linearGradient id="sg2-ground" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#4a4a2c" />
        <stop offset="1" stopColor="#1d1b10" />
      </linearGradient>
      <radialGradient id="sg2-glow">
        <stop offset="0" stopColor="#ffd98a" stopOpacity="0.9" />
        <stop offset="1" stopColor="#ffb347" stopOpacity="0" />
      </radialGradient>
      <g id="sg2-soldier">
        <circle cx="0" cy="-10" r="2.7" fill="#e0c8a0" />
        <path d="M-3 -12.6a3 3 0 0 1 6 0z" fill="#9aa0aa" />
        <rect
          x="-2.6"
          y="-7.4"
          width="5.2"
          height="7"
          rx="1"
          fill="currentColor"
        />
        <path d="M-1.6 -0.4V4M1.6 -0.4V4" stroke="#2a2118" strokeWidth="1.6" />
        <path d="M4.2 -17V3" stroke="#cfc7aa" strokeWidth="1" />
        <path d="M4.2 -17l-1.2 3.2h2.4z" fill="#d7dbe0" />
      </g>
      <g id="sg2-defender">
        <circle cx="0" cy="-10" r="2.7" fill="#e0c8a0" />
        <path d="M-3.2 -11.6h6.4l-1 -3.4h-4.4z" fill="#8d939e" />
        <rect
          x="-2.6"
          y="-7.4"
          width="5.2"
          height="7.4"
          rx="1"
          fill="currentColor"
        />
        <path d="M-4.4 -16V0" stroke="#cfc7aa" strokeWidth="1" />
        <path d="M-4.4 -16l-1.2 3.2h2.4z" fill="#d7dbe0" />
      </g>
      <g id="sg2-tree">
        <rect x="-2" y="-8" width="4" height="10" fill="#3b2a1a" />
        <path d="M0 -44L-14 -14H14z" fill="#1f3d27" />
        <path d="M0 -34L-17 -6H17z" fill="#27502f" />
        <path d="M0 -24L-20 2H20z" fill="#2e5e37" />
      </g>
      <g id="sg2-tent">
        <path d="M-26 0L0 -34L26 0z" fill="#d6cdb0" />
        <path d="M-26 0L0 -34L-8 0z" fill="rgba(0,0,0,0.16)" />
        <path d="M-6 0L0 -14L6 0z" fill="#241c12" />
        <path d="M0 -34V-48" stroke="#cfc7aa" strokeWidth="1.2" />
        <path
          className="sg2-flutter"
          d="M0 -48l14 3-14 4z"
          fill="currentColor"
        />
      </g>
      <g id="sg2-barrel">
        <ellipse cx="0" cy="0" rx="6" ry="7.4" fill="#6b4a2a" />
        <path d="M-6 -3H6M-6 3H6" stroke="#2a2118" strokeWidth="1.3" />
      </g>
      <g id="sg2-cannon">
        <circle
          cx="0"
          cy="-10"
          r="11"
          fill="#4a3320"
          stroke="#a9825a"
          strokeWidth="2.4"
        />
        <g stroke="#a9825a" strokeWidth="1.2">
          <path d="M0 -21V1M-11 -10H11M-7.8 -17.8L7.8 -2.2M-7.8 -2.2L7.8 -17.8" />
        </g>
        <circle cx="0" cy="-10" r="2.6" fill="#a9825a" />
        <rect
          x="-10"
          y="-18"
          width="22"
          height="9"
          fill="#5b4430"
          stroke="#1f1710"
        />
        <g transform="rotate(-7 4 -17)">
          <rect
            x="-8"
            y="-25"
            width="56"
            height="12"
            rx="5"
            fill="#707683"
            stroke="#15161a"
            strokeWidth="1.4"
          />
          <rect
            x="-8"
            y="-25"
            width="56"
            height="4.5"
            rx="2.2"
            fill="rgba(255,255,255,0.28)"
          />
          <rect
            x="44"
            y="-27"
            width="7"
            height="16"
            rx="2"
            fill="#555b67"
            stroke="#15161a"
            strokeWidth="1.2"
          />
        </g>
      </g>
    </defs>
  );
}

export function Sky({
  palette,
  weather,
}: {
  palette: SkyPalette;
  weather: string;
}) {
  const overcast =
    weather === 'RAIN' || weather === 'STORM' || weather === 'SNOW';
  const cloudColor =
    palette.night > 0.6 ? '#9aa4c0' : overcast ? '#8a919c' : '#ffffff';
  return (
    <g>
      <defs>
        <linearGradient id="sg2-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={palette.top} />
          <stop offset="0.6" stopColor={palette.mid} />
          <stop offset="1" stopColor={palette.low} />
        </linearGradient>
      </defs>
      <rect width={VIEW_W} height={GROUND} fill="url(#sg2-sky)" />
      <g
        style={{
          opacity: Math.max(0, Math.min(1, (palette.night - 0.45) * 2.2)),
        }}
      >
        {Array.from({ length: 52 }, (_, index) => (
          <circle
            key={index}
            cx={(index * 197) % VIEW_W}
            cy={14 + ((index * 83) % 230)}
            r={index % 5 === 0 ? 1.7 : 1}
            fill="#e8eeff"
            opacity={0.5 + (index % 4) * 0.12}
          />
        ))}
      </g>
      {palette.sunVisible ? (
        <g transform={`translate(${palette.sunX} ${palette.sunY})`}>
          <circle
            r="80"
            fill="url(#sg2-glow)"
            opacity={overcast ? 0.25 : 0.75}
          />
          <circle
            r="26"
            fill={palette.sunY > 260 ? '#ffb15e' : '#fff3c4'}
            opacity={overcast ? 0.55 : 1}
          />
        </g>
      ) : null}
      {palette.moonVisible ? (
        <g transform={`translate(${palette.moonX} ${palette.moonY})`}>
          <circle r="46" fill="#dfe6ff" opacity={overcast ? 0.05 : 0.16} />
          <circle r="19" fill="#eef1ff" opacity={overcast ? 0.5 : 1} />
          <circle cx="-7" cy="-3" r="19" fill={palette.top} opacity="0.55" />
          <circle cx="6" cy="5" r="2.4" fill="#c9cfe6" opacity="0.6" />
        </g>
      ) : null}
      {[0, 1, 2].map((cloud) => (
        <g
          key={cloud}
          className={`sg2-cloud sg2-cloud-${cloud}`}
          opacity={overcast ? 0.8 : palette.night > 0.6 ? 0.2 : 0.55}
        >
          <ellipse cx="0" cy="0" rx="60" ry="13" fill={cloudColor} />
          <ellipse cx="-30" cy="-9" rx="32" ry="12" fill={cloudColor} />
          <ellipse cx="22" cy="-12" rx="38" ry="14" fill={cloudColor} />
        </g>
      ))}
      <g
        fill="none"
        stroke="#1b1b24"
        strokeWidth="1.4"
        opacity={palette.night > 0.5 || overcast ? 0 : 0.6}
      >
        {[0, 1, 2].map((bird) => (
          <path
            key={bird}
            className={`sg2-bird sg2-bird-${bird}`}
            d="M0 0q5 -6 10 0q5 -6 10 0"
          />
        ))}
      </g>
    </g>
  );
}

/** Rain, snow and lightning drawn over the whole scene. */
export function WeatherFx({ weather }: { weather: string }) {
  if (weather === 'RAIN' || weather === 'STORM') {
    const count = weather === 'STORM' ? 110 : 70;
    return (
      <g pointerEvents="none">
        {Array.from({ length: count }, (_, index) => (
          <path
            key={index}
            className="sg2-raindrop"
            d="M0 0l-5 16"
            stroke="rgba(190,205,230,0.55)"
            strokeWidth="1.2"
            style={{
              ['--x' as string]: `${(index * 37) % VIEW_W}px`,
              animationDelay: `${((index * 53) % 100) / 100}s`,
              animationDuration: `${weather === 'STORM' ? 0.55 : 0.8}s`,
            }}
          />
        ))}
        {weather === 'STORM' ? (
          <rect
            className="sg2-lightning"
            width={VIEW_W}
            height={VIEW_H}
            fill="#e6eeff"
          />
        ) : null}
      </g>
    );
  }
  if (weather === 'SNOW') {
    return (
      <g pointerEvents="none">
        {Array.from({ length: 70 }, (_, index) => (
          <circle
            key={index}
            className="sg2-snowflake"
            r={1.2 + (index % 3) * 0.7}
            fill="#f4f8ff"
            style={{
              transform: `translate(${(index * 71) % VIEW_W}px, ${-20}px)`,
              animationDelay: `${((index * 47) % 100) / 18}s`,
              animationDuration: `${4 + (index % 5)}s`,
            }}
          />
        ))}
      </g>
    );
  }
  if (weather === 'HEAT') {
    return (
      <rect
        className="sg2-heat"
        width={VIEW_W}
        height={GROUND}
        fill="rgba(255,190,90,0.08)"
        pointerEvents="none"
      />
    );
  }
  return null;
}

export function Landscape({ night }: { night: number }) {
  const shade = 1 - night * 0.58;
  return (
    <g style={{ filter: `brightness(${shade})` }}>
      <path
        d="M0 330L90 270L170 312L290 236L400 318L520 262L640 322L760 250L880 316L1000 270V420H0z"
        fill="#3d4a5a"
      />
      <path
        d="M290 236l22 24-14-3-8 14-12-12-14 4z M760 250l20 22-12-2-8 12-10-10-12 4z"
        fill="#e8eef5"
        opacity="0.7"
      />
      <path
        d="M0 380C120 340 220 372 340 352C470 330 560 372 700 350C820 332 920 360 1000 346V420H0z"
        fill="#2f4a2a"
      />
      {[40, 90, 150, 440, 930, 975].map((x, index) => (
        <use
          key={x}
          href="#sg2-tree"
          x={x}
          y={372 + (index % 3) * 7}
          transform={`scale(${0.9 + (index % 3) * 0.2})`}
          style={{ transformOrigin: `${x}px 380px` }}
        />
      ))}
      <rect
        y={GROUND}
        width={VIEW_W}
        height={VIEW_H - GROUND}
        fill="url(#sg2-ground)"
      />
      <path
        d="M0 438C200 430 330 448 520 440C700 432 860 448 1000 440"
        stroke="rgba(0,0,0,0.25)"
        strokeWidth="2"
        fill="none"
      />
    </g>
  );
}

export function Flame({
  x,
  y,
  size = 1,
}: {
  x: number;
  y: number;
  size?: number;
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <path
        className="sg2-flame"
        d="M0 0C-8 -8 -6 -18 0 -26C6 -18 8 -8 0 0z"
        fill="#ff8a2a"
      />
      <path
        className="sg2-flame sg2-flame-2"
        d="M0 0C-4 -4 -3 -10 0 -15C3 -10 4 -4 0 0z"
        fill="#ffe08a"
      />
    </g>
  );
}

interface CastleArtProps {
  castle: Castle;
  wall: number;
  garrison: number;
  flagColor: string;
  whiteFlag: boolean;
  /** Colour of the new owner's banner once the castle is taken. */
  capturedColor: string | null;
  night: number;
  /** Plays once per turn so the wall shakes on impact. */
  shakeKey: number;
  shaking: boolean;
}

export function CastleArt({
  castle,
  wall,
  garrison,
  flagColor,
  whiteFlag,
  capturedColor,
  night,
  shakeKey,
  shaking,
}: CastleArtProps) {
  const scale =
    castle.tier === 'CITADEL' ? 1.12 : castle.tier === 'FORTRESS' ? 1 : 0.88;
  const damage = (100 - wall) / 100;
  const defenders = Math.max(3, Math.min(18, Math.round(garrison / 520)));
  const banner = capturedColor ?? (whiteFlag ? '#f7f4ea' : flagColor);
  const lit = 0.25 + night * 0.75;
  return (
    <g transform={`translate(${WALL_FACE_X - 6} ${GROUND}) scale(${scale})`}>
      <g key={shakeKey} className={shaking ? 'sg2-shake' : undefined}>
        {/* keep */}
        <rect
          x="116"
          y="-228"
          width="140"
          height="130"
          fill="url(#sg2-stone)"
        />
        <rect
          x="116"
          y="-228"
          width="140"
          height="130"
          fill="rgba(0,0,0,0.18)"
        />
        <path d="M108 -228L186 -292L264 -228z" fill="#7a3b30" />
        <path d="M108 -228L186 -292L186 -228z" fill="rgba(0,0,0,0.18)" />
        {[150, 186, 222].map((wx) => (
          <rect
            key={wx}
            x={wx - 5}
            y="-196"
            width="10"
            height="20"
            rx="5"
            fill="#0d0a07"
          />
        ))}
        {[150, 186, 222].map((wx) => (
          <rect
            key={`l${wx}`}
            className="sg2-window"
            x={wx - 5}
            y="-196"
            width="10"
            height="20"
            rx="5"
            fill="#ffc861"
            opacity={lit * 0.85}
          />
        ))}
        {castle.tier === 'CITADEL' ? (
          <>
            <rect
              x="176"
              y="-300"
              width="56"
              height="74"
              fill="url(#sg2-stone)"
            />
            <path d="M170 -300L204 -346L238 -300z" fill="#6b3a30" />
          </>
        ) : null}

        {/* left tower */}
        <rect x="0" y="-172" width="64" height="172" fill="url(#sg2-stone)" />
        <path d="M-8 -172L32 -232L72 -172z" fill="#8a3f33" />
        <path d="M-8 -172L32 -232L32 -172z" fill="rgba(0,0,0,0.2)" />
        {[-120, -80, -40].map((ty) => (
          <rect
            key={ty}
            x="28"
            y={ty}
            width="8"
            height="18"
            rx="3"
            fill="#0d0a07"
          />
        ))}

        {/* curtain wall */}
        <rect x="64" y="-108" width="188" height="108" fill="url(#sg2-stone)" />
        {Array.from({ length: 12 }, (_, index) => (
          <rect
            key={index}
            x={66 + index * 16}
            y="-118"
            width="9"
            height="10"
            fill="#9a9482"
          />
        ))}
        <rect x="64" y="-108" width="188" height="6" fill="rgba(0,0,0,0.25)" />

        {/* gatehouse */}
        <rect x="128" y="-142" width="60" height="142" fill="url(#sg2-stone)" />
        <rect
          x="128"
          y="-142"
          width="60"
          height="142"
          fill="rgba(0,0,0,0.12)"
        />
        {Array.from({ length: 4 }, (_, index) => (
          <rect
            key={index}
            x={130 + index * 15}
            y="-152"
            width="9"
            height="10"
            fill="#9a9482"
          />
        ))}
        <path d="M144 0V-46a14 14 0 0 1 28 0V0z" fill="#0f0c08" />
        <path
          d="M148 -46V0M154 -49V0M160 -50V0M166 -49V0M172 -46V0"
          stroke="#4a4338"
          strokeWidth="1.6"
        />
        <path
          d="M144 -34H172M144 -22H172M144 -10H172"
          stroke="#4a4338"
          strokeWidth="1.2"
        />
        <path d="M138 0H178L188 14H128z" fill="#5a4026" />
        <Flame x={132} y={-52} size={0.8} />
        <Flame x={184} y={-52} size={0.8} />
        <circle
          cx="132"
          cy="-62"
          r="26"
          fill="url(#sg2-glow)"
          opacity={lit * 0.7}
        />
        <circle
          cx="184"
          cy="-62"
          r="26"
          fill="url(#sg2-glow)"
          opacity={lit * 0.7}
        />

        {/* right tower */}
        <rect x="252" y="-188" width="66" height="188" fill="url(#sg2-stone)" />
        <path d="M244 -188L285 -252L326 -188z" fill="#8a3f33" />
        <path d="M244 -188L285 -252L285 -188z" fill="rgba(0,0,0,0.2)" />
        {[-140, -100, -60].map((ty) => (
          <rect
            key={ty}
            x="281"
            y={ty}
            width="8"
            height="18"
            rx="3"
            fill="#0d0a07"
          />
        ))}
        <rect
          className="sg2-window"
          x="280"
          y="-100"
          width="10"
          height="18"
          rx="4"
          fill="#ffc861"
          opacity={lit * 0.85}
        />

        {/* the banner on the keep */}
        <g>
          <path d="M186 -292V-330" stroke="#d8d1bd" strokeWidth="2.4" />
          <path
            className="sg2-flag"
            d="M186 -330L232 -320L186 -308z"
            fill={banner}
            stroke="rgba(0,0,0,0.25)"
          />
        </g>

        {/* defenders on the wall */}
        {Array.from({ length: defenders }, (_, index) => (
          <use
            key={index}
            className="sg2-bob"
            style={{
              animationDelay: `${(index % 6) * 0.17}s`,
              color: capturedColor ?? flagColor,
            }}
            href="#sg2-defender"
            x={72 + index * (170 / Math.max(1, defenders - 1))}
            y={-118}
          />
        ))}

        {/* damage */}
        <g
          className="sg2-cracks"
          style={{ opacity: Math.min(1, damage * 1.5) }}
          stroke="#17130d"
          strokeWidth="2"
          fill="none"
        >
          <path d="M80 -98l14 24-9 16 16 26" />
          <path d="M190 -102l-12 30 14 18-8 28" />
          <path d="M228 -80l-9 22 12 20" />
          <path d="M20 -140l10 30-9 18" />
          <path d="M300 -150l-8 26 10 20" />
        </g>
        {damage > 0.4 ? (
          <g>
            <path
              d="M84 0L92 -62L112 -88L132 -112L152 -66L164 0z"
              fill="#0d0a07"
            />
            <path
              d="M70 0l12 -12 14 12zM150 0l12 -16 14 16zM104 0l10 -8 10 8z"
              fill="#6f6a5a"
            />
            <path
              d="M100 -60l7 8M120 -84l6 9M142 -76l-6 10"
              stroke="#3a352a"
              strokeWidth="2"
            />
          </g>
        ) : null}
        {damage > 0.55 ? (
          <>
            <Flame x={32} y={-176} size={1.5} />
            <Flame x={285} y={-192} size={1.4} />
            <Flame x={96} y={-112} size={1.1} />
            <g className="sg2-smoke-col" opacity="0.5">
              <ellipse cx="32" cy="-210" rx="14" ry="10" fill="#333" />
              <ellipse cx="40" cy="-240" rx="20" ry="13" fill="#3a3a3a" />
              <ellipse cx="52" cy="-276" rx="26" ry="16" fill="#444" />
            </g>
          </>
        ) : null}
      </g>
    </g>
  );
}

interface CampProps {
  men: number;
  cannons: number;
  ammo: number;
  color: string;
  /** Changes every bombardment so the guns recoil again. */
  fireKey: number;
  firing: boolean;
  night: number;
}

/** Positions of the guns on the field (shared with the shot animations). */
export function gunPositions(cannons: number): { x: number; y: number }[] {
  const shown = Math.max(1, Math.min(8, Math.round(cannons / 2)));
  return Array.from({ length: shown }, (_, index) => ({
    x: 330 + (index % 4) * 46 + (index >= 4 ? 18 : 0),
    y: GROUND + 6 + Math.floor(index / 4) * 22,
  }));
}

export function Camp({
  men,
  cannons,
  ammo,
  color,
  fireKey,
  firing,
  night,
}: CampProps) {
  const tents = Math.max(3, Math.min(8, Math.round(men / 14000) + 3));
  const ranks = Math.max(6, Math.min(44, Math.round(men / 1700)));
  const barrels = Math.max(0, Math.min(6, Math.ceil(ammo / 18)));
  const guns = gunPositions(cannons);
  return (
    <g>
      {Array.from({ length: tents }, (_, index) => (
        <use
          key={index}
          href="#sg2-tent"
          x={50 + (index % 4) * 62 + (index >= 4 ? 30 : 0)}
          y={GROUND + 8 + Math.floor(index / 4) * 26}
          style={{ color }}
        />
      ))}
      <g>
        <path d="M118 410V338" stroke="#d8d1bd" strokeWidth="2.4" />
        <path
          className="sg2-flag"
          d="M118 338l40 8-40 12z"
          fill={color}
          stroke="rgba(0,0,0,0.25)"
        />
      </g>
      {[96, 244].map((fx) => (
        <g key={fx}>
          <circle
            cx={fx}
            cy={GROUND + 18}
            r="30"
            fill="url(#sg2-glow)"
            opacity={0.25 + night * 0.6}
          />
          <Flame x={fx} y={GROUND + 22} size={0.9} />
          <path
            d="M-9 0h18"
            stroke="#3a2a18"
            strokeWidth="3"
            transform={`translate(${fx} ${GROUND + 23})`}
          />
        </g>
      ))}
      {Array.from({ length: ranks }, (_, index) => (
        <use
          key={index}
          href="#sg2-soldier"
          x={176 + (index % 11) * 13}
          y={GROUND + 14 + Math.floor(index / 11) * 10}
          style={{ color }}
          className="sg2-idle"
        />
      ))}
      {Array.from({ length: barrels }, (_, index) => (
        <use
          key={index}
          href="#sg2-barrel"
          x={300 - (index % 3) * 13}
          y={GROUND + 32 + Math.floor(index / 3) * 12}
        />
      ))}
      {guns.map((gun, index) => (
        <g
          key={`${index}-${fireKey}`}
          transform={`translate(${gun.x} ${gun.y})`}
        >
          <g
            className={firing ? 'sg2-recoil' : undefined}
            style={{ animationDelay: `${index * 0.18}s` }}
          >
            <use href="#sg2-cannon" />
          </g>
          {firing ? (
            <g
              style={{ animationDelay: `${index * 0.18}s` }}
              className="sg2-muzzle"
            >
              <path
                d="M50 -22l18 -8 -6 8 12 2 -14 6 10 8 -18 -4z"
                fill="#ffd36a"
              />
              <circle cx="56" cy="-20" r="9" fill="rgba(255,255,255,0.8)" />
            </g>
          ) : null}
        </g>
      ))}
    </g>
  );
}

interface FxProps {
  report: SiegeRoundReport | null;
  /** Increments every turn; remounts the animations. */
  turnKey: number;
  cannons: number;
  attackerColor: string;
  defenderColor: string;
  captured: boolean;
}

/** Per-turn effects: shots, storms, sorties, columns on the march. */
export function TurnFx({
  report,
  turnKey,
  cannons,
  attackerColor,
  defenderColor,
  captured,
}: FxProps) {
  if (!report) return null;
  const guns = gunPositions(cannons);
  const hits = [
    [584, 360],
    [590, 322],
    [586, 292],
    [592, 345],
    [588, 372],
    [594, 308],
    [586, 335],
    [590, 384],
  ] as const;
  return (
    <g key={turnKey}>
      {report.attackerAction === 'BOMBARD' &&
        guns.map((gun, index) => {
          const sx = gun.x + 54;
          const sy = gun.y - 26;
          const [hx, hy] = hits[index % hits.length]!;
          const delay = index * 0.18 + 0.12;
          return (
            <g key={index}>
              <g transform={`translate(${sx} ${sy})`}>
                <g
                  className="sg2-shot-x"
                  style={{
                    ['--dx' as string]: `${hx - sx}px`,
                    animationDelay: `${delay}s`,
                  }}
                >
                  <circle
                    className="sg2-shot-y"
                    r="4"
                    fill="#15151a"
                    stroke="#555"
                    style={{
                      ['--dy' as string]: `${hy - sy}px`,
                      ['--arc' as string]: '-70px',
                      animationDelay: `${delay}s`,
                    }}
                  />
                </g>
              </g>
              <g transform={`translate(${hx} ${hy})`}>
                <circle
                  className="sg2-boom"
                  r="26"
                  fill="url(#sg2-glow)"
                  style={{ animationDelay: `${delay + 0.85}s` }}
                />
                <ellipse
                  className="sg2-dust"
                  rx="30"
                  ry="18"
                  fill="rgba(200,190,170,0.75)"
                  style={{ animationDelay: `${delay + 0.85}s` }}
                />
                {[0, 1, 2, 3, 4].map((chip) => (
                  <rect
                    key={chip}
                    className="sg2-debris"
                    width="5"
                    height="5"
                    fill="#8d8878"
                    style={{
                      ['--cx' as string]: `${(chip - 2) * 9 - 12}px`,
                      animationDelay: `${delay + 0.85 + chip * 0.02}s`,
                    }}
                  />
                ))}
              </g>
              <circle
                className="sg2-smoke-puff"
                cx={sx}
                cy={sy}
                r="12"
                fill="rgba(235,235,235,0.7)"
                style={{ animationDelay: `${delay}s` }}
              />
            </g>
          );
        })}

      {report.attackerAction === 'STORM' && (
        <g>
          {[0, 1, 2].map((ladder) => (
            <g
              key={ladder}
              className="sg2-ladder"
              style={{ animationDelay: `${0.9 + ladder * 0.12}s` }}
            >
              <path
                d={`M${566 - ladder * 2} ${GROUND} l${14} ${-150 + ladder * 18}`}
                stroke="#8a6a40"
                strokeWidth="3"
                fill="none"
              />
              <path
                d={`M${576 - ladder * 2} ${GROUND} l${14} ${-150 + ladder * 18}`}
                stroke="#8a6a40"
                strokeWidth="3"
                fill="none"
              />
            </g>
          ))}
          {Array.from({ length: 16 }, (_, index) => (
            <g
              key={index}
              transform={`translate(${350 + (index % 4) * 12} ${GROUND + 6 + (index % 4) * 6})`}
            >
              <g
                className={
                  report.assault === 'SUCCEEDED'
                    ? 'sg2-run sg2-run-win'
                    : 'sg2-run sg2-run-lose'
                }
                style={{
                  ['--run' as string]: `${205 - (index % 4) * 6}px`,
                  ['--climb' as string]: `${-70 - (index % 3) * 22}px`,
                  animationDelay: `${(index % 8) * 0.09 + Math.floor(index / 8) * 0.3}s`,
                }}
              >
                <use href="#sg2-soldier" style={{ color: attackerColor }} />
              </g>
            </g>
          ))}
          <g transform="translate(588 330)">
            {[0, 1, 2, 3].map((spark) => (
              <path
                key={spark}
                className="sg2-spark"
                d="M0 0l8 -6M0 0l10 4M0 0l-6 8"
                stroke="#ffd36a"
                strokeWidth="2"
                transform={`translate(${spark * 8 - 12} ${spark * 10 - 14})`}
                style={{ animationDelay: `${1.6 + spark * 0.12}s` }}
              />
            ))}
          </g>
        </g>
      )}

      {report.attackerAction === 'BLOCKADE' && (
        <g>
          {Array.from({ length: 12 }, (_, index) => (
            <g
              key={index}
              transform={`translate(${470 + index * 8} ${GROUND + 4 + (index % 3) * 6})`}
            >
              <g
                className="sg2-patrol"
                style={{ animationDelay: `${index * 0.12}s` }}
              >
                <use href="#sg2-soldier" style={{ color: attackerColor }} />
              </g>
            </g>
          ))}
          {Array.from({ length: 9 }, (_, index) => (
            <path
              key={index}
              className="sg2-stake"
              d={`M${540 + index * 3} ${GROUND + 6}l1.5 -14l1.5 14z`}
              fill="#6b4a2a"
              style={{ animationDelay: `${0.3 + index * 0.1}s` }}
            />
          ))}
        </g>
      )}

      {(report.defenderAction === 'SORTIE' ||
        report.defenderAction === 'OPEN_BATTLE') && (
        <g>
          {Array.from({ length: 9 }, (_, index) => (
            <g
              key={index}
              transform={`translate(${700 + (index % 3) * 7} ${GROUND + (index % 3) * 6})`}
            >
              <g
                className="sg2-sortie"
                style={{ animationDelay: `${index * 0.07}s` }}
              >
                <use href="#sg2-defender" style={{ color: defenderColor }} />
              </g>
            </g>
          ))}
        </g>
      )}

      {report.defenderAction === 'REPAIR' && (
        <g transform={`translate(${586} ${GROUND})`} className="sg2-scaffold">
          <path
            d="M0 0V-110M26 0V-110M0 -30H26M0 -70H26M0 -108H26M0 0L26 -30M0 -40L26 -70"
            stroke="#8a6a40"
            strokeWidth="3"
            fill="none"
          />
          {[-30, -70, -108].map((y, index) => (
            <use
              key={y}
              className="sg2-hammer"
              href="#sg2-defender"
              x={13}
              y={y}
              style={{
                color: defenderColor,
                animationDelay: `${index * 0.2}s`,
              }}
            />
          ))}
        </g>
      )}

      {report.attackerAction === 'HOLD' && (
        <g transform={`translate(0 ${GROUND + 36})`}>
          <g className="sg2-wagon">
            <rect
              x="-60"
              y="-14"
              width="40"
              height="14"
              fill="#6b4a2a"
              stroke="#2a2118"
            />
            <use href="#sg2-barrel" x="-52" y="-18" />
            <use href="#sg2-barrel" x="-40" y="-18" />
            <use href="#sg2-barrel" x="-28" y="-18" />
            <circle cx="-54" cy="2" r="6" fill="#3a2a18" stroke="#a9825a" />
            <circle cx="-26" cy="2" r="6" fill="#3a2a18" stroke="#a9825a" />
          </g>
        </g>
      )}

      {report.reinforcementsArrived.length > 0 && (
        <g transform={`translate(0 ${GROUND + 4})`}>
          <g className="sg2-column">
            <path d="M60 -6V-62" stroke="#d8d1bd" strokeWidth="2.4" />
            <path
              className="sg2-flag"
              d="M60 -62l40 8-40 12z"
              fill={attackerColor}
            />
            {Array.from({ length: 26 }, (_, index) => (
              <use
                key={index}
                href="#sg2-soldier"
                x={(index % 9) * 11}
                y={Math.floor(index / 9) * 11}
                style={{ color: attackerColor }}
              />
            ))}
            <ellipse
              className="sg2-dust-trail"
              cx="-10"
              cy="4"
              rx="40"
              ry="8"
              fill="rgba(190,170,130,0.55)"
            />
          </g>
        </g>
      )}

      {report.reliefArrived && (
        <g transform={`translate(1080 ${GROUND + 2})`}>
          <g className="sg2-relief">
            {Array.from({ length: 14 }, (_, index) => (
              <use
                key={index}
                href="#sg2-defender"
                x={(index % 7) * 11}
                y={Math.floor(index / 7) * 11}
                style={{ color: defenderColor }}
              />
            ))}
            <path d="M30 -8V-60" stroke="#d8d1bd" strokeWidth="2.4" />
            <path
              className="sg2-flag"
              d="M30 -60l-34 8 34 12z"
              fill={defenderColor}
            />
          </g>
        </g>
      )}

      {captured && (
        <g>
          {Array.from({ length: 8 }, (_, index) => (
            <use
              key={index}
              className="sg2-bob"
              href="#sg2-soldier"
              x={640 + index * 18}
              y={GROUND - 118}
              style={{
                color: attackerColor,
                animationDelay: `${index * 0.13}s`,
              }}
            />
          ))}
        </g>
      )}
    </g>
  );
}
