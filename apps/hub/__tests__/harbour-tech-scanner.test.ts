import assert from "node:assert/strict";
import test from "node:test";
import {
  formatTechEvidenceTooltip,
  isTechEvidenceStale,
  TWO_YEARS_MS,
} from "../src/shared/harbour-tech-icons.ts";
import {
  buildJobTechEvidenceJson,
  scanJobForTechnologies,
  shouldUpdateTechEvidence,
  type ScannableTechnology,
} from "../src/orbs/harbour/tech-scanner.ts";

const SAMPLE_TECHS: ScannableTechnology[] = [
  { entity_id: "t-ts", entity_slug: "typescript", entity_name: "TypeScript" },
  { entity_id: "t-react", entity_slug: "react", entity_name: "React" },
  {
    entity_id: "t-rn",
    entity_slug: "react-native",
    entity_name: "React Native",
  },
  { entity_id: "t-go", entity_slug: "go", entity_name: "Go" },
  { entity_id: "t-rust", entity_slug: "rust", entity_name: "Rust" },
  { entity_id: "t-c", entity_slug: "c-lang", entity_name: "C" },
  { entity_id: "t-cpp", entity_slug: "cpp", entity_name: "C++" },
  { entity_id: "t-pw", entity_slug: "playwright", entity_name: "Playwright" },
  {
    entity_id: "t-gha",
    entity_slug: "github-actions",
    entity_name: "GitHub Actions",
  },
];

test("scanJobForTechnologies matches real stack without false positives on ambiguous English words", () => {
  const proseOnly = scanJobForTechnologies(
    {
      job_title: "Enterprise Customer Success Manager",
      job_description:
        "You will go to the front desk, partner with C-suite and C-level executives after our Series C, coordinate with C-CORE stakeholders, and avoid rusty filing cabinets.",
    },
    SAMPLE_TECHS,
  );
  assert.deepEqual(proseOnly, []);

  const realJob = scanJobForTechnologies(
    {
      job_title: "Senior Full-Stack Engineer",
      job_description:
        "Build web apps with TypeScript, React, and Playwright. CI runs on GitHub Actions. Experience with Go or C/C++ is a plus.",
    },
    SAMPLE_TECHS,
  );
  const slugs = realJob.map((m) => m.technologySlug).toSorted();
  assert.deepEqual(slugs, [
    "c-lang",
    "cpp",
    "github-actions",
    "go",
    "playwright",
    "react",
    "typescript",
  ]);
});

test("shouldUpdateTechEvidence upgrades older/stale links and never downgrades newer evidence", () => {
  const oldTs = Date.UTC(2020, 0, 1);
  const newTs = Date.UTC(2026, 3, 1);

  assert.equal(shouldUpdateTechEvidence(undefined, newTs), true);
  assert.equal(
    shouldUpdateTechEvidence(
      {
        entity_id: "co-1",
        related_entity_id: "t-react",
        verified_at: oldTs,
        evidence_json: null,
      },
      newTs,
    ),
    true,
  );
  assert.equal(
    shouldUpdateTechEvidence(
      {
        entity_id: "co-1",
        related_entity_id: "t-react",
        verified_at: newTs,
        evidence_json: buildJobTechEvidenceJson({
          job_id: "j-1",
          entity_id: "co-1",
          job_title: "Senior Engineer",
          posted_at: newTs,
        }),
      },
      oldTs,
    ),
    false,
  );
});

test("isTechEvidenceStale flags >2y entries and formatTechEvidenceTooltip formats job provenance", () => {
  const now = Date.UTC(2026, 11, 24);
  const threeYearsAgo = now - TWO_YEARS_MS - 365 * 24 * 60 * 60 * 1000;
  const twoMonthsAgo = now - 62 * 24 * 60 * 60 * 1000;

  assert.equal(isTechEvidenceStale(threeYearsAgo, now), true);
  assert.equal(isTechEvidenceStale(twoMonthsAgo, now), false);

  const tip = formatTechEvidenceTooltip(
    twoMonthsAgo,
    {
      sourceType: "job_posting",
      sourceLabel: "Job Postings",
      jobTitle: "Staff Backend Engineer",
    },
    now,
  );
  assert.match(tip, /Seen in job: "Staff Backend Engineer"/);
  assert.match(tip, /Last seen 2 months ago/);
});
