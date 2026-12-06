# Study Room Reservation System

A full-stack campus study room reservation platform with role-based access control (`STUDENT` and `ADMIN`), interactive 24-hour slot scheduling, VIP room approval workflows with a 30-minute SLA, and atomic double-booking prevention.

**Core Capabilities:**

- **Student Portal:** Browse anonymized daily room schedules, book up to 4 contiguous hours/day (`BookingPolicy`), and manage or cancel upcoming reservations before their start time.
- **Admin Portal:** Approve or reject `PENDING_APPROVAL` VIP room requests within the 30-minute SLA (`CR-08`) and run batch cleanup for expired drafts and stale requests.
- **Domain Integrity:** Enforces half-open `[start, end)` intervals, atomic PostgreSQL overlap guards (`tryTransition`), caller ownership checks, and best-effort notification isolation (`NotificationPort`).

---

## Team

- **Repository:** `https://github.com/abdul-kasif/swe-study-room-reservation`

| Member                               | Student ID |
| :----------------------------------- | :--------- |
| Abdul Kasif Rajamaideen Abdulrahuman | `RAJ0111`  |
| Nithik Anandkumar                    | `ANA0013`  |
| Subash Soundararajan                 | `SOU0156`  |

---

## Stack Rationale

The repository uses a separated `backend/` and `frontend/` layout orchestrated by Docker Compose to keep API domain boundaries decoupled from the SPA while maintaining single-command local reproducibility.

| Layer                | Technology                                        | Rationale                                                                                                                             |
| :------------------- | :------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------ |
| **Backend API**      | Node.js 24, TypeScript, Express 5, Zod            | Strong static and runtime validation with clean vertical-slice layering (`controller` → `service` → `domain` / `repository`).         |
| **Database & ORM**   | PostgreSQL 16, Drizzle ORM (`pg`)                 | Relational ACID guarantees for atomic overlap checks (`NOT EXISTS` conditional updates) and versioned SQL migrations (`0000`–`0002`). |
| **Authentication**   | JWT (`jsonwebtoken`), `bcryptjs`                  | Stateless Bearer token sessions with `STUDENT` / `ADMIN` RBAC middleware (`requireAuth`, `requireRole`).                              |
| **Frontend UI**      | React 19, Vite, Tailwind CSS v4, shadcn/ui        | Fast component iteration with accessible primitives, split-pane scheduling, and Sonner toast feedback.                                |
| **Testing & DevOps** | Vitest, Supertest, Docker Compose, GitHub Actions | Fast isolated unit/architecture tests alongside real PostgreSQL integration tests and reproducible CI.                                |

---

## Prerequisites

- **Docker** & **Docker Compose** (recommended — runs PostgreSQL 16, backend, and frontend with zero local runtime setup)
- **Node.js 24+** & **npm** (only required if running backend/frontend commands directly on the host)
- **Task (`go-task`)** _(optional)_ — convenience wrappers defined in `Taskfile.yml` (`task up`, `task down`, `task logs`, `task rebuild`)

---

## Quickstart (Docker Compose)

### 1. Configure Environment Variables

Create a root `.env` file from the template (works on Windows, macOS, and Linux):

```bash
cp .env.example .env

```

_(On Linux/macOS or Git Bash, you can alternatively run `./setup-env.sh` to generate a `.env` file interactively with a random database password.)_

> **Note:** Update `POSTGRES_USER` and `POSTGRES_PASSWORD` in `.env` if you copied `.env.example` directly. Default ports are `5432` (PostgreSQL), `3000` (Backend API), and `5173` (Frontend). `APPROVAL_TTL_MINUTES` defaults to `30`.

### 2. Start the Stack

```bash
docker compose up -d --build

```

### 3. Apply Database Schema & Seed Demo Data

```bash
docker compose exec backend npm run db:push
docker compose exec backend npm run db:seed

```

### 4. Open the Application

- **Web Portal:** `http://localhost:5173`
- **Backend API:** `http://localhost:3000`

---

## Demo Accounts & Seeded Rooms

Running `npm run db:seed` idempotently creates the following accounts and active rooms:

