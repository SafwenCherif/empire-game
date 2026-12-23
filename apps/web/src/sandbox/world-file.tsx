import { useRef, useState } from 'react';
import {
  API_BASE_URL,
  restoreWorld,
  type WorldSnapshot,
} from '../services/worlds-api.js';

const LIMIT = 16 * 1024 * 1024;

interface WorldFileProps {
  snapshot: WorldSnapshot;
  year: number;
  onLoaded: (snapshot: WorldSnapshot, year: number) => void;
}

/** Saves the sandbox world to a JSON file and loads it back. */
export function WorldFile({ snapshot, year, onLoaded }: WorldFileProps) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const save = (): void => {
    const { world, empires, territories, events } = snapshot;
    const blob = new Blob(
      [
        JSON.stringify({
          format: 'empire-timeline',
          version: 1,
          year,
          world,
          empires,
          territories,
          events,
        }),
      ],
      { type: 'application/json' },
    );
    if (blob.size > LIMIT) {
      setMessage('This world is larger than the 16 MB limit.');
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `empire-sandbox-${year}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
    setMessage(`World of ${year} AD saved.`);
  };

  const load = async (file: File): Promise<void> => {
    setBusy(true);
    setMessage('');
    try {
      if (file.size > LIMIT) throw new Error('The file is larger than 16 MB.');
      const text = await file.text();
      let data: { format?: string; year?: number };
      try {
        data = JSON.parse(text) as typeof data;
      } catch {
        throw new Error('This file is not valid JSON.');
      }
      if (data?.format !== 'empire-timeline' || !Number.isInteger(data.year)) {
        throw new Error('This file is not a saved sandbox world.');
      }
      if (
        !window.confirm(
          `Load the world of ${data.year} AD? It replaces the world you have open now.`,
        )
      )
        return;
      onLoaded(await restoreWorld(snapshot.world.id, text), data.year!);
      setMessage(`World of ${data.year} AD loaded.`);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : `The API at ${API_BASE_URL} could not load the file.`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="detail-section">
      <div className="panel-kicker">SAVE / LOAD</div>
      <div className="local-action">
        <button className="button-secondary" disabled={busy} onClick={save}>
          Save to a file
        </button>
        <button
          className="button-secondary"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          {busy ? 'Loading…' : 'Load from a file'}
        </button>
        <input
          ref={input}
          hidden
          type="file"
          accept=".json,application/json"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void load(file);
          }}
        />
        <p className="muted-copy" role="status">
          {message}
        </p>
      </div>
    </section>
  );
}
