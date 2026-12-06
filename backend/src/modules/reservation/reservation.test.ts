import request from "supertest";
import { describe, it, expect, beforeEach } from "vitest";
import { app } from "../../app";
import { db } from "../../db";
import { reservations, resources } from "../../db/schema";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import { getJwtSecret } from "../auth/auth.service";

const STUDENT_TOKEN = jwt.sign(
  { sub: "Student1", fullName: "Alice Student", role: "STUDENT" },
  getJwtSecret(),
);
const OTHER_STUDENT_TOKEN = jwt.sign(
  { sub: "Student2", fullName: "Bob Student", role: "STUDENT" },
  getJwtSecret(),
);
const ADMIN_TOKEN = jwt.sign(
  { sub: "Admin1", fullName: "Campus Admin", role: "ADMIN" },
  getJwtSecret(),
);

describe("Reservation Vertical Slice: Create Reservation", () => {
  const tomorrowAt = (hour: number) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + 1);
    d.setUTCHours(hour, 0, 0, 0);
    return d.toISOString();
  };

  beforeEach(async () => {
    await db.delete(reservations);
    await db.delete(resources);

    await db.insert(resources).values([
      { resourceId: "Room-A", name: "Standard Room A", isActive: true },
      { resourceId: "Room-Closed", name: "Closed Room", isActive: false },
    ]);
  });

  it("should create a DRAFT reservation and return 201 Created", async () => {
    const response = await request(app)
      .post("/api/reservations")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send({
        resourceId: "Room-A",
        startTime: tomorrowAt(10),
        endTime: tomorrowAt(12),
      });

    expect(response.status).toBe(201);
    expect(response.body.state).toBe("DRAFT");
    expect(response.body.id).toBeTypeOf("number");
  });

  it("should reject booking an inactive or missing resource with 404", async () => {
    const response = await request(app)
      .post("/api/reservations")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send({
        resourceId: "Room-Closed",
        startTime: tomorrowAt(10),
        endTime: tomorrowAt(12),
      });

    expect(response.status).toBe(404);
    expect(response.body.error).toBe("ResourceNotFoundError");
  });

  it("should enforce the 4-hour daily quota across multiple bookings", async () => {
    const first = await request(app)
      .post("/api/reservations")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send({
        resourceId: "Room-A",
        startTime: tomorrowAt(8),
        endTime: tomorrowAt(11),
      });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/reservations")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send({
        resourceId: "Room-A",
        startTime: tomorrowAt(12),
        endTime: tomorrowAt(14),
      });

    expect(second.status).toBe(400);
    expect(second.body.error).toBe("DailyQuotaExceededError");
  });

  it("should reject invalid intervals where startTime >= endTime with 422", async () => {
    const response = await request(app)
      .post("/api/reservations")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send({
        resourceId: "Room-A",
        startTime: tomorrowAt(12),
        endTime: tomorrowAt(10),
      });

    expect(response.status).toBe(422);
    expect(response.body.error).toBe("Validation Error");
  });
});

