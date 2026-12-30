require(["esri/Map", "esri/views/MapView", "esri/layers/GeoJSONLayer", "esri/widgets/Search", "esri/geometry/support/webMercatorUtils"], function (Map, MapView, GeoJSONLayer, Search, webMercatorUtils) {

	// What changes on the map between the dark and light themes (panel colors are in style.css).
	// Lighten and screen need a dark background, multiply and darken a light one. Each theme has its own glow: bloom adds light,
	// which multiply cannot show, so the light theme spreads each symbol's color outward like ink on paper.
	const mapThemes = {
		dark: {
			basemap: "dark-gray",
			legendImage: "img/legend.png",
			exportFooter: "#141414",
			exportText: "#f5f5f5",
			blendMode: "lighten",
			blendOptions: [
				{ mode: "lighten", name: "Lighten", hint: "Overlaps keep the brighter color" },
				{ mode: "screen", name: "Screen", hint: "Overlaps add up and get brighter" }
			],
			glowName: "Glow effect",
			hexOutline: [255, 255, 255, 0.3],
			stateOutline: [255, 255, 255, 1]
		},
		light: {
			basemap: "gray",
			legendImage: "img/legend-light.png", // Darker category titles
			exportFooter: "#ffffff",
			exportText: "#222222",
			blendMode: "multiply",
			blendOptions: [
				{ mode: "multiply", name: "Multiply", hint: "Overlaps add up and get darker" },
				{ mode: "darken", name: "Darken", hint: "Overlaps keep the darker color" }
			],
			glowName: "Ink bleed",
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
			maxZoom: 8, // Maximum zoom level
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
			components: [] // Remove default zoom buttons
		}
	});

	// Add zoom buttons to the view
	view.ui.add(zoomInButton, "manual");
	view.ui.add(zoomOutButton, "manual");

	// Add home button to the view
	view.ui.add(homeButton, "manual");

	// Add info button to the view
	view.ui.add(infoButton, "manual");

	// Add export button to the view
	view.ui.add(exportButton, "manual");

	// Add the search widget to the right of the zoom buttons
	const searchWidget = new Search({
		view: view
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

	// Large places such as states fit in the view; cities and addresses stop where the hexagons around them are still visible
	const minSearchZoom = 3;
	const maxSearchZoom = 7;
	const minPopupSearchZoom = 6;
	function getSearchZoom(extent) {
		if (!extent) {
			return maxSearchZoom;
		}
		const mapExtent = extent.spatialReference.isWGS84 ? webMercatorUtils.geographicToWebMercator(extent) : extent;
		const share = 0.85; // Leave some space around the place
		const neededResolution = Math.max(mapExtent.width / (view.width * share), mapExtent.height / (view.height * share));
		if (!(neededResolution > 0)) {
			return maxSearchZoom;
		}
		const fittingZoom = Math.floor(view.zoom + Math.log2(view.resolution / neededResolution));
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
		}).then(function () {
			// One hexagon says little about a whole state, and its pop-up would cover the map
			if (zoom < minPopupSearchZoom) {
				return;
			}

			// Query the hexFeatureLayer to show the pop-up
			hexFeatureLayer.queryFeatures({
				geometry: point,
				spatialRelationship: "intersects",
				returnGeometry: true,
				outFields: ["*"]
			}).then(function (results) {
				if (results.features.length > 0) {
					openHexPopup(results.features, point);
				}
			});
		});
	});

	// Add event listener for map click to show popup
	view.on("click", function (event) {
		view.hitTest(event, { include: [hexFeatureLayer] }).then(function (response) {
			// Hide the infoDialog on first map interaction.
			const infoDialog = document.getElementById("infoDialog");
			if (infoDialog.style.display === "block") {
				infoDialog.style.display = "none";
			}

			const hexHit = response.results.find(function (result) {
				return result?.graphic?.layer === hexFeatureLayer;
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

	// Renderer for one hazard layer; sizeFactor scales its symbols (1 = default size)
	function createPointRenderer(offsetX, offsetY, scoreField, color, sizeFactor) {
		return {
			type: "simple",
			symbol: {
				type: "simple-marker",
				color: color,
				outline: null, // Remove outline
				xoffset: offsetX, // Horizontal offset
				yoffset: offsetY  // Vertical offset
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
					stops: [
						{ value: 36978595, size: 1.8 * sizeFactor },
						{ value: 18489298, size: 3.6 * sizeFactor },
						{ value: 9244649, size: 7.2 * sizeFactor },
						{ value: 4622324, size: 14.4 * sizeFactor },
						{ value: 2311162, size: 28.8 * sizeFactor },
						{ value: 577791, size: 57.6 * sizeFactor }
					]
				}
			]
		};
	}

	// Function to create a layer with custom transparency, offset, blend mode, and bloom effect
	function createFeatureLayer(transparency, offsetX, offsetY, scoreField, color) {
		return new GeoJSONLayer({
			opacity: transparency, // Set transparency
			blendMode: mapTheme.blendMode, // Set blend mode
			effect: "bloom(0.8, 0.3px, 0.1)", // Add bloom effect
			renderer: createPointRenderer(offsetX, offsetY, scoreField, color, 1)
		});
	}

	// Create 18 layers with different transparency, offsets, and colors
	const layers = [];
	const pointRendererFactories = []; // Rebuild each layer's renderer at a given symbol size
	const radius = 10; // Radius for the circular arrangement
	for (let i = 0; i < 18; i++) {
		const angle = i * (360 / 18); // Calculate angle for each symbol
		const offsetX = radius * Math.cos(angle * (Math.PI / 180)) * 0.9;
		const offsetY = radius * Math.sin(angle * (Math.PI / 180)) * 0.9;
		const scoreField = `score${scoreFields[i]}`;
		const color = colors[colorIndices[i]];
		layers.push(createFeatureLayer(hazardLayerOpacity, offsetX, offsetY, scoreField, color));
		pointRendererFactories.push((sizeFactor) => createPointRenderer(offsetX, offsetY, scoreField, color, sizeFactor));
	}

	// All 18 layers use the same file: download it once, share it, and add the layers below the hexagons
	fetch(featureLayerUrl).then(function (response) {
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
	}).catch(function (error) {
		console.error("[data] Could not load the hazard symbols", error);
	});

	function setLayerVisibilityByIndex(index, visible) {
		const targetLayer = layers[index];
		if (!targetLayer) {
			console.warn(`[layer-toggle] Invalid layer index "${index}"`);
			return;
		}

		targetLayer.visible = visible;

		const layerCheckbox = document.getElementById(`layerCheckbox${index}`);
		if (layerCheckbox) {
			layerCheckbox.checked = visible;
		}
	}

	function toggleLayerVisibilityByName(layerName) {
		const index = window.layerIndexByName?.get(layerName);
		if (typeof index !== "number") {
			console.warn(`[layer-toggle] Unknown layer name "${layerName}"`);
			return;
		}

		// Single-select mode for legend clicks: keep only one layer visible.
		// Clicking the layer that is already shown alone brings all layers back.
		const isShownAlone = layers.every((layer, currentIndex) => layer.visible === (currentIndex === index));
		layers.forEach((_, currentIndex) => {
			setLayerVisibilityByIndex(currentIndex, isShownAlone || currentIndex === index);
		});
	}

	window.setLayerVisibilityByIndex = setLayerVisibilityByIndex;
	window.toggleLayerVisibilityByName = toggleLayerVisibilityByName;

	const hexFeatureLayerUrl = "data/hexagons.geojson";

	// Create the hexagon layer with white border and no fill color
	const hexFeatureLayer = new GeoJSONLayer({
		url: hexFeatureLayerUrl,
		outFields: ["*"], // The popup reads all score fields from the clicked hexagon
		opacity: 0.01,
		minScale: 18489298,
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

	// Add the new layer to the map
	map.add(hexFeatureLayer);

	// Watch for scale changes and update opacity
	view.watch("scale", function (newValue) {
		if (newValue <= 4622324) {
			hexFeatureLayer.opacity = 0.2;
		} else if (newValue <= 9244649) {
			hexFeatureLayer.opacity = 0.05;
		} else {
			hexFeatureLayer.opacity = 0.01;
		}
	});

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
	function applyInkBleed(percent) {
		const strength = percent / 100;
		const haloStops = [
			{ scale: 36978595, radius: 1.5 },
			{ scale: 18489298, radius: 2.5 },
			{ scale: 9244649, radius: 4 },
			{ scale: 4622324, radius: 7 },
			{ scale: 2311162, radius: 12 }
		];

		layers.forEach(function (layer, index) {
			const color = colors[colorIndices[index]];
			layer.effect = strength === 0 ? null : haloStops.map(function (stop) {
				const halo = `drop-shadow(0px, 0px, ${(stop.radius * strength).toFixed(2)}px, ${color})`;
				return { scale: stop.scale, value: halo };
			});
		});
		hexFeatureLayer.effect = null;
	}

	function applyGlowIntensity(percent) {
		if (mapTheme === mapThemes.light) {
			applyInkBleed(percent);
			return;
		}

		const normalized = Math.max(0, Math.min(1.2, percent / 100));
		const pointBloom = normalized.toFixed(2);
		const hexBloom = (0.25 + normalized * 0.95).toFixed(2);

		layers.forEach(function (layer) {
			layer.effect = `bloom(${pointBloom}, 0.3px, 0.1)`;
		});

		hexFeatureLayer.effect = `bloom(${hexBloom}, 1px, 0.1)`;
		view.environment.bloomEnabled = normalized > 0;
	}

	// Symbol size, score boost and low-score opacity all live in the renderers
	function updatePointRenderers() {
		const getValue = (id) => Number(document.getElementById(`${id}Slider`).value);
		setScoreOpacityScale(getValue("lowScoreOpacity"), getValue("scoreBoost"));
		layers.forEach(function (layer, index) {
			layer.renderer = pointRendererFactories[index](getValue("symbolSize") / 100);
		});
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

	connectSettingSlider("glow", applyGlowIntensity);
	connectSettingSlider("symbolSize", updatePointRenderers, 150); // Redraws all 18 layers
	connectSettingSlider("scoreBoost", updatePointRenderers, 150);
	connectSettingSlider("lowScoreOpacity", updatePointRenderers, 150);
	connectSettingSlider("labelOpacity", applyLabelOpacity);
	connectSettingSlider("borderOpacity", applyBorderOpacity);
	applyBorderOpacity(Number(document.getElementById("borderOpacitySlider").value));
	const glowSlider = document.getElementById("glowSlider");
	applyGlowIntensity(Number(glowSlider.value));

	// Use a blend mode on the map and in the pop-up; each theme remembers its own choice
	function applyBlendMode(blendMode) {
		mapTheme.blendMode = blendMode;
		layers.forEach(function (layer) {
			layer.blendMode = blendMode;
		});
		document.documentElement.style.setProperty("--hazard-blend", blendMode);
		blendSwitch.querySelectorAll("button").forEach(function (button) {
			button.setAttribute("aria-pressed", String(button.dataset.blendMode === blendMode));
		});
	}

	function updateBlendSwitch() {
		blendSwitch.replaceChildren(...mapTheme.blendOptions.map(function (option) {
			const button = document.createElement("button");
			button.type = "button";
			button.className = "switch-option";
			button.dataset.blendMode = option.mode;
			button.textContent = option.name;
			button.title = option.hint;
			button.addEventListener("click", () => applyBlendMode(option.mode));
			return button;
		}));
		applyBlendMode(mapTheme.blendMode);
	}
	updateBlendSwitch();

	function applyTheme(themeName) {
		mapTheme = mapThemes[themeName];
		document.documentElement.dataset.theme = themeName;
		themeSwitch.querySelectorAll("button").forEach(function (option) {
			option.setAttribute("aria-pressed", String(option.dataset.theme === themeName));
		});

		map.basemap = mapTheme.basemap;
		legendImage.src = mapTheme.legendImage;
		updateBlendSwitch();
		updateOutline(hexFeatureLayer, { color: mapTheme.hexOutline });
		updateOutline(stateFeatureLayer, { color: mapTheme.stateOutline });

		// Bring the slider settings over to the new theme
		applyLabelOpacity(Number(document.getElementById("labelOpacitySlider").value));
		applyGlowIntensity(Number(glowSlider.value));
		document.querySelector("label[for='glowSlider']").textContent = mapTheme.glowName;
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
			zoom: 4 // Default zoom level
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
		return exportPanelSelectors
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
		const credits = "United States of Rising Hazards  |  Map: Atlas Guo, CartoGuophy.com  |  Data: FEMA National Risk Index  |  Basemap: Esri and its data providers";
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
	if (typeof refreshLayerPanelExpandedWidth === "function") {
		refreshLayerPanelExpandedWidth();
	}
});
