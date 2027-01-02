# Private fixture mode. The supervisor delivers one actor's turn at a time.
# Only Call carries guest-controlled data. A turn owns any unfinished upload.
Scope: adt {
    grants: array of ref Lease;
    masks: array of int;
    handles: array of ref Cursor;
    last: int;
};

Upload: adt {
    handle: int;
    expected: big;
    used: int;
    data: array of byte;
};

scopes: array of ref Scope;
active: ref Scope;
pending: ref Upload;
published: ref Document;
turn: int;

begin()
{
    scopes = array[5] of ref Scope;
    for(i := 1; i < len scopes; i++)
        scopes[i] = ref Scope(array[2] of ref Lease,array[2] of int,array[8] of ref Cursor,0);
    notes.name = array of byte "project/notes";
    published = ref Document(array of byte "mnt/parent/song",R|O,ref Lease(nil,0),nil,big 1);
    docs = array[] of {notes,published};
    scopes[1].grants[0] = notes.lease;
    scopes[1].masks[0] = R|W|O|Delegate;
    mount(1,2,R|W|O|Delegate);
    mount(1,3,R|W|O);
    mount(2,4,R|O);
}

mount(parent,child,mask: int)
{
    src := scopes[parent];
    if(src.grants[0] == nil || !live(src.grants[0]) || !mask || ((mask|Delegate)&~src.masks[0]))
        raise "fail:invalid mount";
    scopes[child].grants[0] = ref Lease(src.grants[0],0);
    scopes[child].masks[0] = mask;
}

event(code: int)
{
    case code {
    0 => ;
    1 => scopes[2].grants[0].withdrawn = 1;
    2 => mount(1,2,R|W|O|Delegate);
    3 or 4 or 6 =>
        receiver := instances[0];
        if(route(receiver,receiver.revision,1+(code==4)) != 0)
            raise "fail:route";
        count := 0;
        for(i := 0; i < len instances; i++)
            count += instances[i].source == 1;
        data := array of byte ("inputs 0 outputs "+string count);
        if(!same(data,published.data)){
            published.data = data;
            published.revision++;
        }
        if(code == 3){
            scopes[2].grants[1] = ref Lease(published.lease,0);
            scopes[2].masks[1] = R|O;
        }
    5 =>
        scopes[3].grants[1] = ref Lease(published.lease,0);
        scopes[3].masks[1] = R|O;
    7 => scopes[2].grants[1].withdrawn = 1;
    * => raise "fail:unknown event";
    }
}

drive(b: array of byte): (int,array of byte)
{
    case int b[0] {
    1 =>
        if(active != nil || len b != 7 || word(b,1) != turn)
            return (Invalid,nil);
        actor := int b[5];
        if(actor == 0 || actor >= len scopes)
            return (Invalid,nil);
        event(int b[6]);
        active = scopes[actor];
        opens = active.handles;
        lastid = active.last;
        rx := array[80] of {* => byte 0};
        put(rx,0,big turn,4);
        rx[12] = byte 5;
        rx[16] = byte 1;
        put(rx,28,big turn,4);
        if(!tick(rx))
            return (Invalid,nil);
        return (0,rx);
    2 =>
        if(active == nil || len b < 25 || len b > 1029)
            return (Invalid,nil);
        cap := word(b,1);
        if(cap < 1 || cap > 4194304)
            return (Invalid,nil);
        (s,out) := call(b[5:],cap);
        if(len out > cap)
            return (Exhausted,nil);
        return (s,out);
    3 =>
        if(active == nil)
            return (Invalid,nil);
        # Check framing independently before releasing this turn.
        for(at := 1; at < len b;){
            if(len b-at < 16)
                return (Invalid,nil);
            n := word(b,at+4);
            if(n < 0 || n > len b-at-8)
                return (Invalid,nil);
            at += (8+n+15)&~15;
            if(at > len b)
                return (Invalid,nil);
        }
        active.last = lastid;
        pending = nil;
        active = nil;
        turn++;
        return (0,nil);
    }
    return (Invalid,nil);
}

