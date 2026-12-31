#pragma once
#include <SFML/Config.hpp>
#ifdef FE_WASM_CXX
#include <string>
namespace sf {
class String {
    std::string text;
  public:
    String(const char *s = "") : text(s ? s : "") {}
    String(const std::string &s) : text(s) {}
    template<class Iter> static String fromUtf8(Iter begin, Iter end) { return std::string(begin, end); }
    operator std::string() const { return text; }
    const std::string &toAnsiString() const { return text; }
    void replace(const String &from, const String &to) {
        if (from.isEmpty()) return;
        size_t offset = 0;
        while ((offset = text.find(from.text, offset)) != std::string::npos) {
            text.replace(offset, from.getSize(), to.text);
            offset += to.getSize();
        }
    }
    String &operator+=(const String &s) { text += s.text; return *this; }
    friend String operator+(String a, const String &b) { return a += b; }
    bool isEmpty() const { return text.empty(); }
    unsigned getSize() const { return text.size(); }
    Uint32 operator[](unsigned i) const { return static_cast<unsigned char>(text[i]); }
    bool operator!=(const String &s) const { return text != s.text; }
};
#else
namespace sf {
// Single-byte display font. Bound accounts for six vertices per character.
class String {
    Uint32 chars[81]{};
    unsigned length = 0;

  public:
    String(const char *s = "") {
        while (s && *s) {
            if (length == 80)
                __builtin_trap();
            chars[length++] = static_cast<unsigned char>(*s++);
        }
    }
    bool isEmpty() const { return !length; }
    unsigned getSize() const { return length; }
    Uint32 operator[](unsigned i) const {
        if (i > length)
            __builtin_trap();
        return chars[i];
    }
    bool operator!=(const String &s) const {
        if (length != s.length)
            return true;
        for (unsigned i = 0; i < length; i++)
            if (chars[i] != s.chars[i])
                return true;
        return false;
    }
};
#endif
} // namespace sf
