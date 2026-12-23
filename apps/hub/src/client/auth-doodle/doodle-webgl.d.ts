export interface DoodleHandle {
  supported: boolean;
  stop(): void;
}

export function startDoodle(
  canvas: HTMLCanvasElement,
  options: {
    id?: string;
    day?: string;
    settings?: Record<string, number>;
    dark?: boolean;
    motion?: boolean;
    onFallback?: () => void;
  },
): DoodleHandle;
