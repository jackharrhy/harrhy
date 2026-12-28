import type { Handle } from "remix/component";
import { MapPageShell } from "./map-kit/shell.tsx";

export function MapPage(
  handle: Handle<{
    apiOrigin: string;
    plowOrigin: string;
  }>,
) {
  return () => {
    const { apiOrigin, plowOrigin } = handle.props;
    const configJson = JSON.stringify({ apiOrigin, plowOrigin });
    return (
      <MapPageShell
        title="map.harrhy.xyz"
        description="Civic and transit map for St. John's and Newfoundland & Labrador."
      >
        <div id="map-root" />
        <script id="map-config" type="application/json">
          {configJson}
        </script>
        <script type="module" src="/assets/map-client.js" />
      </MapPageShell>
    );
  };
}
