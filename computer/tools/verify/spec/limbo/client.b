# A Dis client. Its only connection to a ComputerJack service is a byte stream.
implement Editor;
include "sys.m";
sys: Sys;
Editor: module { init: fn(); };
input,output: ref Sys->FD;

include "bytes.b";

rpc(op: int, bytes: array of byte, expected: int): array of byte
{
    message := array[5+len bytes] of byte;
    put(message,0,big (1+len bytes),4);
    message[4] = byte op;
    message[5:] = bytes;
    for(i := 0; i < len message;){
        n := sys->write(output,message[i:],len message-i);
        if(n <= 0)
            raise "fail:write";
        i += n;
    }
    hdr := array[8] of byte;
    if(!receive(input,hdr))
        raise "fail:reply";
    size := int decode(hdr[:4])-4;
    if(int decode(hdr[4:]) != expected || size < 0 || size > 4096 || (expected && size))
        raise "fail:status";
    result := array[size] of byte;
    if(!receive(input,result))
        raise "fail:truncated";
    return result;
}

open(name: string, rights: int): array of byte
{
    path := array of byte name;
    body := array[2+len path] of byte;
    put(body,0,big rights,2);
    body[2:] = path;
    h := rpc(2,body,0);
    if(len h != 4 || decode(h)==big 0)
        raise "fail:open";
    return h;
}

revision(h: array of byte): big
{
    info := rpc(3,h,0);
    if(len info != 24)
        raise "fail:stat";
    return decode(info[8:16]);
}

read(h: array of byte): array of byte
{
    q := array[16] of {* => byte 0};
    q[0:] = h;
    put(q,12,big 4096,4);
    return rpc(4,q,0);
}

save(h: array of byte, rev: big, value: array of byte, status: int)
{
    q := array[12+len value] of byte;
    q[0:] = h;
    put(q,4,rev,8);
    q[12:] = value;
    rpc(5,q,status);
}

init()
{
    sys = load Sys Sys->PATH;
    input = sys->open("#c/hoststdin",Sys->OREAD);
    output = sys->open("#c/hoststdout",Sys->OWRITE);
    a := open("notes",3);
    b := open("notes",7);
    watch := open("clock",5);
    base := revision(b);
    first := array of byte "track A\n";
    save(a,base,first,0);
    # Editor B has the old revision. Keep A's bytes when retrying.
    save(b,base,array of byte "track B\n",-5);
    if(!same(rpc(6,b,0),number(big 1,1)))
        raise "fail:notification";
    now := revision(b);
    value := read(b);
    if(!same(value,first) || now != base+big 1)
        raise "fail:lost edit";
    both := array of byte (string value+"track B\n");
    save(b,now,both,0);
    if(!same(read(a),both) || decode(read(watch)) != now+big 1)
        raise "fail:divergent state";
    rpc(7,a,0);
    rpc(7,b,0);
    rpc(7,watch,0);
    sys->fprint(sys->open("#c/hoststderr",Sys->OWRITE),"committed %d bytes at revision %bd\n",len both,now+big 1);
}
