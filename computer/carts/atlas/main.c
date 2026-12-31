#include "fe_posix.h"
#ifdef FB_CART_PLUGIN
#include <stdlib.h>
#include <stdio.h>
#include <sys/stat.h>
#include <limits.h>
static int local(char *out,const char *name){
    const char *folder=getenv("ATLAS_SESSION");
    if(!folder || folder[0]!='/') return 0;
    int n=snprintf(out,PATH_MAX,"%s/%s",folder,name);
    return n>0 && n<PATH_MAX;
}
void atlas_event(int kind,int x,int y,int wheel){
    char path[PATH_MAX];
    if(!local(path,"events"))return;
    FILE *f=fopen(path,"a");
    if(f){fprintf(f,"%d %d %d %d\n",kind,x,y,wheel);fclose(f);}
}
int atlas_read(void *dest,unsigned n){
    static unsigned long long previous;
    char path[PATH_MAX];
    struct stat st;
    if(!local(path,"panel")||stat(path,&st)||st.st_size!=n||previous==st.st_ino)return 0;
    FILE *f=fopen(path,"rb");
    if(!f)return 0;
    int ok=fread(dest,1,n,f)==n;
    fclose(f);
    if(ok)previous=st.st_ino;
    return ok;
}
#else
void atlas_event(int kind,int x,int y,int wheel){(void)kind;(void)x;(void)y;(void)wheel;}
int atlas_read(void *dest,unsigned n){(void)dest;(void)n;return 0;}
#endif
