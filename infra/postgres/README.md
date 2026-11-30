# Local PostgreSQL (prompt 10)

Local development database for `packages/db`. TDD §3.4.

## Start

```bash
cd infra/postgres
echo "POSTGRES_PASSWORD=<choose-a-local-password>" > .env   # gitignored; never commit
docker compose up -d
docker compose ps        # wait for "healthy"
```

Host port: `127.0.0.1:5433` (container 5432).

## Databases

| Database | Purpose | Created by |
|---|---|---|
| `wonderscout_dev` | Local development (`DATABASE_URL`) | `POSTGRES_DB` on first start |
| `wonderscout_test` | Integration tests (`TEST_DATABASE_URL`) | create manually once: `CREATE DATABASE wonderscout_test;` |

The test suite drops and recreates the `public` and `drizzle` schemas. It refuses to run unless the database name ends in `_test`, so it cannot touch `wonderscout_dev`.

## Migrate and seed

```bash
cd packages/db
pnpm run migrate   # uses DATABASE_URL from ../../.env
pnpm run seed      # synthetic Gate A fixture only; idempotent
TEST_DATABASE_URL=postgres://wonderscout:<password>@localhost:5433/wonderscout_test pnpm exec vitest run
```

## Data safety

- Data lives in the named volume `wonderscout-postgres_pg_data`.
- Do not run `docker compose down -v` or `docker volume rm` on it without a backup.
- Do not commit `.env` or any real password.

## Lihat database lewat web (Adminer)

Adminer dijalankan sebagai container tambahan. Tidak perlu instalasi atau konfigurasi, dan `docker-compose.yml` tidak berubah. Image diunduh otomatis saat pertama kali dijalankan.

Prasyarat: container `wonderscout-postgres` sudah berjalan (`docker compose up -d`).

```bash
docker run -d --rm --name wonderscout-adminer \
  --network wonderscout-postgres_default \
  -p 127.0.0.1:8081:8080 \
  adminer
```

Lalu buka `http://localhost:8081` di browser, dan isi form login:

- **System:** `PostgreSQL`
- **Server:** `postgres` (nama service di Docker, bukan `localhost`)
- **Username:** `wonderscout`
- **Password:** `wonderscout`
- **Database:** `wonderscout_dev` atau `wonderscout_test`

Untuk mematikannya:

```bash
docker stop wonderscout-adminer
```

Karena memakai `--rm`, container otomatis dihapus saat dihentikan. Port hanya terbuka di `127.0.0.1`.
