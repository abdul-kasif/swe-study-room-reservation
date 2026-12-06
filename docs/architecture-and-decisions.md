# Architecture, Design Decisions & Detailed Design

**Project:** Campus Study Room Reservation System (`swe-study-room-reservation`)  
**Repository:** `https://github.com/abdul-kasif/swe-study-room-reservation`  
**Team:** Abdul Kasif Rajamaideen Abdulrahuman (`RAJ0111`), Nithik Anandkumar (`ANA0013`), Subash Soundararajan (`SOU0156`)

## Revision History

| Revision | Milestone             | Date       | Baseline / Commit | Summary of Change                                                                                                                                                                                                        |
| :------- | :-------------------- | :--------- | :---------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **v0.1** | C01                   | 2026-11-15 | `67cada5`         | Initial separated `backend/` + `frontend/` containerized architecture (`docker-compose.yml`) and PostgreSQL 16 persistence boundary.                                                                                     |
| **v0.2** | C02–C03               | 2026-11-18 | `eaccf31`         | Established layered reservation module (`ReservationController`, `ReservationService`, `ReservationDomain`, `ReservationRepository`) and atomic SQL `tryTransition`.                                                     |
| **v0.3** | C03 Part A            | 2026-11-26 | `e1ab6cf`         | Completed AS-IS code trace (`A1`–`A8`) for `Confirm Reservation` (`OP-03`) on the full-stack JWT/RBAC baseline, identifying `isActive`, ownership, and Notification boundary gaps.                                       |
| **v0.4** | C08–C09 (DB)          | 2026-12-06 | `0fa959b`         | Added `submitted_at` schema migration (`0002_low_outlaw_kid.sql`) and unified database environment loading for `CR-08` SLA persistence.                                                                                  |
| **v0.5** | C03–C05 & C09 Closure | 2026-12-06 | `f787540`         | Implemented TO-BE hexagonal ports (`NotificationPort`, `ReservationRepositoryPort`), `ADR-01` notification isolation, `CR-08` 30-min SLA, `F-01`–`F-03` fixes, `reservation.domain.test.ts`, and `architecture.test.ts`. |

---

# C03 Part A — AS-IS Code Trace (A1–A8)

_Recorded against pre-hardening full-stack baseline `e1ab6cf` (v0.2.1) prior to applying C03 Part B TO-BE refactorings and C06 review fixes._

## A1. Scenario Reference

| Item                     | Value                                                                                                                                                                                   |
| :----------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Scenario / operation** | Confirm Reservation (`POST /api/reservations/:id/confirm`, `OP-03`)                                                                                                                     |
| **Requirements**         | `REQ-03` (confirm valid `DRAFT` on active resource without conflict), `REQ-04` (concurrent confirmation safety)                                                                         |
| **Rules / invariants**   | `BR-01` (`[start, end)` half-open intervals), `BR-02` (Exclusive Resource Invariant — no overlapping `CONFIRMED` reservations), `BR-05` (`VIP_` rooms transition to `PENDING_APPROVAL`) |
| **Assessed Baseline**    | `v0.2` (`e1ab6cf`)                                                                                                                                                                      |

## A2. Main Scenario Path Mapped to Code (AS-IS)

| C02 Scenario Step               | Implementation Location (AS-IS)                                                                                  | Evidence                                                                                                                                      |
| :------------------------------ | :--------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------- |
| **Authenticate request**        | `requireAuth` (`backend/src/core/auth.ts`)                                                                       | Verifies `Bearer` JWT via `jwt.verify()` and attaches `req.user` before routing to controller; rejects missing/invalid tokens with `401`.     |
| **Accept & validate request**   | `ReservationController.confirm()` (`backend/src/modules/reservation/reservation.controller.ts`)                  | Parses `req.params` via `ConfirmReservationParamsSchema` (`reservation.schema.ts`), rejecting non-integer IDs with HTTP `422`.                |
| **Load Reservation**            | `ReservationRepository.getById()` called by `ReservationService.confirmReservation()` (`reservation.service.ts`) | Executes `SELECT * FROM reservations WHERE id = $1`; throws `ReservationNotFoundError` (`404`) if missing.                                    |
| **Check transition allowed**    | `ReservationDomain.ensureCanConfirm()` (`reservation.domain.ts`)                                                 | Verifies `this.state === "DRAFT"` and `now < this.startTime`; throws `InvalidStateTransitionError` (`400`) otherwise.                         |
| **Evaluate conflict (`BR-02`)** | `ReservationRepository.hasConfirmedOverlap()` (`reservation.repository.ts`)                                      | Checks for any `CONFIRMED` row on the same `resource_id` with `start_time < endTime AND end_time > startTime AND id != id`.                   |
| **Determine target state**      | `ReservationDomain.requiresAdminApproval()` & `confirm()` (`reservation.domain.ts`)                              | Throws `ReservationConflictError` (`409`) if `hasConflict`; else sets `PENDING_APPROVAL` for `VIP_` prefix or `CONFIRMED` for standard rooms. |
| **Persist state atomically**    | `ReservationRepository.tryTransition()` (`reservation.repository.ts`)                                            | Executes conditional SQL `UPDATE reservations SET state = $newState WHERE id = $id AND state = 'DRAFT' AND NOT EXISTS (...)`.                 |
| **Return result**               | `ReservationController.confirm()` (`reservation.controller.ts`)                                                  | Returns HTTP `200 OK` with `{ id, state }`.                                                                                                   |

## A3. Alternative / Failure Path & v0.2 Mismatch Analysis

### Traced Failure Branch: Overlapping `CONFIRMED` Reservation (`conflict → reject`)

