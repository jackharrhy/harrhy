const ENTITY_KIND_PLACEHOLDERS: Record<
  string,
  { name: string; slug: string; website: string; descLabel: string }
> = {
  company: {
    name: "CoLab Software",
    slug: "colab",
    website: "https://colabsoftware.com",
    descLabel: "Description",
  },
  person: {
    name: "Jane Doe",
    slug: "jane-doe",
    website: "https://janedoe.dev",
    descLabel: "Bio",
  },
  technology: {
    name: "TypeScript",
    slug: "typescript",
    website: "https://www.typescriptlang.org",
    descLabel: "Description",
  },
  project: {
    name: "Silicon Harbour",
    slug: "silicon-harbour",
    website: "https://siliconharbour.dev",
    descLabel: "Description",
  },
  product: {
    name: "Spellbook",
    slug: "spellbook",
    website: "https://spellbook.legal",
    descLabel: "Description",
  },
  group: {
    name: "CTSNL",
    slug: "ctsnl",
    website: "https://ctsnl.ca",
    descLabel: "About",
  },
  education: {
    name: "Memorial University",
    slug: "mun",
    website: "https://mun.ca",
    descLabel: "About",
  },
};

function syncEntityKindForm(form: HTMLFormElement, kind: string): void {
  const sections = form.querySelectorAll<HTMLElement>("[data-show-for-kinds]");
  for (const section of sections) {
    const allowed = (section.dataset.showForKinds || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    section.style.display = allowed.includes(kind) ? "" : "none";
  }
  const ph = ENTITY_KIND_PLACEHOLDERS[kind] ?? ENTITY_KIND_PLACEHOLDERS.company;
  if (ph) {
    const nameInput = form.querySelector<HTMLInputElement>("#e-name");
    const slugInput = form.querySelector<HTMLInputElement>("#e-slug");
    const webInput = form.querySelector<HTMLInputElement>("#e-website");
    const descLabel = form.querySelector<HTMLLabelElement>(
      'label[for="e-desc"]',
    );
    if (nameInput) nameInput.placeholder = ph.name;
    if (slugInput) slugInput.placeholder = ph.slug;
    if (webInput) webInput.placeholder = ph.website;
    if (descLabel) descLabel.textContent = ph.descLabel;
  }
}

export function bindEntityKindForms(): void {
  document.addEventListener("change", (event) => {
    const target = event.target;
    if (
      target instanceof HTMLSelectElement &&
      target.hasAttribute("data-entity-kind-select") &&
      target.form
    ) {
      syncEntityKindForm(target.form, target.value);
    }
  });
}
