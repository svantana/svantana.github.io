#pragma once

#include <vector>
#include <string>
#include <map>
#include <functional>
#include <unordered_map>
#include "Operator.h"

namespace AudioVM {

typedef std::unique_ptr<Operator> OpPtr;

class Processor {
public:
    Processor();
    void setup(float samplerate, int numInputChannels, int numOutputChannels, int blockSize);
    
    void loadFromJSON(std::string jsonString);
    std::string getOpListAsJSON();
    std::string getOpDefinitionsJSON() const;
    // Exports the current graph as one compiled AudioVM operator.  The first
    // version deliberately supports the stateless arithmetic subset and
    // throws for nodes that have not yet been lowered by the exporter.
    std::string getGeneratedOperatorCode(const std::string& className) const;

    // manual program construction
    void clearProgram();
    int addOperator(std::string operatorId, std::vector<int> inputs = {});
    // rangeMin/rangeMax/step mirror the control's optional "range"/"step"
    // JSON properties; step 0 means no explicit step.  compileProgram()
    // rejects a step that does not divide the range evenly.
    int addControl(std::string name, float value = 0.f, float rangeMin = 0.f,
                   float rangeMax = 1.f, float step = 0.f);
    int addConstant(float value);
    int addConstant(std::vector<float> values);
    bool compileProgram();
    
    // realtime processing interface
    void midiEvent(char b0, char b1, char b2);
    bool midiEvent(const std::string& bufferId, char b0, char b1, char b2);
    bool setMidiOutput(const std::string& bufferId);
    bool readMidiOutput(MidiEvent& event);
    void setBPM(float bpm);
    void setPlay(bool doPlay);
    void setBeatPos(float beatPos);
    float getBeatPos() const;
    // Totals across all polyphonic regions in the loaded patch.
    int getActiveVoiceCount() const;
    int getVoiceCapacity() const;
    void setLoop(float numBeats);
    /* Accepts arbitrary buffer sizes */
    void process(float *const* inBufs, float **outBufs, int numSamples);
    // Planar buffers used by the WebAssembly boundary.  Pointer arrays are
    // retained by the processor so the audio callback does not allocate.
    void processPlanar(float* input, float* output, int numSamples);
    
    int getNumControls();
    // Number of graph entries that participate in the runtime process loop.
    int getNumProcessOps() const;
    float getControlValue(int index);
    void setControlValue(int index, float value);

    // use this to register your operator types
    typedef std::function<OpPtr()> OpCreator;
    void registerType(const std::string& name, OpCreator creator, std::string description);
private:
    std::unordered_map<std::string, OpCreator> mOpCreators;
    std::unordered_map<std::string, std::string> mOpDescriptions;
    OpPtr makeOpWithId(const std::string& name) const;
    static const int OpSpacing = 10;
    
    int mBlockSize, mNumInputChannels, mNumOutputChannels;
    float mSamplerate;
    struct Transport {
        float bpm = 120.f;
        float beatPos = 0.f;
        float loopBeats = 4.f;
        bool playing = false;
    } mTransport;
    std::vector<float*> mInputPointers, mOutputPointers;
    
    void processBlock(float *const* inBufs, float **outBufs);

    struct Entry {
        std::unique_ptr<Operator> op;
        std::vector<int> mInputIds;
        std::vector<Buffer> mInputs, mOutputs;
        std::string mId;
        std::string mType;
        std::string mKitMidiId, mKitPadName;
        std::string mMidiTargetId;
        int mMidiTargetIndex = -1;
        int mIndex;
        enum class Kind { Ordinary, IfStart, VoiceKill, VoicePriority };
        Kind mKind = Kind::Ordinary;
        // Source outputs are populated by compilation or the block boundary,
        // so they are graph entries but never executable steps.
        bool mProcess = true;
        // Sinks have no process step but retain graph order for code export.
        bool mHoist = true;
    };
    struct Program {
        void clear();
        bool compile();
        void print();
        std::vector<Entry> list;
        std::vector<float> mIoBuffer;
        std::vector<int> mAudioInIds, mAudioOutIds, mControlIds, mMidiBufferIds;
        int mFirstProcessIndex = 0;
        struct KitPadBinding {
            int midiBufferId;
            int padIndex;
            int noteClass;
        };
        // A kit's declared order assigns pads to C, C#, D, and so on.
        std::vector<KitPadBinding> mKitPadBindings;
        int mMidiInId = -1;
        int mMidiOutputId = -1;
        int mTransportInId = -1;
        int mTimestepInId = -1;
        int mSamplerateInId = -1;
    };
    Program mProgram;
    std::string mLoadedJSON;

    // A polyphonic range shares the graph's global buffers but owns cloned
    // operator state and output buffers for every voice.
    struct Voice {
        std::vector<Entry> list;
        std::vector<float> mIoBuffer;
        // Keep in sync with MidiIn::NumTypes; MidiIn is implementation-only.
        std::array<float, 5> mMidiValues{};
        bool active = false;
        int note = -1;
        // -1 means the voice is gated; otherwise this advances from 0 to 1
        // over the polyphonic timeout, like an ADSR release phase.
        float releasePhase = -1.f;
        unsigned long long age = 0;
        // Steal priority: the lowest-priority voice is retired when a new note
        // needs a voice.  A value at or below zero retires the voice at once.
        float priority = 1.f;
    };
    struct PolyRange {
        int startIndex = -1;
        int endIndex = -1;
        int midiBufferId = -1;
        float timeOutSeconds = -1.f;
        int timeOutControlIndex = -1;
        std::vector<Voice> voices;
    };
    std::vector<PolyRange> mPolyPrograms;
    // Indexed by the program index of an IfStart; -1 for non-start entries.
    std::vector<int> mIfEndByStart;
    // Maps a program index to its polyphonic range, or -1.  Only start
    // indices are populated, making the hot loop an O(1) lookup.
    std::vector<int> mPolyRangeByStart;
    // Destination buffer index for MIDI output operators, or -1 otherwise.
    std::vector<int> mMidiTargetByOperator;
    unsigned long long mVoiceAge = 0;

    void resetVoice(Voice& voice);
    void hoistSourceEntries();
    void processPolyRange(PolyRange& range, int numSamples);
    void applyMidiEvent(int midiBufferId, MidiEvent event);
    void consumeMidiEvents();
    void clearMidiEvents();
    void updateTransportOutputs();
    void updateBlockSources(int numSamples);
    void advanceTransport(int numSamples);
    
    struct Compiler {
        std::map<std::string, int> mIdToIndex;
    } mCompiler;
};

} // end namespace AudioVM
