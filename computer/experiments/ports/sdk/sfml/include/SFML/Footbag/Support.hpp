#pragma once
#ifdef FE_WASM_CXX
#include <cmath>
#include <vector>
#else
#ifndef NULL
#define NULL nullptr
#endif
extern "C" {
float sinf(float);
float cosf(float);
float fmodf(float, float);
}
#endif
namespace fb_detail {
using size_t = __SIZE_TYPE__;
template <typename T> constexpr T min(T a, T b) { return a < b ? a : b; }
template <typename T> constexpr T max(T a, T b) { return a > b ? a : b; }
inline float floor(float a) { return __builtin_floorf(a); }
inline float ceil(float a) { return __builtin_ceilf(a); }
inline float sqrt(float a) { return __builtin_sqrtf(a); }
inline float sin(float a) { return sinf(a); }
inline float cos(float a) { return cosf(a); }
inline float fmod(float a, float b) { return fmodf(a, b); }
inline int abs(int a) { return a >= 0 ? a : (a == (-2147483647 - 1) ? 2147483647 : -a); }
#ifdef FE_WASM_CXX
template <class T> using vector = std::vector<T>;
#else
// No growth. Failure traps before writing past a cartridge's declared limits.
template <class T> class vector {
    static constexpr size_t limit = 576;
    T items[limit];
    size_t n;

  public:
    explicit vector(size_t count = 0) : n(count) {
        if (count > limit)
            __builtin_trap();
    }
    size_t size() const { return n; }
    bool empty() const { return n == 0; }
    void clear() { n = 0; }
    void resize(size_t count) {
        if (count > limit)
            __builtin_trap();
        while (n < count)
            items[n++] = T();
        n = count;
    }
    void push_back(const T &v) {
        if (n == limit)
            __builtin_trap();
        items[n++] = v;
    }
    const T &operator[](size_t i) const {
        if (i >= n)
            __builtin_trap();
        return items[i];
    }
    T &operator[](size_t i) {
        if (i >= n)
            __builtin_trap();
        return items[i];
    }
};
#endif
} // namespace fb_detail
