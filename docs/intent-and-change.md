# Intent, Behavior Specification & Controlled Change Log

**Project:** Campus Study Room Reservation System (`swe-study-room-reservation`)  
**Repository:** `https://github.com/abdul-kasif/swe-study-room-reservation`  
**Team:** Abdul Kasif Rajamaideen Abdulrahuman (`RAJ0111`), Nithik Anandkumar (`ANA0013`), Subash Soundararajan (`SOU0156`)

## Revision History

| Revision   | Milestone | Date       | Baseline / Commit | Summary of Change                                                                                                             |
| :--------- | :-------- | :--------- | :---------------- | :---------------------------------------------------------------------------------------------------------------------------- |
| **v0.1**   | C01–C02   | 2026-11-18 | `eaccf31`         | Initial Project Frame, Future Pressure (`C`), Shared Business Rules (`BR-01`–`BR-04`), and core operations (`OP-01`–`OP-04`). |
| **v0.2**   | C02       | 2026-11-22 | `4f44aed`         | Added VIP Room Admin Approval workflow (`OP-05`, `BR-05`), `PENDING_APPROVAL` state, and expired draft/request cleanup.       |
| **v0.2.1** | C03–C07   | 2026-11-26 | `e1ab6cf`         | Added JWT/RBAC authentication (`STUDENT` / `ADMIN`), daily room schedule view, and closed C06 findings (`F-01`–`F-03`).       |
| **v0.3**   | C08–C09   | 2026-12-06 | `f787540`         | Accepted and integrated `CR-08` (30-minute VIP approval SLA via `submitted_at` and lazy expiry guard).                        |

---

# Project Frame

### 1. Problem & Operational Context

University students frequently compete for shared campus study rooms and high-demand conference rooms during peak coursework and exam periods. Without a centralized reservation system enforcing exclusive room occupancy, daily fair-use limits, and administrative oversight for special rooms, students experience double-booked spaces, room hoarding, and wasted trips across campus.

### 2. Target Users & Actors

- **Student (`STUDENT`):** Self-registers or signs in, browses active rooms and anonymized daily schedules, creates and confirms study room reservations within fair-use limits, and cancels upcoming bookings when plans change.
- **Campus Facility Administrator (`ADMIN`):** Reviews pending VIP room requests, approves or rejects them within policy deadlines, inspects system-wide reservations, and cleans up stale unconfirmed bookings.

### 3. Core Domain & Entities

- **Resource (`resources`):** A bookable campus study room identified by `resourceId` (e.g., standard rooms `Room-A`, `Room-B`, `Room-C`; VIP conference rooms `VIP_Room-A`, `VIP_Room-B`), with human-readable `name` and lifecycle flag `isActive`.
- **User (`users`):** An authenticated campus actor with unique `username`, `fullName`, bcrypt-hashed password, and role (`STUDENT` or `ADMIN`).
- **Reservation (`reservations`):** A time-bounded booking linking a `User` (`userId`) and a `Resource` (`resourceId`) over a half-open UTC interval `[startTime, endTime)`, governed by explicit lifecycle `state` and optional `submittedAt` timestamp (added in `v0.3`).

### 4. Core Operations & Lifecycle States

- **States:** `DRAFT`, `PENDING_APPROVAL` (added in `v0.2`), `CONFIRMED`, `CANCELLED`.
- **Operations:** Create Reservation (`OP-01`), Check Availability & Room Schedule (`OP-02`), Confirm Reservation (`OP-03`), Cancel Reservation (`OP-04`), and Approve / Reject VIP Reservation & Expired Cleanup (`OP-05`, `v0.2`).

### 5. Domain-Specific Business Rules

- **Common Overlap Invariant (`BR-01`, `BR-02`):** Half-open intervals `[startTime, endTime)` with zero overlapping `CONFIRMED` reservations per room.
- **Cancellation Policy (`BR-03`):** Bookings may be cancelled strictly before `startTime`; repeated cancellation is idempotent.
- **4-Hour Daily Fair-Use Quota (`BR-04`):** A student may hold at most 4 cumulative hours of non-cancelled reservations per UTC calendar day.
- **VIP Approval & SLA (`BR-05`, `v0.2` / `v0.3`):** `VIP_` rooms require `ADMIN` approval before reaching `CONFIRMED` and expire if undecided at `min(submittedAt + 30 min, startTime)`.

### 6. External & System Boundaries

- **Notification Service (`NotificationPort`):** External delivery channel for reservation confirmation, approval, and rejection alerts. Isolated behind a port/adapter boundary (`ADR-01`) so notification outages never roll back committed database state.
- **Database Boundary (`PostgreSQL 16`):** Authoritative transactional persistence for resources, users, and reservation state transitions.
- **Authentication Boundary (Self-Issued JWT):** Local username/password authentication (`bcryptjs` + 8-hour HS256 JWTs) standing in for future institutional SSO/IdP integration.

### 7. Scope (In Scope vs. Out of Scope)

- **In Scope:** Authenticated web portals for `STUDENT` and `ADMIN`, CRUD/lifecycle API for reservations, atomic conflict prevention, 4-hour daily quota enforcement, VIP approval queue with 30-minute SLA, anonymized room schedules, and containerized local deployment.
- **Out of Scope:** Live university SSO/LDAP integration, external SMTP/SMS gateway delivery, automated physical door-lock hardware integration, recurring weekly series bookings, and multi-campus tenancy.

### 8. Technical & Course Constraints

- Reproducible containerized stack (`Docker Compose`, `Node.js 24`, `PostgreSQL 16`) runnable on Linux, macOS, and Windows from a clean checkout.
- Strict separation between HTTP transport, domain business rules, and SQL persistence so domain logic remains independently testable.
- Single authoritative server clock (UTC) for quota windows, start-time cutoffs, and approval deadlines.

### 9. Quality Priorities

1. **Consistency & Concurrency Safety:** Zero double-booked `CONFIRMED` slots even under simultaneous confirmation requests.
2. **Authorization & Privacy:** Strict `STUDENT`/`ADMIN` RBAC, caller ownership enforcement on mutations, and anonymized public room schedules (no `userId` leakage).
3. **Verifiability & Operability:** Fast isolated domain unit tests, real PostgreSQL integration tests, automated CI, and structured diagnostic logging on `5xx` failures.

