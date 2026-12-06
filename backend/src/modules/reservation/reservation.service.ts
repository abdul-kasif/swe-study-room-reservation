import { BookingPolicy, ReservationDomain } from "./reservation.domain";
import {
  ConsoleNotificationAdapter,
  type NotificationPort,
  type ReservationNotificationEvent,
} from "./notification.port";
import type { ReservationRepositoryPort } from "./reservation.port";
import {
  ForbiddenError,
  ReservationNotFoundError,
  InvalidStateTransitionError,
  ReservationConflictError,
  ResourceNotFoundError,
} from "../../core/errors";
import type {
  CheckAvailabilityBody,
  CreateReservationBody,
  ListReservationsQuery,
} from "./reservation.schema";

export interface ReservationActor {
  userId: string;
  role: "STUDENT" | "ADMIN";
}

export function getApprovalTtlMs(): number {
  const raw = Number(process.env.APPROVAL_TTL_MINUTES);
  const minutes = Number.isFinite(raw) && raw > 0 ? raw : 30;
  return minutes * 60 * 1000;
}

export class ReservationService {
  constructor(
    private readonly repository: ReservationRepositoryPort,
    private readonly notifications: NotificationPort = new ConsoleNotificationAdapter(),
    private readonly approvalTtlMs: number = getApprovalTtlMs(),
  ) {}

  private ensureOwnership(
    recordUserId: string,
    actor?: ReservationActor,
  ): void {
    if (actor && actor.role === "STUDENT" && recordUserId !== actor.userId) {
      throw new ForbiddenError(
        "Forbidden: You can only modify your own reservations",
      );
    }
  }

