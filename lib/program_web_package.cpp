// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>

#include "program_web_package.hpp"

#include <algorithm>
#include <utility>

namespace octra::program_cli {

SourceResult web_sources(const nlohmann::json& body) {
    SourceBundle sources;
    SourceResult invalid;
    invalid.error = "Local Program sources are invalid";
    if (!body.is_object()) return invalid;
    if (body.contains("files")) {
        if (body.contains("source")
            || !body["files"].is_array()
            || body["files"].empty()
            || (body.contains("main")
                && (!body["main"].is_string()
                    || body["main"].get_ref<const std::string&>() != "main.aml"))) return invalid;
        for (const auto& file : body["files"]) {
            if (!file.is_object()
                || !file.contains("path")
                || !file["path"].is_string()
                || !file.contains("source")
                || !file["source"].is_string()) return invalid;
            sources.files.push_back({
                file["path"].get<std::string>(),
                file["source"].get<std::string>()
            });
        }
        std::sort(
            sources.files.begin(),
            sources.files.end(),
            [](const SourceFile& left, const SourceFile& right) {
                return left.path < right.path;
            });
    } else {
        if (!body.contains("source")
            || !body["source"].is_string()
            || body["source"].get_ref<const std::string&>().empty()) return invalid;
        const auto& source = body["source"].get_ref<const std::string&>();
        sources.files.push_back({"main.aml", source});
    }
    const auto main = std::find_if(
        sources.files.begin(),
        sources.files.end(),
        [](const SourceFile& file) { return file.path == "main.aml"; });
    if (main == sources.files.end()) return invalid;
    sources.main_source = main->body;
    return validate_sources(std::move(sources));
}

ArtifactResult inspect_web_package(
    const nlohmann::json& body,
    const nlohmann::json& result) {
    const auto sources = web_sources(body);
    if (!sources.ok) {
        ArtifactResult out;
        out.error = sources.error;
        return out;
    }
    return inspect_compile_package(result, sources.bundle);
}

ArtifactResult inspect_linked_web_package(
    const nlohmann::json& body,
    const nlohmann::json& result) {
    const auto sources = web_sources(body);
    if (!sources.ok) {
        ArtifactResult out;
        out.error = sources.error;
        return out;
    }
    return inspect_linked_package(result, sources.bundle);
}

}