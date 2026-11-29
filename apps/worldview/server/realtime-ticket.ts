import {
  parseActiveRealtimeTicketPayload,
  type RealtimeTicketPayload,
} from "@harrhy/maps-protocol";

export type { RealtimeTicketPayload } from "@harrhy/maps-protocol";
export type HostedRealtimeTicket = RealtimeTicketPayload;

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]!);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function encodeTextBase64Url(value: string): string {
  return encodeBase64Url(new TextEncoder().encode(value));
}

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(
    `${normalized}${"=".repeat((4 - (normalized.length % 4)) % 4)}`,
  );
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function importHmacKey(secret: string, usage: "sign" | "verify") {
  if (secret.length < 32) {
    throw new Error(
      "Realtime ticket secret must contain at least 32 characters",
    );
  }
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

export async function signRealtimeTicket(
  payload: RealtimeTicketPayload,
  secret: string,
): Promise<string> {
  const key = await importHmacKey(secret, "sign");
  const header = encodeTextBase64Url(
    JSON.stringify({ algorithm: "HS256", type: "WVT" }),
  );
  const content = encodeTextBase64Url(JSON.stringify(payload));
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${header}.${content}`),
  );
  return `${header}.${content}.${encodeBase64Url(new Uint8Array(signature))}`;
}

export async function verifyHostedRealtimeTicket(
  ticket: string,
  secret: string,
): Promise<HostedRealtimeTicket | null> {
  const [header, content, signature, extra] = ticket.split(".");
  if (!header || !content || !signature || extra || secret.length < 32) {
    return null;
  }
  try {
    const key = await importHmacKey(secret, "verify");
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      decodeBase64Url(signature),
      new TextEncoder().encode(`${header}.${content}`),
    );
    if (!valid) return null;
    return parseActiveRealtimeTicketPayload(
      JSON.parse(new TextDecoder().decode(decodeBase64Url(content))),
    );
  } catch {
    return null;
  }
}
