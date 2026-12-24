/** "$1,234" (whole dollars) or "$12.50" */
export function money(cents: number): string {
  const v = cents / 100;
  return "$" + v.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

/** Parses "40", "$40.50", "1,200" → cents. Returns null for invalid input. */
export function parseMoney(input: string): number | null {
  const clean = input.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(parseFloat(clean) * 100);
}

export const dollars = (cents: number): string => (cents / 100).toString();