### 10. Team & Ownership

- **Abdul Kasif Rajamaideen Abdulrahuman (`RAJ0111`):** Architecture, Backend Domain/API, Database Migrations, Frontend Portals.
- **Nithik Anandkumar (`ANA0013`):** Specification Review, Test Design, Peer Code Reviews, Verification & Risk Tracking.
- **Subash Soundararajan (`SOU0156`):** Infrastructure/Docker Setup, Clean-Checkout Verification, Operational Trials & Validation Support.

### 11. Success Criteria (CP1 & Final Delivery)

- **CP1 Walking Skeleton:** End-to-end `POST /api/reservations` flow validating input, enforcing quota, persisting to PostgreSQL, and verified by an automated test.
- **Final Release:** All five operations (`OP-01`–`OP-05`), invariants (`BR-01`–`BR-05`), `CR-08` acceptance conditions (`AC-01`–`AC-04`), CI pipeline, operational trials, and user validation passed with full repository traceability.

### 12. Key Assumptions & Initial Risks

- Demo/seeded accounts (`student1`, `student2`, `admin1`) and 5 campus rooms represent realistic university usage without requiring live university directory feeds.
- Daily fair-use quotas are computed on UTC calendar days (`00:00Z–24:00Z`), documented explicitly as a known timezone boundary trade-off.

---

## Selected Future Pressure

- **Selected Pressure:** **C — Concurrency & Contention**
- **Rationale:** Campus study rooms are scarce resources with sharp demand spikes (e.g., exam weeks and the start of each hour when students simultaneously select the same slot in the 24-hour timetable). Under naive read-then-write confirmation logic, two students clicking "Confirm Booking" on the same room and time window within milliseconds of each other would both observe an empty slot and create overlapping `CONFIRMED` bookings. Designing around **Concurrency & Contention** drives our core persistence strategy—atomic conditional SQL transitions (`tryTransition` with `NOT EXISTS`)—and justifies dedicated parallel race-condition tests (`F-03`).

---

# Shared Business Rules (BR-01–BR-05)

All operation specifications reference these canonical definitions so rules are maintained in a single place:

| Rule ID   | Name                                  | Formal Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Introduced / Updated              |
| :-------- | :------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------- |
| **BR-01** | **Half-Open Time Interval**           | Every reservation covers a strict half-open interval `[startTime, endTime)` where `startTime < endTime`. Two intervals `[s1, e1)` and `[s2, e2)` overlap iff `s1 < e2 AND e1 > s2`. Adjacent intervals (`e1 == s2`, e.g., `10:00–12:00` and `12:00–14:00`) do **not** overlap.                                                                                                                                                                                                                               | `v0.1`                            |
| **BR-02** | **Exclusive Resource Invariant**      | For any given `resourceId`, at most one reservation in state `CONFIRMED` may occupy any instant in time. `DRAFT`, `PENDING_APPROVAL`, and `CANCELLED` reservations do not block availability or trigger `BR-02` conflicts.                                                                                                                                                                                                                                                                                   | `v0.1`                            |
| **BR-03** | **Pre-Start Idempotent Cancellation** | Any reservation in `DRAFT`, `PENDING_APPROVAL`, or `CONFIRMED` may be cancelled only while `now < startTime`. Attempting to cancel at or after `startTime` (`now >= startTime`) is rejected (`400`). Cancelling an already `CANCELLED` reservation is **idempotent** (`200 OK`, no state change).                                                                                                                                                                                                            | `v0.1`                            |
| **BR-04** | **4-Hour Daily User Quota**           | The total duration of a user's non-cancelled reservations (`state != 'CANCELLED'`) starting within the same UTC calendar day `[00:00:00.000Z, 24:00:00.000Z)` must not exceed 4 hours (`14,400,000 ms`), inclusive of the requested booking.                                                                                                                                                                                                                                                                 | `v0.1`                            |
| **BR-05** | **VIP Approval & Expiry SLA**         | Resources whose `resourceId` starts with `VIP_` require `ADMIN` approval: confirming a `DRAFT` transitions it to `PENDING_APPROVAL` and records `submittedAt = now`. An `ADMIN` may `approve` (`→ CONFIRMED`, subject to `BR-02`) or `reject` (`→ CANCELLED`). A `PENDING_APPROVAL` reservation expires once `now >= startTime` (`v0.2`) **or** `now >= submittedAt + APPROVAL_TTL_MINUTES` (default 30 minutes, added in `v0.3 / CR-08`), transitioning to `CANCELLED` and rejecting late approval (`400`). | `v0.2` → updated `v0.3` (`CR-08`) |

---

# Requirement Acceptance Gate

Every core requirement passed the 9-question acceptance gate prior to baseline sign-off:

