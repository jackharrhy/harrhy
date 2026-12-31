// Only the locally installed desktop cart links this file. No tile or map
// supplied by a room selects a path, program, origin or executable.
#ifdef _WIN32
#define NOMINMAX
#endif
#include "tiles.hpp"
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <filesystem>
#include <fstream>
#include <json.hpp>
#include <mutex>
#include <thread>
#ifdef _WIN32
#include <process.h>
#include <windows.h>
#include <winhttp.h>
#else
#include <curl/curl.h>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>
#ifdef __APPLE__
#include <crt_externs.h>
#include <mach-o/dyld.h>
#endif
#endif
namespace atlas {
namespace fs = std::filesystem;
using Json = nlohmann::json;
using View = array<double, 5>; // normalized Mercator x,y, integer level, width,height
const size_t maxBytes = 16 << 20;
fs::path root() { return ATLAS_ROOT; }
fs::path setting(const char *key, fs::path fallback) {
    auto s = getenv(key);
    return s && *s ? root() / s : fallback;
}
fs::path maps() { return setting("ATLAS_PROJECT", root() / "target/atlas-world") / "data/maps"; }
string readFile(const fs::path &file) {
    if (!fs::is_regular_file(file))
        return {};
    auto size = fs::file_size(file);
    if (size > maxBytes)
        return {};
    ifstream in(file, ios::binary);
    string s(size, 0);
    if (!in.read(s.data(), s.size()))
        return {};
    return s;
}
struct Network {
    atomic<bool> stop{false};
#ifndef _WIN32
    CURL *curl = curl_easy_init();
    ~Network() {
        if (curl)
            curl_easy_cleanup(curl);
    }
    static size_t append(char *p, size_t size, size_t n, void *opaque) {
        auto &s = *static_cast<string *>(opaque);
        if (size * n > maxBytes - s.size())
            return 0;
        s.append(p, size * n);
        return size * n;
    }
    static int stopped(void *self, curl_off_t, curl_off_t, curl_off_t, curl_off_t) {
        return static_cast<Network *>(self)->stop;
    }
#endif
    string download(string url) {
        const string origin = "https://tiles.openfreemap.org";
        if (url.find(origin + "/") != 0 || stop)
            return {};
        string data;
#ifndef _WIN32
        if (!curl)
            return {};
        curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
        curl_easy_setopt(curl, CURLOPT_ACCEPT_ENCODING, "");
        curl_easy_setopt(curl, CURLOPT_USERAGENT, "ComputerJack Atlas");
        curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);
        curl_easy_setopt(curl, CURLOPT_TIMEOUT_MS, 6000L);
        curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, append);
        curl_easy_setopt(curl, CURLOPT_WRITEDATA, &data);
        curl_easy_setopt(curl, CURLOPT_XFERINFOFUNCTION, stopped);
        curl_easy_setopt(curl, CURLOPT_XFERINFODATA, this);
        curl_easy_setopt(curl, CURLOPT_NOPROGRESS, 0L);
        long status = 0;
        if (curl_easy_perform(curl) != CURLE_OK ||
            curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status) != CURLE_OK || status != 200)
            return {};
