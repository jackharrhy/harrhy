import type { Handle } from "remix/component";
import { EightMbApp } from "./client/app.tsx";
import { DEFAULT_LIMIT } from "./client/domain.ts";
import { eightMbStyles } from "./styles.ts";

export function EightMbPublic(
  handle: Handle<{ props: Record<string, string> }>,
) {
  return () => {
    const { props } = handle.props;
    const rawTarget = Number(props.targetMb ?? "");
    const defaultTargetMb =
      Number.isFinite(rawTarget) && rawTarget > 0
        ? rawTarget
        : DEFAULT_LIMIT / 1e6;

    return (
      <div class="eightmb-plugin-root" mix={[eightMbStyles]}>
        <div
          class="eightmb-app-mount"
          data-default-target-mb={String(defaultTargetMb)}
        >
          <EightMbApp defaultTargetMb={defaultTargetMb} />
        </div>
        <script type="module" src="/assets/eightmb-client.js" />
      </div>
    );
  };
}
