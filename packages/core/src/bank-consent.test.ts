import { describe, expect, it } from "vitest";
import { filterSwedishBanks, requireBankConsentUrl } from "./bank-consent";

describe("bank consent origins", () => {
  it.each([
    "https://auth.enablebanking.com/start?state=synthetic",
    "https://tilisy.enablebanking.com/start?state=synthetic",
    "https://tilisy.enablebanking.com:443/start",
  ])("accepts %s", url => expect(requireBankConsentUrl(url)).toBe(new URL(url).href));

  it.each([
    "http://tilisy.enablebanking.com/start",
    "https://tilisy.enablebanking.com:444/start",
    "https://tilisy.enablebanking.com.example.invalid/start",
    "https://other.enablebanking.com/start",
    "https://sub.auth.enablebanking.com/start",
    "https://auth.enablebanking.com@evil.example/start",
    "https://user:pass@tilisy.enablebanking.com/start",
    "blob:https://tilisy.enablebanking.com/id",
    "javascript:alert(1)",
    "/start",
    "",
    null,
  ])("rejects untrusted URL %s", url => expect(() => requireBankConsentUrl(url)).toThrow("Invalid bank authorization URL."));
});

const bank = (name: string, country = "SE") => ({ name, country, maximum_consent_validity: 90 });
const banks = [
  bank("SEB"), bank("Nordea"), bank("Handelsbanken", "FI"), bank("Swedbank"),
  bank("Klarna Bank"), bank("Svenska Handelsbanken"), bank("KLARNA BANK"),
  bank("Nordea"), bank("Foreign bank", "NO"),
];
const connections = [
  { aspsp_name: "nordea", aspsp_country: "SE" },
  { aspsp_name: "Nordea", aspsp_country: "SE" },
  { aspsp_name: "Swedbank", aspsp_country: "FI" },
];
describe("Swedish bank picker", () => {
  it("pins Handelsbanken, Klarna and connected Swedish banks, without duplicates", () => {
    expect(filterSwedishBanks(banks, connections, "").map(row => row.name))
      .toEqual(["Svenska Handelsbanken", "Klarna Bank", "Nordea", "SEB", "Swedbank"]);
  });
  it("filters both pinned and unpinned banks case-insensitively", () => {
    expect(filterSwedishBanks(banks, connections, "  HANDELSBANKEN ").map(row => row.name)).toEqual(["Svenska Handelsbanken"]);
    expect(filterSwedishBanks(banks, connections, "sE").map(row => row.name)).toEqual(["SEB"]);
    expect(filterSwedishBanks(banks, connections, "missing")).toEqual([]);
  });
  it("does not invent unavailable linked banks or mutate the provider list", () => {
    const original = [...banks];
    expect(filterSwedishBanks(banks, [{ aspsp_name: "Missing", aspsp_country: "SE" }], "")).toHaveLength(5);
    expect(banks).toEqual(original);
  });
});