| v0.2 Behaviour                                                  | Where Condition is Detected                                                                                                                                  | Where Outcome is Decided                                                                                                                                                                                                                              | What Caller Receives                                                                                                                                                                                                   |
| :-------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Conflict exists → confirmation rejected (`DRAFT` unchanged)** | **1. Pre-check:** `ReservationRepository.hasConfirmedOverlap()`<br>**2. Atomic DB guard:** `NOT EXISTS (...)` inside `ReservationRepository.tryTransition()` | **1. Domain:** `ReservationDomain.confirm()` throws `ReservationConflictError`<br>**2. Service fallback:** `ReservationService.confirmReservation()` throws `ReservationConflictError` if `tryTransition()` returns `false` while row remains `DRAFT` | Caught by `errorHandler` (`backend/src/core/errors.ts`) → HTTP **`409 Conflict`** with `{ error: "ReservationConflictError", detail: "Conflict: Resource was already booked by another user" }`; DB row stays `DRAFT`. |

### Recorded v0.2 ↔ Implementation Mismatches (AS-IS Snapshot)

| Specification (`v0.2`)                                                                               | AS-IS Implementation (`e1ab6cf`)                                                                    | Resolution Status (TO-BE)                                                                                 |
| :--------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------- |
| **REQ-03:** Confirm only when the target `Resource` is active (`isActive === true`).                 | `confirmReservation()` loaded only the reservation and skipped `getResourceById()` / `isActive`.    | **Closed (`F-01`):** Added `getResourceById()` + `isActive` guard in `confirmReservation()`.              |
| **C01/v0.2 Boundary:** Notification Service invoked on confirmation/approval.                        | No notification port or adapter existed in `backend/src/`.                                          | **Closed (`ADR-01`):** Added `NotificationPort` & `ConsoleNotificationAdapter` in `notification.port.ts`. |
| **Authorization Ownership:** Only the booking creator (or `ADMIN`) may confirm/cancel a reservation. | `confirm()` and `cancel()` verified JWT validity without checking `record.userId === req.user.sub`. | **Closed (`F-02`):** Passed `ReservationActor` from controller to service and added `ensureOwnership()`.  |

## A4. Main Implementation Elements (AS-IS)

| Implementation Element              | Type / Location                                           | Role in Scenario                                                                         |
| :---------------------------------- | :-------------------------------------------------------- | :--------------------------------------------------------------------------------------- |
| **Auth Middleware**                 | Module (`backend/src/core/auth.ts`)                       | Verifies JWT signature and attaches `req.user`.                                          |
| **Reservation API**                 | Controller (`ReservationController.confirm` + Zod schema) | Validates `:id` parameter and serializes HTTP `200` / error payloads.                    |
| **Reservation Application Service** | Service (`ReservationService.confirmReservation`)         | Orchestrates record lookup, conflict check, domain transitions, and atomic persistence.  |
| **Reservation Domain Model**        | Domain class (`ReservationDomain`)                        | Enforces `DRAFT` + future start guards, conflict rejection, and `VIP_` approval routing. |
| **Reservation Persistence**         | Repository (`ReservationRepository` + Drizzle `db`)       | Executes overlap queries and atomic conditional `UPDATE` against PostgreSQL.             |

## A5. State, State Change & Business Rule (`BR-02`)

- **Persisted State:** Stored in PostgreSQL table `reservations`, column `state` (`varchar(50)`, default `'DRAFT'`; defined in `backend/src/db/schema.ts` and `0000_steep_blizzard.sql`).
- **Transition Ownership:** Valid target state is decided in-memory by `ReservationDomain.confirm()` (`reservation.domain.ts`) and atomically committed by `ReservationRepository.tryTransition()` (`reservation.repository.ts`).
- **Exclusive Resource Invariant (`BR-02`):** Detected in two layers—fast pre-check in `hasConfirmedOverlap()` and authoritative race-free enforcement via `NOT EXISTS (...)` inside `tryTransition()`—decided in `ReservationDomain.confirm()` / `ReservationService.confirmReservation()`, and enforced atomically in PostgreSQL.

## A6. Relevant Dependencies (AS-IS)

| Dependency                  | Connection Point                                                          | Part Knowing Technical API                             |
| :-------------------------- | :------------------------------------------------------------------------ | :----------------------------------------------------- |
| **PostgreSQL 16 Database**  | `backend/src/db/index.ts` (`pg.Pool` + Drizzle) → `ReservationRepository` | `ReservationRepository` (Drizzle ORM + SQL predicates) |
| **Notification Service**    | Absent in AS-IS `e1ab6cf`; introduced behind `NotificationPort` in TO-BE  | `ConsoleNotificationAdapter` (`notification.port.ts`)  |
| **Identity Provider (JWT)** | Local HS256 JWT (`jsonwebtoken` + `bcryptjs`) via `core/auth.ts`          | `core/auth.ts` and `modules/auth/auth.service.ts`      |

## A7. AS-IS Structural Diagram

