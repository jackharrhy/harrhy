#pragma once
#include <SFML/Graphics/Glyph.hpp>
#include <SFML/Graphics/Texture.hpp>
namespace sf {
class Font {
    Texture atlas;
    mutable Glyph glyphs[96];
#ifdef FE_WASM_CXX
    struct Face;
    std::shared_ptr<Face> face;
#else
    mutable unsigned activeSize = 0;
#endif

  public:
    bool loadFromFile(const char *path);
#ifdef FE_WASM_CXX
    bool loadFromFile(const std::string &s) { return loadFromFile(s.c_str()); }
    const Texture &getTexture(unsigned) const;
    float getKerning(Uint32, Uint32, unsigned, bool = false) const;
    float getLineSpacing(unsigned) const;
#else
    const Texture &getTexture(unsigned) const { return atlas; }
    float getKerning(Uint32, Uint32, unsigned, bool = false) const { return 0; }
    float getLineSpacing(unsigned n) const { return float(n); }
#endif
    const Glyph &getGlyph(Uint32, unsigned, bool, float = 0) const;
    float getUnderlinePosition(unsigned n) const { return n / 12.f; }
    float getUnderlineThickness(unsigned) const { return 1.f; }
};
} // namespace sf
