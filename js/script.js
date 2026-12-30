const hexPopupTemplate = {
	title: "Risk Score of Selected<br>1K-SQ-MI Hexagon",
	outFields: ["*"],
	content: createHexPopupContent
};

const svgNamespace = "http://www.w3.org/2000/svg";

function createSvgElement(tagName, attributes) {
	const element = document.createElementNS(svgNamespace, tagName);
	Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
	return element;
}

// Same proportions as the map symbol: 18 circles of radius 6, placed 9 from the center
const flowerCircleRadius = 6;
const flowerCircleOffset = 9;

// Opacity scale of the hazard symbols, shared by the map layers and the popup
const hazardLayerOpacity = 0.8;
const scoreOpacityStops = [
	{ value: 0, opacity: 0.01 },
	{ value: 70, opacity: 0.05 },
	{ value: 85, opacity: 0.10 },
	{ value: 100, opacity: 1 }
];

const defaultScoreOpacityStops = scoreOpacityStops.map((stop) => ({ ...stop }));

// Two sliders in Map Settings reshape the scale:
// - lowScorePercent scales the opacity of every stop except the top one; at 0 the low scores disappear
// - boost (-100 to 100) slides the stops along the score axis; above 0 more scores stand out, below 0 fewer
function setScoreOpacityScale(lowScorePercent, boost) {
	const exponent = Math.pow(2, boost / 40);
	defaultScoreOpacityStops.forEach(function (stop, index) {
		const isTop = index === defaultScoreOpacityStops.length - 1;
		scoreOpacityStops[index].value = 100 * Math.pow(stop.value / 100, exponent);
		scoreOpacityStops[index].opacity = isTop ? stop.opacity : stop.opacity * lowScorePercent / 100;
	});
	// Keep an open pop-up in step with the map
	document.querySelectorAll(".hex-petal").forEach(function (petal) {
		petal.setAttribute("fill-opacity", getPetalOpacity(Number(petal.dataset.score)));
	});
}

function getPetalOpacity(score) {
	return (getScoreOpacity(score) * hazardLayerOpacity).toFixed(4);
}

// Read the scale at any score, in a straight line between stops as the map does
function getScoreOpacity(score) {
	const clamped = Math.max(0, Math.min(score, 100));
	const upperIndex = Math.max(1, scoreOpacityStops.findIndex((stop) => clamped <= stop.value));
	const lower = scoreOpacityStops[upperIndex - 1];
	const upper = scoreOpacityStops[upperIndex];
	const share = (clamped - lower.value) / (upper.value - lower.value);
	return lower.opacity + (upper.opacity - lower.opacity) * share;
}

function createFlowerCircle(index, attributes) {
	// Counterclockwise from the right, the same as the symbols on the map and the legend
	const angle = index * 2 * Math.PI / layerNames.length;
	return createSvgElement("circle", {
		cx: (flowerCircleOffset * Math.cos(angle)).toFixed(3),
		cy: (-flowerCircleOffset * Math.sin(angle)).toFixed(3),
		r: flowerCircleRadius,
		...attributes
	});
}