#else
        auto session =
            WinHttpOpen(L"ComputerJack Atlas", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, nullptr, nullptr, 0);
        if (!session)
            return {};
        WinHttpSetTimeouts(session, 2000, 2000, 3000, 4000);
        auto server = WinHttpConnect(session, L"tiles.openfreemap.org", 443, 0);
        wstring path(url.begin() + origin.size(), url.end());
        auto req = WinHttpOpenRequest(server, L"GET", path.c_str(), nullptr, nullptr, nullptr,
                                      WINHTTP_FLAG_SECURE);
        DWORD redir = WINHTTP_OPTION_REDIRECT_POLICY_NEVER, compress = WINHTTP_DECOMPRESSION_FLAG_GZIP,
              status = 0, size = sizeof(status);
        WinHttpSetOption(req, WINHTTP_OPTION_REDIRECT_POLICY, &redir, sizeof(redir));
        WinHttpSetOption(req, WINHTTP_OPTION_DECOMPRESSION, &compress, sizeof(compress));
        if (WinHttpSendRequest(req, nullptr, 0, nullptr, 0, 0, 0) &&
            WinHttpReceiveResponse(req, nullptr) &&
            WinHttpQueryHeaders(req, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, nullptr,
                                &status, &size, nullptr) &&
            status == 200) {
            char buf[32768];
            DWORD got;
            while (!stop) {
                if (!WinHttpReadData(req, buf, sizeof(buf), &got) || data.size() + got > maxBytes) {
                    data.clear();
                    break;
                }
                if (!got)
                    break;
                data.append(buf, got);
            }
        }
        if (req)
            WinHttpCloseHandle(req);
        if (server)
            WinHttpCloseHandle(server);
        WinHttpCloseHandle(session);
#endif
        return data;
    }
    string cached(string key, string url) {
        auto path = setting("ATLAS_CACHE", root() / "target/atlas-tiles") / key;
        auto old = readFile(path);
        if (!old.empty() &&
            fs::file_time_type::clock::now() - fs::last_write_time(path) < chrono::hours(168))
            return old;
        auto body = download(url);
        if (body.empty()) {
            if (!old.empty())
                return old;
            throw runtime_error("tile offline");
        }
        error_code ec;
        fs::create_directories(path.parent_path(), ec);
        auto temp =
            path.string() + "." + to_string(chrono::steady_clock::now().time_since_epoch().count());
        ofstream f(temp, ios::binary);
        f.write(body.data(), body.size());
        f.close();
        if (f)
            fs::rename(temp, path, ec);
        if (ec || !f)
            fs::remove(temp, ec);
        return body;
    }
};
struct Loader {
    Network net;
#ifndef _WIN32
    vector<pid_t> children;
#endif
    mutex mu;
    condition_variable wake;
    View requested{}, complete{};
    bool waiting = false, ready = false;
    Words output;
    thread worker;
    Loader() : worker([this] { run(); }) {}
    ~Loader() {
        {
            lock_guard lock(mu);
            net.stop = true;
        }
        wake.notify_one();
        worker.join();
    }
    Words build(View view) {
        auto info = Json::parse(net.cached("planet.json", "https://tiles.openfreemap.org/planet"));
        int top = clamp(info.at("maxzoom").get<int>(), 0, 22);
        string pattern = info.at("tiles").at(0);
        const auto [u, v, z, width, height] = view;
        double scale = 256 * exp2(z), w = width / 2, h = height / 2;
        for (int detail = int(z); detail >= 0; detail = min(detail - 1, top)) {
            int level = min(detail, top), n = 1 << level;
            double side = scale / n;
            Scene scene;
            try {
                for (int x = int(floor(u * n - w / side)); x <= floor(u * n + w / side); ++x) {
                    for (int y = max(0, int(floor(v * n - h / side)));
                         y < n && y <= floor(v * n + h / side); ++y) {
                        {
                            lock_guard lock(mu);
                            if (net.stop || waiting)
                                return {};
                        }
                        string a = to_string(level), b = to_string((x % n + n) % n), c = to_string(y),
                               url = pattern;
                        url.replace(url.find("{z}"), 3, a);
                        url.replace(url.find("{x}"), 3, b);
                        url.replace(url.find("{y}"), 3, c);
                        auto data = net.cached(a + "-" + b + "-" + c + ".pbf", url);
                        scene.tile(data, (x - u * n) * side, (y - v * n) * side, side, w, h, detail);
                    }
                }
                return scene.finish();
            } catch (Dense &) {
            }
        }
        throw runtime_error("tile complexity");
    }
    void run() {
        unique_lock lock(mu);
        while (true) {
            wake.wait(lock, [&] { return net.stop || waiting; });
            if (net.stop)
                return;
            auto view = requested;
            waiting = false;
            lock.unlock();
            Words data;
            try {
                data = build(view);
            } catch (const exception &e) {
                if (!net.stop)
                    fprintf(stderr, "Atlas: %s\n", e.what());
            }
            lock.lock();
            if (!waiting) {
                output = std::move(data);
                complete = view;
                ready = true;
            }
        }
    }
};
Loader *loader;
extern "C" void atlas_stop() {
    delete loader;
    loader = nullptr;
}
extern "C" void atlas_request(const double *view) {
    if (!loader)
        loader = new Loader();
    lock_guard lock(loader->mu);
    copy_n(view, 5, loader->requested.begin());
    loader->waiting = true;
    loader->ready = false;
    loader->wake.notify_one();
}
extern "C" int atlas_read(void *dst, unsigned capacity, double *view) {
    if (!loader)
        return 0;
#ifndef _WIN32
    auto &children = loader->children;
    children.erase(remove_if(children.begin(), children.end(),
                             [](pid_t pid) { return waitpid(pid, nullptr, WNOHANG) != 0; }),
                   children.end());
#endif
    lock_guard lock(loader->mu);
    if (!loader->ready)
        return 0;
    loader->ready = false;
    size_t size = loader->output.size() * 4;
    if (!size || size > capacity)
        return -1;
    memcpy(dst, loader->output.data(), size);
    copy_n(loader->complete.data(), 5, view);
    return int(size);
}

