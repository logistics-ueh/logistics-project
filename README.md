# EUPOR backend and local database

This branch adds a persistent PostgreSQL-compatible data layer and a Node.js API to the EUPOR web demo. It prepares the repository to connect to Supabase PostgreSQL later. No Supabase project, database URL, hosted backend, or credentials are included in this repository.

## What runs now

- The server applies versioned, checksum-checked SQL migrations at startup.
- Local runs use PGlite, an embedded PostgreSQL engine. Its data is stored in `.local-data/eupor.pgdata`.
- Setting `DATABASE_URL` switches the same API to a PostgreSQL server such as Supabase.
- The migration creates the 36 business tables in the R6 model, the D1–D9 catalog, server accounts and sessions, request snapshots, and separate all-vehicle/freight benefit records.
- Each version attached to a source record must be a positive integer. Dataset-level labels such as `R6` remain separate provenance labels.
- Existing D1/D2 rows created before content fingerprints were added are marked `legacy-unverified`. Submit them as a new source version before using them in a new plan.
- E1 can validate a profile, produce a queue-based phase recommendation, and save its inputs, advice, report, and D9 events.
- E2 can validate imported comparison data, calculate per-node time-loss benefits, and enumerate every investment subset for up to three candidates. Missing complete freight metrics remain marked as unavailable.
- The API enforces E1, E2, and read-only Admin permissions on the server. It supports report history and retrieval plus UTF-8 CSV exports with D9 export receipts and events.

The web app currently receives prepared JSON samples or user-provided JSON. It does not import SUMO networks, routes, camera video, or TripInfo files. It does not launch or control SUMO runs. The E1 response is a recommendation for review and does not switch a real signal controller or enter a live Fixed-time fallback. This branch therefore adds persistence and application endpoints, not the full SUMO experiment system described by all 50 FRs.

## Run locally

Requires Node.js 20 or later.

```powershell
npm install
Copy-Item .env.example .env
npm run user:create
npm start
```

The account command asks for a username, role, and password in the terminal. It does not write a shared demo password into the source tree. Create one account for each role the team needs. Open `http://127.0.0.1:8765` after the server starts.

To use a different local database directory, set `PGLITE_DATA_DIR`. Keep it outside Git. The server applies migrations automatically. `npm run db:migrate` can also apply migrations before starting the application.

## Connect Supabase later

Create a Supabase project and apply the SQL in `supabase/migrations` with the Supabase CLI or the SQL editor. Configure `DATABASE_URL` as the server-side PostgreSQL connection string from the project settings. Keep that private URL only in the backend environment. Never put it in browser code, GitHub Actions logs, `.env.example`, or a committed file.

Set `DATABASE_SSL=verify`, `COOKIE_SECURE=true`, and a production `HOST`/`PORT` in the backend host environment. Run the Node.js server on a host that can reach the Supabase database. GitHub stores the source and migration history. GitHub Pages alone cannot run this backend, and Supabase PostgreSQL does not host the Node.js API.

The application uses server-side database authentication rather than Supabase browser keys. Direct Supabase REST access to the migrated tables is blocked by row-level security. The backend connection must use a database role allowed to own or write the tables.

## Backup and restore for local PGlite

Stop the app before using the local backup command so a second process does not open the same database directory.

```powershell
npm run db:backup:local
npm run db:restore:local -- .local-data/backups/backup.tgz .local-data/restored-check
```

The archive is written under `.local-data/backups`. Store backups separately from the repository. Restore creates a database in a new directory and checks its migration table. It will not overwrite the current database or a non-empty target. For Supabase, use the project's managed backups or PostgreSQL backup tooling. The local archive command does not back up a remote `DATABASE_URL`.

## Checks

```powershell
npm test
npm run bench
```

The tests cover the migrations, PostgreSQL persistence across restart, E1/E2 writes and reports, server-side role and CSRF rejection, report privacy, CSV recording, and small E2 enumeration cases. The benchmark measures the E2 logic for three nodes only. It excludes HTTP, database writes, SUMO execution, and browser rendering, so its timing is not an acceptance result for the workbook's system-wide NFRs.

## Known implementation limits against the V2 requirements

- SUMO network/route validation, run lifecycle, fixed-time execution, controller selection, command application, live failure fallback, observation occlusion experiments, and TripInfo import are not implemented here.
- The current benefits API accepts previously calculated run metrics. It does not calculate all FR-029/030 measures from SUMO output.
- The current CSV route exports E1 advice and E2 plans. It is not the FR-050 generic simulation-run and run-pair export.
- Report history is available. Scenario and simulation-run browsing/search (including FR-043 and FR-052) are still absent.
- NFR timing targets for CSV, SUMO, controller response, observation generation, metrics, UI tables, and exports have not been measured against their stated acceptance datasets.
- Database recovery has a local PGlite persistence check. A managed Supabase backup/restore has not been exercised.
