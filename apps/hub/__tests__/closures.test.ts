import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { createClosuresStore } from "../src/orbs/closures/store.ts";
import {
  isStormNotice,
  parseFeed,
  parseSchoolStatus,
  plainText,
} from "../src/orbs/closures/client.ts";
import { renderEventsIcs } from "../src/api/nl-events.ts";
import { parseFerries } from "../src/orbs/ferries/client.ts";
import { ferryLevel } from "../src/shared/map-legends.ts";
import { setup } from "./plow-fixture.ts";
import {
  closuresUpstream,
  NOW,
  rss,
  schoolRow,
  schoolsPage,
} from "./plow-closures-fixture.ts";

async function closuresStore() {
  const up = closuresUpstream();
  let now = NOW;
  const store = await createClosuresStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { fetchFn: up.fetchFn, now: () => now },
  );
  return { store, up, setNow: (t: number) => (now = t) };
}

const checked = { schools: NOW, notices: NOW };

test("NL Schools rows become name, town, status and region", () => {
  assert.deepEqual(
    parseSchoolStatus(
      schoolsPage(
        schoolRow(
          "Holy Heart of Mary High",
          "St. John's",
          "DELAYED OPENING",
          "Opening at 10:30 a.m.",
        ),
      ),
    ),
    [
      {
        name: "Holy Heart of Mary High",
        town: "St. John's",
        status: "Delayed opening",
        notes: "Opening at 10:30 a.m.",
        region: "Avalon",
      },
    ],
  );
  assert.deepEqual(parseSchoolStatus(schoolsPage()), []);
});

test("feed items keep title, link and date; storm words pick out the notices", () => {
  const items = parseFeed(
    rss({
      title: "Road Closure &#8211; Buckingham Dr",
      link: "https://paradise.ca/a",
      at: NOW,
    }),
  );
  assert.deepEqual(items, [
    {
      title: "Road Closure \u2013 Buckingham Dr",
      url: "https://paradise.ca/a",
      publishedAt: NOW,
    },
  ]);
  assert.deepEqual(
    parseFeed("<rss><item><title>No link</title></item></rss>"),
    [],
  );
  for (const t of [
    "Winter Storm Closures & Cancellations",
    "PUBLIC ADVISORY – DELAYED OPENING OF TOWN FACILITIES",
    "Warming Centres Open to Public",
    "URGENT PUBLIC ADVISORY – PRECAUTIONARY BOIL WATER ORDER",
  ])
    assert.ok(isStormNotice(t), t);
  for (const t of [
    "Budget 2027 at a Glance",
    "Have a warm and Safe Holiday Season",
    "Deputy provost appointed",
  ])
    assert.ok(!isStormNotice(t), t);
  assert.equal(plainText("<![CDATA[a &amp; b]]>"), "a & b");
  assert.doesNotThrow(() => plainText("Bad &#99999999; &#x110000; ok"));
  assert.ok(plainText("Rocket &#x1F680;").includes("🚀"));
});

test("renderEventsIcs strips CRLF from URL and line values to prevent iCalendar injection", () => {
  const ics = renderEventsIcs([
    {
      id: "ev-1\r\nINJECTED:bad",
      title: "Meetup",
      start: "2026-12-30T18:00:00Z",
      end: null,
      location: "St. John's",
      description: "Line 1\r\nLine 2",
      url: "https://example.com/e\r\nSUMMARY:HACKED\nX-EVIL:1",
      source: "siliconharbour",
      category: "tech",
      lat: 47.5615,
      lon: -52.7126,
    },
  ]);
  assert.ok(!ics.includes("\r\nSUMMARY:HACKED"));
  assert.ok(!ics.includes("\r\nX-EVIL:1"));
  assert.ok(!ics.includes("\r\nINJECTED:bad"));
  assert.ok(
    ics.includes("URL:https://example.com/eSUMMARY:HACKEDX-EVIL:1\r\n"),
  );
});

test("511 ferries become points with a status level", () => {
  const [f] = parseFerries([
    {
      Id: "601",
      PortName: "Portugal Cove",
      ServiceName: "Bell Island - Portugal Cove",
      Status: "In Service Off Schedule",
      Details: "On load and go as traffic warrants.",
      Latitude: 47.6268,
      Longitude: -52.8949,
      LastUpdated: 1798041000,
      ScheduleUrl: "javascript:alert(1)",
      ServiceUrl: "https://www.gov.nl.ca/ti/ferryservices/",
    },
    { Id: "x", Latitude: "nope" },
  ]);
  assert.equal(f!.properties.level, "off");
  assert.equal(f!.properties.updated_at, 1798041000000);
  assert.equal(
    f!.properties.schedule_url,
    "https://www.gov.nl.ca/ti/ferryservices/",
  );
  assert.equal(ferryLevel("In Service, On Schedule – Service Alert"), "alert");
  assert.equal(ferryLevel("In Service On Schedule"), "on");
  assert.equal(ferryLevel("No Information Available"), "unknown");
});

