#include "../stitch.h"
#include <stdio.h>
#include <stdlib.h>
#include <assert.h>
#include <string.h>
#include <math.h>
int main(int argc,char **argv) {
    assert(argc==3);
    FILE *file=fopen(argv[1],"rb");
    assert(file);
    uint8_t data[65535];
    unsigned n=(unsigned)fread(data,1,sizeof data,file);
    fclose(file);
    st_project *a=st_open(data,n);
    assert(a);
    n=st_data(a,data,sizeof data);
    assert(n<=sizeof data && !memcmp(data,"PAT1",4));
    file=fopen(argv[2],"wb"); assert(file && fwrite(data,1,n,file)==n); fclose(file);
    st_project *b=st_open(data,n);
    assert(b && !st_open(data,n-1));
    st_play(a,1);st_play(b,1);
    float x[256],y[256],peak=0;
    for(int i=0;i<5000;i++) {
        unsigned frames=i%13==0?17:128;
        st_render(a,x,frames);
        st_render(b,y,frames);
        assert(!memcmp(x,y,frames*2*sizeof(float)));
        for(unsigned j=0;j<2*frames;j++) {
            assert(isfinite(x[j]));
            peak=fmaxf(peak,fabsf(x[j]));
        }
    }
    assert(peak>0.0001f);
    st_close(a);st_close(b);
    a=st_open(data,n);
    b=st_open(data,n);
    assert(a && b);
    st_play(a,1); st_play(b,1);
    float wide[1024],split[1024];
    for(int i=0;i<256;i++) {
        st_render(a,wide,512);
        for(int j=0;j<4;j++)st_render(b,split+j*256,128);
        if(memcmp(wide,split,sizeof wide)) {
            fprintf(stderr,"512-frame playback diverged at block %d\n",i);
            return 2;
        }
    }
    st_close(a);st_close(b);
    printf("5000 identical pulls, peak %.5f, %u document bytes\n",peak,n);
}
