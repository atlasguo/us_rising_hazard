require(["esri/Map", "esri/views/MapView", "esri/layers/GeoJSONLayer", "esri/layers/FeatureLayer", "esri/Graphic", "esri/widgets/Search", "esri/geometry/support/webMercatorUtils"], function (Map, MapView, GeoJSONLayer, FeatureLayer, Graphic, Search, webMercatorUtils) {

	// What changes on the map between the dark and light themes (panel colors are in style.css).
	// Lighten keeps the hues clear on a dark background; multiply adds contrast on a light one.
	// Each theme has its own glow: bloom adds light, which multiply cannot show, so the light theme
	// spreads each symbol's color outward like ink on paper.
	const mapThemes = {
		dark: {
			basemap: "dark-gray",
			exportFooter: "#141414",
			exportText: "#f5f5f5",
			blendMode: "lighten",
			glowName: "Glow",
			hexOutline: [255, 255, 255, 0.3],
			stateOutline: [255, 255, 255, 1]
		},
		light: {
			basemap: "gray",
			exportFooter: "#ffffff",
			exportText: "#222222",
			blendMode: "multiply",
			glowName: "Color halo",
			hexOutline: [0, 0, 0, 0.6],
			stateOutline: [0, 0, 0, 1]
		}
	};
	let mapTheme = mapThemes.dark;

	// Create a map with Dark Gray Canvas as basemap
	const map = new Map({
		basemap: mapTheme.basemap
	});

	// Create a MapView
	const view = new MapView({
		container: "viewDiv", // The id of the HTML element
		map: map,
		center: [-97, 38], // Longitude, latitude
		zoom: 4,
		environment: { // Enable bloom effect
			bloomEnabled: true
		},
		constraints: {
			minZoom: 3, // Minimum zoom level
			maxZoom: 14, // Maximum zoom level; census tracts in cities are only a few blocks wide
			// Keep the map center over the U.S. (including AK and HI).
			// Set by hand because the state layer crosses the 180° meridian, so its extent spans the whole world.
			geometry: { // About 180°W-65°W, 17°N-72°N in Web Mercator
				type: "extent",
				xmin: -20037508,
				ymin: 1920800,
				xmax: -7235767,
				ymax: 11753000,
				spatialReference: { wkid: 102100 }
			}
		},
		popupEnabled: false, // Popups are opened by the click and search handlers below
		ui: {
			components: ["attribution"] // Basemap sources and "Powered by Esri", which Esri requires; no default zoom buttons
		}
	});

	// Add the buttons to the view
	view.ui.add(mapControls, "manual");

	// The arrow of the compass follows the rotation of the map, and a click points north up again
	view.watch("rotation", function (rotation) {
		document.getElementById("compassArrow").style.transform = `rotate(${rotation}deg)`;
	});
	compassButton.addEventListener("click", function () {
		view.goTo({ rotation: 0 }).catch(function () { });
	});

	// Add the search widget above the buttons
	const searchWidget = new Search({
		view: view,
		includeDefaultSources: function ({ defaultSources }) {
			defaultSources.forEach(function (source) {
				source.countryCode = "USA"; // The map has no data for other countries
			});
			return defaultSources;
		}
	});

	view.ui.add(searchWidget, {
		position: "manual",
		index: 0
	});

	searchWidget.container.classList.add("search-widget-container");

	searchWidget.popupEnabled = false;

	// Let the search-complete handler below control the zoom instead of the widget
	searchWidget.goToOverride = function () {
		return Promise.resolve();
	};

	// Large places such as states fit in the view; cities and addresses stop where the hexagons or counties around
	// them are still visible. With original units, addresses and small places go on to the census tract.
	const minSearchZoom = 3;
	const maxSearchZoom = 7;
	const minPopupSearchZoom = 6;
	const tractSearchZoom = 12;
	const minTractFittingZoom = 10; // Places that would fit in the view at this zoom level are small enough
	function getSearchZoom(extent) {
		let fittingZoom = Infinity; // A single point
		if (extent) {
			const mapExtent = extent.spatialReference.isWGS84 ? webMercatorUtils.geographicToWebMercator(extent) : extent;
			const share = 0.85; // Leave some space around the place
			const neededResolution = Math.max(mapExtent.width / (view.width * share), mapExtent.height / (view.height * share));
			if (neededResolution > 0) {
				fittingZoom = Math.floor(view.zoom + Math.log2(view.resolution / neededResolution));
			}
		}
		if (mapUnits === "original" && fittingZoom >= minTractFittingZoom) {
			return tractSearchZoom;
		}
		return Math.max(minSearchZoom, Math.min(maxSearchZoom, fittingZoom));
	}

	// Pan the map if the popup extends beyond the top or bottom of the view
	function panPopupIntoView(popupElement) {
		if (!popupElement.isConnected || !view.popup?.visible || view.popup.dockEnabled) {
			return;
		}

		const margin = 12;
		const popupRect = popupElement.getBoundingClientRect();
		const viewRect = view.container.getBoundingClientRect();
		const overflowTop = viewRect.top + margin - popupRect.top;
		const overflowBottom = popupRect.bottom - (viewRect.bottom - margin);
		const shift = overflowTop > 0 ? overflowTop : (overflowBottom > 0 ? -overflowBottom : 0);
		if (Math.abs(shift) > 1) {
			view.goTo(view.toMap({ x: view.width / 2, y: view.height / 2 - shift })).catch(function () { });
		}
	}

	// The popup loads its parts one after another, so check again whenever its height changes
	let popupRequestId = 0;
	let popupPanTimer;
	const popupResizeObserver = new ResizeObserver(function (entries) {
		clearTimeout(popupPanTimer);
		popupPanTimer = setTimeout(() => panPopupIntoView(entries[0].target), 150);
	});

	function stopWatchingPopup() {
		popupRequestId++;
		popupResizeObserver.disconnect();
		clearTimeout(popupPanTimer);
	}

	async function openHexPopup(features, location) {
		stopWatchingPopup();
		const requestId = popupRequestId;
		await view.openPopup({ features: features, location: location });

		// Keep the pop-up above the point. With automatic alignment it could flip below while the map pans.
		const screenX = view.toScreen(location).x;
		const isNearLeft = screenX < view.width * 0.3;
		const isNearRight = screenX > view.width * 0.7;
		view.popup.alignment = isNearLeft ? "top-right" : (isNearRight ? "top-left" : "top-center");

		// Wait until the popup is on the page
		for (let i = 0; i < 40 && requestId === popupRequestId; i++) {
			const popupElement = document.querySelector(".esri-popup__main-container");
			if (popupElement) {
				popupResizeObserver.observe(popupElement);
				return;
			}
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}

	function closeHexPopup() {
		stopWatchingPopup();
		view.closePopup();
	}

	// Add event listener for search complete
	searchWidget.on("search-complete", function (event) {
		const result = event?.results?.[0]?.results?.[0];
		if (!result || !result.feature || !result.feature.geometry) {
			return;
		}

		// Hide the infoDialog
		const infoDialog = document.getElementById("infoDialog");
		infoDialog.style.display = "none";

		const point = result.feature.geometry;
		const zoom = getSearchZoom(result.extent);
		closeHexPopup();
		view.goTo({
			target: point,
			zoom: zoom
		}).then(async function () {
			// One hexagon says little about a whole state, and its pop-up would cover the map
			if (zoom < minPopupSearchZoom) {
				return;
			}

			// Query the hexagons, counties or tracts on the map to show the pop-up
			if (mapUnits === "original") {
				await updateOriginalUnits();
			} else if (view.scale < mediumLevelScale) {
				await loadMediumLevel();
			}
			areaLayers[currentLevel].queryFeatures({
				geometry: point,
				spatialRelationship: "intersects",
				returnGeometry: true,
				outFields: ["*"]
			}).then(function (results) {
				if (results.features.length > 0) {
					openHexPopup(results.features.slice(0, 1), point);
				}
			});
		}).catch(function (error) {
			if (error.name !== "AbortError" && error.name !== "view:goto-interrupted") { // The user moved the map meanwhile
				console.error("[search] Could not show the place", error);
			}
		});
	});

	// Add event listener for map click to show popup
	view.on("click", function (event) {
		const clickableLayers = Object.values(areaLayers).filter((layer) => layer.visible && map.layers.includes(layer));
		view.hitTest(event, { include: clickableLayers }).then(function (response) {
			// Hide the infoDialog on first map interaction.
			const infoDialog = document.getElementById("infoDialog");
			if (infoDialog.style.display === "block") {
				infoDialog.style.display = "none";
			}

			const hexHit = response.results.find(function (result) {
				return clickableLayers.includes(result?.graphic?.layer);
			});

			if (!hexHit) {
				closeHexPopup();
				return;
			}

			openHexPopup([hexHit.graphic], event.mapPoint);
		});
	});

	// The data files live in this repository (see README.md)
	const featureLayerUrl = "data/points.geojson";

	// Circle size in points at each map scale (zoom level 3 = 36978595, half as much at each level after).
	// A whole symbol is 2.5 circles wide. Large and medium hexagons: the symbols grow with the map, so they fill the same
	// share of the hexagon at every zoom level. The others grow more slowly, as they would soon cover the map.
	const symbolSizeStops = {
		large: [
			{ value: 36978595, size: 1.65 },
			{ value: 18489298, size: 3.3 },
			{ value: 9244649, size: 6.6 },
			{ value: 4622324, size: 13.2 },
			{ value: 2311162, size: 26.4 }
		],
		medium: [
			{ value: 4622324, size: 6.3 },
			{ value: 2311162, size: 12.6 },
			{ value: 1155581, size: 25.2 }
		],
		small: [
			{ value: 2311162, size: 6 },
			{ value: 1155581, size: 11.5 },
			{ value: 577791, size: 19 },
			{ value: 288895, size: 30 }
		],
		county: [
			{ value: 36978595, size: 2.1 },
			{ value: 18489298, size: 3.4 },
			{ value: 9244649, size: 6 },
			{ value: 4622324, size: 9.2 },
			{ value: 2311162, size: 12.7 }
		],
		tract: [
			{ value: 1155581, size: 9.5 },
			{ value: 577791, size: 12.2 },
			{ value: 288895, size: 15 },
			{ value: 18056, size: 18 }
		]
	};

	function getSizeStops(level, sizeFactor) {
		return symbolSizeStops[level].map((stop) => ({ value: stop.value, size: stop.size * sizeFactor }));
	}

	// Renderer for one hazard layer; sizeFactor scales its symbols (1 = default size)
	function createPointRenderer(offsetX, offsetY, scoreField, color, sizeFactor, level) {
		return {
			type: "simple",
			symbol: {
				type: "simple-marker",
				color: color,
				outline: null, // Remove outline
				// The offset grows with the size of the circle, so divide to keep the ring as wide as before
				xoffset: offsetX / circleSizeFactor, // Horizontal offset
				yoffset: offsetY / circleSizeFactor  // Vertical offset
			},
			visualVariables: [
				{
					type: "opacity",
					field: scoreField, // Field used for transparency
					stops: scoreOpacityStops // Shared with the popup, see script.js
				},
				{
					type: "size",
					valueExpression: "$view.scale",
					stops: getSizeStops(level, sizeFactor * circleSizeFactor)
				}
			]
		};
	}

	// The smallest hexagons and the original units arrive in tiles, so their layers start empty and are filled while the map moves
	function getTiledLayerSource(geometryType, scoreFieldNames) {
		return {
			source: [],
			objectIdField: "FID",
			geometryType: geometryType,
			spatialReference: { wkid: 4326 },
			fields: [
				{ name: "FID", type: "oid" },
				{ name: "HexID", type: "string" },
				{ name: "Name", type: "string" }, // Counties and tracts only
				{ name: "Spacing", type: "double" }, // Counties and tracts only, see updateOriginalSpacing
				...scoreFieldNames.map((name) => ({ name: name, type: "double" }))
			]
		};
	}

	// Function to create a layer with custom transparency, offset, blend mode, and bloom effect
	function createFeatureLayer(transparency, offsetX, offsetY, scoreField, color, level) {
		const isTiled = !["large", "medium"].includes(level);
		const LayerClass = isTiled ? FeatureLayer : GeoJSONLayer;
		return new LayerClass({
			...(isTiled ? getTiledLayerSource("point", [scoreField]) : {}),
			opacity: transparency, // Set transparency
			blendMode: mapTheme.blendMode, // Set blend mode
			effect: "bloom(0.8, 0.3px, 0.1)", // Add bloom effect
			renderer: createPointRenderer(offsetX, offsetY, scoreField, color, 1, level)
		});
	}

	// Create 18 layers with different transparency, offsets, and colors
	const layers = []; // 1,000 sq mi
	const mediumLayers = []; // 250 sq mi, shown when zoomed in
	const smallLayers = []; // 62.5 sq mi, shown when zoomed in further
	const originalLayers = { county: [], tract: [] }; // Counties and census tracts, shown instead of the hexagons
	const refinedGlowShare = 0.5; // Zoomed in, the symbols fill more of the screen, so they glow less
	const pointRendererFactories = []; // Rebuild each layer's renderer at a given symbol size
	const radius = 10; // Radius for the circular arrangement
	for (let i = 0; i < 18; i++) {
		const angle = i * (360 / 18); // Calculate angle for each symbol
		const offsetX = radius * Math.cos(angle * (Math.PI / 180)) * 0.9;
		const offsetY = radius * Math.sin(angle * (Math.PI / 180)) * 0.9;
		const scoreField = `score${scoreFields[i]}`;
		const color = colors[colorIndices[i]];
		layers.push(createFeatureLayer(hazardLayerOpacity, offsetX, offsetY, scoreField, color, "large"));
		mediumLayers.push(createFeatureLayer(hazardLayerOpacity, offsetX, offsetY, scoreField, color, "medium"));
		smallLayers.push(createFeatureLayer(hazardLayerOpacity, offsetX, offsetY, scoreField, color, "small"));
		Object.entries(originalLayers).forEach(function ([level, levelLayers]) {
			levelLayers.push(createFeatureLayer(hazardLayerOpacity, offsetX, offsetY, scoreField, color, level));
		});
		pointRendererFactories.push((sizeFactor, level) => createPointRenderer(offsetX, offsetY, scoreField, color, sizeFactor, level));
	}

	let mapUnits = "hexagon"; // Or "original": counties and census tracts

	// Show the loading dialog while the data for the current units is on its way. Short waits don't show it,
	// and once open it stays for a moment, so that it never just flashes.
	const loadingCounts = { hexagon: 0, original: 0 };
	let loadingTimer;
	let loadingShownAt = 0;
	function updateLoadingDialog() {
		clearTimeout(loadingTimer);
		if (loadingCounts[mapUnits] > 0) {
			loadingText.textContent = mapUnits === "hexagon" ? "Loading hexagons..."
				: view.scale < smallLevelScale ? "Loading census tracts..." : "Loading counties...";
			if (loadingDialog.hidden) {
				loadingTimer = setTimeout(function () {
					loadingDialog.hidden = false;
					loadingShownAt = performance.now();
				}, 300);
			}
		} else if (!loadingDialog.hidden) {
			loadingTimer = setTimeout(() => { loadingDialog.hidden = true; }, loadingShownAt + 700 - performance.now());
		}
	}
	function showLoading(units, promise) {
		loadingCounts[units]++;
		updateLoadingDialog();
		const finish = function () {
			loadingCounts[units]--;
			updateLoadingDialog();
		};
		promise.then(finish, finish);
		return promise;
	}
	view.ui.add(loadingDialog, "manual");

	// Loaded data takes another moment to appear on the map
	async function waitUntilDrawn(drawnLayers) {
		const layerViews = await Promise.all(drawnLayers.map((layer) => view.whenLayerView(layer)));
		for (let i = 0; i < 100 && layerViews.some((layerView) => layerView.updating); i++) {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}

	// All 18 layers use the same file: download it once, share it, and add the layers below the hexagons
	showLoading("hexagon", fetch(featureLayerUrl).then(function (response) {
		if (!response.ok) {
			throw new Error(`${featureLayerUrl}: ${response.status}`);
		}
		return response.blob();
	}).then(function (blob) {
		const sharedUrl = URL.createObjectURL(blob);
		layers.forEach(function (layer) {
			layer.url = sharedUrl;
		});
		map.addMany(layers, 0);
		return waitUntilDrawn(layers);
	}).catch(function (error) {
		console.error("[data] Could not load the hazard symbols", error);
	}));

	const isHazardVisible = layers.map(() => true);

	function setLayerVisibilityByIndex(index, visible) {
		if (!layers[index]) {
			console.warn(`[layer-toggle] Invalid layer index "${index}"`);
			return;
		}

		isHazardVisible[index] = visible;
		[layers, mediumLayers, smallLayers].forEach(function (levelLayers) {
			levelLayers[index].visible = visible && mapUnits === "hexagon";
		});
		Object.values(originalLayers).forEach(function (levelLayers) {
			levelLayers[index].visible = visible && mapUnits === "original";
		});

		const layerCheckbox = document.getElementById(`layerCheckbox${index}`);
		if (layerCheckbox) {
			layerCheckbox.checked = visible;
		}
		setLegendHazardVisible(index, visible);
	}

	// For clicks in the legend: show only the given layers. If they are already shown alone, bring all layers back.
	function toggleLayerVisibilityByName(...names) {
		const indexes = names.map((name) => window.layerIndexByName?.get(name));
		if (indexes.some((index) => typeof index !== "number")) {
			console.warn(`[layer-toggle] Unknown layer name in "${names.join(", ")}"`);
			return;
		}

		const areShownAlone = isHazardVisible.every((visible, index) => visible === indexes.includes(index));
		layers.forEach(function (_, index) {
			setLayerVisibilityByIndex(index, areShownAlone || indexes.includes(index));
		});
	}

	window.setLayerVisibilityByIndex = setLayerVisibilityByIndex;
	window.toggleLayerVisibilityByName = toggleLayerVisibilityByName;

	const hexFeatureLayerUrl = "data/hexagons.geojson";

	// Create the hexagon layer with white border and no fill color
	const createHexLayer = (LayerClass, source, minScale) => new LayerClass({
		...source,
		outFields: ["*"], // The popup reads all score fields from the clicked hexagon
		opacity: 0.01,
		minScale: minScale,
		effect: "bloom(1, 1px, 0.1)",
		renderer: {
			type: "simple",
			symbol: {
				type: "simple-fill",
				color: [0, 0, 0, 0],
				outline: {
					color: mapTheme.hexOutline,
					width: 1
				}
			}
		},
		popupTemplate: hexPopupTemplate // Reference the popup template from script.js
	});
	const hexFeatureLayer = createHexLayer(GeoJSONLayer, { url: hexFeatureLayerUrl }, 18489298);

	// Add the new layer to the map
	map.add(hexFeatureLayer);

	// 250 sq mi: loaded the first time the map is zoomed in far enough, then switched by scale
	const mediumLevelScale = 3300000; // Between zoom levels 6 and 7
	const mediumHexLayer = createHexLayer(GeoJSONLayer, {}, mediumLevelScale);
	let mediumLevelPromise;
	let isMediumLevelReady = false;

	function loadMediumLevel() {
		mediumLevelPromise = mediumLevelPromise || showLoading("hexagon", fetch("data/hexagons_250.geojson").then(function (response) {
			if (!response.ok) {
				throw new Error(`hexagons_250.geojson: ${response.status}`);
			}
			return response.json();
		}).then(async function (hexagons) {
			const toUrl = (features) => URL.createObjectURL(new Blob([JSON.stringify({ type: "FeatureCollection", features: features })]));
			mediumHexLayer.url = toUrl(hexagons.features);

			// Each hazard layer gets the centers of the hexagons that have a score for it
			mediumLayers.forEach(function (layer, index) {
				const scoreField = `score${scoreFields[index]}`;
				layer.url = toUrl(hexagons.features.filter((feature) => feature.properties[scoreField] > 0).map((feature) => ({
					type: "Feature",
					id: feature.id,
					geometry: { type: "Point", coordinates: [feature.properties.lon, feature.properties.lat] },
					properties: { [scoreField]: feature.properties[scoreField] }
				})));
				layer.minScale = mediumLevelScale;
			});
			await Promise.all([mediumHexLayer, ...mediumLayers].map((layer) => layer.load()));
			map.addMany(mediumLayers, map.layers.indexOf(hexFeatureLayer));
			map.add(mediumHexLayer, map.layers.indexOf(hexFeatureLayer) + 1);

			// The county level stays on the map until the smaller hexagons are there to replace it
			[...layers, hexFeatureLayer].forEach(function (layer) {
				layer.maxScale = mediumLevelScale;
			});
			isMediumLevelReady = true;
			updateLevel();
			loadSmallLevel();
		}).catch(function (error) {
			mediumLevelPromise = undefined; // Try again on the next zoom
			console.error("[data] Could not load the 250-sq-mi hexagons", error);
		}));
		return mediumLevelPromise;
	}

	// Smallest hexagons: about 60,000 of them, stored in tiles of 3 by 3 degrees. Only the tiles in view are loaded.
	const smallLevelScale = 1650000; // Between zoom levels 7 and 8
	const tileDegrees = 3;
	const allScoreFields = Array.from({ length: 19 }, (_, index) => `score${index}`);
	const smallHexLayer = createHexLayer(FeatureLayer, getTiledLayerSource("polygon", allScoreFields), smallLevelScale);
	let smallLayersPromise;
	let isSmallLevelReady = false;
	const smallTiles = {}; // Tile name -> promise

	function fetchJson(url) {
		return fetch(url).then(function (response) {
			if (!response.ok) {
				throw new Error(`${url}: ${response.status}`);
			}
			return response.json();
		});
	}

	// Put the empty layers on the map and get the list of tiles that exist
	function prepareSmallLayers() {
		smallLayersPromise = smallLayersPromise || fetchJson("data/hexagons_62/index.json").then(async function (tileNames) {
			smallLayers.forEach(function (layer) {
				layer.minScale = smallLevelScale;
			});
			await Promise.all([smallHexLayer, ...smallLayers].map((layer) => layer.load()));
			map.addMany(smallLayers, map.layers.indexOf(hexFeatureLayer));
			map.add(smallHexLayer, map.layers.indexOf(mediumHexLayer) + 1);
			return new Set(tileNames);
		});
		return smallLayersPromise;
	}

	// Tile format, one hexagon per row: [HexID, lon, lat, [6 corners as lon, lat, ...], [score1 to score18]]
	function loadSmallTile(name) {
		smallTiles[name] = smallTiles[name] || fetchJson(`data/hexagons_62/${name}.json`).then(function (hexagons) {
			const wgs84 = { wkid: 4326 };
			const pointGraphics = smallLayers.map(() => []);
			const hexGraphics = hexagons.map(function ([id, lon, lat, corners, scores]) {
				const attributes = { HexID: id, score0: scores.reduce((sum, score) => sum + score, 0) / scores.length };
				scores.forEach((score, index) => { attributes[`score${index + 1}`] = score; });
				scoreFields.forEach(function (number, index) {
					if (scores[number - 1] > 0) {
						pointGraphics[index].push(new Graphic({
							geometry: { type: "point", x: lon, y: lat, spatialReference: wgs84 },
							attributes: { HexID: id, [`score${number}`]: scores[number - 1] }
						}));
					}
				});
				const ring = [];
				for (let i = 0; i < corners.length; i += 2) {
					ring.push([corners[i], corners[i + 1]]);
				}
				ring.push(ring[0]);
				ring.reverse(); // Clockwise, as ArcGIS expects for outer rings
				return new Graphic({ geometry: { type: "polygon", rings: [ring], spatialReference: wgs84 }, attributes: attributes });
			});
			return Promise.all([
				smallHexLayer.applyEdits({ addFeatures: hexGraphics }),
				...smallLayers.map((layer, index) => pointGraphics[index].length > 0 && layer.applyEdits({ addFeatures: pointGraphics[index] }))
			]);
		}).catch(function (error) {
			delete smallTiles[name]; // Try again the next time it comes into view
			throw error;
		});
		return smallTiles[name];
	}

	// Names of the tiles in and just around the view
	function getVisibleTiles(tileNames, degrees) {
		// The extent of the view ignores its rotation, so make it large enough for the turned map
		const angle = view.rotation * Math.PI / 180;
		const [sine, cosine] = [Math.abs(Math.sin(angle)), Math.abs(Math.cos(angle))];
		const ratio = view.width / view.height;
		const growth = Math.max(cosine + sine / ratio, cosine + sine * ratio);
		const extent = webMercatorUtils.webMercatorToGeographic(view.extent.clone().expand(1.3 * growth));
		const visibleTiles = [];
		for (let x = Math.floor(extent.xmin / degrees); x <= Math.floor(extent.xmax / degrees); x++) {
			for (let y = Math.floor(extent.ymin / degrees); y <= Math.floor(extent.ymax / degrees); y++) {
				if (tileNames.has(`${x}_${y}`)) {
					visibleTiles.push(`${x}_${y}`);
				}
			}
		}
		return visibleTiles;
	}

	function loadSmallLevel() {
		if (mapUnits !== "hexagon" || view.scale >= smallLevelScale || !isMediumLevelReady) {
			return;
		}
		showLoading("hexagon", prepareSmallLayers().then(function (tileNames) {
			return Promise.all(getVisibleTiles(tileNames, tileDegrees).map(loadSmallTile));
		}).then(function () {
			if (!isSmallLevelReady) {
				// The level above stays on the map until these hexagons are there to replace it
				[...mediumLayers, mediumHexLayer].forEach(function (layer) {
					layer.maxScale = smallLevelScale;
				});
				isSmallLevelReady = true;
			}
			updateLevel();
		}).catch(function (error) {
			console.error("[data] Could not load the smallest hexagons", error);
		}));
	}
	view.watch("stationary", function (isStationary) {
		if (isStationary) {
			loadSmallLevel();
		}
	});

	// Original units: the counties, and from the same scale as the smallest hexagons the census tracts
	const createOriginalAreaLayer = (minScale) => createHexLayer(FeatureLayer, getTiledLayerSource("polygon", allScoreFields), minScale);
	const areaLayers = {
		large: hexFeatureLayer,
		medium: mediumHexLayer,
		small: smallHexLayer,
		county: createOriginalAreaLayer(18489298),
		tract: createOriginalAreaLayer(smallLevelScale)
	};
	originalLayers.tract.forEach(function (layer) {
		layer.minScale = smallLevelScale;
	});
	const originalRows = { county: [], tract: [] }; // Everything loaded so far
	const originalPromises = {}; // Level -> promise that its layers are on the map
	const tractTiles = {}; // Tile name -> promise
	const tractTileDegrees = 2;
	let isTractLevelReady = false;

	function addOriginalLayers(level) {
		originalPromises[level] = originalPromises[level] || Promise.all([areaLayers[level], ...originalLayers[level]].map((layer) => layer.load())).then(function () {
			map.addMany(originalLayers[level], map.layers.indexOf(hexFeatureLayer));
			map.add(areaLayers[level], map.layers.indexOf(hexFeatureLayer) + 1);
		});
		return originalPromises[level];
	}

	// Row format: [ID, county name, lon, lat, spacing, [rings], [score1 to score18, null if not rated]]
	function addOriginalUnits(level, rows) {
		const areaGraphics = rows.map(function ([id, countyName, , , , rings, scores]) {
			const tractNumber = level === "tract" ? `Census Tract ${Number(id.slice(5)) / 100}, ` : "";
			const attributes = { HexID: `${level}_${id}`, Name: tractNumber + countyName, score0: scores.reduce((sum, score) => sum + score, 0) / scores.length };
			scores.forEach((score, index) => { attributes[`score${index + 1}`] = score; });
			return new Graphic({
				geometry: { type: "polygon", rings: rings.map(toClosedRing), spatialReference: { wkid: 4326 } },
				attributes: attributes
			});
		});
		originalRows[level].push(...rows.map((row) => ({ lon: row[2], lat: row[3], spacing: row[4], scores: row[6], isOnMap: false })));
		return areaLayers[level].applyEdits({ addFeatures: areaGraphics });
	}

	// A ring is its first corner in 1/10,000 degree, then the steps from corner to corner
	function toClosedRing(steps) {
		const ring = [];
		let x = 0;
		let y = 0;
		for (let i = 0; i < steps.length; i += 2) {
			x += steps[i];
			y += steps[i + 1];
			ring.push([x / 10000, y / 10000]);
		}
		ring.push(ring[0]);
		return ring;
	}

	// Leave out symbols that would overlap. Every unit comes with a spacing in km: the units with a spacing
	// of at least s are never closer to each other than s (see scripts/build_scores.py).
	function updateOriginalSpacing(level) {
		const stops = getSizeStops(level, Number(document.getElementById("symbolSizeSlider").value) / 100);
		const upperIndex = stops.findIndex((stop) => view.scale >= stop.value);
		let size = stops[stops.length - 1].size;
		if (upperIndex === 0) {
			size = stops[0].size;
		} else if (upperIndex > 0) {
			const [before, after] = [stops[upperIndex - 1], stops[upperIndex]];
			size = after.size + (before.size - after.size) * (view.scale - after.value) / (before.value - after.value);
		}
		// The ring of circles is 1.5 times as wide as a circle of default size, plus one circle; points to pixels
		const symbolWidth = size * (1.5 + circleSizeFactor) * 96 / 72;
		const minSpacing = Number((symbolWidth * view.resolution / 1000).toFixed(3));

		// Only the units that are shown at this scale are handed to the 18 layers
		const newRows = originalRows[level].filter((row) => !row.isOnMap && row.spacing >= minSpacing);
		newRows.forEach((row) => { row.isOnMap = true; });
		return Promise.all(originalLayers[level].map(function (layer, index) {
			const number = scoreFields[index];
			layer.definitionExpression = `Spacing >= ${minSpacing}`;
			const graphics = newRows.filter((row) => row.scores[number - 1] > 0).map((row) => new Graphic({
				geometry: { type: "point", x: row.lon, y: row.lat, spatialReference: { wkid: 4326 } },
				attributes: { Spacing: row.spacing, [`score${number}`]: row.scores[number - 1] }
			}));
			return graphics.length > 0 && layer.applyEdits({ addFeatures: graphics });
		}));
	}

	let countiesPromise;
	function loadOriginalCounties() {
		countiesPromise = countiesPromise || Promise.all([fetchJson("data/counties.json"), addOriginalLayers("county")])
			.then(([rows]) => addOriginalUnits("county", rows))
			.catch(function (error) {
				countiesPromise = undefined; // Try again on the next move
				throw error;
			});
		return countiesPromise;
	}

	let tractIndexPromise;
	function loadOriginalTracts() {
		tractIndexPromise = tractIndexPromise || fetchJson("data/tracts/index.json").then((names) => new Set(names)).catch(function (error) {
			tractIndexPromise = undefined;
			throw error;
		});
		return Promise.all([tractIndexPromise, addOriginalLayers("tract")]).then(function ([tileNames]) {
			return Promise.all(getVisibleTiles(tileNames, tractTileDegrees).map(function (name) {
				tractTiles[name] = tractTiles[name] || fetchJson(`data/tracts/${name}.json`)
					.then((rows) => addOriginalUnits("tract", rows))
					.catch(function (error) {
						delete tractTiles[name]; // Try again the next time it comes into view
						throw error;
					});
				return tractTiles[name];
			}));
		});
	}

	// Bring the original units up to date with the part of the map in view
	function updateOriginalUnits() {
		return mapUnits === "original" ? showLoading("original", loadOriginalUnits()) : Promise.resolve();
	}

	const drawnLevels = new Set();
	async function loadOriginalUnits() {
		try {
			await loadOriginalCounties();
			await updateOriginalSpacing("county");
			if (view.scale < smallLevelScale) {
				await loadOriginalTracts();
				await updateOriginalSpacing("tract");
				if (!isTractLevelReady) {
					// The counties stay on the map until the tracts are there to replace them
					[...originalLayers.county, areaLayers.county].forEach(function (layer) {
						layer.maxScale = smallLevelScale;
					});
					isTractLevelReady = true;
				}
			}
			updateLevel();
			const level = view.scale < smallLevelScale ? "tract" : "county";
			if (!drawnLevels.has(level)) {
				await waitUntilDrawn(originalLayers[level]);
				drawnLevels.add(level);
			}
		} catch (error) {
			console.error("[data] Could not load the counties or census tracts", error);
		}
	}
	view.watch("stationary", function (isStationary) {
		if (isStationary) {
			updateOriginalUnits();
		}
	});

	function setMapUnits(units) {
		mapUnits = units;
		isAutomaticSwitch = false;
		tractNotice.hidden = true; // Only true while the tracts are shown; it returns the next time unless it was closed
		document.querySelector("label[for='unitBorderOpacitySlider']").textContent = units === "original" ? "County/tract borders" : "Hexagon borders";
		unitsSwitch.querySelectorAll("button").forEach(function (option) {
			option.setAttribute("aria-pressed", String(option.dataset.units === units));
		});
		isHazardVisible.forEach((visible, index) => setLayerVisibilityByIndex(index, visible));
		Object.entries(areaLayers).forEach(function ([level, layer]) {
			layer.visible = (level in originalLayers) === (units === "original");
		});
		closeHexPopup();
		updateLevel();
		updateLoadingDialog();
		updateOriginalUnits();
		loadSmallLevel();
	}
	unitsSwitch.querySelectorAll("button").forEach(function (option) {
		option.addEventListener("click", function () {
			setMapUnits(option.dataset.units);
			if (mapUnits === "hexagon" && view.zoom > maxHexagonZoom) {
				isZoomingOutToHexagons = true;
				view.goTo({ zoom: maxHexagonZoom }).catch(function () { }).then(function () {
					isZoomingOutToHexagons = false;
					updateAutomaticUnits(); // In case the user stopped the animation
				});
			}
		});
	});

	// Beyond this zoom level a hexagon would fill the screen, so the map changes to census tracts by itself,
	// and back to hexagons when zoomed out. A choice made with the switch in Map Settings stays.
	const maxHexagonZoom = 10;
	let isAutomaticSwitch = false;
	let isZoomingOutToHexagons = false;

	function updateAutomaticUnits() {
		const isTooClose = view.zoom > maxHexagonZoom + 0.1; // Zoom levels are not exact after an animation
		if (isTooClose && mapUnits === "hexagon" && !isZoomingOutToHexagons) {
			setMapUnits("original");
			isAutomaticSwitch = true;
			showTractNotice();
		} else if (!isTooClose && isAutomaticSwitch) {
			setMapUnits("hexagon");
		}
	}
	view.watch("zoom", updateAutomaticUnits);

	// Once closed, the notice stays away until the page is loaded again
	let isTractNoticeClosed = false;
	function showTractNotice() {
		tractNotice.hidden = isTractNoticeClosed;
	}
	tractNoticeButton.addEventListener("click", function () {
		isTractNoticeClosed = true;
		tractNotice.hidden = true;
	});
	view.ui.add(tractNotice, "manual");

	let currentLevel = "large";
	function setCurrentLevel(level) {
		if (level !== currentLevel) {
			currentLevel = level;
			setLevelNote(level);
			glowShare = ["large", "county"].includes(level) ? 1 : refinedGlowShare;
			updateSymbolStyle(); // The pop-up glows like the symbols of this level
			closeHexPopup(); // Its area is not on the map any more
		}
	}

	function updateLevel() {
		if (mapUnits === "original") {
			setCurrentLevel(view.scale < smallLevelScale && isTractLevelReady ? "tract" : "county");
			return;
		}
		const isZoomedIn = view.scale < mediumLevelScale;
		if (isZoomedIn) {
			loadMediumLevel();
		}
		let level = isZoomedIn && isMediumLevelReady ? "medium" : "large";
		if (view.scale < smallLevelScale && isSmallLevelReady) {
			level = "small";
		}
		setCurrentLevel(level);
	}
	view.watch("scale", updateLevel);

	// Borders of the hexagons, counties and tracts fade when zoomed out, where they would cover the symbols.
	// The default of 20% becomes 5% and then 1%, or 45% among the streets, but 100% stays 100% at every scale.
	let unitBorderOpacity = 0.2;
	function updateUnitBorders() {
		const exponent = view.scale <= 200000 ? 0.5
			: view.scale <= 4622324 ? 1
			: view.scale <= 9244649 ? 1.86 : 2.86;
		const opacity = Math.max(0.002, Math.pow(unitBorderOpacity, exponent)); // Never 0, so that clicks still find the area
		Object.values(areaLayers).forEach(function (layer) {
			layer.opacity = opacity;
		});
	}

	function applyUnitBorderOpacity(percent) {
		unitBorderOpacity = percent / 100;
		updateUnitBorders();
	}

	view.watch("scale", updateUnitBorders);

	const stateFeatureLayerUrl = "data/states.geojson";

	// Create the state layer with white border and no fill color
	const stateFeatureLayer = new GeoJSONLayer({
		url: stateFeatureLayerUrl,
		opacity: 0, // Set by updateStateBorders
		renderer: {
			type: "simple",
			symbol: {
				type: "simple-fill", // Change symbol type to simple-fill
				color: [0, 0, 0, 0], // No fill color
				outline: {
					color: mapTheme.stateOutline,
					width: 1.2
				}
			}
		}
	});

	// Add the state layer to the map
	map.add(stateFeatureLayer);

	// Light theme: a soft halo in each layer's own color, wider as the symbols grow with the zoom level
	function forEachHazardLayer(callback) {
		layers.forEach((layer, index) => callback(layer, index, 1));
		mediumLayers.forEach((layer, index) => callback(layer, index, refinedGlowShare));
		smallLayers.forEach((layer, index) => callback(layer, index, refinedGlowShare));
		originalLayers.county.forEach((layer, index) => callback(layer, index, 1));
		originalLayers.tract.forEach((layer, index) => callback(layer, index, refinedGlowShare));
	}

	function applyInkBleed(percent) {
		const strength = percent / 100;
		const haloStops = [
			{ scale: 36978595, radius: 1.5 },
			{ scale: 18489298, radius: 2.5 },
			{ scale: 9244649, radius: 4 },
			{ scale: 4622324, radius: 7 },
			{ scale: 2311162, radius: 12 }
		];

		forEachHazardLayer(function (layer, index, glowShare) {
			const color = colors[colorIndices[index]];
			layer.effect = strength === 0 ? null : haloStops.map(function (stop) {
				const halo = `drop-shadow(0px, 0px, ${(stop.radius * strength * glowShare).toFixed(2)}px, ${color})`;
				return { scale: stop.scale, value: halo };
			});
		});
		Object.values(areaLayers).forEach(function (layer) {
			layer.effect = null;
		});
	}

	function applyGlowIntensity(percent) {
		if (mapTheme === mapThemes.light) {
			applyInkBleed(percent);
			return;
		}

		const normalized = Math.max(0, Math.min(1.2, percent / 100));
		const hexBloom = (0.25 + normalized * 0.95).toFixed(2);

		forEachHazardLayer(function (layer, index, glowShare) {
			layer.effect = `bloom(${(normalized * glowShare).toFixed(2)}, 0.3px, 0.1)`;
		});

		Object.values(areaLayers).forEach(function (layer) {
			layer.effect = `bloom(${hexBloom}, 1px, 0.1)`;
		});
		view.environment.bloomEnabled = normalized > 0;
	}

	// Symbol size, circle size, score boost and low-score opacity all live in the renderers
	function updatePointRenderers() {
		const getValue = (id) => Number(document.getElementById(`${id}Slider`).value);
		const sizeFactor = getValue("symbolSize") / 100;
		pointRendererFactories.forEach(function (createRenderer, index) {
			layers[index].renderer = createRenderer(sizeFactor, "large");
			mediumLayers[index].renderer = createRenderer(sizeFactor, "medium");
			smallLayers[index].renderer = createRenderer(sizeFactor, "small");
			Object.entries(originalLayers).forEach(function ([level, levelLayers]) {
				levelLayers[index].renderer = createRenderer(sizeFactor, level);
			});
		});
		updateOriginalUnits(); // Larger symbols leave room for fewer of them
	}

	// Place names are drawn by the basemap's reference layers
	function applyLabelOpacity(percent) {
		map.basemap.load().then(function () {
			map.basemap.referenceLayers.forEach(function (layer) {
				layer.opacity = percent / 100;
			});
		});
	}

	// Renderer changes only take effect when a new renderer is assigned
	function updateOutline(layer, changes) {
		const renderer = layer.renderer.clone();
		Object.assign(renderer.symbol.outline, changes);
		layer.renderer = renderer;
	}

	function setStateOutlineWidth(width) {
		if (stateFeatureLayer.renderer.symbol.outline.width !== width) {
			updateOutline(stateFeatureLayer, { width: width });
		}
	}

	// State borders get thicker and stronger when zoomed in; the slider in Map Settings sets the opacity
	let stateBorderOpacity = 0;
	function updateStateBorders() {
		const isZoomedIn = view.scale <= 9244649;
		stateFeatureLayer.opacity = stateBorderOpacity * (isZoomedIn ? 1 : 0.67);
		setStateOutlineWidth(isZoomedIn ? 2 : 1.2);
	}

	function applyBorderOpacity(percent) {
		stateBorderOpacity = percent / 100;
		updateStateBorders();
	}

	view.watch("scale", updateStateBorders);

	view.ui.add(legendContainer, "manual");

	// Add the layer panel to the view
	view.ui.add(layerPanelContainer, "manual");

	// Add the map settings panel to the view
	view.ui.add(settingsContainer, "manual");

	// Connect a settings slider to the map. A delay (ms) skips the steps in between while dragging.
	function connectSettingSlider(id, applyValue, delay) {
		const slider = document.getElementById(`${id}Slider`);
		let timer;

		slider.addEventListener("input", function () {
			const percent = Number(slider.value);
			clearTimeout(timer);
			if (delay) {
				timer = setTimeout(() => applyValue(percent), delay);
			} else {
				applyValue(percent);
			}
		});
	}

	// The legend and an open pop-up follow these sliders at once; the 18 layers are redrawn a moment later
	["symbolSize", "circleSize", "glow", "scoreBoost", "lowScoreOpacity"].forEach(function (id) {
		document.getElementById(`${id}Slider`).addEventListener("input", updateSymbolStyle);
	});
	updateSymbolStyle();
	connectSettingSlider("glow", applyGlowIntensity);
	connectSettingSlider("symbolSize", updatePointRenderers, 150); // Redraws all 18 layers
	connectSettingSlider("circleSize", updatePointRenderers, 150);
	connectSettingSlider("scoreBoost", updatePointRenderers, 150);
	connectSettingSlider("lowScoreOpacity", updatePointRenderers, 150);
	connectSettingSlider("labelOpacity", applyLabelOpacity);
	connectSettingSlider("unitBorderOpacity", applyUnitBorderOpacity);
	applyUnitBorderOpacity(Number(document.getElementById("unitBorderOpacitySlider").value));
	connectSettingSlider("borderOpacity", applyBorderOpacity);
	applyBorderOpacity(Number(document.getElementById("borderOpacitySlider").value));
	const glowSlider = document.getElementById("glowSlider");
	applyGlowIntensity(Number(glowSlider.value));

	function applyTheme(themeName) {
		mapTheme = mapThemes[themeName];
		document.documentElement.dataset.theme = themeName;
		themeSwitch.querySelectorAll("button").forEach(function (option) {
			option.setAttribute("aria-pressed", String(option.dataset.theme === themeName));
		});

		map.basemap = mapTheme.basemap;
		forEachHazardLayer(function (layer) {
			layer.blendMode = mapTheme.blendMode;
		});
		Object.values(areaLayers).forEach((layer) => updateOutline(layer, { color: mapTheme.hexOutline }));
		updateOutline(stateFeatureLayer, { color: mapTheme.stateOutline });

		// Bring the slider settings over to the new theme
		applyLabelOpacity(Number(document.getElementById("labelOpacitySlider").value));
		applyGlowIntensity(Number(glowSlider.value));
		document.querySelector("label[for='glowSlider']").textContent = mapTheme.glowName;
		updateSymbolStyle();
	}

	themeSwitch.querySelectorAll("button").forEach(function (option) {
		option.addEventListener("click", function () {
			applyTheme(option.dataset.theme);
		});
	});

	// Display info dialog initially without layout jump.
	const initialInfoDialog = document.getElementById("infoDialog");
	initialInfoDialog.style.display = "block";
	initialInfoDialog.style.visibility = "hidden";
	initialInfoDialog.style.opacity = "0";

	const revealInfoDialog = function () {
		initialInfoDialog.style.visibility = "visible";
		initialInfoDialog.style.opacity = "1";
	};

	const fontReadyPromise = document.fonts && document.fonts.ready
		? document.fonts.ready
		: Promise.resolve();

	Promise.race([
		fontReadyPromise,
		new Promise((resolve) => setTimeout(resolve, 600))
	]).then(function () {
		requestAnimationFrame(revealInfoDialog);
	});

	// Add event listeners for zoom buttons
	zoomInButton.addEventListener("click", function () {
		view.zoom += 1;
	});

	zoomOutButton.addEventListener("click", function () {
		view.zoom -= 1;
	});

	// Add event listener for home button
	homeButton.addEventListener("click", function () {
		view.goTo({
			center: [-97, 38], // Default center
			zoom: 4, // Default zoom level
			rotation: 0 // North up
		});
	});

	// Panels that appear in the exported image, in the state they have on the screen
	const exportPanelSelectors = [
		"#layerPanelContainer",
		"#settingsContainer",
		"#legendContainer",
		".esri-popup__main-container",
		"#infoDialog"
	];

	// SnapDOM (MIT license) draws HTML panels into the image; it is loaded on the first export only
	let snapdomPromise;
	function loadSnapdom() {
		snapdomPromise = snapdomPromise || new Promise(function (resolve, reject) {
			const script = document.createElement("script");
			script.src = "https://cdn.jsdelivr.net/npm/@zumer/snapdom@3.12.0/dist/snapdom.js";
			script.integrity = "sha384-+4jT01PvSgrB9z1gXV/CLlqXImfRPH5NFxvn/a1SCpThniAuqxedvyHQ/aaRIt/S";
			script.crossOrigin = "anonymous";
			script.onload = () => resolve(window.snapdom);
			script.onerror = function () {
				snapdomPromise = undefined; // Allow another try
				reject(new Error("Could not load the image library"));
			};
			document.head.appendChild(script);
		});
		return snapdomPromise;
	}

	// The map's font comes from the ArcGIS style sheet; list its files so that SnapDOM can embed them
	function getPanelFonts() {
		const fonts = [];
		for (const sheet of document.styleSheets) {
			if (!sheet.href?.includes("js.arcgis.com")) {
				continue;
			}
			for (const rule of sheet.cssRules) {
				const isBasicFont = rule instanceof CSSFontFaceRule
					&& rule.style.getPropertyValue("font-family").includes("Avenir Next")
					&& rule.style.getPropertyValue("font-style") !== "italic"
					&& !rule.cssText.includes("unicode-range");
				const file = isBasicFont && rule.style.getPropertyValue("src").match(/url\("?([^")]+)"?\)/);
				if (file) {
					fonts.push({
						family: "Avenir Next",
						src: new URL(file[1], sheet.href).href,
						weight: rule.style.getPropertyValue("font-weight"),
						style: "normal"
					});
				}
			}
		}
		return fonts;
	}

	function getVisiblePanels() {
		// A map that is not north-up needs the compass in the image
		return [...exportPanelSelectors, ...(view.rotation ? ["#compassFace"] : [])]
			.map((selector) => document.querySelector(selector))
			.filter((element) => element && element.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
	}

	// Draw the map and the panels as they are on the screen, plus a credit line, and return a PNG blob
	async function createExportImage() {
		const pixelScale = 2; // Twice the screen size, for slides and print
		const snapdom = await loadSnapdom();
		const viewRect = view.container.getBoundingClientRect();

		// Capture the panels first, together with their position
		const panels = [];
		const localFonts = getPanelFonts();
		setFlowerStylesInline(true);
		try {
			for (const element of getVisiblePanels()) {
				const rect = element.getBoundingClientRect();
				panels.push({
					x: (rect.left - viewRect.left) * pixelScale,
					y: (rect.top - viewRect.top) * pixelScale,
					width: rect.width * pixelScale,
					height: rect.height * pixelScale,
					radius: (parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0) * pixelScale,
					image: await snapdom.toCanvas(element, { scale: pixelScale, dpr: 1, embedFonts: true, localFonts: localFonts })
				});
			}
		} finally {
			setFlowerStylesInline(false);
		}

		const screenshot = await view.takeScreenshot({
			format: "png",
			width: view.width * pixelScale,
			height: view.height * pixelScale
		});
		const mapCanvas = document.createElement("canvas");
		mapCanvas.width = screenshot.data.width;
		mapCanvas.height = screenshot.data.height;
		mapCanvas.getContext("2d").putImageData(screenshot.data, 0, 0);

		const footerHeight = 28 * pixelScale;
		const canvas = document.createElement("canvas");
		canvas.width = mapCanvas.width;
		canvas.height = mapCanvas.height + footerHeight;
		const context = canvas.getContext("2d");
		context.drawImage(mapCanvas, 0, 0);

		panels.forEach(function (panel) {
			// Blur the map behind the panel, as backdrop-filter does on the page
			context.save();
			context.beginPath();
			context.roundRect(panel.x, panel.y, panel.width, panel.height, panel.radius);
			context.clip();
			context.filter = `blur(${9 * pixelScale}px)`;
			context.drawImage(mapCanvas, 0, 0);
			context.restore();
			context.drawImage(panel.image, panel.x, panel.y, panel.width, panel.height);
		});

		// Credit line below the map, shrunk if the window is narrow
		context.fillStyle = mapTheme.exportFooter;
		context.fillRect(0, mapCanvas.height, canvas.width, footerHeight);
		const credits = "United States of Rising Hazards  |  Map: Atlas Guo, CartoGuophy.com  |  Data: FEMA National Risk Index, Dec 2025  |  Basemap: Esri and its data providers";
		context.font = `500 ${11 * pixelScale}px ${getComputedStyle(document.body).fontFamily}`;
		context.fillStyle = mapTheme.exportText;
		context.textBaseline = "middle";
		const margin = 14 * pixelScale;
		context.fillText(credits, margin, mapCanvas.height + footerHeight / 2, canvas.width - 2 * margin);

		return new Promise((resolve, reject) => canvas.toBlob(function (blob) {
			blob ? resolve(blob) : reject(new Error("The browser could not create the image"));
		}, "image/png"));
	}

	exportButton.addEventListener("click", async function () {
		exportButton.disabled = true;
		exportButton.innerHTML = "<i class='fas fa-spinner fa-spin'></i>";
		try {
			const link = document.createElement("a");
			link.href = URL.createObjectURL(await createExportImage());
			link.download = "us_rising_hazards.png";
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 10000);
		} catch (error) {
			console.error("[export] Could not export the map", error);
			exportButton.title = "Export failed. Click to try again";
		} finally {
			exportButton.disabled = false;
			exportButton.innerHTML = "<i class='fas fa-download'></i>";
		}
	});

	// Create checkboxes for each layer
	layers.forEach((layer, index) => {
		const layerCheckbox = document.createElement("input");
		layerCheckbox.type = "checkbox";
		layerCheckbox.id = `layerCheckbox${index}`;
		layerCheckbox.checked = true; // Initially checked
		layerCheckbox.addEventListener("change", function () {
			setLayerVisibilityByIndex(index, this.checked);
		});

		const layerLabel = document.createElement("label");
		layerLabel.htmlFor = `layerCheckbox${index}`;
		layerLabel.innerText = layerNames[index];
		layerLabel.style.setProperty("--dark-theme-color", colors[colorIndices[index]]);
		layerLabel.style.setProperty("--light-theme-color", legendTextColors[index]);

		const layerItem = document.createElement("div");
		layerItem.appendChild(layerCheckbox);
		layerItem.appendChild(layerLabel);
		layerPanelContent.appendChild(layerItem);
	});

	// Add "Show All" and "Clear" buttons
	const showAllButton = document.createElement("button");
	showAllButton.id = "showAllButton"; // Add ID for custom styling
	showAllButton.innerText = "Show All";
	showAllButton.style.marginRight = "10px"; // Add spacing between buttons
	showAllButton.addEventListener("click", function () {
		layers.forEach((_, index) => {
			setLayerVisibilityByIndex(index, true);
		});
	});

	const clearButton = document.createElement("button");
	clearButton.id = "clearButton"; // Add ID for custom styling
	clearButton.innerText = "Clear";
	clearButton.addEventListener("click", function () {
		layers.forEach((_, index) => {
			setLayerVisibilityByIndex(index, false);
		});
	});

	const buttonContainer = document.createElement("div");
	buttonContainer.style.marginTop = "10px"; // Add spacing above the buttons
	buttonContainer.appendChild(showAllButton);
	buttonContainer.appendChild(clearButton);
	layerPanelContent.appendChild(buttonContainer);

	// Recalculate expanded panel width after content is fully rendered.
	refreshLayerPanelExpandedWidth();
	fitLayerPanel();
});
