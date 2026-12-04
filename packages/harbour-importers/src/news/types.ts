export const newsSourceTypes = ["rss", "custom"] as const;
export type NewsSourceType = (typeof newsSourceTypes)[number];

export const sourceTypeLabels: Record<NewsSourceType, string> = {
  rss: "RSS",
  custom: "Custom",
};

export interface FetchedNewsItem {
  sourceItemId: string;
  title: string;
  url: string;
  excerpt?: string;
  publishedAt?: Date;
}

export interface NewsSyncResult {
  success: boolean;
  error?: string;
  added: number;
  updated: number;
  filtered: number;
  totalPublished: number;
}

export const excerptModes = ["description", "content", "none"] as const;
export type ExcerptMode = (typeof excerptModes)[number];

export const excerptModeLabels: Record<ExcerptMode, string> = {
  description: "Use description",
  content: "Use content:encoded",
  none: "No excerpt",
};

export interface NewsImportSourceConfig {
  id: number;
  name: string;
  sourceType: NewsSourceType;
  sourceUrl: string;
  sourceIdentifier?: string | null;
  keywords?: string[] | null;
  excerptMode?: ExcerptMode;
}

export interface NewsImporter {
  sourceType: NewsSourceType;
  meta: {
    name: string;
    description: string;
  };
  fetchItems(config: NewsImportSourceConfig): Promise<FetchedNewsItem[]>;
}
