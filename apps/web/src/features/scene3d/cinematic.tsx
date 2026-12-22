import { useEffect, useRef, useState } from 'react';
import './cinematic.css';

export interface Caption {
  title: string;
  text: string;
}

/** A directed scene: it runs by itself and says when it is over. */
export interface CinematicView {
  readonly caption: Caption | null;
  readonly finished: boolean;
  dispose: () => void;
}

interface CinematicProps {
  label: string;
  /** Builds the scene on the given canvas; called once. */
  build: (canvas: HTMLCanvasElement) => CinematicView;
  doneLabel: string;
  onDone: () => void;
}

/** A full-window film with captions, a skip button and nothing else. */
export function Cinematic({ label, build, doneLabel, onDone }: CinematicProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buildRef = useRef(build);
  const [caption, setCaption] = useState<Caption | null>(null);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    let view: CinematicView;
    try {
      view = buildRef.current(canvasRef.current!);
    } catch {
      // No 3D graphics here: never let a film stand in the way of the game.
      setFinished(true);
      return;
    }
    const watch = window.setInterval(() => {
      setCaption(view.caption);
      setFinished(view.finished);
    }, 120);
    return () => {
      window.clearInterval(watch);
      view.dispose();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onDone();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDone]);

  return (
    <div className="film" role="dialog" aria-modal="true" aria-label={label}>
      <canvas ref={canvasRef} />
      {caption ? (
        <div className="film-caption" key={caption.title} aria-live="polite">
          <strong>{caption.title}</strong>
          <span>{caption.text}</span>
        </div>
      ) : null}
      <button className={finished ? 'film-done' : ''} onClick={onDone}>
        {finished ? doneLabel : 'Skip'}
      </button>
    </div>
  );
}