| Req ID     | Statement Summary                                                                     | Meaning | Need | Observable                                  | Feasible         | Verifiable          | State / Time                   | Concurrency                | Consistency              | Unknowns Resolved                          | Gate Result |
| :--------- | :------------------------------------------------------------------------------------ | :------ | :--- | :------------------------------------------ | :--------------- | :------------------ | :----------------------------- | :------------------------- | :----------------------- | :----------------------------------------- | :---------- |
| **REQ-01** | Create `DRAFT` booking for active room within 4h UTC daily quota (`OP-01`).           | Clear   | Yes  | `201` + DB row                              | Yes              | Yes (`vitest`)      | `start < end`, UTC day         | Non-blocking `DRAFT`       | Matches `BR-01`, `BR-04` | Quota counts `DRAFT`+`PENDING`+`CONFIRMED` | **PASS**    |
| **REQ-02** | Check room slot availability & daily schedule without leaking user IDs (`OP-02`).     | Clear   | Yes  | `AVAILABLE`/`UNAVAILABLE` & `bookedSlots[]` | Yes              | Yes (`vitest`)      | `[start, end)`, `YYYY-MM-DD`   | Read-only snapshot         | Matches `BR-01`, `BR-02` | Only `CONFIRMED` blocks slots              | **PASS**    |
| **REQ-03** | Confirm valid `DRAFT` on active room when no confirmed overlap exists (`OP-03`).      | Clear   | Yes  | `200` + `CONFIRMED` / `PENDING_APPROVAL`    | Yes              | Yes (`vitest`)      | `DRAFT` only, `now < start`    | Protected by `REQ-04`      | Matches `BR-02`, `BR-05` | Must re-check `isActive` & ownership       | **PASS**    |
| **REQ-04** | Under concurrent conflicting confirmations, at most one reaches `CONFIRMED`.          | Clear   | Yes  | `1x 200`, `1x 409`                          | Yes (atomic SQL) | Yes (`Promise.all`) | Atomic CAS `DRAFT → CONFIRMED` | Core invariant             | Enforces `BR-02`         | Enforced via DB `NOT EXISTS`               | **PASS**    |
| **REQ-05** | Cancel reservation before `startTime` idempotently (`OP-04`).                         | Clear   | Yes  | `200` (`CANCELLED`) / `400`                 | Yes              | Yes (`vitest`)      | `now < startTime`              | Atomic CAS `→ CANCELLED`   | Matches `BR-03`          | Repeat cancel returns `200`                | **PASS**    |
| **REQ-06** | (`v0.2` / `v0.3`) Admin approves/rejects VIP `PENDING_APPROVAL` within SLA (`OP-05`). | Clear   | Yes  | `200` / `400` expired / `409` conflict      | Yes              | Yes (`vitest`)      | `min(submittedAt+30m, start)`  | Atomic CAS + overlap guard | Matches `BR-02`, `BR-05` | Lazy expiry + manual cleanup (`CR-08`)     | **PASS**    |

---

# Baseline v0.1 (OP-01–OP-04)

## OP-01 — Create Reservation

| Field                                     | Specification                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| :---------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1. Operation ID & Name**                | `OP-01` — Create Reservation                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **2. Linked Requirements**                | `REQ-01`                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **3. Primary Actor(s)**                   | Authenticated `STUDENT` (or `ADMIN`)                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **4. Trigger / Endpoint**                 | `POST /api/reservations`                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **5. Inputs & Validation**                | JSON body: `{ resourceId: string (non-empty), startTime: ISO-8601 Date, endTime: ISO-8601 Date }`. Caller identity `userId` derived exclusively from verified JWT (`req.user.sub`). Rejects `startTime >= endTime` or malformed fields with HTTP `422`.                                                                                                                                                                                                 |
| **6. Preconditions**                      | Valid Bearer JWT; target `resourceId` exists in `resources` with `isActive = true`.                                                                                                                                                                                                                                                                                                                                                                     |
| **7. Referenced Business Rules**          | `BR-01` (half-open interval), `BR-04` (4-hour daily UTC quota).                                                                                                                                                                                                                                                                                                                                                                                         |
| **8. Main Success Scenario**              | 1. Middleware verifies Bearer JWT and attaches `req.user`.<br>2. Controller parses body via `CreateReservationBodySchema`.<br>3. Service loads resource and verifies `isActive === true`.<br>4. Service fetches caller's non-cancelled bookings for the UTC day of `startTime` and runs `BookingPolicy.validateDailyQuota()`.<br>5. Repository inserts a new row in `reservations` with `state = 'DRAFT'`.<br>6. Controller returns HTTP `201 Created`. |
| **9. Postconditions (Success)**           | New `DRAFT` reservation persisted in PostgreSQL with generated `id`. Room availability for other users is unchanged (`DRAFT` does not block slots).                                                                                                                                                                                                                                                                                                     |
| **10. Alternative / Failure Paths**       | - Missing/invalid JWT → `401 UnauthorizedError`.<br>- Invalid payload or `startTime >= endTime` → `422 Validation Error`.<br>- Missing or inactive room (`isActive = false`) → `404 ResourceNotFoundError`.<br>- Cumulative daily duration > 4 hours → `400 DailyQuotaExceededError`.                                                                                                                                                                   |
| **11. Concurrency & Idempotency**         | Non-idempotent (each call creates a distinct `DRAFT` record). Creating a `DRAFT` never conflicts with other drafts.                                                                                                                                                                                                                                                                                                                                     |
| **12. Observable Outputs & Side Effects** | HTTP `201` JSON: `{ id, resourceId, startTime, endTime, state: "DRAFT" }`. Persisted row in `reservations`.                                                                                                                                                                                                                                                                                                                                             |
| **13. Verification Examples**             | - **Positive:** Valid 2h slot on `Room-A` → `201`, `state = "DRAFT"`.<br>- **Negative/Boundary:** 3h + 2h on same UTC day → `400 DailyQuotaExceededError`; `Room-Closed` → `404`; `startTime >= endTime` → `422`.                                                                                                                                                                                                                                       |

---

## OP-02 — Check Availability & Daily Room Schedule

