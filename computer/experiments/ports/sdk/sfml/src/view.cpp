#include <SFML/Graphics.hpp>
using fb_detail::max;
namespace sf {
void RenderTarget::bind(Vector2u wh) {
    size = wh;
    original = View(FloatRect(0, 0, float(wh.x), float(wh.y)));
    view = original;
}
IntRect RenderTarget::getViewport(const View &v) const {
    auto r = v.getViewport();
    if (!(r.left >= 0 && r.top >= 0 && r.width > 0 && r.height > 0 && r.left + r.width < 1.0001f &&
          r.top + r.height < 1.0001f))
        __builtin_trap();
    return {int(r.left * size.x + .5f), int(r.top * size.y + .5f), int(r.width * size.x + .5f),
            int(r.height * size.y + .5f)};
}
Vector2f RenderTarget::mapPixelToCoords(Vector2i p, const View &v) const {
    auto r = getViewport(v);
    return v.getInverseTransform().transformPoint(2.f * (p.x - r.left) / max(1, r.width) - 1.f,
                                                  1.f - 2.f * (p.y - r.top) / max(1, r.height));
}
Vector2i RenderTarget::mapCoordsToPixel(Vector2f p, const View &v) const {
    auto r = getViewport(v);
    auto a = v.getTransform().transformPoint(p);
    return {int(r.left + (1.f + a.x) * r.width * .5f), int(r.top + (1.f - a.y) * r.height * .5f)};
}
} // namespace sf
