import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { fromUrl, writeArrayBuffer } from "geotiff";
import proj4 from "proj4";

export async function download(url: string) {
  const reply = await fetch(url, {
    signal: AbortSignal.timeout(90000),
    headers: {
      "User-Agent": "Harrhy Atlas/1.0 (local World editor; harrhy.xyz)",
    },
  });
  if (!reply.ok) throw Error(reply.status + " from " + new URL(url).host);
  return Buffer.from(await reply.arrayBuffer());
}

export function area(lat: number, lon: number, size: number) {
  if (
    !Number.isInteger(size) ||
    size < 16 ||
    size % 4 ||
    !(lat >= -80 && lat <= 84 && Math.abs(lon) <= 180)
  )
    throw Error(
      "Use a UTM centre and a width divisible by 4 metres, at least 16.",
    );
  const zone = Math.min(60, 1 + Math.floor((lon + 180) / 6)),
    epsg = (lat < 0 ? 32700 : 32600) + zone;
  const crs =
    "+proj=utm +zone=" +
    zone +
    (lat < 0 ? " +south" : "") +
    " +datum=WGS84 +units=m";
  const utm = proj4("EPSG:4326", crs);
  const [x, y] = utm.forward([lon, lat]);
  const pixels = Math.min(1024, size),
    cell = size / pixels,
    left = x - size / 2,
    top = y + size / 2;
  const corners = [0, size].flatMap((i) =>
    [0, size].map((j) => utm.inverse([left + i, top - j])),
  );
  const xs = corners.map((p) => p[0]),
    ys = corners.map((p) => p[1]);
  const bbox = [
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
  ];
  if (bbox[2] - bbox[0] > 180)
    throw Error("Select one side of the antimeridian");
  return { lat, lon, size, pixels, cell, left, top, crs, epsg, bbox };
}
type Area = ReturnType<typeof area>;

async function streets(dir: string, { bbox: [w, s, e, n] }: Area) {
  const tags = [
    "node[natural=tree]",
    "node[highway=crossing]",
    "way[highway]",
    ...[
      "[building]",
      '["building:part"]',
      "[amenity=parking]",
      "[landuse=forest]",
      '[natural~"^(wood|water)$"]',
    ].flatMap((tag) => ["way" + tag, "rel[type=multipolygon]" + tag]),
  ];
  const query =
    "[out:xml][timeout:55];(" +
    tags.map((q) => q + "(" + [s, w, n, e].join(",") + ");").join("") +
    ");(._;>;);out body;";
  const xml = await download(
    "https://overpass-api.de/api/interpreter?" +
      new URLSearchParams({ data: query }),
  );
  if (!xml.includes("</osm>") || xml.includes("<remark"))
    throw Error("Incomplete Overpass result");
  await writeFile(resolve(dir, "map.osm"), xml);
}

async function infill(dir: string, { bbox: [w, s, e, n] }: Area) {
  const base = "https://stac.overturemaps.org/";
  const release = JSON.parse(
    String(await download(base + "catalog.json")),
  ).latest;
  if (!/^\d{4}-\d\d-\d\d\.\d+$/.test(release))
    throw Error("Unknown Overture release");
  const index = resolve(dir, "collections.parquet");
  await writeFile(
    index,
    await download(base + release + "/collections.parquet"),
  );
  const db = await DuckDBInstance.create(":memory:", {
    extension_directory: resolve("target/atlas-extensions"),
    threads: "3",
  });
  const sql = await db.connect();
  const quote = (s: string) => "'" + s.replaceAll("'", "''") + "'";
  try {
    const intersects =
      "bbox.xmin < " +
      e +
      " AND bbox.xmax > " +
      w +
      " AND bbox.ymin < " +
      n +
      " AND bbox.ymax > " +
      s;
    const rows = await sql.runAndReadAll(
      "select assets.aws.href as url from read_parquet(" +
        quote(index) +
        ") where collection='building' and " +
        intersects,
    );
    const files = rows.getRowObjects().map((row) => {
      const url = String(row.url);
      if (
        !url.startsWith(
          "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/release/" +
            release +
            "/theme=buildings/type=building/",
        ) ||
        !url.endsWith(".parquet")
      )
        throw Error("Unexpected building shard");
      return quote(url);
    });
    if (!files.length) throw Error("No Overture building coverage");
    await sql.run(
      "INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET enable_object_cache=true;",
    );
    const data = await sql.runAndReadAll(
      "select id, ST_AsGeoJSON(geometry) as geom, to_json(sources) as src, height from read_parquet([" +
        files.join(",") +
        "]) where " +
        intersects,
    );
    const features = data.getRowObjects().map((r) => ({
      type: "Feature",
      id: r.id,
      geometry: JSON.parse(String(r.geom)),
      properties: { sources: JSON.parse(String(r.src)), height: r.height },
    }));
    await writeFile(
      resolve(dir, "buildings.geojson"),
      JSON.stringify({ type: "FeatureCollection", features }),
    );
    return release;
  } finally {
    sql.closeSync();
    db.closeSync();
  }
}

export function pixel(lat: number, lon: number, z: number) {
  const k = 128 * 2 ** z;
  return [
    k * (1 + lon / 180),
    k * (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI),
  ];
}

