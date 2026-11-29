# Music Machine Designer audio

The Acid Bass preset uses the neighbouring AudioVM browser worklet and a compiled graph in `patches/acid-bass.json`. Serve the repository root over HTTP so both `mmd/` and `audioVM/` are available, then select Acid Bass and click play. Hold a note button to play.

To regenerate the graph after changing the AudioVM preset, run from the `mmd` directory:

```sh
PYTHONPATH=../audioVM/python python3 -c 'import pathlib; p=pathlib.Path("../audioVM/web/presets/acid bass.py"); n={"__file__":str(p)}; exec(compile(p.read_text(),str(p),"exec"),n); pathlib.Path("patches/acid-bass.json").write_text(n["vm"].get_json())'
```

Panel control bindings use AudioVM control IDs. Knob and slider values are normalized and scaled to the range declared in the graph. Bindings and button interaction modes are explicit per control; unlike visual properties, they are not inherited by subsequent entries.
