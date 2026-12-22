# Empire Timeline

## V2 · Solo sur la carte de la V1

Cette branche ajoute le jeu solo à la démo locale. Après npm ci, lancer
`npm run build -w @empire/domain`, copier .env.local.example dans .env.local,
puis lancer les deux services indiqués ci-dessous. Garder VITE_FRESH_START=false.
Dans cette copie locale les ports configurés sont 5189 pour Vite et 3019 pour
l’API. Lancer le client avec `npm run dev -w @empire/web -- --host localhost --port 5189`.

Choisir sur la carte une des 1 205 villes, nommer l’empire et choisir sa
bannière. La fondation est limitée à 5 000 km². Les terres du district hors
de la capitale sont confiées à un voisin. Le bouton Mode libre permet de
dessiner les frontières comme dans la V1.

Une campagne peut viser une ville et deux districts du même rival à moins
de 650 km. Chaque cible supplémentaire coûte 90 or et 30 blé. Enregistrer
la bataille pour valider la conquête. La dernière province conquise en
bataille transfère les réserves, les canons, les revenus et 70 % des
effectifs survivants. Les sièges de châteaux restent des prises locales.

Dans Diplomatie, envoyer une ambassade par an et par partenaire pour
améliorer la confiance. Dès 60 %, proposer un pacte puis demander un
versement annuel ou choisir un allié dans Coalition offensive. Son effort
dépend de ses ressources et de votre amitié.

En bataille rangée 3D avec le roi présent, V active la vue du roi.
Se déplacer avec les flèches et tourner avec Q et E. F charge l’ennemi
le plus proche, H arrête les unités sélectionnées. V revient à la vue
tactique. Le moteur de la V1 arbitre les coups et les pertes.

Les districts sont fictifs. Le fichier cities.json contient un découpage
de Voronoï simplifié dérivé des [villes Natural Earth](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_50m_populated_places_simple.geojson)
et des terres world-atlas 50m. La carte exclut les régions polaires.
Les noms modernes servent de repères géographiques.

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

Open `http://localhost:5173`. The API serves the seeded Mediterranean world from an explicitly local in-memory provider; timeline playback and map rendering use the normal domain engine/API path. Demo API mutations are in memory and reset when the API restarts; the web app keeps the world across page reloads when VITE_FRESH_START=false. The map uses the public OpenStreetMap raster tile service, so map background tiles still need internet but no API key; the territory/event data and API are local.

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
