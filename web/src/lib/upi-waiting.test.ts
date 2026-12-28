import { describe, expect, it } from "vitest";
import type { GroupBundle } from "@/lib/data/bundle";
import { paymentToAskAbout, type WaitingPayment } from "./upi-waiting";

const member = (id: string) => ({ id, displayName: id, isPlaceholder: false, isMe: id === "rahul", avatarUrl: null, upiId: null });
const bundle: GroupBundle = {
  group: { id: "g", name: "Goa" }, members: [member("rahul"), member("asha"), member("bilal")], meId: "rahul", expenses: [], payments: [],
};
const waiting = (id: string, startedAt: number, change: Partial<WaitingPayment> = {}): WaitingPayment => ({
  id, startedAt, from: "rahul", to: "asha", amountText: "700", date: "2026-12-28", today: "2026-12-28", ...change,
});
const ask = (items: WaitingPayment[], b = bundle, to?: string) =>
  paymentToAskAbout(Object.fromEntries(items.map((w) => [w.id, w])), b, to)?.id ?? null;

describe("paymentToAskAbout", () => {
  it("is the latest one, or none", () => {
    expect(ask([waiting("a", 1), waiting("b", 3), waiting("c", 2)])).toBe("b");
    expect(ask([])).toBeNull();
  });

  it("can be limited to one person", () => {
    const items = [waiting("a", 1), waiting("b", 3, { to: "bilal" })];
    expect(ask(items, bundle, "asha")).toBe("a");
    expect(ask(items, bundle, "bilal")).toBe("b");
    expect(ask([waiting("a", 1)], bundle, "bilal")).toBeNull();
  });

  it("skips one that is already recorded", () => {
    const recorded = { id: "b", from: "rahul", to: "asha", amountPaise: 1, date: "", createdAt: "", version: 1, recordedBy: null };
    expect(ask([waiting("a", 1), waiting("b", 3)], { ...bundle, payments: [recorded] })).toBe("a");
  });

  it("skips one started by someone else on this phone, or to someone no longer here", () => {
    expect(ask([waiting("a", 1, { from: "neha" })])).toBeNull();
    expect(ask([waiting("a", 1, { to: "neha" })])).toBeNull();
    expect(ask([waiting("a", 1)], { ...bundle, meId: null })).toBeNull();
  });
});
