// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>

#pragma once

#include <string>

namespace octra {

inline bool circle_deploy_allowed(const std::string& privacy_class, const std::string& resource_mode) {
    return resource_mode != "public_resources"
        || (privacy_class != "scoped" && privacy_class != "circle");
}

}