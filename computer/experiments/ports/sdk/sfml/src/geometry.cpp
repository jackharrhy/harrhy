#include <SFML/Graphics.hpp>
#include <SFML/Footbag/Device.hpp>
extern "C" {
#include "fe_clip.h"
}

#ifdef FE_WASM_CXX
#include <vector>
namespace sf {
// display() publishes an immutable drawing. It can be built before the first
// tick, copied or sampled from another drawing. Materialize it on first use.
struct Picture {
    struct Batch {
        Texture source;
        unsigned flags;
        std::vector<fe_clip_vertex_t> vertices;
    };
    Color clear;
    std::vector<Batch> batches;
};
bool RenderTexture::create(unsigned w, unsigned h) {
    if (!w || !h || w > FE_MAX_TEXTURE_EDGE || h > FE_MAX_TEXTURE_EDGE)
        return false;
    bind({w, h});
    pending = std::make_shared<Picture>();
    pending->clear = Color::Transparent;
    display();
    return true;
}
void RenderTexture::display() {
    if (!pending || front.drawing() == pending.get())
        return;
    auto wh = getSize();
    front.bind(nullptr, wh.x, wh.y);
    front.picture = pending;
}
} // namespace sf
#endif

namespace {
fe_clip_t encoder;
bool failed, waiting, paneWritten;
unsigned packed(sf::Color c);
float fitX, fitY;
unsigned epoch, capacity, liveBytes, commands;
struct Slot {
    sf::Uint64 revision;
    unsigned last, bytes, rows;
    fb_detail::size_t owner;
    bool target;
    unsigned created;
};
Slot slots[FE_MAX_CLIP_TEXTURES];

unsigned oldestSlot() {
    unsigned cold = 0;
    for (unsigned i = 1; i < FE_MAX_CLIP_TEXTURES; ++i)
        if (slots[i].last < slots[cold].last)
            cold = i;
    return cold;
}

// An absent texture costs its full backing size once, regardless of how many
// times it is sampled. Cold menu assets survive a trip through gameplay.
unsigned image(const sf::Texture &t) {
    const auto size = t.getSize();
    const auto bytes = size.x * size.y * 4;
    // A stable revision is identity. An address is only a replacement hint
    // for mutable images such as terrain and render textures.
    const auto owner = reinterpret_cast<fb_detail::size_t>(&t);
    unsigned i = 0;
    while (i < FE_MAX_CLIP_TEXTURES && slots[i].revision != t.revision())
        ++i;
    if (i != FE_MAX_CLIP_TEXTURES && slots[i].rows == size.y) {
        slots[i].last = epoch;
        return i + 1;
    }
#ifdef FE_WASM_CXX
    const auto *pic = t.drawing();
    std::vector<unsigned> sources;
    if (pic) {
        sources.reserve(pic->batches.size());
        for (const auto &batch : pic->batches) {
            sources.push_back(batch.source.revision() ? image(batch.source) : 0);
            if (failed || waiting)
                return 0;
        }
    }
    // Repaint the same allocation when the previous version is no longer
    // referenced. Two versions sampled in one tick still need two IDs.
    if (pic) {
        for (unsigned j = 0; j < FE_MAX_CLIP_TEXTURES; ++j) {
            const auto &old = slots[j];
            if (old.owner == owner && old.target && old.last != epoch && old.bytes == bytes &&
                old.rows == size.y) {
                i = j;
                break;
            }
        }
    }
#endif
    const bool replacing = i == FE_MAX_CLIP_TEXTURES;
    if (replacing) {
        if (!size.x || !size.y || size.x > FE_MAX_TEXTURE_EDGE || size.y > FE_MAX_TEXTURE_EDGE ||
            bytes > capacity) {
            failed = true;
            return 0;
        }
        // Evict before allocating, never evict a revision already in this frame.
        while (bytes > capacity - liveBytes) {
            unsigned j = FE_MAX_CLIP_TEXTURES;
            for (unsigned k = 0; k < FE_MAX_CLIP_TEXTURES; ++k)
                if (slots[k].bytes && slots[k].last != epoch &&
                    (j == FE_MAX_CLIP_TEXTURES || slots[k].last < slots[j].last))
                    j = k;
            if (j == FE_MAX_CLIP_TEXTURES) {
                failed = true;
                return 0;
            }
            if (!fe_clip_release(&encoder, j + 1)) {
                waiting = true;
                return 0;
            }
            liveBytes -= slots[j].bytes;
            slots[j] = {};
        }
        i = oldestSlot();
        for (unsigned j = 0; j < FE_MAX_CLIP_TEXTURES; ++j)
            if (slots[j].owner == owner && slots[j].last != epoch) {
                i = j;
                break;
            }
        if (slots[i].last == epoch) {
            failed = true;
            return 0;
        }
    }
    auto &slot = slots[i];
    if (slot.bytes && replacing) {
        if (!fe_clip_release(&encoder, i + 1)) {
            waiting = true;
            return 0;
        }
        liveBytes -= slot.bytes;
        slot = {};
    }
#ifdef FE_WASM_CXX
    if (pic) {
        if (!fe_clip_target(&encoder, i + 1, size.x, size.y, FE_TARGET_CLEAR, packed(pic->clear))) {
            waiting = true;
            return 0;
        }
        unsigned k = 0;
        for (const auto &batch : pic->batches) {
            const auto &v = batch.vertices;
            for (size_t j = 0; j < v.size(); j += 3)
                if (!fe_clip_triangle(&encoder, sources[k], 0, batch.flags, &v[j], &v[j + 1],
                                      &v[j + 2])) {
                    waiting = true;
                    return 0;
                }
            ++k;
        }
        if (!fe_clip_target(&encoder, 0, 0, 0, paneWritten ? FE_TARGET_LOAD : FE_TARGET_CLEAR,
                            paneWritten ? 0 : 0xff000000U)) {
            waiting = true;
            return 0;
        }
        paneWritten = true;
        if (!slot.bytes) {
            liveBytes += bytes;
            slot = {t.revision(), epoch, bytes, size.y, owner, true, epoch};
        } else {
            slot.revision = t.revision();
            slot.last = epoch;
        }
        return i + 1;
    }
#endif
    unsigned next = slot.rows;
    int status = fe_clip_stream_image(&encoder, i + 1, size.x, size.y, &next, t.data());
    if (next) {
        liveBytes = liveBytes - slot.bytes + bytes;
        slot = {t.revision(), epoch, bytes, next, owner, false, epoch};
    }
    waiting = status == 0;
    failed = status < 0;
    return status == 1 ? i + 1 : 0;
}

unsigned packed(sf::Color c) {
    return unsigned(c.r) | (unsigned(c.g) << 8) | (unsigned(c.b) << 16) | (unsigned(c.a) << 24);
}
void emit(unsigned id, unsigned state, fe_clip_vertex_t a, fe_clip_vertex_t b, fe_clip_vertex_t c) {
    if (waiting || failed)
        return;
    paneWritten = true;
    a.x *= fitX;
    b.x *= fitX;
    c.x *= fitX;
    a.y *= fitY;
    b.y *= fitY;
    c.y *= fitY;
    if (!fe_clip_triangle(&encoder, id, 0, state, &a, &b, &c))
        waiting = true;
}

} // namespace

