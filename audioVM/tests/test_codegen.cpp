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