```text
+---------------------------------- Application code (AS-IS) --------------------------+
|                                                                                      |
|  [Auth Middleware]                                                                   |
|  (module: core/auth.ts)                                                              |
|  role: verifies JWT & attaches req.user                                              |
|          | next()                                                                    |
|          v                                                                           |
|  [Reservation API]                                                                   |
|  (class: ReservationController)                                                      |
|  role: validates :id param & maps HTTP 200 / error responses                         |
|          | confirmReservation(id)                                                    |
|          v                                                                           |
|  [Reservation Application Service]                                                   |
|  (class: ReservationService)                                                         |
|  role: orchestrates load, overlap check, domain rules & transition                   |
|       | ensureCanConfirm / confirm              | getById / hasConfirmedOverlap /    |
|       v                                         | tryTransition                      |
|  [Reservation Domain Model]                     v                                    |
|  (class: ReservationDomain)              [Reservation Persistence]                   |
|  role: enforces DRAFT/future guards,     (class: ReservationRepository)              |
|        VIP routing & conflict error      role: executes Drizzle & SQL queries        |
|                                                                                      |
+--------------------------------------------------------------------------------------+
                                                  | TCP / SQL (pg Pool)
                                                  v
                                           [PostgreSQL DB]
                                           (database: study_reservations)
                                           stores reservations & resources tables

```

## A8. Architecture Question Carried into C03 Part B

- **Question:** How should we isolate external side effects (Notification Service) and close domain/security gaps (`isActive` resource checks, caller ownership, repository abstraction) without compromising the atomic SQL overlap guarantee in `tryTransition()`?
- **Why it matters:** Calling an external notification provider directly inside `ReservationService` without clear port isolation and failure semantics risks coupling core business logic to third-party I/O and either rolling back valid bookings or emitting alerts for failed transactions.

---

# C03 Part B — Accepted TO-BE Architecture & Decisions

## Architecture Drivers

| Driver ID | Architecture Driver                         | Source / Evidence                      | Architectural Impact                                                                                                                                                       |
| --------- | ------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AD-01** | **Concurrent Conflict Safety**              | Future Pressure `C`, `REQ-04`, `BR-02` | Confirmation and VIP approval must enforce mutual exclusion atomically in PostgreSQL (`tryTransition` with `NOT EXISTS`), preventing TOCTOU double-booking races.          |
| **AD-02** | **Delayed VIP Approval & SLA Persistence**  | `OP-05`, `BR-05`, `CR-08`              | `PENDING_APPROVAL` state and `submitted_at` timestamp must survive server restarts and enforce deadlines deterministically using a single UTC server clock.                |
| **AD-03** | **External Notification Failure Isolation** | C01 Boundary, Part A (`A3`, `A8`)      | Notification delivery must sit behind `NotificationPort` and execute _after_ atomic DB commit with best-effort error containment so outages never revert bookings.         |
| **AD-04** | **Authorization & Resource Consistency**    | `REQ-03`, `F-01`, `F-02`               | Every mutation must verify JWT role (`STUDENT`/`ADMIN`), caller ownership (`ensureOwnership`), and current `resources.isActive` state before persisting transitions.       |
| **AD-05** | **Testability & Domain Purity**             | C05, C03 `L2`                          | Pure business rules (`ReservationDomain`, `BookingPolicy`) must remain free of Express, Drizzle, and PostgreSQL imports, enforced automatically by `architecture.test.ts`. |

---

## Domain Model & Significant Responsibilities

### C1. Domain Model

```mermaid
classDiagram
    class User {
        +int id
        +string username
        +string fullName
        +UserRole role
    }

    class Resource {
        +string resourceId
        +string name
        +boolean isActive
        +isVip() boolean
    }

    class Reservation {
        +int id
        +string resourceId
        +string userId
        +Date startTime
        +Date endTime
        +ReservationState state
        +Date? submittedAt
    }

    class TimeInterval {
        +Date startTime
        +Date endTime
        +overlaps(other) boolean
        +durationMs() number
    }

    class BookingPolicy {
        +MAX_DAILY_MS = 4h
        +validateDailyQuota(existing, start, end) void
    }

    User "1" --> "0..*" Reservation : owns
    Resource "1" --> "0..*" Reservation : allocated to
    Reservation *-- "1" TimeInterval : occupies
    BookingPolicy ..> Reservation : constrains daily quota

```

### C2. Significant Responsibilities & Ownership

| Responsibility                                                           | Owner                                                            | Why Owned Here                                                                                                        |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **HTTP request parsing, JWT extraction & DTO validation**                | `core/auth.ts`, `ReservationController`, `reservation.schema.ts` | Keeps transport concerns, status codes, and Zod schemas out of domain and persistence layers.                         |
| **Use-case orchestration, ownership checks & best-effort notifications** | `ReservationService` (`reservation.service.ts`)                  | Coordinates multi-step workflows across repositories, domain policies, and ports without knowing SQL or HTTP details. |
| **State transition rules, VIP routing, expiry & daily quota**            | `ReservationDomain` & `BookingPolicy` (`reservation.domain.ts`)  | Pure in-memory domain rules with zero external dependencies, enabling millisecond unit tests.                         |
| **Atomic conditional state transitions & overlap queries**               | `ReservationRepository` implementing `ReservationRepositoryPort` | Isolates PostgreSQL/Drizzle SQL and guarantees ACID mutual exclusion (`BR-02`) at commit time.                        |
| **External notification delivery**                                       | `ConsoleNotificationAdapter` implementing `NotificationPort`     | Swappable infrastructure adapter isolated from transactional persistence.                                             |

---

## Decision Question, Alternatives & ADR-01

### Decision Question

_Where should Notification Service integration be isolated, and what should notification failure mean for `Confirm Reservation` (`OP-03`) and `Process Approval` (`OP-05`) while preserving atomic `BR-02` enforcement?_

### Alternatives Comparison Against Architecture Drivers

