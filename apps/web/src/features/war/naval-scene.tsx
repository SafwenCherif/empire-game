import { useEffect, useMemo, useRef, useState } from 'react';
import { Flame } from '../siege/siege-art.js';

interface NavalSceneProps {
  attackerName: string;
  attackerColor: string;
  defenderName: string;
  /** How many warships the fleet has. */
  ships: number;
  onDone: () => void;
}

type Phase = 'SAIL' | 'BOMBARD' | 'LAND' | 'DONE';

const SEA_Y = 250;
const SHORE_X = 640;
const WALL_X = 730;

const CAPTIONS: Record<Phase, string> = {
  SAIL: 'The fleet sails in under full canvas.',
  BOMBARD: 'Broadside! The ships bombard the sea walls.',
  LAND: 'Boats row for the beach and the troops storm ashore.',
  DONE: 'The coast is breached. The armies take the field.',
};

function shipPositions(
  count: number,
): { x: number; y: number; scale: number }[] {
  return Array.from({ length: count }, (_, index) => {
    const row = index % 2;
    const col = Math.floor(index / 2);
    return {
      x: 440 - col * 175 + (row === 1 ? 45 : 0),
      y: 318 + row * 82,
      scale: 0.88 + row * 0.1,
    };
  });
}

function Ship({ color, scale }: { color: string; scale: number }) {
  return (
    <g transform={`scale(${scale})`}>
      <g className="nv-bob">
        <path
          d="M-62 0H62L50 20H-54z"
          fill="#5a3b22"
          stroke="#24160c"
          strokeWidth="1.5"
        />
        <path d="M-60 6H60" stroke="#c9a15a" strokeWidth="2" />
        <rect
          x="-70"
          y="-14"
          width="26"
          height="16"
          fill="#6b4627"
          stroke="#24160c"
        />
        {[-34, -18, -2, 14, 30, 44].map((px) => (
          <rect key={px} x={px} y="8" width="7" height="6" fill="#0d0905" />
        ))}
        {[-26, 8, 40].map((mx, index) => (
          <g key={mx}>
            <path
              d={`M${mx} 0V${-84 + index * 8}`}
              stroke="#3b2a1a"
              strokeWidth="3.2"
            />
            <path
              className="nv-sail"
              d={`M${mx - 17} ${-76 + index * 8}Q${mx + 4} ${-64 + index * 8} ${mx + 17} ${-76 + index * 8}V${-22}Q${mx + 4} ${-14} ${mx - 17} ${-22}z`}
              fill={color}
              stroke="rgba(0,0,0,0.35)"
            />
            <path
              d={`M${mx} ${-76 + index * 8}V${-22}`}
              stroke="rgba(255,255,255,0.35)"
            />
            <path
              d={`M${mx - 17} -50H${mx + 17}`}
              stroke="rgba(255,255,255,0.3)"
            />
          </g>
        ))}
        <path d="M8 -92V-104" stroke="#d8d1bd" strokeWidth="1.6" />
        <path className="sg2-flag" d="M8 -104l22 5-22 6z" fill={color} />
        <path d="M62 2L84 -8" stroke="#3b2a1a" strokeWidth="2.4" />
      </g>
      <path
        d="M-70 20Q0 28 70 20"
        stroke="rgba(255,255,255,0.45)"
        strokeWidth="2"
        fill="none"
      />
    </g>
  );
}

