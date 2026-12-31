#ifndef FE_RAYLIB_INC_SYS_STAT_H
#define FE_RAYLIB_INC_SYS_STAT_H

struct stat {
    int st_mode;
    long st_size;
    long st_mtime;
};
#define S_ISREG(m) (((m) & 0170000) == 0100000)
#define S_ISDIR(m) (((m) & 0170000) == 0040000)
int stat(const char *path, struct stat *buf);
int mkdir(const char *path, int mode);

#endif
