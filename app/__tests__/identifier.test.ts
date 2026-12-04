import {
  passwordError,
  passwordProblems,
  toEmail,
  toLoginIdentifier,
} from "../src/lib/identifier";

describe("toLoginIdentifier", () => {
  it("turns a typed mobile number into E.164", () => {
    expect(toLoginIdentifier("98765 43210")).toBe("+919876543210");
    expect(toLoginIdentifier(" +91 98765 43210 ")).toBe("+919876543210");
    expect(toLoginIdentifier("9876543210")).toBe("+919876543210");
  });

  it("cleans an email", () => {
    expect(toLoginIdentifier("  Asha@Example.COM ")).toBe("asha@example.com");
  });

  it("refuses things that are neither", () => {
    expect(toLoginIdentifier("12345")).toBeNull();
    expect(toLoginIdentifier("98765-43210")).toBeNull();
    expect(toLoginIdentifier("asha@")).toBeNull();
    expect(toLoginIdentifier("")).toBeNull();
  });
});

describe("toEmail (owner's email rules, same as the server)", () => {
  it("accepts and lower-cases valid emails", () => {
    expect(toEmail("a@b.co")).toBe("a@b.co");
    expect(toEmail(" Asha.Verma+gigs@Mail.Example.IN ")).toBe(
      "asha.verma+gigs@mail.example.in",
    );
  });

  it.each([
    "asha",
    "asha@@gmail.com",
    "asha@gmail",
    "asha@gmail.c",
    "a b@c.co",
    "@gmail.com",
    "asha@-gmail.com",
    "asha..v@gmail.com",
    ".asha@gmail.com",
    "asha.@gmail.com",
    "asha@gmail.com.",
    "a".repeat(250) + "@b.co",
  ])("refuses %p", (input) => {
    expect(toEmail(input)).toBeNull();
  });
});

describe("passwordProblems (same rules as the server)", () => {
  it("accepts a password that meets every rule", () => {
    expect(passwordProblems("Monsoon@Kite42")).toEqual([]);
    expect(passwordError("Aa1@" + "x".repeat(60))).toBeNull(); // exactly 64
  });

  it.each([
    ["Ab@1", "8 to 64 characters"],
    ["Aa1@" + "x".repeat(61), "8 to 64 characters"],
    ["Monsoon @Kite42", "no spaces"],
    ["monsoon@kite42", "an uppercase letter"],
    ["MONSOON@KITE42", "a lowercase letter"],
    ["Monsoon@Kite", "a number"],
    ["MonsoonKite42", "a symbol like @ # $ % & !"],
  ])("refuses %s (%s)", (password, rule) => {
    expect(passwordProblems(password)).toContain(rule);
  });

  it("refuses the phone number or the email name inside the password", () => {
    expect(passwordError("Ab@9876543210", "+919876543210")).toMatch(
      /phone number/,
    );
    expect(
      passwordError("Ashaverma@42", null, "ashaverma@example.com"),
    ).toMatch(/email name/);
  });
});
