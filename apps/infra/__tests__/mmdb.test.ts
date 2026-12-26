import assert from "node:assert/strict";
import { test } from "node:test";
import { toCountryCity, toPlace } from "../src/geo.ts";
import { decodeValue, ipBits } from "../src/mmdb.ts";

test("parses IPv4, IPv6, bracketed IPv6 and v4-mapped addresses to bits", () => {
  assert.deepEqual(ipBits("128.0.0.1")?.slice(0, 8), [1, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(ipBits(" 10.0.0.1 ")?.length, 32);
  assert.equal(ipBits("2001:db8::1")?.length, 128);
  assert.deepEqual(ipBits("[2001:db8::1]"), ipBits("2001:db8::1"));
  assert.equal(
    ipBits("::ffff:1.2.3.4")?.length,
    32,
    "IPv4-mapped IPv6 unwraps to 32-bit IPv4 for ::/96 and v4 MMDB trees",
  );
  assert.deepEqual(ipBits("::ffff:1.2.3.4"), ipBits("1.2.3.4"));
  assert.deepEqual(
    ipBits("::ffff:1.2.3.4")?.slice(-8),
    [0, 0, 0, 0, 0, 1, 0, 0],
  );
  for (const bad of [
    "nope",
    "1.2.3",
    "256.1.1.1",
    "::ffff:0.256.1.1",
    "1::2::3",
    "fe80::1::",
  ]) {
    assert.equal(ipBits(bad), null, bad);
  }
});

test("decodes maps, strings, doubles, uints and pointers", async () => {
  const enc = new TextEncoder();
  const f64 = new Uint8Array(8);
  new DataView(f64.buffer).setFloat64(0, 47.56);
  const all = new Uint8Array([
    0xe3, // map, 3 pairs
    0x43,
    ...enc.encode("lat"),
    0x68,
    ...f64, // "lat": 47.56
    0x42,
    ...enc.encode("hi"),
    0xa2,
    0x01,
    0x2c, // "hi": uint16 300
    0x20,
    0x01,
    0x41,
    ...enc.encode("x"), // key: pointer to "lat"; value "x"
  ]);
  const bytes = async (o: number, n: number) => all.subarray(o, o + n);
  const [value, end] = await decodeValue(bytes, 0, 0);
  assert.deepEqual(value, { lat: "x", hi: 300 });
  assert.equal(end, all.length);
});

test("a DB-IP record becomes a place; country-only records still resolve for Firewall Tally", () => {
  assert.deepEqual(
    toPlace({
      city: { names: { en: "St. John's" } },
      country: { iso_code: "CA" },
      location: { latitude: 47.56, longitude: -52.71 },
    }),
    { country: "CA", city: "St. John's", lat: 47.56, lng: -52.71 },
  );
  assert.equal(toPlace({ country: { iso_code: "CA" } }), null);
  assert.equal(toPlace(null), null);

  assert.deepEqual(toCountryCity({ country: { iso_code: "NL" } }), {
    country: "NL",
    city: "",
  });
  assert.deepEqual(toCountryCity({ registered_country: { iso_code: "DE" } }), {
    country: "DE",
    city: "",
  });
  assert.equal(toCountryCity({}), null);
  assert.equal(toCountryCity(null), null);
});
