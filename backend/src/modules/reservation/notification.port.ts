export interface ReservationNotificationEvent {
  reservationId: number;
  resourceId: string;
  userId: string;
  state: string;
  startTime: Date;
  endTime: Date;
}

export interface NotificationPort {
  notifyReservationUpdated(event: ReservationNotificationEvent): Promise<void>;
}

/**
 * Local best-effort adapter isolating external notification delivery (ADR-01).
 * Intentionally avoids noisy logs during automated test runs.
 */
export class ConsoleNotificationAdapter implements NotificationPort {
  async notifyReservationUpdated(
    event: ReservationNotificationEvent,
  ): Promise<void> {
    if (process.env.NODE_ENV === "test" || process.env.VITEST) {
      return;
    }

    console.info(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "INFO",
        component: "NotificationAdapter",
        event: "ReservationUpdated",
        reservationId: event.reservationId,
        resourceId: event.resourceId,
        state: event.state,
      }),
    );
  }
}
