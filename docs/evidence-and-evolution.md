# Evidence, Verification, Risks & Evolution Log

**Project:** Campus Study Room Reservation System (`swe-study-room-reservation`)  
**Repository:** `https://github.com/abdul-kasif/swe-study-room-reservation`  
**Team:** Abdul Kasif Rajamaideen Abdulrahuman (`RAJ0111`), Nithik Anandkumar (`ANA0013`), Subash Soundararajan (`SOU0156`)

## Revision History

| Revision | Milestone | Date       | Baseline / Commit | Summary of Recorded Evidence                                                                                                                                      |
| :------- | :-------- | :--------- | :---------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **v0.1** | C01       | 2026-11-17 | `cbc2e94`         | Recorded C01 Persistence & Reproducible Container Stack Engineering Spike.                                                                                        |
| **v0.2** | C02       | 2026-11-22 | `4f44aed`         | Logged C02 behavior verification across `OP-01`–`OP-05` and `BR-01`–`BR-05`.                                                                                      |
| **v0.3** | C03–C06   | 2026-11-26 | `e1ab6cf`         | Recorded C06 Internal Evidence Assessment (`F-01`–`F-03`) and C07 Risk Register (`R-01`–`R-04`).                                                                  |
| **v0.4** | C08–C09   | 2026-12-06 | `f787540`         | Closed `F-01`–`F-03`, `ADR-01`, `CR-08` (`0002_low_outlaw_kid.sql`), `architecture.test.ts`, `reservation.domain.test.ts`, and `ci.yml` (`45/45` Vitest passing). |
| **v0.5** | C10–C11   | 2026-12-06 | `22422f2`         | Added C10 operational trial protocol/logging verification and C11 validation study designs (Methods A–D, execution scheduled for C12).                            |

---

# C01 Engineering Spike

### Spike A & C — PostgreSQL Persistence, Atomic Transitions & Reproducible Docker Environment

- **Date / Baseline:** `2026-11-15` to `2026-11-18` (commits `67cada5`, `cbc2e94`, `74babe9`, `eaccf31`)
- **Question:** Can our team reliably run a containerized PostgreSQL 16 + Node.js 24 TypeScript stack across machines, apply reproducible Drizzle SQL migrations, and execute automated integration tests against real PostgreSQL tables enforcing exclusive time-slot occupancy (`BR-02`)?
- **What we did:**
  1. Built `docker-compose.yml` (`postgres:16-alpine`, `node:24-alpine` backend & frontend), `Taskfile.yml`, `.env.example`, and `setup-env.sh`.
  2. Defined the `resources` and `reservations` schema in `backend/src/db/schema.ts` and generated baseline SQL migration `backend/drizzle/0000_steep_blizzard.sql`.
  3. Implemented `ReservationRepository.tryTransition()` with a conditional SQL `UPDATE ... WHERE state = $expected AND NOT EXISTS (...)` overlap guard and executed `npx vitest run` with Supertest against the live PostgreSQL container (`backend/src/modules/reservation/reservation.test.ts`).
- **Observed result:**
  - `docker compose up -d` booted PostgreSQL 16, Express 5 (`tsx watch`), and Vite cleanly with hot-reloading.
  - Drizzle pushed `0000_steep_blizzard.sql` cleanly and Vitest executed real HTTP + PostgreSQL round-trips in `< 1s` without mocking SQL semantics.
- **Decision:** Adopt **PostgreSQL 16 + Drizzle ORM + Docker Compose + Vitest/Supertest** as the permanent project stack (`README.md`), using atomic conditional SQL transitions for concurrency safety (`Future Pressure C`).

---

# C02 Verification Summary

Links accepted Baseline `v0.1` / `v0.2` requirements (`docs/intent-and-change.md`) directly to automated Supertest + PostgreSQL integration tests in `backend/src/modules/reservation/reservation.test.ts` and `backend/src/modules/auth/auth.test.ts`:

| Requirement / Rule         | Operation                       | Positive Test Evidence                                                                                                                                                          | Negative / Boundary Test Evidence                                                                                                                                                               | Status   |
| :------------------------- | :------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------- |
| **REQ-01 / BR-04**         | `OP-01` Create Reservation      | Creates `DRAFT` on active `Room-A` (`201 Created`, numeric `id`).                                                                                                               | Inactive `Room-Closed` (`404`); `3h + 2h` same UTC day exceeds 4h quota (`400 DailyQuotaExceededError`); `startTime >= endTime` (`422`).                                                        | **PASS** |
| **REQ-02 / BR-01, BR-02**  | `OP-02` Availability & Schedule | `DRAFT` returns `AVAILABLE`; adjacent `[12:00, 14:00)` after `CONFIRMED` `[10:00, 12:00)` returns `AVAILABLE`; `/schedule` returns only `CONFIRMED` intervals without `userId`. | Overlapping `CONFIRMED` `[11:00, 13:00)` returns `UNAVAILABLE`; inactive room (`404`); invalid date/interval (`422`).                                                                           | **PASS** |
| **REQ-03, REQ-04 / BR-02** | `OP-03` Confirm Reservation     | Standard `DRAFT` → `200 CONFIRMED`; VIP `DRAFT` → `200 PENDING_APPROVAL` with `submittedAt`.                                                                                    | Re-confirming `CONFIRMED` (`400`); non-numeric `:id` (`422`); deactivated room (`404`, fixed in `f787540`); cross-user (`403`, fixed in `f787540`); parallel `Promise.all` race (`[200, 409]`). | **PASS** |
| **REQ-05 / BR-03**         | `OP-04` Cancel Reservation      | Future `CONFIRMED` cancelled (`200 CANCELLED`); second cancel call idempotent (`200 CANCELLED`).                                                                                | Past `startTime` rejected (`400`); cross-user (`403`); non-existent ID `999999` (`404`).                                                                                                        | **PASS** |
| **REQ-06 / BR-05**         | `OP-05` VIP Approval & Cleanup  | `ADMIN` approves adjacent `PENDING_APPROVAL` (`200 CONFIRMED`); rejects (`200 CANCELLED`); `cleanup-expired` cancels stale drafts/requests.                                     | `STUDENT` token blocked (`403`); missing/invalid token (`401`); past `startTime` or `>30m` SLA rejected (`400`) & persisted `CANCELLED`.                                                        | **PASS** |