describe("Reservation Vertical Slice: Confirmation, Ownership & Concurrency", () => {
  let testReservationId: number;
  let tomorrow: Date;
  let tomorrowEnd: Date;

  beforeEach(async () => {
    await db.delete(reservations);
    await db.delete(resources);

    await db.insert(resources).values([
      { resourceId: "Room-A", name: "Standard Room A", isActive: true },
      { resourceId: "VIP_Room-A", name: "VIP Room A", isActive: true },
    ]);

    tomorrow = new Date();
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    tomorrow.setUTCHours(10, 0, 0, 0);
    tomorrowEnd = new Date(tomorrow);
    tomorrowEnd.setUTCHours(12, 0, 0, 0);

    const inserted = await db
      .insert(reservations)
      .values({
        resourceId: "Room-A",
        userId: "Student1",
        startTime: tomorrow,
        endTime: tomorrowEnd,
        state: "DRAFT",
      })
      .returning();

    testReservationId = inserted[0].id;
  });

  it("should confirm a DRAFT reservation and return 200 OK", async () => {
    const response = await request(app)
      .post(`/api/reservations/${testReservationId}/confirm`)
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: testReservationId,
      state: "CONFIRMED",
    });

    const dbRecord = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, testReservationId));
    expect(dbRecord[0].state).toBe("CONFIRMED");
  });

  it("should record submittedAt when confirming a VIP DRAFT into PENDING_APPROVAL", async () => {
    const [vipDraft] = await db
      .insert(reservations)
      .values({
        resourceId: "VIP_Room-A",
        userId: "Student1",
        startTime: tomorrow,
        endTime: tomorrowEnd,
        state: "DRAFT",
      })
      .returning();

    const response = await request(app)
      .post(`/api/reservations/${vipDraft.id}/confirm`)
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: vipDraft.id,
      state: "PENDING_APPROVAL",
    });

    const [dbRecord] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, vipDraft.id));
    expect(dbRecord.state).toBe("PENDING_APPROVAL");
    expect(dbRecord.submittedAt).toBeInstanceOf(Date);
  });

  it("F-01: should reject confirming a DRAFT when the room has been deactivated (404)", async () => {
    await db
      .update(resources)
      .set({ isActive: false })
      .where(eq(resources.resourceId, "Room-A"));

    const response = await request(app)
      .post(`/api/reservations/${testReservationId}/confirm`)
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send();

    expect(response.status).toBe(404);
    expect(response.body.error).toBe("ResourceNotFoundError");

    const [dbRecord] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, testReservationId));
    expect(dbRecord.state).toBe("DRAFT");
  });

  it("F-02: should forbid another student from confirming someone else's reservation (403)", async () => {
    const response = await request(app)
      .post(`/api/reservations/${testReservationId}/confirm`)
      .set("Authorization", `Bearer ${OTHER_STUDENT_TOKEN}`)
      .send();

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("ForbiddenError");
  });

  it("F-03: should allow at most one CONFIRMED booking under parallel concurrent confirm requests", async () => {
    const [competingDraft] = await db
      .insert(reservations)
      .values({
        resourceId: "Room-A",
        userId: "Student2",
        startTime: tomorrow,
        endTime: tomorrowEnd,
        state: "DRAFT",
      })
      .returning();

    const [res1, res2] = await Promise.all([
      request(app)
        .post(`/api/reservations/${testReservationId}/confirm`)
        .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
        .send(),
      request(app)
        .post(`/api/reservations/${competingDraft.id}/confirm`)
        .set("Authorization", `Bearer ${OTHER_STUDENT_TOKEN}`)
        .send(),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const rows = await db.select().from(reservations);
    const states = rows.map((r) => r.state).sort();
    expect(states).toEqual(["CONFIRMED", "DRAFT"]);
  });

  it("TC-C08-02: should reject confirming a DRAFT that overlaps an existing CONFIRMED booking (409)", async () => {
    await db
      .update(reservations)
      .set({ state: "CONFIRMED" })
      .where(eq(reservations.id, testReservationId));

    const overlapStart = new Date(tomorrow);
    overlapStart.setUTCHours(11, 0, 0, 0);
    const overlapEnd = new Date(tomorrow);
    overlapEnd.setUTCHours(13, 0, 0, 0);

    const [overlappingDraft] = await db
      .insert(reservations)
      .values({
        resourceId: "Room-A",
        userId: "Student2",
        startTime: overlapStart,
        endTime: overlapEnd,
        state: "DRAFT",
      })
      .returning();

    const response = await request(app)
      .post(`/api/reservations/${overlappingDraft.id}/confirm`)
      .set("Authorization", `Bearer ${OTHER_STUDENT_TOKEN}`)
      .send();

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("ReservationConflictError");

    const [b1] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, testReservationId));
    const [b2] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, overlappingDraft.id));
    expect(b1.state).toBe("CONFIRMED");
    expect(b2.state).toBe("DRAFT");
  });

  it("should enforce domain rules: cannot confirm an already CONFIRMED reservation", async () => {
    await db
      .update(reservations)
      .set({ state: "CONFIRMED" })
      .where(eq(reservations.id, testReservationId));

    const response = await request(app)
      .post(`/api/reservations/${testReservationId}/confirm`)
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send();

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("InvalidStateTransitionError");
    expect(response.body.detail).toBe(
      "Only DRAFT reservations can be confirmed",
    );
  });

  it("should enforce parameter validation: reject invalid IDs", async () => {
    const response = await request(app)
      .post(`/api/reservations/not-a-number/confirm`)
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send();

    expect(response.status).toBe(422);
    expect(response.body.error).toBe("Validation Error");
  });
});

