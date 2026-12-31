#pragma once
#include <SFML/System/Time.hpp>
namespace sf {
namespace priv {
struct ClockImpl {
    static Time getCurrentTime();
};
} // namespace priv
} // namespace sf
