// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>

#pragma once

#include <map>
#include <shared_mutex>
#include <string>

namespace octra {

struct NetworkSettings {
    std::string rpc_url;
    std::string chain_id;
    std::string signing_domain;
    std::map<std::string, std::string> signing_domains;
};

inline bool network_same(const NetworkSettings& left, const NetworkSettings& right) {
    return left.rpc_url == right.rpc_url
        && left.chain_id == right.chain_id
        && left.signing_domain == right.signing_domain
        && left.signing_domains == right.signing_domains;
}

template<typename Wallet>
NetworkSettings network_snapshot_write(const Wallet& wallet) {
    return {wallet.rpc_url, wallet.chain_id, wallet.signing_domain, wallet.signing_domains};
}

template<typename Wallet>
NetworkSettings network_snapshot(const Wallet& wallet, std::shared_mutex& mutex) {
    std::shared_lock<std::shared_mutex> lock(mutex);
    return network_snapshot_write(wallet);
}

}