| Criterion / Driver                           | **Alternative A (Selected): Atomic SQL CAS (`tryTransition`) + Post-Commit Best-Effort `NotificationPort**`                                                             | **Alternative B: Transactional Outbox Table + Background Worker Process**                                                              |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Concurrent Conflict Safety (`AD-01`)**     | Preserves single-statement atomic `UPDATE ... WHERE NOT EXISTS` in PostgreSQL with zero extra locks.                                                                    | Preserves atomic SQL update inside a multi-statement transaction writing to `outbox_events`.                                           |
| **Notification Failure Isolation (`AD-03`)** | Notification runs _after_ DB commit wrapped in `try/catch`; failures log structured `WARN` JSON and never roll back `CONFIRMED` state.                                  | Guarantees at-least-once delivery via retries; DB commit succeeds even when external gateway is down.                                  |
| **Operational Simplicity & Scope (`AD-02`)** | Zero new tables, zero background worker containers, minimal failure modes, immediate feedback.                                                                          | Adds outbox schema, polling worker container, retry backoff, dead-letter handling, and crash-recovery tests.                           |
| **Scenario Walkthrough (`OP-03`)**           | `confirmReservation()` commits `tryTransition()` → calls `notifyBestEffort()` → returns HTTP `200`. If adapter throws, booking stays `CONFIRMED` and warning is logged. | `confirmReservation()` opens SQL TX → commits `UPDATE` + `INSERT outbox` → returns `200`; separate worker polls outbox asynchronously. |

### ADR-01 — Notification Boundary Isolation & Atomic Confirmation Semantics

- **Status:** Accepted (`2026-11-29`, verified in `f787540`)
- **Context:** Confirming a reservation (`OP-03`) and approving a VIP booking (`OP-05`) must strictly uphold the exclusive resource invariant (`BR-02`) under concurrent load while notifying external channels without letting third-party network latency or failures corrupt committed reservations.
- **Decision:**
  1. Keep state transition persistence and `BR-02` overlap prevention inside PostgreSQL via the single atomic conditional update in `ReservationRepository.tryTransition()`.
  2. Define an explicit `NotificationPort` interface (`backend/src/modules/reservation/notification.port.ts`) injected into `ReservationService` from `backend/src/app.ts` (`ConsoleNotificationAdapter`).
  3. Invoke `notifyBestEffort()` strictly _after_ `tryTransition()` succeeds, catching and logging adapter errors as structured `WARN` events without reverting the committed reservation.

- **Positive Consequences:**
  1. Zero double-bookings under concurrent requests (`REQ-04`) without distributed locks.
  2. External notification outages cannot cause HTTP `500`s or rollback confirmed study room bookings.
  3. Swapping `ConsoleNotificationAdapter` for an SMTP/campus push adapter requires changing only the wiring in `app.ts`.

- **Negative Consequences / Trade-Offs:**
  1. Notification delivery is **best-effort** (at-most-once): if the notification gateway is unreachable or the process crashes immediately after DB commit, the alert is lost (logged only) rather than retried.
  2. Overlap enforcement relies directly on PostgreSQL SQL subquery semantics inside `ReservationRepository`.

- **Reconsider When:**
  1. University operations require guaranteed, auditable email/SMS delivery with automatic retries (e.g., legal compliance or automated door-PIN dispatch), at which point we should migrate to Alternative B (Transactional Outbox + worker).

---

## Architecture Views (G1–G4)

### G1. System Context View

```mermaid
flowchart LR
    Student([Student Browser])
    Admin([Campus Admin Browser])
    Notif([External Notification Service\nNotificationPort / Local Adapter])

    subgraph Boundary[Study Room Reservation System]
        SPA[React 19 SPA\nStudent & Admin Portals]
        API[Express 5 REST API\nAuth & Reservation Modules]
        DB[(PostgreSQL 16\nstudy_reservations)]
    end

    Student -->|HTTPS / HTTP :5173| SPA
    Admin -->|HTTPS / HTTP :5173| SPA
    SPA -->|JSON + Bearer JWT :3000| API
    API -->|SQL / Drizzle pg.Pool :5432| DB
    API -.->|Best-effort event\nNotificationPort| Notif

```

### G2. TO-BE Static Architecture View

```mermaid
flowchart TB
    subgraph Transport[HTTP & Security Layer]
        AuthMW[core/auth.ts\nrequireAuth, requireRole]
        ErrMW[core/errors.ts\nDomainError, errorHandler]
        AuthCtrl[AuthController\nauth.schema.ts]
        ResCtrl[ReservationController\nreservation.schema.ts]
    end

    subgraph Application[Application Service Layer]
        AuthSvc[AuthService\nbcrypt + JWT]
        ResSvc[ReservationService\nOwnership, Orchestration, SLA]
    end

    subgraph Domain[Pure Domain Layer - Zero Infra Imports]
        ResDom[ReservationDomain\nState Machine, VIP, Expiry]
        Policy[BookingPolicy\n4h Daily UTC Quota]
    end

    subgraph Ports[Ports / Interfaces]
        RepoPort[ReservationRepositoryPort\nreservation.port.ts]
        NotifPort[NotificationPort\nnotification.port.ts]
    end

    subgraph Adapters[Infrastructure Adapters]
        AuthRepo[AuthRepository]
        ResRepo[ReservationRepository\nDrizzle + Atomic tryTransition]
        NotifAdp[ConsoleNotificationAdapter]
        DrizzleDB[(db/index.ts & db/schema.ts\nPostgreSQL 16)]
    end

    AuthMW --> ResCtrl
    AuthCtrl --> AuthSvc --> AuthRepo --> DrizzleDB
    ResCtrl --> ResSvc
    ResCtrl -.-> ErrMW
    ResSvc --> ResDom
    ResSvc --> Policy
    ResSvc --> RepoPort
    ResSvc --> NotifPort
    ResRepo -.implements.-> RepoPort
    NotifAdp -.implements.-> NotifPort
    ResRepo --> DrizzleDB

```

