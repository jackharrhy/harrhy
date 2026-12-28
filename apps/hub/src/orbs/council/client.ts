import {
  fetchFeed,
  geocodeNlLocation,
  type FeedFetch,
} from "../../shared/feed-fetch.ts";

const ST_JOHNS_COUNCIL_CREDIT =
  "City of St. John's eSCRIBE Published Meetings Portal";

interface CouncilMeeting {
  readonly id: string;
  readonly title: string;
  readonly meeting_type: string;
  readonly start: string;
  readonly end: string | null;
  readonly location: string | null;
  readonly has_agenda: boolean;
  readonly url: string;
  readonly lat: number;
  readonly lon: number;
  readonly active?: boolean;
  readonly first_seen_at?: number;
  readonly last_seen_at?: number;
  readonly gone_at?: number | null;
}

export interface StJohnsCouncilSnapshot {
  readonly credit: string;
  readonly fetched_at: string;
  readonly meetings: CouncilMeeting[];
}

interface EscribeMeetingRaw {
  ID?: string;
  MeetingName?: string;
  MeetingType?: string;
  StartDate?: string;
  EndDate?: string;
  Location?: string;
  HasAgenda?: boolean;
  ShareUrl?: string;
}

function parseEscribeDate(raw?: string): string | null {
  if (!raw) return null;
  const m = /^(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(
    raw.trim(),
  );
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}-03:30`;
}

export async function fetchStJohnsCouncil(
  fetchFn: FeedFetch,
  days = 60,
): Promise<StJohnsCouncilSnapshot> {
  const now = Date.now();
  const clamped = Math.max(7, Math.min(180, Math.round(days)));
  const startIso = new Date(now - 14 * 86_400_000).toISOString();
  const endIso = new Date(now + clamped * 86_400_000).toISOString();

  const res = await fetchFeed(
    fetchFn,
    "https://pub-stjohns.escribemeetings.com/MeetingsCalendarView.aspx/GetCalendarMeetings",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        calendarStartDate: startIso,
        calendarEndDate: endIso,
      }),
      timeoutMs: 12_000,
      label: "St. John's eSCRIBE",
    },
  );
  const data = (await res.json()) as { d?: EscribeMeetingRaw[] };
  const meetings: CouncilMeeting[] = [];
  for (const raw of data.d ?? []) {
    if (!raw.ID || !raw.MeetingName) continue;
    const start = parseEscribeDate(raw.StartDate);
    if (!start) continue;
    const location = raw.Location?.trim() || "St. John's City Hall";
    const coords = geocodeNlLocation(location) ?? {
      lat: 47.5615,
      lon: -52.7126,
    };
    meetings.push({
      id: raw.ID,
      title: raw.MeetingName.trim(),
      meeting_type: raw.MeetingType?.trim() || "Council",
      start,
      end: parseEscribeDate(raw.EndDate),
      location,
      has_agenda: Boolean(raw.HasAgenda),
      url: `https://pub-stjohns.escribemeetings.com/Meeting.aspx?Id=${encodeURIComponent(raw.ID)}&Agenda=Agenda&lang=English`,
      lat: coords.lat,
      lon: coords.lon,
    });
  }
  meetings.sort((a, b) => a.start.localeCompare(b.start));
  return {
    credit: ST_JOHNS_COUNCIL_CREDIT,
    fetched_at: new Date().toISOString(),
    meetings,
  };
}
