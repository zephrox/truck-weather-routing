import { useEffect, useId, useRef, useState } from "react";
import { api } from "../api";
import type { Place } from "../types";

interface Props {
  label: string;
  value: Place | null;
  error?: string;
  /** The free server may still be waking, so suggestions can take a while. */
  serverStarting: boolean;
  /** Called with the text on every key press, and with the place once one is chosen. */
  onChange: (value: Place | string) => void;
}

const TYPING_PAUSE_MS = 180;

/** A text box with suggestions, following the standard combobox keyboard pattern. */
export function PlaceField({ label, value, error, serverStarting, onChange }: Props) {
  const id = useId();
  const [text, setText] = useState(value?.label ?? "");
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const typed = useRef(false);
  const focused = useRef(false);
  const choose = useRef<(place: Place) => void>(() => {});

  useEffect(() => {
    if (value) {
      typed.current = false;
      setText(value.label);
      setPlaces(null);
      setOpen(false);
    }
  }, [value]);

  useEffect(() => {
    if (!typed.current || text.trim().length < 2) {
      setPlaces(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.places(text, controller.signal).then(
        (found) => {
          // The driver has moved on, so a match that arrives late is taken as chosen.
          if (!focused.current && found.length) return choose.current(found[0]);
          setPlaces(found);
          setActive(0);
        },
        () => {
          if (!controller.signal.aborted) setPlaces(null);
        },
      );
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text]);

  choose.current = (place: Place) => {
    typed.current = false;
    setText(place.label);
    setOpen(false);
    setPlaces(null);
    onChange(place);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!open || !places?.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((active + step + places.length) % places.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose.current(places[active]);
    } else if (event.key === "Escape") setOpen(false);
  };

  const waiting = open && serverStarting && places === null && text.trim().length >= 2;
  const listed = open && places !== null;
  return (
    <div className="field place-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={listed}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={listed && places.length ? `${id}-${active}` : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        autoComplete="off"
        placeholder="City or street address"
        value={text}
        onChange={(event) => {
          typed.current = true;
          setText(event.target.value);
          setOpen(true);
          onChange(event.target.value);
        }}
        onFocus={(event) => {
          focused.current = true;
          event.target.select();
        }}
        onBlur={() => {
          focused.current = false;
          setOpen(false);
          // Leaving the box with a clear match typed counts as choosing it.
          if (typed.current && places?.length) choose.current(places[active]);
        }}
        onKeyDown={onKeyDown}
      />
      {listed && (
        <div
          className="suggestions"
          id={`${id}-list`}
          role="listbox"
          aria-label={`${label} suggestions`}
        >
          {places.map((place, index) => (
            // Keyboard use is handled by the text box, as the combobox pattern asks.
            // biome-ignore lint/a11y/useKeyWithClickEvents: see above
            // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the text box
            <div
              key={`${place.label}${place.lat}${place.lon}`}
              id={`${id}-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose.current(place)}
            >
              {place.label}
            </div>
          ))}
          {!places.length && (
            <p className="no-match">No match. Add the state, or a full address.</p>
          )}
        </div>
      )}
      {waiting && (
        <p className="suggestions suggestions-wait" role="status">
          The server is starting. Keep going, and your city will be matched when it is ready.
        </p>
      )}
      {error && !waiting && !listed && (
        <p className="field-error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}
