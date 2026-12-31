#ifndef FE_RAYLIB_INC_TERMIOS_H
#define FE_RAYLIB_INC_TERMIOS_H

/* Parse-only POSIX termios declarations for unused rcore_memory kbhit(). */
struct termios {
    unsigned int c_lflag;
};
enum {
    ICANON = 2,
    ECHO = 8,
    TCSANOW = 0
};
int tcgetattr(int fd, struct termios *termios_p);
int tcsetattr(int fd, int optional_actions, const struct termios *termios_p);

#endif
