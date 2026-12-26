import { describe, expect, it } from "vitest";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { is } from "drizzle-orm";
import * as schema from "../drizzle/schema";

describe("postgres schema", () => {
  it("defines 33 pg tables with serial ids", () => {
    const tables = Object.values(schema).filter((v) => is(v, PgTable));
    expect(tables).toHaveLength(33);
    for (const t of tables) {
      const cfg = getTableConfig(t as PgTable);
      const id = cfg.columns.find((c) => c.name === "id");
      expect(id?.columnType).toContain("Serial");
    }
  });
});