- **Note on v0.2 Mismatch Resolution:** The initial C02/C03 audit on commit `e1ab6cf` detected that `confirmReservation()` did not re-check `resources.isActive` (`REQ-03`). This mismatch was logged as Finding `F-01` and closed in commit `f787540`.

---

# C03 Architecture Evidence

- **Verified Baseline Commit:** `f787540b8948e59acc96b344435ca0f7e4cbc765`
- **Command:** `docker compose exec backend npm run test` (`npx vitest run`)

### L1. Behavior & Boundary Verification (`ADR-01`)

- **Atomic Overlap Safety (`BR-02`):** Verified via parallel `Promise.all` confirmation test in `backend/src/modules/reservation/reservation.test.ts` (`F-03`), confirming exactly one `200 CONFIRMED` and one `409 ReservationConflictError` with zero overlapping `CONFIRMED` rows in PostgreSQL.
- **Notification Fault Isolation (`ADR-01`):** Verified in `backend/src/modules/reservation/reservation.domain.test.ts` (_preserves CONFIRMED reservation even when NotificationPort throws_): injecting a failing `NotificationPort` (`SMTP gateway timeout`) still commits and returns `CONFIRMED` while logging a sanitized `WARN` event.

### L2. Automated Architecture Conformance Check

Implemented in `backend/src/architecture.test.ts` (executes automatically on every `npm test` and CI run):

| Conformance Rule Protected            | Check Method                                                                                                                                                                         | Observed Result (`f787540`) |
| :------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------- |
| **Domain Purity (`AD-05`)**           | Static source assertion on `reservation.domain.ts`: zero imports from `express`, `drizzle-orm`, `pg`, `db`, or `.repository`.                                                        | **PASS** (`7ms`)            |
| **Service Port Decoupling (`AD-05`)** | Static source assertion on `reservation.service.ts`: zero imports from `express`, `drizzle-orm`, `pg`, `db`, or concrete `reservation.repository`.                                   | **PASS**                    |
| **State Mutation Ownership (`G3`)**   | Static source assertion: `db.update` / `UPDATE reservations` forbidden in `controller`, `service`, and `domain`; `tryTransition()` owned exclusively by `reservation.repository.ts`. | **PASS**                    |

---

# C04 Quality Concern & Measurement

| Quality Dimension                               | Concern & Criterion                                                                                                         | Measurement Method & Tool                                                                                                       | Observed Baseline Measurement (`f787540`)                                                                                                                         | Verdict                        |
| :---------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------- |
| **Data Consistency under Contention (`AD-01`)** | Under concurrent conflicting confirmation requests, `0` overlapping `CONFIRMED` rows may exist in PostgreSQL (`BR-02`).     | Parallel `Promise.all` Supertest race test against PostgreSQL 16 (`reservation.test.ts`, `F-03`), inspecting committed DB rows. | `1x HTTP 200 (CONFIRMED)` + `1x HTTP 409 (DRAFT)`; overlapping `CONFIRMED` count = `0`.                                                                           | **MEETS CRITERION**            |
| **Verification Feedback Speed (`AD-05`)**       | Complete automated test suite (unit + architecture + DB integration) must run in `< 10s` locally to sustain fast PR cycles. | `docker compose exec backend npm run test` (`vitest v5.1.1`).                                                                   | **45/45 tests passed in `1.65s`** (`architecture.test.ts`: `7ms`, `reservation.domain.test.ts`: `10ms`, `reservation.test.ts`: `684ms`, `auth.test.ts`: `902ms`). | **MEETS CRITERION**            |
| **Fault Fail-Fast Latency (Database Outage)**   | When PostgreSQL is unreachable, backend requests must fail fast (`<= 3s`) rather than hanging indefinitely.                 | `pg.Pool` configured with `connectionTimeoutMillis: 2000` (`backend/src/db/index.ts`); verified during C10 Trial 3.             | Configured `2000ms` connection timeout; live outage timing logged in C10 Trial 3 below.                                                                           | **CONFIGURED / VERIFY IN C10** |

---

# C05 DD Verification Evidence

Derived directly from the Detailed Design of the **Reservation Lifecycle & Policy Engine** (`docs/architecture-and-decisions.md` — _C05 Detailed Design_) and executed at commit `f787540`:

| DD Element / Decision                                          | Required Invariant / Oracle                                                                                                                                          | Test Level                      | Test File & Case                                                                                                           | Result (`f787540`) |
| :------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------ | :------------------------------------------------------------------------------------------------------------------------- | :----------------- |
| **Algorithm (`BookingPolicy.validateDailyQuota`)**             | Cumulative `4.0h` passes; `4.0h + 1ms` throws `DailyQuotaExceededError`.                                                                                             | **Unit** (no DB)                | `reservation.domain.test.ts` (`validateDailyQuota: accepts cumulative 4.0 hours and rejects 4.0h + 1ms`)                   | **PASS**           |
| **Decision Rule (`ReservationDomain.confirm`)**                | Standard `Room-A` → `CONFIRMED`; `VIP_Room-A` → `PENDING_APPROVAL`; `hasConflict = true` throws `ReservationConflictError` leaving `DRAFT`.                          | **Unit** (no DB)                | `reservation.domain.test.ts` (`confirm: routes standard rooms...` & `confirm & approve: rejects overlapping conflicts...`) | **PASS**           |
| **State & Time Guards (`ensureCanConfirm`, `cancel`)**         | Non-`DRAFT` or `now >= startTime` throws `InvalidStateTransitionError`; future `cancel()` returns `true` (`CANCELLED`) and second call returns `false` (idempotent). | **Unit** (no DB)                | `reservation.domain.test.ts` (`ensureCanConfirm` & `cancel`)                                                               | **PASS**           |
| **SLA Boundary (`ReservationDomain.isExpired`, `CR-08`)**      | `submittedAt + 29:59` → `false`; `submittedAt + 30:00` → `true`; `submittedAt + 30:01` → `true`.                                                                     | **Unit** (no DB)                | `reservation.domain.test.ts` (`isExpired (CR-08): evaluates 30-minute SLA strictly at 29:59, 30:00, and 30:01`)            | **PASS**           |
| **Port Isolation (`ReservationService` + `NotificationPort`)** | Adapter failure during `confirmReservation()` preserves committed `CONFIRMED` state via `ReservationRepositoryPort`.                                                 | **Unit** (mocked ports)         | `reservation.domain.test.ts` (`preserves CONFIRMED reservation even when NotificationPort throws`)                         | **PASS**           |
| **Interface Contract & Concurrency (`tryTransition`)**         | Two parallel `confirm` requests on overlapping drafts produce `[200, 409]` and committed DB states `["CONFIRMED", "DRAFT"]`.                                         | **Integration** (PostgreSQL 16) | `reservation.test.ts` (`F-03: should allow at most one CONFIRMED booking under parallel concurrent confirm requests`)      | **PASS**           |