describe("Reservation Vertical Slice: VIP Approval & CR-08 30-Minute SLA", () => {
  let pendingReservationId: number;
  let tomorrowStart: Date;
  let tomorrowEnd: Date;

  beforeEach(async () => {
    await db.delete(reservations);
    await db.delete(resources);

    await db.insert(resources).values({
      resourceId: "VIP_Room-A",
      name: "VIP Room A",
      isActive: true,
    });

    tomorrowStart = new Date();
    tomorrowStart.setUTCDate(tomorrowStart.getUTCDate() + 1);
    tomorrowStart.setUTCHours(11, 0, 0, 0);
    tomorrowEnd = new Date(tomorrowStart);
    tomorrowEnd.setUTCHours(12, 0, 0, 0);

    const inserted = await db
      .insert(reservations)
      .values({
        resourceId: "VIP_Room-A",
        userId: "Student1",
        startTime: tomorrowStart,
        endTime: tomorrowEnd,
        state: "PENDING_APPROVAL",
        submittedAt: new Date(),
      })
      .returning();

    pendingReservationId = inserted[0].id;
  });

  it("TC-C08-01: should approve an adjacent PENDING_APPROVAL reservation alongside an existing CONFIRMED slot", async () => {
    const adjacentStart = new Date(tomorrowStart);
    adjacentStart.setUTCHours(10, 0, 0, 0);

    const [existingConfirmed] = await db
      .insert(reservations)
      .values({
        resourceId: "VIP_Room-A",
        userId: "Student2",
        startTime: adjacentStart,
        endTime: tomorrowStart,
        state: "CONFIRMED",
      })
      .returning();

    const response = await request(app)
      .post(`/api/reservations/${pendingReservationId}/approval`)
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .send({ decision: "approve" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: pendingReservationId,
      state: "CONFIRMED",
    });

    const [b1] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, existingConfirmed.id));
    const [b2] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, pendingReservationId));
    expect(b1.state).toBe("CONFIRMED");
    expect(b2.state).toBe("CONFIRMED");
  });

  it("TC-CR08-03: allows approval within 30-minute SLA (29m55s ago) and rejects at/past 30-minute SLA", async () => {
    // 29m55s ago -> within SLA -> 200 CONFIRMED
    const withinSla = new Date(Date.now() - (29 * 60 + 55) * 1000);
    await db
      .update(reservations)
      .set({ submittedAt: withinSla })
      .where(eq(reservations.id, pendingReservationId));

    const okRes = await request(app)
      .post(`/api/reservations/${pendingReservationId}/approval`)
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .send({ decision: "approve" });

    expect(okRes.status).toBe(200);
    expect(okRes.body.state).toBe("CONFIRMED");

    // 30m00s+ ago -> expired -> 400 + persisted CANCELLED
    const [expiredPending] = await db
      .insert(reservations)
      .values({
        resourceId: "VIP_Room-A",
        userId: "Student2",
        startTime: new Date(tomorrowEnd.getTime() + 60 * 60 * 1000),
        endTime: new Date(tomorrowEnd.getTime() + 2 * 60 * 60 * 1000),
        state: "PENDING_APPROVAL",
        submittedAt: new Date(Date.now() - 30 * 60 * 1000 - 1000),
      })
      .returning();

    const expiredRes = await request(app)
      .post(`/api/reservations/${expiredPending.id}/approval`)
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .send({ decision: "approve" });

    expect(expiredRes.status).toBe(400);
    expect(expiredRes.body.error).toBe("InvalidStateTransitionError");
    expect(expiredRes.body.detail).toContain("Approval expired");

    const [dbExpired] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, expiredPending.id));
    expect(dbExpired.state).toBe("CANCELLED");
  });

  it("should reject a PENDING_APPROVAL reservation and set to CANCELLED", async () => {
    const response = await request(app)
      .post(`/api/reservations/${pendingReservationId}/approval`)
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .send({ decision: "reject" });

    expect(response.status).toBe(200);
    expect(response.body.state).toBe("CANCELLED");
  });

  it("should block approval if start time has passed (expiry)", async () => {
    const past = new Date();
    past.setHours(past.getHours() - 2);
    await db
      .update(reservations)
      .set({ startTime: past })
      .where(eq(reservations.id, pendingReservationId));

    const response = await request(app)
      .post(`/api/reservations/${pendingReservationId}/approval`)
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .send({ decision: "approve" });

    expect(response.status).toBe(400);
    expect(response.body.detail).toContain("Approval expired");

    const dbRecord = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, pendingReservationId));
    expect(dbRecord[0].state).toBe("CANCELLED");
  });
});

