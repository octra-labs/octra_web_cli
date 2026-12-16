// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>

#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "json.hpp"

namespace octra::program_create {

inline constexpr int64_t source_minimum = 200000;
inline constexpr size_t record_slack = 256;

struct SourceText {
    std::string path;
    std::string body;
};

inline bool creation_parent(const std::string& address) {
    static const std::string digits = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    if (address.size() != 47 || address.rfind("oct", 0) != 0) return false;
    std::vector<uint32_t> value;
    for (size_t at = 3; at < address.size(); ++at) {
        const auto digit = digits.find(address[at]);
        if (digit == std::string::npos) return false;
        uint32_t carry = static_cast<uint32_t>(digit);
        for (auto& byte : value) {
            carry += byte * 58;
            byte = carry & 0xff;
            carry >>= 8;
        }
        for (; carry; carry >>= 8) value.push_back(carry & 0xff);
    }
    return value.size() > 32;
}

inline std::string message(const std::string& package_b64, const std::string& params_text) {
    return "{\"program_create\":" + nlohmann::json(package_b64).dump() + ",\"params\":" + params_text + "}";
}

inline std::string source_text(const std::vector<SourceText>& files) {
    if (files.size() == 1 && files[0].path == "main.aml") return files[0].body;
    nlohmann::ordered_json rows = nlohmann::ordered_json::object();
    for (const auto& file : files) rows[file.path] = file.body;
    return rows.dump();
}

inline size_t record_bytes(const std::string& source, const std::string& abi, const std::string& report,
    const std::string& certificate) {
    const nlohmann::ordered_json record = {
        {"version", 1},
        {"source", source},
        {"abi", abi},
        {"report", report.empty() ? nlohmann::ordered_json(nullptr) : nlohmann::ordered_json(report)},
        {"certificate", certificate.empty() ? nlohmann::ordered_json(nullptr) : nlohmann::ordered_json(certificate)},
        {"code_hash", std::string(64, '0')}
    };
    return record.dump().size();
}

inline int64_t minimum_ou(size_t record) {
    const auto padded = record + record / 8 + record_slack;
    return source_minimum + static_cast<int64_t>((padded + 15) / 16);
}

}