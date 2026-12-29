import { readFileSync } from "node:fs";

const bezosDataUri = `data:image/png;base64,${readFileSync(
  new URL("./bezos.png", import.meta.url),
).toString("base64")}`;

let invocations = 0;

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderHtml(meta) {
  const statusText = meta.coldStart
    ? `cold start · ${meta.timestamp}`
    : `warm (${meta.invocations}) · ${meta.timestamp}`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>aws.harrhy.xyz</title>
    <style>
      body {
        margin: 0;
        min-height: 100svh;
        background: #ffffff;
        color: #171717;
        font-family: Arial, Helvetica, sans-serif;
        font-size: 16px;
        line-height: 1.55;
      }
      main {
        width: calc(100% - 32px);
        max-width: 360px;
        margin: 0 auto;
        padding: 40px 0 32px;
        box-sizing: border-box;
        text-align: center;
      }
      img {
        display: block;
        width: 200px;
        max-width: 100%;
        height: auto;
        margin: 0 auto 20px;
      }
      p {
        margin: 0 0 16px;
      }
      .ping-wrap {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
      }
      button {
        font: inherit;
        font-size: 0.875rem;
        padding: 4px 12px;
        background: #ffffff;
        color: #171717;
        border: 1px solid #cccccc;
        cursor: pointer;
      }
      button:hover {
        border-color: #171717;
      }
      #status {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 0.78rem;
        color: #555555;
      }
    </style>
  </head>
  <body>
    <main>
      <img src="${bezosDataUri}" alt="Jeff Bezos" />
      <p>aws.harrhy.xyz is alive on lambda</p>
      <div class="ping-wrap">
        <button id="ping" type="button">ping lambda</button>
        <span id="status">${escapeHtml(statusText)}</span>
      </div>
    </main>
    <script>
      document.getElementById("ping").addEventListener("click", async () => {
        const el = document.getElementById("status");
        el.textContent = "pinging...";
        const res = await fetch("/?format=json", { cache: "no-store" });
        const d = await res.json();
        el.textContent = (d.coldStart ? "cold start" : "warm (" + d.invocations + ")") + " · " + d.timestamp;
      });
    </script>
  </body>
</html>`;
}

export const handler = async (event, context) => {
  invocations += 1;
  const meta = {
    ok: true,
    message: "aws.harrhy.xyz is alive on lambda",
    functionName: context?.functionName ?? "jack-hello-world",
    region: process.env.AWS_REGION ?? "us-east-1",
    coldStart: invocations === 1,
    invocations,
    requestId: context?.awsRequestId ?? "local",
    timestamp: new Date().toISOString(),
  };

  const format = event?.queryStringParameters?.format;
  const accept = event?.headers?.accept ?? event?.headers?.Accept ?? "";
  const wantsJson =
    format === "json" ||
    (!accept.includes("text/html") && accept.includes("application/json"));

  if (wantsJson) {
    return {
      statusCode: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
      body: JSON.stringify(meta, null, 2),
    };
  }

  return {
    statusCode: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
    body: renderHtml(meta),
  };
};