---

# C06 Internal Evidence Assessment

### Part 1 — Received Findings & Owner Disposition (Our Repository)

- **Assessed baseline:** `e1ab6cf24d9ca4725c15cd02d38b6d3afdcee76b` (`2026-11-26`)
- **Closure baseline:** `f787540b8948e59acc96b344435ca0f7e4cbc765` (`2026-12-06`)

| Finding ID | Verified Finding (Observed at `e1ab6cf`)                                                                                                                                   | Owner Disposition              | Closure Action & Evidence (`f787540`)                                                                                                                                                              |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F-01**   | `ReservationService.confirmReservation()` skipped `getResourceById()` / `isActive`, allowing confirmation of a `DRAFT` after its room was deactivated (`REQ-03` mismatch). | **ACCEPTED — change required** | Added active resource guard in `reservation.service.ts`; verified by `F-01` negative test (`404 ResourceNotFoundError`, DB state stays `DRAFT`) in `reservation.test.ts`.                          |
| **F-02**   | `ReservationController.confirm()` and `cancel()` omitted caller identity (`req.user`), allowing any authenticated student to confirm or cancel another student's booking.  | **ACCEPTED — change required** | Passed `ReservationActor` from `reservation.controller.ts` to `reservation.service.ts` and enforced `ensureOwnership()`; verified by `F-02` tests (`403 ForbiddenError`) in `reservation.test.ts`. |
| **F-03**   | Concurrent confirmation safety (`REQ-04` / `BR-02`) lacked a parallel `Promise.all` race test exercising `tryTransition()`'s `NOT EXISTS` guard.                           | **ACCEPTED — change required** | Added `Promise.all` parallel confirmation test (`F-03`) in `reservation.test.ts`, asserting `[200, 409]` responses and `["CONFIRMED", "DRAFT"]` committed DB states.                               |

- **Remaining evidence gaps after `f787540`:** Root `README.md` (`d393891`) and `docs/*.md` (`22422f2`+) closed the C01–C05 documentation gap; live C10 outage logs and C12 user validation remain to be appended upon execution.

### Part 2 — Assessment Performed on Peer Team's Project

- **Peer project repository & assessed commit:** `<insert peer team repository URL & commit hash>`
- **Checklist summary (`B1–B2`, `R1–R5`, `A1–A4`, `Q1–Q3`, `D1–D5`):** `<paste your team's completed peer-review checklist summary or link to peer issue/PR>`

---

# C07 Findings Disposition & Risk Assessment

### C07 Findings Disposition Summary

All three C06 findings (`F-01`, `F-02`, `F-03`) were verified against `e1ab6cf`, accepted for mandatory closure prior to release, and closed with automated tests in commit `f787540`. The 6-slide CP1 Project Status Report is stored at `docs/C07-status-report.pptx`.

### Project Risk Register (`R-01`–`R-04`)

| Risk ID & Category                    | Cause → Uncertain Event → Consequence                                                                                                                                                                         | Initial L / I / Score       | Strategy & Treatment (Owner)                                                                                                                                                                                                                   | Effectiveness Evidence & Current Status                                                                                                                                                   | Residual L / I / Score           |
| :------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------- |
| **R-01** _(Schedule / Documentation)_ | C01–C05 Markdown artifacts (`README.md`, `docs/*.md`) were missing at `e1ab6cf` → defense without traceability artifacts → rubric point loss.                                                                 | `L=3, I=3` → **HIGH (9)**   | **MITIGATE:** Commit complete `README.md`, `docs/intent-and-change.md`, `docs/architecture-and-decisions.md`, `docs/evidence-and-evolution.md`, and `SUBMISSION.md` (Owner: Abdul Kasif `RAJ0111`).                                            | **VERIFIED:** `README.md` (`d393891`), `docs/intent-and-change.md` (`22422f2`), `docs/architecture-and-decisions.md`, and `docs/evidence-and-evolution.md` committed with exact locators. | `L=1, I=1` → **LOW (1)**         |
| **R-02** _(Security & Correctness)_   | Missing ownership check on `confirm`/`cancel` (`F-02`) and missing `isActive` guard on `confirm` (`F-01`) → student modifies another user's booking or confirms closed room.                                  | `L=3, I=2` → **HIGH (6)**   | **MITIGATE:** Enforce `ensureOwnership()` (`403`) and `resource.isActive` (`404`) in `ReservationService` with negative tests (Owner: Abdul Kasif `RAJ0111`).                                                                                  | **VERIFIED (`f787540`):** `F-01` (`404`) and `F-02` (`403` on confirm & cancel) pass in `reservation.test.ts` (`45/45`).                                                                  | `L=1, I=1` → **LOW (1)**         |
| **R-03** _(Technical / Quality)_      | Atomic `tryTransition()` lacked parallel race test (`F-03`), and 4-hour daily quota uses UTC calendar days while `TimeSlotGrid.tsx` uses local browser time → race regression or midnight timezone confusion. | `L=2, I=3` → **HIGH (6)**   | **MITIGATE:** Add parallel `Promise.all` test (`F-03`) in `reservation.test.ts` and explicitly document UTC quota boundary in `docs/intent-and-change.md` & `SUBMISSION.md` (Owner: Nithik Anandkumar `ANA0013`).                              | **VERIFIED (`f787540`):** Parallel `Promise.all` race test passes (`[200, 409]`); UTC quota trade-off documented and accepted by team.                                                    | `L=1, I=2` → **LOW (2)**         |
| **R-04** _(Release / Operation)_      | `setup-env.sh` relies on bash `/dev/urandom`, failing natively in Windows `cmd` → evaluator or teammate fails to bootstrap `.env` and start Docker Compose.                                                   | `L=2, I=2` → **MEDIUM (4)** | **MITIGATE:** Document cross-platform `cp .env.example .env` in `README.md`, add Docker `pg_isready` healthcheck and fallback env defaults (`2eea38f`), and verify clean checkout on a second machine (Owner: Subash Soundararajan `SOU0156`). | **PARTIALLY VERIFIED:** Cross-platform `README.md` (`d393891`) and Docker healthcheck (`2eea38f`) merged; awaiting second-member clean-checkout sign-off in C09 below.                    | Expected: `L=1, I=1` (**LOW 1**) |

