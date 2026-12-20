import { useEffect } from 'react';
import type { World, WorldEvent } from '@empire/domain';

interface YearTimelineProps {
  world: World;
  events: readonly WorldEvent[];
  year: number;
  isPlaying: boolean;
  playbackSpeed: 1 | 2 | 4;
  onYearChange: (year: number) => void;
  onTogglePlayback: () => void;
  onStepBackward: () => void;
  onStepForward: () => void;
  onJumpToStart: () => void;
  onJumpToEnd: () => void;
  onPlaybackSpeedChange: (speed: 1 | 2 | 4) => void;
}

function formatYear(year: number): string {
  return year < 0 ? `${Math.abs(year)} BC` : `${year} AD`;
}

export function YearTimeline({
  world,
  events,
  year,
  isPlaying,
  playbackSpeed,
  onYearChange,
  onTogglePlayback,
  onStepBackward,
  onStepForward,
  onJumpToStart,
  onJumpToEnd,
  onPlaybackSpeedChange,
}: YearTimelineProps) {
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setTimeout(onStepForward, 1000 / playbackSpeed);
    return () => window.clearTimeout(timer);
  }, [isPlaying, onStepForward, playbackSpeed, year]);

  const yearSpan = world.endYear - world.startYear;
  const progress =
    yearSpan === 0 ? 100 : ((year - world.startYear) / yearSpan) * 100;
  const eventYears = [...new Set(events.map((event) => event.year))];

  return (
    <footer className="timeline-dock" aria-label="World timeline controls">
      <div className="timeline-controls" aria-label="Playback controls">
        <button
          className="timeline-control"
          aria-label="Jump to starting year"
          title="Jump to start"
          onClick={onJumpToStart}
          disabled={year === world.startYear}
        >
          |◀
        </button>
        <button
          className="timeline-control"
          aria-label="Previous year"
          title="Previous year"
          onClick={onStepBackward}
          disabled={year === world.startYear}
        >
          ◀
        </button>
        <button
          className="timeline-control play-control"
          aria-label={isPlaying ? 'Pause timeline' : 'Play timeline'}
          onClick={onTogglePlayback}
          disabled={!isPlaying && year === world.endYear}
        >
          {isPlaying ? 'Ⅱ' : '▶'}
        </button>
        <button
          className="timeline-control"
          aria-label="Next year"
          title="Next year"
          onClick={onStepForward}
          disabled={year === world.endYear}
        >
          ▶
        </button>
        <button
          className="timeline-control"
          aria-label="Jump to ending year"
          title="Jump to end"
          onClick={onJumpToEnd}
          disabled={year === world.endYear}
        >
          ▶|
        </button>
      </div>

      <div className="timeline-main">
        <div className="timeline-range-heading">
          <span className="panel-kicker">WORLD TIMELINE</span>
          <strong>{formatYear(year)}</strong>
        </div>
        <div className="timeline-slider-wrap">
          <div className="timeline-track">
            <span className="timeline-fill" style={{ width: `${progress}%` }} />
            {eventYears.map((eventYear) => {
              const position =
                yearSpan === 0
                  ? 0
                  : ((eventYear - world.startYear) / yearSpan) * 100;
              return (
                <button
                  className="timeline-event-marker"
                  key={eventYear}
                  style={{ left: `${position}%` }}
                  title={`${events.filter((event) => event.year === eventYear).length} event(s) · ${formatYear(eventYear)}`}
                  aria-label={`Jump to events in ${formatYear(eventYear)}`}
                  onClick={() => onYearChange(eventYear)}
                />
              );
            })}
            <span
              className="timeline-marker"
              style={{ left: `${progress}%` }}
            />
          </div>
          <input
            className="timeline-slider"
            type="range"
            min={world.startYear}
            max={world.endYear}
            step={1}
            value={year}
            aria-label="Timeline year"
            aria-valuetext={formatYear(year)}
            onChange={(event) =>
              onYearChange(Number(event.currentTarget.value))
            }
          />
        </div>
        <div className="timeline-endpoints">
          <span>{formatYear(world.startYear)}</span>
          <span>{events.length} recorded events</span>
          <span>{formatYear(world.endYear)}</span>
        </div>
      </div>

      <div className="timeline-options">
        <label htmlFor="playback-speed">SPEED</label>
        <select
          id="playback-speed"
          value={playbackSpeed}
          onChange={(event) =>
            onPlaybackSpeedChange(
              Number(event.currentTarget.value) as 1 | 2 | 4,
            )
          }
        >
          <option value={1}>1×</option>
          <option value={2}>2×</option>
          <option value={4}>4×</option>
        </select>
      </div>
    </footer>
  );
}
