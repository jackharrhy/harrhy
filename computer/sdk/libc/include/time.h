#ifndef FB_LIBC_TIME_H
#define FB_LIBC_TIME_H

#include <stddef.h>
#include <stdint.h>

typedef int64_t time_t;
typedef int64_t clock_t;
typedef int     clockid_t;

#define CLOCKS_PER_SEC   300
#define CLOCK_REALTIME   0
#define CLOCK_MONOTONIC  1

struct tm {
    int tm_sec;
    int tm_min;
    int tm_hour;
    int tm_mday;
    int tm_mon;
    int tm_year;
    int tm_wday;
    int tm_yday;
    int tm_isdst;
    long tm_gmtoff;
    const char *tm_zone;
};

struct timespec {
    time_t tv_sec;
    long   tv_nsec;
};

struct timeval {
    time_t tv_sec;
    long   tv_usec;
};

time_t     time(time_t *t);
clock_t    clock(void);
int        clock_gettime(clockid_t clk_id, struct timespec *tp);
int        gettimeofday(struct timeval *tv, void *tz);
struct tm *gmtime(const time_t *t);
struct tm *gmtime_r(const time_t *t, struct tm *res);
struct tm *localtime(const time_t *t);
struct tm *localtime_r(const time_t *t, struct tm *res);
time_t     mktime(struct tm *tm);
double     difftime(time_t t1, time_t t0);
size_t     strftime(char *s, size_t max, const char *fmt, const struct tm *tm);

#endif /* FB_LIBC_TIME_H */
