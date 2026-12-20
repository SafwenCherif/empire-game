import { useEffect, useMemo, useRef, useState } from 'react';
import type { ArmySize, Castle, SiegeResult } from '@empire/domain';
import { ARMY_LABELS, ENGINE_LABELS, TIER_LABELS } from './siege-labels.js';

const VIEW_W = 800;
const VIEW_H = 400;
const GROUND_Y = 330;
const WALL_X = 512; // where the wall face is, in view units
const MAX_SHOWN_ENGINES = 6;

interface SiegeSceneProps {
  castle: Castle;
  result: SiegeResult;
  armySize: ArmySize;
  engines: number;
  attackerName: string;
  attackerColor: string;
  defenderName: string | null;
  defenderColor: string | null;
  /** Called once the player dismisses the final result. */
  onFinish: () => void;
}

const reducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

interface EngineSlot {
  x: number;
  y: number;
}

function engineSlots(type: SiegeResult['engine'], count: number): EngineSlot[] {
  const [start, end] =
    type === 'RAM'
      ? [380, 470]
      : type === 'TREBUCHET'
        ? [190, 360]
        : [220, 410];
  return Array.from({ length: count }, (_, index) => ({
    x:
      count === 1
        ? (start + end) / 2
        : start + ((end - start) * index) / (count - 1),
    y: GROUND_Y + (index % 2 === 0 ? 4 : 18),
  }));
}

function Merlons({ x, y, width }: { x: number; y: number; width: number }) {
  const count = Math.max(2, Math.floor(width / 14));
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <rect
          key={index}
          x={x + (index * width) / count + 1}
          y={y - 9}
          width={width / count - 4}
          height={9}
          fill="var(--sg-stone-light)"
        />
      ))}
    </>
  );
}

function CastleArt({
  castle,
  wallHealth,
  falling,
  surrendered,
  flagColor,
}: {
  castle: Castle;
  wallHealth: number;
  falling: boolean;
  surrendered: boolean;
  flagColor: string;
}) {
  const scale =
    castle.tier === 'CITADEL' ? 1 : castle.tier === 'FORTRESS' ? 0.95 : 0.85;
  const damage = (100 - wallHealth) / 100;
  return (
    <g transform={`translate(${WALL_X - 8} ${GROUND_Y}) scale(${scale})`}>
      {castle.tier !== 'CASTLE' ? (
        <g>
          <rect
            x="95"
            y="-165"
            width="70"
            height="90"
            fill="var(--sg-stone-dark)"
          />
          <Merlons x={95} y={-165} width={70} />
          {castle.tier === 'CITADEL' ? (
            <>
              <rect
                x="150"
                y="-200"
                width="46"
                height="130"
                fill="var(--sg-stone-dark)"
              />
              <Merlons x={150} y={-200} width={46} />
              <polygon points="148,-200 173,-238 198,-200" fill="#6b3b32" />
            </>
          ) : null}
        </g>
      ) : null}
      <rect x="0" y="-150" width="52" height="150" fill="var(--sg-stone)" />
      <Merlons x={0} y={-150} width={52} />
      <rect x="208" y="-160" width="56" height="160" fill="var(--sg-stone)" />
      <Merlons x={208} y={-160} width={56} />
      <polygon points="204,-160 236,-198 268,-160" fill="#6b3b32" />
      <rect x="52" y="-92" width="156" height="92" fill="var(--sg-stone)" />
      <Merlons x={52} y={-92} width={156} />
      <path d="M 112 0 V -34 a 20 20 0 0 1 40 0 V 0 Z" fill="#14110d" />
      {[22, 236].map((wx) => (
        <rect key={wx} x={wx} y="-110" width="6" height="18" fill="#14110d" />
      ))}
      <g
        className="sg-cracks"
        style={{ opacity: Math.min(1, damage * 1.4) }}
        stroke="#1b1812"
        strokeWidth="2"
        fill="none"
      >
        <path d="M60 -85 l12 22 -8 14 14 24" />
        <path d="M150 -88 l-10 28 12 16 -6 26" />
        <path d="M188 -70 l-8 20 10 18" />
        <path d="M30 -120 l10 26 -8 16" />
      </g>
      {damage > 0.5 || falling ? (
        <polygon
          className={falling ? 'sg-breach sg-breach-open' : 'sg-breach'}
          points="70,0 78,-52 96,-66 118,-38 126,0"
          fill="#0f0d09"
        />
      ) : null}
      <g className="sg-defender-flag">
        <rect x="248" y="-232" width="3" height="40" fill="#d8d1bd" />
        <polygon
          className="sg-flag-cloth"
          points="251,-232 285,-224 251,-214"
          fill={surrendered ? '#f4f0e4' : flagColor}
        />
      </g>
    </g>
  );
}

