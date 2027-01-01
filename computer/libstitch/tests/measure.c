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
int main(int argc,char **argv) {
    assert(argc==2);
    FILE *file=fopen(argv[1],"rb");
    assert(file);
    uint8_t data[65535],edit[65535];
    unsigned n=(unsigned)fread(data,1,sizeof data,file);
    fclose(file);
    st_project *p=st_open(data,n);
    assert(p);
    st_view v={0};v.octave=4;
    assert(st_point(p,&v,1040,700,85,42));
    assert(st_edit(p,&v,-1));
    assert(st_data(p,edit,sizeof edit)==n && memcmp(data,edit,n));
    assert(st_replace(p,data,n));
    assert(st_data(p,edit,sizeof edit)==n && !memcmp(data,edit,n));
    float buf[256];
    double times[8192],rebuild[128];
    st_play(p,1);
    for(int i=0;i<512;i++)st_render(p,buf,128);
    int late=0;
    for(int i=0;i<8192;i++){
        if(!(i%64)) {
            double start=now();
            assert(st_edit(p,&v,-1));
            rebuild[i/64]=now()-start;
        }
        double t=now();
        st_render(p,buf,128);
        times[i]=now()-t;
        late+=times[i]>1e6*128/48000;
        for(int j=0;j<256;j++)assert(isfinite(buf[j]));
    }
    qsort(times,8192,sizeof(double),cmp);
    qsort(rebuild,128,sizeof(double),cmp);
    printf("us per 128 frames p50 %.2f p99 %.2f max %.2f late %d/8192; publish p50 %.2f p99 %.2f\n",
           times[4096],times[8110],times[8191],late,rebuild[64],rebuild[126]);
    st_close(p);
}