---

# C08 Baseline Regression Test Cases

## C08 / TC-C08-01 — Positive Adjacent VIP Approval & Confirmation (Baseline Regression)

- **Accepted test basis / rule:** `REQ-03`, `BR-01` (`[start, end)`), `BR-02` (Exclusive Resource Invariant), `BR-05` (`VIP_` approval) @ `v0.2` / `v0.3`; Risk `R-03`
- **Tested commit, schema, runtime & command:** Verified on `f787540` (regression from `e1ab6cf`) | Schema: `0000` + `0001` + `0002_low_outlaw_kid.sql` on PostgreSQL 16 | Runtime: Node 24, Vitest `v5.1.1` + Supertest | Command: `docker compose exec backend npm run test`
- **Preconditions & initial persisted state:** Active `VIP_Room-A`; `B1` (`CONFIRMED`, `10:00–11:00Z`), `B2` (`PENDING_APPROVAL`, `11:00–12:00Z`, fresh `submittedAt`), `ADMIN` JWT (`Admin1`).

| #   | Action / Input                                                                                                                  | Expected BEFORE Execution                                                           | Actual AFTER Execution (`f787540`)                                       | Evidence                            |
| :-- | :------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------- | :----------------------------------------------------------------------- | :---------------------------------- |
| 1   | Reset PostgreSQL tables and seed `VIP_Room-A`, `B1` (`CONFIRMED` `10:00–11:00Z`), and `B2` (`PENDING_APPROVAL` `11:00–12:00Z`). | `B1.state === "CONFIRMED"`, `B2.state === "PENDING_APPROVAL"`.                      | Seeded cleanly in `beforeEach` + test setup.                             | `reservation.test.ts` (`TC-C08-01`) |
| 2   | Verify interval adjacency under `BR-01` (`[10:00Z, 11:00Z)` vs `[11:00Z, 12:00Z)`).                                             | Zero overlap (`10:00 < 12:00 && 11:00 > 11:00` is `false`).                         | Evaluated as non-overlapping by `hasConfirmedOverlap` & `tryTransition`. | `reservation.repository.ts`         |
| 3   | Send `POST /api/reservations/{B2.id}/approval` with `Bearer <ADMIN_TOKEN>` and `{"decision": "approve"}`.                       | HTTP `200 OK` with `{"id": B2.id, "state": "CONFIRMED"}`.                           | HTTP `200 OK`, body `{ id: B2.id, state: "CONFIRMED" }`.                 | Supertest assertion                 |
| 4   | Independently read committed `reservations` rows for `B1` and `B2` from PostgreSQL.                                             | Both `B1` and `B2` have `state === "CONFIRMED"`; `0` overlapping `CONFIRMED` pairs. | `b1.state === "CONFIRMED"` and `b2.state === "CONFIRMED"`.               | `db.select().from(reservations)`    |

- **Verdict:** **PASS** — Verified in `docker compose exec backend npm run test` (`reservation.test.ts`, 31/31 passing, `684ms`).

---

## C08 / TC-C08-02 — Negative Overlapping Confirmation Rejected (Baseline Regression)

- **Accepted test basis / rule:** `REQ-03`, `REQ-04`, `BR-01`, `BR-02` @ `v0.2` / `v0.3`; Risk `R-03`
- **Tested commit, schema, runtime & command:** Verified on `f787540` | Schema: `0000` + `0001` + `0002_low_outlaw_kid.sql` | Command: `docker compose exec backend npm run test`
- **Preconditions & initial persisted state:** Active `Room-A`; `B1` (`CONFIRMED`, `10:00–12:00Z`), `B2` (`DRAFT`, `11:00–13:00Z`, owned by `Student2`), `STUDENT` JWT (`Student2`).

| #   | Action / Input                                                                                                   | Expected BEFORE Execution                                       | Actual AFTER Execution (`f787540`)                   | Evidence                                     |
| :-- | :--------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------- | :--------------------------------------------------- | :------------------------------------------- |
| 1   | Reset PostgreSQL tables and seed `Room-A`, `B1` (`CONFIRMED` `10:00–12:00Z`), and `B2` (`DRAFT` `11:00–13:00Z`). | `B1.state === "CONFIRMED"`, `B2.state === "DRAFT"`.             | Seeded cleanly in test setup.                        | `reservation.test.ts` (`TC-C08-02`)          |
| 2   | Check availability via `POST /api/availability` for `Room-A` `[11:00Z, 13:00Z)`.                                 | HTTP `200 OK` with `{"status": "UNAVAILABLE"}`.                 | HTTP `200 OK`, `{ status: "UNAVAILABLE" }`.          | `reservation.test.ts` (_Check Availability_) |
| 3   | Send `POST /api/reservations/{B2.id}/confirm` with `Bearer <OTHER_STUDENT_TOKEN>`.                               | HTTP `409 Conflict` (`ReservationConflictError`).               | HTTP `409`, `{ error: "ReservationConflictError" }`. | Supertest assertion                          |
| 4   | Independently read committed `reservations` rows for `B1` and `B2` from PostgreSQL.                              | `B1.state === "CONFIRMED"` (unchanged); `B2.state === "DRAFT"`. | `b1.state === "CONFIRMED"`, `b2.state === "DRAFT"`.  | `db.select().from(reservations)`             |