| Role      | Username   | Password     | Seeded Rooms                                                  |
| --------- | ---------- | ------------ | ------------------------------------------------------------- |
| `STUDENT` | `student1` | `student123` | **Standard:** `Room-A`, `Room-B`, `Room-C`                    |
| `STUDENT` | `student2` | `student123` | **VIP (Admin Approval Required):** `VIP_Room-A`, `VIP_Room-B` |
| `ADMIN`   | `admin1`   | `admin123`   | —                                                             |

---

## Backend Setup & Tests

The test suite runs unit tests (`reservation.domain.test.ts`), static architecture conformance checks (`architecture.test.ts`), and PostgreSQL integration tests (`auth.test.ts`, `reservation.test.ts` — 45 tests total).

**Inside Docker (recommended):**

```bash
docker compose exec backend npm run test

```

**Directly on Host (with PostgreSQL running via `docker compose up -d db`):**

```bash
cd backend
npm ci
npm run db:push
npm run db:seed
npm test

```

Useful backend scripts (`backend/package.json`):

- `npm run db:generate` — Generate a new Drizzle SQL migration from `src/db/schema.ts`
- `npm run db:push` — Push schema changes to PostgreSQL
- `npm run db:seed` — Seed default rooms and demo users
- `npm test` / `npm run test:watch` — Run Vitest suite once or in watch mode

---

## Frontend Build

Verify TypeScript compilation and the Vite production bundle:

```bash
cd frontend
npm ci
npm run build

```

---

## Clean Checkout & Run

Reproduce the full build, schema setup, and verification from a fresh clone:

```bash
git clone [https://github.com/abdul-kasif/swe-study-room-reservation.git](https://github.com/abdul-kasif/swe-study-room-reservation.git) clean-check
cd clean-check
cp .env.example .env
docker compose up -d --build
docker compose exec backend npm run db:push
docker compose exec backend npm run db:seed
docker compose exec backend npm run test
cd frontend && npm ci && npm run build

```

---

## CP1 Walking Skeleton

End-to-end vertical slice proving request validation, domain enforcement, PostgreSQL persistence, and automated verification:

1. **Request:** Authenticated `POST /api/reservations` with `{ resourceId, startTime, endTime }` and `Authorization: Bearer <JWT>`.
2. **Auth & Validation:** `requireAuth` (`backend/src/core/auth.ts`) verifies the JWT and attaches `req.user`; `CreateReservationBodySchema` (`reservation.schema.ts`) validates `startTime < endTime`.
3. **Domain & Policy:** `ReservationService.createReservation()` verifies the room is active and enforces the 4-hour daily UTC quota via `BookingPolicy.validateDailyQuota()`.
4. **Persistence:** `ReservationRepository.create()` inserts a `DRAFT` row into PostgreSQL (`reservations` table, migrations `0000_steep_blizzard.sql`–`0002_low_outlaw_kid.sql`).
5. **Response & Automated Check:** Returns HTTP `201 Created` with the persisted reservation `id` and `state: "DRAFT"`, verified automatically in `backend/src/modules/reservation/reservation.test.ts`.

---

## Documentation

| Document                                                                                                     | Contents                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| [`SUBMISSION.md`](https://www.google.com/search?q=./SUBMISSION.md)                                           | Final project submission index, product status, and declared completed functionality trace                                            |
| [`docs/intent-and-change.md`](https://www.google.com/search?q=./docs/intent-and-change.md)                   | Project Frame (C01), Behavior Specification `v0.1`/`v0.2` (`OP-01`–`OP-05`, `BR-01`–`BR-05`, diagrams), and Controlled Change `CR-08` |
| [`docs/architecture-and-decisions.md`](https://www.google.com/search?q=./docs/architecture-and-decisions.md) | AS-IS trace, Architecture Drivers, `ADR-01`, Context/Static/Runtime views, Design Sequence & Class diagrams, and C05 Detailed Design  |
| [`docs/evidence-and-evolution.md`](https://www.google.com/search?q=./docs/evidence-and-evolution.md)         | Engineering spike, verification logs, C06 findings, C07 risks, C09 CI/release record, C10 operational trials, and C11–C12 validation  |
