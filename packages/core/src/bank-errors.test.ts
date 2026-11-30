import { describe, expect, it, vi } from "vitest";
import { bankConsentErrorMessage, bankFunctionErrorMessage, ProviderError, readProviderError } from "./bank-errors";
import { createBankRepository } from "./bank-repository";
import type { MoneyMonkeysClient } from "./supabase";

describe("provider diagnostics", () => {
  it("includes the HTTP status, message and symbolic code, ignoring detail", async () => {
    const result = await readProviderError(Response.json({
      message: "Application is not active", code: 403, error: "APPLICATION_NOT_ACTIVE",
      detail: "synthetic private detail",
    }, { status: 403 }));
    expect(result).toBeInstanceOf(ProviderError);
    expect(result.status).toBe(403);
    expect(result.message).toBe("Enable Banking request failed (403): Application is not active [APPLICATION_NOT_ACTIVE]");
  });
  it("includes a different numeric code when supplied", async () => {
    expect((await readProviderError(Response.json({ message: "Request rejected", code: 17 }, { status: 400 }))).message)
      .toBe("Enable Banking request failed (400): Request rejected [17]");
  });
  it("falls back safely for malformed, non-JSON and empty bodies", async () => {
    for (const body of [new Response("<html>private details</html>", { status: 502 }), Response.json(null, { status: 502 }), Response.json({ detail: "private details" }, { status: 502 })]) {
      expect((await readProviderError(body)).message).toBe("Enable Banking request failed (502).");
    }
  });
  it.each([
    "Bearer synthetic-token",
    "JWT eyJsynthetic.payload.signature",
    "-----BEGIN PRIVATE KEY-----",
    "secret=synthetic-short",
    "Failed at https://tilisy.enablebanking.com/start?state=synthetic",
    "abcdefghijklmnopqrstuvwxyz0123456789",
    "Echoed synthetic-credential",
  ])("does not expose sensitive diagnostics", async message => {
    const error = await readProviderError(Response.json({ message, error: "ACCESS_DENIED", detail: "never exposed" }, { status: 403 }), ["synthetic-credential"]);
    expect(error.message).toBe("Enable Banking request failed (403): [ACCESS_DENIED]");
  });
  it("suppresses echoed sensitive codes as well as messages", async () => {
    const error = await readProviderError(Response.json({ message: "Rejected", code: "SYNTHETIC_SECRET" }, { status: 403 }), ["SYNTHETIC_SECRET"]);
    expect(error.message).toBe("Enable Banking request failed (403): Rejected");
  });
});

describe("bank repository function errors", () => {
  const repository = (result: unknown) => {
    const invoke = vi.fn().mockResolvedValue(result);
    const client = { functions: { invoke } } as unknown as MoneyMonkeysClient;
    return { repo: createBankRepository(client, "synthetic-owner"), invoke };
  };
  it.each(["auth", "tilisy"])("accepts the %s consent origin from the function", async host => {
    const url = "https://" + host + ".enablebanking.com/start?state=synthetic";
    const { repo, invoke } = repository({ data: { url, validUntil: "2026-12-01" }, error: null });
    await expect(repo.connect("Handelsbanken")).resolves.toEqual({ url, validUntil: "2026-12-01" });
    expect(invoke).toHaveBeenCalledWith("bank-connect", { body: { name: "Handelsbanken" } });
  });
  it("rejects unexpected function-returned consent origins", async () => {
    const { repo } = repository({ data: { url: "https://other.enablebanking.com/start", validUntil: "2026-12-01" }, error: null });
    await expect(repo.connect("Handelsbanken")).rejects.toThrow("Invalid bank authorization URL.");
  });
  it("propagates the error body from FunctionsHttpError.context", async () => {
    const message = "Enable Banking request failed (403): Application is not active [APPLICATION_NOT_ACTIVE]";
    const { repo } = repository({ data: null, error: { context: Response.json({ error: message }, { status: 502 }) } });
    await expect(repo.connect("Handelsbanken")).rejects.toThrow(message);
  });
  it("falls back on non-JSON, missing or unsafe context without leaking SDK errors", async () => {
    for (const error of [
      { message: "raw SDK details" },
      { context: new Response("<html>private</html>", { status: 502 }) },
      { context: Response.json({ error: "Bearer synthetic-token" }, { status: 502 }) },
      { context: Response.json({ error: "" }, { status: 502 }) },
    ]) {
      const { repo } = repository({ data: null, error });
      await expect(repo.connect("Handelsbanken")).rejects.toThrow("Bank function failed. Check configuration and connection status.");
    }
  });
  it("reads JSON from a structural context, including native fetch implementations", async () => {
    await expect(bankFunctionErrorMessage({ context: { json: async () => ({ error: "Bank not available." }) } })).resolves.toBe("Bank not available.");
  });
  it("shows meaningful thrown messages, native strings, and a safe fallback", () => {
    expect(bankConsentErrorMessage(new Error("Bank not available."))).toBe("Bank not available.");
    expect(bankConsentErrorMessage("Could not open browser")).toBe("Could not open browser");
    expect(bankConsentErrorMessage(new Error(""))).toBe("Could not start consent.");
    expect(bankConsentErrorMessage(undefined)).toBe("Could not start consent.");
    expect(bankConsentErrorMessage(new Error("https://tilisy.enablebanking.com/?state=synthetic"))).toBe("Could not start consent.");
  });
});
