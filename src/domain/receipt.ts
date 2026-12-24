// The tutor pastes this line into the tax app when issuing a receipt to a student.
// Month = month of the payment. Full name is optional; without it the line just has no name.

const MONTHS_RU = [
  "январь", "февраль", "март", "апрель", "май", "июнь",
  "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь",
];

export const DEFAULT_RECEIPT_TEMPLATE = "по английскому языку за {month} {year} {name}";

export function receiptLine(template: string, fullName: string, paidOn: string): string {
  const [year, month] = paidOn.split("-").map(Number);
  return template
    .replaceAll("{month}", MONTHS_RU[month - 1])
    .replaceAll("{year}", String(year))
    .replaceAll("{name}", fullName.trim())
    .replace(/\s+/g, " ")
    .trim();
}