- **Verdict:** **PASS** — Verified in `docker compose exec backend npm run test` (`reservation.test.ts`, 31/31 passing).

---

# C09 — Integration, CI and Release Record

**C08 Change Card and reviewed ACCEPT rationale:**  
`CR-08` (30-Minute Approval Deadline for Pending VIP Reservations, `docs/intent-and-change.md`) — **ACCEPT (Option A: Lazy expiry guard on `processApproval` + `cleanupExpired`)**. Enforces a 30-minute SLA (`now >= min(submittedAt + APPROVAL_TTL_MINUTES, startTime)`) using the single UTC server clock without adding background worker infrastructure.

**Before and after commit/tag:**

- **Before commit (C08 baseline):** `e1ab6cf24d9ca4725c15cd02d38b6d3afdcee76b`
- **Code & schema implementation commits:** `2eea38f` (CI + Docker healthcheck), `0fa959b` (`0002_low_outlaw_kid.sql`), `d2683c7` (frontend strict build fixes), `f787540` (CR-08 logic, hexagonal ports, `F-01`–`F-03`, tests)
- **Release candidate commit / tag:** `<final-commit-hash>` / `v0.3.0-rc1`

**Affected claims / new AC and unchanged regression basis:**

- **New / Updated (`CR-08`):** `AC-01` (approve within 30m SLA → `200 CONFIRMED`), `AC-02` (approve past 30m SLA → `400` + persisted `CANCELLED`), `AC-03` (exact `30:00` boundary treated as expired → `isExpired = true` / `400` + `CANCELLED`).
- **Unchanged regression basis (`AC-04`):** `OP-01` Create, `OP-02` Availability & Schedule, `OP-04` Cancel, standard `OP-03` Confirm, `BR-01` (`[start, end)`), `BR-02` (Exclusive Resource Invariant), `BR-04` (4-hour daily quota), and `STUDENT`/`ADMIN` RBAC (`401`/`403`).

**Changed code / data / config / ADR and justified N/A:**

- **Changed code:** `backend/src/app.ts`, `backend/src/core/errors.ts`, `backend/src/modules/reservation/{notification.port.ts,reservation.port.ts,reservation.domain.ts,reservation.repository.ts,reservation.service.ts,reservation.controller.ts,reservation.domain.test.ts,reservation.test.ts}`, `backend/src/architecture.test.ts`, `frontend/src/components/student/{MyReservationsList.tsx,RoomDateFilter.tsx}`, `frontend/vite.config.ts`.
- **Changed data / schema:** `backend/src/db/schema.ts` + Drizzle migration `backend/drizzle/0002_low_outlaw_kid.sql` (`submitted_at` nullable `timestamp`).
- **Changed config / CI:** `.github/workflows/ci.yml`, `docker-compose.yml`, `.env.example`, `setup-env.sh`, `README.md`.
- **Justified N/A:** Background cron worker (`N/A` — rejected in C08 Option B); Frontend approval API contract (`N/A` — `AdminPortal.tsx` already displays `400` error toasts and refreshes reservation state).

**Peer review:**

- **Reviewer:** Nithik Anandkumar (`ANA0013`) | **Commit / PR:** `f787540`
- **Challenged assumption:** Verified `submitted_at` is set on `DRAFT → PENDING_APPROVAL` transition (not `DRAFT` creation) and verified that late approval rejections commit `CANCELLED` to PostgreSQL before returning HTTP `400`.
- **Disposition:** Approved and integrated.

### Executed Verification Matrix (`f787540`)

| Test ID                                    | Independent Accepted Oracle                                                | Exact Command / Suite                                                                             | Expected                                                                                                                     | Actual                            | Verdict  | Evidence                         |
| :----------------------------------------- | :------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------- | :-------------------------------- | :------- | :------------------------------- |
| **TC-CR08-03 (Unit Boundary)**             | `ReservationDomain.isExpired(now)` pure domain evaluation                  | `docker compose exec backend npm run test` (`reservation.domain.test.ts`)                         | `29:59` → `false`; `30:00` → `true`; `30:01` → `true`                                                                        | Passed (`7/7` tests in `10ms`)    | **PASS** | Vitest output below              |
| **TC-CR08-03 (Integration SLA & Cleanup)** | Committed PostgreSQL `reservations.state` + HTTP status                    | `docker compose exec backend npm run test` (`reservation.test.ts`: `VIP Approval` & `Admin Auth`) | `29m55s` → `200 CONFIRMED`; `>30m` → `400` & DB `CANCELLED`; `cleanup-expired` sweeps `>30m` pending without touching `<30m` | Passed (`31/31` tests in `684ms`) | **PASS** | `db.select().from(reservations)` |
| **TC-C08-01 & TC-C08-02 (Regression)**     | Committed PostgreSQL `reservations` (`BR-02` zero overlapping `CONFIRMED`) | `docker compose exec backend npm run test` (`reservation.test.ts`)                                | Adjacent VIP approved (`200`); overlap rejected (`409`); parallel race `[200, 409]`                                          | Passed (`31/31` tests in `684ms`) | **PASS** | Vitest output below              |
| **C03 L2 & Auth Regression**               | Static import rules + JWT/RBAC (`401`/`403`/`409`)                         | `docker compose exec backend npm run test` (`architecture.test.ts`, `auth.test.ts`)               | `3/3` architecture checks pass; `4/4` auth tests pass                                                                        | Passed (`7ms` & `902ms`)          | **PASS** | Vitest output below              |

**Actual Vitest Verification Log (`f787540`):**

```text
> backend@1.0.0 test
> npx vitest run

 RUN  v5.1.1 /app

 ✓ src/architecture.test.ts (3 tests) 7ms
 ✓ src/modules/reservation/reservation.domain.test.ts (7 tests) 10ms
 ✓ src/modules/reservation/reservation.test.ts (31 tests) 684ms
 ✓ src/modules/auth/auth.test.ts (4 tests) 902ms

 Test Files  4 passed (4)
      Tests  45 passed (45)
   Start at  16:29:49
   Duration  1.65s (tests 54%, import 42%, transform 3%, worker 1%)

```

**Actual integration boundary & committed-state check:**

