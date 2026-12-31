package controls

import n "../../../core/network"

// Piggyback a two-way clock sample on an authenticated journal read.
// Times are monotonic microseconds. No device needs a synchronized wall clock.
Room_Clock :: struct {
    origin_us: i64,
    observations: [12]struct {origin,flight,at:i64},
    samples: u64,
}

observe :: proc(c:^Room_Clock, sent,received:i64, m:n.Message) {
    if m.kind!=.Read || m.status!=.OK || m.action!=n.JOURNAL || m.revision!=n.TIME_SAMPLE ||
       m.sequence==0 || m.sequence>1<<60 || sent<0 || received<sent {return}
    flight:=received-sent-i64(m.subject)
    if flight< -1000 || flight>500_000 {return}
    // Exclude time held at the authority waiting for the next sim tick.
    estimate:=received-max(flight,0)/2-i64(m.sequence)
    c.observations[c.samples%len(c.observations)]={estimate,flight,received}
    c.samples+=1
    best,delay:=estimate,flight
    for row in c.observations {
        if row.at!=0 && received-row.at<3_000_000 && row.flight<delay {
            best,delay=row.origin,row.flight
        }
    }
    c.origin_us=best
}
