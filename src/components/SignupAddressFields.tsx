import { useEffect, useRef, useState } from 'react';
import { emptyAddress, type SignupAddress } from '../utils/address';
import { MIN_QUERY_LENGTH, suggestAddresses, suggestionLabel, type AddressSuggestion } from '../services/address-search';
import './signup-address.css';

// Suggestions come from Photon (OpenStreetMap), not Google Places. Google was
// replaced because its project could not be billed, so every Place Autocomplete
// call returned 403. Photon needs no key and no billing account.
//
// The customer's typed text is always the stored value. A suggestion only fills
// the fields, and manual entry is always available, so the form works with the
// geocoder down, rate limited or blocked by a content policy.
export default function SignupAddressFields({ country }: { country: string }) {
  const [address, setAddress] = useState<SignupAddress>(emptyAddress);
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [searching, setSearching] = useState(false);

  const query = useRef('');
  const version = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Debounced lookup. A keystroke cancels the in-flight request so a slow early
  // response cannot overwrite results for a later query.
  useEffect(() => {
    const text = query.current.trim();
    const current = ++version.current;
    // Do not abort a lookup for every keystroke: some browsers report those
    // expected cancellations as NS_BINDING_ABORTED network errors. Versioning
    // below discards stale results while allowing the request to finish.
    if (text.length < MIN_QUERY_LENGTH) {
      setSuggestions([]);
      setSearching(false);
      return;
    }

    const abort = new AbortController();
    controller.current = abort;
    setSearching(true);

    const timer = setTimeout(() => {
      void suggestAddresses(text, abort.signal).then(results => {
        if (current !== version.current) return;
        setSuggestions(results);
        setActiveIndex(-1);
        setSearching(false);
      });
    }, 250);

    return () => {
      clearTimeout(timer);
    };
  }, [address.line1]);

  useEffect(() => () => controller.current?.abort(), []);

  const choose = (suggestion: AddressSuggestion) => {
    // The lookup is keyed on line1, so replacing it would start a new search for
    // the address we just accepted. Clearing the query stops that.
    query.current = '';
    setAddress(old => ({ ...old, ...suggestion.address, line2: old.line2 }));
    setSuggestions([]);
    setOpen(false);
    setActiveIndex(-1);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || !suggestions.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(index => (index + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(index => (index - 1 + suggestions.length) % suggestions.length);
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      // Only intercept Enter when a suggestion is highlighted, so pressing Enter
      // with nothing selected still submits the form.
      event.preventDefault();
      choose(suggestions[activeIndex]);
    } else if (event.key === 'Escape') {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  useEffect(() => {
    const option = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    option?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const populated = Object.values(address).some(value => value.trim());
  const fields: [keyof SignupAddress, string, string, number][] = [
    ['line2', 'Apartment, suite, etc. (optional)', 'address-line2', 200],
    ['city', 'City / town', 'address-level2', 100],
    ['region', 'State', 'address-level1', 100],
    ['postalCode', 'ZIP code', 'postal-code', 20],
  ];

  const showList = open && suggestions.length > 0;
  if(country!=='United States')return null;

  return (
    <fieldset className="signup-address">
      <legend>Residential address (optional)</legend>
      <p>Use the country of residence selected above. Adding an address does not verify your identity or residence.</p>
      <div className="signup-address-grid">
        <div className="login-field">
          <label htmlFor="signup-address-line1">Street address</label>
          <input
            id="signup-address-line1"
            name="addressLine1"
            value={address.line1}
            autoComplete="address-line1"
            maxLength={200}
            required={populated}
            role="combobox"
            aria-expanded={showList}
            aria-controls="signup-address-suggestions"
            aria-autocomplete="list"
            aria-activedescendant={activeIndex >= 0 ? `signup-address-option-${activeIndex}` : undefined}
            placeholder="Start typing your street address"
            onChange={event => {
              query.current = event.target.value;
              setAddress(old => ({ ...old, line1: event.target.value }));
              setOpen(true);
            }}
            onKeyDown={onKeyDown}
            onFocus={() => setOpen(true)}
            // Delays closing so a click on a suggestion lands before the list
            // unmounts. Without it, the blur fires first and the click is lost.
            onBlur={() => setTimeout(() => setOpen(false), 150)}
          />
          {showList && (
            <ul id="signup-address-suggestions" className="signup-address-suggestions" role="listbox" ref={listRef}>
              {suggestions.map((suggestion, index) => (
                <li
                  key={suggestion.id}
                  id={`signup-address-option-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  data-index={index}
                  className={index === activeIndex ? 'is-active' : undefined}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => choose(suggestion)}
                  onMouseEnter={() => setActiveIndex(index)}
                >
                  <strong>{suggestionLabel(suggestion)}</strong>
                  {suggestion.detail && <small>{suggestion.detail}</small>}
                </li>
              ))}
            </ul>
          )}
        </div>
        {fields.map(([name, label, autoComplete, maxLength]) => (
          <div className="login-field" key={name}>
            <label htmlFor={`signup-address-${name}`}>{label}</label>
            <input
              id={`signup-address-${name}`}
              name={`address${name[0].toUpperCase()}${name.slice(1)}`}
              value={address[name]}
              autoComplete={autoComplete}
              maxLength={maxLength}
              required={populated && (name === 'city' || name === 'postalCode')}
              onChange={event => setAddress(old => ({ ...old, [name]: event.target.value }))}
            />
          </div>
        ))}
      </div>
      {/* Only the search indicator remains. The "address filled" confirmation
          and the helper notes were removed on request; nothing is announced
          once a suggestion is chosen. The indicator stays because a slow
          lookup would otherwise look like a frozen field. */}
      {searching && (
        <p role="status" aria-live="polite">
          Searching for addresses…
        </p>
      )}
    </fieldset>
  );
}
