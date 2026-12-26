/**
 * UPI IDs ("asha@okaxis"), used to pay someone from a UPI app. Pure: no I/O.
 * The database checks the same format (see the upi_ids migration).
 */

// A name, "@", then the bank or app's handle, which never has a dot: that is
// what tells a UPI ID from an email address.
const UPI_ID_PATTERN = /^[a-z0-9._-]{2,}@[a-z][a-z0-9]{1,63}$/;
const MAX_LENGTH = 255;

/**
 * Tidy a typed UPI ID: spaces around it are dropped and capitals become lower
 * case (UPI ignores case). Blank text means no UPI ID: null.
 * Throws an Error with a user-facing message if it can't be one.
 */
export function parseUpiId(text: string): string | null {
  const id = text.trim().toLowerCase();
  if (id === "") return null;
  if (UPI_ID_PATTERN.test(id) && id.length <= MAX_LENGTH) return id;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id)) {
    throw new Error("That looks like an email address. A UPI ID looks like asha@okaxis.");
  }
  throw new Error("Enter a UPI ID like asha@okaxis. You can find yours in your UPI app.");
}

/** What to tell someone under the UPI ID field, or null if it's fine or empty. */
export function upiIdProblem(text: string): string | null {
  try {
    parseUpiId(text);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}
