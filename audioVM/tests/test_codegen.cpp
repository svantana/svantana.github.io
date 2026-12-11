#include "../cpp/AudioVM.h"

#include <iostream>
#include <stdexcept>
#include <string>

int main() {
    AudioVM::Processor processor;
    processor.setup(48000.f, 1, 1, 64);
    processor.loadFromJSON(R"({"version":1,"program":[
        {"type":"audioIn","id":"source"},
        {"type":"control","id":"gain","input":0.5},
        {"type":"mul","id":"scaled","input":["source","gain"]},
        {"type":"audioOut","id":"output","input":"scaled"}
    ]})");

    const std::string code = processor.getGeneratedOperatorCode("GeneratedGain");
    const auto require = [&](const std::string& text) {
        if (code.find(text) == std::string::npos) {
            std::cerr << "generated code is missing: " << text << '\n';
            return false;
        }
        return true;
    };
    if (!require("class GeneratedGain final : public AudioVM::Operator") ||
        !require("return dir == AudioVM::Port::In ? 2 : 1;") ||
        !require("in[0].data()[sample]") ||
        !require("in[1].value()") ||
        !require("(v3 * v5)") ||
        !require("out[0].data()[sample] = v6;")) {
        return 1;
    }

    // Control "range"/"step" properties are validated when the JSON is
    // compiled: a step must divide its range evenly.
    const auto controlPatch = [](const std::string& control) {
        return std::string(R"({"version":1,"program":[)") + control +
            R"(,{"type":"mul","id":"scaled","input":[0.5,"gain"]},{"type":"audioOut","id":"output","input":"scaled"}]})";
    };
    const auto loads = [&](const std::string& json) {
        AudioVM::Processor candidate;
        candidate.setup(48000.f, 1, 1, 64);
        try {
            candidate.loadFromJSON(json);
            return true;
        } catch (const std::exception&) {
            return false;
        }
    };
    bool stepped = loads(controlPatch(R"({"type":"control","id":"gain","input":5,"range":[0,10],"step":2.5})")) &&
        loads(controlPatch(R"({"type":"control","id":"gain","input":0.5,"range":[0.1,1],"step":0.3})")) &&
        loads(controlPatch(R"({"type":"control","id":"gain","input":0.5,"step":0.25})")) &&
        loads(controlPatch(R"({"type":"control","id":"gain","input":0.5})"));
    if (!stepped) {
        std::cerr << "valid control range/step was rejected\n";
        return 1;
    }
    const bool badStepsRejected =
        !loads(controlPatch(R"({"type":"control","id":"gain","input":0.5,"range":[0,1],"step":0.3})")) &&
        !loads(controlPatch(R"({"type":"control","id":"gain","input":0.5,"range":[0,1],"step":0})")) &&
        !loads(controlPatch(R"({"type":"control","id":"gain","input":0.5,"range":[0,10],"step":-2})")) &&
        !loads(controlPatch(R"({"type":"control","id":"gain","input":0.5,"range":[1,1],"step":0.5})")) &&
        !loads(controlPatch(R"({"type":"control","id":"gain","input":0.5,"range":[0,1,2],"step":0.5})"));
    if (!badStepsRejected) {
        std::cerr << "invalid control range/step was accepted\n";
        return 1;
    }
    // The same check applies to controls built through the manual API.
    AudioVM::Processor manualBad;
    manualBad.setup(48000.f, 1, 1, 64);
    manualBad.addControl("bad", 0.f, 0.f, 1.f, 0.3f);
    bool manualRejected = false;
    try {
        manualBad.compileProgram();
    } catch (const std::exception&) {
        manualRejected = true;
    }
    AudioVM::Processor manualGood;
    manualGood.setup(48000.f, 1, 1, 64);
    manualGood.addControl("good", 0.f, 0.f, 10.f, 2.5f);
    manualGood.compileProgram();
    if (!manualRejected) {
        std::cerr << "compileProgram accepted a step that does not divide its range\n";
        return 1;
    }
    // Range/step survive an op-list round trip.
    AudioVM::Processor roundTrip;
    roundTrip.setup(48000.f, 1, 1, 64);
    roundTrip.loadFromJSON(controlPatch(R"({"type":"control","id":"gain","input":5,"range":[0,10],"step":2.5})"));
    const std::string opList = roundTrip.getOpListAsJSON();
    if (opList.find("\"step\"") == std::string::npos ||
        !loads(opList)) {
        std::cerr << "control step did not survive the op-list round trip\n";
        return 1;
    }

    AudioVM::Processor unsupported;
    unsupported.setup(48000.f, 1, 1, 64);
    unsupported.loadFromJSON(R"({"version":1,"program":[
        {"type":"oscSin","id":"osc"},
        {"type":"audioOut","id":"output","input":"osc"}
    ]})");
    const std::string objectCode = unsupported.getGeneratedOperatorCode("Unsupported");
    if (objectCode.find("AudioVM::Processor objects_") == std::string::npos ||
        objectCode.find("void midiEvent") == std::string::npos) {
        std::cerr << "stateful oscillator did not use generated operator objects\n";
        return 1;
    }
    return 0;
}
