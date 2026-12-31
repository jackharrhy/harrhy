#ifndef FE_RAYLIB_INC_UNISTD_H
#define FE_RAYLIB_INC_UNISTD_H

#include <stddef.h>

enum {
    STDIN_FILENO = 0,
    F_OK = 0
};
int chdir(const char *path);
char *getcwd(char *buf, size_t size);
int access(const char *path, int mode);
int usleep(unsigned int usec);

#endif
