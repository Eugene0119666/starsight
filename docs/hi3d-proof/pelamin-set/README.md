# Hi3D proof: pelamin set

| | |
|---|---|
| Item | Pelamin set, two seats (`it-pelamin` in the seed, vendor Seri Ayu Events, made up) |
| Model in the app | `public/models/pelamin-set.glb` |
| Input | **Simulated.** A synthetic reference picture made with ChatGPT image generation, not a vendor's photo. `hi3d-input.webp` is the exact image sent to Hi3D |
| Hi3D tool | Image to 3D through the Hi3D MCP (OAuth), run from Google Antigravity |
| Settings | Hi3D v3.0 High Quality, geometry with texture, PBR on, private GLB |
| Task ID | `8424f409477c475baace9cdfc79eb9cc` |
| Cost | Quoted and charged 45 credits |
| Date | 5 Dec 2026, about 14:10 to 14:19 MYT |

## Prompt for the reference picture

> Create one original photorealistic 2D reference image for single-image 3D reconstruction. Show a small contemporary Malay nikah pelamin as a complete freestanding set on its own low rectangular ivory platform, isolated like a premium furniture-catalogue product shoot against a seamless pale gray studio. [...] Solid matte warm-white rounded arch backdrop, one short cream upholstered two-seat bench centered in front, one dark sage green low cylindrical plinth on the viewer's left, one muted terracotta taller cylindrical plinth on the right, each a separate visibly spaced object. One slim gold-colored inset line on the backdrop. [...] Photograph from an elevated front-right three-quarter angle [...]

## What Hi3D returned

- 40.6 MB GLB, one mesh, 1,697,220 triangles, 873,761 vertices, no normals.
- Two 8192 × 8192 JPEG textures (base colour, metallic-roughness), about 360 MB of GPU memory each.
- Normalised to a unit box: 1.000 wide × 0.746 high × 0.717 deep, front facing +Z.
- The platform, backdrop, bench and plinths are one fused mesh, so they move together.
- The gold inset line came out dark.

The original file is kept outside the repo (too large): `Event-Scene-Demo/pelamin-hi3d.glb` in the team's ATOX folder.

## Shrunk for the app

```bash
npm run shrink-model -- Event-Scene-Demo/pelamin-hi3d.glb pelamin-set
```

0.47 MB, 84,858 triangles, 1024 px WebP textures, Meshopt compression. Running the command again gives a byte-identical file. `original-vs-shrunk.jpg` shows both, rendered the same way.

## Size test

The item's typed size (360 × 260 × 270 cm) was chosen from the model's proportions because the item is made up. The size test on the item page passes (362 × 259 cm at 270 cm high), but that is **not evidence** of Hi3D's size accuracy. That needs real items with tape-measured sizes (see "Evidence to record" in the main README).
