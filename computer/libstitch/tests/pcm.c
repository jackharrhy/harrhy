#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include "../stitch.h"

int main(int argc, char **argv) {
    assert(argc == 3);
    FILE *f = fopen(argv[1], "rb");
    assert(f);
    fseek(f,0,SEEK_END);
    long size = ftell(f);
    assert(size>0 && size<=16*1024*1024);
    rewind(f);
    unsigned char *data = malloc(size);
    assert(data);
    unsigned n = (unsigned)fread(data,1,size,f);
    assert(n==size);
    fclose(f);
    st_project *d = st_open(data, n);
    free(data);
    assert(d);
    st_play(d, 1);
    f = fopen(argv[2], "wb");
    assert(f);
    for (int i=0; i<1024; i++) {
        float buf[256];
        st_render(d, buf, 128);
        assert(fwrite(buf, sizeof buf, 1, f)==1);
    }
    fclose(f);
    st_close(d);
}
