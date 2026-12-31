import { AppError } from "../middleware/error-handler.js";

/**
 * Normalises a phone number to international E.164 format (`+<digits>`) for
 * storage and WhatsApp click-to-chat links:
 * - `+234XXXXXXXXXX` (10 digits after 234, first digit 1-9) -> `+234XXXXXXXXXX`
 * - `234XXXXXXXXXX` (13 digits, first subscriber digit 1-9) -> `+234XXXXXXXXXX`
 * - `0XXXXXXXXXX` (11 Nigerian local digits, second digit 1-9) -> `+234XXXXXXXXXX`
 * - Other valid international `+<country><number>` (7-15 digits total) -> unchanged
 *
 * Rejects anything else with `VALIDATION_ERROR`.
 */
export function normalizePhone(raw: string): string {
  const cleaned = raw.trim().replaceAll(/[\s()-]/g, "");

  if (cleaned.length === 0) {
    throw new AppError(400, "VALIDATION_ERROR", "Phone number is required", {
      field: "contact.phone",
    });
  }

  // Nigerian local format: 0XXXXXXXXXX (11 digits)
  if (/^0[1-9]\d{9}$/.test(cleaned)) {
    return `+234${cleaned.slice(1)}`;
  }

  // Nigerian format without leading '+': 234XXXXXXXXXX (13 digits)
  if (/^234[1-9]\d{9}$/.test(cleaned)) {
    return `+${cleaned}`;
  }

  // Nigerian international format: +234XXXXXXXXXX (must be strictly 10 subscriber digits)
  if (cleaned.startsWith("+234")) {
    if (/^\+234[1-9]\d{9}$/.test(cleaned)) {
      return cleaned;
    }
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Invalid Nigerian phone number format",
      { field: "contact.phone" },
    );
  }

  // Other valid international E.164 numbers: '+' followed by 7 to 15 digits, not starting with 0
  if (/^\+[1-9]\d{6,14}$/.test(cleaned)) {
    return cleaned;
  }

  throw new AppError(
    400,
    "VALIDATION_ERROR",
    "Invalid phone number. Use a Nigerian number (080..., 23480..., +23480...) or a valid international + number.",
    { field: "contact.phone" },
  );
}
