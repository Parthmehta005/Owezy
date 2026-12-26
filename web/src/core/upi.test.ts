import { describe, expect, it } from "vitest";
import { parseUpiId, upiIdProblem } from "./upi";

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
