import { describe, expect, it } from "vitest";
import type { BundleExpense, BundlePayment } from "@/lib/data/bundle";
import { groupList } from "./group-list";

const expense = (id: string, date: string, createdAt: string): BundleExpense => ({
  id, date, createdAt, description: id, payerId: "asha", totalPaise: 100, splitType: "equal", version: 1, shares: { asha: 100 },
});
const payment = (id: string, date: string, createdAt: string): BundlePayment => ({
  id, date, createdAt, from: "rahul", to: "asha", amountPaise: 100, version: 1, recordedBy: null,
});
const ids = (e: BundleExpense[], p: BundlePayment[]) => groupList(e, p).map((i) => (i.kind === "expense" ? i.expense.id : i.payment.id));

describe("groupList", () => {
  it("puts the newest date first, whichever kind it is", () => {
    expect(ids([expense("e1", "2026-12-28", "1"), expense("e2", "2026-12-20", "9")], [payment("p1", "2026-12-29", "1"), payment("p2", "2026-12-25", "9")])).toEqual([
      "p1", "e1", "p2", "e2",
    ]);
  });

  it("puts the last added first within a day", () => {
    const day = "2026-12-28";
    expect(ids([expense("e1", day, "2026-12-28T10:00"), expense("e2", day, "2026-12-28T08:00")], [payment("p1", day, "2026-12-28T09:00")])).toEqual(["e1", "p1", "e2"]);
  });

  it("copes with only one kind, or neither", () => {
    expect(ids([], [payment("p1", "2026-12-28", "1")])).toEqual(["p1"]);
    expect(ids([expense("e1", "2026-12-28", "1")], [])).toEqual(["e1"]);
    expect(groupList([], [])).toEqual([]);
  });
});