describe("Reservation Vertical Slice: Cancel Reservation", () => {
  let futureReservationId: number;

  beforeEach(async () => {
    await db.delete(reservations);
    await db.delete(resources);

    await db.insert(resources).values({
      resourceId: "Room-A",
      name: "Standard Room A",
      isActive: true,
    });

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const end = new Date(tomorrow);
    end.setHours(end.getHours() + 2);

    const inserted = await db
      .insert(reservations)
      .values({
        resourceId: "Room-A",
        userId: "Student1",
        startTime: tomorrow,
        endTime: end,
        state: "CONFIRMED",
      })
      .returning();

    futureReservationId = inserted[0].id;
  });

  it("should cancel a future reservation and be idempotent on repeat calls", async () => {
    const first = await request(app)
      .post(`/api/reservations/${futureReservationId}/cancel`)
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send();

    expect(first.status).toBe(200);
    expect(first.body).toEqual({ id: futureReservationId, state: "CANCELLED" });

    const repeat = await request(app)
      .post(`/api/reservations/${futureReservationId}/cancel`)
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send();

    expect(repeat.status).toBe(200);
    expect(repeat.body).toEqual({
      id: futureReservationId,
      state: "CANCELLED",
    });
  });

  it("F-02: should forbid another student from cancelling someone else's reservation (403)", async () => {
    const response = await request(app)
      .post(`/api/reservations/${futureReservationId}/cancel`)
      .set("Authorization", `Bearer ${OTHER_STUDENT_TOKEN}`)
      .send();

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("ForbiddenError");
  });

  it("should reject cancellation if the start time has already passed", async () => {
    const pastStart = new Date();
    pastStart.setHours(pastStart.getHours() - 2);
    const pastEnd = new Date();
    pastEnd.setHours(pastEnd.getHours() - 1);

    await db
      .update(reservations)
      .set({ startTime: pastStart, endTime: pastEnd })
      .where(eq(reservations.id, futureReservationId));

    const response = await request(app)
      .post(`/api/reservations/${futureReservationId}/cancel`)
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send();

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("InvalidStateTransitionError");
    expect(response.body.detail).toContain("Cannot cancel");
  });

  it("should return 404 when cancelling a non-existent reservation", async () => {
    const response = await request(app)
      .post("/api/reservations/999999/cancel")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send();

    expect(response.status).toBe(404);
    expect(response.body.error).toBe("ReservationNotFoundError");
  });
});

describe("Reservation Vertical Slice: Check Availability", () => {
  const tomorrowAt = (hour: number) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + 1);
    d.setUTCHours(hour, 0, 0, 0);
    return d;
  };

  beforeEach(async () => {
    await db.delete(reservations);
    await db.delete(resources);

    await db.insert(resources).values([
      { resourceId: "Room-A", name: "Standard Room A", isActive: true },
      { resourceId: "Room-Closed", name: "Closed Room", isActive: false },
    ]);
  });

  it("should return AVAILABLE when no CONFIRMED reservation overlaps", async () => {
    await db.insert(reservations).values({
      resourceId: "Room-A",
      userId: "Student1",
      startTime: tomorrowAt(10),
      endTime: tomorrowAt(12),
      state: "DRAFT",
    });

    const response = await request(app)
      .post("/api/availability")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send({
        resourceId: "Room-A",
        startTime: tomorrowAt(10).toISOString(),
        endTime: tomorrowAt(12).toISOString(),
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "AVAILABLE" });
  });

  it("should return UNAVAILABLE when a CONFIRMED reservation overlaps, and AVAILABLE for adjacent slots", async () => {
    await db.insert(reservations).values({
      resourceId: "Room-A",
      userId: "Student1",
      startTime: tomorrowAt(10),
      endTime: tomorrowAt(12),
      state: "CONFIRMED",
    });

    const overlap = await request(app)
      .post("/api/availability")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send({
        resourceId: "Room-A",
        startTime: tomorrowAt(11).toISOString(),
        endTime: tomorrowAt(13).toISOString(),
      });
    expect(overlap.status).toBe(200);
    expect(overlap.body).toEqual({ status: "UNAVAILABLE" });

    const adjacent = await request(app)
      .post("/api/availability")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send({
        resourceId: "Room-A",
        startTime: tomorrowAt(12).toISOString(),
        endTime: tomorrowAt(14).toISOString(),
      });
    expect(adjacent.status).toBe(200);
    expect(adjacent.body).toEqual({ status: "AVAILABLE" });
  });

  it("should return 404 for an inactive or missing resource", async () => {
    const response = await request(app)
      .post("/api/availability")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send({
        resourceId: "Room-Closed",
        startTime: tomorrowAt(10).toISOString(),
        endTime: tomorrowAt(12).toISOString(),
      });

    expect(response.status).toBe(404);
    expect(response.body.error).toBe("ResourceNotFoundError");
  });

  it("should return 422 when startTime >= endTime", async () => {
    const response = await request(app)
      .post("/api/availability")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send({
        resourceId: "Room-A",
        startTime: tomorrowAt(12).toISOString(),
        endTime: tomorrowAt(10).toISOString(),
      });

    expect(response.status).toBe(422);
    expect(response.body.error).toBe("Validation Error");
  });
});