| Field                                     | Specification                                                                                                                                                                                                                                                                                                            |
| :---------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Operation ID & Name**                | `OP-02` — Check Availability (and Anonymized Room Schedule)                                                                                                                                                                                                                                                              |
| **2. Linked Requirements**                | `REQ-02`                                                                                                                                                                                                                                                                                                                 |
| **3. Primary Actor(s)**                   | Authenticated `STUDENT` or `ADMIN`                                                                                                                                                                                                                                                                                       |
| **4. Trigger / Endpoint**                 | `POST /api/availability` and `GET /api/resources/:resourceId/schedule?date=YYYY-MM-DD`                                                                                                                                                                                                                                   |
| **5. Inputs & Validation**                | - Availability: `{ resourceId, startTime, endTime }` with `startTime < endTime` (`422` otherwise).<br>- Schedule: path `resourceId` (non-empty) and query `date` matching `/^\d{4}-\d{2}-\d{2}$/` (`422` otherwise).                                                                                                     |
| **6. Preconditions**                      | Valid Bearer JWT; target `resourceId` exists and `isActive = true`.                                                                                                                                                                                                                                                      |
| **7. Referenced Business Rules**          | `BR-01` (`[start, end)`), `BR-02` (only `CONFIRMED` bookings occupy slots).                                                                                                                                                                                                                                              |
| **8. Main Success Scenario**              | 1. Middleware verifies Bearer JWT.<br>2. Controller validates inputs.<br>3. Service verifies `resource.isActive === true`.<br>4. Repository queries `CONFIRMED` reservations overlapping the requested interval (or UTC day window for schedule).<br>5. Controller returns HTTP `200 OK` with `{ status: "AVAILABLE"     | "UNAVAILABLE" }`or`{ resourceId, date, bookedSlots: [{ startTime, endTime }] }`. |
| **9. Postconditions (Success)**           | Read-only operation; zero database state mutations.                                                                                                                                                                                                                                                                      |
| **10. Alternative / Failure Paths**       | - Missing/invalid JWT → `401`.<br>- Invalid interval or malformed `date` → `422`.<br>- Inactive or non-existent room → `404 ResourceNotFoundError`.                                                                                                                                                                      |
| **11. Concurrency & Idempotency**         | Strictly idempotent and read-only. Returns point-in-time snapshot; authoritative conflict enforcement occurs atomically at confirmation (`OP-03`).                                                                                                                                                                       |
| **12. Observable Outputs & Side Effects** | HTTP `200` JSON. Schedule response strictly omits `userId` to preserve student privacy.                                                                                                                                                                                                                                  |
| **13. Verification Examples**             | - **Positive:** Overlapping `DRAFT` returns `AVAILABLE`; adjacent slot `[12:00, 14:00)` next to `CONFIRMED` `[10:00, 12:00)` returns `AVAILABLE`; schedule omits `userId`.<br>- **Negative/Boundary:** Overlapping `CONFIRMED` `[11:00, 13:00)` returns `UNAVAILABLE`; inactive room → `404`; `date=15-05-2030` → `422`. |

---

## OP-03 — Confirm Reservation