// Popup content: a flower that mirrors the map symbol, and bars ranked from high to low
function createHexPopupContent(event) {
	const attributes = event.graphic.attributes;
	const hazards = layerNames.map((name, index) => ({
		name: name,
		index: index,
		color: colors[colorIndices[index]],
		score: Number(attributes[`score${scoreFields[index]}`]) || 0
	}));
	const ranked = hazards.filter((hazard) => hazard.score > 0).sort((a, b) => b.score - a.score);
	const zeroHazards = hazards.filter((hazard) => hazard.score <= 0);
	const formatScore = (score) => score.toFixed(1);

	const container = document.createElement("div");
	container.className = "hex-chart";

	// Flower
	const overview = document.createElement("div");
	overview.className = "hex-overview";
	const flower = createSvgElement("svg", {
		class: "hex-flower",
		viewBox: "-17 -17 34 34",
		role: "img",
		"aria-label": "Hazard scores drawn like the map symbol: higher scores are more opaque"
	});
	// Soft glow (dark theme) or ink bleed (light theme), similar to the map
	flower.innerHTML = `<filter id="hexFlowerBloom" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
		<feGaussianBlur in="SourceGraphic" stdDeviation="0.8" result="glow" />
		<feComposite in="SourceGraphic" in2="glow" operator="arithmetic" k2="1" k3="0.5" />
	</filter>
	<filter id="hexFlowerInkBleed" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
		<feGaussianBlur in="SourceGraphic" stdDeviation="1" result="halo" />
		<feMerge><feMergeNode in="halo" /><feMergeNode in="SourceGraphic" /></feMerge>
	</filter>`;
	const petals = createSvgElement("g", { class: "hex-flower-petals", filter: "url(#hexFlowerBloom)" });
	// Highest scores go last so that the visible circles are the ones reached by the pointer
	[...ranked].reverse().forEach(function (hazard) {
		petals.appendChild(createFlowerCircle(hazard.index, {
			class: "hex-item hex-petal",
			fill: hazard.color,
			"fill-opacity": getPetalOpacity(hazard.score),
			"data-score": hazard.score,
			"data-index": hazard.index
		}));
	});
	flower.appendChild(petals);
	overview.appendChild(flower);

	// Text beside the flower: the overall score, or the hazard being pointed at
	const summary = document.createElement("div");
	summary.className = "hex-summary";
	const summaryLabel = document.createElement("div");
	summaryLabel.className = "hex-summary-label";
	const summaryScore = document.createElement("div");
	summaryScore.className = "hex-summary-score";
	const summaryName = document.createElement("div");
	summaryName.className = "hex-summary-name";
	summary.append(summaryLabel, summaryScore, summaryName);
	overview.appendChild(summary);
	container.appendChild(overview);

	// score0 in the data is the average of the 18 hazard scores
	function showSummary(hazard) {
		summaryLabel.textContent = hazard ? `Rank ${ranked.indexOf(hazard) + 1} of ${hazards.length}` : "Overall score";
		summaryScore.textContent = formatScore(hazard ? hazard.score : Number(attributes.score0) || 0);
		summaryName.textContent = hazard ? hazard.name : `Average of ${hazards.length} hazards`;
	}
	showSummary();

	// Ranked bars
	const list = document.createElement("ol");
	list.className = "hex-bars";
	ranked.forEach(function (hazard) {
		const row = document.createElement("li");
		row.className = "hex-item hex-bar-row";
		row.dataset.index = hazard.index;

		const name = document.createElement("span");
		name.textContent = hazard.name;
		const track = document.createElement("span");
		track.className = "hex-bar-track";
		const bar = document.createElement("span");
		bar.className = "hex-bar";
		bar.style.width = `${Math.min(hazard.score, 100)}%`;
		bar.style.background = hazard.color;
		// Same scale as the symbol, raised so that the length of low bars can still be read
		bar.style.opacity = 0.25 + 0.75 * getScoreOpacity(hazard.score);
		track.appendChild(bar);
		const score = document.createElement("span");
		score.className = "hex-bar-score";
		score.textContent = formatScore(hazard.score);

		row.append(name, track, score);
		list.appendChild(row);
	});
	container.appendChild(list);

	if (zeroHazards.length > 0) {
		const zeroNote = document.createElement("p");
		zeroNote.className = "hex-zero";
		zeroNote.textContent = `Score 0: ${zeroHazards.map((hazard) => hazard.name).join(", ")}`;
		container.appendChild(zeroNote);
	}

	// Pointing at a petal or a bar highlights both
	function highlight(index) {
		container.classList.toggle("has-active", index !== null);
		container.querySelectorAll(".hex-item").forEach(function (item) {
			item.classList.toggle("is-active", index !== null && Number(item.dataset.index) === index);
		});
		showSummary(index === null ? undefined : hazards[index]);
	}
	// The popup can open under a mouse that is not moving; wait for a real move before highlighting
	let restingPosition = null;
	let hasMoved = false;
	container.addEventListener("pointermove", handlePointer);
	container.addEventListener("pointerover", handlePointer);
	function handlePointer(pointerEvent) {
		const position = `${pointerEvent.clientX},${pointerEvent.clientY}`;
		restingPosition = restingPosition || position;
		hasMoved = hasMoved || pointerEvent.pointerType !== "mouse" || position !== restingPosition;
		if (!hasMoved) {
			return;
		}
		const item = pointerEvent.target.closest(".hex-item");
		highlight(item ? Number(item.dataset.index) : null);
	}
	container.addEventListener("pointerleave", function () {
		highlight(null);
	});

	return container;
}