Express 5 application (`ReservationController` → `ReservationService` → `ReservationRepository`) executed against real **PostgreSQL 16** (`postgres:16-alpine`) over Docker bridge network. Integration tests independently verify committed database state via `db.select().from(reservations).where(eq(reservations.id, ...))`.

**Dependency lock, runtime, DB schema & non-secret config:**

- **Runtime:** Node.js `24-alpine`, PostgreSQL `16-alpine`
- **Dependency locks:** `backend/package-lock.json` (`express@5.3.0`, `drizzle-orm@0.45.4`, `zod@4.6.7`, `vitest@5.1.1`) and `frontend/package-lock.json` (`react@19.3.1`, `vite@8.3.6`, `tailwindcss@4.3.5`)
- **DB schema migrations:** `0000_steep_blizzard.sql`, `0001_tired_thor.sql`, `0002_low_outlaw_kid.sql`
- **Non-secret config (`.env.example`):** `POSTGRES_USER`, `POSTGRES_DB`, `DB_PORT=5432`, `BACKEND_PORT=3000`, `FRONTEND_PORT=5173`, `VITE_API_URL=http://localhost:3000`, `APPROVAL_TTL_MINUTES=30`.

**CI workflow & clean-checkout reproduction:**

- **CI workflow:** `.github/workflows/ci.yml` (`2eea38f`) — spins up `postgres:16-alpine`, runs backend `npm ci && npm run db:push && npm test`, and runs frontend `npm ci && npm run build`.
- **CI run evidence:** `<paste GitHub Actions green run URL & exit code 0 after pushing final docs commit>`
- **Independent clean-checkout reproducer:** Subash Soundararajan (`SOU0156`) on `<OS + Docker/Node version>` — `<record PASS after running README.md Clean Checkout & Run steps>`

**Rollback / recovery limitation & residual risks:**

- **Rollback limitation:** Reverting backend code to `e1ab6cf` is schema-safe because `submitted_at` in `0002_low_outlaw_kid.sql` is nullable, **but** any `PENDING_APPROVAL` reservations already transitioned to `CANCELLED` by the 30-minute SLA cannot be automatically un-cancelled by a code rollback.
- **Residual risks:** (1) Under Option A, expired `PENDING_APPROVAL` rows remain visually marked pending in `AdminPortal.tsx` until an admin clicks Approve/Reject or triggers `Cleanup Expired`; (2) 4-hour daily quota evaluates on UTC calendar days (`00:00Z–24:00Z`).

**Release decision:**

- **Decision:** **CONDITIONAL → READY upon CI green check & clean-checkout sign-off** | **Owner:** Abdul Kasif Rajamaideen Abdulrahuman (`RAJ0111`) | **Rationale:** All 45 automated unit, conformance, and PostgreSQL integration tests pass on `f787540`; moving to unconditional `READY` once final docs are pushed, `.github/workflows/ci.yml` reports green, and Subash (`SOU0156`) signs off clean-checkout reproduction.

---

# C10 — Operational Trials, State Verification & Logging Record

**Tested commit / baseline:** `f787540` (structured JSON `500` error logging implemented in `backend/src/core/errors.ts`)

**Environment:** Local Docker Compose (`backend` Node 24 + Express 5, `db` PostgreSQL `16-alpine` with named volume `pgdata`, `pg.Pool` `connectionTimeoutMillis: 2000`)

| Situation                      | Expected and Actual Outcome                                                                          | How Correctness Was Verified | What Logs Show / Is Logging Needed? |
| ------------------------------ | ---------------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------- |
| **1. Successful confirmation** | **Expected:** `POST /api/reservations/:id/confirm` returns HTTP `200` with `state: "CONFIRMED"`.<br> |

<br>**Actual:** `<record live HTTP 200 & reservation ID>` | Independently queried PostgreSQL (`SELECT id, resource_id, state FROM reservations`) confirming `state = 'CONFIRMED'` and verified `POST /api/availability` returns `UNAVAILABLE`. | **Logs show:** Clean structured `INFO` event from `ConsoleNotificationAdapter` (zero `ERROR` logs).<br>

<br>**Needed?** Routine `2xx` HTTP request logging is unnecessary noise; DB state + response prove correctness. |
| **2. Conflict rejected** | **Expected:** Confirming an overlapping `DRAFT` on the same room returns HTTP `409 Conflict` (`ReservationConflictError`).<br>

<br>**Actual:** `<record live HTTP 409 response>` | Queried PostgreSQL confirming the existing booking stayed `CONFIRMED` and the conflicting booking stayed `DRAFT` (`BR-02` preserved). | **Logs show:** Zero `ERROR` logs (`errorHandler` handles `DomainError` cleanly as `4xx`).<br>

<br>**Needed?** No — business collisions are normal expected client outcomes, not server faults. |
| **3. Technical failure and recovery** | **Expected:** After `docker compose stop db`, confirm fails within `~2s` (`connectionTimeoutMillis: 2000`) with HTTP `500 InternalServerError` and zero partial mutation; after `docker compose start db`, requests recover cleanly.<br>

<br>**Actual:** `<record live HTTP 500 + recovery HTTP 200>` | Inspected `docker compose logs backend` during outage, restarted `db`, verified via `psql` that no corrupt/partial rows occurred, and executed a successful `GET /api/resources` + confirm after recovery. | **Logs show:** `<paste sanitized JSON ERROR log from core/errors.ts containing timestamp, POST /api/reservations/:id/confirm, failureType/dbCode, outcome: "HTTP 500 InternalServerError">`.<br>

<br>**Needed?** **Yes** — critical for diagnosing outage timestamp, failing endpoint, and DB connectivity error without leaking credentials or JWTs. |
| **4. Application restart** | **Expected:** After `docker compose restart backend`, previously `CONFIRMED` booking remains persisted in PostgreSQL (`pgdata` volume) and a new booking succeeds.<br>

<br>**Actual:** `<record live restart confirmation>` | Queried `GET /api/reservations` and PostgreSQL `reservations` after restart, then created and confirmed a new reservation. | **Logs show:** `Study Room Reservation API running on http://localhost:3000` on startup.<br>

<br>**Needed?** Minimal lifecycle logs (startup/shutdown) help correlate brief connection drops with container restarts. |