async function terrain(a: Area, kind: string) {
  const tile = await fromUrl(
    "https://canelevation-dem.s3.ca-central-1.amazonaws.com/hrdem-lidar/NRCAN-St_Johns_2020_2-1m-" +
      kind +
      ".tif",
  );
  try {
    const image = await tile.getImage();
    if (image.getGeoKeys()?.ProjectedCSTypeGeoKey !== 3979)
      throw Error("Unknown LiDAR projection");
    const convert = proj4(
      a.crs,
      "+proj=lcc +lat_0=49 +lon_0=-95 +lat_1=49 +lat_2=77 +x_0=0 +y_0=0 +ellps=GRS80 +units=m",
    );
    const [x, y] = image.getOrigin(),
      [dx, dy] = image.getResolution();
    const loc = (e: number, n: number) => {
      const [u, v] = convert.forward([e, n]);
      return [(u - x) / dx - 0.5, (v - y) / dy - 0.5];
    };
    const corners = [0, a.size].flatMap((i) =>
      [0, a.size].map((j) => loc(a.left + i, a.top - j)),
    );
    const left = Math.floor(Math.min(...corners.map((c) => c[0]))) - 1,
      top = Math.floor(Math.min(...corners.map((c) => c[1]))) - 1;
    const right = Math.ceil(Math.max(...corners.map((c) => c[0]))) + 2,
      bottom = Math.ceil(Math.max(...corners.map((c) => c[1]))) + 2;
    if (
      left < 0 ||
      top < 0 ||
      right > image.getWidth() ||
      bottom > image.getHeight()
    )
      throw Error("Outside LiDAR coverage");
    const [samples] = await image.readRasters({
      window: [left, top, right, bottom],
      samples: [0],
      interleave: false,
    });
    return sample(
      a,
      loc,
      (i, j) => samples[(j - top) * (right - left) + i - left],
    );
  } finally {
    await tile.close();
  }
}

function sample(
  a: Area,
  loc: (x: number, y: number) => number[],
  value: (i: number, j: number) => number,
) {
  const z = new Float32Array(a.pixels * a.pixels);
  for (let j = 0; j < a.pixels; j++)
    for (let i = 0; i < a.pixels; i++) {
      const [u, v] = loc(
        a.left + (i + 0.5) * a.cell,
        a.top - (j + 0.5) * a.cell,
      );
      const x = Math.floor(u),
        y = Math.floor(v),
        du = u - x,
        dv = v - y;
      const h =
        (1 - dv) * ((1 - du) * value(x, y) + du * value(x + 1, y)) +
        dv * ((1 - du) * value(x, y + 1) + du * value(x + 1, y + 1));
      if (!Number.isFinite(h) || h < -500 || h > 10000)
        throw Error("Missing elevation");
      z[j * a.pixels + i] = h;
    }
  return z;
}
async function coarse(a: Area) {
  const z = Math.max(
    1,
    Math.min(
      14,
      Math.floor(
        Math.log2((156543 * Math.cos((a.lat * Math.PI) / 180)) / a.cell),
      ),
    ),
  );
  const n = 2 ** z;
  const tiles = new Map<string, Uint8ClampedArray>();
  const convert = proj4(a.crs, "EPSG:4326");
  const loc = (x: number, y: number) => {
    const [lon, lat] = convert.forward([x, y]);
    return pixel(lat, lon, z).map((q) => q - 0.5);
  };
  const [x, y] = loc(a.left + a.size / 2, a.top - a.size / 2);
  const span = Math.ceil((a.size / a.cell) * 0.8) + 2;
  for (
    let i = Math.floor((x - span) / 256);
    i <= Math.floor((x + span) / 256);
    i++
  )
    for (
      let j = Math.floor((y - span) / 256);
      j <= Math.floor((y + span) / 256);
      j++
    ) {
      const image = await loadImage(
        await download(
          "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/" +
            z +
            "/" +
            ((i + n) % n) +
            "/" +
            j +
            ".png",
        ),
      );
      const ctx = createCanvas(256, 256).getContext("2d");
      ctx.drawImage(image, 0, 0);
      tiles.set(i + "," + j, ctx.getImageData(0, 0, 256, 256).data);
    }
  return sample(a, loc, (i, j) => {
    const bytes = tiles.get(Math.floor(i / 256) + "," + Math.floor(j / 256))!;
    const k = 4 * ((j & 255) * 256 + (i & 255));
    return bytes[k] * 256 + bytes[k + 1] + bytes[k + 2] / 256 - 32768;
  });
}
async function elevation(dir: string, a: Area) {
  let grids: Float32Array[] = [];
  if (
    a.lon > -53.2 &&
    a.lon < -52.5 &&
    a.lat > 47.25 &&
    a.lat < 47.9 &&
    a.cell === 1
  ) {
    try {
      grids = await Promise.all(["dtm", "dsm"].map((kind) => terrain(a, kind)));
    } catch (err) {
      console.warn("LiDAR unavailable", err);
    }
  }
  if (!grids.length) grids = [await coarse(a)];
  for (const [i, data] of grids.entries()) {
    const tiff = writeArrayBuffer(data, {
      width: a.pixels,
      height: a.pixels,
      ModelPixelScale: [a.cell, a.cell, 0],
      ModelTiepoint: [0, 0, 0, a.left, a.top, 0],
      GTModelTypeGeoKey: 1,
      GTRasterTypeGeoKey: 1,
      ProjectedCSTypeGeoKey: a.epsg,
    });
    await writeFile(resolve(dir, i ? "dsm.tif" : "dtm.tif"), Buffer.from(tiff));
  }
  return grids.length === 2
    ? "NRCan HRDEM St Johns 2020 LiDAR"
    : "Mapzen terrain tiles (coarse)";
}

export async function survey(dir: string, a: Area) {
  await mkdir(dir, { recursive: true });
  const [release, source] = await Promise.all([
    infill(dir, a),
    elevation(dir, a),
    streets(dir, a),
  ]);
  await writeFile(
    resolve(dir, "survey.json"),
    JSON.stringify(
      {
        ...a,
        release,
        elevation: source,
        sources:
          "© OpenStreetMap contributors (ODbL), Overture Maps Buildings " +
          release +
          ", " +
          source,
      },
      null,
      2,
    ),
  );
}