export default function NavalScene({
  attackerName,
  attackerColor,
  defenderName,
  ships,
  onDone,
}: NavalSceneProps) {
  const [phase, setPhase] = useState<Phase>('SAIL');
  const [volley, setVolley] = useState(0);
  const timers = useRef<number[]>([]);
  const positions = useMemo(
    () => shipPositions(Math.max(2, Math.min(6, ships))),
    [ships],
  );

  useEffect(() => {
    timers.current = [
      window.setTimeout(() => setPhase('BOMBARD'), 4200),
      window.setTimeout(() => setPhase('LAND'), 11200),
      window.setTimeout(() => setPhase('DONE'), 16200),
    ];
    return () => {
      for (const timer of timers.current) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (phase !== 'BOMBARD' && phase !== 'LAND') return;
    const interval = window.setInterval(
      () => setVolley((value) => value + 1),
      1700,
    );
    return () => window.clearInterval(interval);
  }, [phase]);

  const skip = (): void => {
    for (const timer of timers.current) window.clearTimeout(timer);
    setPhase('DONE');
  };

  const bombarding = phase === 'BOMBARD' || phase === 'LAND';
  return (
    <div
      className="siege-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Naval assault"
    >
      <div className="siege-modal naval-modal">
        <header className="siege-header">
          <div>
            <span className="panel-kicker">NAVAL ASSAULT</span>
            <h2>{defenderName}&rsquo;s coast</h2>
          </div>
          <div className="siege-vs">
            <span style={{ color: attackerColor }}>{attackerName}</span>
            <em>attacks by sea</em>
          </div>
        </header>
        <div className="naval-stage">
          <svg
            viewBox="0 0 1000 500"
            className="sg2-svg"
            role="img"
            aria-label="Fleet bombarding a coastal city and landing troops"
          >
            <defs>
              <linearGradient id="nv-sky" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#3d6fb0" />
                <stop offset="0.7" stopColor="#a8c9e4" />
                <stop offset="1" stopColor="#f0dcb0" />
              </linearGradient>
              <linearGradient id="nv-sea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#2f7fa8" />
                <stop offset="1" stopColor="#12405f" />
              </linearGradient>
              <radialGradient id="sg2-glow">
                <stop offset="0" stopColor="#ffd98a" stopOpacity="0.9" />
                <stop offset="1" stopColor="#ffb347" stopOpacity="0" />
              </radialGradient>
              <pattern
                id="sg2-stone"
                width="26"
                height="14"
                patternUnits="userSpaceOnUse"
              >
                <rect width="26" height="14" fill="#9a9482" />
                <path
                  d="M0 0.5H26M0 7.5H26M13 0V7M6 7V14M20 7V14"
                  stroke="rgba(0,0,0,0.22)"
                  fill="none"
                />
              </pattern>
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
                <path
                  d="M-1.6 -0.4V4M1.6 -0.4V4"
                  stroke="#2a2118"
                  strokeWidth="1.6"
                />
                <path d="M4.2 -17V3" stroke="#cfc7aa" strokeWidth="1" />
              </g>
            </defs>
            <rect width="1000" height={SEA_Y} fill="url(#nv-sky)" />
            <circle cx="170" cy="120" r="30" fill="#fff6cc" />
            <circle
              cx="170"
              cy="120"
              r="80"
              fill="url(#sg2-glow)"
              opacity="0.5"
            />
            <g className="sg2-cloud sg2-cloud-0" opacity="0.7">
              <ellipse rx="60" ry="13" fill="#fff" />
              <ellipse cx="-30" cy="-9" rx="32" ry="12" fill="#fff" />
              <ellipse cx="22" cy="-12" rx="38" ry="14" fill="#fff" />
            </g>
            <g className="sg2-cloud sg2-cloud-1" opacity="0.6">
              <ellipse rx="60" ry="13" fill="#fff" />
              <ellipse cx="22" cy="-12" rx="38" ry="14" fill="#fff" />
            </g>

            <rect
              y={SEA_Y}
              width="1000"
              height={500 - SEA_Y}
              fill="url(#nv-sea)"
            />
            {[0, 1, 2, 3].map((wave) => (
              <path
                key={wave}
                className={`nv-wave nv-wave-${wave % 2}`}
                d={`M-100 ${SEA_Y + 40 + wave * 52}q50 -12 100 0t100 0t100 0t100 0t100 0t100 0t100 0t100 0t100 0t100 0t100 0t100 0`}
                stroke="rgba(255,255,255,0.28)"
                strokeWidth="2"
                fill="none"
              />
            ))}

            {/* the coast */}
            <path
              d={`M${SHORE_X} 500V330Q${SHORE_X + 10} 300 ${SHORE_X + 40} ${SEA_Y + 50}L1000 ${SEA_Y - 20}V500z`}
              fill="#d9c692"
            />
            <path
              d={`M${SHORE_X + 40} ${SEA_Y + 50}L1000 ${SEA_Y - 20}V${SEA_Y - 60}L${WALL_X - 20} ${SEA_Y - 40}z`}
              fill="#4f6b3a"
            />
            <rect
              x={WALL_X - 10}
              y="150"
              width="230"
              height="110"
              fill="url(#sg2-stone)"
            />
            {Array.from({ length: 13 }, (_, index) => (
              <rect
                key={index}
                x={WALL_X - 8 + index * 17.5}
                y="140"
                width="9"
                height="10"
                fill="#9a9482"
              />
            ))}
            {[0, 1].map((tower) => (
              <g key={tower}>
                <rect
                  x={WALL_X - 30 + tower * 215}
                  y="96"
                  width="46"
                  height="164"
                  fill="url(#sg2-stone)"
                />
                <path
                  d={`M${WALL_X - 38 + tower * 215} 96L${WALL_X - 7 + tower * 215} 48L${WALL_X + 24 + tower * 215} 96z`}
                  fill="#8a3f33"
                />
                <rect
                  x={WALL_X - 12 + tower * 215}
                  y="130"
                  width="8"
                  height="18"
                  rx="3"
                  fill="#0d0a07"
                />
              </g>
            ))}
            <path
              d={`M${WALL_X + 70} 260V214a22 22 0 0 1 44 0V260z`}
              fill="#0f0c08"
            />
            <rect
              x={WALL_X + 40}
              y="60"
              width="100"
              height="90"
              fill="url(#sg2-stone)"
              opacity="0.9"
            />
            <path
              d={`M${WALL_X + 32} 60L${WALL_X + 90} 14L${WALL_X + 148} 60z`}
              fill="#7a3b30"
            />
            {bombarding ? (
              <>
                <Flame x={WALL_X + 8} y={140} size={1.5} />
                <Flame x={WALL_X + 190} y={146} size={1.3} />
                <Flame x={WALL_X + 92} y={140} size={1} />
                <g className="sg2-smoke-col" opacity="0.5">
                  <ellipse
                    cx={WALL_X + 10}
                    cy="90"
                    rx="16"
                    ry="10"
                    fill="#333"
                  />
                  <ellipse
                    cx={WALL_X + 20}
                    cy="58"
                    rx="22"
                    ry="14"
                    fill="#3a3a3a"
                  />
                </g>
              </>
            ) : null}
            <path
              d={`M${WALL_X + 50} 150V120`}
              stroke="#d8d1bd"
              strokeWidth="2"
            />
            <path
              className="sg2-flag"
              d={`M${WALL_X + 50} 120l34 7-34 9z`}
              fill="#8a8672"
            />

            {/* the fleet */}
            {positions.map((pos, index) => (
              <g key={index} transform={`translate(${pos.x} ${pos.y})`}>
                <g
                  className="nv-sail-in"
                  style={{ animationDelay: `${index * 0.35}s` }}
                >
                  <Ship color={attackerColor} scale={pos.scale} />
                  {bombarding ? (
                    <g key={`v${volley}`}>
                      <g transform={`scale(${pos.scale})`}>
                        <g
                          className="sg2-muzzle"
                          style={{ animationDelay: `${index * 0.14}s` }}
                        >
                          <path
                            d="M56 6l16 -6 -4 8 10 3 -12 5 6 7 -14 -4z"
                            fill="#ffd36a"
                          />
                        </g>
                        <circle
                          className="sg2-smoke-puff"
                          cx="62"
                          cy="6"
                          r="13"
                          fill="rgba(235,235,235,0.75)"
                          style={{ animationDelay: `${index * 0.14}s` }}
                        />
                      </g>
                      <g transform={`translate(${60 * pos.scale} ${2})`}>
                        <g
                          className="sg2-shot-x"
                          style={{
                            ['--dx' as string]: `${WALL_X - 20 - pos.x - 60 * pos.scale}px`,
                            animationDelay: `${index * 0.14}s`,
                            animationDuration: '1.1s',
                          }}
                        >
                          <circle
                            className="sg2-shot-y"
                            r="4"
                            fill="#15151a"
                            style={{
                              ['--dy' as string]: `${150 + (index % 4) * 22 - pos.y}px`,
                              ['--arc' as string]: '-95px',
                              animationDelay: `${index * 0.14}s`,
                              animationDuration: '1.1s',
                            }}
                          />
                        </g>
                      </g>
                    </g>
                  ) : null}
                </g>
              </g>
            ))}
            {bombarding
              ? Array.from(
                  { length: Math.min(6, positions.length) },
                  (_, index) => (
                    <g
                      key={`i${volley}-${index}`}
                      transform={`translate(${WALL_X - 18} ${160 + (index % 4) * 22})`}
                    >
                      <circle
                        className="sg2-boom"
                        r="26"
                        fill="url(#sg2-glow)"
                        style={{ animationDelay: `${index * 0.14 + 1.05}s` }}
                      />
                      <ellipse
                        className="sg2-dust"
                        rx="30"
                        ry="16"
                        fill="rgba(200,190,170,0.75)"
                        style={{ animationDelay: `${index * 0.14 + 1.05}s` }}
                      />
                      {[0, 1, 2].map((chip) => (
                        <rect
                          key={chip}
                          className="sg2-debris"
                          width="5"
                          height="5"
                          fill="#8d8878"
                          style={{
                            ['--cx' as string]: `${(chip - 1) * 14 - 18}px`,
                            animationDelay: `${index * 0.14 + 1.05}s`,
                          }}
                        />
                      ))}
                      {/* the defenders answer: a splash near the ships */}
                      <path
                        className="nv-splash"
                        d={`M${-230 - index * 30} ${210 - (index % 4) * 22}q6 -34 12 0z`}
                        fill="rgba(255,255,255,0.7)"
                        style={{ animationDelay: `${index * 0.2 + 0.6}s` }}
                      />
                    </g>
                  ),
                )
              : null}

            {/* landing boats and troops */}
            {phase === 'LAND' || phase === 'DONE'
              ? positions.slice(0, 5).map((pos, index) => (
                  <g
                    key={`b${index}`}
                    transform={`translate(${pos.x + 40} ${pos.y + 24})`}
                  >
                    <g
                      className="nv-boat"
                      style={{
                        ['--bx' as string]: `${SHORE_X + 8 - pos.x - 40 + index * 6}px`,
                        ['--by' as string]: `${SEA_Y + 70 - pos.y - 24 + index * 9}px`,
                        animationDelay: `${index * 0.35}s`,
                      }}
                    >
                      <path
                        d="M-18 0H18L13 8H-13z"
                        fill="#5a3b22"
                        stroke="#24160c"
                      />
                      {[-9, -3, 3, 9].map((sx) => (
                        <use
                          key={sx}
                          href="#sg2-soldier"
                          x={sx}
                          y={2}
                          style={{ color: attackerColor }}
                        />
                      ))}
                      <path
                        d="M-14 4l-12 8M14 4l12 8"
                        stroke="#8a6a40"
                        strokeWidth="2"
                      />
                    </g>
                  </g>
                ))
              : null}
            {phase === 'LAND' || phase === 'DONE'
              ? Array.from({ length: 22 }, (_, index) => (
                  <g
                    key={`s${index}`}
                    transform={`translate(${SHORE_X + 10 + (index % 5) * 8} ${SEA_Y + 70 + (index % 4) * 14})`}
                  >
                    <g
                      className="nv-ashore"
                      style={{
                        ['--rx' as string]: `${70 + (index % 5) * 6}px`,
                        ['--ry' as string]: `${-48 - (index % 3) * 8}px`,
                        animationDelay: `${3 + (index % 11) * 0.22}s`,
                      }}
                    >
                      <use
                        href="#sg2-soldier"
                        style={{ color: attackerColor }}
                      />
                    </g>
                  </g>
                ))
              : null}
          </svg>
          {phase === 'DONE' ? (
            <div className="siege-banner">
              <strong>Landing complete</strong>
              <span>{CAPTIONS.DONE}</span>
              <div className="siege-actions">
                <button className="button-primary" onClick={onDone}>
                  Join the battle on land
                </button>
              </div>
            </div>
          ) : null}
        </div>
        <p className="siege-narration" aria-live="polite">
          {CAPTIONS[phase]}
        </p>
        <div className="siege-actions" style={{ paddingTop: 0 }}>
          {phase !== 'DONE' ? (
            <button className="button-secondary" onClick={skip}>
              Skip the sea assault
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