### Logging & Verification Conclusions

- **Worth logging:** Unhandled `5xx` infrastructure/database failures in structured JSON (`timestamp`, `level`, `component`, `operation`, `failureType`, optional `dbCode`, `outcome`), notification delivery failures (`WARN`), and service startup events. Routine `2xx` requests and `4xx` domain rejections are excluded from error logs, and passwords, JWT tokens, and raw request bodies are never logged.
- **What logs established:** Exact outage timestamps, failing routes, database connectivity failure codes, and process restart times.
- **What required independent verification:** Logs alone cannot prove whether a transaction committed or rolled back across a crash or restart; authoritative state was verified directly against PostgreSQL (`reservations`) and `/api/availability`.

---

# C11 Validation Study Proposals (Methods A–D)

_Protocols designed prior to execution. Execution tables remain blank until C12 (`2026-12-11`)._

## Common Basis (Shared Across Methods A–D)

- **Product & version:** Study Room Reservation System (`https://github.com/abdul-kasif/swe-study-room-reservation`), commit `<final-commit-hash>`, running locally via Docker Compose (`http://localhost:5173` frontend, `http://localhost:3000` backend, PostgreSQL 16).
- **Intended users & goal:** Students (`STUDENT`) securing valid study room bookings within the 4-hour daily quota without conflicts, and Campus Facility Administrators (`ADMIN`) reviewing VIP requests within the 30-minute SLA and cleaning up stale bookings.
- **Seeded accounts & preloaded fixture state:** `student1 / student123`, `student2 / student123`, `admin1 / admin123`. Before each session, reset via `TRUNCATE reservations RESTART IDENTITY;` and load: `student2` `CONFIRMED` on `Room-A` tomorrow `10:00–12:00`; `student2` `PENDING_APPROVAL` on `VIP_Room-A` tomorrow `14:00–16:00` (`submitted_at` `<10m` ago); `student1` `CONFIRMED` on `Room-B` tomorrow `09:00–11:00` (`2h` used toward `4h` daily quota).
- **Authoritative fact-checking oracle:** UI toasts are **not** accepted as proof; evaluators query PostgreSQL (`SELECT id, resource_id, user_id, start_time, end_time, state, submitted_at FROM reservations ORDER BY id;`) and `/api/availability`.
- **Study boundaries:** Peer students act as **proxy users** simulating university students and campus staff, not official university stakeholders or long-term production users.

---

## Method A — Observed User Tasks

- **Validation question:** Can a first-time student user independently discover an available slot, complete a valid reservation, and handle both the 4-hour daily quota and VIP room approval flow without assistance?
- **Procedure:** Reset fixtures → open clean browser at `http://localhost:5173` → hand over Participant Card (no UI walkthrough) → participant thinks aloud through Tasks A1 & A2 while observer logs steps, errors, help interventions (no hints for first 3 min), and elapsed time → verify committed rows in PostgreSQL.
- **Interpretation criterion:** Succeeds iff participant reaches the valid PostgreSQL target state within `<= 5 min` with `<= 1` non-critical UI error and `0` critical interventions.
- **Method limit:** Reveals usability friction on two tasks for proxy users; does not measure multi-user contention or long-term adoption.

### Participant Material — Method A (Handed to Participant)

> **Role:** University Student (`Alice Student`) | **Access:** `http://localhost:5173` (`student1 / student123`)
> **Task A1:** Book a standard study room for a 2-hour group session tomorrow morning between `09:00` and `13:00` so that it is confirmed.
> **Task A2:** Attempt to book `VIP_Room-A` tomorrow afternoon from `14:00` to `17:00` for a project presentation and note what happens to your reservation status.
> **Rules:** Please think aloud as you work; ask for help only if completely stuck.

### Internal Evaluator Protocol — Method A (Hidden from Participant)

- **Scheduled execution:** `2026-12-11` (C12)
- **Oracle:** _Task A1:_ `Room-A` `10:00–12:00` is blocked by `student2` and `student1` holds `Room-B` `09:00–11:00` (`2h`). Valid 2h booking (e.g., `Room-B` `11:00–13:00` or `Room-A` `12:00–14:00`) persists as `CONFIRMED` (`4h` total). _Task A2:_ Adding `3h` (`14:00–17:00`) pushes `student1` to `7h`, triggering `400 DailyQuotaExceededError`; verify no invalid `>4h` row is persisted.

| Task   | Participant Steps Observed | UI / Validation Errors | Help Given (Level / Time) | Elapsed Time | Actual DB State (`reservations`) | Result (Blank until C12) |
| ------ | -------------------------- | ---------------------- | ------------------------- | ------------ | -------------------------------- | ------------------------ |
| **A1** |                            |                        |                           |              |                                  |                          |
| **A2** |                            |                        |                           |              |                                  |                          |

---

## Method B — Structured Interview + Product Use

- **Validation question:** Do the system's core business rules (`DRAFT → CONFIRMED`/`PENDING_APPROVAL`, 4-hour daily quota, pre-start idempotent cancellation) align with how students expect room booking to behave?
- **Procedure:** 10-minute structured pre-use interview (5 non-leading questions, verbatim bullet notes, no leading or defending design) → live practical probe (`student1` books `VIP_Room-B` and cancels it) → compare stated expectations against observed system rules and PostgreSQL state.
- **Interpretation criterion:** Classify each expectation as _Aligned_, _Partially Aligned (UI/docs clarity needed)_, or _Contradictory (requirement/design review needed)_.
- **Method limit:** Captures mental models and perceived gaps; verbal feedback does not prove technical correctness or concurrency safety.

### Participant Material — Method B (Handed to Participant)

> **Role:** University Student & Study Group Organizer
> **Part 1 (Interview):** Answer 5 short questions based on your experience booking campus spaces.
> **Part 2 (Probe):** Sign in at `http://localhost:5173` (`student1 / student123`), book an available slot in `VIP_Room-B` for tomorrow, inspect your reservation list, and cancel that booking.

### Internal Evaluator Protocol — Method B (Hidden from Participant)

