# Site Terrain 3D

Pick any site in the world (address, lat/lon, or map click; square or drawn boundary) and generate a 3D terrain model with contours, slope stats and a satellite drape.

- **Coordinates:** exports are in the site's NAD83 state plane zone (matched by county), UTM, or a local grid, in US survey feet, international feet or metres.
- **Exports:** contours (DXF), a TIN surface (LandXML), points (PNEZD), a ground profile (CSV) and an image.
- **Data:** USGS 3DEP lidar in the US, down to 1 m spacing. AWS Terrain Tiles elsewhere (~5-30 m).
- **Profile:** click points on the map or the model for a ground profile with stations.
- **Land plan:** lay out homes, commercial and mixed-use sites, parking, roads, ponds, golf holes and airfield pieces on the terrain, with yields, rough cut and fill, a realistic look, and exports (CSV, DXF, 4K image, GLB scene).
- **Film-quality renders:** `render_landplan.py` opens an exported GLB in Blender (4.5 LTS) and path traces it: `blender -b -P render_landplan.py -- scene.glb out.png`.
- **Run it:** no build. Keep `index.html` and the four `.js` files beside it together and open `index.html` in a desktop browser, or host the folder (e.g. GitHub Pages). Needs internet.

Positions and elevations come from public lidar and imagery: good to a few feet, grid coordinates with no ground scale factor. For planning and feasibility quantities. Not a survey and not survey control.
