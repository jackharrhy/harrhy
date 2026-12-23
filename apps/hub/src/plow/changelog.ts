/**
 * The user-facing changelog, carried over from the original where-the-plow
 * repo. Plain English for people using the map; newest first. Supports `##
 * YYYY-MM-DD - Title` headings, paragraphs, **bold** and [links](https://…).
 */
export const PLOW_CHANGELOG =
  "## 2026-12-23 - Weather, Power, Buses and Much More\nWhere the Plow now shows a lot more than plows. Open Layers to find weather\nwarnings and radar, a windy-style wind forecast, and the next day's snowfall.\nPower outages from Newfoundland Power are on the map, and unlike their own map,\nwe keep the history, so you can see where the power went out yesterday too.\n\nIn St. John's, you can now colour every street by how long it's been since a\nplow drove down it, see the city's clearing priorities, and spot snow removal\nnotices telling you to move your car. The city's road cameras and Metrobus\nbuses are on the map too.\n\nA new storm summary under the vehicle count sums up the day: warnings, people\nwithout power, school closures, ferries and buses running late.\n\n[View changes](https://github.com/jackharrhy/harrhy/compare/733a67f1...98095354)\n\n## 2026-12-22 - A Whole New Where the Plow\nWhere the Plow has been rebuilt from the ground up and has a new home at\nplow.harrhy.xyz. The whole site got a fresh coat of paint: a lighter, cleaner map\nwith everything tucked into one panel in the corner, so the plows get the screen.\n\nHighway cameras from across the province and NTV's webcams are now on the map.\nTap one to open a small window you can drag around, and drag its slider to look\nback through the last day. When a plow drives past a highway camera, that\npicture is saved, so you can catch the plows in action.\n\nHighway road conditions and incidents from 511 NL are on the map too, coloured\nby how snowy the road is. Older reports fade away, since the plows often clear a\nroad before the report catches up.\n\nTap a plow to see its trail follow it down the street, look back over any stretch\nof time, or make a video of the plows passing your street with the new replay\nstudio.\n\n[View changes](https://github.com/jackharrhy/harrhy/pull/468)\n\n## 2026-12-22 - Better on Phones\nOn a phone, the panel now sits at the bottom of the screen instead of covering\nmost of the map. It shows the basics by default, and you can tap or swipe up on\nthe handle to see search, the legend, and everything else. In coverage mode the\ntime slider and play button stay in view, so you can watch the streets fill in\nwhile you scrub. Buttons and checkboxes are bigger and easier to tap, too.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/c369319...ddac7c3)\n\n## 2026-12-22 - Corner Brook and Torbay Plows Added\nTwo more towns are on the map! Corner Brook's plows and heavy equipment, and\nTorbay's snow clearing fleet, are now tracked alongside everyone else.\n\nTorbay's tracker doesn't share vehicle names or report times, so its plows have\nshort labels and show when we last checked on them.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/c369319...ddac7c3)\n\n## 2026-12-21 - New Season, New Where the Plow\nWinter's back, and so is the plow tracker! Everything has been updated and\ntuned to handle the crowds that show up when a storm rolls in. The map loads\nfaster, uses less data, and takes a break while it's in a background tab.\n\nThe look got a light tidy too, and the welcome screen now lists every town\nbeing tracked.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/1e728ac...fc882a9)\n\n## 2026-02-26 - Paradise Plows Added\nThe Town of Paradise's plows are now tracked alongside St. John's, Mount Pearl,\nand the Provincial fleet.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/56df668...7ea5f93)\n\n## 2026-02-25 - Direct Access Restored!\nSomeone lovely from the City of St. John's reached out and explained what had\nhappened with the plow tracking service.\n\nWhile it was down, I built a system that let volunteers help keep the data\nflowing from their own computers. Thankfully, **that's no longer needed**. The\ntracker is back to getting data straight from the city, the way it was always\nmeant to work.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/cec8c88...4dfb8c9)\n\n## 2026-02-24 - Smoother Coverage Playback\nTime-lapse playback and the heatmap are much smoother, and coverage lines now\nleave a fading trail behind each plow. Best of all, **playback now works with\nevery source turned on** instead of one at a time.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/ff2cbce...58db35a)\n\n## 2026-02-24 - Stale Data Warnings\nAn orange warning icon now appears next to any source that hasn't sent fresh\ndata in a while. Hover over it to see how long it's been. Plows that haven't\nreported in recently are hidden from the live view, so the map only shows\nwhat's actually moving.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/e32ec39...ff2cbce)\n\n## 2026-02-23 - Ko-fi Support Button\nA \"Support me on Ko-fi\" button now appears in the sidebar, if you'd like to\nhelp keep the servers running.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/05efafa...07a2b6b)\n\n## 2026-02-23 - Mount Pearl and Provincial Plows Added\nThe map now tracks plows from Mount Pearl and the Provincial fleet alongside\nSt. John's. Turn sources on and off from the legend, or jump to a specific\ntown. Coverage playback is faster too.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/13e5aff...8bc5101)\n\n## 2026-02-22 - Address Search\nSearch for a street address and jump straight to it on the map.\n\n**Contributors:** [@blossom2016](https://github.com/blossom2016)\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/c5672ad...42ddc1e)\n\n## 2026-02-22 - Welcome Screen and Email Signups\nA new welcome screen explains the project. Leave your email to hear when\nstreet-level plow alerts are ready.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/ae41e5f...c5672ad)\n\n## 2026-02-21 - Coverage Playback\nPlay back coverage as a time-lapse, follow a specific plow while it plays, and\nfilter by vehicle type using the legend. The time slider and phone layout got\nsome love too.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/5036734...ae41e5f)\n\n## 2026-02-19 - Map Legend and Locate Me\nA legend now shows what each vehicle colour means, and a \"locate me\" button\ncentres the map on where you are.\n\n**Contributors:** [@AminTaheri23](https://github.com/AminTaheri23)\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/5036734...7f4db6c)\n\n## 2026-02-19 - Coverage History and Heatmap\nSee which streets have been plowed over the last 6, 12, or 24 hours, or pick a\npast date. Switch between route lines and a heatmap, and use the time slider to\nscrub through the window.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/4402d55...54f335f)\n\n## 2026-02-19 - Launch\nA live map of the St. John's snowplow fleet, updated every few seconds. Tap any\nplow to see where it's been recently.\n\n[View changes](https://github.com/jackharrhy/where-the-plow/compare/2a08888...4402d55)\n";

export interface ChangelogEntry {
  readonly date: string;
  readonly title: string;
  readonly paragraphs: readonly string[];
}

export function parseChangelog(md: string): ChangelogEntry[] {
  return md
    .split(/^## /m)
    .slice(1)
    .flatMap((block) => {
      const [heading = "", ...rest] = block.split("\n");
      const m = /^(\d{4}-\d{2}-\d{2})\s+-\s+(.+)$/.exec(heading.trim());
      if (!m) return [];
      const paragraphs = rest
        .join("\n")
        .split(/\n\s*\n/)
        .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
        .filter(Boolean);
      return [{ date: m[1]!, title: m[2]!.trim(), paragraphs }];
    });
}

export type InlinePart =
  | { readonly text: string }
  | { readonly strong: string }
  | { readonly link: string; readonly href: string };

/** Splits a paragraph into text, **bold** and [link](https://…) runs. */
export function parseInline(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    parts.push(m[1] ? { strong: m[1] } : { link: m[2]!, href: m[3]! });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
