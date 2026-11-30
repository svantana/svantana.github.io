#include "../cpp/AudioVM.h"

#include <exception>
#include <iostream>
#include <iterator>
#include <string>

int main() {
    const std::string json(std::istreambuf_iterator<char>(std::cin), {});
    if (json.empty()) {
        std::cerr << "no program JSON received\n";
        return 1;
    }

    try {
        AudioVM::Processor processor;
        processor.setup(44100.f, 2, 2, 32);
        processor.loadFromJSON(json);
        std::cout << processor.getGeneratedOperatorCode("GeneratedPreset");
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
    return 0;
}