  private async notifyBestEffort(
    event: ReservationNotificationEvent,
  ): Promise<void> {
    try {
      await this.notifications.notifyReservationUpdated(event);
    } catch (err) {
      console.error(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: "WARN",
          component: "NotificationAdapter",
          operation: "notifyReservationUpdated",
          reservationId: event.reservationId,
          failureType: err instanceof Error ? err.name : "NotificationError",
          outcome: "Notification failed; committed reservation preserved",
        }),
      );
    }
  }

  async createReservation(
    dto: CreateReservationBody & { userId: string },
  ): Promise<ReservationDomain> {
    const resource = await this.repository.getResourceById(dto.resourceId);
    if (!resource || !resource.isActive) {
      throw new ResourceNotFoundError(
        `Resource '${dto.resourceId}' does not exist or is inactive`,
      );
    }

    const dayStart = new Date(dto.startTime);
    dayStart.setUTCHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart);
    dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

    const activeBookings = await this.repository.getActiveForUserOnDay(
      dto.userId,
      dayStart,
      dayEnd,
    );
    BookingPolicy.validateDailyQuota(
      activeBookings,
      dto.startTime,
      dto.endTime,
    );

    const created = await this.repository.create({
      resourceId: dto.resourceId,
      userId: dto.userId,
      startTime: dto.startTime,
      endTime: dto.endTime,
      state: "DRAFT",
    });

    return new ReservationDomain(
      created.id,
      created.resourceId,
      created.startTime,
      created.endTime,
      created.state,
      created.submittedAt ?? null,
    );
  }

  async confirmReservation(
    reservationId: number,
    actor?: ReservationActor,
    now: Date = new Date(),
  ): Promise<ReservationDomain> {
    const record = await this.repository.getById(reservationId);
    if (!record) {
      throw new ReservationNotFoundError("Reservation not found");
    }

    this.ensureOwnership(record.userId, actor);

    const resource = await this.repository.getResourceById(record.resourceId);
    if (!resource || !resource.isActive) {
      throw new ResourceNotFoundError(
        `Resource '${record.resourceId}' does not exist or is inactive`,
      );
    }

    const reservation = new ReservationDomain(
      record.id,
      record.resourceId,
      record.startTime,
      record.endTime,
      record.state,
      record.submittedAt ?? null,
    );

    reservation.ensureCanConfirm(now);

    const hasConflict = await this.repository.hasConfirmedOverlap(
      reservation.resourceId,
      reservation.startTime,
      reservation.endTime,
      reservation.id,
    );
    const requiresApproval = ReservationDomain.requiresAdminApproval(
      reservation.resourceId,
    );

    reservation.confirm(hasConflict, requiresApproval);

    const submittedAt =
      reservation.state === "PENDING_APPROVAL" ? now : undefined;

    const applied = await this.repository.tryTransition(
      reservation.id,
      "DRAFT",
      reservation.state,
      true,
      submittedAt,
    );

    if (!applied) {
      const current = await this.repository.getById(reservation.id);
      if (current?.state !== "DRAFT") {
        throw new InvalidStateTransitionError(
          "Reservation state changed concurrently; please retry",
        );
      }
      throw new ReservationConflictError(
        "Conflict: Resource was already booked by another user",
      );
    }

    await this.notifyBestEffort({
      reservationId: reservation.id,
      resourceId: reservation.resourceId,
      userId: record.userId,
      state: reservation.state,
      startTime: reservation.startTime,
      endTime: reservation.endTime,
    });

    return reservation;
  }

  async processApproval(
    reservationId: number,
    _adminId: string,
    decision: "approve" | "reject",
    now: Date = new Date(),
  ): Promise<ReservationDomain> {
    const record = await this.repository.getById(reservationId);
    if (!record) {
      throw new ReservationNotFoundError("Reservation not found");
    }

    const reservation = new ReservationDomain(
      record.id,
      record.resourceId,
      record.startTime,
      record.endTime,
      record.state,
      record.submittedAt ?? null,
    );

    reservation.ensureCanProcessApproval();

    if (decision === "reject") {
      reservation.reject();
      await this.repository.tryTransition(
        reservation.id,
        "PENDING_APPROVAL",
        reservation.state,
        false,
      );
      await this.notifyBestEffort({
        reservationId: reservation.id,
        resourceId: reservation.resourceId,
        userId: record.userId,
        state: reservation.state,
        startTime: reservation.startTime,
        endTime: reservation.endTime,
      });
      return reservation;
    }

    if (reservation.isExpired(now, this.approvalTtlMs)) {
      reservation.markExpired();
      await this.repository.tryTransition(
        reservation.id,
        "PENDING_APPROVAL",
        reservation.state,
        false,
      );
      throw new InvalidStateTransitionError(
        "Approval expired: Approval deadline or start time has passed; state set to CANCELLED",
      );
    }

    const hasConflict = await this.repository.hasConfirmedOverlap(
      reservation.resourceId,
      reservation.startTime,
      reservation.endTime,
      reservation.id,
    );

    reservation.approve(hasConflict);

    const applied = await this.repository.tryTransition(
      reservation.id,
      "PENDING_APPROVAL",
      reservation.state,
      true,
    );

    if (!applied) {
      const current = await this.repository.getById(reservation.id);
      if (current?.state !== "PENDING_APPROVAL") {
        throw new InvalidStateTransitionError(
          "Reservation state changed concurrently; please retry",
        );
      }
      throw new ReservationConflictError(
        "Conflict: Resource was already booked by another user",
      );
    }

    await this.notifyBestEffort({
      reservationId: reservation.id,
      resourceId: reservation.resourceId,
      userId: record.userId,
      state: reservation.state,
      startTime: reservation.startTime,
      endTime: reservation.endTime,
    });

    return reservation;
  }

  async cancelReservation(
    reservationId: number,
    actor?: ReservationActor,
    now: Date = new Date(),
  ): Promise<ReservationDomain> {
    const record = await this.repository.getById(reservationId);
    if (!record) {
      throw new ReservationNotFoundError("Reservation not found");
    }

    this.ensureOwnership(record.userId, actor);

    const reservation = new ReservationDomain(
      record.id,
      record.resourceId,
      record.startTime,
      record.endTime,
      record.state,
      record.submittedAt ?? null,
    );

    const previousState = reservation.state;
    const stateChanged = reservation.cancel(now);
    if (!stateChanged) {
      return reservation;
    }

    const applied = await this.repository.tryTransition(
      reservation.id,
      previousState,
      "CANCELLED",
      false,
    );

    if (!applied) {
      const current = await this.repository.getById(reservation.id);
      if (current?.state === "CANCELLED") {
        return reservation;
      }
      throw new InvalidStateTransitionError(
        "Reservation state changed concurrently; please retry",
      );
    }

    return reservation;
  }

  async checkAvailability(
    dto: CheckAvailabilityBody,
  ): Promise<"AVAILABLE" | "UNAVAILABLE"> {
    const resource = await this.repository.getResourceById(dto.resourceId);
    if (!resource || !resource.isActive) {
      throw new ResourceNotFoundError(
        `Resource '${dto.resourceId}' does not exist or is inactive`,
      );
    }

    const hasOverlap = await this.repository.hasConfirmedOverlap(
      dto.resourceId,
      dto.startTime,
      dto.endTime,
    );

    return hasOverlap ? "UNAVAILABLE" : "AVAILABLE";
  }

  async getRoomSchedule(
    resourceId: string,
    date: string,
  ): Promise<Array<{ startTime: Date; endTime: Date }>> {
    const resource = await this.repository.getResourceById(resourceId);
    if (!resource || !resource.isActive) {
      throw new ResourceNotFoundError(
        `Resource '${resourceId}' does not exist or is inactive`,
      );
    }

    const dayStart = new Date(`${date}T00:00:00.000Z`);
    const dayEnd = new Date(dayStart);
    dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

    return this.repository.getConfirmedScheduleForDay(
      resourceId,
      dayStart,
      dayEnd,
    );
  }

  async cleanupExpiredReservations(now: Date = new Date()): Promise<number> {
    return this.repository.cleanupExpired(now, this.approvalTtlMs);
  }

  async listResources() {
    return this.repository.getActiveResources();
  }

  async listReservations(filters: ListReservationsQuery) {
    return this.repository.listReservations(filters);
  }
}
