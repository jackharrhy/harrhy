#ifndef FE_RAYLIB_INC_DIRENT_H
#define FE_RAYLIB_INC_DIRENT_H

/* Parse-only POSIX dirent declarations for unused Raylib directory helpers. */
typedef struct dir_handle DIR;
struct dirent {
    char d_name[256];
    int d_type;
};
enum {
    DT_DIR = 4,
    DT_REG = 8
};
DIR *opendir(const char *name);
struct dirent *readdir(DIR *dirp);
int closedir(DIR *dirp);

#endif
