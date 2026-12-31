package media

import "song"
import "xrns"
import pattern "../../sdk/odin/pattern"

// Explicit note extraction for a hardware arrangement. Sample banks,
// envelopes and inserts stay with the original sample player. Reject flow
// effects, ambiguous columns, mutes and timing we cannot represent.
extract_pattern :: proc(data:[]byte,ext,stem:string,dst:[]byte)->(int,string) {
    s:song.Song
    err:string
    switch ext {
    case "xm": s,err=song.read_xm(data)
    case "xrns": s,err=xrns.read(data,stem)
    case: return 0,"Expected XM or XRNS"
    }
    if err!="" {return 0,err}
    if len(s.orders)==0 || len(s.orders)>256 || s.bpm%100!=0 || s.lpb!=4 ||
       ext=="xm" && s.tpl!=6 {return 0,"Use up to 256 orders at constant integer BPM, four rows per beat and XM speed 6"}
    orders:[256]u8
    widths:[256]int
    rows:=0
    instruments:=max(1,len(s.instruments))
    for &width in widths[:int(s.tracks)] {width=1}
    for order,i in s.orders {
        id:=int(order.pattern)
        if id>255 || id>=len(s.patterns) || order.muted!=0 {return 0,"Invalid or muted pattern placement"}
        orders[i]=u8(id)
        pat:=s.patterns[id]
        if i==0 {rows=int(pat.rows)}
        if rows==0 || int(pat.rows)!=rows {return 0,"Varying row counts need the sample player"}
        for cell in pat.cells {
            if cell.track>=s.tracks || cell.row>=pat.rows || cell.effect!=.None ||
               cell.volume!=.None && cell.volume!=.Set {return 0,"Unsupported track, row or effect in pattern"}
            widths[cell.track]=max(widths[cell.track],int(cell.column)+1)
            instruments=max(instruments,int(cell.instrument))
        }
    }
    count:=0
    for &w in widths[:s.tracks] {start:=count;count+=w;w=start}
    q:pattern.Score
    if !pattern.init(&q,dst,s.title,int(s.bpm)/100,rows,count,instruments,orders[:len(s.orders)]) {
        return 0,"Pattern does not fit the current Ensemble buses, tempo or document"
    }
    for order,i in s.orders {
        for cell in s.patterns[order.pattern].cells {
            c:=pattern.cell(&q,widths[cell.track]+int(cell.column),i,int(cell.row))
            if cell.note==song.NOTE_OFF {c.note=pattern.OFF}
            else if cell.note!=0 {c.note=cell.note+59}
            if cell.instrument!=0 {c.instrument=cell.instrument-1}
            if cell.volume==.Set {c.volume=u8(min(15,(int(cell.level)*15+64)/128))}
        }
    }
    return len(q.data),""
}
