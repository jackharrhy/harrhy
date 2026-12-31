package pattern

// Bounded reader for Furnace's INFO and INF2 directories. Offsets in
// directory entries are absolute, block lengths exclude the tag and size.
Reader :: struct { b:[]u8, at:int, bad:bool }
take :: proc(r:^Reader,n:int)->[]u8 {
    if r.bad || n<0 || n>len(r.b)-r.at {r.bad=true;return nil}
    r.at+=n
    return r.b[r.at-n:r.at]
}
one :: proc(r:^Reader)->int {
    x:=take(r,1)
    return 0 if r.bad else int(x[0])
}
two :: proc(r:^Reader)->int {
    a:=one(r)
    return a+256*one(r)
}
four :: proc(r:^Reader)->int {
    a:=two(r)
    return a+65536*two(r)
}
str :: proc(r:^Reader)->string {
    at:=r.at
    for one(r)!=0 {}
    return "" if r.bad else string(r.b[at:r.at-1])
}
block :: proc(b:[]u8,at:int,tag:string)->Reader {
    if at<0 || at>len(b)-8 {return {bad=true}}
    r:=Reader{b=b,at=at}
    if string(take(&r,4))!=tag {return {bad=true}}
    n:=four(&r)
    if n==0 {n=len(b)-r.at}
    data:=take(&r,n)
    return {b=data,bad=r.bad}
}
lanes :: proc(id:int)->(u8,int) {
    switch id {
    case 3:return 1,4
    case 128:return 2,3
    case 4:return 3,4
    }
    return 0,0
}
pointers :: proc(r:^Reader,n:int)->Reader {
    if n<0 || n>65536 {r.bad=true;return {bad=true}}
    b:=take(r,n*4)
    return {b=b,bad=r.bad}
}

instrument :: proc(r:Reader,dst:[]u8)->int {
    if r.bad || len(dst)<18 {return 0}
    read:=r
    take(&read,4)
    found:=0
    for !read.bad && read.at<len(read.b) {
        tag:=string(take(&read,2))
        if tag=="EN" {break}
        n:=two(&read)
        m:=Reader{b=take(&read,n)}
        if tag!="MA" {continue}
        stride:=two(&m)
        if stride<8 {return 0}
        for !m.bad && m.at<len(m.b) {
            if m.b[m.at]==255 {break}
            h:=take(&m,stride)
            if m.bad {return 0}
            size:=int(h[1])
            widths:=[4]int{1,1,2,4}
            width:=widths[h[5]>>6]
            data:=take(&m,width*size)
            if m.bad {return 0}
            if size==0 {continue}
            if h[0]!=0 || h[5]&6!=0 || h[6]!=0 || h[7]>1 || h[3]!=255 || h[4]!=0 || size+2>len(dst) {return 0}
            dst[0],dst[1]=h[1],h[2]
            for j in 0..<size {
                if data[j*width]>15 {return 0}
                for x in data[j*width+1:][:width-1] {if x!=0 {return 0}}
                dst[j+2]=data[j*width]
            }
            found=size+2
        }
        if m.bad {return 0}
    }
    if read.bad {return 0}
    if found!=0 {return found}
    dst[0],dst[1]=16,255
    for &v in dst[2:18] {v=15}
    return 18
}

