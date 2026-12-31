// Altered Footbag port of SFML 2.6.2 examples/island/Island.cpp and
// resources/terrain.{vert,frag}, commit 5383d2b3948f805af55c9f8a4587ac72ec5981d1.
// Copyright (C) 2007-2023 Laurent Gomila. See LICENSE.txt and docs/README.md.
constexpr int W = 400, H = 300;
#include <example.hpp>
#define STB_PERLIN_IMPLEMENTATION
#include "stb_perlin.h"

extern "C" float powf(float, float);

namespace {
struct Parameters {
    float perlinFrequency = 7.f;
    float perlinFrequencyBase = 4.f;
    float heightBase = 0.f;
    float edgeFactor = .9f;
    float edgeDropoffExponent = 1.5f;
    float snowcapHeight = .6f;
    float heightFactor = H / 2.f;
    float heightFlatten = 3.f;
    float lightFactor = .7f;
};

Parameters edit, terrain;
struct Setting {
    const char *name;
    float Parameters::*field;
    int low, high; // tenths
};
constexpr Setting settings[] = {
    {"perlinFrequency",     &Parameters::perlinFrequency,      0, 640},
    {"perlinFrequencyBase", &Parameters::perlinFrequencyBase,  1, 160},
    {"heightBase",          &Parameters::heightBase,         -10, 10},
    {"edgeFactor",          &Parameters::edgeFactor,           0, 20},
    {"edgeDropoffExponent", &Parameters::edgeDropoffExponent, 1, 100},
    {"snowcapHeight",       &Parameters::snowcapHeight,        4, 10},
    {"heightFactor",        &Parameters::heightFactor,         0, 5000},
    {"heightFlatten",       &Parameters::heightFlatten,        1, 100},
    {"lightFactor",         &Parameters::lightFactor,          0, 10},
};
constexpr int count = sizeof(settings) / sizeof(settings[0]);
int selected, hud, row;

float getElevation(float x, float y) {
    float elevation = 0.f;
    float scale = 1.f;
    for (int i = 0; i < 3; ++i) {
        const float noise = stb_perlin_noise3(x * terrain.perlinFrequency * scale,
                                              y * terrain.perlinFrequency * scale,
                                              0, 0, 0, 0);
        elevation += noise / scale;
        scale *= terrain.perlinFrequencyBase;
    }
    elevation = (elevation + 1.f) / 2.f;
    const float distance = 2.f * fb_detail::sqrt(x * x + y * y);
    const float falloff = terrain.edgeDropoffExponent == 1.5f
                              ? distance * fb_detail::sqrt(distance)
                              : powf(distance, terrain.edgeDropoffExponent);
    elevation = (elevation + terrain.heightBase) * (1.f - terrain.edgeFactor * falloff);
    return min(max(elevation, 0.f), 1.f);
}

float getMoisture(float x, float y) {
    float moisture = stb_perlin_noise3(x * 4.f + .5f, y * 4.f + .5f, 0, 0, 0, 0);
    return (moisture + 1.f) / 2.f;
}

// Keep the original biome thresholds, colour ramps and byte truncation.
sf::Color colorFromFloats(float r, float g, float b)
{
    return sf::Color(static_cast<sf::Uint8>(r),
                     static_cast<sf::Uint8>(g),
                     static_cast<sf::Uint8>(b));
}

sf::Color getLowlandsTerrainColor(float moisture)
{
    sf::Color color =
        moisture < 0.27f ? colorFromFloats(240, 240, 180) :
        moisture < 0.3f ? colorFromFloats(240 - (240 * (moisture - 0.27f) / 0.03f), 240 - (40 * (moisture - 0.27f) / 0.03f), 180 - (180 * (moisture - 0.27f) / 0.03f)) :
        moisture < 0.4f ? colorFromFloats(0, 200, 0) :
        moisture < 0.48f ? colorFromFloats(0, 200 - (40 * (moisture - 0.4f) / 0.08f), 0) :
        moisture < 0.6f ? colorFromFloats(0, 160, 0) :
        moisture < 0.7f ? colorFromFloats((34 * (moisture - 0.6f) / 0.1f), 160 - (60 * (moisture - 0.6f) / 0.1f), (34 * (moisture - 0.6f) / 0.1f)) :
        colorFromFloats(34, 100, 34);

    return color;
}

sf::Color getHighlandsTerrainColor(float elevation, float moisture)
{
    sf::Color lowlandsColor = getLowlandsTerrainColor(moisture);

    sf::Color color =
        moisture < 0.6f ? sf::Color(112, 128, 144) :
        colorFromFloats(112 + (110 * (moisture - 0.6f) / 0.4f), 128 + (56 * (moisture - 0.6f) / 0.4f), 144 - (9 * (moisture - 0.6f) / 0.4f));

    float factor = min((elevation - 0.4f) / 0.1f, 1.f);

    color.r = static_cast<sf::Uint8>(lowlandsColor.r * (1.f - factor) + color.r * factor);
    color.g = static_cast<sf::Uint8>(lowlandsColor.g * (1.f - factor) + color.g * factor);
    color.b = static_cast<sf::Uint8>(lowlandsColor.b * (1.f - factor) + color.b * factor);

    return color;
}

sf::Color getSnowcapTerrainColor(float elevation, float moisture)
{
    sf::Color highlandsColor = getHighlandsTerrainColor(elevation, moisture);

    sf::Color color = sf::Color::White;

    float factor = min((elevation - terrain.snowcapHeight) / 0.05f, 1.f);

    color.r = static_cast<sf::Uint8>(highlandsColor.r * (1.f - factor) + color.r * factor);
    color.g = static_cast<sf::Uint8>(highlandsColor.g * (1.f - factor) + color.g * factor);
    color.b = static_cast<sf::Uint8>(highlandsColor.b * (1.f - factor) + color.b * factor);

    return color;
}

sf::Color getTerrainColor(float elevation, float moisture)
{
    sf::Color color =
        elevation < 0.11f ? sf::Color(0, 0, static_cast<sf::Uint8>(elevation / 0.11f * 74.f + 181.0f)) :
        elevation < 0.14f ? sf::Color(static_cast<sf::Uint8>(powf((elevation - 0.11f) / 0.03f, 0.3f) * 48.f), static_cast<sf::Uint8>(powf((elevation - 0.11f) / 0.03f, 0.3f) * 48.f), 255) :
        elevation < 0.16f ? sf::Color(static_cast<sf::Uint8>((elevation - 0.14f) * 128.f / 0.02f + 48.f), static_cast<sf::Uint8>((elevation - 0.14f) * 128.f / 0.02f + 48.f), static_cast<sf::Uint8>(127.0f + (0.16f - elevation) * 128.f / 0.02f)) :
        elevation < 0.17f ? sf::Color(240, 230, 140) :
        elevation < 0.4f ? getLowlandsTerrainColor(moisture) :
        elevation < terrain.snowcapHeight ? getHighlandsTerrainColor(elevation, moisture) :
        getSnowcapTerrainColor(elevation, moisture);

    return color;
}

// A screen pixel is one terrain cell. Its centre lies halfway along the
// shared top-left / bottom-right diagonal of Island's two triangles.
// Retain the exact colour sums and interpolated lighting for live relighting.
struct Fragment {
    float diffuse;
    Uint16 r, g, b;
};
Fragment surface[W*H];

// The two corners' central differences require rows y-1 through y+2.
struct Sample {
    float height;
    Color color;
};
Sample strip[4][W+3];

void sampleRow(int y) {
    const float v = float(y) / H - .5f;
    auto &dest = strip[(y+1)%4];
    for (int x = -1; x <= W+1; ++x) {
        const float u = float(x) / W - .5f;
        const float h = getElevation(u, v);
        dest[x+1].height = terrain.heightFlatten == 3.f ? h*h*h : powf(h, terrain.heightFlatten);
        dest[x+1].color = getTerrainColor(h, getMoisture(u, v));
    }
}

void generateTerrain() {
    terrain = edit;
    row = 0;
}

// Replace the worker queue with a bounded strip of work per FE tick.
// Read the settings captured by Enter, even if another key arrives mid-strip.
void advance() {
    if (row == 0) {
        sampleRow(-1);
        sampleRow(0);
        sampleRow(1);
    }
    const int end = min(row + 30, H);
    for (; row < end; ++row) {
        sampleRow(row+2);
        const auto &above = strip[row%4];
        const auto &top = strip[(row+1)%4];
        const auto &bottom = strip[(row+2)%4];
        const auto &below = strip[(row+3)%4];
        for (int x = 0; x < W; ++x) {
            const auto a = top[x+1].color;
            const auto b = bottom[x+2].color;
            // Cross product of (1,0,dz/dx) and (0,1,dz/dy), z always 1.
            const float nx = ((top[x].height - top[x+2].height) +
                              (bottom[x+1].height - bottom[x+3].height)) * terrain.heightFactor * .5f;
            const float ny = ((bottom[x+1].height - above[x+1].height) +
                              (below[x+2].height - top[x+2].height)) * terrain.heightFactor * .5f;
            // terrain.frag uses normalize(light + eye) = (-1,1,2) / sqrt(6).
            const float diffuse = (-nx + ny + 2.f) / fb_detail::sqrt(6.f * (nx*nx + ny*ny + 1.f));
            surface[row*W+x] = {diffuse, Uint16(a.r+b.r), Uint16(a.g+b.g), Uint16(a.b+b.b)};
        }
    }
}

// Procedural image. Only publish a new revision when terrain or lighting changes.
unsigned pixels[W*H];
Texture terrainImage;
int publishedRows;
float publishedLight = -1;
void drawTerrain() {
    const float light = edit.lightFactor;
    if (publishedRows != row || publishedLight != light) {
        for (int i = 0; i < row*W; ++i) {
            const Fragment &f = surface[i];
            const float intensity = min(1.f, max(0.f, light + (1.f - light)*f.diffuse)) * .5f;
            const auto channel = [intensity](Uint16 c) { return unsigned(c*intensity + .5f); };
            pixels[i] = channel(f.r) | (channel(f.g) << 8) | (channel(f.b) << 16) | 0xff000000u;
        }
        terrainImage.publish(reinterpret_cast<const Uint8 *>(pixels), W, row);
        publishedRows = row;
        publishedLight = light;
    }
    window.draw(Sprite(terrainImage));
}

int tenths(const Setting &s) {
    float value = edit.*s.field;
    return int(value*10.f + (value < 0 ? -.5f : .5f));
}

void adjust(int step) {
    const auto &s = settings[selected];
    edit.*s.field = float(min(s.high, max(s.low, tenths(s) + step))) / 10.f;
}

void number(int n, int x, int y, unsigned ink) {
    char text[8] = {};
    int a = fb_detail::abs(n), i = 7;
    text[--i] = char('0' + a%10);
    text[--i] = '.';
    a /= 10;
    do {
        text[--i] = char('0' + a%10);
        a /= 10;
    } while (a);
    if (n < 0) text[--i] = '-';
    label(window, x - 8*(7-i), y, text+i, ink);
}

void panel(int x, int y, int w, int h) {
    RectangleShape background({float(w), float(h)});
    background.setFillColor(Color(8, 15, 29, 205));
    background.setPosition(float(x), float(y));
    window.draw(background);
}

void drawHud() {
    if (hud == 2) return;
    const int rows = hud == 1 ? count : 1;
    panel(6, 6, 222, 6 + 17*rows);
    for (int j = 0; j < rows; ++j) {
        const int i = hud == 1 ? j : selected;
        const unsigned ink = i == selected ? 0xffda70 : 0xffffff;
        const int y = 9 + 17*j;
        if (i == selected) label(window, 11, y, ">", ink);
        label(window, 24, y, settings[i].name, ink);
        number(tenths(settings[i]), 221, y, ink);
    }
    panel(6, H-28, W-12, 22);
    label(window, 12, H-25, row < H ? "Generating terrain..." :
          "Arrows: select/edit   Enter: rebuild   H: HUD", 0xffffff);
}
} // namespace

bool setup() {
    selected = hud = 0;
    edit = {};
    generateTerrain();
    return true;
}

void frame() {
    Event e{};
    while (window.pollEvent(e)) {
        if (e.type != Event::KeyPressed) continue;
        switch (e.key.code) {
        case Keyboard::Enter: generateTerrain(); break;
        case Keyboard::Down: selected = (selected+1)%count; break;
        case Keyboard::Up: selected = (selected+count-1)%count; break;
        case Keyboard::Left: adjust(-1); break;
        case Keyboard::Right: adjust(1); break;
        case Keyboard::H: hud = (hud+1)%3; break;
        default: break;
        }
    }
    if (row < H) advance();
    window.clear(Color(8, 15, 29));
    drawTerrain();
    drawHud();
    window.display();
}
