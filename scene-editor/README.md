# 360° Scene Editor

Standalone ProtoDrop prototype. It accepts one to four venue photos and opens an editable 360° scene. Pick a layout area, add or drag props, download GLB files, or generate props with Hi3D after confirming the credit quote.

## Run locally

From this directory:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python visual_layout.py
```

Open http://127.0.0.1:8767/ for photo-to-scene generation, or http://127.0.0.1:8767/?demo=1 for the embedded hall. You can also import sample-hall.glb.

Photo-to-scene generation requires a locally installed, signed-in Codex CLI. It sends the submitted photos to Codex and infers details that are not visible. Hi3D connects through OAuth. The editor extracts video frames locally and sends only selected reference images for prop generation.

The separate macOS RealityKit reconstruction experiment runs with python server.py and needs Xcode command-line tools, supported hardware and overlapping photos.
