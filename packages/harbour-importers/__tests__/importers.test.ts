import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PublicFetchError,
  assertPublicUrl,
  fetchTechNLJobs,
  findExistingTechNLJob,
  getAllImporterMeta,
  getAvailableEventSourceTypes,
  getEventImporter,
  getImporter,
  getNewsImporter,
  htmlToText,
  jobSourceTypes,
  normalizeJobTitle,
  parseTechNLFeed,
  publicFetch,
  withImporterFetch,
} from "../src/index.ts";
import { mapLumaEvents, parseLumaPage } from "../src/events/luma-events.ts";
import { selectCandidateCbsUrls } from "../src/jobs/custom/canadian-blood-services.ts";
import { parseRssItems } from "../src/news/rss.ts";

test("assertPublicUrl rejects loopback, private IPs, and non-http protocols", () => {
  assert.equal(
    assertPublicUrl("https://siliconharbour.dev/jobs").hostname,
    "siliconharbour.dev",
  );
  for (const blocked of [
    "http://localhost:8080/x",
    "http://sub.localhost/x",
    "http://127.0.0.1/x",
    "http://0.0.0.1/x",
    "http://10.0.0.5/x",
    "http://100.64.0.1/x",
    "http://172.16.0.1/x",
    "http://192.168.1.1/x",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/x",
    "http://[::]/x",
    "http://[fc00::1]/x",
    "http://[fe80::1]/x",
    "http://[64:ff9b::127.0.0.1]/x",
    "http://[::ffff:127.0.0.1]/x",
    "http://[::ffff:7f00:1]/x",
    "http://[::ffff:a9fe:a9fe]/x",
    "http://[::ffff:6440:1]/x",
    "http://[::ffff:a00:1]/x",
    "http://[::ffff:c0a8:101]/x",
    "file:///etc/passwd",
  ]) {
    assert.throws(() => assertPublicUrl(blocked), PublicFetchError, blocked);
  }
});

test("publicFetch blocks redirects to private hosts and supports withImporterFetch", async () => {
  await withImporterFetch(
    async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "http://127.0.0.1:8080/internal" },
      }),
    async () => {
      await assert.rejects(
        () => publicFetch("https://example.com/start"),
        PublicFetchError,
      );
    },
  );
});

test("job importer registry exposes all 18 source types with metadata", () => {
  const allMeta = getAllImporterMeta();
  assert.equal(allMeta.length, jobSourceTypes.length);
  for (const type of jobSourceTypes) {
    const importer = getImporter(type);
    assert.equal(importer.sourceType, type);
    assert.ok(importer.meta.name.length > 0);
  }
});

test("greenhouse importer fetches and normalizes jobs via withImporterFetch", async () => {
  const greenhouse = getImporter("greenhouse");
  const jobs = await withImporterFetch(
    async (input) => {
      const url = String(input);
      assert.match(
        url,
        /boards-api\.greenhouse\.io\/v1\/boards\/colabsoftware\/jobs/,
      );
      return Response.json({
        jobs: [
          {
            id: 42,
            title: "Senior Full-Stack Engineer",
            absolute_url: "https://boards.greenhouse.io/colabsoftware/jobs/42",
            location: { name: "St. John's, NL (Hybrid)" },
            departments: [{ name: "Engineering" }],
            content: "<p>Build <strong>great</strong> tools.</p>",
            updated_at: "2026-12-01T12:00:00Z",
          },
        ],
      });
    },
    () =>
      greenhouse.fetchJobs({
        id: 1,
        companyId: 10,
        sourceType: "greenhouse",
        sourceIdentifier: "colabsoftware",
      }),
  );

  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.externalId, "42");
  assert.equal(jobs[0]?.title, "Senior Full-Stack Engineer");
  assert.equal(jobs[0]?.department, "Engineering");
  assert.match(jobs[0]?.descriptionText ?? "", /Build great tools\./);
});