describe("Reservation Vertical Slice: Admin Auth & Expired Cleanup", () => {
  beforeEach(async () => {
    await db.delete(reservations);
    await db.delete(resources);

    await db.insert(resources).values([
      { resourceId: "Room-A", name: "Standard Room A", isActive: true },
      { resourceId: "VIP_Room-A", name: "VIP Room A", isActive: true },
    ]);
  });

  it("should reject missing/invalid tokens with 401 and non-admin tokens with 403", async () => {
    const missing = await request(app)
      .post("/api/admin/cleanup-expired")
      .send();
    expect(missing.status).toBe(401);
    expect(missing.body.error).toBe("UnauthorizedError");

    const invalid = await request(app)
      .post("/api/admin/cleanup-expired")
      .set("Authorization", "Bearer invalid-token")
      .send();
    expect(invalid.status).toBe(401);
    expect(invalid.body.error).toBe("UnauthorizedError");

    const forbidden = await request(app)
      .post("/api/admin/cleanup-expired")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`)
      .send();
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe("ForbiddenError");
  });

  it("should atomically cancel stale DRAFT, past PENDING_APPROVAL, and >30m SLA PENDING_APPROVAL bookings", async () => {
    const pastStart = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const pastEnd = new Date(Date.now() - 1 * 60 * 60 * 1000);
    const futureStart = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const futureEnd = new Date(Date.now() + 26 * 60 * 60 * 1000);

    await db.insert(reservations).values([
      {
        resourceId: "Room-A",
        userId: "U1",
        startTime: pastStart,
        endTime: pastEnd,
        state: "DRAFT",
      },
      {
        resourceId: "VIP_Room-A",
        userId: "U2",
        startTime: pastStart,
        endTime: pastEnd,
        state: "PENDING_APPROVAL",
      },
      {
        resourceId: "Room-A",
        userId: "U3",
        startTime: pastStart,
        endTime: pastEnd,
        state: "CONFIRMED",
      },
      {
        resourceId: "Room-A",
        userId: "U4",
        startTime: futureStart,
        endTime: futureEnd,
        state: "DRAFT",
      },
      {
        resourceId: "VIP_Room-A",
        userId: "U5",
        startTime: futureStart,
        endTime: futureEnd,
        state: "PENDING_APPROVAL",
        submittedAt: new Date(Date.now() - 31 * 60 * 1000),
      },
      {
        resourceId: "VIP_Room-A",
        userId: "U6",
        startTime: futureStart,
        endTime: futureEnd,
        state: "PENDING_APPROVAL",
        submittedAt: new Date(Date.now() - 10 * 60 * 1000),
      },
    ]);

    const response = await request(app)
      .post("/api/admin/cleanup-expired")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`)
      .send();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ cancelledCount: 3 });

    const all = await db.select().from(reservations);
    const statesByUser = Object.fromEntries(
      all.map((r) => [r.userId, r.state]),
    );
    expect(statesByUser).toEqual({
      U1: "CANCELLED",
      U2: "CANCELLED",
      U3: "CONFIRMED",
      U4: "DRAFT",
      U5: "CANCELLED",
      U6: "PENDING_APPROVAL",
    });
  });
});