parse :: proc(src,dst:[]u8)->(int,string) {
    invalid :: "Invalid or truncated Furnace module"
    chips :: "Use one each of SN76489, AY or Game Boy"
    timing :: "Use constant row speed and an integer tick rate"
    large :: "Score too large for this rack"
    effects :: "This rack supports notes, instrument and volume columns only"
    if len(src)<32 || string(src[:16])!="-Furnace module-" || len(dst)<HEADER {return 0,invalid}
    h:=Reader{b=src,at=16}
    version:=two(&h)
    take(&h,2)
    modern:=version>=240
    r:=block(src,four(&h),"INF2" if modern else "INFO")
    if r.bad || version<69 {return 0,invalid}
    for &x in dst[:HEADER] {x=0}
    copy(dst,"PAT1")
    title:string
    count,nchannels,rows,orders,speed,hz:int
    patterns,ins:Reader
    table,fx:[]u8
    if modern {
        title=str(&r)
        for _ in 0..<7 {str(&r)}
        take(&r,9)
        total:=two(&r)
        count=two(&r)
        if count<1 || count>3 {return 0,chips}
        for i in 0..<count {
            id,n:=lanes(two(&r))
            if id==0 || n!=two(&r) {return 0,chips}
            dst[9+i]=(id-1)<<4|u8(n)
            nchannels+=n
            take(&r,12)
        }
        if total!=nchannels {return 0,invalid}
        links:=four(&r)
        if links<0 || links>65536 {return 0,invalid}
        take(&r,links*4+1)
        song:Reader
        for !r.bad {
            kind:=one(&r)
            if kind==0 {break}
            dir:=pointers(&r,four(&r))
            switch kind {
            case 1:song=block(src,four(&dir),"SNG2")
            case 4:ins=dir
            case 7:patterns=dir
            }
        }
        if r.bad {return 0,invalid}
        r=song
        hz=four(&r)
        take(&r,2)
        rows=two(&r)
        orders=two(&r)
        take(&r,2)
        num:=two(&r)
        if two(&r)!=num {return 0,timing}
        speeds:=one(&r)
        speed=two(&r)
        if speeds<1 || speeds>16 {return 0,timing}
        for i in 1..<16 {
            d:=two(&r)
            if i<speeds && d!=speed {return 0,timing}
        }
        str(&r)
        str(&r)
    } else {
        mult:=one(&r)+1
        speed=one(&r)
        if speed!=one(&r) {return 0,timing}
        speed*=mult
        one(&r)
        hz=four(&r)
        rows=two(&r)
        orders=two(&r)
        take(&r,2)
        ni:=two(&r)
        nw:=two(&r)
        ns:=two(&r)
        np:=four(&r)
        for id in take(&r,32) {
            if id==0 {break}
            code,n:=lanes(int(id))
            if code==0 || count>=3 {return 0,chips}
            dst[9+count]=(code-1)<<4|u8(n)
            count+=1
            nchannels+=n
        }
        take(&r,192)
        title=str(&r)
        str(&r)
        take(&r,24)
        ins=pointers(&r,ni)
        take(&r,(nw+ns)*4)
        patterns=pointers(&r,np)
    }
    rate:=transmute(f32)u32(hz)
    if !(rate>=1 && rate<=240) || rate!=f32(int(rate)) || speed<1 || speed>255 {return 0,timing}
    if rows<1 || rows>256 || orders<1 || orders>256 || nchannels<1 || len(ins.b)>1024 {return 0,invalid}
    table=take(&r,orders*nchannels)
    fx=take(&r,nchannels)
    if r.bad {return 0,invalid}
    dst[4],dst[5],dst[6],dst[7],dst[8]=u8(rows-1),u8(orders-1),u8(max(0,len(ins.b)/4-1)),u8(rate),u8(speed)
    for c,i in title[:min(len(title),HEADER-12)] {dst[i+12]=u8(c) if c>=32 && c<=126 else '?'}
    at:=HEADER+len(table)
    if at>len(dst) {return 0,large}
    copy(dst[HEADER:],table)
    indices:[11][256]int
    for pat,i in table {
        ptr:=&indices[i/orders][pat]
        if ptr^!=0 {continue}
        if at+3*rows>len(dst) {return 0,large}
        ptr^=at
        for &x in dst[at:][:3*rows] {x=EMPTY}
        at+=3*rows
    }
    for ins.at<len(ins.b) || (len(ins.b)==0 && at<len(dst)) {
        instr:=Reader{b=[]u8{0,0,0,0}} if len(ins.b)==0 else block(src,four(&ins),"INS2")
        n:=instrument(instr,dst[at:])
        if n==0 {return 0,"Use INS2 instruments with standard volume sequences"}
        at+=n
        if len(ins.b)==0 {break}
    }
    for patterns.at<len(patterns.b) {
        ptr:=four(&patterns)
        compressed:=ptr>=0 && ptr<=len(src)-4 && string(src[ptr:][:4])=="PATN"
        p:=block(src,ptr,"PATN" if compressed else "PATR")
        ch,pat,sub:int
        if compressed {
            sub=one(&p)
            // Upstream fur.cpp still writes a byte even for INF2.
            ch=one(&p)
            pat=two(&p)
            str(&p)
        } else {
            ch=two(&p)
            pat=two(&p)
            sub=two(&p)
            take(&p,2)
        }
        if p.bad || ch>=nchannels || pat>255 {return 0,invalid}
        base:=indices[ch][pat]
        if sub!=0 || base==0 {continue}
        for row:=0;row<rows;row+=1 {
            c:=cast(^Cell)&dst[base+3*row]
            if compressed {
                mask:=one(&p)
                if mask==255 {break}
                if mask>=128 {row+=mask-127;continue}
                if mask&120!=0 {return 0,effects}
                if mask&1!=0 {
                    key:=one(&p)
                    if key>180 {return 0,"Release and raw frequency notes are unsupported"}
                    c.note=u8(key)
                }
                if mask&2!=0 {c.instrument=u8(one(&p))}
                if mask&4!=0 {c.volume=u8(one(&p))}
            } else {
                key:=two(&p)
                oct:=int(i8(two(&p)))
                if key==100 {c.note=OFF}
                else if key!=0 || oct!=0 {
                    pitch:=60+oct*12+key
                    if key<1 || key>12 || pitch<0 || pitch>=OFF {return 0,invalid}
                    c.note=u8(pitch)
                }
                inst:=two(&p)
                vol:=two(&p)
                if inst!=65535 && inst>=255 || vol!=65535 && vol>15 {return 0,invalid}
                c.instrument,c.volume=u8(inst),u8(vol)
                for _ in 0..<int(fx[ch])*2 {if two(&p)!=65535 {return 0,effects}}
            }
            if p.bad {return 0,invalid}
        }
    }
    q:Score
    if !decode(&q,dst[:at]) {return 0,invalid}
    return at,""
}
