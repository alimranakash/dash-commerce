/**
 * A customer's address as one line, for the places that only show it: the
 * customer list and a sale's customer panel. An address from checkout has its
 * parts in separate fields; one typed at the counter is all in `addressLine1`,
 * with no district. Empty parts are skipped and a part that repeats the one
 * before it (an area that is also the city) is said once. Pure.
 */
export type CustomerAddressParts = {
  addressLine1: string;
  addressLine2?: string | null | undefined;
  area?: string | null | undefined;
  city?: string | null | undefined;
  district?: string | null | undefined;
  postalCode?: string | null | undefined;
};

/**
 * What a counter address is saved with. `Address` needs a country and a
 * district; the counter asks for neither, so the country is the platform's
 * own default (the order form's too) and the district is left empty rather
 * than guessed.
 */
export const COUNTER_ADDRESS_COUNTRY = "Bangladesh";
export const COUNTER_ADDRESS_DISTRICT = "";

export function formatCustomerAddress(address: CustomerAddressParts | null | undefined) {
  if (!address) {
    return null;
  }

  const parts: string[] = [];

  for (const part of [
    address.addressLine1,
    address.addressLine2,
    address.area,
    address.city,
    address.district,
    address.postalCode
  ]) {
    const value = part?.trim();

    if (value && value.toLowerCase() !== parts.at(-1)?.toLowerCase()) {
      parts.push(value);
    }
  }

  return parts.length ? parts.join(", ") : null;
}
