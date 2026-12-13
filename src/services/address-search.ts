import type { SignupAddress } from '../utils/address';

// Address suggestions come from Photon, an OpenStreetMap geocoder run by komoot
// and purpose-built for search-as-you-type. It needs no API key, no account and
// no billing setup, which is what made it the replacement for Google Places
// here: the Google key loaded fine but its project could not be billed, so
// every Place Autocomplete call returned 403.
//
// Nominatim, the better-known OpenStreetMap geocoder, is not used on purpose.
// Its usage policy forbids autocomplete outright ("you must not implement such
// a service on the client side using the API") and caps traffic at one request
// per second for the whole application.
//
// Only the typed text is sent, never the customer's identity. No coordinates,
// place IDs or provider records are stored: the customer's own text fields stay
// the record of what they entered, which is what the server already validates.
const ENDPOINT = 'https://photon.komoot.io/api/';
export const MIN_QUERY_LENGTH = 3;
const MAX_SUGGESTIONS = 5;
// Street-level records and locality names only: postcodes, counties and
// countries would otherwise dominate the list for a partial street query.
const LAYERS = ['house', 'street', 'locality'];
const TIMEOUT_MS = 6000;

export type AddressSuggestion = { id: string; detail: string; address: SignupAddress };

type PhotonProperties = {
  osm_id?: number;
  osm_type?: string;
  name?: string;
  housenumber?: string;
  street?: string;
  city?: string;
  district?: string;
  county?: string;
  state?: string;
  postcode?: string;
  country?: string;
  countrycode?: string;
};

type PhotonFeature = { properties?: PhotonProperties };

/** Joins the parts of an address that are present, in order, without stray commas. */
function join(parts: Array<string | undefined>) {
  return parts.map(part => (part || '').trim()).filter(Boolean);
}

/**
 * Maps one Photon result onto the address fields the signup form collects.
 * Pure and exported so the mapping can be tested without a network call.
 */
export function addressFromPhoton(properties: PhotonProperties = {}): SignupAddress {
  const street = join([properties.housenumber, properties.street]).join(' ');
  const line1 = street || (properties.name || '').trim();
  return {
    line1,
    line2: '',
    city: (properties.city || properties.district || properties.county || '').trim(),
    region: (properties.state || '').trim(),
    postalCode: (properties.postcode || '').trim(),
  };
}

/**
 * The secondary line shown under a suggestion, so two streets with the same
 * name in different towns are distinguishable before one is picked.
 */
export function detailFromPhoton(properties: PhotonProperties = {}): string {
  const address = addressFromPhoton(properties);
  return join([address.city, address.region, address.postalCode, (properties.country || '').trim()]).join(', ');
}

/**
 * The primary line shown for a suggestion. Falls back to the place name when a
 * result has no street address, which happens for towns and points of interest.
 */
export function labelFromPhoton(properties: PhotonProperties = {}): string {
  const address = addressFromPhoton(properties);
  return address.line1 || detailFromPhoton(properties);
}

/**
 * Returns up to five address suggestions. Resolves to an empty list for a short
 * or failed lookup rather than throwing, because the address is optional and a
 * geocoder outage must never block signup.
 */
export async function suggestAddresses(query: string, signal?: AbortSignal): Promise<AddressSuggestion[]> {
  const text = query.trim();
  if (text.length < MIN_QUERY_LENGTH) return [];

  // layer is multi-valued and must be repeated. Comma-joining the values
  // produces ?layer=house,street,locality, which Photon rejects with
  // 400 "Invalid layer" - that shapes the failure as a bad query, not a
  // rejected filter, so it is easy to mistake for a network problem.
  const parameters = new URLSearchParams({ q: text, limit: String(MAX_SUGGESTIONS), countrycode: 'us' });
  for (const layer of LAYERS) parameters.append('layer', layer);

  // Photon has no per-response timeout, so an unresponsive server would leave
  // the field spinning. The abort controller in the caller also cancels a
  // request whose result is no longer wanted.
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS);
  const forward = () => timeout.abort();
  signal?.addEventListener('abort', forward, { once: true });

  try {
    const response = await fetch(`${ENDPOINT}?${parameters}`, {
      signal: timeout.signal,
      headers: { Accept: 'application/json' },
    });
    // A rate limit or an outage is a normal condition for a free public
    // service, not an error worth showing.
    if (!response.ok) return [];
    const body: { features?: PhotonFeature[] } = await response.json();
    return (body.features ?? [])
      .filter(feature => {
        const properties=feature.properties;
        if(!properties)return false;
        const code=properties.countrycode?.trim().toLowerCase();
        const name=properties.country?.trim().toLowerCase();
        return code==='us'||name==='united states'||name==='united states of america'||name==='usa';
      })
      .map((feature, index) => {
        const properties = feature.properties ?? {};
        const address = addressFromPhoton(properties);
        const detail = detailFromPhoton(properties);
        return {
          // osm_id is only unique within osm_type, so both are part of the key.
          id: `${properties.osm_type ?? 'x'}${properties.osm_id ?? index}`,
          detail: detail || address.city,
          address,
        };
      })
      .filter(suggestion => suggestion.address.line1);
  } catch {
    // Aborts and network failures both land here. The form stays usable.
    return [];
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forward);
  }
}

/** The visible label for a suggestion: its street line, or the place name. */
export function suggestionLabel(suggestion: AddressSuggestion): string {
  return suggestion.address.line1 || suggestion.detail;
}
