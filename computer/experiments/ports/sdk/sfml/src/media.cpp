#ifdef FE_WASM_CXX
#include <SFML/Graphics.hpp>
#include <SFML/Footbag/Device.hpp>
#include <cstring>
#include <map>

// Decode inside the guest, using the same vendored codecs as the raylib adapter.
#define STBI_NO_STDIO
#define STBI_ONLY_PNG
#define STBI_ONLY_TGA
#define STBI_ONLY_JPEG
#define STBI_ONLY_BMP
#define STB_IMAGE_IMPLEMENTATION
#include "raylib/vendor/external/stb_image.h"
#define STB_TRUETYPE_IMPLEMENTATION
#include "raylib/vendor/external/stb_truetype.h"

namespace sf {
bool Texture::create(unsigned w, unsigned h) {
    if (!w || !h || w > (SIZE_MAX / 4) / h)
        return false;
    storage.reset(new Uint8[w * h * 4]());
    opaque = false;
    bind(storage.get(), w, h);
    return true;
}
bool Texture::loadFromFile(const char *path) {
    auto file = fb::read(path);
    int w, h, channels;
    if (!file.data || file.size > INT_MAX)
        return false;
    auto data = stbi_load_from_memory(file.data, file.size, &w, &h, &channels, 4);
    if (!data)
        return false;
    storage.reset(data, stbi_image_free);
    opaque = channels == 1 || channels == 3;
    bind(data, w, h);
    return true;
}
Image Texture::copyToImage() const {
    Image image;
    if (!pixels) return image; // No synchronous readback from GPU targets.
    image.create(extent.x, extent.y);
    if (pixels) std::memcpy(image.colors.data(), pixels, extent.x * extent.y * 4);
    return image;
}
bool Texture::loadFromImage(const Image &image) {
    auto size = image.getSize();
    if ((extent != size || storage.use_count() != 1) && !create(size.x, size.y))
        return false;
    std::memcpy(storage.get(), image.getPixelsPtr(), size.x * size.y * 4);
    opaque = false;
    bind(storage.get(), size.x, size.y);
    return true;
}
// SFML Text keeps references to a texture and its glyphs for each requested size.
// Use a fixed character repertoire, with dynamically packed pages per size.
struct Font::Face {
    stbtt_fontinfo info{};
    struct Page {
        Texture texture;
        Glyph glyphs[2][96];
    };
    mutable std::map<unsigned, Page> pages;
    const Page &page(unsigned size) const {
        auto found = pages.find(size);
        if (found != pages.end())
            return found->second;
        stbtt_packedchar chars[96];
        // The rasterizer addresses glyphs with 16-bit coordinates. Respect
        // the wasm32 byte range of the combined regular and bold atlas.
        for (unsigned side = 128; size && side <= (SIZE_MAX / 8) / side; side *= 2) {
            if (size > side)
                continue;
            std::vector<Uint8> alpha(side * side);
            stbtt_pack_context pack{};
            if (!stbtt_PackBegin(&pack, alpha.data(), side, side, 0, 3, nullptr))
                break;
            int ok = stbtt_PackFontRange(&pack, info.data, 0, -float(size), 32, 96, chars);
            stbtt_PackEnd(&pack);
            if (!ok)
                continue;
            Image image;
            image.create(side, 2 * side, Color::Transparent);
            for (unsigned i = 0; i < alpha.size(); ++i) {
                unsigned x = i % side, y = i / side;
                image.setPixel(x, y, Color(255, 255, 255, alpha[i]));
                Uint8 heavy = x ? std::max(alpha[i], alpha[i - 1]) : alpha[i];
                image.setPixel(x, side + y, Color(255, 255, 255, heavy));
            }
            // Reserved white texels used for underlines in SFML Text.
            image.setPixel(1, 1, Color::White);
            Page &p = pages[size];
            p.texture.loadFromImage(image);
            for (int i = 0; i < 96; ++i) {
                auto &b = chars[i];
                auto &g = p.glyphs[0][i];
                int w = b.x1 - b.x0, h = b.y1 - b.y0;
                g.advance = b.xadvance;
                g.bounds = {b.xoff, b.yoff, float(w), float(h)};
                g.textureRect = {b.x0, b.y0, w, h};
                auto &bold = p.glyphs[1][i];
                bold = g;
                bold.textureRect.top += side;
                if (w) {
                    bold.advance += 1;
                    bold.bounds.width += 1;
                    bold.textureRect.width += 1;
                }
            }
            return p;
        }
        throw std::length_error("font page");
    }
};

bool Font::loadFromFile(const char *path) {
    auto file = fb::read(path);
    if (!file.data || file.size < 12)
        return false;
    auto next = std::make_shared<Face>();
    if (file.data[0] == 0 && file.data[1] == 0 && file.data[2] == 2) {
        face.reset();
        return atlas.loadFromFile(path) && atlas.getSize() == Vector2u(160, 108);
    }
    if (!stbtt_InitFont(&next->info, file.data, 0))
        return false;
    face = std::move(next);
    return true;
}
const Texture &Font::getTexture(unsigned size) const {
    return face ? face->page(size).texture : atlas;
}
const Glyph &Font::getGlyph(Uint32 code, unsigned size, bool bold, float) const {
    unsigned i = code >= 32 && code <= 126 ? code - 32 : '?' - 32;
    if (face)
        return face->page(size).glyphs[bold][i];
    auto &g = glyphs[i];
    g.advance = size * .5f;
    g.bounds = {0, -float(size), g.advance, float(size)};
    g.textureRect = {int(i % 16) * 10 + 1, int(i / 16) * 18 + 1, 8, 16};
    return g;
}
float Font::getKerning(Uint32 a, Uint32 b, unsigned size, bool) const {
    if (!face || !a || !b)
        return 0;
    return stbtt_ScaleForMappingEmToPixels(&face->info, size) *
           stbtt_GetCodepointKernAdvance(&face->info, a, b);
}
float Font::getLineSpacing(unsigned size) const {
    if (!face)
        return float(size);
    int up, down, gap;
    stbtt_GetFontVMetrics(&face->info, &up, &down, &gap);
    return stbtt_ScaleForMappingEmToPixels(&face->info, size) * (up - down + gap);
}
} // namespace sf
#endif