namespace fb {
void initGraphics(const fe_host_caps_t &caps) {
    capacity = caps.max_live_asset_bytes;
    commands = fb_detail::min(unsigned(FE_MAX_COMMANDS), caps.max_commands);
    epoch = liveBytes = 0;
    for (auto &slot : slots)
        slot = {};
}
void beginFrame(fe_cmd_ring_t *ring, float scaleX, float scaleY) {
    fitX = scaleX;
    fitY = scaleY;
    ++epoch;
    paneWritten = waiting = failed = false;
    ring->budget.max_commands = commands - 1; // one PCM record follows
    fe_clip_begin(&encoder, ring);
}
bool endFrame() {
    if (!waiting && !failed && !fe_clip_matte(&encoder, fitX, fitY))
        waiting = true;
    if (waiting) {
        fe_clip_defer_draws(&encoder);
        // Their passes were dropped with the deferred geometry.
        for (auto &slot : slots) {
            if (!slot.target || slot.last != epoch)
                continue;
            if (slot.created == epoch) {
                liveBytes -= slot.bytes;
                slot = {};
            } else {
                // Keep the allocation. Replay its drawing on the next use.
                slot.revision = 0;
            }
        }
        // Retry only when there was real progress. A scene whose triangles
        // alone cannot fit needs a larger grant, not an infinite stall.
        failed = encoder.ring->write_pos == encoder.start;
    }
    bool ok = !failed && fe_clip_finish(&encoder);
    encoder.ring = nullptr;
    return ok;
}
} // namespace fb