describe("Reservation Vertical Slice: Read Endpoints", () => {
  beforeEach(async () => {
    await db.delete(reservations);
    await db.delete(resources);

    await db.insert(resources).values([
      { resourceId: "Room-A", name: "Standard Room A", isActive: true },
      { resourceId: "VIP_Room-A", name: "VIP Room A", isActive: true },
      { resourceId: "Room-Closed", name: "Closed Room", isActive: false },
    ]);

    const t1 = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const t2 = new Date(t1.getTime() + 2 * 60 * 60 * 1000);

    await db.insert(reservations).values([
      {
        resourceId: "Room-A",
        userId: "Student1",
        startTime: t1,
        endTime: t2,
        state: "CONFIRMED",
      },
      {
        resourceId: "VIP_Room-A",
        userId: "Student2",
        startTime: t1,
        endTime: t2,
        state: "PENDING_APPROVAL",
      },
    ]);
  });

  it("should list only active resources", async () => {
    const response = await request(app)
      .get("/api/resources")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`);

    expect(response.status).toBe(200);
    expect(response.body.resources).toHaveLength(2);
    expect(response.body.resources.map((r: any) => r.resourceId)).toEqual([
      "Room-A",
      "VIP_Room-A",
    ]);
  });

  it("should filter reservations by userId (student) and state (admin)", async () => {
    const byUser = await request(app)
      .get("/api/reservations?userId=Student1")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`);
    expect(byUser.status).toBe(200);
    expect(byUser.body.reservations).toHaveLength(1);
    expect(byUser.body.reservations[0].userId).toBe("Student1");

    const byState = await request(app)
      .get("/api/reservations?state=PENDING_APPROVAL")
      .set("Authorization", `Bearer ${ADMIN_TOKEN}`);
    expect(byState.status).toBe(200);
    expect(byState.body.reservations).toHaveLength(1);
    expect(byState.body.reservations[0].resourceId).toBe("VIP_Room-A");
  });

  it("should reject an invalid state filter with 422", async () => {
    const response = await request(app)
      .get("/api/reservations?state=UNKNOWN")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`);
    expect(response.status).toBe(422);
    expect(response.body.error).toBe("Validation Error");
  });
});

describe("Reservation Vertical Slice: Room Schedule", () => {
  beforeEach(async () => {
    await db.delete(reservations);
    await db.delete(resources);

    await db.insert(resources).values([
      { resourceId: "Room-A", name: "Standard Room A", isActive: true },
      { resourceId: "Room-Closed", name: "Closed Room", isActive: false },
    ]);

    const day = "2030-05-15";
    await db.insert(reservations).values([
      {
        resourceId: "Room-A",
        userId: "OtherStudent",
        startTime: new Date(`${day}T10:00:00.000Z`),
        endTime: new Date(`${day}T12:00:00.000Z`),
        state: "CONFIRMED",
      },
      {
        resourceId: "Room-A",
        userId: "OtherStudent",
        startTime: new Date(`${day}T14:00:00.000Z`),
        endTime: new Date(`${day}T15:00:00.000Z`),
        state: "DRAFT",
      },
    ]);
  });

  it("should return only CONFIRMED intervals without leaking userId", async () => {
    const res = await request(app)
      .get("/api/resources/Room-A/schedule?date=2030-05-15")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`);

    expect(res.status).toBe(200);
    expect(res.body.bookedSlots).toHaveLength(1);
    expect(res.body.bookedSlots[0]).toEqual({
      startTime: "2030-05-15T10:00:00.000Z",
      endTime: "2030-05-15T12:00:00.000Z",
    });
    expect(res.body.bookedSlots[0]).not.toHaveProperty("userId");
  });

  it("should return 404 for an inactive or missing room and 422 for an invalid date", async () => {
    const missing = await request(app)
      .get("/api/resources/Room-Closed/schedule?date=2030-05-15")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`);
    expect(missing.status).toBe(404);

    const badDate = await request(app)
      .get("/api/resources/Room-A/schedule?date=15-05-2030")
      .set("Authorization", `Bearer ${STUDENT_TOKEN}`);
    expect(badDate.status).toBe(422);
  });
});
