import { describe, expect, it } from "vitest";
import type { BundlePayment } from "@/lib/data/bundle";
import { duplicateText, editPaymentDraft, findDuplicate, paymentText, settleDraft, settleHint } from "./settle";

const names: Record<string, string> = { asha: "Asha", rahul: "Rahul", neha: "Neha" };
const name = (id: string) => names[id];
const TODAY = "2026-12-26";

const saved: BundlePayment = {
  id: "p1", from: "rahul", to: "asha", amountPaise: 70000, date: TODAY, createdAt: "", version: 1, recordedBy: "asha",
};

describe("settleDraft", () => {
  it("fills in the whole debt, for today, with a new id each time", () => {
    const debt = { from: "rahul", to: "asha", amountPaise: 12345678 };
    const draft = settleDraft(debt, TODAY);
    expect(draft).toEqual({ id: expect.any(String), from: "rahul", to: "asha", amountText: "123456.78", date: TODAY, today: TODAY });
    expect(settleDraft(debt, TODAY).id).not.toBe(draft.id);
  });
});

describe("editPaymentDraft", () => {
  it("starts from the payment as recorded, and remembers it", () => {
    const old = { ...saved, amountPaise: 25050, date: "2026-12-20", version: 3 };
    expect(editPaymentDraft(old, TODAY)).toEqual({
      id: "p1", from: "rahul", to: "asha", amountText: "250.50", date: "2026-12-20", today: TODAY, original: old,
    });
  });
});

describe("paymentText", () => {
  it("reads from your side", () => {
    expect(paymentText({ from: "asha", to: "rahul" }, "asha", name)).toBe("You paid Rahul");
    expect(paymentText({ from: "rahul", to: "asha" }, "asha", name)).toBe("Rahul paid you");
    expect(paymentText({ from: "rahul", to: "neha" }, "asha", name)).toBe("Rahul paid Neha");
    expect(paymentText({ from: "rahul", to: "neha" }, null, name)).toBe("Rahul paid Neha");
  });
});

describe("settleHint", () => {
  it.each([
    [70000, 70000, "This settles it in full."],
    [50000, 70000, "₹200 will still be owed."],
    [69999, 70000, "₹0.01 will still be owed."],
    [80050, 70000, "That's ₹100.50 more than is owed. The extra will show as owed back."],
    [70000, 0, "This isn't owed any more. Someone may have just recorded it."],
  ])("paying %i paise of %i", (amount, owed, text) => {
    expect(settleHint(amount, owed)).toBe(text);
  });
});

describe("findDuplicate", () => {
  const again = { id: "p2", from: "rahul", to: "asha", amountPaise: 70000, date: TODAY };

  it("finds the same people, amount and day", () => {
    expect(findDuplicate([{ ...saved, id: "p0", amountPaise: 5 }, saved], again)).toBe(saved);
  });

  it("finds one that is still being saved", () => {
    const pending = { ...saved, pending: true };
    expect(findDuplicate([pending], again)).toBe(pending);
  });

  it.each([
    ["a different amount", { amountPaise: 70001 }],
    ["another day", { date: "2026-12-25" }],
    ["someone else paying", { from: "neha" }],
    ["someone else being paid", { to: "neha" }],
    ["the money going back the other way", { from: "asha", to: "rahul" }],
    ["a retry of the same save", { id: "p1" }],
  ])("ignores %s", (_, change) => {
    expect(findDuplicate([saved], { ...again, ...change })).toBeNull();
  });

  it("finds nothing among no payments", () => {
    expect(findDuplicate([], again)).toBeNull();
  });
});

describe("duplicateText", () => {
  const text = (change: Partial<BundlePayment> = {}, me = "rahul") => duplicateText({ ...saved, ...change }, me, name, TODAY);

  it("says who recorded it and when", () => {
    expect(text()).toBe("Asha already recorded this ₹700 payment for today. Save it again?");
    expect(text({}, "asha")).toBe("You already recorded this ₹700 payment for today. Save it again?");
    expect(text({ date: "2026-12-25" })).toBe("Asha already recorded this ₹700 payment for yesterday. Save it again?");
    expect(text({ date: "2026-12-20" })).toBe("Asha already recorded this ₹700 payment for Sun, 20 Dec. Save it again?");
  });

  it("asks about paying, before money moves", () => {
    expect(duplicateText(saved, "rahul", name, TODAY, "Pay again?")).toBe("Asha already recorded this ₹700 payment for today. Pay again?");
  });

  it("copes with someone who has left the group", () => {
    expect(text({ recordedBy: null })).toBe("This ₹700 payment is already recorded for today. Save it again?");
  });
});