| Field                                     | Specification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| :---------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Operation ID & Name**                | `OP-03` — Confirm Reservation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **2. Linked Requirements**                | `REQ-03`, `REQ-04`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **3. Primary Actor(s)**                   | Authenticated `STUDENT` (owner of the reservation) or `ADMIN`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **4. Trigger / Endpoint**                 | `POST /api/reservations/:id/confirm`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **5. Inputs & Validation**                | Path parameter `id` coerced to positive integer (`ConfirmReservationParamsSchema`; invalid IDs → `422`). Actor identity taken from `req.user`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **6. Preconditions**                      | Valid Bearer JWT; reservation exists; caller owns reservation (or has `ADMIN` role); resource is still `isActive = true`; reservation is in `DRAFT` state; `now < startTime`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **7. Referenced Business Rules**          | `BR-01`, `BR-02` (Exclusive Resource Invariant), `BR-05` (`VIP_` routing added in `v0.2`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **8. Main Success Scenario**              | 1. Middleware verifies JWT; controller validates `:id`.<br>2. Service loads reservation (`404` if missing) and verifies caller ownership (`403` if another student).<br>3. Service loads resource and verifies `isActive === true` (`404` if deactivated).<br>4. Domain verifies `state === "DRAFT"` and `now < startTime`.<br>5. Repository checks for overlapping `CONFIRMED` reservations (`BR-02`).<br>6. Domain resolves target state: `CONFIRMED` for standard rooms, or `PENDING_APPROVAL` for `VIP_` rooms (`v0.2`).<br>7. Repository executes atomic conditional update `tryTransition(id, "DRAFT", targetState, enforceNoOverlap=true, submittedAt)`.<br>8. Service triggers best-effort `NotificationPort` and returns HTTP `200 OK`. |
| **9. Postconditions (Success)**           | Standard room: reservation persisted as `CONFIRMED` and blocks overlapping confirmations under `BR-02`. VIP room (`v0.2`/`v0.3`): persisted as `PENDING_APPROVAL` with `submittedAt = now`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **10. Alternative / Failure Paths**       | - Missing/invalid JWT → `401 UnauthorizedError`.<br>- Different student attempts to confirm → `403 ForbiddenError`.<br>- Reservation missing → `404 ReservationNotFoundError`; room deactivated → `404 ResourceNotFoundError`.<br>- State not `DRAFT` or `now >= startTime` → `400 InvalidStateTransitionError`.<br>- Overlapping `CONFIRMED` booking (pre-check or concurrent race) → `409 ReservationConflictError` (`DRAFT` unchanged).<br>- Non-numeric `:id` → `422 Validation Error`.                                                                                                                                                                                                                                                      |
| **11. Concurrency & Idempotency**         | Non-idempotent (confirming an already `CONFIRMED` booking returns `400`). Concurrent confirmations for overlapping slots are serialized by the atomic SQL `WHERE state = 'DRAFT' AND NOT EXISTS (...)` guard (`REQ-04`), guaranteeing at most one winner (`200`) and conflict (`409`) for losers.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **12. Observable Outputs & Side Effects** | HTTP `200` JSON: `{ id, state }`. Best-effort notification emitted via `NotificationPort` (failure logged as warning, never reverts DB commit).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **13. Verification Examples**             | - **Positive:** Standard `DRAFT` → `200 CONFIRMED`; VIP `DRAFT` → `200 PENDING_APPROVAL` with non-null `submittedAt`.<br>- **Negative/Boundary:** Parallel `Promise.all` confirm on overlapping drafts → `[200, 409]`; deactivated room → `404`; cross-user student → `403`; already confirmed → `400`.                                                                                                                                                                                                                                                                                                                                                                                                                                          |

---

## OP-04 — Cancel Reservation

| Field                                     | Specification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| :---------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Operation ID & Name**                | `OP-04` — Cancel Reservation                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **2. Linked Requirements**                | `REQ-05`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **3. Primary Actor(s)**                   | Authenticated `STUDENT` (owner) or `ADMIN`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **4. Trigger / Endpoint**                 | `POST /api/reservations/:id/cancel`                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **5. Inputs & Validation**                | Path parameter `id` (positive integer; `422` if invalid). Actor derived from `req.user`.                                                                                                                                                                                                                                                                                                                                                                                                              |
| **6. Preconditions**                      | Valid Bearer JWT; reservation exists; caller owns reservation (or is `ADMIN`); if not already `CANCELLED`, `now < startTime`.                                                                                                                                                                                                                                                                                                                                                                         |
| **7. Referenced Business Rules**          | `BR-03` (Pre-Start Idempotent Cancellation).                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **8. Main Success Scenario**              | 1. Middleware verifies JWT; controller validates `:id`.<br>2. Service loads reservation (`404` if missing) and verifies ownership (`403` if another student).<br>3. Domain calls `cancel(now)`: if already `CANCELLED`, returns `false` (no-op); otherwise enforces `now < startTime` and sets `state = "CANCELLED"`.<br>4. If state changed, repository atomically transitions `previousState → CANCELLED` via `tryTransition(..., enforceNoOverlap=false)`.<br>5. Controller returns HTTP `200 OK`. |
| **9. Postconditions (Success)**           | Reservation is persisted as `CANCELLED`; slot is immediately freed for `BR-02` availability and duration is reclaimed from the user's `BR-04` 4-hour daily quota.                                                                                                                                                                                                                                                                                                                                     |
| **10. Alternative / Failure Paths**       | - Missing/invalid JWT → `401`.<br>- Different student attempts to cancel → `403 ForbiddenError`.<br>- Reservation not found → `404 ReservationNotFoundError`.<br>- `now >= startTime` on active booking → `400 InvalidStateTransitionError`.                                                                                                                                                                                                                                                          |
| **11. Concurrency & Idempotency**         | **Idempotent:** repeating `cancel` on an already `CANCELLED` reservation (or racing two cancel requests) safely returns HTTP `200` with `{ id, state: "CANCELLED" }`.                                                                                                                                                                                                                                                                                                                                 |
| **12. Observable Outputs & Side Effects** | HTTP `200` JSON: `{ id, state: "CANCELLED" }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **13. Verification Examples**             | - **Positive:** Future `CONFIRMED` booking cancelled once (`200`) and cancelled a second time (`200`, idempotent).<br>- **Negative/Boundary:** Booking with `startTime` in the past → `400`; cross-user attempt → `403`; unknown ID `999999` → `404`.                                                                                                                                                                                                                                                 |

> **Baseline v0.1 Acceptance Record:** Accepted by Abdul Kasif (`RAJ0111`), Nithik Anandkumar (`ANA0013`), and Subash Soundararajan (`SOU0156`) on `2026-11-18` (commit `eaccf31`) after verifying all four core slices against `BR-01`–`BR-04`.

---

# Visual Behavior Models (Updated for v0.2 / v0.3)

## Use-Case View

```mermaid
flowchart LR
    Student([Student])
    Admin([Campus Admin])
    Notif([Notification Service])

    subgraph StudyRoomSystem[Study Room Reservation System]
        UC0([Register / Sign In])
        UC1([OP-01: Create Draft Reservation])
        UC2([OP-02: Check Availability & Daily Schedule])
        UC3([OP-03: Confirm Reservation])
        UC4([OP-04: Cancel Reservation])
        UC5([OP-05: Approve / Reject VIP Reservation])
        UC6([Cleanup Expired Drafts & Pending Requests])
    end

    Student --> UC0
    Student --> UC1
    Student --> UC2
    Student --> UC3
    Student --> UC4

    Admin --> UC0
    Admin --> UC2
    Admin --> UC4
    Admin --> UC5
    Admin --> UC6

    UC3 -.->|best-effort alert| Notif
    UC5 -.->|best-effort alert| Notif

```

## Reservation Lifecycle Statechart

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'primaryColor': '#f8fafc', 'primaryBorderColor': '#64748b', 'lineColor': '#475569', 'fontFamily': 'ui-sans-serif, system-ui, sans-serif'}, 'flowchart': {'nodeSpacing': 60, 'rankSpacing': 80}}}%%
stateDiagram-v2
    direction TB

    [*] --> DRAFT: <b>OP-01 Create Reservation</b><br/>[active room & BR-04 <= 4h/day]

    DRAFT --> CONFIRMED: <b>OP-03 Confirm</b><br/>[standard room & now < start & no BR-02 overlap]

    DRAFT --> PENDING_APPROVAL: <b>OP-03 Confirm (v0.2)</b><br/>[VIP_ room & now < start & no BR-02 overlap]<br/>/ record submittedAt = now (CR-08)

    DRAFT --> CANCELLED: <b>OP-04 Cancel</b> [now < start]<br/>OR <b>Admin Cleanup</b> [now >= start]

    PENDING_APPROVAL --> CONFIRMED: <b>OP-05 Admin Approve</b><br/>[now < min(submittedAt+30m, start) & no BR-02 overlap]

    PENDING_APPROVAL --> CANCELLED: <b>OP-05 Admin Reject</b><br/>OR <b>Lazy Expiry</b> [now >= min(submittedAt+30m, start)]<br/>OR <b>OP-04 Cancel</b> [now < start]<br/>OR <b>Admin Cleanup</b>

    CONFIRMED --> CANCELLED: <b>OP-04 Cancel</b> [now < start]

    CANCELLED --> CANCELLED: <b>OP-04 Cancel</b> (Idempotent no-op)
    CANCELLED --> [*]

```

## Activity Flows

### Confirm Reservation & VIP Approval Flow (`OP-03` & `OP-05`)

```mermaid
flowchart TD
    Start([POST /api/reservations/:id/confirm]) --> Auth{Valid JWT & Owner/Admin?}
    Auth -- No --> E401403[Return 401 / 403]
    Auth -- Yes --> Active{Reservation exists &\nRoom isActive?}
    Active -- No --> E404[Return 404 Not Found]
    Active -- Yes --> StateCheck{state == DRAFT &\nnow < startTime?}
    StateCheck -- No --> E400[Return 400 InvalidStateTransitionError]
    StateCheck -- Yes --> Overlap{Overlapping CONFIRMED\nbooking exists? BR-02}
    Overlap -- Yes --> E409[Return 409 ReservationConflictError]
    Overlap -- No --> VipCheck{resourceId starts\nwith VIP_? BR-05}

    VipCheck -- No --> AtomicStd[Atomic tryTransition:\nDRAFT -> CONFIRMED]
    AtomicStd -- Race Lost --> E409
    AtomicStd -- Applied --> Notify1[Best-effort NotificationPort] --> OKStd([Return 200 CONFIRMED])

    VipCheck -- Yes --> AtomicVip[Atomic tryTransition:\nDRAFT -> PENDING_APPROVAL\nset submittedAt = now]
    AtomicVip -- Race Lost --> E409
    AtomicVip -- Applied --> Notify2[Best-effort NotificationPort] --> WaitAdmin([Return 200 PENDING_APPROVAL])

    WaitAdmin --> AdminAct([POST /api/reservations/:id/approval\nADMIN JWT])
    AdminAct --> Decision{decision == reject?}
    Decision -- Yes --> RejectDB[Transition -> CANCELLED] --> OKRej([Return 200 CANCELLED])
    Decision -- No --> Expiry{now >= startTime OR\nnow >= submittedAt + 30m?}
    Expiry -- Yes --> ExpireDB[Transition -> CANCELLED] --> Exp400([Return 400 Approval Expired])
    Expiry -- No --> AdminOverlap{Atomic tryTransition:\nPENDING -> CONFIRMED\nwith NOT EXISTS overlap}
    AdminOverlap -- Conflict --> E409
    AdminOverlap -- Applied --> Notify3[Best-effort NotificationPort] --> OKApp([Return 200 CONFIRMED])

```

---

# Baseline v0.2 Change Card (OP-05)

### Change Request Summary (`v0.1` → `v0.2`)

- **Need:** High-value campus conference rooms (`VIP_Room-A`, `VIP_Room-B`) cannot be auto-confirmed by students; they require review and explicit approval by a Campus Facility Administrator (`ADMIN`).
- **Pre-Edit Impact Analysis:**

| Slice / Artifact                   | Impact           | Reason                                                                                           |
| ---------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------ |
| **`OP-01` (Create Reservation)**   | **Unaffected**   | All bookings still start in `DRAFT` under `BR-04` (4-hour daily quota).                          |
| **`OP-02` (Check Availability)**   | **Unaffected**   | `PENDING_APPROVAL` does not block slots until an admin confirms it (`BR-02`).                    |
| **`OP-03` (Confirm Reservation)**  | **Affected**     | Must branch target state: `VIP_` rooms transition to `PENDING_APPROVAL` instead of `CONFIRMED`.  |
| **`OP-04` (Cancel Reservation)**   | **Minor Impact** | Students/Admins may also cancel `PENDING_APPROVAL` reservations prior to `startTime`.            |
| **`OP-05` (Approve / Reject VIP)** | **New Slice**    | Adds `POST /api/reservations/:id/approval` (`ADMIN` only) and `POST /api/admin/cleanup-expired`. |
| **Statechart & Use-Case Views**    | **Affected**     | Adds `ADMIN` actor, `PENDING_APPROVAL` state, and approve/reject/expiry transitions.             |

### OP-05 — Approve / Reject VIP Reservation (and Expired Cleanup)

| Field                                     | Specification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Operation ID & Name**                | `OP-05` — Process VIP Reservation Approval (plus Admin Expired Cleanup)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **2. Linked Requirements**                | `REQ-06` (extends `REQ-03`, `REQ-04`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **3. Primary Actor(s)**                   | Authenticated `ADMIN`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **4. Trigger / Endpoint**                 | `POST /api/reservations/:id/approval` and `POST /api/admin/cleanup-expired`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **5. Inputs & Validation**                | Path `id` (positive integer), JSON body `{ decision: "approve"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **6. Preconditions**                      | Valid `ADMIN` Bearer JWT; reservation exists and is in `PENDING_APPROVAL` state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **7. Referenced Business Rules**          | `BR-01`, `BR-02`, `BR-05` (VIP Approval & Expiry SLA).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **8. Main Success Scenario**              | 1. Middleware verifies JWT (`requireAuth`) and `ADMIN` role (`requireRole("ADMIN")`).<br>2. Controller validates `:id` and `decision`.<br> 3. Service loads reservation (`404` if missing) and verifies `state === "PENDING_APPROVAL"` (`400` otherwise).<br>4. If `decision === "reject"`, domain sets `CANCELLED`, repository applies transition, and returns `200`.<br>5. If `decision === "approve"`, domain checks `isExpired(now)` (`now >= startTime` in `v0.2`; `now >= min(submittedAt + 30m, startTime)` in `v0.3`). If expired, persists `CANCELLED` and throws `400`.<br>6. Repository checks confirmed overlap and executes atomic `tryTransition(id, "PENDING_APPROVAL", "CONFIRMED", enforceNoOverlap=true)`.<br> 7. Service emits best-effort notification and returns HTTP `200 OK`. |
| **9. Postconditions (Success)**           | Approved VIP reservation becomes `CONFIRMED` (blocking overlapping slots); rejected reservation becomes `CANCELLED`. `cleanup-expired` transitions all overdue `DRAFT`/`PENDING_APPROVAL` rows to `CANCELLED` and returns `{ cancelledCount }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **10. Alternative / Failure Paths**       | - Missing/invalid JWT → `401`; `STUDENT` role → `403 ForbiddenError`.<br>- Reservation missing → `404`.<br>- Not `PENDING_APPROVAL` → `400 InvalidStateTransitionError`.<br>- Expired (`now >= deadline`) → persists `CANCELLED` and returns `400 InvalidStateTransitionError`.<br>- Slot already confirmed by another booking → `409 ReservationConflictError`.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **11. Concurrency & Idempotency**         | Atomic SQL `tryTransition` prevents approving two conflicting VIP requests simultaneously (`1x 200`, `1x 409`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **12. Observable Outputs & Side Effects** | HTTP `200` JSON: `{ id, state }` (or `{ cancelledCount }` for cleanup). Best-effort notification emitted via `NotificationPort`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **13. Verification Examples**             | - **Positive:** Admin approves fresh `PENDING_APPROVAL` adjacent to existing `CONFIRMED` slot → `200 CONFIRMED`; Admin rejects → `200 CANCELLED`.<br> - **Negative/Boundary:** Past `startTime` or past 30-min SLA → `400` + persisted `CANCELLED`; `STUDENT` JWT → `403`; conflicting slot → `409`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

### Architecture Drivers Carried into C03

1. **Concurrent Conflict Safety (`REQ-04` / `BR-02`):** Must prevent race conditions on both standard confirmation and VIP approval at the database layer.
2. **Delayed Approval State Persistence (`OP-05`):** VIP bookings remain in `PENDING_APPROVAL` across disconnected sessions and server restarts until acted upon or cleaned up.
3. **External Notification Failure Isolation:** Notification delivery failures must never revert committed `CONFIRMED` or `PENDING_APPROVAL` rows.
4. **Resource Deactivation Consistency (`REQ-03`):** Deactivating a room must block confirmation of existing drafts as well as new draft creation.

> **Baseline v0.2 Acceptance Record:** Accepted by Abdul Kasif (`RAJ0111`), Nithik Anandkumar (`ANA0013`), and Subash Soundararajan (`SOU0156`) on `2026-11-22` (commit `4f44aed`).

---

# C08 / CR-08 — 30-Minute Approval Deadline for Pending VIP Reservations

**Change source and concrete project need:**

Facility / Campus Administrator: VIP study rooms (`VIP_Room-A`, `VIP_Room-B`) are high-demand spaces. Under Baseline `v0.2`, a student can submit a VIP booking (`PENDING_APPROVAL`) days in advance and leave it undecided until `startTime`, creating uncertainty and stale admin queues. If an admin does not approve a pending request within 30 minutes of submission, it must expire and no longer be confirmable as a valid booking.

**Before commit/tag, accepted spec/BR/ADR, schema and config:**

- **Baseline commit/tag:** `e1ab6cf` (`v0.2.1` pre-CR-08 full-stack baseline)
- **Accepted spec & rules:** `REQ-03`, `REQ-04`, `REQ-06`, `BR-01` (`[start, end)`), `BR-02` (Exclusive Resource Invariant), `BR-05` (`VIP_` admin approval) @ `v0.2`; `ADR-01`
- **Runtime & DB:** Node.js 24, TypeScript, Express 5, Drizzle ORM, PostgreSQL 16 (`docker-compose.yml`), migrations `0000_steep_blizzard.sql` + `0001_tired_thor.sql`
- **Test command:** `docker compose exec backend npm run test` (`npx vitest run`)

**Previous observable behavior / limitation:**

In `ReservationDomain.isExpired(now)` (`backend/src/modules/reservation/reservation.domain.ts`), a `PENDING_APPROVAL` reservation expired only when `now >= startTime`. The `reservations` table (`backend/src/db/schema.ts`) stored `start_time` and `end_time` but had no `submitted_at` timestamp, so pending requests remained approvable indefinitely prior to `startTime`.

**New intended behavior, scope and explicit out-of-scope:**

- **New intended behavior:** A `PENDING_APPROVAL` reservation has an approval deadline of `30 minutes` after submission (`deadline = min(submittedAt + APPROVAL_TTL_MINUTES, startTime)`, defaulting to `30`). Any approval attempt at or after the deadline is rejected (`400 InvalidStateTransitionError`) and transitions the reservation to `CANCELLED`.
- **In scope:** Recording `submittedAt = now` on VIP confirmation (`DRAFT → PENDING_APPROVAL`), enforcing the 30-minute SLA in `ReservationDomain.isExpired(now)`, `ReservationService.processApproval()`, and `ReservationRepository.cleanupExpired()`, schema migration `0002_low_outlaw_kid.sql`, configurable `APPROVAL_TTL_MINUTES`, and boundary/regression tests.
- **Explicit out-of-scope:** Background cron/scheduler workers (no worker runtime exists in the architecture), email/push reminder timers, or changes to standard (non-VIP) room confirmation rules.

**Acceptance conditions:**

- **AC-01 (Positive — within SLA):** An `ADMIN` approving a `PENDING_APPROVAL` reservation strictly before `deadline` (`now < deadline`, e.g., `29:59`) succeeds (`200 OK`, `state = "CONFIRMED"`), provided `BR-02` holds.
- **AC-02 (Negative — past SLA):** An `ADMIN` attempting to approve a `PENDING_APPROVAL` reservation after `deadline` (`now > deadline`, e.g., `30:01`) is rejected (`400 InvalidStateTransitionError`), and the persisted state becomes `CANCELLED`.
- **AC-03 (Exact boundary — at `30:00`):** At the exact instant `now === deadline` (`submittedAt + 30 minutes`), the reservation is treated as expired (`now >= deadline`), rejecting approval (`400`) and persisting `CANCELLED`.
- **AC-04 (Regression — `BR-02` & core operations):** `OP-01` Create, `OP-02` Availability/Schedule, `OP-04` Cancel, standard `OP-03` Confirm, `STUDENT`/`ADMIN` RBAC (`401`/`403`), `BR-04` 4-hour quota, and `BR-02` exclusive resource invariant remain intact.

**Impact analysis method and exact inspected artifacts:**

Traced from `REQ-03` / `BR-05` through `ReservationController.processApproval` → `ReservationService.confirmReservation` / `processApproval` → `ReservationDomain.isExpired` → `ReservationRepository.tryTransition` & `cleanupExpired` → `backend/src/db/schema.ts`:

| Dimension / Exact Location                                                                                                         | CHANGE / CHECK / NO IMPACT & Rationale                                                                                                                                                   | Action / Check                                                        | Owner / Evidence                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **Accepted spec / BR / state** (`docs/intent-and-change.md`)                                                                       | **CHANGE** — `BR-05` expiry condition updated from `now >= startTime` to `now >= min(submittedAt + 30m, startTime)`. Reuses existing `CANCELLED` state rather than adding a 5th state.   | Update `BR-05`, `OP-05`, and statechart to `v0.3`                     | Nithik Anandkumar (`ANA0013`) / this file                           |
| **Architecture / owner / interfaces** (`ReservationService`, `ReservationDomain`, `ReservationRepositoryPort`)                     | **CHECK** — `ReservationDomain` already owns expiry evaluation (`isExpired(now)`) and `ReservationService` supplies the single UTC server clock `now`.                                   | Verify single UTC clock & zero new runtime processes                  | Abdul Kasif (`RAJ0111`) / `docs/architecture-and-decisions.md`      |
| **Detailed design / code** (`reservation.domain.ts`, `reservation.service.ts`, `reservation.repository.ts`, `reservation.port.ts`) | **CHANGE** — Add `submittedAt` to `ReservationDomain`, pass `submittedAt = now` in `tryTransition` when entering `PENDING_APPROVAL`, and sweep overdue pending rows in `cleanupExpired`. | Update domain, port, service, and repository                          | Abdul Kasif (`RAJ0111`) / PR + unit tests                           |
| **Data / schema / migration** (`backend/src/db/schema.ts`, `backend/drizzle/0002_low_outlaw_kid.sql`)                              | **CHANGE** — `reservations` table lacks a submission timestamp. Add nullable `submitted_at` (`timestamp`).                                                                               | Generate & push Drizzle migration `0002_low_outlaw_kid.sql`           | Abdul Kasif (`RAJ0111`) / `0002_low_outlaw_kid.sql`                 |
| **Config / CI / release** (`.env.example`, `docker-compose.yml`, `.github/workflows/ci.yml`)                                       | **CHECK** — Expose optional `APPROVAL_TTL_MINUTES=30` (default `30`) so SLA is configurable without recompiling.                                                                         | Document default in `.env.example`, `docker-compose.yml`, `README.md` | Subash Soundararajan (`SOU0156`) / CI run                           |
| **Tests / integration / risk** (`reservation.domain.test.ts`, `reservation.test.ts`)                                               | **CHANGE** — Add exact boundary unit tests (`29:59`, `30:00`, `30:01`), integration SLA tests (`TC-CR08-03`), `cleanupExpired` SLA sweep, and `TC-C08-01`/`02` regression checks.        | Implement tests and execute `npm test`                                | Nithik Anandkumar (`ANA0013`) / Vitest output                       |
| **Operations / UI** (`POST /api/admin/cleanup-expired`, `AdminPortal.tsx`)                                                         | **CHECK** — No background worker exists (`NO IMPACT` on worker infra). `AdminPortal.tsx` already handles `400` toasts and refreshes state on approval failure or `Cleanup Expired`.      | Verify `cleanup-expired` integration & Admin UI refresh               | Subash Soundararajan (`SOU0156`) / integration & C11/C12 validation |

**Feasible alternatives evaluated against common criteria:**

| Option                                                                                    | Meets AC?                                | Benefits                                                                                                | Cost / Failure / Recovery                                                                                                  | How to Verify                                                                                                |
| ----------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Option A: Lazy expiry guard on `processApproval` + existing `cleanupExpired` endpoint** | **Yes** (`AC-01`–`AC-04`)                | Minimal bounded delta; zero new processes or schedulers; reuses atomic `tryTransition`; clean rollback. | Stale rows remain visibly `PENDING_APPROVAL` in UI until an admin acts on them or clicks "Cleanup Expired".                | Unit tests at `29:59`, `30:00`, `30:01` + integration tests on `POST /approval` and `POST /cleanup-expired`. |
| **Option B: Background cron worker + lazy guard**                                         | **Yes** (`AC-01`–`AC-04` + auto UI flip) | Flips expired rows to `CANCELLED` within ~1 min without admin interaction.                              | Introduces worker lifecycle, crash recovery, and multi-instance locking complexity disproportionate to campus pilot scope. | Worker loop test + crash/restart recovery test + lazy guard tests.                                           |
| **Option C: UI warning badge only (no backend expiry)**                                   | **No** (fails `AC-02`, `AC-03`)          | Zero backend or schema changes.                                                                         | Late admin clicks can still confirm stale requests, violating facility policy.                                             | N/A — fails acceptance conditions.                                                                           |

**Consequence of inaction:**

Leaving `BR-05` unchanged allows VIP requests created days ahead to remain open indefinitely prior to `startTime`, undermining SLA predictability. Option A establishes the canonical `submitted_at` column and domain rule, allowing a future upgrade to Option B without schema or API breaking changes.

**Peer review and challenged assumption:**

- **Peer reviewer:** Nithik Anandkumar (`ANA0013`)
- **Challenged assumption:** Initial draft considered starting the 30-minute timer from row creation (`created_at` in `DRAFT`). Reviewer pointed out a student may create a `DRAFT` and wait several minutes before confirming it. **Resolution:** Record `submitted_at` specifically when transitioning `DRAFT → PENDING_APPROVAL` inside `confirmReservation()`, not during `createReservation()`.

**Decision:**

- **Decision:** **ACCEPT (Option A)** | **Owner:** Abdul Kasif Rajamaideen Abdulrahuman (`RAJ0111`) | **Date:** `2026-12-04`
- **Rationale:** Satisfies `AC-01`–`AC-04` deterministically using our single UTC server clock, `ReservationDomain` purity, and atomic `tryTransition` without introducing background worker operational overhead.

**Bounded C09 delta and verification oracles:**

- **Bounded C09 delta:** Add nullable `submitted_at` (`backend/src/db/schema.ts`, `backend/drizzle/0002_low_outlaw_kid.sql`); set `submittedAt = now` when confirming `VIP_` rooms; update `ReservationDomain.isExpired(now)` (`now >= startTime || now >= submittedAt + 30m`); update `ReservationRepository.cleanupExpired(now)`.
- **New test oracles (`TC-CR08-03`):** `submittedAt + 29m59s` → `isExpired = false` / `200 CONFIRMED`; `submittedAt + 30m00s` → `isExpired = true` / `400` & persisted `CANCELLED`; `submittedAt + 30m01s` → `isExpired = true` / `400` & persisted `CANCELLED`; `cleanupExpired` sweeps `>30m` pending rows without touching `<30m` pending rows.
- **Regression test oracles:** `TC-C08-01` (adjacent VIP `CONFIRMED` intervals allowed), `TC-C08-02` (overlapping `DRAFT` confirmation rejected with `409`), `F-01`–`F-03` fixes, `BR-03` idempotent cancel, and `BR-04` 4-hour daily quota.