### G3. State Transition Ownership View

| State Transition                          | Triggering Operation                   | Business Guard Owner                                                                                        | Persistence Owner                                                  | Concurrency Guard                                                  |
| ----------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `∅ → DRAFT`                               | `OP-01` Create                         | `ReservationService` (`isActive`) + `BookingPolicy.validateDailyQuota()`                                    | `ReservationRepository.create()`                                   | Non-blocking draft insert                                          |
| `DRAFT → CONFIRMED`                       | `OP-03` Confirm (Standard)             | `ReservationService` (`ensureOwnership`, `isActive`) + `ReservationDomain.ensureCanConfirm()` & `confirm()` | `ReservationRepository.tryTransition()`                            | Atomic `WHERE state = 'DRAFT' AND NOT EXISTS (overlap)`            |
| `DRAFT → PENDING_APPROVAL`                | `OP-03` Confirm (`VIP_`)               | `ReservationService` + `ReservationDomain.requiresAdminApproval()` & `confirm()`                            | `ReservationRepository.tryTransition(..., submittedAt=now)`        | Atomic `WHERE state = 'DRAFT' AND NOT EXISTS (overlap)`            |
| `PENDING_APPROVAL → CONFIRMED`            | `OP-05` Admin Approve                  | `requireRole("ADMIN")` + `ReservationDomain.ensureCanProcessApproval()`, `isExpired(now)`, `approve()`      | `ReservationRepository.tryTransition()`                            | Atomic `WHERE state = 'PENDING_APPROVAL' AND NOT EXISTS (overlap)` |
| `PENDING_APPROVAL → CANCELLED`            | `OP-05` Reject / Lazy Expiry / Cleanup | `ReservationDomain.reject()` / `markExpired()` / `cleanupExpired()`                                         | `ReservationRepository.tryTransition()` / `cleanupExpired()`       | Conditional `WHERE state = 'PENDING_APPROVAL'`                     |
| `DRAFT / PENDING / CONFIRMED → CANCELLED` | `OP-04` Cancel                         | `ReservationService.ensureOwnership()` + `ReservationDomain.cancel(now)`                                    | `ReservationRepository.tryTransition(..., enforceNoOverlap=false)` | Atomic CAS + idempotent fallback                                   |

### G4. Runtime & Deployment Mapping

Mapped directly from `docker-compose.yml`, `backend/Dockerfile`, and `frontend/Dockerfile`:

```mermaid
flowchart LR
    subgraph Host[Docker Compose Host Network]
        subgraph FE[Container: frontend\nnode:24-alpine]
            Vite[Vite Dev / React 19 SPA\nPort 5173]
        end

        subgraph BE[Container: backend\nnode:24-alpine]
            Express[Express 5 API via tsx\nPort 3000\nAPPROVAL_TTL_MINUTES=30]
        end

        subgraph DB[Container: db\npostgres:16-alpine]
            PG[(PostgreSQL 16\nPort 5432)]
            Vol[(Named Volume: pgdata\n/var/lib/postgresql/data)]
            PG --- Vol
        end
    end

    Browser([User Browser]) -->|HTTP :5173| Vite
    Browser -->|REST JSON :3000| Express
    Express -->|pg.Pool max=20\nconnTimeout=2000ms| PG

```

---

## Design Realization Diagrams (H1–H2)

### H1. Design Sequence Diagram (`Confirm Reservation` — `OP-03`)

```mermaid
sequenceDiagram
    autonumber
    actor Client as StudentPortal (Browser)
    participant Auth as requireAuth (core/auth.ts)
    participant Ctrl as ReservationController
    participant Svc as ReservationService
    participant Dom as ReservationDomain
    participant Repo as ReservationRepository
    participant DB as PostgreSQL 16
    participant Notif as NotificationPort

    Client->>Auth: POST /api/reservations/:id/confirm (Bearer JWT)
    Auth->>Ctrl: next() with req.user {sub, role}
    Ctrl->>Ctrl: ConfirmReservationParamsSchema.parse(req.params)
    Ctrl->>Svc: confirmReservation(id, actor, now)

    Svc->>Repo: getById(id)
    Repo->>DB: SELECT * FROM reservations WHERE id = $1
    DB-->>Repo: ReservationRecord
    Repo-->>Svc: record

    Svc->>Svc: ensureOwnership(record.userId, actor)
    Svc->>Repo: getResourceById(record.resourceId)
    Repo->>DB: SELECT * FROM resources WHERE resource_id = $1
    DB-->>Repo: ResourceRecord (isActive=true)
    Repo-->>Svc: resource

    Svc->>Dom: ensureCanConfirm(now)
    Svc->>Repo: hasConfirmedOverlap(resourceId, start, end, id)
    Repo->>DB: SELECT id FROM reservations WHERE state='CONFIRMED' AND overlap
    DB-->>Repo: hasConflict (boolean)
    Repo-->>Svc: hasConflict

    alt Conflict detected (hasConflict == true)
        Svc->>Dom: confirm(true, requiresApproval)
        Dom-->>Svc: throws ReservationConflictError (409)
        Svc-->>Ctrl: propagates error -> errorHandler
        Ctrl-->>Client: HTTP 409 Conflict (DRAFT unchanged)
    else No pre-check conflict
        Svc->>Dom: confirm(false, requiresAdminApproval(resourceId))
        Note right of Dom: state = "PENDING_APPROVAL" if VIP_<br/>else "CONFIRMED"
        Svc->>Repo: tryTransition(id, "DRAFT", state, enforceNoOverlap=true, submittedAt)
        Repo->>DB: UPDATE reservations SET state=$new, submitted_at=$ts<br/>WHERE id=$id AND state='DRAFT' AND NOT EXISTS (overlap)
        DB-->>Repo: rowCount (1 or 0)
        Repo-->>Svc: applied (boolean)

        alt Concurrent race lost (applied == false)
            Svc->>Repo: getById(id)
            Svc-->>Ctrl: throws ReservationConflictError (409) or InvalidStateTransitionError (400)
            Ctrl-->>Client: HTTP 409 / 400
        else Transition committed (applied == true)
            Svc->>Notif: notifyBestEffort(event)
            Note right of Notif: Adapter errors caught & logged,<br/>never reverts DB commit
            Notif-->>Svc: resolved
            Svc-->>Ctrl: ReservationDomain {id, state}
            Ctrl-->>Client: HTTP 200 OK {id, state}
        end
    end

```