bool valid(const string &name) {
    return !name.empty() && name.size() <= 31 &&
           name.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-") ==
               string::npos;
}
extern "C" int atlas_saved(int dir, char *name, double *location) try {
    vector<pair<fs::file_time_type, string>> surveys;
    if (!fs::is_directory(maps()))
        return 0;
    for (auto &entry : fs::directory_iterator(maps())) {
        string id = entry.path().filename().string();
        if (!valid(id) || entry.is_symlink() || !entry.is_directory())
            continue;
        if (fs::is_regular_file(entry.path() / "map.fmap") &&
            fs::is_regular_file(entry.path() / "survey.json"))
            surveys.emplace_back(entry.last_write_time(), id);
    }
    if (surveys.empty())
        return 0;
    sort(surveys.rbegin(), surveys.rend());
    int n = int(surveys.size()), i = 0;
    if (dir)
        for (int k = 0; k < n; ++k)
            if (surveys[k].second == name)
                i = (k + n + dir) % n;
    for (int k = 0; k < n; k++, i = (i + n + (dir < 0 ? -1 : 1)) % n) {
        auto &id = surveys[i].second;
        auto meta = Json::parse(readFile(maps() / id / "survey.json"), nullptr, false);
        if (!meta.is_object() || !meta["lat"].is_number() || !meta["lon"].is_number() ||
            !meta["size"].is_number())
            continue;
        double lat = meta["lat"], lon = meta["lon"], size = meta["size"];
        if (lat < -80 || lat > 84 || abs(lon) > 180 || size < 16 || size > 40075016)
            continue;
        location[0] = lat;
        location[1] = lon;
        location[2] = size;
        memcpy(name, id.c_str(), id.size() + 1);
        return int(id.size());
    }
    return 0;
} catch (...) {
    return 0;
}

