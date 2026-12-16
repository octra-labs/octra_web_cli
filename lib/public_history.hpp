// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>

#pragma once
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <map>
#include <mutex>
#include <optional>
#include <string>
#include <vector>
#include <leveldb/db.h>
#include <leveldb/write_batch.h>
#include "json.hpp"

namespace octra::public_history {

struct Span {
    int64_t lo = 0;
    int64_t hi = 0;
    int64_t total = 0;
    int64_t older_lo = 0;
    int64_t older_hi = 0;
};

struct Frame {
    int64_t total = 0;
    int64_t offset = 0;
    int64_t count = 0;
    int64_t limit = 0;
};

inline int64_t top(const Frame& frame) { return frame.total - frame.offset; }

inline int64_t bottom(const Frame& frame) { return top(frame) - frame.count; }

inline bool valid(const Frame& frame) {
    return frame.total >= 0 && frame.offset >= 0 && frame.count >= 0 && frame.limit > 0
        && frame.count <= frame.limit && bottom(frame) >= 0
        && (frame.count == frame.limit || bottom(frame) == 0);
}

struct Fit {
    bool conflict = false;
    bool anchored = false;
    bool older = false;
    bool older_conflict = false;
};

inline Span settle(const Span& span, const Fit& fit) {
    const Span alone{span.lo, span.hi, span.total, 0, 0};
    if (span.older_lo >= span.older_hi || fit.older_conflict) return alone;
    if (span.lo >= span.older_hi) return span;
    return fit.older ? Span{std::min(span.lo, span.older_lo), span.hi, span.total, 0, 0} : alone;
}

inline bool head(const Frame& frame) {
    return frame.offset == 0 && frame.count > 0;
}

inline bool reset(const std::optional<Span>& held, const Frame& frame, const Fit& fit) {
    return held && (fit.conflict || (head(frame) && !fit.anchored && !fit.older && top(frame) <= held->hi));
}

inline Span merge(const std::optional<Span>& held, const Frame& frame, const Fit& fit) {
    if (!held || reset(held, frame, fit)) return {bottom(frame), top(frame), frame.total, 0, 0};
    const int64_t total = std::max(held->total, frame.total);
    if (fit.anchored)
        return settle({std::min(held->lo, bottom(frame)), std::max(held->hi, top(frame)), total,
            held->older_lo, held->older_hi}, fit);
    if (head(frame) && top(frame) > held->hi) {
        const int64_t kept = std::min(held->hi, bottom(frame));
        return kept > held->lo ? Span{bottom(frame), top(frame), total, held->lo, kept}
            : Span{bottom(frame), top(frame), total, 0, 0};
    }
    if (head(frame) && fit.older)
        return {std::min(held->older_lo, bottom(frame)), std::max(held->older_hi, top(frame)), frame.total, 0, 0};
    return settle({held->lo, held->hi, total, held->older_lo, held->older_hi}, fit);
}

inline int64_t start(const Span& span, int64_t offset, int64_t limit) {
    return std::max(span.lo, span.hi - offset - limit);
}

inline bool covers(const std::optional<Span>& held, int64_t offset, int64_t limit) {
    if (!held || offset < 0 || limit < 1) return false;
    const int64_t want = held->hi - offset;
    if (want <= 0) return true;
    return want - limit >= held->lo || held->lo == 0;
}

inline bool complete(const std::optional<Span>& held) {
    return held && held->lo == 0 && held->hi == held->total;
}

inline std::string hex(const std::string& text) {
    static const char digits[] = "0123456789abcdef";
    std::string out;
    out.reserve(text.size() * 2);
    for (const unsigned char c : text) {
        out.push_back(digits[c >> 4]);
        out.push_back(digits[c & 15]);
    }
    return out;
}

inline std::string place(int64_t position) {
    char text[24];
    std::snprintf(text, sizeof(text), "%015lld", static_cast<long long>(position));
    return text;
}

struct Refused {
    nlohmann::json rejected = nlohmann::json::array();
    nlohmann::json dropped = nlohmann::json::array();
    double at = 0.0;
};

inline nlohmann::json window(const Refused& kept, double top, double bottom) {
    std::vector<nlohmann::json> rows;
    for (const auto* list : {&kept.rejected, &kept.dropped})
        for (const auto& row : *list) {
            const double stamp = row.is_object() && row.contains("timestamp") && row["timestamp"].is_number()
                ? row["timestamp"].get<double>() : 0.0;
            if (stamp < top && stamp >= bottom) rows.push_back(row);
        }
    std::stable_sort(rows.begin(), rows.end(), [](const nlohmann::json& left, const nlohmann::json& right) {
        return left.value("timestamp", 0.0) > right.value("timestamp", 0.0);
    });
    return nlohmann::json(rows);
}

class Store {
    leveldb::DB* db_ = nullptr;
    std::mutex mtx_;
    std::map<std::string, Refused> refused_;

    static std::string scope(const std::string& chain, const std::string& addr) {
        return hex(chain) + ":" + addr + ":";
    }

    std::string get_u(const std::string& key) {
        std::string value;
        if (!db_ || !db_->Get(leveldb::ReadOptions(), key, &value).ok()) return {};
        return value;
    }

