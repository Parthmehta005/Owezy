import { describe, expect, it } from "vitest";
import { amountProblem, assertPaise, formatInr, formatRupees, MAX_AMOUNT_PAISE, parseAmount, toAmountInput } from "./money";

describe("parseAmount", () => {
  // test_logic.py: TestMoney.test_parse_valid_amounts
  it("parses valid amounts to paise", () => {
    expect(parseAmount("1200.50")).toBe(120050);
    expect(parseAmount("1,200")).toBe(120000);
    expect(parseAmount("₹5")).toBe(500);
    expect(parseAmount("10.5")).toBe(1050);
    expect(parseAmount(" 0.07 ")).toBe(7);
  });

  it("accepts Indian digit grouping", () => {
    expect(parseAmount("₹12,00,000.25")).toBe(120000025);
  });

  it("reads a comma before the last 1-2 digits as a decimal point (Android keyboards)", () => {
    expect(parseAmount("10,50")).toBe(1050);
    expect(parseAmount("10,5")).toBe(1050);
    expect(parseAmount("1,20,000,75")).toBe(12000075);
    // Grouping commas (followed by 3 digits) are still grouping.
    expect(parseAmount("1,200")).toBe(120000);
    expect(parseAmount("1,20,000")).toBe(12000000);
    // With a real decimal point present, commas are only grouping.
    expect(parseAmount("1,234.50")).toBe(123450);
    expect(() => parseAmount("1,23.45")).not.toThrow();
    expect(() => parseAmount("10,505")).not.toThrow(); // 10505 rupees (grouping), not a decimal
    expect(parseAmount("10,505")).toBe(1050500);
  });

  // test_logic.py: TestMoney.test_parse_invalid_amounts
  it.each(["", "abc", "-5", "10.555", "1.2.3", "0", "0.00", "1e3", ".5", "5."])(
    "rejects %j",
    (bad) => {
      expect(() => parseAmount(bad)).toThrow();
    },
  );

  // test_logic.py: TestMoney.test_parse_zero_allowed
  it("allows zero when asked", () => {
    expect(parseAmount("0", { allowZero: true })).toBe(0);
    expect(parseAmount("0.00", { allowZero: true })).toBe(0);
  });

  it("gives user-facing messages", () => {
    expect(() => parseAmount("abc")).toThrow("Invalid amount");
    expect(() => parseAmount("0")).toThrow("Amount must be greater than 0.");
  });

  it("accepts up to ₹10 crore and rejects one paisa more", () => {
    expect(MAX_AMOUNT_PAISE).toBe(10_00_00_000 * 100);
    expect(parseAmount("10,00,00,000")).toBe(MAX_AMOUNT_PAISE);
    expect(parseAmount("9,99,99,999.99")).toBe(MAX_AMOUNT_PAISE - 1);
    expect(() => parseAmount("10,00,00,000.01")).toThrow("The most you can enter is ₹10 crore.");
    // A person's share has the same limit.
    expect(() => parseAmount("10,00,00,001", { allowZero: true })).toThrow("The most you can enter is ₹10 crore.");
  });

  it("rejects amounts too large to represent exactly", () => {
    expect(() => parseAmount("99999999999999999999")).toThrow("The most you can enter is ₹10 crore.");
  });

  it("caps low enough that a group's totals always stay exact", () => {
    // Every balance is at most the sum of all amounts, so this many of the
    // largest ones still add up exactly.
    expect(Number.isSafeInteger(MAX_AMOUNT_PAISE * 900_000)).toBe(true);
  });
});

describe("amountProblem", () => {
  it("is null for a good amount, and for one not typed yet", () => {
    for (const text of ["450", "99.50", "10,00,00,000", "", "  "]) expect(amountProblem(text)).toBeNull();
  });

  it("gives an example when the text isn't an amount", () => {
    for (const text of ["abc", "0", "-5", "1.234", "."]) expect(amountProblem(text)).toBe("Enter an amount like 450 or 99.50");
  });

  it("says what the limit is when the amount is over it", () => {
    for (const text of ["10,00,00,001", "99999999999999999999"]) expect(amountProblem(text)).toBe("The most you can enter is ₹10 crore.");
  });
});

describe("formatInr", () => {
  // test_logic.py: TestMoney.test_format_inr
  it("formats paise as rupees", () => {
    expect(formatInr(120050)).toBe("₹1,200.50");
    expect(formatInr(5)).toBe("₹0.05");
    expect(formatInr(0)).toBe("₹0.00");
    expect(formatInr(-150)).toBe("-₹1.50");
  });

  it("uses Indian digit grouping", () => {
    expect(formatInr(120000000)).toBe("₹12,00,000.00");
    expect(formatInr(-1234567890)).toBe("-₹1,23,45,678.90");
  });

  it("round-trips with parseAmount", () => {
    for (const paise of [1, 99, 100, 120050, 120000025]) {
      expect(parseAmount(formatInr(paise))).toBe(paise);
    }
  });

  it("rejects non-integer paise", () => {
    expect(() => formatInr(10.5)).toThrow();
  });
});

describe("assertPaise", () => {
  it("accepts safe integers and rejects everything else", () => {
    expect(() => assertPaise(0)).not.toThrow();
    expect(() => assertPaise(-500)).not.toThrow();
    for (const bad of [0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => assertPaise(bad)).toThrow();
    }
  });
});

describe("toAmountInput", () => {
  it("drops .00 and keeps two decimals otherwise", () => {
    expect(toAmountInput(90000)).toBe("900");
    expect(toAmountInput(1050)).toBe("10.50");
    expect(toAmountInput(5)).toBe("0.05");
    expect(toAmountInput(0)).toBe("0");
  });

  it("round-trips through parseAmount", () => {
    for (const paise of [1, 50, 1050, 90000, 120000025]) {
      expect(parseAmount(toAmountInput(paise), { allowZero: true })).toBe(paise);
    }
  });
});

describe("formatRupees", () => {
  it("drops .00 for whole rupees and keeps paise", () => {
    expect(formatRupees(90000)).toBe("₹900");
    expect(formatRupees(12000000)).toBe("₹1,20,000");
    expect(formatRupees(1050)).toBe("₹10.50");
    expect(formatRupees(5)).toBe("₹0.05");
    expect(formatRupees(0)).toBe("₹0");
    expect(formatRupees(-150)).toBe("-₹1.50");
    expect(formatRupees(-10000)).toBe("-₹100");
  });
});