### H2. Focused Design Class Diagram

```mermaid
classDiagram
    class ReservationController {
        -service: ReservationService
        +create(req, res, next)
        +confirm(req, res, next)
        +cancel(req, res, next)
        +processApproval(req, res, next)
        +checkAvailability(req, res, next)
        +cleanupExpired(req, res, next)
        +listResources(req, res, next)
        +listReservations(req, res, next)
        +getRoomSchedule(req, res, next)
    }

    class ReservationService {
        -repository: ReservationRepositoryPort
        -notifications: NotificationPort
        -approvalTtlMs: number
        +createReservation(dto) ReservationDomain
        +confirmReservation(id, actor?, now?) ReservationDomain
        +processApproval(id, adminId, decision, now?) ReservationDomain
        +cancelReservation(id, actor?, now?) ReservationDomain
        +checkAvailability(dto) AvailabilityStatus
        +getRoomSchedule(resourceId, date) BookedSlot[]
        +cleanupExpiredReservations(now?) number
        -ensureOwnership(recordUserId, actor?) void
        -notifyBestEffort(event) Promise~void~
    }

    class ReservationDomain {
        +APPROVAL_TTL_MS: number
        +id: number
        +resourceId: string
        +startTime: Date
        +endTime: Date
        +state: string
        +submittedAt: Date | null
        +ensureCanConfirm(now) void
        +confirm(hasConflict, requiresApproval) void
        +ensureCanProcessApproval() void
        +isExpired(now, approvalTtlMs?) boolean
        +markExpired() void
        +approve(hasConflict) void
        +reject() void
        +ensureCanCancel(now) void
        +cancel(now) boolean
        +requiresAdminApproval(resourceId)$ boolean
    }

    class BookingPolicy {
        -MAX_DAILY_MS: number
        +validateDailyQuota(existing, newStart, newEnd)$ void
    }

    class ReservationRepositoryPort {
        <<interface>>
        +getById(id) Promise~ReservationRecord?~
        +getResourceById(resourceId) Promise~ResourceRecord?~
        +getActiveForUserOnDay(userId, start, end) Promise~ReservationRecord[]~
        +hasConfirmedOverlap(resourceId, start, end, excludeId?) Promise~boolean~
        +tryTransition(id, expected, next, enforceNoOverlap, submittedAt?) Promise~boolean~
        +cleanupExpired(now, approvalTtlMs?) Promise~number~
    }

    class NotificationPort {
        <<interface>>
        +notifyReservationUpdated(event) Promise~void~
    }

    class ReservationRepository {
        +tryTransition(...) Promise~boolean~
        +hasConfirmedOverlap(...) Promise~boolean~
        +cleanupExpired(...) Promise~number~
    }

    class ConsoleNotificationAdapter {
        +notifyReservationUpdated(event) Promise~void~
    }

    ReservationController --> ReservationService
    ReservationService --> ReservationDomain
    ReservationService --> BookingPolicy
    ReservationService --> ReservationRepositoryPort
    ReservationService --> NotificationPort
    ReservationRepository ..|> ReservationRepositoryPort
    ConsoleNotificationAdapter ..|> NotificationPort

```

---

## Cross-View Consistency Check & AS-IS → TO-BE Delta

### I. Cross-View Check

- **Context (`G1`) ↔ Static (`G2`) ↔ Runtime (`G4`):** Every external interaction (Browser SPA, PostgreSQL 16, Notification Service) maps to an explicit module/adapter (`ReservationController`, `ReservationRepository`, `ConsoleNotificationAdapter`) and Docker service (`frontend`, `backend`, `db`).
- **State Ownership (`G3`) ↔ Sequence (`H1`) ↔ Class Diagram (`H2`):** Every `Reservation.state` mutation originates from a domain method in `ReservationDomain` and is persisted exclusively through `ReservationRepository.tryTransition()` (or batch `cleanupExpired()`).
- **Architecture Rules (`AD-05`) ↔ Automated Check (`L2`):** `backend/src/architecture.test.ts` statically verifies on every `npm test` run that:

1. `reservation.domain.ts` imports zero infrastructure libraries (`express`, `drizzle-orm`, `pg`, `db`, `.repository`).
2. `reservation.service.ts` depends on ports rather than `express`, `drizzle-orm`, `pg`, `db`, or concrete `ReservationRepository`.
3. Persisted `reservations` state updates occur solely inside `reservation.repository.ts`.

### J. AS-IS → TO-BE Delta (Closure Tracker)

