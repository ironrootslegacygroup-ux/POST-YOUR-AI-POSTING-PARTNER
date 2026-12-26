import { desc, eq, inArray, notInArray, and } from "drizzle-orm";
import { getDb } from "./db";
import { engineChanges, viralityCoreRules } from "../drizzle/schema";

const KEEP = 30; // change records kept; older ones (and rules only they reference) are pruned

const activeIds = async () => {
  const d = (await getDb())!;
  return (await d.select({ id: viralityCoreRules.id }).from(viralityCoreRules).where(eq(viralityCoreRules.isActive, true))).map((r) => r.id);
};

/** Run a Core change and record what changed and why (before/after = active rule ids). */
export async function recordChange(kind: "proposal" | "weekly_rewrite" | "undo", summary: string, reason: string, change: () => Promise<void>) {
  const d = await getDb();
  if (!d) return change();
  const before = await activeIds();
  await change();
  const after = await activeIds();
  await d.insert(engineChanges).values({ kind, summary: summary.slice(0, 300), reason: reason.slice(0, 1000), before: JSON.stringify(before), after: JSON.stringify(after) });
}

/** Change log with readable added/removed rules. */
export async function listChanges() {
  const d = await getDb();
  if (!d) return [];
  const rows = await d.select().from(engineChanges).orderBy(desc(engineChanges.id)).limit(KEEP);
  const ids = Array.from(new Set(rows.flatMap((r) => [...JSON.parse(r.before), ...JSON.parse(r.after)] as number[])));
  const rules = ids.length ? await d.select({ id: viralityCoreRules.id, rule: viralityCoreRules.rule }).from(viralityCoreRules).where(inArray(viralityCoreRules.id, ids)) : [];
  const text = (id: number) => rules.find((r) => r.id === id)?.rule ?? `rule #${id}`;
  return rows.map((r, i) => {
    const b: number[] = JSON.parse(r.before), a: number[] = JSON.parse(r.after);
    return {
      id: r.id, kind: r.kind, summary: r.summary, reason: r.reason, createdAt: r.createdAt, undone: !!r.undoneAt,
      canUndo: i === 0 && !r.undoneAt && r.kind !== "undo",
      added: a.filter((x) => !b.includes(x)).map(text), removed: b.filter((x) => !a.includes(x)).map(text),
    };
  });
}

/** Undo the most recent change: restore exactly the rules that were active before it. */
export async function undoChange(id: number) {
  const d = (await getDb())!;
  const [latest] = await d.select().from(engineChanges).orderBy(desc(engineChanges.id)).limit(1);
  if (!latest || latest.id !== id || latest.undoneAt || latest.kind === "undo") throw new Error("Only the latest change can be undone.");
  const before: number[] = JSON.parse(latest.before);
  await recordChange("undo", `Undid: ${latest.summary}`, "Owner undo", async () => {
    await d.update(viralityCoreRules).set({ isActive: false }).where(eq(viralityCoreRules.isActive, true));
    if (before.length) await d.update(viralityCoreRules).set({ isActive: true }).where(inArray(viralityCoreRules.id, before));
  });
  await d.update(engineChanges).set({ undoneAt: new Date() }).where(eq(engineChanges.id, id));
}

/** Keep the engine small: last KEEP changes, and retired rules that no kept change can restore are deleted. */
export async function pruneEngine() {
  const d = await getDb();
  if (!d) return;
  const keep = await d.select().from(engineChanges).orderBy(desc(engineChanges.id)).limit(KEEP);
  if (keep.length === KEEP) await d.delete(engineChanges).where(notInArray(engineChanges.id, keep.map((r) => r.id)));
  const needed = Array.from(new Set(keep.flatMap((r) => [...JSON.parse(r.before), ...JSON.parse(r.after)] as number[])));
  await d.delete(viralityCoreRules).where(and(eq(viralityCoreRules.isActive, false), ...(needed.length ? [notInArray(viralityCoreRules.id, needed)] : [])));
}
