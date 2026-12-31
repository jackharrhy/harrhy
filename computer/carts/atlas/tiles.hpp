// MVT paths become word-aligned local coordinates. The cart owns styling,
// camera animation, label collisions and actual Slug submission.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <map>
#include <vector>
#include <vtzero/geometry.hpp>
#include <vtzero/vector_tile.hpp>

namespace atlas {
using namespace std;
using Point = array<float, 2>;
using Box = array<float, 4>;
using Line = vector<Point>;
using Rings = vector<Line>;
using Words = vector<float>;

struct Geometry {
    float x, y, k;
    Line line;
    vector<Rings> groups;
    void points_begin(uint32_t) {}
    void points_point(vtzero::point p) { line.push_back({x + p.x * k, y + p.y * k}); }
    void points_end() { groups.push_back({std::move(line)}); }
    void linestring_begin(uint32_t) {}
    void linestring_point(vtzero::point p) { points_point(p); }
    void linestring_end() { points_end(); }
    void ring_begin(uint32_t) {}
    void ring_point(vtzero::point p) { points_point(p); }
    void ring_end(vtzero::ring_type type) {
        if (type != vtzero::ring_type::inner || groups.empty())
            groups.emplace_back();
        groups.back().push_back(std::move(line));
    }
};

bool inside(Point p, Box b, int side) { return side < 2 ? p[side] >= b[side] : p[side - 2] <= b[side]; }
Point crossing(Point a, Point b, Box box, int side) {
    int d = side % 2;
    float t = (box[side] - a[d]) / (b[d] - a[d]);
    a[d] = box[side];
    a[1 - d] += t * (b[1 - d] - a[1 - d]);
    return a;
}
struct Symbol {
    float rank, x, y, angle, len;
    string name;
};
struct Dense {};
struct Scene {
    Words layers[8];
    size_t paths = 0, shapes = 0, curves = 0, strokes = 0;
    map<string, Symbol> names;
    void check() {
        if (shapes > 8190 || curves > 65532 ||
            curves * 24 + shapes * 32 + (shapes + strokes) * 40 > 3 * 1024 * 1024)
            throw Dense{};
    }
    // Split large coastlines with their holes intact, keeping Slug bands small.
    void polygon(int style, const Rings &input, Box box) {
        Rings clipped;
        size_t count = 0;
        for (auto ring : input) {
            for (int side = 0; side < 4 && !ring.empty(); ++side) {
                Line out;
                auto a = ring.back();
                for (auto b : ring) {
                    if (inside(a, box, side) != inside(b, box, side))
                        out.push_back(crossing(a, b, box, side));
                    if (inside(b, box, side))
                        out.push_back(b);
                    a = b;
                }
                ring = std::move(out);
            }
            if (ring.size() < 3)
                continue;
            count += ring.size();
            clipped.push_back(std::move(ring));
        }
        if (!count)
            return;
        if (count > 256) {
            int d = (box[2] - box[0] < box[3] - box[1]);
            if (box[d + 2] - box[d] < .5f)
                return;
            auto right = box;
            right[d] = box[d + 2] = (box[d] + box[d + 2]) / 2;
            polygon(style, clipped, box);
            polygon(style, clipped, right);
            return;
        }
        ++paths;
        ++shapes;
        curves += count + clipped.size();
        check();
        auto &out = layers[style];
        out.insert(out.end(), {float(style), float(clipped.size())});
        for (auto &r : clipped) {
            out.push_back(float(r.size()));
            for (auto &p : r)
                out.insert(out.end(), p.begin(), p.end());
        }
    }
    void symbol(const string &name, float rank, Point a, Point b, bool point) {
        auto dx = b[0] - a[0], dy = b[1] - a[1], len = hypot(dx, dy);
        if (!point && len < 5 * name.size())
            return;
        auto &s = names[name];
        if (!s.name.empty() && len <= s.len)
            return;
        float angle = atan2(dy, dx);
        if (abs(angle) > 1.5707963f)
            angle -= copysign(3.14159265f, angle);
        s = {rank, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, angle, len, name};
    }
    void tile(const string &bytes, float x, float y, float scale, float w, float h, int z) {
        Box box{max(-w, x), max(-h, y), min(w, x + scale), min(h, y + scale)};
        vtzero::vector_tile tile{bytes};
        using Value = vtzero::property_value_type;
        using Type = vtzero::GeomType;
        while (auto layer = tile.next_layer()) {
            const auto key = layer.name().to_string();
            bool park = key == "park" || key == "landuse" || key == "landcover";
            bool label =
                key == "place" || key == "water_name" || key == "transportation_name" || key == "poi";
            if (!label && !park && key != "water" && key != "transportation" && key != "building")
                continue;
            if ((key == "building" || key == "poi") && z < 15)
                continue;
            if (!layer.extent())
                continue;
            while (auto f = layer.next_feature()) {
                bool point = f.geometry_type() == Type::POINT, area = f.geometry_type() == Type::POLYGON;
                if (!label && (point || (!area && key != "transportation")))
                    continue;
                string kind, name;
                int best = 6;
                bool minor = false;
                if (label || key == "transportation" || park) {
                    while (auto p = f.next_property()) {
                        auto k = p.key();
                        auto v = p.value();
                        if (k == "rank" && key == "poi") {
                            if (v.type() == Value::uint_value)
                                minor = v.uint_value() > 2;
                            if (v.type() == Value::int_value)
                                minor = v.int_value() > 2;
                            if (v.type() == Value::sint_value)
                                minor = v.sint_value() > 2;
                        }
                        if (v.type() != Value::string_value)
                            continue;
                        if (k == "class")
                            kind = v.string_value().to_string();
                        if (!label)
                            continue;
                        int i = 0;
                        for (auto field : {"name:en", "name_en", "name", "name:latin", "name_int"}) {
                            if (i < best && k == field) {
                                auto str = v.string_value().to_string();
                                if (!str.empty() && str.size() < 160 &&
                                    all_of(str.begin(), str.end(),
                                           [](unsigned char c) { return c >= 32 && c <= 0xc3; })) {
                                    best = i;
                                    name = str;
                                }
                            }
                            ++i;
                        }
                    }
                }
                int style = 0;
                bool major =
                    kind == "primary" || kind == "secondary" || kind == "trunk" || kind == "motorway";
                if (label) {
                    if (name.empty() || minor ||
                        (key == "place" &&
                         (z >= 15 || (z <= 3 && kind != "continent" && kind != "country"))))
                        continue;
                } else if (park) {
                    if (key != "park" && kind != "grass" && kind != "wood" && kind != "forest" &&
                        kind != "park" && kind != "garden" && kind != "cemetery" &&
                        kind != "recreation_ground")
                        continue;
                    style = 1;
                } else if (key == "water")
                    style = 2;
                else if (key == "building")
                    style = 4;
                else if (area) {
                    if (kind != "pier")
                        continue;
                    style = 3;
                } else {
                    bool street = kind == "minor" || kind == "tertiary" || kind == "street" ||
                                  kind == "residential" || kind == "living_street" || kind == "service";
                    style = major ? 7 : street ? 6 : 5;
                    if ((style == 5 && z < 16) || (style == 6 && z < 13))
                        continue;
                }
                float rank = key == "poi"              ? 3
                             : key == "water_name"     ? 2
                             : key == "place" || major ? 0
                                                       : 1;
                Geometry g{x, y, scale / layer.extent()};
                vtzero::decode_geometry(f.geometry(), g);
                for (auto &group : g.groups) {
                    if (area && !label) {
                        polygon(style, group, box);
                        continue;
                    }
                    for (auto &line : group) {
                        if (point) {
                            for (auto a : line)
                                if (a[0] >= box[0] && a[1] >= box[1] && a[0] <= box[2] && a[1] <= box[3])
                                    symbol(name, rank, a, a, true);
                            continue;
                        }
                        for (size_t i = 1; i < line.size(); ++i) {
                            Point a = line[i - 1], b = line[i];
                            bool skip = false;
                            for (int side = 0; side < 4; ++side) {
                                bool l = inside(a, box, side), r = inside(b, box, side);
                                if (!l && !r) {
                                    skip = true;
                                    break;
                                }
                                if (l != r)
                                    (l ? b : a) = crossing(a, b, box, side);
                            }
                            if (skip || a == b)
                                continue;
                            if (label)
                                symbol(name, rank, a, b, false);
                            else {
                                ++paths;
                                ++strokes;
                                check();
                                layers[style].insert(layers[style].end(),
                                                     {float(style), 1, 2, a[0], a[1], b[0], b[1]});
                            }
                        }
                    }
                }
            }
        }
    }
    Words finish() {
        Words result{float(curves), float(shapes), float(paths), float(names.size())};
        for (auto &layer : layers)
            result.insert(result.end(), layer.begin(), layer.end());
        vector<Symbol> ordered;
        for (auto &s : names)
            ordered.push_back(s.second);
        stable_sort(ordered.begin(), ordered.end(), [](const Symbol &a, const Symbol &b) {
            return a.rank != b.rank ? a.rank < b.rank : a.len > b.len;
        });
        for (auto &s : ordered) {
            result.insert(result.end(), {s.rank, s.x, s.y, s.angle});
            uint32_t len = s.name.size();
            auto offset = result.size();
            result.resize(offset + 1 + (len + 3) / 4);
            memcpy(&result[offset], &len, 4);
            memcpy(&result[offset + 1], s.name.data(), len);
        }
        if (result.size() * 4 > 2 * 1024 * 1024)
            throw Dense{};
        return result;
    }
};
} // namespace atlas