| Area                                            | AS-IS (`e1ab6cf`)                                                                               | TO-BE                                                                                                | Action     | Final Status (`f787540`)                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------- |
| **`Reservation.state` mutation**                | Decided in `ReservationDomain`, persisted atomically in `ReservationRepository.tryTransition()` | Only `ReservationDomain` decides transitions; only `ReservationRepository` persists them             | **KEEP**   | **Verified** (`architecture.test.ts`)                     |
| **Concurrency & overlap invariant (`BR-02`)**   | `hasConfirmedOverlap()` + atomic `NOT EXISTS` in `tryTransition()`                              | Same atomic SQL guard, proven by parallel `Promise.all` race test                                    | **VERIFY** | **Verified** (`F-03` in `reservation.test.ts`)            |
| **Resource active check on Confirm (`REQ-03`)** | `confirmReservation()` omitted `getResourceById()` / `isActive` check                           | `confirmReservation()` rejects inactive rooms with `404 ResourceNotFoundError`                       | **CHANGE** | **Implemented & Verified** (`F-01`)                       |
| **Notification Service boundary (`ADR-01`)**    | Missing from codebase                                                                           | Isolated behind `NotificationPort` + `ConsoleNotificationAdapter` with best-effort error containment | **CHANGE** | **Implemented & Verified** (`reservation.domain.test.ts`) |
| **Caller ownership guard (`F-02`)**             | `confirm()` & `cancel()` omitted `record.userId === req.user.sub` check                         | `ReservationService.ensureOwnership()` throws `403 ForbiddenError` for non-owner students            | **CHANGE** | **Implemented & Verified** (`F-02`)                       |
| **Explicit persistence contract (`C05`)**       | `ReservationService` imported concrete `ReservationRepository` directly                         | Extract `ReservationRepositoryPort` (`reservation.port.ts`) for isolated unit testing                | **CHANGE** | **Implemented & Verified** (`architecture.test.ts`)       |
| **Domain purity rule (`C03 L2`)**               | Enforced by convention only                                                                     | Enforced automatically in `npm test` via `backend/src/architecture.test.ts`                          | **VERIFY** | **Implemented & Verified** (3/3 passing)                  |

---

# C05 Detailed Design

## 1. Selected Architecture Unit & Boundary

- **Selected unit:** **Reservation Lifecycle & Policy Engine** (`ReservationService`, `ReservationDomain`, `BookingPolicy`, `ReservationRepositoryPort`, `NotificationPort`)
- **Related requirements:** `REQ-01`, `REQ-03`, `REQ-04`, `REQ-05`, `REQ-06` (`CR-08`)
- **Related scenarios:** Confirm Reservation (`OP-03`), Approve / Reject VIP Reservation (`OP-05`), Cancel Reservation (`OP-04`), Create Reservation (`OP-01`)
- **Enforced rules:** `BR-01` (`[start, end)`), `BR-02` (Exclusive Resource Invariant), `BR-03` (Pre-start idempotent cancel), `BR-04` (4-hour daily UTC quota), `BR-05` (`VIP_` admin approval + 30-minute SLA)

## 2. Detailed Responsibilities

| Detailed Responsibility                                                     | Rationale                                                                                                                                                                                                 |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Enforce caller ownership & active resource guards**                       | Prevents cross-user booking tampering (`403`) and confirming reservations for deactivated rooms (`404`).                                                                                                  |
| **Validate lifecycle state & temporal preconditions**                       | Blocks confirming non-`DRAFT` or past bookings, cancelling at/after `startTime`, and approving non-`PENDING_APPROVAL` records (`400`).                                                                    |
| **Enforce 4-hour daily user booking quota (`BR-04`)**                       | Aggregates non-cancelled booking durations in the `[00:00Z, 24:00Z)` UTC day window and rejects requests exceeding `14,400,000 ms` (`400 DailyQuotaExceededError`).                                       |
| **Evaluate conflict, VIP routing & 30-min SLA (`BR-02`, `BR-05`, `CR-08`)** | Rejects overlapping `CONFIRMED` bookings (`409`), routes `VIP_` rooms to `PENDING_APPROVAL` with `submittedAt = now`, and expires undecided VIP bookings once `now >= min(submittedAt + 30m, startTime)`. |
| **Execute atomic conditional transitions & best-effort alerts**             | Serializes concurrent state transitions via `ReservationRepositoryPort.tryTransition()` and triggers `NotificationPort` without risking commit rollbacks.                                                 |

## 3. Design Elements, Ownership & Contracts

### Key Contract: `ReservationRepositoryPort` (`backend/src/modules/reservation/reservation.port.ts`)

```ts
export interface ReservationRepositoryPort {
  getById(id: number): Promise<ReservationRecord undefined |>;
  getResourceById(resourceId: string): Promise<ResourceRecord undefined |>;
  getActiveForUserOnDay(
    userId: string,
    dayStart: Date,
    dayEnd: Date,
  ): Promise<ReservationRecord[]>;
  hasConfirmedOverlap(
    resourceId: string,
    startTime: Date,
    endTime: Date,
    excludeId?: number,
  ): Promise<boolean>;
  tryTransition(
    reservationId: number,
    expectedState: string,
    newState: string,
    enforceNoOverlap: boolean,
    submittedAt?: Date | null | undefined,
  ): Promise<boolean>;
  cleanupExpired(now: Date, approvalTtlMs?: number): Promise<number>;
}

```

