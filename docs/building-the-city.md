# Build and inspect the Barcelona model

The browser opens the [exported GLB](../public/models/barcelona/phase-one.glb) directly. You can edit the [Blender scene](../models/barcelona-phase-one.blend) or use the [renders](../models/renders/) without running the generator.

## Check the supplied scene

Run the following from the project root with Node.js 22.19 or later and `blender` on your PATH. The verification run used Blender 5.2.1 and Node.js 22.20.

```sh
npm ci
npm run model:check
```

[The checker](../scripts/check-blender-model.py) opens the native scene, inspects mesh and UV data, reimports the GLB and compares its embedded façade textures and marina positions with Blender. It writes [models/validation.json](../models/validation.json). Use [the source record](../models/SOURCES.md) for the geographic frame, height assumptions and known omissions.

## Prepare the mapped surfaces

Start with the included [map extract](../models/source/barcelona.json.gz) for tile release `20260830_080001_pt`. Run these commands after `npm ci`. The paths below use a POSIX shell and a Python virtual environment. The pinned NumPy and Shapely versions work with Python 3.11.

```sh
python3 -m venv .venv-model
.venv-model/bin/python -m pip install -r scripts/model-requirements.txt
npm run model:prepare
```

The Python step repairs and merges polygons. Earcut triangulates the result for Blender. These commands produce `models/source/merged-surfaces.json.gz` and `models/source/blender-input.json.gz`. The first file is also the starting point for [rebuilding the shade layers](shade-data.md#rebuild).

## Regenerate the scene

**Use a separate checkout for this step.** The generator replaces the Blender scene, GLB, manifest, textures, reports and camera renders. Rendering the seven views runs on the CPU and can take time.

```sh
npm run model:build
npm run model:check
```

The build prepares the mapped surfaces again, creates meshes and details, saves the native scene and exports a Draco-compressed GLB. The façade images are packed into the scene. When sharing an edited Blender file or new renders, check their metadata for machine-specific paths.

`npm run model:fetch` is an optional **map update**. It fetches the latest OpenFreeMap tile metadata and replaces the pinned extract. A different map release can change the city geometry and all downstream results. Keep the GLB, shade layers, map attribution and validation notes together when updating them.
