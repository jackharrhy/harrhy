#ifndef FE_RAYLIB_INC_FCNTL_H
#define FE_RAYLIB_INC_FCNTL_H

/* Parse-only POSIX fcntl declarations for unused rcore_memory kbhit(). */
enum {
    F_GETFL = 3,
    F_SETFL = 4,
    O_NONBLOCK = 8
};
int fcntl(int fd, int cmd, ...);

#endif
