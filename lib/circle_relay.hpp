// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>

#pragma once

#include <algorithm>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include "json.hpp"

namespace octra::circle_relay {

inline constexpr int attempts = 10;
inline constexpr int64_t first_lead = 3;
inline constexpr int64_t max_lead = 8;
inline constexpr int64_t claim_window = 1000;

inline std::optional<int64_t> epoch_value(const nlohmann::json& value) {
    if (value.is_number_unsigned()) {
        const auto number = value.get<uint64_t>();
        if (number > static_cast<uint64_t>(INT64_MAX)) return std::nullopt;
        return static_cast<int64_t>(number);
    }
    if (value.is_number_integer()) {
        const auto number = value.get<int64_t>();
        if (number < 0) return std::nullopt;
        return number;
    }
    if (!value.is_string()) return std::nullopt;
    const auto& text = value.get_ref<const std::string&>();
    if (text.empty() || text.size() > 18 || (text.size() > 1 && text[0] == '0')
        || !std::all_of(text.begin(), text.end(), [](char c) { return c >= '0' && c <= '9'; }))
        return std::nullopt;
    return std::stoll(text);
}

inline std::optional<int64_t> field_epoch(const nlohmann::json& body, const char* key) {
    if (!body.is_object() || !body.contains(key)) return std::nullopt;
    return epoch_value(body[key]);
}

inline std::string claim_subject(const std::string& circle, const std::string& intent, const std::string& relay,
    int64_t epoch, int64_t expiry) {
    return "octra_circle_relay_claim|" + circle + "|" + intent + "|" + relay + "|"
        + std::to_string(epoch) + "|" + std::to_string(expiry);
}

inline std::string cancel_subject(const std::string& circle, const std::string& intent, const std::string& relay,
    int64_t epoch, const std::string& reason, const std::string& key) {
    return "octra_circle_relay_cancel|" + circle + "|" + intent + "|" + relay + "|"
        + std::to_string(epoch) + "|" + reason + "|" + key;
}

struct Ingress {
    std::string intent;
    std::string relay;
    int64_t nonce = 0;
    int code = 0;
    std::string payload_hash;
    int64_t size = 0;
    std::string blob_hash;
    std::string receipt_hash;

    std::string subject(const std::string& circle) const {
        return "octra_circle_ingress_commit|" + circle + "|" + intent + "|" + relay + "|"
            + std::to_string(nonce) + "|" + std::to_string(code) + "|" + payload_hash + "|"
            + std::to_string(size) + "|" + blob_hash + "|" + receipt_hash;
    }

    nlohmann::json payload(const std::string& signature) const {
        nlohmann::json out = {
            {"intent_id", intent},
            {"relay_id", relay},
            {"ingress_nonce", std::to_string(nonce)},
            {"result_code", code},
            {"response_payload_hash", payload_hash},
            {"response_size_bytes", std::to_string(size)},
            {"signature", signature}
        };
        if (!blob_hash.empty()) out["response_ciphertext_blob_hash"] = blob_hash;
        if (!receipt_hash.empty()) out["external_receipt_hash"] = receipt_hash;
        return out;
    }
};

inline bool hex_digest(const std::string& value) {
    return value.size() == 64 && std::all_of(value.begin(), value.end(), [](char c) {
        return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
    });
}

inline std::optional<std::string> owner_message(const std::string& action, const std::string& next) {
    if (action == "offer" && !next.empty()) return nlohmann::json{{"offer", next}}.dump();
    if (action == "accept" && next.empty()) return nlohmann::json{{"accept", true}}.dump();
    if (action == "renounce" && next.empty()) return nlohmann::json{{"renounce", true}}.dump();
    return std::nullopt;
}

inline int64_t choose_lead(const std::vector<int64_t>& seen) {
    int64_t lead = first_lead;
    size_t best = 0;
    for (auto at = seen.rbegin(); at != seen.rend(); ++at) {
        const auto count = static_cast<size_t>(std::count(seen.begin(), seen.end(), *at));
        if (count > best) {
            best = count;
            lead = *at;
        }
    }
    return lead;
}

inline std::optional<int64_t> observed_lead(int64_t head, std::optional<int64_t> landed) {
    if (!landed || *landed <= head) return std::nullopt;
    return std::min<int64_t>(*landed - head, max_lead);
}

inline int64_t claim_expiry(int64_t epoch, int64_t window, std::optional<int64_t> intent_expiry) {
    const auto wanted = epoch + std::max<int64_t>(1, window);
    return intent_expiry ? std::min(wanted, *intent_expiry) : wanted;
}

inline std::string tx_state(const nlohmann::json& reply) {
    if (!reply.is_object()) return "";
    const auto status = reply.value("status", "");
    return status == "confirmed" || status == "rejected" ? status : "";
}

inline std::string refusal_type(const nlohmann::json& reply) {
    if (!reply.is_object() || !reply.contains("error")) return "";
    const auto& error = reply["error"];
    if (error.is_object()) return error.value("type", "");
    return "";
}

inline std::optional<int64_t> landed_epoch(const nlohmann::json& reply) {
    if (!reply.is_object() || !reply.contains("epoch")) return std::nullopt;
    return epoch_value(reply["epoch"]);
}

}