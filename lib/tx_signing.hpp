// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>

#pragma once
#include <limits>
#include <memory>
#include <openssl/bn.h>
#include "known_networks.hpp"
#include "tx_builder.hpp"

namespace octra {

struct TxProfile {
    std::string chain;
    std::string domain;
};

enum class TxFormat { historical, opening };

inline bool tx_label(const std::string& value) {
    return !value.empty() && value.size() <= 1024 && value.find_first_not_of(
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-") == std::string::npos;
}

inline TxProfile tx_profile(const std::string& chain, const std::string& domain) {
    return {chain, domain.empty() ? chain : domain};
}

inline void validate_tx_settings(const TxProfile& profile) {
    if (profile.chain.empty())
        throw TxInputError("Transaction chain id is not configured in wallet settings");
    if (!tx_label(profile.chain) || (!profile.domain.empty() && !tx_label(profile.domain)))
        throw TxInputError("Transaction signing settings are invalid");
}

inline const std::string& tx_signing_domain(const TxProfile& pin) {
    return pin.domain.empty() ? pin.chain : pin.domain;
}

inline std::string tx_report_value(const nlohmann::json& report, const char* field) {
    if (!report.is_object() || !report.contains(field)) return "<missing>";
    const auto& value = report[field];
    if (value.is_string()) {
        const auto& text = value.get_ref<const std::string&>();
        return text.empty() ? "<historical>" : text;
    }
    return value.dump();
}

inline TxFormat tx_format(const TxProfile& pin, const nlohmann::json& runtime, bool fee_order) {
    validate_tx_settings(pin);
    const auto mismatch = [&] {
        return "transaction RPC profile differs: rpc chain = " + tx_report_value(runtime, "chain_id")
            + ", wallet chain = " + pin.chain
            + ", rpc domain = " + tx_report_value(runtime.is_object() ? runtime.value("tx_signing", nlohmann::json()) : nlohmann::json(), "domain")
            + ", wallet domain = " + pin.domain
            + ", set chain id and signing domain in wallet settings";
    };
    if (!runtime.is_object() || !runtime.contains("chain_id") || runtime["chain_id"] != pin.chain)
        throw TxInputError(mismatch());
    if (!runtime.contains("tx_signing")) {
        if (pin.chain == mainnet_network.chain)
            throw TxInputError("transaction signing profile unavailable: wallet chain = " + pin.chain
                + ", mainnet RPC must report the opening signing profile, update the node or set another RPC");
        if (fee_order)
            throw TxInputError("Program fee order requires the opening signing profile: wallet chain = " + pin.chain
                + ", rpc signing = historical");
        return TxFormat::historical;
    }
    if (!runtime["tx_signing"].is_object())
        throw TxInputError("transaction signing profile unavailable: wallet chain = " + pin.chain
            + ", wallet domain = " + pin.domain);
    const auto& report = runtime["tx_signing"];
    const auto reported = report.value("domain", nlohmann::json());
    if (!report.contains("mode") || report["mode"] != "opening" || !reported.is_string()
        || (reported.get_ref<const std::string&>().empty() ? pin.chain : reported.get<std::string>()) != tx_signing_domain(pin))
        throw TxInputError(mismatch());
    return TxFormat::opening;
}

inline std::string tx_operation_label(const std::string& op, bool fee_order) {
    if (op == "deploy") throw TxInputError("program package required");
    const bool program = op == "call" || op == "program_deploy"
        || op == "program_exec" || op == "multi_exec" || op == "upgrade" || op == "program_upgrade";
    const bool circle = op == "deploy_circle" || op.rfind("circle_", 0) == 0;
    if (program) return fee_order ? "octra:fee_order:program" : "octra:transaction:program";
    if (circle) return fee_order ? "octra:fee_order:circle" : "octra:transaction:circle";
    if (op == "stealth") return fee_order ? "octra:fee_order:stealth" : "octra:transaction:stealth";
    if (op == "claim") return fee_order ? "octra:fee_order:claim" : "octra:transaction:claim";
    return "";
}

inline std::string tx_signing_bytes(const TxProfile& pin, const Transaction& tx, const FeeLimits* limits = nullptr) {
    validate_tx_settings(pin);
    const auto& domain = tx_signing_domain(pin);
    const auto body = signing_json(tx, limits);
    std::string out;
    const auto put = [&](const std::string& field) {
        if (field.size() > std::numeric_limits<uint32_t>::max())
            throw TxInputError("transaction signing field exceeds wire length");
        const auto n = static_cast<uint32_t>(field.size());
        for (int shift : {24, 16, 8, 0}) out.push_back(static_cast<char>((n >> shift) & 255));
        out.append(field);
    };
    const auto family = tx_operation_label(tx.op_type.empty() ? "standard" : tx.op_type, limits != nullptr);
    if (!family.empty()) {
        put(family);
        put(pin.chain);
    } else if (limits) {
        put("octra:transaction:fee_limit");
        put(pin.chain);
    } else if (pin.chain == domain) put("octra:transaction:network");
    else {
        put("octra:transaction:scope");
        put(pin.chain);
    }
    put(domain);
    put(body);
    return out;
}

inline void check_program_offer(const nlohmann::json& quote, const std::string& op, const FeeLimits& limits) {
    if (!quote.is_object() || quote.size() != 8 || !quote.contains("operation") || quote["operation"] != op
        || !quote.contains("fee_format") || quote["fee_format"] != "measured_program"
        || !quote.contains("vm_budget") || quote["vm_budget"] != limits.vm_budget
        || !quote.contains("parent_epoch") || !quote["parent_epoch"].is_number_integer() || quote["parent_epoch"] < 0
        || !quote.contains("parent_root") || !quote["parent_root"].is_string())
        throw TxInputError("Program quote differs from the requested terms");
    const auto& root = quote.at("parent_root").get_ref<const std::string&>();
    if ((root.size() != 64 && root.size() != 128) || root.find_first_not_of("0123456789abcdef") != std::string::npos)
        throw TxInputError("Program price has no valid parent root");
    using Big = std::unique_ptr<BIGNUM, decltype(&BN_free)>;
    const auto amount = [](const std::string& raw) {
        if (raw.empty() || raw.size() > 1024 || raw.front() == '0' || raw.find_first_not_of("0123456789") != std::string::npos)
            throw TxInputError("Program price needs positive decimal terms");
        BIGNUM* number = nullptr;
        const auto digits = BN_dec2bn(&number, raw.c_str());
        Big result(number, BN_free);
        if (!result || digits != static_cast<int>(raw.size())) throw TxInputError("Program price cannot be read");
        return result;
    };
    const auto term = [&](const char* key) {
        if (!quote.contains(key) || !quote[key].is_string()) throw TxInputError("Program quote is missing a price term");
        return amount(quote[key].get_ref<const std::string&>());
    };
    const auto floor = term("operation_floor_raw"), price = term("unit_price_raw"), held = term("reservation_raw");
    const auto work = amount(limits.vm_budget), cap = amount(limits.max_fee);
    Big cost(BN_new(), BN_free);
    std::unique_ptr<BN_CTX, decltype(&BN_CTX_free)> context(BN_CTX_new(), BN_CTX_free);
    if (!cost || !context || BN_mul(cost.get(), price.get(), work.get(), context.get()) != 1)
        throw TxInputError("Program reservation cannot be calculated");
    const auto* expected = BN_cmp(cost.get(), floor.get()) < 0 ? floor.get() : cost.get();
    if (BN_cmp(held.get(), expected) != 0) throw TxInputError("Program reservation differs from its price and budget");
    if (BN_cmp(held.get(), cap.get()) > 0) throw TxInputError("Program reservation exceeds the approved fee");
}

inline void sign_fee_fields(Transaction& tx, const FeeLimits& limits, const uint8_t sk[64], const TxProfile& pin) {
    if (tx.public_key != base64_encode(sk + 32, 32) || tx.from != derive_address_from_pubkey(sk + 32))
        throw TxInputError("fee order sender differs from signing key");
    const auto bytes = tx_signing_bytes(pin, tx, &limits);
    tx.signature = ed25519_sign_detached(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size(), sk);
}

inline nlohmann::json sign_fee_order(Transaction tx, const FeeLimits& limits, const uint8_t sk[64], const TxProfile& pin) {
    sign_fee_fields(tx, limits, sk, pin);
    return build_tx_json(tx, &limits);
}

inline void sign_for_network(Transaction& tx, const uint8_t sk[64], const TxProfile& pin,
    const nlohmann::json& runtime) {
    const auto bytes = tx_format(pin, runtime, false) == TxFormat::historical
        ? signing_json(tx) : tx_signing_bytes(pin, tx);
    tx.signature = ed25519_sign_detached(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size(), sk);
}

}