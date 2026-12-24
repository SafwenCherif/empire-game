import { SoundSettings } from './campaign-audio.js';
import { useDeferredValue, useMemo, useRef, useState } from 'react';
import {
  DIFFICULTIES,
  formatDate,
  WORLD_RULES,
  type Difficulty,
} from '@empire/domain';
import MapCanvas, { type MapModel } from './map-canvas.js';
import {
  continueCampaign,
  loadCampaign,
  savedCampaign,
  startCampaign,
} from './store.js';
import { Choice, Icon, Swatch } from './ui.js';
import { DISTRICT_BY_ID, DISTRICTS, worldPreview } from './world.js';

const SUGGESTED = [
  { name: 'Ankara', why: 'One city between Byzantium and Karaman' },
  { name: 'Tunis', why: 'A port on the narrow sea to Sicily' },
  { name: 'Florence', why: 'Rich, and surrounded by rivals' },
  { name: 'Sofia', why: 'In the middle of the Balkans' },
  { name: 'Seoul', why: 'A peninsula under a great empire' },
];

const COLORS = [
  '#1f9d6b',
  '#c0483a',
  '#2f6fb3',
  '#c79a2b',
  '#8a4fb0',
  '#2c8f96',
];

export function StartScreen({ onSandbox }: { onSandbox: () => void }) {
  const world = useMemo(worldPreview, []);
  const saved = useMemo(savedCampaign, []);
  const [cityId, setCityId] = useState<string | null>(null);
  const [focus, setFocus] = useState<{
    center: [number, number];
    zoom?: number;
  } | null>(null);
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim().toLocaleLowerCase());
  const [takeOver, setTakeOver] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState(COLORS[0]!);
  const [difficulty, setDifficulty] = useState<Difficulty>('NORMAL');
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const city = cityId ? DISTRICT_BY_ID.get(cityId) : undefined;
  const holder = cityId ? world.holder.get(cityId) : undefined;
  const places = cityId ? world.geography[cityId]! : null;
  const alone = holder ? holder.districtIds.length === 1 : false;

  const choose = (id: string | null, fly = false): void => {
    setCityId(id);
    setError(null);
    const place = id ? DISTRICT_BY_ID.get(id) : null;
    if (fly && place) {
      setFocus({ center: [place.center[0], place.center[1]], zoom: 5 });
    }
  };

  const model = useMemo<MapModel>(() => {
    const own = takeOver && holder ? new Set(holder.districtIds) : null;
    const mine = (id: string): boolean => (own ? own.has(id) : id === cityId);
    return {
      owner: (id) => {
        if (mine(id)) return { id: 'you', color: own ? holder!.color : color };
        const realm = world.holder.get(id)!;
        return { id: realm.name, color: realm.color };
      },
      landKey: `${cityId}${takeOver}${color}`,
      ownId: 'you',
      ports: new Set(
        DISTRICTS.filter((entry) => world.geography[entry.id]!.port).map(
          (entry) => entry.id,
        ),
      ),
      capitals: world.plan.realms.map((realm) => ({
        provinceId: realm.districtIds[0]!,
        color: realm.color,
      })),
      labels: world.plan.realms.map((realm) => {
        const centers = realm.districtIds.map(
          (id) => DISTRICT_BY_ID.get(id)!.center,
        );
        return {
          id: realm.name,
          name: realm.name,
          at: [
            centers.reduce((sum, at) => sum + at[0], 0) / centers.length,
            centers.reduce((sum, at) => sum + at[1], 0) / centers.length + 0.55,
          ] as [number, number],
          size: Math.min(3.4, Math.sqrt(centers.length)),
        };
      }),
      castles: [...world.castles].flatMap(([id, list]) =>
        list.map((castle) => ({
          id: castle.id,
          name: castle.name,
          at: castle.position,
          tier: castle.tier,
          color: mine(id) ? color : world.holder.get(id)!.color,
          siege: false,
          provinceId: id,
          important: mine(id),
          ring: null,
        })),
      ),
      zones: [],
      armies: [],
      routes: [],
      selectedId: cityId,
      emphasis: null,
      targets: new Set(),
    };
  }, [world, cityId, takeOver, holder, color]);

  const found = useMemo(
    () =>
      query
        ? DISTRICTS.filter(
            (entry) =>
              entry.name.toLocaleLowerCase().includes(query) ||
              world.holder
                .get(entry.id)!
                .name.toLocaleLowerCase()
                .includes(query),
          ).slice(0, 8)
        : [],
    [query, world],
  );

  const begin = (): void => {
    if (!cityId) return;
    setStarting(true);
    // Let the button show its new label before the world is built.
    window.setTimeout(() => {
      startCampaign({
        cityId,
        takeOver,
        difficulty,
        ...(takeOver ? {} : { name, color }),
      });
    }, 30);
  };

  const neighbours = places
    ? [
        ...new Set(
          places.links
            .map((link) => world.holder.get(link.id)!)
            .filter((realm) => realm !== holder || !takeOver)
            .map((realm) => realm.name),
        ),
      ]
    : [];

  return (
    <main className="g-start">
      <MapCanvas
        model={model}
        focus={focus}
        onPick={([pick]) => {
          if (pick?.kind === 'PROVINCE') choose(pick.id);
          if (pick?.kind === 'CASTLE') {
            for (const [id, list] of world.castles) {
              if (list.some((castle) => castle.id === pick.id)) choose(id);
            }
          }
        }}
        onHover={() => undefined}
      />
      <aside className="g-start-panel">
        <header>
          <h1>Empire</h1>
          <p>
            January {WORLD_RULES.startYear}. Rule one city, and make a world of
            it.
          </p>
        </header>
        <SoundSettings />

        {saved ? (
          <button
            className="g-continue"
            onClick={() => {
              const result = continueCampaign();
              if (!result.ok) setError(result.reason);
            }}
          >
            <Swatch color={saved.color} />
            <span>
              <strong>Continue as {saved.name}</strong>
              <small>{formatDate(saved.day)}</small>
            </span>
          </button>
        ) : null}

        <section>
          <h2>{city ? city.name : 'Choose your city'}</h2>
          {city && holder && places ? (
            <>
              <p>
                <Swatch color={holder.color} /> Held by {holder.name}
                {alone
                  ? ', its only city.'
                  : `, one of its ${holder.districtIds.length} cities.`}
              </p>
              <p>
                {places.port
                  ? 'A port. '
                  : places.coastal
                    ? 'On the coast. '
                    : ''}
                Borders{' '}
                {places.links
                  .map((link) => DISTRICT_BY_ID.get(link.id)!.name)
                  .join(', ')}
                .
                {world.castles.get(city.id)
                  ? ` Castle: ${world.castles
                      .get(city.id)!
                      .map((castle) => castle.name)
                      .join(', ')}.`
                  : ''}
              </p>
              <Choice
                label="You rule"
                value={takeOver ? 'OLD' : 'NEW'}
                options={[
                  {
                    value: 'NEW',
                    label: 'A new empire',
                    hint: `${city.name} breaks away and you found an empire of your own.`,
                  },
                  {
                    value: 'OLD',
                    label: holder.name,
                    hint: `You take over ${holder.name} with all of its cities.`,
                  },
                ]}
                onChange={(value) => setTakeOver(value === 'OLD')}
              />
              {takeOver ? null : (
                <div className="g-founding">
                  <label>
                    Name
                    <input
                      type="text"
                      maxLength={40}
                      value={name}
                      placeholder={`${city.name} Empire`}
                      onChange={(event) => setName(event.currentTarget.value)}
                    />
                  </label>
                  <div className="g-colors" role="group" aria-label="Colour">
                    {COLORS.map((entry) => (
                      <button
                        key={entry}
                        aria-label={`Colour ${entry}`}
                        aria-pressed={entry === color}
                        style={{ background: entry }}
                        onClick={() => setColor(entry)}
                      />
                    ))}
                    <input
                      type="color"
                      aria-label="Another colour"
                      value={color}
                      onChange={(event) => setColor(event.currentTarget.value)}
                    />
                  </div>
                </div>
              )}
              <Choice
                label="Difficulty"
                value={difficulty}
                options={(Object.keys(DIFFICULTIES) as Difficulty[]).map(
                  (key) => ({
                    value: key,
                    label: DIFFICULTIES[key].label,
                    hint: DIFFICULTIES[key].hint,
                  }),
                )}
                onChange={setDifficulty}
              />
              <p className="g-dim">
                {DIFFICULTIES[difficulty].hint} Neighbours:{' '}
                {neighbours.join(', ')}.
              </p>
              <button
                className="g-button g-main g-begin"
                disabled={starting}
                onClick={begin}
              >
                {starting ? 'Building the world…' : 'Begin the campaign'}
              </button>
            </>
          ) : (
            <>
              <p>Click a city on the map, search for one, or start here:</p>
              <ul className="g-suggested">
                {SUGGESTED.map((entry) => {
                  const place = DISTRICTS.find(
                    (item) => item.name === entry.name,
                  );
                  return place ? (
                    <li key={entry.name}>
                      <button onClick={() => choose(place.id, true)}>
                        <strong>{entry.name}</strong>
                        <small>{entry.why}</small>
                      </button>
                    </li>
                  ) : null;
                })}
              </ul>
            </>
          )}
          <label className="g-search">
            <input
              type="search"
              value={search}
              placeholder="Search 1,205 cities or an empire"
              aria-label="Search cities"
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
          </label>
          {found.length > 0 ? (
            <ul className="g-found">
              {found.map((entry) => (
                <li key={entry.id}>
                  <button
                    onClick={() => {
                      choose(entry.id, true);
                      setSearch('');
                    }}
                  >
                    <Swatch color={world.holder.get(entry.id)!.color} />
                    {entry.name}
                    <small>{world.holder.get(entry.id)!.name}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : query ? (
            <p className="g-dim">No city or empire has that name.</p>
          ) : null}
        </section>

        <footer>
          {error ? (
            <p className="g-blocked" role="alert">
              {error}
            </p>
          ) : null}
          <button className="g-button" onClick={() => file.current?.click()}>
            Load from a file
          </button>
          <button
            className="g-button"
            onClick={onSandbox}
            title="Draw your own countries, set their economies and replay history. Includes the Fall of Constantinople."
          >
            <Icon name="city" /> Open the sandbox
          </button>
          <input
            ref={file}
            hidden
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              const chosen = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!chosen) return;
              void chosen.text().then((text) => {
                const result = loadCampaign(text);
                if (!result.ok) setError(result.reason);
              });
            }}
          />
        </footer>
      </aside>
    </main>
  );
}
