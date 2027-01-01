/** Parse SEK without floating-point multiplication; accepts dot or comma decimals. */
export function parseSek(input: string): number {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!match) throw new Error("Enter a positive amount with up to two decimals.");
  const whole = BigInt(match[1]!);
  const fraction = BigInt((match[2] ?? "").padEnd(2, "0"));
  const ore = whole * 100n + fraction;
  if (ore <= 0n || ore > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Amount must be positive and within the supported range.");
  }
  return Number(ore);
}

/** Parse SEK allowing 0 (e.g. 0 kr savings, debt, rent or fixed budget buckets). */
export function parseNonNegativeSek(input: string): number {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!match) throw new Error("Enter a non-negative amount with up to two decimals.");
  const whole = BigInt(match[1]!);
  const fraction = BigInt((match[2] ?? "").padEnd(2, "0"));
  const ore = whole * 100n + fraction;
  if (ore < 0n || ore > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Amount must be zero or positive and within the supported range.");
  }
  return Number(ore);
}

export function checkedAdd(a: number, b: number): number {
  const sum = a + b;
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(sum)) {
    throw new Error("Amount exceeds the supported integer range.");
  }
  return sum;
}

export function formatSek(ore: number): string {
  if (!Number.isSafeInteger(ore)) throw new Error("Invalid monetary amount.");
  const negative = ore < 0;
  const absolute = BigInt(Math.abs(ore));
  const whole = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 }).format(absolute / 100n);
  return (negative ? "−" : "") + whole + "," + String(absolute % 100n).padStart(2, "0") + " kr";
}

export function sekInput(ore: number): string {
  if (!Number.isSafeInteger(ore) || ore < 0) throw new Error("Invalid monetary amount.");
  const amount = BigInt(ore);
  return String(amount / 100n) + "." + String(amount % 100n).padStart(2, "0");
}
