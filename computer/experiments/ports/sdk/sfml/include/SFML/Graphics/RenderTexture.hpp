#pragma once
#include <SFML/Graphics/RenderTarget.hpp>
#include <SFML/Graphics/Texture.hpp>
namespace sf {
class RenderTexture : public RenderTarget {
    Texture front;

  public:
    RenderTexture() = default;
    RenderTexture(const RenderTexture &) = delete;
    RenderTexture &operator=(const RenderTexture &) = delete;
    bool create(unsigned w, unsigned h);
    void display();
    const Texture &getTexture() const { return front; }
};
} // namespace sf
