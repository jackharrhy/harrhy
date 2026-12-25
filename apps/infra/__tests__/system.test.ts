import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSystemSnapshot, type SystemEventRow } from "../src/system.ts";

const row = (r: Partial<SystemEventRow>): SystemEventRow => ({
  service: "hub",
  peer_service: null,
  operation: null,
  outcome: "ok",
  duration_ms: 10,
  ts: 1,
  ...r,
});

test("the system view attributes events to model nodes", () => {
  const snap = buildSystemSnapshot(
    [
      row({ operation: "GET /" }),
      row({ operation: "orb.power.tick" }),
      row({ operation: "orb.power.poll", peer_service: "ext:nlpower" }),
      row({ operation: "orb.fire.feeds", outcome: "error" }),
      row({ operation: "orb.plugin.ref.listBoards" }),
      row({ peer_service: "do:SiteOrbObject" }),
      row({ peer_service: "r2:site_media" }),
      row({ peer_service: "made-up" }),
    ],
    0,
  );
  const node = (id: string) => snap.nodes.find((n) => n.id === id)!;
  assert.equal(node("edge").requests, 1);
  assert.equal(node("hub").requests, 1);
  assert.equal(node("do:PowerOrbObject").requests, 1);
  assert.equal(node("do:RefBoardOrbObject").requests, 1);
  assert.equal(node("do:PowerOrbObject").errors, 0);
  assert.equal(node("ext:nlpower").requests, 1);
  assert.equal(node("do:FireOrbObject").errors, 1);
  assert.equal(node("do:SiteOrbObject").requests, 1);
  assert.equal(node("r2:site_media").requests, 1);
  assert.equal(node("do:WeatherOrbObject").requests, 0);
  const edge = snap.edges.find(
    (e) => e.from === "do:PowerOrbObject" && e.to === "ext:nlpower",
  );
  assert.equal(edge?.requests, 1);
});
