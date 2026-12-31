#pragma once
#include <SFML/Graphics/Color.hpp>
#include <SFML/System/Vector2.hpp>
#include <stdexcept>
#include <vector>
namespace sf {
class Image {
    friend class Texture;
    std::vector<Color> colors;
    Vector2u size;

  public:
    void create(unsigned w, unsigned h, Color color = Color::Black) {
        if (h && w > colors.max_size() / h)
            throw std::length_error("image");
        colors.assign(w * h, color);
        size = {w, h};
    }
    Vector2u getSize() const { return size; }
    void setPixel(unsigned x, unsigned y, Color c) {
        if (x < size.x && y < size.y)
            colors[y * size.x + x] = c;
    }
    Color getPixel(unsigned x, unsigned y) const {
        return x < size.x && y < size.y ? colors[y * size.x + x] : Color::Transparent;
    }
    const Uint8 *getPixelsPtr() const {
        static_assert(sizeof(Color) == 4);
        return reinterpret_cast<const Uint8 *>(colors.data());
    }
};
} // namespace sf
