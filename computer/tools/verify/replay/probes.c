// Offline short tracker probes. Run separately for each engine and file.
// Capture the final partial block for equality checks, exclude it from timings.
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <xmp.h>
#if defined(_WIN32)
#include <windows.h>
static double scale;
static double now(void) {
    LARGE_INTEGER t;
    QueryPerformanceCounter(&t);
    return t.QuadPart*scale;
}
#define open_graph() LoadLibraryA(".\\graph.dll")
#define symbol(n) GetProcAddress(lib,n)
#else
#include <dlfcn.h>
#include <time.h>
static double now(void) {
#ifdef __APPLE__
    return clock_gettime_nsec_np(CLOCK_UPTIME_RAW)*0.001;
#else
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return 1e6*t.tv_sec+t.tv_nsec*0.001;
#endif
}
#ifdef __APPLE__
#define open_graph() dlopen("./graph.dylib",RTLD_NOW)
#else
#define open_graph() dlopen("./graph.so",RTLD_NOW)
#endif
#define symbol(n) dlsym(lib,n)
#endif

enum { frames=128, samples=256, limit=7500 };
static double costs[limit];
static int cmp(const void *a, const void *b) {
    double x=*(const double*)a, y=*(const double*)b;
    return (x>y)-(x<y);
}
int main(int argc, char **argv) {
    if (argc!=3) return 1;
#ifdef _WIN32
    LARGE_INTEGER freq;
    QueryPerformanceFrequency(&freq);
    scale=1e6/freq.QuadPart;
#endif
    FILE *in=fopen(argv[2],"rb");
    if (!in || fseek(in,0,SEEK_END)) return 2;
    long size=ftell(in);
    if (size<=0) return 2;
    rewind(in);
    char *data=malloc(size);
    if (!data || fread(data,1,size,in)!=(size_t)size) return 2;
    fclose(in);
    int (*render)(float*)=NULL;
    xmp_context x=NULL;
    if (!strcmp(argv[1],"xmp")) {
        x=xmp_create_context();
        if (!x || xmp_load_module_from_memory(x,data,size) || xmp_start_player(x,48000,0)
            || xmp_set_player(x,XMP_PLAYER_INTERP,XMP_INTERP_LINEAR)) return 3;
    } else {
        void *lib=open_graph();
        if (!lib) return 4;
        int (*init)(void*,intptr_t,int)=(void*)symbol("bench_open");
        render=(void*)symbol("bench_render");
        const char *ext=strrchr(argv[2],'.');
        if (!init || !render || !ext || !init(data,size,!strcmp(ext,".xm"))) return 5;
    }
    uint64_t digest=14695981039346656037ULL;
    double total=0;
    int active=0, i=0;
    for (;i<limit;i++) {
        float buf[samples]={0};
        int16_t pcm[samples]={0};
        int ok;
        double start=now();
        if (x) {
            int rc=xmp_play_buffer(x,pcm,sizeof(pcm),1);
            if (rc!=0 && rc!=-XMP_END) return 6;
            ok=rc==0;
            for (int k=0;k<samples;k++) buf[k]=pcm[k]/32768.f;
        } else ok=render(buf);
        double cost=now()-start;
        int audible=0;
        for (int k=0;k<samples;k++) {
            if (!isfinite(buf[k])) return 7;
            uint32_t bits;
            memcpy(&bits,&buf[k],sizeof(bits));
            digest=(digest^bits)*1099511628211ULL;
            audible|=fabsf(buf[k])>1e-6f;
        }
        if (!ok) break;
        active+=audible;
        costs[i]=cost;
        total+=cost;
    }
    if (!i) return 8;
    qsort(costs,i,sizeof(double),cmp);
    printf("%d %d %.5f %.5f %016llx\n",i,active,total/i,costs[i*99/100],(unsigned long long)digest);
    if (x) { xmp_end_player(x); xmp_release_module(x); xmp_free_context(x); }
    free(data);
    return 0;
}
