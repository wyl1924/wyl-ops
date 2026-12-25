#pragma once

#include <algorithm>
#include <cstdint>
#include <fstream>
#include <set>
#include <string>
#include <vector>

namespace wyl {
// Inspect a private, immutable copy before passing it to the system extractor.
// Check both indexes so local headers cannot redirect a safe central entry.
inline bool safeZip(const std::string& path) {
    std::ifstream input(path, std::ios::binary | std::ios::ate);
    const auto size = static_cast<int64_t>(input.tellg());
    if (size < 22 || size >= UINT32_MAX) return false;
    auto read = [&](size_t offset, void* output, size_t len) {
        return static_cast<bool>(input.seekg(offset).read(static_cast<char*>(output), len));
    };
    auto word = [](const uint8_t* p) -> uint32_t { return p[0] | (p[1] << 8); };
    auto dword = [&](const uint8_t* p) { return word(p) | (word(p + 2) << 16); };
    std::vector<uint8_t> tail(std::min<int64_t>(size, 65535 + 22));
    if (!read(size - tail.size(), tail.data(), tail.size())) return false;
    int end = static_cast<int>(tail.size()) - 22;
    while (end >= 0 && dword(tail.data() + end) != 0x06054b50) --end;
    if (end < 0) return false;
    const auto* eocd = tail.data() + end;
    const auto count = word(eocd + 10);
    const uint64_t central = dword(eocd + 16);
    const uint64_t limit = central + dword(eocd + 12);
    if (count > 50000 || word(eocd + 8) != count || dword(eocd + 4) != 0 ||
        end + 22 + word(eocd + 20) != tail.size() || limit != size - tail.size() + end) return false;

    uint64_t position = central;
    std::set<std::string> names;
    for (uint32_t i = 0; i < count; ++i) {
        uint8_t header[46], local[30];
        if (!read(position, header, sizeof(header)) || dword(header) != 0x02014b50) return false;
        const uint64_t localOffset = dword(header + 42);
        const auto length = word(header + 28);
        const auto type = word(header + 40) & 0170000;
        if (!length || length > 4096 || word(header + 8) & 1 || dword(header + 24) == UINT32_MAX ||
            (type != 0 && type != 0040000 && type != 0100000) ||
            !read(localOffset, local, sizeof(local)) || dword(local) != 0x04034b50 ||
            word(local + 26) != length || word(local + 6) != word(header + 8) ||
            localOffset + sizeof(local) + length + word(local + 28) + dword(header + 20) > central) return false;
        std::string name(length, '\0'), original(length, '\0');
        if (!read(position + sizeof(header), name.data(), length) ||
            !read(localOffset + sizeof(local), original.data(), length) ||
            original != name || name.find('\0') != std::string::npos || name.find('\\') != std::string::npos ||
            name.front() == '/' || name.find("//") != std::string::npos ||
            ("/" + name + "/").find("/../") != std::string::npos ||
            ("/" + name + "/").find("/./") != std::string::npos || !names.insert(name).second) return false;
        position += sizeof(header) + length + word(header + 30) + word(header + 32);
    }
    return position == limit;
}
} // namespace wyl