#ifdef _WIN32
using Child = intptr_t;
#else
using Child = pid_t;
#endif
Child importer = 0;
int launch(vector<string> args, bool track = false) {
    vector<char *> argv;
#ifdef _WIN32
    string program = args[0];
    for (auto &arg : args)
        arg = "\"" + arg + "\"";
#endif
    for (auto &arg : args)
        argv.push_back(arg.data());
    argv.push_back(nullptr);
#ifdef _WIN32
    auto child = _spawnv(track ? _P_NOWAIT : _P_DETACH, program.c_str(), argv.data());
    if (child == -1)
        return -1;
#else
#ifdef __APPLE__
    auto env = *_NSGetEnviron();
#else
    auto env = ::environ;
#endif
    // Keep local map launches out of the parent process's room.
    vector<char *> local;
    string engine = "COMPUTER_ENGINE_DIR=" + (root() / "engine").string();
    if (args.size() > 1 && args[1] == "play") {
        for (char **i = env; *i; i++) {
            if (!strncmp(*i, "COMPUTER_ROOM_ID=", 17) || !strncmp(*i, "COMPUTER_ENGINE_DIR=", 20) ||
                !strncmp(*i, "COMPUTER_PROJECT_DIR=", 21))
                continue;
            local.push_back(*i);
        }
        local.push_back(engine.data());
        local.push_back(nullptr);
        env = local.data();
    }
    Child child;
    if (posix_spawn(&child, argv[0], nullptr, nullptr, argv.data(), env))
        return -1;
    if (!track) {
        // Let the desktop reap the independent editor when it exits.
        loader->children.push_back(child);
    }
#endif
    if (track)
        importer = child;
    return 1;
}
// Resolve the sibling of the running desktop, independent of Finder's cwd.
fs::path importTool() {
#ifdef _WIN32
    wchar_t exe[32768];
    auto len = GetModuleFileNameW(nullptr, exe, 32768);
    if (!len || len >= 32768)
        return {};
    return fs::path(exe).parent_path() / L"atlas-import.exe";
#elif defined(__APPLE__)
    char exe[PATH_MAX];
    uint32_t n = sizeof(exe);
    if (_NSGetExecutablePath(exe, &n))
        return {};
    return fs::canonical(exe).parent_path() / "atlas-import";
#else
    return fs::canonical("/proc/self/exe").parent_path() / "atlas-import";
#endif
}
extern "C" int atlas_action(int kind, const char *name, const double *location) try {
    if (kind == 0) {
        if (!importer)
            return -1;
        int status = 0;
#ifdef _WIN32
        if (WaitForSingleObject((HANDLE)importer, 0) == WAIT_TIMEOUT)
            return 0;
        _cwait(&status, importer, 0);
#else
        auto pid = waitpid(importer, &status, WNOHANG);
        if (pid == 0)
            return 0;
        if (pid < 0)
            status = -1;
#endif
        importer = 0;
        return status == 0 ? 1 : -1;
    }
    if (kind == 1) {
        auto id = "atlas-" + to_string(chrono::duration_cast<chrono::milliseconds>(
                                           chrono::system_clock::now().time_since_epoch())
                                           .count());
        return launch({importTool().string(), "survey", id,
                       to_string(location[0]), to_string(location[1]), to_string(int(location[2]))},
                      true);
    }
    if (!loader || !valid(name))
        return -1;
    auto dir = maps() / name;
    if (fs::is_symlink(dir))
        return -1;
    if (kind == 2) {
        auto doc = dir / "map.fmap";
        if (!fs::is_regular_file(doc) || fs::is_symlink(doc))
            return -1;
        auto player = root() / "target/world/native/player";
#ifdef __APPLE__
        char path[PATH_MAX];
        uint32_t n = sizeof(path);
        if (!_NSGetExecutablePath(path, &n) && fs::canonical(path).filename() == "ComputerJack")
            player = fs::canonical(path);
#elif defined(_WIN32)
        player += ".exe";
#endif
        return launch({setting("ATLAS_PLAYER", player).string(), "play", "--map", doc.string()});
    }
#ifdef __APPLE__
    return launch({"/usr/bin/open", "-R", (dir / "atlas.glb").string()});
#elif defined(_WIN32)
    return launch({"explorer.exe", dir.string()});
#else
    return launch({"/usr/bin/xdg-open", dir.string()});
#endif
} catch (...) {
    return -1;
}
} // namespace atlas