namespace sf {
void RenderTarget::clear(const Color &c) {
#ifdef FE_WASM_CXX
    if (pending) {
        pending = std::make_shared<Picture>();
        pending->clear = c;
        return;
    }
#endif
    if (!encoder.ring)
        return;
    auto color = packed(c);
    emit(0, 0, {-1, -1, 0, 1, 0, 0, 0, 0, color}, {3, -1, 0, 1, 0, 0, 0, 0, color},
         {-1, 3, 0, 1, 0, 0, 0, 0, color});
}

void RenderTarget::draw(const Vertex *v, fb_detail::size_t n, PrimitiveType type,
                        const RenderStates &s) {
#ifdef FE_WASM_CXX
    const bool recording = bool(pending);
#else
    constexpr bool recording = false;
#endif
    if (!recording && (!encoder.ring || failed || waiting))
        return;
    if (!v || s.shader)
        __builtin_trap();
    unsigned flags = 0, id = 0;
    if (s.blendMode == BlendAlpha)
        flags = FE_TRI_ALPHA;
    else if (s.blendMode == BlendAdd)
        flags = FE_TRI_ADD_ALPHA;
    else if (s.blendMode == BlendMultiply)
        flags = FE_TRI_MULTIPLY;
    else if (s.blendMode != BlendNone)
        __builtin_trap();
    Vector2f uvScale;
    if (s.texture) {
        if (!s.texture->revision())
            return;
        if (!recording) {
            id = image(*s.texture);
            if (!id)
                return;
        }
        auto wh = s.texture->getSize();
        uvScale = {1.f / wh.x, 1.f / wh.y};
        if (!s.texture->isSmooth())
            flags |= FE_TRI_NEAREST;
    }
    auto transform = view.getTransform() * s.transform;
    auto rect = view.getViewport();
    auto vertex = [&](unsigned i) -> fe_clip_vertex_t {
        auto xy = transform.transformPoint(v[i].position);
        auto uv = v[i].texCoords;
        return {2 * rect.left + (xy.x + 1) * rect.width - 1,
                1 - 2 * rect.top - (1 - xy.y) * rect.height,
                0,
                1,
                uv.x * uvScale.x,
                uv.y * uvScale.y,
                0,
                0,
                packed(v[i].color)};
    };
#ifdef FE_WASM_CXX
    Picture::Batch *batch = nullptr;
    if (recording) {
        if (pending.use_count() != 1)
            pending = std::make_shared<Picture>(*pending);
        pending->batches.push_back({s.texture ? *s.texture : Texture{}, flags, {}});
        batch = &pending->batches.back();
        batch->vertices.reserve(n);
    }
#endif
    auto triangle = [&](fe_clip_vertex_t a, fe_clip_vertex_t b, fe_clip_vertex_t c) {
#ifdef FE_WASM_CXX
        if (batch) {
            batch->vertices.insert(batch->vertices.end(), {a, b, c});
            return;
        }
#endif
        emit(id, flags, a, b, c);
    };
    auto tri = [&](unsigned a, unsigned b, unsigned c) {
        triangle(vertex(a), vertex(b), vertex(c));
    };
    if (type == Triangles) {
        for (unsigned i = 2; i < n; i += 3)
            tri(i - 2, i - 1, i);
    } else if (type == TriangleStrip || type == TriangleFan) {
        for (unsigned i = 2; i < n; ++i)
            tri(type == TriangleFan ? 0 : i - 2, i - 1, i);
    } else if (type == Quads) {
        for (unsigned i = 3; i < n; i += 4) {
            tri(i - 3, i - 2, i - 1);
            tri(i - 3, i - 1, i);
        }
    } else if (type == Lines || type == LineStrip || type == Points) {
        unsigned step = type == Lines ? 2 : 1;
        for (unsigned i = 0; i + (type != Points) < n; i += step) {
            auto a = vertex(i), b = vertex(i + (type != Points));
            if (type == Points) {
                a.x -= 1.f / size.x;
                b.x += 1.f / size.x;
            }
            float x = (b.x - a.x) * size.x, y = (b.y - a.y) * size.y;
            float len = fb_detail::sqrt(x * x + y * y);
            if (!len)
                continue;
            float dx = -y / (len * size.x), dy = x / (len * size.y);
            auto c = a, d = b;
            a.x -= dx;
            a.y -= dy;
            b.x -= dx;
            b.y -= dy;
            c.x += dx;
            c.y += dy;
            d.x += dx;
            d.y += dy;
            triangle(a, b, c);
            triangle(b, c, d);
        }
    } else
        __builtin_trap();
}
} // namespace sf