- **Preconditions (`tryTransition`):** `reservationId > 0`, `expectedState` and `newState` are valid `ReservationState` values, and `startTime < endTime` on the persisted row.
- **Postcondition (`tryTransition`):** Returns `true` iff the target row was in `expectedState` and (when `enforceNoOverlap === true`) zero other `CONFIRMED` rows overlapped `[startTime, endTime)` on the same `resourceId` at commit time; updates `state` (and `submitted_at` when supplied) atomically.
- **Failure Behavior:** Returns `false` if a concurrent transaction altered the row's state or inserted an overlapping `CONFIRMED` booking; `ReservationService` re-reads the row to distinguish `InvalidStateTransitionError` (`400`) from `ReservationConflictError` (`409`).

### Key Contract: `NotificationPort` (`backend/src/modules/reservation/notification.port.ts`)

```ts
export interface NotificationPort {
  notifyReservationUpdated(event: ReservationNotificationEvent): Promise<void>;
}
```

- **Contract:** Called strictly after a durable state transition (`CONFIRMED`, `PENDING_APPROVAL`, or admin `CANCELLED`). Rejections are caught by `ReservationService.notifyBestEffort()` and logged as structured `WARN` JSON so domain transactions remain unaffected.

## 4. Focused Structural View & Internal Sequence

```text
+----------------------- Reservation Lifecycle Unit -----------------------+
|                                                                          |
|  [ReservationService] --------> [ReservationDomain]                      |
|         |   |    \               - ensureCanConfirm(now)                 |
|         |   |     \              - confirm(hasConflict, requiresApproval)|
|         |   |      \             - isExpired(now, approvalTtlMs)         |
|         |   |       \            - approve(hasConflict) / reject()       |
|         |   |        \           - cancel(now)                           |
|         |   |         +-------> [BookingPolicy]                          |
|         |   |                    - validateDailyQuota(existing, s, e)    |
|         |   v                                                            |
|         |  <<interface>> [NotificationPort] <--- [ConsoleNotificationAdapter]
|         v                                                                |
|  <<interface>> [ReservationRepositoryPort]                               |
+---------|----------------------------------------------------------------+
          | implements
          v
  [ReservationRepository] ---> [PostgreSQL 16 (reservations, resources)]

```

## 5. Significant Operations & Decision Algorithms

### Operation 1: `ReservationDomain.confirm(hasConflict, requiresApproval)`

- **Preconditions:** `ensureCanConfirm(now)` succeeded (`state === "DRAFT"` and `now < startTime`).
- **Decision Branches:**

1. If `hasConflict === true` → throw `ReservationConflictError` (`409`); `state` remains `"DRAFT"`.
2. Else if `requiresApproval === true` (`resourceId.startsWith("VIP_")`) → set `state = "PENDING_APPROVAL"` (service persists `submittedAt = now`).
3. Else → set `state = "CONFIRMED"`.

### Operation 2: `BookingPolicy.validateDailyQuota(existingBookings, newStart, newEnd)`

```text
MAX_DAILY_MS = 4 * 60 * 60 * 1000  // 14,400,000 ms (4 hours)
existingMs   = sum(b.endTime.getTime() - b.startTime.getTime() for b in existingBookings)
requestedMs  = newEnd.getTime() - newStart.getTime()

if (existingMs + requestedMs > MAX_DAILY_MS):
    throw DailyQuotaExceededError("Domain Rule Violation: 4-hour daily booking limit exceeded")

```

### Operation 3: `ReservationDomain.isExpired(now, approvalTtlMs = 30 min)` _(Updated for CR-08)_

```text
if (now >= this.startTime):
    return true
if (this.submittedAt !== null):
    return now.getTime() >= this.submittedAt.getTime() + approvalTtlMs
return false

```

- **Boundary Semantics:** Strictly expired at `now === submittedAt + 30:00` (`AC-03`) and strictly valid at `29:59` (`AC-01`).

### Decisions Intentionally Left to Implementation Code

- Express HTTP route registration (`backend/src/app.ts`), centralized `DomainError` / `ZodError` → HTTP status serialization (`backend/src/core/errors.ts`), Drizzle SQL builder syntax, and React component rendering (`frontend/src/components/`).

## 6. Design ↔ Code Consistency Table

| Detailed Design Decision                                        | Implemented? | Code / Test Evidence                                                                               | Action   |
| --------------------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------- | -------- |
| **`ReservationDomain` state machine & guards**                  | **YES**      | `backend/src/modules/reservation/reservation.domain.ts`                                            | **Keep** |
| **`BookingPolicy` 4-hour daily UTC quota**                      | **YES**      | `BookingPolicy.validateDailyQuota()` in `reservation.domain.ts`                                    | **Keep** |
| **30-minute VIP approval SLA (`CR-08`)**                        | **YES**      | `submittedAt` in `schema.ts` + `0002_low_outlaw_kid.sql`, `isExpired()`, `cleanupExpired()`        | **Keep** |
| **Explicit `ReservationRepositoryPort` interface**              | **YES**      | `backend/src/modules/reservation/reservation.port.ts` implemented by `ReservationRepository`       | **Keep** |
| **Isolated `NotificationPort` best-effort boundary (`ADR-01`)** | **YES**      | `backend/src/modules/reservation/notification.port.ts` + `notifyBestEffort()`                      | **Keep** |
| **Isolated unit test suite (`C05`)**                            | **YES**      | `backend/src/modules/reservation/reservation.domain.test.ts` (7 passing tests, zero DB dependency) | **Keep** |
| **Parallel `Promise.all` concurrent confirm test (`F-03`)**     | **YES**      | `backend/src/modules/reservation/reservation.test.ts` (`[200, 409]` verified against PostgreSQL)   | **Keep** |
| **Automated architecture conformance check (`C03 L2`)**         | **YES**      | `backend/src/architecture.test.ts` (3 passing static boundary checks)                              | **Keep** |

```

```
