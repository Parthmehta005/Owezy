import { describe, expect, it } from "vitest";
import { parseUpiId, upiIdProblem, upiPayLink } from "./upi";

const LONGEST = `${"a".repeat(248)}@okaxis`; // 255 characters

describe("parseUpiId", () => {
  it.each(["asha@okaxis", "9876543210@ybl", "a_b-c.9@kotak811", "ab@xy", LONGEST])("accepts %s", (id) => {
    expect(parseUpiId(id)).toBe(id);
    expect(upiIdProblem(id)).toBeNull();
  });

  it("tidies spaces around it and capitals (phone keyboards add both)", () => {
    expect(parseUpiId("  Asha.K@OkHDFCbank ")).toBe("asha.k@okhdfcbank");
    expect(parseUpiId("asha@okaxis\n")).toBe("asha@okaxis");
  });

  it("reads blank text as no UPI ID", () => {
    for (const text of ["", "   "]) {
      expect(parseUpiId(text)).toBeNull();
      expect(upiIdProblem(text)).toBeNull();
    }
  });

  // The last ones could add something to a payment link.
  it.each([
    "asha", "9876543210", "@okaxis", "asha@", "a@okaxis", "asha@o", "asha@@okaxis", "asha@ok@axis", "as ha@okaxis", "asha@9bank",
    `a${LONGEST}`, "आशा@okaxis", "asha&am=1@okaxis", "asha@okaxis&am=1", "asha@okaxis?x=1", "asha@okaxis\nx", "upi://pay?pa=asha@okaxis",
  ])("rejects %j with an example", (text) => {
    expect(() => parseUpiId(text)).toThrow("Enter a UPI ID like asha@okaxis.");
    expect(upiIdProblem(text)).toMatch(/^Enter a UPI ID like asha@okaxis\./);
  });

  it.each(["asha@gmail.com", "Asha.K@yahoo.co.in"])("recognises %s as an email address", (text) => {
    expect(upiIdProblem(text)).toBe("That looks like an email address. A UPI ID looks like asha@okaxis.");
  });
});

describe("upiPayLink", () => {
  const payment = { upiId: "asha.k@okaxis", name: "Asha", amountPaise: 70000, note: "Goa trip" };

  it("fills in who, how much and what for", () => {
    expect(upiPayLink(payment)).toBe("upi://pay?pa=asha.k@okaxis&pn=Asha&am=700.00&cu=INR&tn=Goa%20trip");
  });

  it.each([
    [1, "0.01"],
    [10, "0.10"],
    [44950, "449.50"],
    [12345678, "123456.78"],
    [10_000_000_000, "100000000.00"],
  ])("writes %i paise as %s: two decimals, no commas", (amountPaise, am) => {
    expect(new URL(upiPayLink({ ...payment, amountPaise })).searchParams.get("am")).toBe(am);
  });

  it("can't be changed by what people type as a name or group", () => {
    const link = upiPayLink({ ...payment, name: "A&am=1&pa=thief@ybl#", note: "x&am=2?%26" });
    const params = new URL(link).searchParams;
    expect(params.getAll("pa")).toEqual(["asha.k@okaxis"]);
    expect(params.getAll("am")).toEqual(["700.00"]);
    expect(params.get("pn")).toBe("A am 1 pa thief ybl");
  });

  it("keeps Indian scripts, drops emoji and shortens long text", () => {
    const params = new URL(upiPayLink({ ...payment, name: "आशा 🌴", note: "गोवा ".repeat(30) })).searchParams;
    expect(params.get("pn")).toBe("आशा");
    expect([...params.get("tn")!].length).toBeLessThanOrEqual(50);
  });

  it("escapes the text itself, as UPI apps read the link as it is", () => {
    expect(upiPayLink({ ...payment, name: "Asha K", note: "गोवा" })).toMatch(/&pn=Asha%20K&am=700\.00&cu=INR&tn=(%[0-9A-F]{2})+$/);
  });

  it("always has a name and a note", () => {
    const params = new URL(upiPayLink({ ...payment, name: "🌴", note: "🎉" })).searchParams;
    expect(params.get("pn")).toBe("asha.k");
    expect(params.get("tn")).toBe("Owezy");
  });
});
