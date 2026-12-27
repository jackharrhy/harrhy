import type { IconNode } from "lucide";
import type { Handle } from "remix/component";

export interface LucideIconProps {
  icon: IconNode;
  class?: string;
}

export function LucideIcon(handle: Handle<LucideIconProps>) {
  return () => {
    const { icon, class: className } = handle.props;
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        class={className}
      >
        {icon.map(([tag, attrs], index) => {
          if (tag === "path") {
            return <path key={index} d={String(attrs.d ?? "")} />;
          }
          if (tag === "rect") {
            return (
              <rect
                key={index}
                x={attrs.x}
                y={attrs.y}
                width={attrs.width}
                height={attrs.height}
                rx={attrs.rx}
                ry={attrs.ry}
              />
            );
          }
          return null;
        })}
      </svg>
    );
  };
}
