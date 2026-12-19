# EUPOR backend and local database

This branch adds a persistent PostgreSQL-compatible data layer and a Node.js API to the EUPOR web demo. It prepares the repository to connect to Supabase PostgreSQL later. No Supabase project, database URL, hosted backend, or credentials are included in this repository.

## What runs now

- The server applies versioned, checksum-checked SQL migrations at startup.
- Local runs use PGlite, an embedded PostgreSQL engine. Its data is stored in `.local-data/eupor.pgdata`.
- Setting `DATABASE_URL` switches the same API to a PostgreSQL server such as Supabase.
- The migration creates the 36 business tables of the ERD (R6 and R7 use the same tables), the D1–D9 catalog, server accounts and sessions, request snapshots, and separate all-vehicle/freight benefit records.
- Each version attached to a source record must be a positive integer. Dataset-level labels such as `R6` remain separate provenance labels.
- Existing D1/D2 rows created before content fingerprints were added are marked `legacy-unverified`. Submit them as a new source version before using them in a new plan.
- E1 can validate a profile, produce a queue-based phase recommendation with a fixed or queue-based green time, and save its inputs, advice, report, and D9 events.
- E2 can validate imported comparison data, calculate per-node time-loss benefits, and find the best portfolio for up to 16 candidates. Sets of up to three are also cross-checked by a separate full enumeration. Missing complete freight metrics remain marked as unavailable. When a file carries runs that upgrade several nodes together (`groupTrials`), the plan uses them instead of adding single-node benefits.
- The API enforces E1, E2, and read-only Admin permissions on the server. It supports report history and retrieval plus UTF-8 CSV exports with D9 export receipts and events.

The web app currently receives prepared JSON samples or user-provided JSON. It does not import SUMO networks, routes, camera video, or TripInfo files. It does not launch or control SUMO runs. The E1 response is a recommendation for review and does not switch a real signal controller. If the queue data is unusable, it may propose the fallback program declared in the profile. SUMO is used offline to prepare comparison data and is outside this application.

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

## Host on Render

`render.yaml` describes one free Node.js web service and one free PostgreSQL database. The database accepts connections only from inside Render.

1. Sign in to Render with GitHub and open **New > Blueprint**.
2. Select this repository and the branch `feat/eupor-backend-postgres-d1-d9`.
3. Enter `E1_PASSWORD`, `E2_PASSWORD`, and `ADMIN_PASSWORD` when Render asks. Each needs 12 to 256 characters. Do not write them in this repository.
4. Apply the Blueprint. The server runs the migrations and creates `e1.demo`, `e2.demo`, and `admin.demo` at startup.

Changing one of these variables changes that account's password at the next start and signs out its open sessions. Render documents that a free web service sleeps after 15 minutes without traffic and takes about a minute to wake, and that a free PostgreSQL database expires 30 days after creation. Reports are stored in PostgreSQL. The CSV file copy kept on the server's disk is lost when the service restarts; the downloaded file and the export record are not affected.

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
npm run bench:http
```

The tests cover the migrations, PostgreSQL persistence across restart, E1/E2 writes and reports, server-side role and CSRF rejection, report privacy, CSV recording, candidate filtering, fallback advice, outdated-plan labels, blocked requests kept in D3 to D7, search by code, failed writes with retry, and small E2 enumeration cases. The benchmark measures the E2 logic for 3, 8, and 16 nodes. It excludes HTTP, database writes, SUMO execution, and browser rendering, so its timing is not an acceptance result for the NFRs. `bench:http` measures complete requests, including validation and database writes, for NFR-W5-01 to 05. It fails if any single run takes 1000 ms or more, the threshold the group agreed on 15/12/2026.

## Requirement status

[docs/DOI_CHIEU_FR_NFR_W5.md](docs/DOI_CHIEU_FR_NFR_W5.md) lists the status of all 50 FRs and 20 NFRs in the current W5 set, in Vietnamese. The main gaps are:

- Candidate sets, fallback programs, prices and network data in the samples are assumed, not surveyed. The four-node sample holds SUMO results on an assumed network, not field measurements.
- NFR-W5-01 to 05 meet the 1-second threshold on the development machine with PGlite. On Render, single requests took 0.16 to 0.54 s on 16/12/2026. Repeated runs, concurrent users and browser rendering were not measured.
- Managed Supabase backup and restore has not been exercised.
