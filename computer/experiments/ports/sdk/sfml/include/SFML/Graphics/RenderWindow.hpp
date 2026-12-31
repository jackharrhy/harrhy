#pragma once
#include <SFML/Graphics/RenderTarget.hpp>
#include <SFML/Window/Event.hpp>
#include <SFML/Window/VideoMode.hpp>
#include <SFML/Window/WindowStyle.hpp>
namespace sf {
class WindowBase {};
class RenderWindow : public RenderTarget, public WindowBase {
    bool open = false, ready = false, focus = false;
    Event queue[64]{};
    unsigned count = 0, readIndex = 0;
    bool keys[Keyboard::KeyCount]{}, buttons[Mouse::ButtonCount]{};
    Vector2i pointer{};
    Int64 elapsed = 0;
    friend class Keyboard;
    friend class Mouse;

  public:
    RenderWindow() = default;
    void create(VideoMode mode);
    bool isOpen() const { return open; }
    void close() { open = false; }
    bool hasFocus() const { return focus; }
    bool pollEvent(Event &e);
    void setFramerateLimit(unsigned hz);
    void display() { ready = true; }
    bool presented() const { return ready; }
    void activate();
    void beginTick(bool hasFocus, bool advance = true);
    void push(const Event &e);
    void releaseInput();
    Int64 timeUs() const { return elapsed * 1000000 / 60; }
};
} // namespace sf