// Create a collapsible legend section
const legendContainer = document.createElement("div");
legendContainer.id = "legendContainer";
legendContainer.style.maxHeight = "58px";
legendContainer.style.width = "270px";

const legendHeader = document.createElement("div");
legendHeader.id = "legendHeader";

// Add icon to the legend header
const legendIcon = document.createElement("img");
legendIcon.src = "img/icon.png";
legendHeader.appendChild(legendIcon);

legendHeader.innerHTML += "LEGEND (Spectrum)";

// Add toggle button to the legend header
const toggleButton = document.createElement("button");
toggleButton.id = "toggleButton";
toggleButton.className = "mapButton"; // Add mapButton class
toggleButton.innerHTML = "<i class='fas fa-chevron-up'></i>";

legendHeader.appendChild(toggleButton);

legendContainer.appendChild(legendHeader);

const legendContent = document.createElement("div");
legendContent.id = "legendContent";
legendContent.style.display = "none";
const legendImageWrapper = document.createElement("div");
legendImageWrapper.className = "legend-image-wrapper";
const legendImage = document.createElement("img");
legendImage.src = "img/legend.png";
legendImage.alt = "Legend for 18 hazard layers";
const legendHotspotLayer = document.createElement("div");
legendHotspotLayer.className = "legend-hotspot-layer";
legendImageWrapper.appendChild(legendImage);
legendImageWrapper.appendChild(legendHotspotLayer);
legendContent.appendChild(legendImageWrapper);
legendContainer.appendChild(legendContent);

legendHeader.addEventListener("click", function () {
	const infoDialog = document.getElementById("infoDialog");
	if (infoDialog.style.display === "block") {
		infoDialog.style.display = "none";
	}
	if (legendContent.style.display === "none") {
		legendContent.style.display = "block";
		legendContainer.style.maxHeight = "520px";
		legendContainer.style.width = "420px";
		toggleButton.innerHTML = "<i class='fas fa-chevron-down'></i>";
	} else {
		legendContent.style.display = "none";
		legendContainer.style.maxHeight = "58px";
		legendContainer.style.width = "270px";
		toggleButton.innerHTML = "<i class='fas fa-chevron-up'></i>";
	}
});

// Create a collapsible layer panel
const layerPanelContainer = document.createElement("div");
layerPanelContainer.id = "layerPanelContainer";
layerPanelContainer.style.width = "52px";

const collapsedLayerPanelWidth = 52;
const maxExpandedLayerPanelWidth = 360;
let expandedLayerPanelWidth = "360px";

function updateExpandedLayerPanelWidth() {
	const previousWidth = layerPanelContainer.style.width;
	const previousMaxWidth = layerPanelContainer.style.maxWidth;

	layerPanelContainer.style.width = "auto";
	layerPanelContainer.style.maxWidth = `${maxExpandedLayerPanelWidth}px`;

	const measuredWidth = Math.ceil(layerPanelContainer.getBoundingClientRect().width);
	const clampedWidth = Math.min(Math.max(measuredWidth, collapsedLayerPanelWidth), maxExpandedLayerPanelWidth);
	expandedLayerPanelWidth = `${clampedWidth}px`;

	layerPanelContainer.style.width = previousWidth;
	layerPanelContainer.style.maxWidth = previousMaxWidth;
}

function refreshLayerPanelExpandedWidth() {
	updateExpandedLayerPanelWidth();
	if (layerPanelContent.style.display !== "none") {
		layerPanelContainer.style.width = expandedLayerPanelWidth;
		layerPanelContainer.style.height = getExpandedLayerPanelHeight();
	}
}

