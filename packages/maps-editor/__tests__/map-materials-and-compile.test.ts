import { describe, expect, it } from "vitest";
import {
  createQuakePalette,
  decodeMipTexture,
  parseWad,
} from "@harrhy/worldview-renderer/core";

import {
  EditorMaterialCatalog,
  brushesInDocument,
  createBoxBrush,
  createSequentialIdFactory,
  createStarterDocument,
  compiledBspVersion,
  deriveBrush,
  createDevelopmentMaterials,
  createDiagnosticQuakePalette,
  developmentTexturePack,
  encodeGoldSrcWad3,
  encodeQuakeWad2,
  parseMap,
  serializeMap,
  textureCoordinates,
  translateBrush,
} from "../src/core/index.js";
import { makeTestWad } from "./support/core-fixtures.js";

describe("Valve 220 source documents", () => {
  it("round trips normalized source without changing derived geometry or projections", () => {
    const original = createStarterDocument();
    const source = serializeMap(original);
    const parsed = parseMap(source, createSequentialIdFactory("roundtrip"));
    const originalBrushes = brushesInDocument(original);
    const parsedBrushes = brushesInDocument(parsed);

    expect(parsed.format).toBe("quake-map");
    expect(parsed.faceSyntax).toBe("valve-220");
    expect(parsed.entities[0]?.properties).toEqual(
      original.entities[0]?.properties,
    );
    expect(parsedBrushes).toHaveLength(originalBrushes.length);
    for (let index = 0; index < originalBrushes.length; index += 1) {
      expect(deriveBrush(parsedBrushes[index]!).bounds).toEqual(
        deriveBrush(originalBrushes[index]!).bounds,
      );
      expect(parsedBrushes[index]?.faces.map((face) => face.material)).toEqual(
        originalBrushes[index]?.faces.map((face) => face.material),
      );
      expect(
        parsedBrushes[index]?.faces.map((face) => face.projection),
      ).toEqual(originalBrushes[index]?.faces.map((face) => face.projection));
    }
  });

  it("imports classic Quake projection fields into explicit face axes", () => {
    const valve = createStarterDocument();
    const quake = { ...valve, faceSyntax: "quake" as const };
    const parsed = parseMap(serializeMap(quake));

    expect(parsed.format).toBe("quake-map");
    expect(parsed.faceSyntax).toBe("quake");
    expect(deriveBrush(brushesInDocument(parsed)[0]!).valid).toBe(true);
  });

  it("preserves texel coordinates when a brush is translated with texture lock", () => {
    const brush = createBoxBrush([-16, -16, -16], [16, 16, 16]);
    const originalFace = brush.faces[0]!;
    const originalPoint = originalFace.planePoints[0];
    const moved = translateBrush(brush, [32, -16, 8], true);
    const movedFace = moved.faces[0]!;
    const movedPoint = movedFace.planePoints[0];

    expect(textureCoordinates(movedFace, movedPoint)[0]).toBeCloseTo(
      textureCoordinates(originalFace, originalPoint)[0],
    );
    expect(textureCoordinates(movedFace, movedPoint)[1]).toBeCloseTo(
      textureCoordinates(originalFace, originalPoint)[1],
    );
  });
});

