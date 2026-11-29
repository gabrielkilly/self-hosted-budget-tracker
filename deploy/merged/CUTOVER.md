# Cutover: two apps → one merged app

Moves personal (`gabbudget.nabitat.me`, DB `budget_tracker_personal`) and shared
(`budget.nabitat.me`, DB `budget_tracker`) into one app at `budget.nabitat.me`,
backed by a new database `budget_tracker_merged`. The old databases are only read.

## 0. Pin the old stacks first

Both old stacks run `:latest`. Once the merge images are pushed, any `pull` would
upgrade an old database in place. Pin them to the current version before pushing:

In `/docker/budget-tracker-personal/docker-compose.yml` and
`/docker/budget-tracker-shared/docker-compose.yml`, change both `:latest` images to `:0.0.10`.
(No restart needed; this only affects future pulls.)

## 1. Push the code

Push to `master`. The pre-push hook builds and uploads both images and bumps VERSION
(to 0.0.11). Push again so the VERSION commit lands too.

## 2. Back up both old databases

```bash
TS=$(date +%Y%m%d-%H%M%S)
docker exec budget-tracker-postgres pg_dump -U gkilly -d budget_tracker_personal > /docker/budget-tracker-personal/backups/budget_tracker_personal-$TS-cutover.sql
docker exec budget-tracker-postgres-shared pg_dump -U gkilly -d budget_tracker > /docker/budget-tracker-shared/backups/budget_tracker-$TS-cutover.sql
```

## 3. Stop new entries in the old apps

From here on, don't add or edit anything in either old app, or it won't be in the merge.
Stop the shared app's frontend/backend (keeps its database for rollback, frees ports 3020/3021):

```bash
cd /docker/budget-tracker-shared && docker compose stop frontend backend
```

## 4. Start the merged database

```bash
cp -r deploy/merged /docker/budget-tracker && cd /docker/budget-tracker
cp .env.example .env   # set POSTGRES_PASSWORD and APP_VERSION
docker compose up -d postgres
```

## 5. Run the merge (dry run, then for real)

From `backend/` in this repo (needs `npm install` once). Old DB passwords are in
each old stack's compose file; the merged one is in `/docker/budget-tracker/.env`.

```bash
# The personal DB isn't published to the host (127.0.0.1:5432 is a different Postgres);
# reach it on its container IP instead:
PIP=$(docker inspect budget-tracker-postgres --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}')
export PERSONAL_DATABASE_URL=postgresql://gkilly:<pw>@$PIP:5432/budget_tracker_personal
export SHARED_DATABASE_URL=postgresql://gkilly:<pw>@127.0.0.1:5433/budget_tracker
export TARGET_DATABASE_URL=postgresql://gkilly:<pw>@127.0.0.1:5434/budget_tracker_merged
node scripts/merge-databases.js --dry-run
node scripts/merge-databases.js
```

It refuses a non-empty target, and rolls back unless every per-side count, paid
count, total, and month×category subtotal matches the source exactly.

## 6. Start the merged app

```bash
cd /docker/budget-tracker && docker compose up -d
docker logs budget-tracker-backend-merged | grep "Schema ready"
```

Open https://budget.nabitat.me and check Personal / Shared / All.

## 7. Afterwards

- Point `gabbudget.nabitat.me` at `https://budget.nabitat.me/?side=personal` (or retire it),
  then stop the personal stack's frontend/backend.
- Keep both old databases (stopped is fine) until you're confident; they are the rollback.
- Set up a nightly `pg_dump` of `budget_tracker_merged`.

## Rollback

```bash
cd /docker/budget-tracker && docker compose stop frontend backend
cd /docker/budget-tracker-shared && docker compose start frontend backend
```

The old databases were never written to, so they are exactly as they were at step 3.
