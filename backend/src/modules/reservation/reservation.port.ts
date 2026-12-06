export interface ResourceRecord {
  resourceId: string;
  name: string;
  isActive: boolean;
}

export interface ReservationRecord {
  id: number;
  resourceId: string;
  userId: string;
  startTime: Date;
  endTime: Date;
  state: string;
  submittedAt: Date | null;
}

export interface CreateReservationData {
  resourceId: string;
  userId: string;
  startTime: Date;
  endTime: Date;
  state: string;
  submittedAt?: Date | null | undefined;
}

export interface ReservationRepositoryPort {
  getById(id: number): Promise<ReservationRecord | undefined>;
  getResourceById(resourceId: string): Promise<ResourceRecord | undefined>;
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
  getActiveResources(): Promise<ResourceRecord[]>;
  listReservations(filters: {
    userId?: string | undefined;
    state?: string | undefined;
  }): Promise<ReservationRecord[]>;
  create(data: CreateReservationData): Promise<ReservationRecord>;
  getConfirmedScheduleForDay(
    resourceId: string,
    dayStart: Date,
    dayEnd: Date,
  ): Promise<Array<{ startTime: Date; endTime: Date }>>;
  tryTransition(
    reservationId: number,
    expectedState: string,
    newState: string,
    enforceNoOverlap: boolean,
    submittedAt?: Date | null | undefined,
  ): Promise<boolean>;
  cleanupExpired(now: Date, approvalTtlMs?: number): Promise<number>;
}