let isSettingsExpanded = false;

// Vertical space kept free below the layer panel for the settings panel
function getLayerPanelReserve() {
	// 58 = the settings panel's own spacing plus the margins around and between the panels
	const reserve = isSettingsExpanded ? settingsHeader.offsetHeight + settingsBody.scrollHeight + 58 : 120;
	return window.innerWidth <= 640 ? reserve + 64 : reserve; // On phones the settings sit above the legend
}

function getExpandedLayerPanelHeight() {
	// Fit the content, but stay inside the viewport (the list scrolls when there is not enough room).
	const contentHeight = layerPanelHeader.offsetHeight + layerPanelContent.scrollHeight;
	return `${Math.min(window.innerHeight - getLayerPanelReserve(), contentHeight || 500)}px`;
}

function setLayerPanelExpandedState(isExpanded) {
	if (isExpanded) {
		layerPanelContainer.classList.remove("is-collapsed");
		layerPanelHeader.style.flexDirection = "row";
		layerPanelContent.style.display = "block";
		refreshLayerPanelExpandedWidth();
		layerPanelContainer.style.height = getExpandedLayerPanelHeight();
		layerToggleButton.innerHTML = "<i class='fas fa-chevron-left'></i>";
	} else {
		layerPanelContainer.classList.add("is-collapsed");
		layerPanelContainer.style.width = `${collapsedLayerPanelWidth}px`;
		layerPanelContainer.style.height = "103px";
		layerToggleButton.innerHTML = "<i class='fas fa-chevron-right'></i>";
		layerPanelHeader.style.flexDirection = "column";
		layerPanelContent.style.display = "none";
	}
}

const layerPanelHeader = document.createElement("div");
layerPanelHeader.id = "layerPanelHeader";
layerPanelHeader.style.flexDirection = "row"; // Horizontal layout by default

// Add icon to the layer panel header
const layerPanelIcon = document.createElement("i");
layerPanelIcon.className = "fas fa-layer-group";
layerPanelHeader.appendChild(layerPanelIcon);

const layerPanelTitle = document.createElement("span");
layerPanelTitle.id = "layerPanelTitle";
layerPanelTitle.textContent = "LAYER";
layerPanelHeader.appendChild(layerPanelTitle);

// Add toggle button to the layer panel header
const layerToggleButton = document.createElement("button");
layerToggleButton.id = "layerToggleButton";
layerToggleButton.className = "mapButton"; // Add mapButton class
layerToggleButton.innerHTML = "<i class='fas fa-chevron-left'></i>";

layerPanelHeader.appendChild(layerToggleButton);

layerPanelContainer.appendChild(layerPanelHeader);

const layerPanelContent = document.createElement("div");
layerPanelContent.id = "layerPanelContent";
layerPanelContent.style.display = "block"; // Initially visible
layerPanelContainer.style.width = expandedLayerPanelWidth;
layerPanelContainer.style.height = getExpandedLayerPanelHeight();

// Add content to the layer panel
const layerNames = [
	"Heat Wave", "Hurricane", "Tornado", "Strong Wind", "Lightning", "Hail",
	"Ice Storm", "Winter Weather", "Cold Wave", "Avalanche", "Riverine Flooding",
	"Coastal Flooding", "Landslide", "Tsunami", "Earthquake", "Volcanic Activity",
	"Wildfire", "Drought"
];
const layerIndexByName = new Map(layerNames.map((name, index) => [name, index]));
window.layerIndexByName = layerIndexByName;

