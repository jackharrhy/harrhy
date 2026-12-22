/** Address search box wiring shared by the map and the replay studio. */

interface SearchResult {
  label: string;
  lat: number;
  lng: number;
}

// Nominatim's usage policy asks for visible attribution next to results.
function credit(): HTMLLIElement {
  const li = document.createElement("li");
  li.textContent = "Search by Nominatim · © OpenStreetMap contributors";
  li.style.cssText =
    "padding:0.375rem 0.75rem;font-size:0.6875rem;opacity:0.65";
  return li;
}

export function wireAddressSearch(
  id: string,
  onPick: (result: SearchResult) => void,
): void {
  const form = document.getElementById(`${id}-form`) as HTMLFormElement | null;
  const input = document.getElementById(
    `${id}-input`,
  ) as HTMLInputElement | null;
  const list = document.getElementById(
    `${id}-results`,
  ) as HTMLUListElement | null;
  if (!form || !input || !list) return;

  const show = (items: HTMLElement[]) => list.replaceChildren(...items);
  const note = (text: string) => {
    const li = document.createElement("li");
    li.textContent = text;
    li.style.padding = "0.5rem 0.75rem";
    li.style.opacity = "0.75";
    show([li]);
  };

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (q.length < 3) return note("Type at least 3 characters.");
    note("Searching…");
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
      const body = (await res.json()) as {
        results?: SearchResult[];
        error?: string;
      };
      if (!res.ok || !body.results) return note(body.error ?? "Search failed.");
      if (body.results.length === 0)
        return note("No matches in Newfoundland & Labrador.");
      show([
        ...body.results.map((r) => {
          const li = document.createElement("li");
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = r.label;
          btn.addEventListener("click", () => {
            show([]);
            input.value = r.label;
            input.blur();
            onPick(r);
          });
          li.appendChild(btn);
          return li;
        }),
        credit(),
      ]);
    } catch {
      note("Search is unavailable right now.");
    }
  });
  input.addEventListener("input", () => {
    if (!input.value) show([]);
  });
}
