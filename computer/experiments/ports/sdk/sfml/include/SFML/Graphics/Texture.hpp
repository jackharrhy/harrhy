#pragma once
#include <SFML/Graphics/Rect.hpp>
#include <SFML/Graphics/Color.hpp>
#ifdef FE_WASM_CXX
#include <memory>
#include <string>
#endif
namespace sf {
class Texture {
    Vector2u extent;
    const Uint8 *pixels = nullptr;
    bool smooth = false, repeated = false, opaque = false;
    Uint64 m_cacheId = 0;
    friend class Text;
    friend class Font;
    void bind(const Uint8 *, unsigned, unsigned);

#ifdef FE_WASM_CXX
    friend class RenderTexture;
    std::shared_ptr<const struct Picture> picture;
    std::shared_ptr<Uint8[]> storage;

  public:
    bool create(unsigned, unsigned);
    bool loadFromFile(const std::string &s) { return loadFromFile(s.c_str()); }
    class Image copyToImage() const;
    bool loadFromImage(const class Image &);
    const Picture *drawing() const { return picture.get(); }
#endif
  public:
    bool loadFromFile(const char *path);
    Uint64 revision() const { return m_cacheId; }
    // Caller owns the bytes until the next publication.
    void publish(const Uint8 *rgba, unsigned w, unsigned h) { bind(rgba, w, h); }
    Vector2u getSize() const { return extent; }
    void setSmooth(bool v) { smooth = v; }
    bool isOpaque() const { return opaque; }
    bool isSmooth() const { return smooth; }
    void setRepeated(bool v) { repeated = v; }
    bool isRepeated() const { return repeated; }
    const Uint8 *data() const { return pixels; }
};
} // namespace sf
