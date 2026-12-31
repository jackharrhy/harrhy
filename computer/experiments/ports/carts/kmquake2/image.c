/* Decode the original files with Blendo's bundled image codecs. */
#include <stdlib.h>
#include <stdio.h>
#define STBI_NO_STDIO
#define STBI_ONLY_JPEG
#define STBI_ONLY_PNG
#define STB_IMAGE_IMPLEMENTATION
#include "include/stb/stb_image.h"
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "include/stb/stb_image_write.h"

extern int FS_LoadFile(const char *, void **);
extern void FS_FreeFile(void *);
extern unsigned char *saveshotdata;
void R_LoadPNG(char *name, unsigned char **out, int *width, int *height) {
    unsigned char *p = NULL;
    int w, h;
    int n = FS_LoadFile(name, (void **)&p);
    *out = NULL;
    if (n <= 0 || !p)
        return;
    *out = stbi_load_from_memory(p, n, &w, &h, NULL, 4);
    FS_FreeFile(p);
    if (!*out)
        return;
    if (width)
        *width = w;
    if (height)
        *height = h;
}
void R_LoadJPG(char *name, unsigned char **out, int *w, int *h) {
    R_LoadPNG(name, out, w, h);
}
void R_ScaledScreenshot(char *name) {
    (void)name;
}
extern void R_ScreenShot_TGA(int);
void R_ScreenShot_JPG(int silent) {
    R_ScreenShot_TGA(silent);
}
void R_ScreenShot_PNG(int silent) {
    R_ScreenShot_TGA(silent);
}