const legendHotspots = [
	{ layerName: "Hail", xPct: 42.3, yPct: 18.9, wPct: 7.7, hPct: 6.1 },
	{ layerName: "Lightning", xPct: 50, yPct: 18.9, wPct: 15.0, hPct: 6.1 },
	{ layerName: "Strong Wind", xPct: 52.6, yPct: 25.6, wPct: 23.9, hPct: 6.1 },
	{ layerName: "Tornado", xPct: 59.7, yPct: 33.7, wPct: 10.6, hPct: 6.1 },
	{ layerName: "Hurricane", xPct: 63.2, yPct: 41.0, wPct: 8.7, hPct: 6.1 },
	{ layerName: "Heat Wave", xPct: 58.5, yPct: 48.9, wPct: 21.1, hPct: 6.1 },
	{ layerName: "Drought", xPct: 60.5, yPct: 57.3, wPct: 12.7, hPct: 6.1 },
	{ layerName: "Wildfire", xPct: 61.0, yPct: 65.0, wPct: 7.8, hPct: 6.1 },
	{ layerName: "Volcanic Activity", xPct: 60.2, yPct: 72.8, wPct: 14.0, hPct: 6.5 },
	{ layerName: "Earthquake", xPct: 52.0, yPct: 80.3, wPct: 13.6, hPct: 6.3 },
	{ layerName: "Tsunami", xPct: 38.5, yPct: 80.3, wPct: 10.4, hPct: 6.3 },
	{ layerName: "Landslide", xPct: 32.6, yPct: 72.8, wPct: 10.2, hPct: 6.5 },
	{ layerName: "Coastal Flooding", xPct: 21.2, yPct: 65.1, wPct: 18.2, hPct: 6.1 },
	{ layerName: "Riverine Flooding", xPct: 19.9, yPct: 57.3, wPct: 15.5, hPct: 6.1 },
	{ layerName: "Avalanche", xPct: 26.5, yPct: 49.0, wPct: 10.2, hPct: 6.1 },
	{ layerName: "Cold Wave", xPct: 22.0, yPct: 41.1, wPct: 20.0, hPct: 6.1 },
	{ layerName: "Winter Weather", xPct: 16.4, yPct: 33.6, wPct: 28.3, hPct: 6.1 },
	{ layerName: "Ice Storm", xPct: 28.0, yPct: 25.5, wPct: 19.3, hPct: 6.1 }
];

function renderLegendHotspots() {
	legendHotspotLayer.innerHTML = "";
	const heightScale = 0.88;
	const globalYShift = -4.0;
	const verticalCenter = 50;
	const yCompression = 0.88;
	const globalXShift = 0;
	const referenceNames = new Set(["Hail", "Lightning"]);
	const referenceHotspots = legendHotspots.filter((item) => referenceNames.has(item.layerName));

	function getLabelLength(name) {
		return name.replace(/\s+/g, "").length;
	}

	function estimateWidthByReference(name, fallbackWidth) {
		if (referenceHotspots.length < 2) {
			return fallbackWidth;
		}

		const refA = referenceHotspots[0];
		const refB = referenceHotspots[1];
		const lenA = getLabelLength(refA.layerName);
		const lenB = getLabelLength(refB.layerName);
		if (lenA === lenB) {
			return fallbackWidth;
		}

		const slope = (refB.wPct - refA.wPct) / (lenB - lenA);
		const intercept = refA.wPct - slope * lenA;
		const estimated = intercept + slope * getLabelLength(name);

		return Math.max(fallbackWidth * 0.75, Math.min(fallbackWidth * 1.6, estimated));
	}

	legendHotspots.forEach(function (hotspot) {
		const hotspotButton = document.createElement("button");
		hotspotButton.type = "button";
		hotspotButton.className = "legend-hotspot";
		hotspotButton.dataset.layerName = hotspot.layerName;
		hotspotButton.setAttribute("aria-label", `Show only the ${hotspot.layerName} layer, or all layers if it is already shown alone`);
		// Keep middle nearly stable while pulling top down and bottom up.
		const adjustedTop = verticalCenter + (hotspot.yPct + globalYShift - verticalCenter) * yCompression;
		const adjustedHeight = hotspot.hPct * heightScale;
		const shiftedLeft = hotspot.xPct + globalXShift;
		const shiftedCenter = shiftedLeft + hotspot.wPct / 2;
		const adjustedWidth = referenceNames.has(hotspot.layerName)
			? hotspot.wPct
			: estimateWidthByReference(hotspot.layerName, hotspot.wPct);
		const adjustedLeft = shiftedCenter - adjustedWidth / 2;
		hotspotButton.style.left = `${adjustedLeft}%`;
		hotspotButton.style.top = `${adjustedTop}%`;
		hotspotButton.style.width = `${adjustedWidth}%`;
		hotspotButton.style.height = `${adjustedHeight}%`;

		const layerIndex = layerIndexByName.get(hotspot.layerName);
		if (typeof layerIndex !== "number") {
			console.warn(`[legend-hotspot] Unknown layer name "${hotspot.layerName}"`);
			hotspotButton.disabled = true;
		} else {
			hotspotButton.addEventListener("click", function () {
				if (typeof window.toggleLayerVisibilityByName === "function") {
					window.toggleLayerVisibilityByName(hotspot.layerName);
				} else {
					console.warn("[legend-hotspot] toggleLayerVisibilityByName is not ready yet.");
				}
			});
		}

		legendHotspotLayer.appendChild(hotspotButton);
	});
}

