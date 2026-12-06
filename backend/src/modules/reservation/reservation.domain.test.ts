import { describe, it, expect, vi } from "vitest";
import { BookingPolicy, ReservationDomain } from "./reservation.domain";
import { ReservationService } from "./reservation.service";
import type { NotificationPort } from "./notification.port";
import type {
  ReservationRecord,
  ReservationRepositoryPort,
  ResourceRecord,
} from "./reservation.port";
import {
  DailyQuotaExceededError,
  InvalidStateTransitionError,
  ReservationConflictError,
} from "../../core/errors";

describe("Unit Tests: BookingPolicy & ReservationDomain (C05)", () => {
  it("validateDailyQuota: accepts cumulative 4.0 hours and rejects 4.0h + 1ms", () => {
    const existing = [
      {
        startTime: new Date("2030-05-15T08:00:00.000Z"),
        endTime: new Date("2030-05-15T10:00:00.000Z"),
      },
    ];

    // Exactly 4h total -> allowed
    expect(() =>
      BookingPolicy.validateDailyQuota(
        existing,
        new Date("2030-05-15T12:00:00.000Z"),
        new Date("2030-05-15T14:00:00.000Z"),
      ),
    ).not.toThrow();

    // 4h + 1ms -> rejected
    expect(() =>
      BookingPolicy.validateDailyQuota(
        existing,
        new Date("2030-05-15T12:00:00.000Z"),
        new Date("2030-05-15T14:00:00.001Z"),
      ),
    ).toThrow(DailyQuotaExceededError);
  });

  it("confirm: routes standard rooms to CONFIRMED and VIP_ rooms to PENDING_APPROVAL", () => {
    const start = new Date("2030-05-15T10:00:00.000Z");
    const end = new Date("2030-05-15T12:00:00.000Z");

    const standard = new ReservationDomain(1, "Room-A", start, end, "DRAFT");
    standard.confirm(false, ReservationDomain.requiresAdminApproval("Room-A"));
    expect(standard.state).toBe("CONFIRMED");

    const vip = new ReservationDomain(2, "VIP_Room-A", start, end, "DRAFT");
    vip.confirm(false, ReservationDomain.requiresAdminApproval("VIP_Room-A"));
    expect(vip.state).toBe("PENDING_APPROVAL");
  });

  it("confirm & approve: rejects overlapping conflicts with ReservationConflictError", () => {
    const start = new Date("2030-05-15T10:00:00.000Z");
    const end = new Date("2030-05-15T12:00:00.000Z");

    const draft = new ReservationDomain(1, "Room-A", start, end, "DRAFT");
    expect(() => draft.confirm(true, false)).toThrow(ReservationConflictError);
    expect(draft.state).toBe("DRAFT");

    const pending = new ReservationDomain(
      2,
      "VIP_Room-A",
      start,
      end,
      "PENDING_APPROVAL",
    );
    expect(() => pending.approve(true)).toThrow(ReservationConflictError);
    expect(pending.state).toBe("PENDING_APPROVAL");
  });

  it("ensureCanConfirm: rejects non-DRAFT states and past startTime", () => {
    const start = new Date("2030-05-15T10:00:00.000Z");
    const end = new Date("2030-05-15T12:00:00.000Z");

    const confirmed = new ReservationDomain(
      1,
      "Room-A",
      start,
      end,
      "CONFIRMED",
    );
    expect(() =>
      confirmed.ensureCanConfirm(new Date("2030-05-15T09:00:00.000Z")),
    ).toThrow(InvalidStateTransitionError);

    const draft = new ReservationDomain(2, "Room-A", start, end, "DRAFT");
    expect(() => draft.ensureCanConfirm(start)).toThrow(
      InvalidStateTransitionError,
    );
  });

  it("cancel: transitions future booking to CANCELLED, is idempotent, and blocks past startTime", () => {
    const start = new Date("2030-05-15T10:00:00.000Z");
    const end = new Date("2030-05-15T12:00:00.000Z");
    const beforeStart = new Date("2030-05-15T09:59:59.000Z");

    const booking = new ReservationDomain(1, "Room-A", start, end, "CONFIRMED");
    expect(booking.cancel(beforeStart)).toBe(true);
    expect(booking.state).toBe("CANCELLED");
    expect(booking.cancel(beforeStart)).toBe(false);

    const activeAtStart = new ReservationDomain(
      2,
      "Room-A",
      start,
      end,
      "CONFIRMED",
    );
    expect(() => activeAtStart.cancel(start)).toThrow(
      InvalidStateTransitionError,
    );
  });

  it("isExpired (CR-08): evaluates 30-minute SLA strictly at 29:59, 30:00, and 30:01", () => {
    const submittedAt = new Date("2030-05-15T08:00:00.000Z");
    const start = new Date("2030-05-15T14:00:00.000Z");
    const end = new Date("2030-05-15T16:00:00.000Z");

    const pending = new ReservationDomain(
      1,
      "VIP_Room-A",
      start,
      end,
      "PENDING_APPROVAL",
      submittedAt,
    );

    expect(pending.isExpired(new Date("2030-05-15T08:29:59.000Z"))).toBe(false);
    expect(pending.isExpired(new Date("2030-05-15T08:30:00.000Z"))).toBe(true);
    expect(pending.isExpired(new Date("2030-05-15T08:30:01.000Z"))).toBe(true);
  });
});

describe("Unit Tests: ReservationService Isolation & NotificationPort (ADR-01)", () => {
  it("preserves CONFIRMED reservation even when NotificationPort throws", async () => {
    const record: ReservationRecord = {
      id: 42,
      resourceId: "Room-A",
      userId: "student1",
      startTime: new Date("2030-05-15T10:00:00.000Z"),
      endTime: new Date("2030-05-15T12:00:00.000Z"),
      state: "DRAFT",
      submittedAt: null,
    };
    const resource: ResourceRecord = {
      resourceId: "Room-A",
      name: "Standard Study Room A",
      isActive: true,
    };

    const fakeRepo: ReservationRepositoryPort = {
      getById: vi.fn().mockResolvedValue(record),
      getResourceById: vi.fn().mockResolvedValue(resource),
      getActiveForUserOnDay: vi.fn().mockResolvedValue([]),
      hasConfirmedOverlap: vi.fn().mockResolvedValue(false),
      getActiveResources: vi.fn().mockResolvedValue([resource]),
      listReservations: vi.fn().mockResolvedValue([record]),
      create: vi.fn().mockResolvedValue(record),
      getConfirmedScheduleForDay: vi.fn().mockResolvedValue([]),
      tryTransition: vi.fn().mockResolvedValue(true),
      cleanupExpired: vi.fn().mockResolvedValue(0),
    };

    const failingNotifications: NotificationPort = {
      notifyReservationUpdated: vi
        .fn()
        .mockRejectedValue(new Error("SMTP gateway timeout")),
    };

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const service = new ReservationService(fakeRepo, failingNotifications);

    const confirmed = await service.confirmReservation(
      42,
      { userId: "student1", role: "STUDENT" },
      new Date("2030-05-15T09:00:00.000Z"),
    );

    expect(confirmed.state).toBe("CONFIRMED");
    expect(fakeRepo.tryTransition).toHaveBeenCalledWith(
      42,
      "DRAFT",
      "CONFIRMED",
      true,
      undefined,
    );
    expect(
      failingNotifications.notifyReservationUpdated,
    ).toHaveBeenCalledOnce();
    errorSpy.mockRestore();
  });
});