function Engine({
  type,
  slot,
  fireKey,
  delayMs,
}: {
  type: SiegeResult['engine'];
  slot: EngineSlot;
  fireKey: number;
  delayMs: number;
}) {
  return (
    <g transform={`translate(${slot.x} ${slot.y})`}>
      {type === 'CANNON' ? (
        <g
          key={`c${fireKey}`}
          className={fireKey ? 'sg-recoil' : undefined}
          style={{ animationDelay: `${delayMs}ms` }}
        >
          <circle
            cx="0"
            cy="0"
            r="10"
            fill="#4a3822"
            stroke="#b08a55"
            strokeWidth="2.5"
          />
          <rect
            x="-4"
            y="-17"
            width="46"
            height="13"
            rx="5"
            fill="#6b707c"
            stroke="#1a1a1d"
            strokeWidth="1.5"
            transform="rotate(-8)"
          />
          <rect
            x="-8"
            y="-10"
            width="20"
            height="13"
            fill="#4d4335"
            stroke="#1a1a1d"
            strokeWidth="1"
          />
        </g>
      ) : null}
      {type === 'TREBUCHET' ? (
        <g>
          <polygon
            points="-18,0 0,-46 18,0"
            fill="none"
            stroke="#6a5030"
            strokeWidth="5"
          />
          <g transform="translate(0 -46)">
            <g
              key={`t${fireKey}`}
              className={fireKey ? 'sg-throw' : 'sg-throw-rest'}
              style={{ animationDelay: `${delayMs}ms` }}
            >
              <rect x="-34" y="-3" width="72" height="5" fill="#8a6a40" />
              <rect x="-42" y="0" width="14" height="14" fill="#3a3226" />
            </g>
          </g>
          <rect x="-24" y="0" width="48" height="5" fill="#4a3a26" />
        </g>
      ) : null}
      {type === 'RAM' ? (
        <g
          key={`r${fireKey}`}
          className={fireKey ? 'sg-ram' : undefined}
          style={{ animationDelay: `${delayMs}ms` }}
        >
          <polygon points="-34,-4 -26,-30 30,-30 38,-4" fill="#5a4026" />
          <rect x="-40" y="-14" width="90" height="8" rx="3" fill="#8a6a40" />
          <circle cx="-22" cy="2" r="6" fill="#2a2118" />
          <circle cx="22" cy="2" r="6" fill="#2a2118" />
        </g>
      ) : null}
    </g>
  );
}

