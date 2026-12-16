// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>

#pragma once
#include <initializer_list>
#include <string>

namespace octra {

struct KnownNetwork {
    const char* rpc;
    const char* chain;
    const char* domain;
};

inline constexpr KnownNetwork mainnet_network{"https://octra.network/rpc", "octra-mainnet", "octra-mainnet"};
inline constexpr KnownNetwork devnet_network{
    "https://devnet.octrascan.io/rpc",
    "octra-devnet-9871-cluster",
    "octra-devnet-9871-cluster"};

inline const KnownNetwork* known_network(const std::string& rpc) {
    const auto plain = !rpc.empty() && rpc.back() == '/' ? rpc.substr(0, rpc.size() - 1) : rpc;
    for (const KnownNetwork* network : {&mainnet_network, &devnet_network})
        if (plain == network->rpc) return network;
    return nullptr;
}

struct NetworkFields {
    std::string rpc;
    std::string chain;
    std::string domain;
};

inline NetworkFields known_fields(const NetworkFields& saved) {
    const auto rpc = saved.rpc.empty() ? std::string(mainnet_network.rpc) : saved.rpc;
    const auto* network = known_network(rpc);
    if (!network || !saved.chain.empty() || !saved.domain.empty()) return {rpc, saved.chain, saved.domain};
    return {rpc, network->chain, network->domain};
}

}