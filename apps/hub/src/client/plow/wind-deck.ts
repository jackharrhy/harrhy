/**
 * Wind particles with deck.gl and WeatherLayers GL (MPL-2.0), drawn inside the
 * MapLibre map so they follow every pan and zoom. Loaded only when the wind
 * layer is switched on, so the map's own bundle stays small.
 */
import { MapboxOverlay } from "@deck.gl/mapbox";
import type * as maplibregl from "maplibre-gl";
import {
  ImageInterpolation,
  ImageType,
  ParticleLayer,
  type TextureData,
} from "weatherlayers-gl";
import { WIND_BANDS, type WindField } from "../../shared/map-legends.ts";

/** Wind components are packed into bytes over this range, in m/s. */
const RANGE = 50;

/** One wind component as a byte over ±RANGE. */
const pack = (v: number | null) =>
  Math.round(
    ((Math.max(-RANGE, Math.min(RANGE, v ?? 0)) + RANGE) / (2 * RANGE)) * 255,
  );

/** u and v in red and green of an RGBA byte texture, north row first; alpha marks known cells. */
function texture(f: WindField): TextureData {
  const data = new Uint8Array(f.cols * f.rows * 4);
  for (let i = 0; i < f.cols * f.rows; i++) {
    const known = f.u[i] != null && f.v[i] != null;
    data[i * 4] = pack(f.u[i] ?? null);
    data[i * 4 + 1] = pack(f.v[i] ?? null);
    data[i * 4 + 3] = known ? 255 : 0;
  }
  return { data, width: f.cols, height: f.rows };
}

/** The legend's km/h bands as a palette over m/s. */
const PALETTE = WIND_BANDS.map(
  (b) => [b.from / 3.6, b.color] as [number, string],
);

export function createWindLayer(map: maplibregl.Map, beforeId: string) {
  const overlay = new MapboxOverlay({ interleaved: true, layers: [] });
  map.addControl(overlay);
  let field: WindField | null = null;
  let image: TextureData | null = null;

  function render(on: boolean) {
    if (!on || !field || !image) {
      overlay.setProps({ layers: [] });
      return;
    }
    const data = {
      image,
      imageType: ImageType.VECTOR,
      imageUnscale: [-RANGE, RANGE] as [number, number],
      imageInterpolation: ImageInterpolation.CUBIC,
      imageSmoothing: 0,
      imageWeight: 0,
      image2: null,
      bounds: [
        field.west,
        field.south,
        field.west + field.cols * field.dx,
        field.south + field.rows * field.dy,
      ] as [number, number, number, number],
    };
    overlay.setProps({
      layers: [
        new ParticleLayer({
          id: "plow-wind-particles",
          beforeId,
          ...data,
          numParticles: 3500,
          maxAge: 45,
          speedFactor: 6,
          fps: 30,
          width: 1.6,
          opacity: 0.9,
          palette: PALETTE,
          animate: true,
        }),
      ],
    });
  }

  return {
    update(next: WindField, on: boolean) {
      if (next !== field) {
        field = next;
        image = texture(next);
      }
      render(on);
    },
    hide() {
      render(false);
    },
  };
}