export default function SiegeScene({
  castle,
  result,
  armySize,
  engines,
  attackerName,
  attackerColor,
  defenderName,
  defenderColor,
  onFinish,
}: SiegeSceneProps) {
  const quick = useMemo(reducedMotion, []);
  const introMs = quick ? 400 : 1400;
  const impactMs = quick ? 400 : 1700;
  const pauseMs = quick ? 300 : 1300;

  const [step, setStep] = useState(0); // rounds resolved
  const [volley, setVolley] = useState(0); // rounds fired (1-based)
  const [done, setDone] = useState(false);
  const skipRef = useRef<HTMLButtonElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);

  const { rounds, outcome } = result;
  const shown = Math.min(Math.max(engines, 1), MAX_SHOWN_ENGINES);
  const slots = useMemo(
    () => engineSlots(result.engine, shown),
    [result.engine, shown],
  );
  const engineLabel = ENGINE_LABELS[result.engine];

  useEffect(() => {
    if (done) return;
    let timer: number;
    if (volley === 0) {
      timer = window.setTimeout(() => setVolley(1), introMs);
    } else if (volley === step + 1) {
      timer = window.setTimeout(() => setStep(volley), impactMs);
    } else if (volley === step) {
      timer = window.setTimeout(
        () => (step < rounds.length ? setVolley(step + 1) : setDone(true)),
        pauseMs,
      );
    } else {
      return;
    }
    return () => window.clearTimeout(timer);
  }, [done, volley, step, rounds.length, introMs, impactMs, pauseMs]);

  const skip = (): void => {
    setStep(rounds.length);
    setVolley(rounds.length);
    setDone(true);
  };

  useEffect(() => {
    (done ? continueRef : skipRef).current?.focus();
  }, [done]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !done) skip();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [done]);

  const resolved = step > 0 ? rounds[step - 1]! : null;
  const firing = volley > step ? rounds[volley - 1]! : null;
  const wallHealth = resolved?.wallHealth ?? 100;
  const morale = resolved?.morale ?? 100;
  const falling = done && outcome === 'FALLEN';
  const surrendered = done && outcome === 'SURRENDERED';
  const held = done && outcome === 'HELD';

  let narration: string;
  if (volley === 0) {
    narration = `${attackerName} marches on ${castle.name}: a ${ARMY_LABELS[armySize].toLowerCase()} with ${engines} ${engines === 1 ? engineLabel.singular : engineLabel.plural}.`;
  } else if (firing) {
    narration = `Round ${firing.round}: the ${engineLabel.plural} ${engineLabel.verb} the walls.`;
  } else if (done) {
    narration =
      outcome === 'FALLEN'
        ? `The walls of ${castle.name} are breached and the attackers pour in.`
        : outcome === 'SURRENDERED'
          ? `Starved and shaken, the garrison of ${castle.name} opens the gates.`
          : `${castle.name} holds. ${attackerName} lifts the siege.`;
  } else if (resolved) {
    narration = resolved.breach
      ? 'The wall is breached!'
      : resolved.sortie
        ? 'The garrison sallies out and patches the wall.'
        : `The wall stands at ${resolved.wallHealth}%.`;
  } else {
    narration = '';
  }

  const bannerTitle =
    outcome === 'FALLEN'
      ? 'The castle falls'
      : outcome === 'SURRENDERED'
        ? 'The garrison surrenders'
        : 'The siege is broken';
  const defenderFlag = defenderColor ?? '#8a8672';

  return (
    <div
      className="siege-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Siege of ${castle.name}`}
    >
      <div className="siege-modal">
        <header className="siege-header">
          <div>
            <span className="panel-kicker">
              SIEGE / {TIER_LABELS[castle.tier].toUpperCase()}
            </span>
            <h2>{castle.name}</h2>
          </div>
          <div className="siege-vs">
            <span style={{ color: attackerColor }}>{attackerName}</span>
            <em>besieges</em>
            <span style={{ color: defenderColor ?? undefined }}>
              {defenderName ?? 'the unclaimed garrison'}
            </span>
          </div>
        </header>

        <div className="siege-stage">
          <svg
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            className="siege-svg"
            role="img"
            aria-label="Animated siege scene"
          >
            <defs>
              <linearGradient id="sg-sky" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#18263a" />
                <stop offset="0.55" stopColor="#5b4660" />
                <stop offset="1" stopColor="#d99358" />
              </linearGradient>
              <linearGradient id="sg-ground" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#3a3624" />
                <stop offset="1" stopColor="#15130d" />
              </linearGradient>
            </defs>
            <rect width={VIEW_W} height={GROUND_Y} fill="url(#sg-sky)" />
            <circle cx="150" cy="292" r="46" fill="#f0b46c" opacity="0.55" />
            <polygon
              points={`0,${GROUND_Y} 0,270 90,250 190,278 300,246 420,282 520,262 640,290 800,255 800,${GROUND_Y}`}
              fill="#2a2a2c"
            />
            <rect
              y={GROUND_Y}
              width={VIEW_W}
              height={VIEW_H - GROUND_Y}
              fill="url(#sg-ground)"
            />

            <g
              className={volley > step ? 'sg-shake' : undefined}
              key={`wall${volley}`}
            >
              <CastleArt
                castle={castle}
                wallHealth={wallHealth}
                falling={falling}
                surrendered={surrendered}
                flagColor={defenderFlag}
              />
            </g>

            <g className={held ? 'sg-retreat' : undefined}>
              {[0, 1, 2].map((tent) => (
                <polygon
                  key={tent}
                  points={`${22 + tent * 46},${GROUND_Y + 14} ${44 + tent * 46},${GROUND_Y - 22} ${66 + tent * 46},${GROUND_Y + 14}`}
                  fill="#cfc6a8"
                  opacity={0.85 - tent * 0.1}
                />
              ))}
              <rect
                x="86"
                y={GROUND_Y - 70}
                width="3"
                height="70"
                fill="#d8d1bd"
              />
              <polygon
                className="sg-flag-cloth"
                points={`89,${GROUND_Y - 70} 124,${GROUND_Y - 62} 89,${GROUND_Y - 52}`}
                fill={attackerColor}
              />
              {slots.map((slot, index) => (
                <Engine
                  key={index}
                  type={result.engine}
                  slot={slot}
                  fireKey={volley > 0 && volley <= rounds.length ? volley : 0}
                  delayMs={index * (quick ? 40 : 170)}
                />
              ))}
            </g>
          </svg>

          {/* Projectiles, smoke and impacts are HTML so CSS can arc them. */}
          <div className="siege-fx" aria-hidden="true">
            {firing
              ? slots.map((slot, index) => {
                  const hitY = GROUND_Y - 30 - ((index * 29) % 70);
                  const delay = index * (quick ? 40 : 170);
                  if (result.engine === 'RAM') {
                    return (
                      <span
                        key={`${volley}-${index}`}
                        className="sg-impact"
                        style={{
                          left: `${(WALL_X - 4) / 8}%`,
                          top: `${(GROUND_Y - 24) / 4}%`,
                          animationDelay: `${delay + (quick ? 100 : 700)}ms`,
                        }}
                      />
                    );
                  }
                  const sx = slot.x + 36;
                  const sy = slot.y - (result.engine === 'CANNON' ? 12 : 60);
                  return (
                    <span key={`${volley}-${index}`}>
                      <span
                        className="sg-shot-x"
                        style={
                          {
                            left: `${sx / 8}%`,
                            top: `${sy / 4}%`,
                            '--dx': `${(WALL_X - sx) / 8}cqw`,
                            '--dy': `${(hitY - sy) / 8}cqw`,
                            '--arc':
                              result.engine === 'CANNON' ? '2cqw' : '9cqw',
                            animationDelay: `${delay}ms`,
                          } as React.CSSProperties
                        }
                      >
                        <span
                          className={`sg-shot-y ${result.engine === 'CANNON' ? 'sg-ball' : 'sg-stone'}`}
                          style={{ animationDelay: `${delay}ms` }}
                        />
                      </span>
                      {result.engine === 'CANNON' ? (
                        <span
                          className="sg-smoke"
                          style={{
                            left: `${sx / 8}%`,
                            top: `${sy / 4}%`,
                            animationDelay: `${delay}ms`,
                          }}
                        />
                      ) : null}
                      <span
                        className="sg-impact"
                        style={{
                          left: `${(WALL_X - 2) / 8}%`,
                          top: `${hitY / 4}%`,
                          animationDelay: `${delay + (quick ? 150 : 900)}ms`,
                        }}
                      />
                    </span>
                  );
                })
              : null}
            {firing && castle.defense >= 4
              ? [0, 1, 2].map((arrow) => (
                  <span
                    key={`${volley}-a${arrow}`}
                    className="sg-arrow"
                    style={{
                      left: `${(WALL_X + 10 + arrow * 6) / 8}%`,
                      top: `${(GROUND_Y - 110 + arrow * 8) / 4}%`,
                      animationDelay: `${arrow * 220}ms`,
                    }}
                  />
                ))
              : null}
          </div>

          {done ? (
            <div
              className={`siege-banner siege-banner-${outcome.toLowerCase()}`}
            >
              <strong>{bannerTitle}</strong>
              <span>
                {outcome === 'HELD'
                  ? `${castle.name} stays with its garrison.`
                  : `${attackerName} takes ${castle.name}${result.scripted ? ' (by decree)' : ''}.`}
              </span>
            </div>
          ) : null}
        </div>

        <div className="siege-hud">
          <div className="siege-meter">
            <span>WALL INTEGRITY</span>
            <div className="siege-bar">
              <i style={{ width: `${wallHealth}%` }} />
            </div>
            <b>{wallHealth}%</b>
          </div>
          <div className="siege-meter">
            <span>GARRISON MORALE</span>
            <div className="siege-bar siege-bar-morale">
              <i style={{ width: `${morale}%` }} />
            </div>
            <b>{morale}%</b>
          </div>
          <div className="siege-round">
            {volley === 0
              ? 'Deploying'
              : `Round ${Math.min(volley, rounds.length)} / ${rounds.length}`}
          </div>
        </div>

        <p className="siege-narration" aria-live="polite">
          {narration}
        </p>

        <div className="siege-actions">
          {done ? (
            <button
              ref={continueRef}
              className="button-primary"
              onClick={onFinish}
            >
              {outcome === 'HELD'
                ? 'Record the failed siege'
                : 'Record the conquest'}
            </button>
          ) : (
            <button ref={skipRef} className="button-secondary" onClick={skip}>
              Skip to result (Esc)
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
