/**
 * Vendored from https://github.com/mhart/aws4fetch (v1.0.20)
 *
 * @license MIT <https://opensource.org/licenses/MIT>
 * @copyright Copyright 2018-2024 Michael Hart (michael.hart.au@gmail.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 * of the Software, and to permit persons to whom the Software is furnished to do
 * so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

const encoder = new TextEncoder();

const HOST_SERVICES: Record<string, string> = {
  appstream2: "appstream",
  cloudhsmv2: "cloudhsm",
  email: "ses",
  marketplace: "aws-marketplace",
  mobile: "AWSMobileHubService",
  pinpoint: "mobiletargeting",
  queue: "sqs",
  "git-codecommit": "codecommit",
  "mturk-requester-sandbox": "mturk-requester",
  "personalize-runtime": "personalize",
};

const UNSIGNABLE_HEADERS = new Set([
  "authorization",
  "content-type",
  "content-length",
  "user-agent",
  "presigned-expires",
  "expect",
  "x-amzn-trace-id",
  "range",
  "connection",
]);

export interface AwsClientOptions {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  service?: string;
  region?: string;
  cache?: Map<string, ArrayBuffer>;
  retries?: number;
  initRetryMs?: number;
}

export interface AwsSignOverrides {
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  service?: string;
  region?: string;
  cache?: Map<string, ArrayBuffer>;
  datetime?: string;
  signQuery?: boolean;
  appendSessionToken?: boolean;
  allHeaders?: boolean;
  singleEncode?: boolean;
}

export type AwsRequestInit = RequestInit & {
  aws?: AwsSignOverrides;
};

export interface AwsV4SignerOptions {
  method?: string;
  url: string;
  headers?: HeadersInit;
  body?: BodyInit | null;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  service?: string;
  region?: string;
  cache?: Map<string, ArrayBuffer>;
  datetime?: string;
  signQuery?: boolean;
  appendSessionToken?: boolean;
  allHeaders?: boolean;
  singleEncode?: boolean;
}

export class AwsClient {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string | undefined;
  service: string | undefined;
  region: string | undefined;
  cache: Map<string, ArrayBuffer>;
  retries: number;
  initRetryMs: number;

  constructor({
    accessKeyId,
    secretAccessKey,
    sessionToken,
    service,
    region,
    cache,
    retries,
    initRetryMs,
  }: AwsClientOptions) {
    if (accessKeyId == null) {
      throw new TypeError("accessKeyId is a required option");
    }
    if (secretAccessKey == null) {
      throw new TypeError("secretAccessKey is a required option");
    }
    this.accessKeyId = accessKeyId;
    this.secretAccessKey = secretAccessKey;
    this.sessionToken = sessionToken;
    this.service = service;
    this.region = region;
    this.cache = cache || new Map();
    this.retries = retries != null ? retries : 10;
    this.initRetryMs = initRetryMs || 50;
  }

  async sign(
    input: Request | { toString: () => string },
    init?: AwsRequestInit | null,
  ): Promise<Request> {
    let resolvedInit: AwsRequestInit = init ? { ...init } : {};
    let resolvedUrl: string;
    if (input instanceof Request) {
      const { method, url, headers, body } = input;
      resolvedInit = { method, headers, ...resolvedInit };
      if (resolvedInit.body == null && headers.has("Content-Type")) {
        resolvedInit.body =
          body != null && headers.has("X-Amz-Content-Sha256")
            ? body
            : await input.clone().arrayBuffer();
      }
      resolvedUrl = url;
    } else {
      resolvedUrl = input.toString();
    }
    const signer = new AwsV4Signer({
      url: resolvedUrl,
      method: resolvedInit.method,
      headers: resolvedInit.headers,
      body: resolvedInit.body,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      sessionToken: this.sessionToken,
      service: this.service,
      region: this.region,
      cache: this.cache,
      ...resolvedInit.aws,
    });
    const signedParts = await signer.sign();
    const { aws: _aws, ...restInit } = resolvedInit;
    const reqInit: RequestInit = {
      ...restInit,
      method: signedParts.method,
      headers: signedParts.headers,
      body: signedParts.body,
    };
    try {
      return new Request(signedParts.url.toString(), reqInit);
    } catch (e) {
      if (e instanceof TypeError) {
        return new Request(signedParts.url.toString(), {
          ...reqInit,
          duplex: "half",
        } as RequestInit);
      }
      throw e;
    }
  }

  async fetch(
    input: Request | { toString: () => string },
    init?: AwsRequestInit | null,
  ): Promise<Response> {
    for (let i = 0; i <= this.retries; i++) {
      const fetched = fetch(await this.sign(input, init));
      if (i === this.retries) {
        return fetched;
      }
      const res = await fetched;
      if (res.status < 500 && res.status !== 429) {
        return res;
      }
      await new Promise((resolve) =>
        setTimeout(resolve, Math.random() * this.initRetryMs * Math.pow(2, i)),
      );
    }
    throw new Error(
      "An unknown error occurred, ensure retries is not negative",
    );
  }
}

export class AwsV4Signer {
  method: string;
  url: URL;
  headers: Headers;
  body: BodyInit | null | undefined;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string | undefined;
  service: string;
  region: string;
  cache: Map<string, ArrayBuffer>;
  datetime: string;
  signQuery: boolean | undefined;
  appendSessionToken: boolean;
  signableHeaders: string[];
  signedHeaders: string;
  canonicalHeaders: string;
  credentialString: string;
  encodedPath: string;
  encodedSearch: string;

  constructor({
    method,
    url,
    headers,
    body,
    accessKeyId,
    secretAccessKey,
    sessionToken,
    service,
    region,
    cache,
    datetime,
    signQuery,
    appendSessionToken,
    allHeaders,
    singleEncode,
  }: AwsV4SignerOptions) {
    if (url == null) throw new TypeError("url is a required option");
    if (accessKeyId == null) {
      throw new TypeError("accessKeyId is a required option");
    }
    if (secretAccessKey == null) {
      throw new TypeError("secretAccessKey is a required option");
    }
    this.method = method || (body ? "POST" : "GET");
    this.url = new URL(url);
    this.headers = new Headers(headers || {});
    this.body = body;
    this.accessKeyId = accessKeyId;
    this.secretAccessKey = secretAccessKey;
    this.sessionToken = sessionToken;

    let guessedService = "";
    let guessedRegion = "";
    if (!service || !region) {
      [guessedService, guessedRegion] = guessServiceRegion(
        this.url,
        this.headers,
      );
    }
    this.service = service || guessedService || "";
    this.region = region || guessedRegion || "us-east-1";
    this.cache = cache || new Map();
    this.datetime =
      datetime || new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
    this.signQuery = signQuery;
    this.appendSessionToken =
      appendSessionToken || this.service === "iotdevicegateway";
    this.headers.delete("Host");
    if (
      this.service === "s3" &&
      !this.signQuery &&
      !this.headers.has("X-Amz-Content-Sha256")
    ) {
      this.headers.set("X-Amz-Content-Sha256", "UNSIGNED-PAYLOAD");
    }
    const params = this.signQuery ? this.url.searchParams : this.headers;
    params.set("X-Amz-Date", this.datetime);
    if (this.sessionToken && !this.appendSessionToken) {
      params.set("X-Amz-Security-Token", this.sessionToken);
    }
    this.signableHeaders = ["host", ...this.headers.keys()]
      .filter((header) => allHeaders || !UNSIGNABLE_HEADERS.has(header))
      .toSorted();
    this.signedHeaders = this.signableHeaders.join(";");
    this.canonicalHeaders = this.signableHeaders
      .map(
        (header) =>
          header +
          ":" +
          (header === "host"
            ? this.url.host
            : (this.headers.get(header) || "").replace(/\s+/g, " ")),
      )
      .join("\n");
    this.credentialString = [
      this.datetime.slice(0, 8),
      this.region,
      this.service,
      "aws4_request",
    ].join("/");
    if (this.signQuery) {
      if (this.service === "s3" && !params.has("X-Amz-Expires")) {
        params.set("X-Amz-Expires", "86400");
      }
      params.set("X-Amz-Algorithm", "AWS4-HMAC-SHA256");
      params.set(
        "X-Amz-Credential",
        this.accessKeyId + "/" + this.credentialString,
      );
      params.set("X-Amz-SignedHeaders", this.signedHeaders);
    }
    if (this.service === "s3") {
      try {
        this.encodedPath = decodeURIComponent(
          this.url.pathname.replace(/\+/g, " "),
        );
      } catch {
        this.encodedPath = this.url.pathname;
      }
    } else {
      this.encodedPath = this.url.pathname.replace(/\/+/g, "/");
    }
    if (!singleEncode) {
      this.encodedPath = encodeURIComponent(this.encodedPath).replace(
        /%2F/g,
        "/",
      );
    }
    this.encodedPath = encodeRfc3986(this.encodedPath);
    const seenKeys = new Set<string>();
    this.encodedSearch = [...this.url.searchParams]
      .filter(([k]) => {
        if (!k) return false;
        if (this.service === "s3") {
          if (seenKeys.has(k)) return false;
          seenKeys.add(k);
        }
        return true;
      })
      .map((pair): [string, string] => [
        encodeRfc3986(encodeURIComponent(pair[0])),
        encodeRfc3986(encodeURIComponent(pair[1])),
      ])
      .toSorted(([k1, v1], [k2, v2]) =>
        k1 < k2 ? -1 : k1 > k2 ? 1 : v1 < v2 ? -1 : v1 > v2 ? 1 : 0,
      )
      .map((pair) => pair.join("="))
      .join("&");
  }

  async sign(): Promise<{
    method: string;
    url: URL;
    headers: Headers;
    body?: BodyInit | null;
  }> {
    if (this.signQuery) {
      this.url.searchParams.set("X-Amz-Signature", await this.signature());
      if (this.sessionToken && this.appendSessionToken) {
        this.url.searchParams.set("X-Amz-Security-Token", this.sessionToken);
      }
    } else {
      this.headers.set("Authorization", await this.authHeader());
    }
    return {
      method: this.method,
      url: this.url,
      headers: this.headers,
      body: this.body,
    };
  }

  async authHeader(): Promise<string> {
    return [
      "AWS4-HMAC-SHA256 Credential=" +
        this.accessKeyId +
        "/" +
        this.credentialString,
      "SignedHeaders=" + this.signedHeaders,
      "Signature=" + (await this.signature()),
    ].join(", ");
  }

  async signature(): Promise<string> {
    const date = this.datetime.slice(0, 8);
    const cacheKey = [
      this.secretAccessKey,
      date,
      this.region,
      this.service,
    ].join();
    let kCredentials = this.cache.get(cacheKey);
    if (!kCredentials) {
      const kDate = await hmac("AWS4" + this.secretAccessKey, date);
      const kRegion = await hmac(kDate, this.region);
      const kService = await hmac(kRegion, this.service);
      kCredentials = await hmac(kService, "aws4_request");
      this.cache.set(cacheKey, kCredentials);
    }
    return buf2hex(await hmac(kCredentials, await this.stringToSign()));
  }

  async stringToSign(): Promise<string> {
    return [
      "AWS4-HMAC-SHA256",
      this.datetime,
      this.credentialString,
      buf2hex(await hash(await this.canonicalString())),
    ].join("\n");
  }

  async canonicalString(): Promise<string> {
    return [
      this.method.toUpperCase(),
      this.encodedPath,
      this.encodedSearch,
      this.canonicalHeaders + "\n",
      this.signedHeaders,
      await this.hexBodyHash(),
    ].join("\n");
  }

  async hexBodyHash(): Promise<string> {
    let hashHeader =
      this.headers.get("X-Amz-Content-Sha256") ||
      (this.service === "s3" && this.signQuery ? "UNSIGNED-PAYLOAD" : null);
    if (hashHeader == null) {
      if (
        this.body &&
        typeof this.body !== "string" &&
        !("byteLength" in this.body)
      ) {
        throw new Error(
          "body must be a string, ArrayBuffer or ArrayBufferView, unless you include the X-Amz-Content-Sha256 header",
        );
      }
      hashHeader = buf2hex(
        await hash((this.body as string | BufferSource | null) || ""),
      );
    }
    return hashHeader;
  }
}

async function hmac(
  key: string | ArrayBuffer,
  string: string,
): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    typeof key === "string" ? encoder.encode(key) : key,
    { name: "HMAC", hash: { name: "SHA-256" } },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(string));
}

async function hash(content: string | BufferSource): Promise<ArrayBuffer> {
  return crypto.subtle.digest(
    "SHA-256",
    typeof content === "string" ? encoder.encode(content) : content,
  );
}

const HEX_CHARS = [
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "a",
  "b",
  "c",
  "d",
  "e",
  "f",
];

function buf2hex(arrayBuffer: ArrayBuffer): string {
  const buffer = new Uint8Array(arrayBuffer);
  let out = "";
  for (let idx = 0; idx < buffer.length; idx++) {
    const n = buffer[idx]!;
    out += HEX_CHARS[(n >>> 4) & 0xf];
    out += HEX_CHARS[n & 0xf];
  }
  return out;
}

function encodeRfc3986(urlEncodedStr: string): string {
  return urlEncodedStr.replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
}

function guessServiceRegion(url: URL, headers: Headers): [string, string] {
  const { hostname, pathname } = url;
  if (hostname.endsWith(".on.aws")) {
    const match = hostname.match(
      /^[^.]{1,63}\.lambda-url\.([^.]{1,63})\.on\.aws$/,
    );
    return match != null ? ["lambda", match[1] || ""] : ["", ""];
  }
  if (hostname.endsWith(".r2.cloudflarestorage.com")) {
    return ["s3", "auto"];
  }
  if (hostname.endsWith(".backblazeb2.com")) {
    const match = hostname.match(
      /^(?:[^.]{1,63}\.)?s3\.([^.]{1,63})\.backblazeb2\.com$/,
    );
    return match != null ? ["s3", match[1] || ""] : ["", ""];
  }
  const match = hostname
    .replace("dualstack.", "")
    .match(/([^.]{1,63})\.(?:([^.]{0,63})\.)?amazonaws\.com(?:\.cn)?$/);
  let service = (match && match[1]) || "";
  let region = match && match[2];
  if (region === "us-gov") {
    region = "us-gov-west-1";
  } else if (region === "s3" || region === "s3-accelerate") {
    region = "us-east-1";
    service = "s3";
  } else if (service === "iot") {
    if (hostname.startsWith("iot.")) {
      service = "execute-api";
    } else if (hostname.startsWith("data.jobs.iot.")) {
      service = "iot-jobs-data";
    } else {
      service = pathname === "/mqtt" ? "iotdevicegateway" : "iotdata";
    }
  } else if (service === "autoscaling") {
    const targetPrefix = (headers.get("X-Amz-Target") || "").split(".")[0];
    if (targetPrefix === "AnyScaleFrontendService") {
      service = "application-autoscaling";
    } else if (targetPrefix === "AnyScaleScalingPlannerFrontendService") {
      service = "autoscaling-plans";
    }
  } else if (region == null && service.startsWith("s3-")) {
    region = service.slice(3).replace(/^fips-|^external-1/, "");
    service = "s3";
  } else if (service.endsWith("-fips")) {
    service = service.slice(0, -5);
  } else if (region && /-\d$/.test(service) && !/-\d$/.test(region)) {
    [service, region] = [region, service];
  }
  return [HOST_SERVICES[service] || service, region || ""];
}
