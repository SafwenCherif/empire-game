# Empire Timeline

## V2 · Solo sur la carte de la V1

Cette branche ajoute le jeu solo à la démo locale. Après npm ci, lancer
`npm run build -w @empire/domain`, copier .env.local.example dans .env.local,
puis lancer les deux services indiqués ci-dessous. Garder VITE_FRESH_START=false.
Dans cette copie locale les ports configurés sont 5189 pour Vite et 3019 pour
l’API. Lancer le client avec `npm run dev -w @empire/web -- --host localhost --port 5189`.

Choisir Byzance ou les Ottomans dans le panneau de droite. Pour un monde
personnalisé, créer deux empires dans le bac à sable puis choisir son camp
à la dernière date de l’historique. Le mode libre reste disponible tant
qu’aucun camp n’est choisi.

Chaque fin d’année applique les impôts, l’entretien, les récoltes et le
programme budgétaire. Les rivaux décident de leur politique et une offensive
peut viser la province la plus proche. Le joueur peut lancer une campagne
en sélectionnant un territoire adverse ou un château. Enregistrer la bataille
pour inscrire les pertes et la conquête dans le monde. Une attaque en attente
doit être résolue ou la province cédée avant l’année suivante.

La reprise locale conserve le dernier règne sur ce navigateur après chaque
événement enregistré. Sauvegarder en JSON avant de changer de partie ou de
navigateur. Les combats en cours ne sont pas sérialisés. Limite de 16 Mo par
fichier. Les sauvegardes du bac à sable utilisent le même format.


An event-driven world-building sandbox: players define a world and its territories, create historical events, and replay how ownership changes over time.

## Quick local demo (no Docker, database, or cloud account)

Requirements: Node.js 20.19+ (or 22.12+) with npm.

```sh
npm install
cp .env.local.example .env.local
```

Start the apps in separate terminals:

```sh
npm run dev:api
npm run dev:web
```

Open `http://localhost:5173`. The API serves the seeded Mediterranean world from an explicitly local in-memory provider; timeline playback and map rendering use the normal domain engine/API path. Demo API mutations are in memory and reset when the API restarts; the web app also starts every page load from a blank world (set `VITE_FRESH_START=false` in `.env.local` to keep data across refreshes). The map uses the public OpenStreetMap raster tile service, so map background tiles still need internet but no API key; the territory/event data and API are local.

## Optional PostgreSQL/PostGIS mode

For database-backed development, copy `.env.example` to `.env`, start the Compose PostGIS service, then apply the schema and demo seed:

```sh
docker compose up -d db
set -a
. ./.env
set +a
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/001_initial_schema.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seeds/001_mediterranean_sandbox.sql
```

The API health endpoint is `http://127.0.0.1:3000/health`; routes are described in [docs/api.md](docs/api.md). Vite serves the web client at `http://localhost:5173`.

## Workspace commands

- `npm run build` — build all workspaces
- `npm run typecheck` — strict TypeScript checks
- `npm test` — run workspace tests
- `npm run lint` — ESLint
- `npm run format:check` — Prettier formatting check

Database migration and seed SQL are repeatable only where explicitly made idempotent; apply migrations once, in numeric order. See [database documentation](docs/database.md), [configuration](docs/configuration.md), [API documentation](docs/api.md), and [architecture](docs/architecture.md).