renderLegendHotspots();

layerPanelContainer.appendChild(layerPanelContent);

layerPanelHeader.addEventListener("click", function () {
	if (layerPanelContent.style.display === "none") {
		setLayerPanelExpandedState(true);
	} else {
		setLayerPanelExpandedState(false);
	}
});

// Start collapsed on narrow screens so the panel does not cover the search box
if (window.innerWidth <= 640) {
	setLayerPanelExpandedState(false);
}

window.addEventListener("resize", function () {
	if (layerPanelContent.style.display !== "none") {
		refreshLayerPanelExpandedWidth();
		layerPanelContainer.style.setProperty("--layer-panel-reserve", `${getLayerPanelReserve()}px`);
		layerPanelContainer.style.height = getExpandedLayerPanelHeight();
	}
});

// Map settings panel (glow, symbol size, low-score, map label and state border opacity)
const settingsContainer = document.createElement("div");
settingsContainer.id = "settingsContainer";

const settingsHeader = document.createElement("div");
settingsHeader.id = "settingsHeader";
const settingsTitle = document.createElement("span");
settingsTitle.id = "settingsTitle";
settingsTitle.textContent = "MAP SETTINGS";
settingsHeader.appendChild(settingsTitle);

const settingsToggleButton = document.createElement("button");
settingsToggleButton.id = "settingsToggleButton";
settingsToggleButton.className = "mapButton";
settingsHeader.appendChild(settingsToggleButton);

const settingsBody = document.createElement("div");
settingsBody.id = "settingsBody";

// Every setting is one row: name on the left, control on the right
function addSettingRow(group, nameElement, ...controls) {
	const row = document.createElement("div");
	row.className = "setting-row";
	row.append(nameElement, ...controls);
	group.appendChild(row);
}

// A titled block of related settings
function addSettingGroup(title) {
	const group = document.createElement("div");
	group.className = "setting-group";
	group.setAttribute("role", "group");
	if (title) {
		const heading = document.createElement("div");
		heading.className = "setting-group-title";
		heading.textContent = title;
		group.setAttribute("aria-label", title);
		group.appendChild(heading);
	}
	settingsBody.appendChild(group);
	return group;
}

// Slider; map.js connects it to the map
function addSettingSlider(group, id, labelText, min, max, value, formatValue = (number) => `${number}%`) {
	const label = document.createElement("label");
	label.htmlFor = `${id}Slider`;
	label.textContent = labelText;

	const slider = document.createElement("input");
	slider.id = `${id}Slider`;
	slider.type = "range";
	slider.min = min;
	slider.max = max;
	slider.step = 1;
	slider.value = value;

	const valueText = document.createElement("span");
	valueText.id = `${id}Value`;
	valueText.className = "setting-value";
	valueText.textContent = formatValue(value);
	slider.addEventListener("input", function () {
		valueText.textContent = formatValue(Number(slider.value));
	});

	addSettingRow(group, label, slider, valueText);
}

// Switch between two choices; returns the empty switch for its buttons
function addSettingSwitch(group, id, labelText) {
	const label = document.createElement("span");
	label.id = `${id}Label`;
	label.textContent = labelText;

	const switchElement = document.createElement("div");
	switchElement.id = `${id}Switch`;
	switchElement.className = "setting-switch";
	switchElement.setAttribute("role", "group");
	switchElement.setAttribute("aria-labelledby", label.id);

	addSettingRow(group, label, switchElement);
	return switchElement;
}

