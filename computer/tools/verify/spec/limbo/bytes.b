receive(fd: ref Sys->FD, buf: array of byte): int
{
    for(p := 0; p < len buf;){
        nr := sys->read(fd, buf[p:], len buf-p);
        if(nr <= 0)
            return 0;
        p += nr;
    }
    return 1;
}

number(x: big, n: int): array of byte
{
    a := array[n] of byte;
    put(a,0,x,n);
    return a;
}

put(a: array of byte, at: int, x: big, n: int)
{
    for(i := 0; i < n; i++){
        a[at+i] = byte x;
        x >>= 8;
    }
}

decode(a: array of byte): big
{
    x := big 0;
    for(i := len a-1; i >= 0; i--)
        x = (x<<8) | big a[i];
    return x;
}

same(a, b: array of byte): int
{
    if(len a != len b)
        return 0;
    for(i := 0; i < len a; i++)
        if(a[i] != b[i])
            return 0;
    return 1;
}
