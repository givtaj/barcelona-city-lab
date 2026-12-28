# Credits and reuse

Barcelona City Lab is an independent project. The [MIT license](LICENSE) covers the original software and documentation. Third-party software, geographic data and imagery retain their own licenses. Keep the relevant credits with the files you redistribute and on maps and captures you publish.

## Geographic data

**[OpenFreeMap](https://openfreemap.org/) · [© OpenMapTiles](https://openmaptiles.org/) · Data from [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)**

The [clipped map](models/source/barcelona.json.gz) and the derived geographic databases are available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The extract comes from the 30 August 2026 OpenFreeMap tile release. We clipped and projected the data, repaired and merged polygons, and built meshes, pedestrian links and shadow surfaces. The extract, transformation scripts, [model source record](models/SOURCES.md) and [shade methods](docs/shade-data.md) are included so that others can inspect and reproduce the transformations.

**Ajuntament de Barcelona · Open Data BCN**

The project uses the [bench inventory](https://opendata-ajuntament.barcelona.cat/data/dataset/infraestructures-inventari-bancs), [street trees](https://opendata-ajuntament.barcelona.cat/data/dataset/arbrat-viari), [zone trees](https://opendata-ajuntament.barcelona.cat/data/dataset/arbrat-zona), [park trees](https://opendata-ajuntament.barcelona.cat/data/dataset/arbrat-parcs), [ground-floor business census](https://opendata-ajuntament.barcelona.cat/data/dataset/cens-locals-planta-baixa-act-economica), [rail and tram access points](https://opendata-ajuntament.barcelona.cat/data/dataset/transports) and [bus stops](https://opendata-ajuntament.barcelona.cat/data/dataset/estacions-bus). We selected, clipped, deduplicated and rounded records. We used transport and business locations to estimate relative walking demand. The municipal datasets and their adapted records retain [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

**Institut Cartogràfic i Geològic de Catalunya (ICGC)**

The [vegetation height model](https://www.icgc.cat/ca/Geoinformacio-i-mapes/Dades-i-productes/Elevacions/Elevacions-territorial/Models-dalcaries) supplies height and crown estimates from a clipped 1 m raster. The [Universitat study](docs/verification/2026-12-28-shade-simulator.md) also uses measurements inferred from orthophotography and elevation data. Adapted under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The shared hourly traffic profile is a rounded calculation from four streets in the chart credited to Barcelona Regional in [Pla de millores dels Eixos Verds, p. 17](https://media-edg.barcelona.cat/wp-content/uploads/2026/05/18223335/260518_Pla-Millores-Eixos-Verds-Tancament.pdf#page=17). Locations, weights and results are model estimates. No source organisation has endorsed these recommendations.

## What travels with each file

| Files | Terms to retain |
| --- | --- |
| [Source map](models/source/barcelona.json.gz), [surfaces](public/shade/surfaces.bin.gz) and the mapped geometry in the Blender and GLB files | Map attribution above and ODbL 1.0 for the geographic databases |
| [Inventory](public/shade/inventory.bin.gz) | Open Data BCN and ICGC, CC BY 4.0 |
| [Heatmap](public/shade/heatmap.bin.gz), [walking layer](public/shade/pedestrians.bin.gz) and exported studies | ODbL 1.0 for the derived map databases. Underlying municipal and ICGC records keep CC BY 4.0. Include both sets of credits and indicate changes. |
| Original procedural artwork, textures, renders and video | Original contributions by givtaj under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Keep the underlying map and data credits. Third-party logos remain the property of their owners. |

For a public map or a video, a useful credit is **OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors (ODbL) · Ajuntament de Barcelona, Open Data BCN and ICGC (CC BY 4.0) · adapted by Barcelona City Lab**. Link to the [map copyright page](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/1-0/) and [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) wherever links are supported.

## Software

The GitHub Pages build serves [Geist and Geist Mono](https://github.com/vercel/geist-font) locally under the SIL Open Font License 1.1. Both font licenses and the bundled software notices ship alongside the demo.

Dependency versions and declared licenses are in [package-lock.json](package-lock.json). The viewer uses [CesiumJS](https://github.com/CesiumGS/cesium) under Apache-2.0. The build copies Cesium assets from the installed package. Retain its license and third-party notices when distributing a build. The editor uses [Lucide](https://lucide.dev/license) icons. [Blender](https://www.blender.org/) is an external authoring tool.