    std::optional<Span> span_u(const std::string& chain, const std::string& addr) {
        const auto raw = get_u("span:" + scope(chain, addr));
        if (raw.empty()) return std::nullopt;
        const auto doc = nlohmann::json::parse(raw, nullptr, false);
        if (!doc.is_object() || !doc.contains("lo") || !doc.contains("hi") || !doc.contains("total")
            || !doc["lo"].is_number_integer() || !doc["hi"].is_number_integer()
            || !doc["total"].is_number_integer()) return std::nullopt;
        const auto older = [&](const char* key) {
            return doc.contains(key) && doc[key].is_number_integer() ? doc[key].get<int64_t>() : 0;
        };
        const Span span{doc["lo"].get<int64_t>(), doc["hi"].get<int64_t>(), doc["total"].get<int64_t>(),
            older("older_lo"), older("older_hi")};
        if (span.lo < 0 || span.lo > span.hi || span.hi > span.total || span.older_lo < 0
            || span.older_lo > span.older_hi || (span.older_hi > span.older_lo && span.older_hi > span.lo))
            return std::nullopt;
        return span;
    }

    void drop_places_u(leveldb::WriteBatch& batch, const std::string& chain, const std::string& addr) {
        const std::string prefix = "pos:" + scope(chain, addr);
        auto* it = db_->NewIterator(leveldb::ReadOptions());
        for (it->Seek(prefix); it->Valid() && it->key().starts_with(prefix); it->Next())
            batch.Delete(it->key());
        delete it;
    }

public:
    Store() = default;
    Store(const Store&) = delete;
    Store& operator=(const Store&) = delete;
    ~Store() { delete db_; }

    bool open(const std::string& path) {
        std::lock_guard<std::mutex> lock(mtx_);
        if (db_) return true;
        leveldb::Options options;
        options.create_if_missing = true;
        return leveldb::DB::Open(options, path, &db_).ok();
    }

    bool is_open() {
        std::lock_guard<std::mutex> lock(mtx_);
        return db_ != nullptr;
    }

    std::optional<Span> span(const std::string& chain, const std::string& addr) {
        std::lock_guard<std::mutex> lock(mtx_);
        return span_u(chain, addr);
    }

    std::optional<nlohmann::json> row(const std::string& chain, const std::string& hash) {
        std::lock_guard<std::mutex> lock(mtx_);
        const auto doc = nlohmann::json::parse(get_u("row:" + hex(chain) + ":" + hash), nullptr, false);
        if (!doc.is_object()) return std::nullopt;
        return doc;
    }

    std::optional<Span> apply(const std::string& chain, const std::string& addr,
        const Frame& frame, const nlohmann::json& rows) {
        std::lock_guard<std::mutex> lock(mtx_);
        if (!db_ || chain.empty() || addr.empty() || !rows.is_array()
            || static_cast<int64_t>(rows.size()) != frame.count || !valid(frame)) return std::nullopt;
        for (const auto& row : rows)
            if (!row.is_object() || !row.contains("hash") || !row["hash"].is_string()
                || row["hash"].get<std::string>().empty()) return std::nullopt;
        const auto held = span_u(chain, addr);
        const std::string base = scope(chain, addr);
        Fit fit;
        for (int64_t k = 0; held && k < frame.count; ++k) {
            const int64_t position = top(frame) - 1 - k;
            const bool inside = position >= held->lo && position < held->hi;
            const bool older = position >= held->older_lo && position < held->older_hi;
            const auto known = inside || older ? get_u("pos:" + base + place(position)) : std::string();
            if (known.empty()) continue;
            const bool same = known == rows[k]["hash"].get<std::string>();
            fit.conflict = fit.conflict || (inside && !same);
            fit.anchored = fit.anchored || (inside && same);
            fit.older_conflict = fit.older_conflict || (older && !same);
            fit.older = fit.older || (older && same);
        }
        const Span next = merge(held, frame, fit);
        leveldb::WriteBatch batch;
        if (reset(held, frame, fit)) drop_places_u(batch, chain, addr);
        for (int64_t k = 0; k < frame.count; ++k) {
            const auto hash = rows[k]["hash"].get<std::string>();
            const std::string row_key = "row:" + hex(chain) + ":" + hash;
            if (get_u(row_key).empty()) batch.Put(row_key, rows[k].dump());
            batch.Put("pos:" + base + place(top(frame) - 1 - k), hash);
        }
        batch.Put("span:" + base, nlohmann::json{{"lo", next.lo}, {"hi", next.hi}, {"total", next.total},
            {"older_lo", next.older_lo}, {"older_hi", next.older_hi}}.dump());
        leveldb::WriteOptions options;
        options.sync = true;
        if (!db_->Write(options, &batch).ok()) return std::nullopt;
        return next;
    }

    void keep_refused(const std::string& chain, const std::string& addr, const Refused& refused) {
        std::lock_guard<std::mutex> lock(mtx_);
        refused_[scope(chain, addr)] = refused;
    }

    std::optional<Refused> refused(const std::string& chain, const std::string& addr) {
        std::lock_guard<std::mutex> lock(mtx_);
        const auto found = refused_.find(scope(chain, addr));
        if (found == refused_.end()) return std::nullopt;
        return found->second;
    }

    nlohmann::json view(const std::string& chain, const std::string& addr, int64_t offset, int64_t limit) {
        std::lock_guard<std::mutex> lock(mtx_);
        nlohmann::json rows = nlohmann::json::array();
        const auto held = span_u(chain, addr);
        if (!held || offset < 0 || limit < 1) return rows;
        const std::string base = scope(chain, addr);
        for (int64_t position = held->hi - offset - 1; position >= start(*held, offset, limit); --position) {
            const auto hash = get_u("pos:" + base + place(position));
            const auto raw = hash.empty() ? std::string() : get_u("row:" + hex(chain) + ":" + hash);
            const auto row = nlohmann::json::parse(raw, nullptr, false);
            if (!row.is_object()) return nlohmann::json::array();
            rows.push_back(row);
        }
        return rows;
    }
};

}