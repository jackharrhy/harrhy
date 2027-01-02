implement Documents;

include "sys.m";
    sys: Sys;

Documents: module {
    init: fn();
};

List, Open, Stat, Read, Write, Changed, Close: con 1+iota;
Invalid: con -1;
Denied, Stale, Conflict, Unsupported, Exhausted: con -3-iota;
Absent: con -2;
Delegate: con 32;
R, W, O: con 1<<iota;
Limit: con 4096;

Document: adt {
    name: array of byte;
    grant: int;
    lease: ref Lease;
    data: array of byte;
    revision: big;
};

Lease: adt {
    parent: cyclic ref Lease;
    withdrawn: int;
};

Cursor: adt {
    lease: ref Lease;
    id: int;
    doc: ref Document;
    rights: int;
    seen: big;
};

clock, notes: ref Document;
docs: array of ref Document;
opens: array of ref Cursor;
lastid, probe: int;

init()
{
    sys = load Sys Sys->PATH;
    input := sys->open("#c/hoststdin", Sys->OREAD);
    output := sys->open("#c/hoststdout", Sys->OWRITE);
    if(input == nil || output == nil)
        raise "fail:host pipes";

    args := sys->open("#e/emuargs", Sys->OREAD);
    if(args == nil)
        raise "fail:mode";
    buf := array[4096] of byte;
    narg := sys->read(args, buf, len buf);
    if(narg <= 0 || narg == len buf)
        raise "fail:arguments";
    (nmode, modes) := sys->tokenize(string buf[:narg], " ");
    if(!nmode)
        raise "fail:missing mode";
    while(tl modes != nil)
        modes = tl modes;
    probe = hd modes == "probe";
    if(hd modes == "measure"){
        probe = 1;
        measure(input,output);
        return;
    }
    reset();
    guest := hd modes == "guest";
    if(guest)
        begin();
    header := array[4] of byte;
    while(receive(input, header)){
        n := int decode(header);
        if(n < 1 || n > Limit+13+guest*Limit)
            return;
        body := array[n] of byte;
        if(!receive(input, body))
            return;
        status: int;
        payload: array of byte;
        if(guest)
            (status,payload) = drive(body);
        else
            (status,payload) = request(body);
        reply := array[8+len payload] of byte;
        put(reply,0,big (4+len payload),4);
        put(reply,4,big status,4);
        if(len payload > 0)
            reply[8:] = payload;
        for(p := 0; p < len reply;){
            nw := sys->write(output, reply[p:], len reply-p);
            if(nw <= 0)
                return;
            p += nw;
        }
    }
}

reset()
{
    lastid = 0;
    graph();
    clock = ref Document(array of byte "clock", R|O, ref Lease(nil,0), number(big 1, 8), big 1);
    hello := ref Document(array of byte "hello", R|O, ref Lease(nil,0), array of byte "hello\n", big 1);
    notes = ref Document(array of byte "notes", R|W|O, ref Lease(nil,0), nil, big 1);
    docs = array[] of {clock, hello, notes};
    opens = array[8] of ref Cursor;

    if(probe)
        notes.grant |= Delegate;
}

micros(fd: ref Sys->FD): big
{
    buf := array[32] of byte;
    n := sys->pread(fd,buf,len buf,big 0);
    if(n <= 0)
        raise "fail:timer";
    return big string buf[:n];
}

measure(input,output: ref Sys->FD)
{
    timer := sys->open("#c/time",Sys->OREAD);
    if(timer == nil)
        raise "fail:timer";
    bodies := array[1024] of array of byte;
    count := 0;
    size := array[4] of byte;
    while(receive(input,size)){
        n := int decode(size);
        if(n < 1 || n > Limit+13)
            raise "fail:invalid batch";
        if(count == len bodies){
            more := array[2*count] of array of byte;
            more[0:] = bodies;
            bodies = more;
        }
        body := array[n] of byte;
        if(!receive(input,body))
            raise "fail:truncated batch";
        bodies[count++] = body;
    }
    for(i := 0; i < 36; i++){
        reset();
        sum := big 0;
        start := micros(timer);
        for(j := 0; j < count; j++){
            (status,reply) := request(bodies[j]);
            sum += big (status + len reply);
            if(len reply)
                sum += big reply[len reply-1];
        }
        elapsed := micros(timer)-start;
        if(elapsed <= big 0)
            raise "fail:clock discontinuity";
        sys->fprint(output,"%bd %bd\n",elapsed * big 1000,sum);
    }
}

