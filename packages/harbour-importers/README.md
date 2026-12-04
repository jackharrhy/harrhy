# `@harrhy/harbour-importers`

Pure, database-free job, event, news, and TechNL feed importers extracted from `siliconharbour.dev` for `workerd` and Node.

## Entry points

- `src/index.ts` — combined exports for jobs, events, news, TechNL RSS, and `withImporterFetch`.
- `src/jobs/index.ts` — 17 ATS importers + 20 Newfoundland & Labrador custom career-page scrapers + `getImporter` / `getAllImporterMeta`.
- `src/events/index.ts` — Luma (calendar & user), Eventbrite, Bevy, Meetup, TechNL, and NetBenefit event importers.
- `src/news/index.ts` — RSS/Atom and custom news importers.
- `src/technl/jobs.ts` — TechNL WP Job Manager RSS parser and duplicate-matching helpers.
- `src/fetch.ts` — SSRF-guarded Web `fetch` with injectable `withImporterFetch` for tests and custom egress.

## Check

```sh
pnpm --filter @harrhy/harbour-importers run check
```
