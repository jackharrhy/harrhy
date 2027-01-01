#define _POSIX_C_SOURCE 200809L
#include "../../../sdk/lua/cartridge.c"
#include <assert.h>
#include <time.h>

static double now_us(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC,&t);
    return 1e6*t.tv_sec+t.tv_nsec*.001;
}
int main(int argc,char **argv) {
    assert(argc==2 || argc==3);
    int instances=argc==3?50:1;
    char src[65536];
    FILE *f=fopen(argv[1],"rb");
    assert(f);
    int size=(int)fread(src,1,sizeof(src),f);
    fclose(f);
    Game *pool[50];
    for(int i=0;i<instances;i++){
        pool[i]=cj_open_game(src,size);
        assert(pool[i]);
    }
    int repetitions=250/instances;
    Game *g;
    Cmd out[2048];
    uint32_t v=0;
    int count=0;
    for(int i=-2;i<21;i++) {
        double t=now_us();
        for(int j=0;j<repetitions;j++) for(int k=0;k<instances;k++) {
            g=pool[k];
            count=cj_frame(g,out,2048,&v,1.25f,0,0,0,0,0);
            assert(count>0);
        }
        if(i>=0) printf("%.6f ",(now_us()-t)/repetitions);
    }
    printf("%d\n",count);
    for(int i=0;i<instances;i++)cj_close_game(pool[i]);
    const char *tests[]={"return {draw=function() while true do end end}",
        "return {draw=function() cj.graphics.circle(1,1,3000,0) end}",
        "return {draw=function() os.execute('') end}"};
    for(int i=0;i<3;i++) {
        g=cj_open_game(tests[i],(int)strlen(tests[i]));
        assert(g && cj_frame(g,out,2048,&v,0,0,0,0,0,0)<0);
        cj_close_game(g);
    }
}
