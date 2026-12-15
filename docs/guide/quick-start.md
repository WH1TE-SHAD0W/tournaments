# Quick Start Guide

This guide takes you from a fresh clone of the repository to a fully running local development environment, including Postgres running in Docker, applying database migrations, seeding test data, and starting both the server and web dev servers.

## Prerequisites

- **Node.js**: `>=20.0.0`
- **pnpm**: `>=12.0.0`
- **Docker & Docker Compose**: Required for running the local PostgreSQL database and Redis/other services defined in Compose files.

---

## Step 1: Clone and Install Dependencies

1. Clone the repository and navigate into the project directory:
   ```bash
   git clone https://github.com/WH1TE-SHAD0W/tournaments.git
   cd tournaments
   ```

2. Install dependencies using `pnpm`:
   ```bash
   pnpm install
   ```

---

## Step 2: Configure Environment Variables

Copy the example environment file to create your local `.env` file:
```bash
cp .env.example .env
```

The default configuration in `.env.example` points to the local Docker Postgres instance (`postgres://tournaments:tournaments@localhost:5432/tournaments`). You can adjust secrets like `BETTER_AUTH_SECRET` and `REFEREE_COOKIE_SECRET` for local development.

---

## Step 3: Start PostgreSQL with Docker Compose

Start the local PostgreSQL container in the background using the compose configuration:
```bash
pnpm db:up
```

You can verify that the database container is healthy and running with:
```bash
docker compose -f compose/dev.yml ps
```

To stop the database later, run:
```bash
pnpm db:down
```

---

## Step 4: Run Database Migrations and Seed Data

1. Run database migrations:
   ```bash
   pnpm --filter server db:migrate
   ```

2. Seed the database with initial Slovak sample data (players, clubs, tables):
   ```bash
   pnpm seed
   ```

---

## Step 5: Start Development Servers

Start both the backend server and frontend web app concurrently:
```bash
pnpm dev
```

- **Frontend (Vite / TanStack Router)**: Accessible at [http://localhost:5173](http://localhost:5173)
- **Backend (Hono / Node API)**: Accessible at [http://localhost:3000](http://localhost:3000)

---

## Verification & Testing

To ensure everything is working correctly, you can run typechecks, linting, and tests:
```bash
pnpm lint
pnpm typecheck
pnpm test
```
