#pragma once
#include <SFML/Graphics/Drawable.hpp>
#include <SFML/Graphics/PrimitiveType.hpp>
#include <SFML/Graphics/Vertex.hpp>
#include <SFML/Graphics/View.hpp>
#ifdef FE_WASM_CXX
#include <memory>
#endif
namespace sf {
class RenderTarget {
    Vector2u size;
    View view, original;

  protected:
    void bind(Vector2u wh);
#ifdef FE_WASM_CXX
    std::shared_ptr<struct Picture> pending;
#endif

  public:
    Vector2u getSize() const { return size; }
    void clear(const Color &color = Color::Black);
    void draw(const Drawable &d, const RenderStates &s = RenderStates::Default) {
        d.draw(*this, s);
    }
    void draw(const Vertex *, fb_detail::size_t n, PrimitiveType,
              const RenderStates &s = RenderStates::Default);
    void setView(const View &v) { view = v; }
    const View &getView() const { return view; }
    const View &getDefaultView() const { return original; }
    IntRect getViewport(const View &v) const;
    Vector2f mapPixelToCoords(Vector2i, const View &) const;
    Vector2f mapPixelToCoords(Vector2i p) const { return mapPixelToCoords(p, view); }
    Vector2i mapCoordsToPixel(Vector2f, const View &) const;
    Vector2i mapCoordsToPixel(Vector2f p) const { return mapCoordsToPixel(p, view); }
};
} // namespace sf