- **5 Non-Leading Questions:** (1) What do you expect between clicking "book" and having a room guaranteed? (2) How should high-demand/VIP rooms behave vs. standard rooms? (3) What fair-use limits should prevent room hoarding? (4) Until when should cancellation be allowed, and what should repeat cancellation do? (5) What confirmation makes you trust an action succeeded?
- **Oracle:** Verify VIP probe transitions `DRAFT → PENDING_APPROVAL → CANCELLED` in PostgreSQL.

| Question / Probe      | Participant Expectation (Pre-Use) | Actual System Behavior & DB State | Alignment (Blank until C12) |
| --------------------- | --------------------------------- | --------------------------------- | --------------------------- |
| **Q1–Q5 & VIP Probe** |                                   |                                   |                             |

---

## Method C — Scenario Acceptance Assessment

- **Validation question:** Does the running system satisfy the explicit acceptance criteria for `CR-08` (30-minute VIP approval SLA) and `BR-02` (exclusive resource invariant) when evaluated by a proxy facility administrator?
- **Procedure:** Present `SC-C1` and `SC-C2` to proxy admin → execute in `AdminPortal` + API → verify committed PostgreSQL rows against `AC-C1..AC-C3` → ask 3 operational suitability questions.
- **Interpretation criterion:** Accepted iff 100% of `AC-C1..AC-C3` match both UI/API responses and PostgreSQL state with zero blocking operational objections.
- **Method limit:** Validates scripted scenarios with a proxy admin; not a formal university procurement sign-off.

### Participant Material — Method C (Handed to Participant)

> **Role:** Campus Facility Administrator (`admin1 / admin123` at `http://localhost:5173`)
> **SC-C1:** Approve `student2`'s pending `VIP_Room-A` (`14:00–16:00`) request and verify conflicting bookings cannot overwrite it.
> **SC-C2:** Attempt to approve (or run cleanup on) a VIP request submitted over 30 minutes ago and confirm it cannot become `CONFIRMED`.

### Internal Evaluator Protocol — Method C (Hidden from Participant)

- **Acceptance Oracles:** `AC-C1`: fresh `PENDING_APPROVAL` → `CONFIRMED`; `AC-C2`: overlapping booking rejected (`409`); `AC-C3`: seeded row with `submitted_at = NOW() - INTERVAL '31 minutes'` rejected (`400`) and updated to `CANCELLED`.
- **Suitability Questions:** (1) Does each reservation card provide enough context to decide safely? (2) Is manual "Cleanup Expired" + lazy rejection operationally acceptable? (3) What missing capability would block real campus use?

| Scenario / AC                | Expected Oracle                        | Observed UI / API & PostgreSQL State (Blank until C12) | Verdict (Blank until C12) |
| ---------------------------- | -------------------------------------- | ------------------------------------------------------ | ------------------------- |
| **SC-C1 (`AC-C1`, `AC-C2`)** | `CONFIRMED` + overlap rejected (`409`) |                                                        |                           |
| **SC-C2 (`AC-C3`)**          | Rejected (`400`) + DB `CANCELLED`      |                                                        |                           |

---

## Method D — Short Realistic Pilot

- **Validation question:** How does the system behave across a continuous multi-role campus workflow (two students + one admin) reacting to booking, conflict, VIP request, approval, cancellation, and expired cleanup?
- **Procedure:** 25-minute continuous workflow with 3 participants (`student1`, `student2`, `admin1`) across events `T1`–`T6` → monitor PostgreSQL snapshots at `T3` and `T6` plus `docker compose logs backend` → 5-minute debrief.
- **Interpretation criterion:** Succeeds iff all 6 events complete without data corruption, `0` overlapping `CONFIRMED` bookings (`BR-02`), `0` HTTP `500` errors, and participants recover from rejections without observer intervention.
- **Method limit:** Compressed 25-minute single-session simulation; excludes real-world SMTP delivery latency and multi-week production load.

### Participant Material — Method D (Handed to Participants)

> **Roles:** `student1 / student123`, `student2 / student123`, `admin1 / admin123` at `http://localhost:5173`.
> **Work Story:** Coordinate tomorrow's exam-prep study rooms by following event cards `T1`–`T6` using only the web portal.

### Internal Evaluator Protocol — Method D (Hidden from Participants)

- **Timeline Checkpoints:** `T1` `student1` books `Room-A` `10:00–12:00` (`CONFIRMED`) → `T2` `student2` blocked on `11:00–13:00`, books `12:00–14:00` (`CONFIRMED`) → `T3` `student1` books `VIP_Room-A` `15:00–17:00` (`PENDING_APPROVAL`, 4h quota reached) → `T4` `admin1` approves VIP (`CONFIRMED`) → `T5` `student1` cancels `10:00–12:00`, `student2` claims `10:00–12:00` → `T6` `admin1` runs `Cleanup Expired` on seeded stale draft.
- **Closing Questions:** (1) Where did the UI require manual refresh to reflect another user's change? (2) Did any error message leave you uncertain whether your action succeeded?

| Timeline Event           | Expected DB State                                                                                                 | Observed Behavior & DB Snapshot (Blank until C12) | Issues / Logs (Blank until C12) |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------- |
| **T1–T3 (Checkpoint 1)** | `Room-A` 10–12 & 12–14 `CONFIRMED`; `VIP_Room-A` `PENDING_APPROVAL`                                               |                                                   |                                 |
| **T4–T6 (Checkpoint 2)** | `VIP_Room-A` `CONFIRMED`; `Room-A` 10–12 `student1` `CANCELLED` & `student2` `CONFIRMED`; stale draft `CANCELLED` |                                                   |                                 |

---

# C12 Executed Validation Results & Conclusions

_Status: Scheduled for execution on `2026-12-11` using the C11 protocols above._

- **Executed method(s):** `<e.g., Method A (Observed User Tasks) and Method C (Scenario Acceptance Assessment)>`
- **Participants & environment:** `<count & proxy roles; commit hash; Docker Compose stack>`
- **Summary of observed results & PostgreSQL verification:** `<paste completed C11 result summary and independent DB query confirmation>`
- **Key findings & follow-up actions:** `<record usability findings, mental-model gaps, or confirmed suitability>`
- **Validation conclusion:** `<state what was validated and what remains outside study boundaries>`
