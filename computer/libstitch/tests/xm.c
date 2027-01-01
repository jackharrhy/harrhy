#include "../stitch.h"
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <assert.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
static double now(void) {
    LARGE_INTEGER t,hz;
    QueryPerformanceFrequency(&hz);
    QueryPerformanceCounter(&t);
    return (double)t.QuadPart*1e6/hz.QuadPart;
}
#else
#include <time.h>
static double now(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC,&t);
    return 1e6*t.tv_sec+t.tv_nsec*0.001;
}
#endif
static int cmp(const void *a,const void *b) {
    double x=*(const double*)a,y=*(const double*)b;
    return (x>y)-(x<y);
}
// Use the same document, sample clock and warmed callbacks in both graphs.
// Alternate the first renderer every block. Verify PCM before timing edits.
enum { N = 86087, WARM = 512 };
static double times_us[2][N];
static void report(const char *name,double *t,int n) {
    qsort(t,n,sizeof(double),cmp);
    int late=0;
    for(int i=0;i<n;i++) late+=t[i]>1e6*128/48000;
    printf("%s us p50 %.2f p95 %.2f p99 %.2f max %.2f above-quantum %d/%d\n",
      name,t[n/2],t[n*95/100],t[n*99/100],t[n-1],late,n);
}
int main(int argc,char **argv) {
    assert(argc==2);
    FILE *f=fopen(argv[1],"rb");assert(f);
    fseek(f,0,SEEK_END);long size=ftell(f);rewind(f);
    assert(size>0 && size<=16*1024*1024);
    uint8_t *src=malloc(size),*edit=malloc(size+65536);
    assert(src && edit && fread(src,1,size,f)==(size_t)size);fclose(f);
    st_project *p[2]={st_open_full(src,(uint32_t)size),st_open(src,(uint32_t)size)};
    assert(p[0] && p[1]);
    st_play(p[0],1);st_play(p[1],1);
    float buf[2][256],scope[64+4*256];
    float peak=0;
    double taps[N * 128 / 1600 + 1];
    float lane_peak=0;
    int displays=0;
    for(int i=0;i<N;i++){
        for(int j=0;j<2;j++){
            int k=(i+j)&1;
            double start=now();
            st_render(p[k],buf[k],128);
            times_us[k][i]=now()-start;
        }
        assert(!memcmp(buf[0],buf[1],sizeof buf[0]));
        for(int j=0;j<256;j++) {
            assert(isfinite(buf[1][j]));
            peak=fmaxf(peak,fabsf(buf[1][j]));
        }
        // Emulate the 30 Hz host clock independently of 128-frame pulls.
        if((i+1)*128 >= (displays+1)*1600) {
            double start=now();
            assert(st_monitor(p[1],scope,256)==256);
            st_scope_begin(p[1]);
            for(int lane=0;lane<10;lane++) {
                assert(st_scope(p[1],lane,scope,100)==100);
                if(lane_peak==0) for(int x=0;x<200;x++) lane_peak=fmaxf(lane_peak,fabsf(scope[x]));
            }
            taps[displays++]=now()-start;
        }
    }
    assert(peak>0 && lane_peak>0);
    printf("exact %d frames peak %.6f\n",128*N,peak);
    report("full",times_us[0]+WARM,N-WARM);
    report("live",times_us[1]+WARM,N-WARM);
    report("FFT+10scopes",taps,displays);
    st_view v={0};v.field=4;
    st_info(p[1],&v);
    printf("order after restart %d\n",v.order);
    assert(v.order==43);
    double changes[32];
    for(int i=0;i<32;i++) {
        double start=now();
        assert(st_edit(p[1],&v,-1));
        changes[i]=now()-start;
        unsigned n=st_data(p[1],edit,(uint32_t)size+65536);
        assert(n && n<=size+65536 && (n!=size || memcmp(edit,src,size)));
        if(!i){st_project *copy=st_open(edit,n);assert(copy);st_close(copy);}
        for(int j=0;j<32;j++)st_render(p[1],buf[1],128);
        assert(st_replace(p[1],src,(uint32_t)size));
        assert(st_data(p[1],edit,(uint32_t)size)==size && !memcmp(edit,src,size));
        for(int j=0;j<32;j++)st_render(p[1],buf[1],128);
    }
    report("document-edit",changes,32);
    st_close(p[0]);st_close(p[1]);free(src);free(edit);
}
