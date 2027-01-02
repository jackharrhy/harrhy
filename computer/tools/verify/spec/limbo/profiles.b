# Private comparison operations. All offsets are into a complete request.
word(b: array of byte, i: int): int
{
    return int b[i] | int b[i+1]<<8 | int b[i+2]<<16 | int b[i+3]<<24;
}

finite(b: array of byte, i, end: int): int
{
    for(; i < end; i += 4)
        if((word(b,i)&16r7f800000) == 16r7f800000)
            return 0;
    return 1;
}

text(p: array of byte): int
{
    if(len p < 1 || len p > 64)
        return 0;
    for(i := 0; i < len p;){
        a := int p[i++];
        if(a < 32 || a == 127)
            return 0;
        if(a < 128)
            continue;
        if(a < 16rc2 || a > 16rf4 || i == len p)
            return 0;
        b := int p[i];
        if((a == 16rc2 && b < 16ra0) || (a == 16re0 && b < 16ra0) ||
           (a == 16red && b >= 16ra0) || (a == 16rf0 && b < 16r90) ||
           (a == 16rf4 && b > 16r8f))
            return 0;
        count := 1 + (a >= 16re0) + (a >= 16rf0);
        for(j := 0; j < count; j++)
            if(i >= len p || (int p[i++] & 16rc0) != 16r80)
                return 0;
    }
    return 1;
}

tick(b: array of byte): int
{
    if(len b < 72 || word(b,0) != word(b,28) || word(b,16) != 1 ||
       (word(b,8)|word(b,20)|word(b,24)|word(b,32)|word(b,36)) != 0 ||
       !finite(b,56,72))
        return 0;
    dt := word(b,12);
    if(dt < 1 || dt > 30)
        return 0;
    if(len b == 72)
        return 1;
    if(len b < 80 || len b > 15440 || word(b,72) != len b-80)
        return 0;
    prev := 0;
    for(i := 80; i < len b;){
        if(len b-i < 16)
            return 0;
        n := word(b,i+4);
        stamp := word(b,i+8);
        seq := word(b,i+12);
        if(n < 0 || n > len b-i-16 || stamp < 0 || stamp > (dt*1000000+299)/300 ||
           !seq || (prev && seq-prev <= 0))
            return 0;
        prev = seq;
        p := i+16;
        case word(b,i) {
        2 =>
            if(!text(b[p:p+n]))
                return 0;
        3 =>
            if(n != 32 || !finite(b,p,p+24) || word(b,p+28) < 0 || word(b,p+28) > 4)
                return 0;
        * => return 0;
        }
        i = (p+n+15)&~15;
        if(i > len b)
            return 0;
        for(j := p+n; j < i; j++)
            if(b[j] != byte 0)
                return 0;
    }
    return 1;
}

match(b: array of byte): (int, array of byte)
{
    if(len b != 48)
        return (Invalid,nil);
    kind := word(b,4);
    if(word(b,0) != 1 || word(b,24) != 2 || kind != word(b,28))
        return (Unsupported,nil);
    x := word(b,8);
    y := word(b,12);
    hz := word(b,16);
    a := word(b,20);
    w := word(b,32);
    h := word(b,36);
    rate := word(b,40);
    r := word(b,44);
    flags := a&r;
    if(!flags || hz <= 0 || rate <= 0)
        return (Unsupported,nil);
    case kind {
    1 =>
        if(x != 48000 || w != x || y != 2 || h != y || ((a|r)&~33) ||
           (hz != 50 && hz != 400) || (rate != 50 && rate != 400))
            return (Unsupported,nil);
        if(flags&32)
            flags = 32;
    0 =>
        if(x<=0 || y<=0 || w<=0 || h<=0 || (a&~31) || (r&~15) ||
           ((a&16) && (a!=18 || x>w || y>h)))
            return (Unsupported,nil);
        if(x>w || y>h){
            if(big x*big h > big y*big w){
                y = int (big y*big w/big x);
                x = w;
            }else{
                x = int (big x*big h/big y);
                y = h;
            }
        }
        if(!x || !y)
            return (Unsupported,nil);
        if((flags&2) && !((x|y)&1))
            flags = 2;
        else if(flags&1)
            flags = 1;
        else
            return (Unsupported,nil);
    * => return (Unsupported,nil);
    }
    if(hz > rate)
        hz = rate;
    result := array[16] of byte;
    put(result,0,big x,4);
    put(result,4,big y,4);
    put(result,8,big hz,4);
    put(result,12,big flags,4);
    return (0,result);
}

Instance: adt {
    revision: big;
    source: int;
};
instances: array of ref Instance;
views: array of ref Instance;
nviews: int;

graph()
{
    instances = array[2] of ref Instance;
    for(i := 0; i < len instances; i++)
        instances[i] = ref Instance(big 1,0);
    views = array[8] of ref Instance;
    nviews = 0;
}

route(inst: ref Instance, expected: big, source: int): int
{
    if(expected != inst.revision)
        return Conflict;
    case source {
    0 or 1 or 2 =>
        if(inst.source != source){
            if(inst.revision == big -1)
                return Exhausted;
            inst.source = source;
            inst.revision++;
        }
        return 0;
    3 => return Unsupported;
    4 => return Denied;
    * => return Absent;
    }
}

compare(b: array of byte): (int,array of byte)
{
    op := int b[0];
    if(op == 16){
        if(!tick(b[1:]))
            return (Invalid,nil);
        return (0,b[1:5]);
    }
    if(op == 17)
        return match(b[1:]);
    if(len b != (array[] of {7,5,5,17,5,5})[op-18])
        return (Invalid,nil);
    id := word(b,1);
    if(op == 18 || op == 19){
        for(i := 0; i < len opens; i++){
            c := opens[i];
            if(c == nil || c.id != id || !live(c.lease))
                continue;
            if(op == 19){
                c.lease.withdrawn = 1;
                return (0,nil);
            }
            mask := int decode(b[5:]);
            if(!mask || ((Delegate|mask)&~c.rights))
                return (Denied,nil);
            return openlease(c.doc,ref Lease(c.lease,0),mask);
        }
        return (Stale,nil);
    }
    if(op == 20){
        if(id <= 0 || id > len instances)
            return (Absent,nil);
        if(nviews == len views){
            more := array[2*nviews] of ref Instance;
            more[0:] = views;
            views = more;
        }
        views[nviews++] = instances[id-1];
        return (0,number(big nviews,4));
    }
    if(id <= 0 || id > nviews || views[id-1] == nil)
        return (Stale,nil);
    inst := views[id-1];
    if(op == 21)
        return (route(inst,decode(b[5:13]),word(b,13)),nil);
    if(op == 22){
        out := array[12] of byte;
        put(out,0,inst.revision,8);
        put(out,8,big inst.source,4);
        return (0,out);
    }
    views[id-1] = nil;
    return (0,nil);
}