include "bytes.b";

acquire(rights: int, name: array of byte): (int, array of byte)
{
    if(len name > 0 && name[0] == byte '/')
        name = name[1:];
    for(i := 0; i < len docs; i++){
        d := docs[i];
        if(!same(d.name, name))
            continue;
        if(!rights || (rights & ~d.grant))
            return (Denied, nil);
        if(!live(d.lease))
            return (Denied, nil);
        return openlease(d, d.lease, rights);
    }
    return (Denied, nil);
}

live(l: ref Lease): int
{
    for(; l != nil; l = l.parent)
        if(l.withdrawn)
            return 0;
    return 1;
}

openlease(d: ref Document, l: ref Lease, rights: int): (int, array of byte)
{
    for(j := 0; j < len opens; j++){
        if(opens[j] != nil)
            continue;
        if(lastid == -1)
            return (Exhausted, nil);
        lastid = int (big lastid + big 1);
        opens[j] = ref Cursor(l, lastid, d, rights, d.revision);
        return (0, number(big lastid, 4));
    }
    return (Exhausted, nil);
}

request(b: array of byte): (int, array of byte)
{
    op := int b[0];
    if(probe && op >= 16 && op <= 23)
        return compare(b);
    case op {
    List =>
        if(len b != 1)
            return (Invalid, nil);
        names := "";
        for(j := 0; j < len docs; j++)
            if(live(docs[j].lease))
                names += string docs[j].name+"\n";
        return (0, array of byte names);
    Open =>
        if(len b < 3)
            return (Invalid, nil);
        return acquire(int decode(b[1:3]), b[3:]);
    Read =>
        if(len b != 17)
            return (Invalid, nil);
    Write =>
        if(len b < 13)
            return (Invalid, nil);
    Stat or Changed or Close =>
        if(len b != 5)
            return (Invalid, nil);
    * =>
        return (Unsupported, nil);
    }

    id := word(b,1);
    for(i := 0; i < len opens; i++)
        if(opens[i] != nil && opens[i].id == id)
            break;
    if(op == Close){
        if(i < len opens)
            opens[i] = nil;
        return (0, nil);
    }
    if(i == len opens)
        return (Stale, nil);

    arg := big 0;
    if(len b >= 13)
        arg = decode(b[5:13]);
    if(op == Read)
        return access(op,opens[i],arg,decode(b[13:]),nil);
    if(op == Write)
        return access(op,opens[i],arg,big 0,b[13:]);
    return access(op,opens[i],arg,big 0,nil);
}

access(op: int, c: ref Cursor, arg, count: big, data: array of byte): (int,array of byte)
{
    if(!live(c.lease))
        return (Stale, nil);
    d := c.doc;
    case op {
    Stat =>
        info := array[24] of {* => byte 0};
        put(info,0,big len d.data,8);
        put(info,8,d.revision,8);
        put(info,16,big c.rights,2);
        return (0, info);
    Changed =>
        if(!(c.rights & O))
            return (Denied, nil);
        changed := c.seen != d.revision;
        c.seen = d.revision;
        return (0, number(big changed, 1));
    Read =>
        if(!(c.rights & R))
            return (Denied, nil);
        offset := arg;
        if(offset < big 0 || offset > big len d.data)
            return (Invalid, nil);
        n := len d.data - int offset;

        if(count < big n)
            n = int count;
        if(!n)
            return (0, nil);
        return (0, d.data[int offset:int offset+n]);
    Write =>
        if(!(c.rights & W))
            return (Denied, nil);
        expected := arg;
        if(expected != big 0 && expected != d.revision)
            return (Conflict, nil);

        if(same(data, d.data))
            return (0, nil);
        if(d.revision == big -1)
            return (Exhausted, nil);
        # The ordered loop is the only writer. Both documents commit together.
        d.data = data;
        d.revision++;
        clock.data = number(d.revision, 8);
        clock.revision = d.revision;
        return (0, nil);
    }
    return (Unsupported, nil);
}

include "profiles.b";
include "guest.b";
