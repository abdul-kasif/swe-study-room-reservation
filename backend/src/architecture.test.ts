import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";

const srcDir = import.meta.dirname;
const readSource = (relativePath: string) =>
  fs.readFileSync(path.resolve(srcDir, relativePath), "utf8");

describe("Architecture Conformance Checks (C03 L2)", () => {
  it("keeps ReservationDomain pure (zero DB, Express, or repository imports)", () => {
    const domainSource = readSource(
      "modules/reservation/reservation.domain.ts",
    );

    expect(domainSource).not.toMatch(/from\s+["']express["']/);
    expect(domainSource).not.toMatch(/from\s+["']drizzle-orm["']/);
    expect(domainSource).not.toMatch(/from\s+["']pg["']/);
    expect(domainSource).not.toMatch(/from\s+["'].*\/db/);
    expect(domainSource).not.toMatch(/from\s+["'].*\.repository/);
  });

  it("decouples ReservationService from concrete DB drivers and Express", () => {
    const serviceSource = readSource(
      "modules/reservation/reservation.service.ts",
    );

    expect(serviceSource).not.toMatch(/from\s+["']express["']/);
    expect(serviceSource).not.toMatch(/from\s+["']drizzle-orm["']/);
    expect(serviceSource).not.toMatch(/from\s+["']pg["']/);
    expect(serviceSource).not.toMatch(/from\s+["'].*\/db/);
    expect(serviceSource).not.toMatch(/from\s+["'].*\.repository["']/);
  });

  it("isolates persisted reservation state mutations to ReservationRepository", () => {
    const nonRepoFiles = [
      "modules/reservation/reservation.controller.ts",
      "modules/reservation/reservation.service.ts",
      "modules/reservation/reservation.domain.ts",
    ];

    for (const file of nonRepoFiles) {
      const source = readSource(file);
      expect(source).not.toMatch(/db\.update\(/);
      expect(source).not.toMatch(/UPDATE\s+\$\{reservations\}/i);
    }

    const repoSource = readSource(
      "modules/reservation/reservation.repository.ts",
    );
    expect(repoSource).toMatch(/async tryTransition\(/);
  });
});
