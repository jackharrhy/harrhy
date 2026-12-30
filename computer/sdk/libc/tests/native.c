/* Only the test runner may use the host allocator. qualify lives in a separate
   shared object so that the tested memory primitives resolve to the SDK. */
#include <stdio.h>
#include <stdlib.h>
int qualify(unsigned char *arena, unsigned iterations);
int main(void) {
    unsigned char *arena = malloc((size_t)2147483648U);
    int line;
    if (!arena) return 2;
    line = qualify(arena, 50000U);
    free(arena);
    if (line) fprintf(stderr, "qualify.c failure at line %d\n", line);
    return line != 0;
}
