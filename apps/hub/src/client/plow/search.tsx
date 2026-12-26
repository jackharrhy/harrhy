/** Reusable Nominatim address search component shared by the live map and Replay Studio. */
import { Input } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, on, ref, type Handle } from "remix/component";

export interface PlowSearchResult {
  readonly label: string;
  readonly lat: number;
  readonly lng: number;
}

const searchResultsStyles = css({
  listStyle: "none",
  margin: `${space(0.5)} 0 0`,
  padding: 0,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.control.radius,
  "&:empty": { display: "none" },
  "& button": {
    width: "100%",
    textAlign: "left",
    background: "none",
    border: "none",
    color: tokens.ink,
    font: "inherit",
    padding: `${space(0.75)} ${space(1)}`,
    cursor: "pointer",
  },
  "& li + li": { borderTop: `1px solid ${tokens.border}` },
  "& button:hover": { background: tokens.hoverSurface },
});

const searchNoteStyles = css({
  padding: "0.5rem 0.75rem",
  opacity: 0.75,
});

// Nominatim's usage policy asks for visible attribution next to results.
const searchCreditStyles = css({
  padding: "0.375rem 0.75rem",
  fontSize: "0.6875rem",
  opacity: 0.65,
});

export function PlowAddressSearch(
  handle: Handle<{
    id: string;
    onPick?: (result: PlowSearchResult) => void;
  }>,
) {
  let query = "";
  let note: string | null = null;
  let results: PlowSearchResult[] = [];
  let inputEl: HTMLInputElement | undefined;

  async function submit(event: SubmitEvent, signal: AbortSignal) {
    event.preventDefault();
    const q = query.trim();
    if (q.length < 3) {
      results = [];
      note = "Type at least 3 characters.";
      void handle.update();
      return;
    }
    results = [];
    note = "Searching…";
    void handle.update();
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, {
        signal,
      });
      const body = (await res.json()) as {
        results?: PlowSearchResult[];
        error?: string;
      };
      if (signal.aborted) return;
      if (!res.ok || !body.results) {
        note = body.error ?? "Search failed.";
        results = [];
      } else if (body.results.length === 0) {
        note = "No matches in Newfoundland & Labrador.";
        results = [];
      } else {
        note = null;
        results = body.results;
      }
      void handle.update();
    } catch {
      if (signal.aborted) return;
      note = "Search is unavailable right now.";
      results = [];
      void handle.update();
    }
  }

  return () => {
    const { id, onPick } = handle.props;
    return (
      <form
        id={`${id}-form`}
        role="search"
        mix={on("submit", (event, signal) => {
          void submit(event, signal);
        })}
      >
        <Input
          id={`${id}-input`}
          type="search"
          placeholder="Search your street…"
          aria-label="Search an address"
          enterKeyHint="search"
          autocomplete="off"
          value={query}
          mix={[
            ref((node) => {
              inputEl = node;
            }),
            on("input", (event) => {
              query = event.currentTarget.value;
              if (!query) {
                note = null;
                results = [];
              }
              void handle.update();
            }),
          ]}
        />
        <ul id={`${id}-results`} mix={[searchResultsStyles]} aria-live="polite">
          {note ? (
            <li key="note" mix={[searchNoteStyles]}>
              {note}
            </li>
          ) : results.length > 0 ? (
            <>
              {results.map((r, index) => (
                <li key={`${r.lat},${r.lng},${index}`}>
                  <button
                    type="button"
                    mix={on("click", () => {
                      results = [];
                      note = null;
                      query = r.label;
                      inputEl?.blur();
                      void handle.update();
                      onPick?.(r);
                    })}
                  >
                    {r.label}
                  </button>
                </li>
              ))}
              <li key="credit" mix={[searchCreditStyles]}>
                Search by Nominatim · © OpenStreetMap contributors
              </li>
            </>
          ) : null}
        </ul>
      </form>
    );
  };
}
