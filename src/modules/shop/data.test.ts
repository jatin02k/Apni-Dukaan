import { describe, expect, it } from "vitest";
import { accounts, isLow, money, outstanding, products, summarize, today } from "./data";

describe("mock shop snapshot", () => {
  it("groups rupees in Indian notation and preserves paise", () => {
    expect(money(12345607)).toBe("₹1,23,456.07");
    expect(money(4750)).toBe("₹47.50");
    expect(money(0)).toBe("₹0");
  });

  it("includes the threshold itself and empty products in low stock", () => {
    expect(isLow({ ...products[0], stock: 5 })).toBe(true);
    expect(isLow({ ...products[0], stock: 6 })).toBe(false);
    expect(isLow({ ...products[0], stock: 0, threshold: 0 })).toBe(true);
  });

  it("counts partial credit sales once and keeps repayments separate", () => {
    expect(summarize(today)).toEqual({
      sales: 1248000, received: 1062000, credit: 186000,
      purchases: 425000, expenses: 68000, repayments: 90000,
    });
    expect(accounts.find((a) => a.name === "Ramesh Gupta")?.balance).toBe(191000);
    expect(accounts.find((a) => a.name === "Mohan Lal")?.balance).toBe(0);
    expect(outstanding).toBe(877000);
  });
});
