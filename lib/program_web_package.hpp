// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>

#pragma once

#include "program_cli_plan.hpp"

namespace octra::program_cli {

SourceResult web_sources(const nlohmann::json& body);
ArtifactResult inspect_web_package(
    const nlohmann::json& body,
    const nlohmann::json& result);
ArtifactResult inspect_linked_web_package(
    const nlohmann::json& body,
    const nlohmann::json& result);

}