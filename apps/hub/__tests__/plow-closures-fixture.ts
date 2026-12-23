/** A fake NL Schools page, town news feeds and 511 ferry list. */

/** Same instant as plow-fixture's NOW; duplicated to avoid an import cycle. */
export const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

const TABLE_HEAD = `<script>$('#schoolStatusTable').DataTable({});</script>
<table id='schoolStatusTable'><thead><tr><th>SCHOOL/BUILDING</th><th>STATUS</th></tr></thead>`;

export function schoolRow(
  name: string,
  town: string,
  status: string,
  notes = "",
) {
  return `<tr id=1>
<td><span style='font-weight:bold;'>${name}</span><br/>
${town}, NL</td>
<td class='closed'>${status}</td>
<td><span>${notes}</span>
</td>
<td class='family'>FOS 09</td>
<td class='officeAvalon'>AVALON</td>
</tr>`;
}

export const schoolsPage = (...rows: string[]) =>
  `${TABLE_HEAD}<tbody>\n${rows.join("\n")}\n</tbody>\n</table>`;

export const rss = (...items: { title: string; link: string; at: number }[]) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>News</title>${items
    .map(
      (i) =>
        `<item><title><![CDATA[${i.title}]]></title><link>${i.link}</link><pubDate>${new Date(i.at).toUTCString()}</pubDate><description><![CDATA[<p>Long body</p>]]></description></item>`,
    )
    .join("")}</channel></rss>`;

/** Mutable upstream; tests change it between polls. */
export function closuresUpstream() {
  const state = {
    schools: schoolsPage(
      schoolRow(
        "Holy Heart of Mary High",
        "St. John's",
        "CLOSED",
        "Closed due to weather.",
      ),
      schoolRow(
        "Immaculate Conception Primary",
        "Colliers",
        "CLOSED FOR HOLIDAY",
      ),
    ),
    feeds: {
      "www.stjohns.ca": rss(
        {
          title: "Weather-Related Impacts to City Facilities &amp; Services",
          link: "https://www.stjohns.ca/en/news/weather-impacts.aspx",
          at: NOW - 3_600_000,
        },
        {
          title: "Call for Members: Built Heritage Experts Panel",
          link: "https://www.stjohns.ca/en/news/heritage.aspx",
          at: NOW - 2 * 3_600_000,
        },
      ),
    } as Record<string, string>,
    failHost: null as string | null,
  };
  const fetchFn = async (url: string): Promise<Response> => {
    const host = new URL(url).host;
    if (host === state.failHost) return new Response("down", { status: 503 });
    if (host === "www.nlschools.ca") return new Response(state.schools);
    return new Response(state.feeds[host] ?? rss());
  };
  return { state, fetchFn };
}