named(op: int,name: array of byte,arg: big,cap: int): (int,array of byte)
{
    if(len name && name[0] == byte '/')
        name = name[1:];
    names := "";
    for(i := 0; i < len docs; i++){
        grant := active.grants[i];
        if(grant == nil || !live(grant))
            continue;
        d := docs[i];
        if(op == 1){
            if(!same(name,d.name))
                continue;
            if(cap < 8)
                return (Invalid,nil);
            if(arg <= big 0 || arg > big 65535 || (int arg & ~active.masks[i]))
                return (Denied,nil);
            (s,id) := openlease(d,grant,int arg);
            if(s != 0)
                return (s,nil);
            handle := array[8] of {* => byte 0};
            handle[0:] = id;
            handle[4] = byte 1;
            return (0,handle);
        }
        path := d.name;
        if(len name){
            if(len name >= len path || path[len name] != byte '/' || !same(name,path[:len name]))
                continue;
            path = path[len name+1:];
        }
        for(j := 0; j < len path && path[j] != byte '/'; j++)
            ;
        names += string path[:j]+"\n";
    }
    if(names == "")
        return (Absent,nil);
    return (0,array of byte names);
}

call(b: array of byte, cap: int): (int,array of byte)
{
    op := word(b,0);
    id := word(b,4);
    gen := word(b,8);
    arg := decode(b[12:20]);
    data := b[20:];
    if(op == 1 || op == 7 || op == 8){
        if(id || gen)
            return (Invalid,nil);
        if(op == 8){
            if(cap < 16)
                return (Invalid,nil);
            return match(data);
        }
        return named(op,data,arg,cap);
    }
    for(i := 0; i < len opens; i++)
        if(gen == 1 && opens[i] != nil && opens[i].id == id)
            break;
    if(op == 6){
        if(i < len opens)
            opens[i] = nil;
        return (0,nil);
    }
    if(i == len opens || !live(opens[i].lease))
        return (Stale,nil);
    c := opens[i];
    d := c.doc;
    case op {
    2 =>
        if(cap < 24)
            return (Invalid,nil);
        return access(Stat,c,big 0,big 0,nil);
    3 => return access(Read,c,arg,big cap,nil);
    4 => return access(Write,c,arg,big 0,data);
    5 =>
        (s,changed) := access(Changed,c,big 0,big 0,nil);
        if(s != 0)
            return (s,nil);
        return (int changed[0],nil);
    9 =>
        if(cap < 16)
            return (Exhausted,nil);
        (rc,page) := access(Read,c,arg,big (cap-16),nil);
        if(rc != 0)
            return (rc,nil);
        if(cap == 16 && arg < big len d.data)
            return (Exhausted,nil);
        out := array[16+len page] of byte;
        put(out,0,d.revision,8);
        put(out,8,big len d.data,8);
        if(len page)
            out[16:] = page;
        return (0,out);
    10 =>
        if(!(c.rights&W))
            return (Denied,nil);
        if(arg != big 0 && arg != d.revision)
            return (Conflict,nil);
        if(len data <= 8)
            return (Invalid,nil);
        at := word(data,0);
        total := word(data,4);
        if(total > 4194304 || total < 0)
            return (Exhausted,nil);
        if(total <= 1004 || at < 0 || at >= total)
            return (Invalid,nil);
        n := total-at;
        if(n > 996)
            n = 996;
        if(n != len data-8)
            return (Invalid,nil);
        if(!at)
            pending = ref Upload(id,arg,0,array[total] of byte);
        if(pending == nil || pending.handle != id || pending.expected != arg ||
           len pending.data != total || pending.used != at)
            return (Invalid,nil);
        pending.data[at:] = data[8:];
        pending.used += n;
        if(pending.used < total)
            return (0,nil);
        data = pending.data;
        pending = nil;
        return access(Write,c,arg,big 0,data);
    }
    return (Unsupported,nil);
}
