interface EntityKindMeta {
  name: string;
  slug: string;
  website: string;
  descLabel: string;
}

const DEFAULT_ENTITY_KIND_META: EntityKindMeta = {
  name: "CoLab Software",
  slug: "colab",
  website: "https://colabsoftware.com",
  descLabel: "Description",
};

const ENTITY_KIND_PLACEHOLDERS: Readonly<Record<string, EntityKindMeta>> = {
  company: DEFAULT_ENTITY_KIND_META,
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

export function getEntityKindMeta(kind: string): EntityKindMeta {
  return ENTITY_KIND_PLACEHOLDERS[kind] ?? DEFAULT_ENTITY_KIND_META;
}