test("school closures open, change status, and end", async () => {
  const { store, up, setNow } = await closuresStore();
  assert.deepEqual(await store.pollSchools(), {
    listed: 2,
    opened: 2,
    ended: 0,
  });
  assert.deepEqual(await store.pollSchools(), {
    listed: 2,
    opened: 0,
    ended: 0,
  });
  up.state.schools = schoolsPage(
    schoolRow("Holy Heart of Mary High", "St. John's", "EARLY DISMISSAL"),
  );
  setNow(NOW + 3_600_000);
  assert.deepEqual(await store.pollSchools(), {
    listed: 1,
    opened: 1,
    ended: 2,
  });
  const now = store.snapshot(checked).schools.list;
  assert.deepEqual(
    now.map((s) => s.status),
    ["Early dismissal"],
  );
  const past = store.schoolHistory(30);
  assert.equal(past.length, 3);
  assert.deepEqual(
    past
      .filter((s) => s.name === "Holy Heart of Mary High")
      .map((s) => [s.status, s.ended_at]),
    [
      ["Early dismissal", null],
      ["Closed", NOW + 3_600_000],
    ],
  );
});

test("a page without the status table changes nothing", async () => {
  const { store, up } = await closuresStore();
  await store.pollSchools();
  up.state.schools = "<html>Maintenance</html>";
  await assert.rejects(store.pollSchools(), /no status table/);
  assert.equal(store.snapshot(checked).schools.list.length, 2);
});

test("storm notices are listed and kept; a failing feed doesn't stop the rest", async () => {
  const { store, up, setNow } = await closuresStore();
  up.state.failHost = "www.paradise.ca";
  const r = await store.pollNotices();
  assert.equal(r.added, 2);
  assert.deepEqual(r.failed, ["Town of Paradise"]);
  assert.equal((await store.pollNotices()).added, 0);
  const list = store.snapshot(checked).notices.list;
  assert.deepEqual(
    list.map((n) => [n.source, n.title]),
    [
      [
        "City of St. John's",
        "Weather-Related Impacts to City Facilities & Services",
      ],
    ],
  );
  setNow(NOW + 4 * 86_400_000);
  assert.deepEqual(store.snapshot(checked).notices.list, []);
});

test("GET /api/closures, school history and ferries", async () => {
  const { fetch } = await setup();
  const closures = (await (await fetch("/api/closures")).json()) as {
    schools: { credit: string; list: unknown[] };
    notices: { list: unknown[] };
  };
  assert.equal(closures.schools.credit, "NL Schools");
  assert.equal(closures.schools.list.length, 2);
  assert.equal(closures.notices.list.length, 1);
  const history = (await (
    await fetch("/api/closures/schools?days=7")
  ).json()) as {
    schools: unknown[];
  };
  assert.equal(history.schools.length, 2);
  const ferries = (await (await fetch("/api/ferries")).json()) as {
    features: unknown[];
  };
  assert.equal(ferries.features.length, 1);
});

test("the storm headline names local warnings, power and weather closures only", async () => {
  const { stormHeadline } = await import("../src/client/plow/storm-text.ts");
  assert.deepEqual(
    stormHeadline({
      alerts: [
        {
          type: "warning",
          name: "WIND WARNING",
          area: "St. John's and vicinity",
        },
        {
          type: "warning",
          name: "Wind warning",
          area: "Avalon Peninsula North",
        },
        {
          type: "warning",
          name: "Blizzard warning",
          area: "Upper Lake Melville",
        },
        {
          type: "statement",
          name: "Special weather statement",
          area: "St. John's and vicinity",
        },
      ],
      customersOut: 1599,
      schools: [
        { status: "Closed" },
        { status: "Closed" },
        { status: "Delayed opening" },
        { status: "Closed for holiday" },
      ],
    }),
    [
      "Wind warning",
      "1,599 without power",
      "2 schools closed",
      "1 delayed or dismissed early",
    ],
  );
  assert.deepEqual(
    stormHeadline({
      alerts: [],
      customersOut: 0,
      schools: [{ status: "Closed for holiday" }],
    }),
    [],
  );
});

test("old feed posts are skipped and known ones are left alone", async () => {
  const { store, up } = await closuresStore();
  up.state.feeds["www.paradise.ca"] = rss(
    {
      title: "Snow clearing update",
      link: "https://paradise.ca/new",
      at: NOW - 86_400_000,
    },
    {
      title: "Snow clearing 2019",
      link: "https://paradise.ca/old",
      at: NOW - 60 * 86_400_000,
    },
  );
  assert.equal((await store.pollNotices()).added, 3);
  up.state.feeds["www.paradise.ca"] = rss({
    title: "Renamed",
    link: "https://paradise.ca/new",
    at: NOW,
  });
  await store.pollNotices();
  assert.ok(
    store
      .snapshot(checked)
      .notices.list.some((n) => n.title === "Snow clearing update"),
  );
});
