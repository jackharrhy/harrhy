/*
 * fb_time.c - Deterministic 300-unit simulation clock & C locale (zero host wall clock!)
 */
#include <fb_libc.h>
#include <locale.h>
#include <stdio.h>
#include <time.h>

static const uint64_t *g_time_units_300;

/* Deterministic baseline epoch: 2026-01-01 00:00:00 UTC (1767225600) */
#define FB_EPOCH_OFFSET_SEC 1767225600LL

void fb_libc_set_clock(const uint64_t *time_units_300) {
    g_time_units_300 = time_units_300;
}

uint64_t fb_libc_time_units_300(void) {
    return g_time_units_300 ? *g_time_units_300 : 0ULL;
}

time_t time(time_t *t) {
    uint64_t u = fb_libc_time_units_300();
    time_t v = (time_t)(u / 300ULL) + FB_EPOCH_OFFSET_SEC;
    if (t != (time_t *)0) *t = v;
    return v;
}

clock_t clock(void) {
    return (clock_t)fb_libc_time_units_300();
}

int clock_gettime(clockid_t clk_id, struct timespec *tp) {
    uint64_t u = fb_libc_time_units_300();
    if (tp == (struct timespec *)0) return -1;
    tp->tv_sec = (time_t)(u / 300ULL) + (clk_id == CLOCK_REALTIME ? FB_EPOCH_OFFSET_SEC : 0LL);
    tp->tv_nsec = (long)(((u % 300ULL) * 1000000000ULL) / 300ULL);
    return 0;
}

int gettimeofday(struct timeval *tv, void *tz) {
    uint64_t u = fb_libc_time_units_300();
    (void)tz;
    if (tv == (struct timeval *)0) return -1;
    tv->tv_sec = (time_t)(u / 300ULL) + FB_EPOCH_OFFSET_SEC;
    tv->tv_usec = (long)(((u % 300ULL) * 1000000ULL) / 300ULL);
    return 0;
}

static int is_leap(int year) {
    return ((year % 4) == 0 && (year % 100) != 0) || ((year % 400) == 0);
}

struct tm *gmtime_r(const time_t *t, struct tm *res) {
    static const int mdays[12] = { 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 };
    int64_t secs = t != (const time_t *)0 ? *t : 0LL;
    int64_t days, rem;
    int year = 1970, mon = 0;

    if (res == (struct tm *)0) return (struct tm *)0;
    if (secs < 0LL) secs = 0LL;
    days = secs / 86400LL;
    rem = secs % 86400LL;

    res->tm_hour = (int)(rem / 3600LL);
    rem %= 3600LL;
    res->tm_min = (int)(rem / 60LL);
    res->tm_sec = (int)(rem % 60LL);
    res->tm_wday = (int)((days + 4LL) % 7LL);

    while (1) {
        int dy = is_leap(year) ? 366 : 365;
        if (days < dy) break;
        days -= dy;
        year++;
    }
    res->tm_year = year - 1900;
    res->tm_yday = (int)days;

    while (mon < 11) {
        int dm = mdays[mon] + (mon == 1 && is_leap(year) ? 1 : 0);
        if (days < dm) break;
        days -= dm;
        mon++;
    }
    res->tm_mon = mon;
    res->tm_mday = (int)days + 1;
    res->tm_isdst = 0;
    res->tm_gmtoff = 0L;
    res->tm_zone = "UTC";
    return res;
}

static struct tm g_tm_static;

struct tm *gmtime(const time_t *t) {
    return gmtime_r(t, &g_tm_static);
}

struct tm *localtime_r(const time_t *t, struct tm *res) {
    return gmtime_r(t, res);
}

struct tm *localtime(const time_t *t) {
    return gmtime_r(t, &g_tm_static);
}

time_t mktime(struct tm *tm) {
    static const int mdays[12] = { 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 };
    int y, m;
    int64_t days = 0LL;
    if (tm == (struct tm *)0) return 0;
    for (y = 1970; y < tm->tm_year + 1900; ++y) {
        days += is_leap(y) ? 366LL : 365LL;
    }
    for (m = 0; m < tm->tm_mon && m < 12; ++m) {
        days += mdays[m] + (m == 1 && is_leap(tm->tm_year + 1900) ? 1 : 0);
    }
    days += (int64_t)(tm->tm_mday - 1);
    return days * 86400LL + (int64_t)tm->tm_hour * 3600LL + (int64_t)tm->tm_min * 60LL + (int64_t)tm->tm_sec;
}

double difftime(time_t t1, time_t t0) {
    return (double)(t1 - t0);
}

size_t strftime(char *s, size_t max, const char *fmt, const struct tm *tm) {
    size_t pos = 0U;
    if (s == (char *)0 || max == 0U || fmt == (const char *)0 || tm == (const struct tm *)0) {
        return 0U;
    }
    while (*fmt != '\0' && pos + 1U < max) {
        if (*fmt != '%') {
            s[pos++] = *fmt++;
            continue;
        }
        fmt++;
        {
            char tmp[32];
            int n = 0;
            switch (*fmt) {
                case 'Y': n = snprintf(tmp, sizeof(tmp), "%04d", tm->tm_year + 1900); break;
                case 'm': n = snprintf(tmp, sizeof(tmp), "%02d", tm->tm_mon + 1); break;
                case 'd': n = snprintf(tmp, sizeof(tmp), "%02d", tm->tm_mday); break;
                case 'H': n = snprintf(tmp, sizeof(tmp), "%02d", tm->tm_hour); break;
                case 'M': n = snprintf(tmp, sizeof(tmp), "%02d", tm->tm_min); break;
                case 'S': n = snprintf(tmp, sizeof(tmp), "%02d", tm->tm_sec); break;
                case 'F': n = snprintf(tmp, sizeof(tmp), "%04d-%02d-%02d", tm->tm_year + 1900, tm->tm_mon + 1, tm->tm_mday); break;
                case 'T': n = snprintf(tmp, sizeof(tmp), "%02d:%02d:%02d", tm->tm_hour, tm->tm_min, tm->tm_sec); break;
                case '%': tmp[0] = '%'; n = 1; break;
                default:  tmp[0] = *fmt; n = 1; break;
            }
            if (n > 0) {
                int i;
                for (i = 0; i < n && pos + 1U < max; ++i) s[pos++] = tmp[i];
            }
        }
        if (*fmt != '\0') fmt++;
    }
    s[pos] = '\0';
    return pos;
}

static struct lconv g_c_lconv = { ".", "", "" };

char *setlocale(int category, const char *locale) {
    (void)category;
    (void)locale;
    return (char *)"C";
}

struct lconv *localeconv(void) {
    return &g_c_lconv;
}
