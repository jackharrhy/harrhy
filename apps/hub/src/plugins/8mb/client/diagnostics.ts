export function diagnosticReason(_message?: string): string {
  return "other";
}

export function createDiagnostics(_options?: {
  context?: () => Record<string, unknown>;
}) {
  return {
    enabled: false,
    setEnabled(_value: boolean) {
      // Telemetry disabled in TeaCMS plugin mode
    },
    report(_event: Record<string, unknown>) {
      // Local-only processing
    },
  };
}
