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

## Admin account (sign-in)

Admins sign in with email and password; organisers sign up at `/api/auth/sign-up/email` and wait for a platform admin's approval. The server creates the accounts from `.env` when it starts, if they do not exist yet:

1. Set `ADMIN_1_EMAIL` and `ADMIN_1_PASSWORD` (at least 12 and at most 128 characters), and the same for `ADMIN_2_*` if you want a second admin. Put the password in single quotes if it contains `$` or `#`.
2. Start the server (`pnpm dev`). Changing a password in `.env` later changes nothing, because an existing account is never touched; use the command below instead.
   The `.env` accounts are platform admins. At start the first one (`ADMIN_1_EMAIL`) also becomes the owner of every tournament that has none, such as the one an older database held before the multi-tournament migration (ADM-013); an owner already set is never changed.
3. To add an admin or reset one's password by hand (it also ends that user's sessions), run `pnpm --filter server admin:create` and answer the three questions.

Both admins should sign in once before the event on every device they will use: a browser that has signed in before skips the waiting line that slows down repeated wrong passwords from one address.

The referee PIN may be 4 to 8 digits, but pick 6 to 8 random digits (not a date or a phone number) and change it after the event: a short PIN can be guessed from outside the venue within hours.

Sign-in is `POST /api/auth/sign-in/email` with a JSON body `{ "email", "password" }`; the sign-in screen is a separate issue.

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
