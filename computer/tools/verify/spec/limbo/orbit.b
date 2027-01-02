implement Orbit;
include "sys.m";
include "math.m";
sys: Sys;
m: Math;
Orbit: module { init: fn(); };
include "bytes.b";

packet: array of byte;
start,at,mode: int;
width,height: real;
Mint: con int 16rffe8eb54;
Pink: con int 16rff9272ff;
White: con int 16rfff7f0ee;
Muted: con int 16rffa19689;

word(a: array of byte,i: int): int
{
    return int a[i] | int a[i+1]<<8 | int a[i+2]<<16 | int a[i+3]<<24;
}

store(i,n: int)
{
    packet[i]=byte n;
    packet[i+1]=byte (n>>8);
    packet[i+2]=byte (n>>16);
    packet[i+3]=byte (n>>24);
}

# One FGS1 instance transforms the SDK unit rectangle.
stamp(x,y,a,b,c,d: real, ink: int)
{
    store(at+8,m->realbits32(x));
    store(at+12,m->realbits32(y));
    store(at+16,m->realbits32(a));
    store(at+20,m->realbits32(b));
    store(at+24,m->realbits32(c));
    store(at+28,m->realbits32(d));
    store(at+32,ink);
    at+=40;
}

box(x,y,w,h,ink: int)
{
    stamp(real x,real y,real w,0.,0.,real h,ink);
}

line(x,y,u,v,w: real,ink: int)
{
    a:=u-x;
    c:=v-y;
    size:=m->sqrt(a*a+c*c);
    if(size<0.001)
        return;
    b:=-c*w/size;
    d:=a*w/size;
    stamp(x-b*0.5,y-d*0.5,a*1.08,b,c*1.08,d,ink);
}

# Five-row lettering keeps labels legible at small sizes.
label(x,y,size,ink: int,s: string)
{
    chars:="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ:/- ";
    glyphs:=array[] of {16r7b6f,16r2c97,16r73e7,16r73cf,16r5bc9,16r79cf,16r79ef,16r7249,16r7bef,16r7bcf,
        16r7bed,16r6bae,16r7927,16r6b6e,16r79e7,16r79e4,16r796f,16r5bed,16r7497,16r124f,
        16r5bad,16r4927,16r5fed,16r5ffd,16r7b6f,16r7be4,16r7b7b,16r7bab,16r79cf,16r7492,
        16r5b6f,16r5b6a,16r5bfd,16r5aad,16r5a92,16r72a7,16r0410,16r12a4,16r01c0,0};
    for(i:=0;i<len s;i++){
        for(j:=0;j<len chars && chars[j]!=s[i];j++)
            ;
        if(j<len glyphs){
            mask:=glyphs[j];
            for(k:=0;k<15;k++)
                if(mask&(1<<(14-k)))
                    box(x+k%3*size,y+k/3*size,size,size,ink);
        }
        x+=4*size;
    }
}

draw(tick:int)
{
    at=start;
    box(0,0,960,540,int 16rff181210);
    box(22,22,636,496,int 16rff100c0a);
    for(i:=0;i<15;i++)
        box(46+i*42,39,1,462,int 16rff27201b);
    for(i=0;i<12;i++)
        box(46,39+i*42,589,1,int 16rff27201b);
    box(46,270,589,1,int 16rff463831);
    box(340,39,1,462,int 16rff463831);
    label(58,52,2,Muted,"XY / 01");
    label(688,48,8,White,"ORBIT");
    label(689,107,2,Mint,"XY / PHASE");
    box(688,143,242,1,int 16rff463831);
    label(688,169,2,Muted,"FREQUENCY RATIO");
    ratios:=array[] of {"2 : 3","3 : 5","5 : 7"};
    for(i=0;i<3;i++){
        y:=201+64*i;
        bg:=int 16rff2a211d;
        fg:=White;
        if(i==mode){bg=Mint;fg=int 16rff181210;}
        box(688,y,242,52,bg);
        label(708,y+16,4,fg,ratios[i]);
        if(i==mode)
            box(898,y+21,10,10,fg);
    }
    label(688,430,2,Muted,"PHASE");
    for(i=0;i<40;i++){
        ink:=int 16rff463831;
        if(i<=tick%240/6)ink=Pink;
        box(688+i*6,458,3,21,ink);
    }
    a:=array[] of {2.,3.,5.};
    b:=array[] of {3.,5.,7.};
    phase:=real (tick%240)*Math->Pi/120.;
    x,y:real;
    for(layer:=0;layer<3;layer++){
        pen:=array[] of {int 16rff443360,Pink,Mint};
        for(i=0;i<=416;i++){
            t:=real i*Math->Pi/208.;
            u:=340.+257.*m->sin(a[mode]*t+phase+0.11*real (2-layer));
            v:=270.+189.*m->sin(b[mode]*t);
            if(i>0)
                line(x,y,u,v,2.,pen[layer]);
            x=u;y=v;
        }
    }
    # Prefix length, command envelope, slab header and instance directory.
    n:=(at-start)/40;
    store(0,((at-4+15)&~15));
    store(8,at-12);
    store(20,at-32);
    store(24,n);
    store(32+16,at-32);
    store(32+888+3*16+8,n);
    for(i=at;i<word(packet,0)+4;i++)
        packet[i]=byte 0;
}

input(rx:array of byte)
{
    if(len rx < 80 || word(rx,72)!=len rx-80)
        raise "fail:input";
    for(i:=80;i<len rx;){
        if(len rx-i<16)
            raise "fail:record";
        n:=word(rx,i+4);
        if(n<0 || n>len rx-i-16)
            raise "fail:size";
        case word(rx,i) {
        5 =>
            if(n!=16 || word(rx,i+16)<=0 || word(rx,i+20)<=0)
                raise "fail:viewport";
            width=real word(rx,i+16);
            height=real word(rx,i+20);
        3 =>
            if(n!=32)
                raise "fail:pointer";
            if(word(rx,i+44)==1){
                x:=m->bits32real(word(rx,i+16))*960./width;
                y:=m->bits32real(word(rx,i+20))*540./height;
                for(j:=0;j<3;j++)
                    if(x>=688. && x<930. && y>=real (201+64*j) && y<real (253+64*j))
                        mode=j;
            }
        }
        i=(i+16+n+15)&~15;
    }
}

init()
{
    sys=load Sys Sys->PATH;
    m=load Math Math->PATH;
    include "header.b";
    start=32+len header;
    packet=array[1<<20] of {* =>byte 0};
    packet[32:]=header;
    store(4,14);
    store(16,1);
    store(28,11);
    width=960.;height=540.;
    fd:=sys->open("#c/hoststdin",Sys->OREAD);
    out:=sys->open("#c/hoststdout",Sys->OWRITE);
    prefix:=array[4] of byte;
    while(receive(fd,prefix)){
        n:=word(prefix,0);
        if(n<80 || n>15440)
            raise "fail:frame";
        rx:=array[n] of byte;
        if(!receive(fd,rx))
            raise "fail:truncated";
        input(rx);
        draw(word(rx,0));
        end:=4+word(packet,0);
        for(i:=0;i<end;){
            sent:=sys->write(out,packet[i:],end-i);
            if(sent<=0)return;
            i+=sent;
        }
    }
}