function formatSignedNumber(number) {
	return number > 0 ? `+${number}` : String(number).replace("-", "\u2212");
}

const symbolSettings = addSettingGroup("Hazard symbols");
addSettingSlider(symbolSettings, "symbolSize", "Size", 50, 200, 100);
addSettingSlider(symbolSettings, "scoreBoost", "Score boost", -100, 100, 0, formatSignedNumber);
addSettingSlider(symbolSettings, "lowScoreOpacity", "Low-score opacity", 0, 300, 100);
addSettingSlider(symbolSettings, "glow", "Glow effect", 0, 120, 80);
const blendSwitch = addSettingSwitch(symbolSettings, "blend", "Blend mode"); // map.js adds the choices of the current theme

const referenceSettings = addSettingGroup("Map reference opacity");
addSettingSlider(referenceSettings, "labelOpacity", "Place labels", 0, 100, 100);
addSettingSlider(referenceSettings, "borderOpacity", "State borders", 0, 100, 10);

const themeSettings = addSettingGroup();
const themeSwitch = addSettingSwitch(themeSettings, "theme", "Theme"); // map.js applies the choice to the map
["dark", "light"].forEach(function (themeName) {
	const option = document.createElement("button");
	option.type = "button";
	option.className = "switch-option";
	option.dataset.theme = themeName;
	option.innerHTML = themeName === "dark"
		? "<i class='fas fa-moon'></i> Dark"
		: "<i class='fas fa-sun'></i> Light";
	option.setAttribute("aria-pressed", String(themeName === "dark"));
	themeSwitch.appendChild(option);
});

function setSettingsExpandedState(isExpanded) {
	isSettingsExpanded = isExpanded;
	settingsContainer.classList.toggle("is-collapsed", !isExpanded);
	settingsToggleButton.innerHTML = isExpanded
		? "<i class='fas fa-chevron-left'></i>"
		: "<i class='fas fa-sliders-h'></i>";
	const actionText = isExpanded ? "Hide map settings" : "Show map settings";
	settingsToggleButton.title = actionText;
	settingsToggleButton.setAttribute("aria-label", actionText);
	settingsToggleButton.setAttribute("aria-expanded", String(isExpanded));

	// The layer panel sits above this one, so leave it less room while the settings are open
	layerPanelContainer.style.setProperty("--layer-panel-reserve", `${getLayerPanelReserve()}px`);
	if (layerPanelContent.style.display !== "none") {
		layerPanelContainer.style.height = getExpandedLayerPanelHeight();
	}
}

settingsHeader.addEventListener("click", function () {
	setSettingsExpandedState(!isSettingsExpanded);
});

settingsContainer.appendChild(settingsHeader);
settingsContainer.appendChild(settingsBody);
setSettingsExpandedState(false); // Hidden until the user opens it

// Define 18 colors in the specified sequence
const colors = [
	"#d82626", "#d84726", "#d86826", "#d88926", "#d8ae26", "#c0d826",
	"#7ed826", "#3cd826", "#26d84e", "#26d890", "#26d8d2", "#269cd8",
	"#265ad8", "#3326d8", "#7626d8", "#b826d8", "#d826b7", "#d82675"
];

// Text colors of the hazard names in legend.png, in the order of layerNames (used by the light theme)
const legendTextColors = [
	"#d86927", "#d84727", "#d72727", "#d72475", "#bf4397", "#964c9c",
	"#6b4d9e", "#444d9f", "#3f60ab", "#279bd6", "#51c2c4", "#54bc87",
	"#58b94c", "#5eba47", "#84c341", "#bed630", "#d8af28", "#d88928"
];

// Define the order of colors and score fields
const colorIndices = [2, 1, 0, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3];
const scoreFields = [7, 8, 14, 13, 11, 6, 9, 18, 3, 1, 12, 2, 10, 15, 5, 16, 17, 4];