test("TechNL RSS parser extracts metadata and matches existing jobs by URL or normalized title", async () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:job_listing="https://technl.ca">
  <channel>
    <item>
      <title>Senior Software Developer &amp; Architect</title>
      <link>https://technl.ca/job/senior-dev/</link>
      <pubDate>Thu, 03 Dec 2026 14:00:00 +0000</pubDate>
      <job_listing:company>CoLab Software</job_listing:company>
      <job_listing:location>St. John&#039;s, NL</job_listing:location>
      <job_listing:job_type>Full Time</job_listing:job_type>
      <job_listing:salary>$120k - $150k</job_listing:salary>
      <content:encoded><![CDATA[<p>Work on CAD review.</p>]]></content:encoded>
    </item>
  </channel>
</rss>`;

  const parsed = parseTechNLFeed(sampleXml);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.title, "Senior Software Developer & Architect");
  assert.equal(parsed[0]?.company, "CoLab Software");
  assert.equal(parsed[0]?.location, "St. John's, NL");
  assert.equal(parsed[0]?.jobType, "Full Time");
  assert.equal(parsed[0]?.salary, "$120k - $150k");
  assert.equal(parsed[0]?.descriptionText, "Work on CAD review.");

  const fetched = await withImporterFetch(
    async () =>
      new Response(sampleXml, {
        status: 200,
        headers: { "content-type": "application/rss+xml" },
      }),
    () => fetchTechNLJobs(),
  );
  assert.equal(fetched.length, 1);

  assert.equal(
    normalizeJobTitle("Senior Software Developer & Architect"),
    "senior software developer and architect",
  );
  const titleMatch = findExistingTechNLJob(parsed[0]!, 7, [
    {
      id: 99,
      title: "Senior Software Developer and Architect",
      url: "https://boards.greenhouse.io/colabsoftware/jobs/99",
      status: "active",
      companyId: 7,
    },
  ]);
  assert.equal(titleMatch.confidence, "company_title");
  assert.equal(titleMatch.job?.id, 99);
});

test("event and news registries expose importers and Luma formats America/St_Johns dates", async () => {
  assert.ok(getAvailableEventSourceTypes().includes("luma-calendar"));
  assert.equal(getEventImporter("luma-calendar").sourceType, "luma-calendar");
  assert.equal(getNewsImporter("rss").sourceType, "rss");

  const nextHtml = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      props: {
        pageProps: {
          initialData: {
            kind: "calendar",
            data: { calendar: { api_id: "cal-123" } },
          },
        },
      },
    },
  )}</script>`;
  assert.equal(parseLumaPage(nextHtml)?.data?.calendar?.api_id, "cal-123");

  const mapped = await mapLumaEvents(
    [
      {
        event: {
          api_id: "evt-1",
          name: "CTS-NL Thursday Meetup",
          start_at: "2026-12-10T22:30:00Z",
          end_at: "2026-12-11T00:30:00Z",
          timezone: "America/St_Johns",
          url: "cts-nl-thursday",
          geo_address_info: { full_address: "St. John's, NL" },
        },
        calendar: { name: "CTS-NL" },
      },
    ],
    {
      organizer: "CTS-NL",
      sourceType: "luma-calendar",
      sourceIdentifier: "cts-nl",
      sourceUrl: "https://luma.com/cts-nl",
    },
    async () => "",
    false,
  );
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0]?.startDate, "2026-12-10");
  assert.equal(mapped[0]?.startTime, "19:00");
  assert.equal(mapped[0]?.endTime, "21:00");
  assert.equal(htmlToText("<p>Hello&nbsp;<strong>NL</strong></p>"), "Hello NL");
});

test("htmlToText preserves decoded angle-bracket text and handles invalid numeric entities", () => {
  assert.equal(
    htmlToText("<p>Use Array&lt;string&gt; and Map&lt;K, V&gt;</p>"),
    "Use Array<string> and Map<K, V>",
  );
  assert.doesNotThrow(() =>
    htmlToText("<p>Bad entity &#99999999; and &#x110000; ok</p>"),
  );
  assert.match(
    htmlToText("<ul><li>First</li><li>Second</li></ul>"),
    /- First\n- Second/,
  );
});

test("parseRssItems decodes XML-escaped HTML in description and non-BMP entities", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><item>
  <title>Launch &#x1F680; &amp; Update &#99999999;</title>
  <link>https://example.com/post?a=1&amp;b=2</link>
  <description>&lt;p&gt;Hello &lt;strong&gt;world&lt;/strong&gt; &amp;amp; friends&lt;/p&gt;</description>
</item></channel></rss>`;
  const items = parseRssItems(xml, "description");
  assert.equal(items.length, 1);
  assert.ok(items[0]?.title.includes("🚀"));
  assert.equal(items[0]?.url, "https://example.com/post?a=1&b=2");
  assert.equal(items[0]?.excerpt, "Hello world & friends");
});

test("selectCandidateCbsUrls prioritizes NL, skips other provinces, and caps detail fetches", () => {
  const urls = [
    ...Array.from(
      { length: 60 },
      (_, i) =>
        `https://careers.blood.ca/job/Ottawa-Nurse-ON-K1B-4S5/${1000 + i}/`,
    ),
    "https://careers.blood.ca/job/St-Johns-Analyst-NL-A1B-1C2/2001/",
    ...Array.from(
      { length: 50 },
      (_, i) =>
        `https://careers.blood.ca/job/Remote-Developer-Canada/${3000 + i}/`,
    ),
  ];
  const selected = selectCandidateCbsUrls(urls, 40);
  assert.equal(selected.length, 40);
  assert.equal(
    selected[0],
    "https://careers.blood.ca/job/St-Johns-Analyst-NL-A1B-1C2/2001/",
  );
  assert.ok(selected.every((u) => !u.includes("-ON-")));
});