describe("editor material catalog", () => {
  it("imports WAD3 previews and resolves material names case-insensitively", () => {
    const catalog = new EditorMaterialCatalog();
    const bytes = makeTestWad(3, "BRICK");
    const result = catalog.importWad("fixture.wad", bytes, new Uint8Array(768));

    expect(result).toMatchObject({
      wadVersion: 3,
      added: 1,
      replaced: 0,
      skipped: 0,
    });
    expect(catalog.find("brick")).toMatchObject({
      name: "BRICK",
      sourceName: "fixture.wad",
      width: 16,
      height: 16,
    });
    expect(catalog.find("brick")?.rgba).toHaveLength(16 * 16 * 4);
    expect(catalog.find("brick")?.rgba).toEqual(
      decodeMipTexture(parseWad(bytes).lumps[0]!.data).levels[0]!.rgba,
    );
  });

  it("quantizes Quake development colors and preserves GoldSrc orange in previews and WADs", () => {
    for (const [game, palette, color] of [
      ["quake", undefined, [175, 103, 35, 255]],
      ["quake", new Uint8Array(768).fill(120), [120, 120, 120, 255]],
      ["goldsrc", undefined, [205, 82, 13, 255]],
    ] as const) {
      const pack = developmentTexturePack(game, palette)!;
      const wad = parseWad(pack.wad);
      expect(wad.version).toBe(game === "quake" ? 2 : 3);
      const floor = pack.materials.find(({ name }) => name === "DEV_FLOOR")!;
      const lump = wad.lumps.find(({ name }) => name === floor.name)!;
      const decoded = decodeMipTexture(
        lump.data,
        game === "quake" ? (palette ?? createQuakePalette()) : undefined,
      );
      const center = (32 * floor.width + 32) * 4;
      expect(floor.rgba.slice(center, center + 4)).toEqual(
        new Uint8Array(color),
      );
      expect(decoded.levels[0]!.rgba.slice(center, center + 4)).toEqual(
        new Uint8Array(color),
      );
    }
  });

  it("rejects invalid image dimensions before writing a WAD", () => {
    const material = createDevelopmentMaterials()[0]!;
    for (const encode of [
      encodeGoldSrcWad3,
      (materials: (typeof material)[]) =>
        encodeQuakeWad2(materials, createQuakePalette()),
    ]) {
      for (const width of [0, 7, 4097, Number.NaN])
        expect(() => encode([{ ...material, width }])).toThrow(/dimensions/);
      expect(() =>
        encode([{ ...material, rgba: material.rgba.slice(4) }]),
      ).toThrow(/RGBA dimensions/);
    }
  });

  it("keeps GoldSrc transparency separate from opaque per-texture colors", () => {
    const original = createDevelopmentMaterials()[0]!;
    const rgba = original.rgba.slice();
    rgba[3] = 0;
    const wad = parseWad(
      encodeGoldSrcWad3([
        { ...original, name: "{MASK", alphaTest: true, rgba },
      ]),
    );
    const decoded = decodeMipTexture(wad.lumps[0]!.data);
    expect(decoded.levels[0]!.rgba.slice(0, 4)).toEqual(new Uint8Array(4));
    expect(decoded.levels[0]!.rgba.slice(4)).toEqual(original.rgba.slice(4));
    expect(decoded.levels).toHaveLength(4);
  });

  it("imports WAD2 with the included standard Quake palette", () => {
    const catalog = new EditorMaterialCatalog();
    const result = catalog.importWad("quake.wad", makeTestWad(2));

    expect(result).toMatchObject({
      wadVersion: 2,
      added: 1,
      skipped: 0,
      diagnostics: [],
    });
    expect(catalog.materials()[0]?.rgba).toEqual(
      decodeMipTexture(
        parseWad(makeTestWad(2)).lumps[0]!.data,
        createQuakePalette(),
      ).levels[0]!.rgba,
    );
  });

  it("keeps generated Quake mip colors out of the fullbright range, preserving transparency", () => {
    const palette = createDiagnosticQuakePalette();
    const materials = createDevelopmentMaterials();
    const masked = {
      ...materials[0]!,
      name: "{DEV_MASKED",
      alphaTest: true,
      rgba: materials[0]!.rgba.slice(),
    };
    masked.rgba[3] = 0;
    const wad = parseWad(encodeQuakeWad2([...materials, masked], palette));

    expect(wad.version).toBe(2);
    for (const lump of wad.lumps) {
      const data = lump.data;
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      for (let level = 0; level < 4; level += 1) {
        const offset = view.getUint32(24 + level * 4, true);
        const size = (64 >> level) ** 2;
        const opaque = data
          .slice(offset, offset + size)
          .filter((index) => index !== 255);
        expect(Math.max(...opaque)).toBeLessThan(224);
        if (lump.name !== masked.name)
          expect(data.slice(offset, offset + size)).not.toContain(255);
      }
    }
    const decoded = decodeMipTexture(wad.lumps.at(-1)!.data, palette);
    expect(decoded.levels[0]!.rgba.slice(0, 4)).toEqual(
      new Uint8Array([0, 0, 0, 0]),
    );
    expect(decoded.levels[0]!.rgba[7]).toBe(255);
  });
});

describe("compiled BSP version detection", () => {
  it("reads classic, BSP2, IBSP, and QBSP compiled-map versions without conflating magic words", () => {
    const classic = new ArrayBuffer(4);
    new DataView(classic).setInt32(0, 29, true);
    const ibsp = new ArrayBuffer(8);
    new DataView(ibsp).setInt32(0, 0x50534249, true);
    new DataView(ibsp).setInt32(4, 38, true);
    const qbsp = ibsp.slice(0);
    new DataView(qbsp).setInt32(0, 0x50534251, true);
    const bsp2 = new TextEncoder().encode("BSP2").buffer;

    expect(compiledBspVersion(classic)).toBe(29);
    expect(compiledBspVersion(bsp2)).toBe("BSP2");
    expect(compiledBspVersion(ibsp)).toBe(38);
    expect(compiledBspVersion(qbsp)).toBe(38);
    expect(compiledBspVersion(new ArrayBuffer(3))).toBeNull();
  });
});
