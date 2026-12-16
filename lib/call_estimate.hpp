// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>

#pragma once

#include <string>

#include "json.hpp"

namespace octra {

inline bool call_decimal(const std::string& value, bool positive) {
    if (value.empty() || value.size() > 1024 || (value.size() > 1 && value.front() == '0')
        || (positive && value.front() == '0')) return false;
    return value.find_first_not_of("0123456789") == std::string::npos;
}

inline bool call_decimal(const nlohmann::json& value, bool positive) {
    return value.is_string() && call_decimal(value.get_ref<const std::string&>(), positive);
}

inline bool call_root(const nlohmann::json& value) {
    if (!value.is_string()) return false;
    const auto& root = value.get_ref<const std::string&>();
    return root.size() == 64 && root.find_first_not_of("0123456789abcdef") == std::string::npos;
}

struct CallEstimateResult {
    bool ok = false;
    nlohmann::json value;
    std::string error;
};

inline CallEstimateResult inspect_call_estimate(
    const nlohmann::json& value,
    const std::string& target,
    const std::string& method,
    const std::string& caller,
    const std::string& amount,
    bool circle) {
    CallEstimateResult out;
    const auto fail = [&] {
        out.error = "Call work estimate is invalid";
        return out;
    };
    const auto identity = circle ? "circle_id" : "address";
    if (!value.is_object()
        || value.value(identity, nlohmann::json()) != target
        || value.value("method", nlohmann::json()) != method
        || value.value("caller", nlohmann::json()) != caller
        || (value.contains("amount") && value["amount"] != amount)
        || !call_root(value.value("parent_root", nlohmann::json()))
        || !value.contains("parent_epoch") || !value["parent_epoch"].is_number_integer()
        || value["parent_epoch"] < 0
        || !call_decimal(value.value("work", nlohmann::json()), false)
        || !call_decimal(value.value("work_per_raw", nlohmann::json()), true)
        || (circle && !call_decimal(value.value("work_cap", nlohmann::json()), true))
        || !call_decimal(value.value("ou_needed", nlohmann::json()), true)) return fail();
    const auto& needed = value["ou_needed"].get_ref<const std::string&>();
    if (needed.size() > 8 || needed == "0") return fail();
    const bool has_checks = value.contains("checks");
    const bool has_price = value.contains("check_price");
    if (has_checks != has_price) return fail();
    if (has_checks) {
        if (!value["checks"].is_number_integer() || value["checks"] < 0
            || value["checks"] > 1000000
            || !call_decimal(value["check_price"], true)) return fail();
        if (value["checks"] > 0 && value["check_price"] == "0") return fail();
    }
    out.ok = true;
    out.value = value;
    return out;
}

enum class CallFeeState {
    accept,
    increase,
    below,
    invalid
};

struct CallFeeDecision {
    CallFeeState state = CallFeeState::invalid;
    bool root_changed = false;
};

inline CallFeeDecision decide_call_fee(
    const std::string& needed,
    const std::string& root,
    const std::string& previous_root,
    const std::string& previous_needed,
    const std::string& selected) {
    CallFeeDecision out;
    if (!call_decimal(needed, true)
        || (!previous_root.empty() && !call_root(nlohmann::json(previous_root)))
        || (!previous_needed.empty() && !call_decimal(previous_needed, true))
        || (!selected.empty() && !call_decimal(selected, true))) return out;
    if (root.size() != 64 || root.find_first_not_of("0123456789abcdef") != std::string::npos)
        return out;
    out.root_changed = !previous_root.empty() && previous_root != root;
    if (!previous_needed.empty() && needed.size() >= previous_needed.size()
        && (needed.size() != previous_needed.size() || needed > previous_needed)) {
        out.state = CallFeeState::increase;
        return out;
    }
    if (!selected.empty() && needed.size() >= selected.size()
        && (needed.size() != selected.size() || needed > selected)) {
        out.state = CallFeeState::below;
        return out;
    }
    out.state = CallFeeState::accept;
    return out;
}

}