const hexPopupTemplate = {
	title: getHexPopupTitle,
	outFields: ["*"],
	content: createHexPopupContent
};

// The map shows hexagons of three sizes, or the original counties and census tracts, depending on the zoom level.
// IDs look like CONT_AT-41 (large), CONT_T12_-34 (medium), CONT_U25_-68 (small), county_55025 and tract_55025000100.
const mapLevels = {
	large: { size: "1K-SQ-MI", note: "1,000 sq mi hexagons, average of county scores" },
	medium: { size: "250-SQ-MI", note: "250 sq mi hexagons, average of county scores" },
	small: { size: "62.5-SQ-MI", note: "62.5 sq mi hexagons, average of tract scores" },
	county: { note: "Counties. Some overlapping symbols are hidden" },
	tract: { note: "Census tracts. Some overlapping symbols are hidden" }
};
const tractLevels = ["small", "tract"]; // Levels with scores of census tracts instead of counties

function getMapLevel(attributes) {
	const [prefix, code] = attributes.HexID.split("_");
	return prefix in mapLevels ? prefix : ({ T: "medium", U: "small" }[code[0]] || "large");
}

function getHexPopupTitle(event) {
	const attributes = event.graphic.attributes;
	const size = mapLevels[getMapLevel(attributes)].size;
	return size ? `Risk Score of Selected<br>${size} Hexagon` : `Risk Score of<br>${attributes.Name}`;
}

const svgNamespace = "http://www.w3.org/2000/svg";

function createSvgElement(tagName, attributes) {
	const element = document.createElementNS(svgNamespace, tagName);
	Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
	return element;
}

// Same proportions as the map symbol: 18 circles of radius 6, placed 9 from the center
const flowerCircleRadius = 6;
const flowerCircleOffset = 9;
let circleSizeFactor = 1; // Set by the Circle size slider; the ring of circles keeps its width

function getFlowerViewBox() {
	const halfWidth = flowerCircleOffset + flowerCircleRadius * circleSizeFactor + 2; // Room for the glow
	return `${-halfWidth} ${-halfWidth} ${2 * halfWidth} ${2 * halfWidth}`;
}

function setCircleSize(factor) {
	circleSizeFactor = factor;
	// Keep an open pop-up in step with the map
	document.querySelectorAll(".hex-flower").forEach((flower) => flower.setAttribute("viewBox", getFlowerViewBox()));
	document.querySelectorAll(".hex-petal").forEach((petal) => petal.setAttribute("r", flowerCircleRadius * factor));
}

// Glow of the flower in the pop-up; the legend has none. As on the map, every circle glows by itself before the circles
// blend: soft light around it (dark theme) or its color spreading like ink (light theme). The widths and strengths
// below were fitted to pixels of the real symbols on the map.
let flowerGlow = 0.5; // Set by the Glow slider, 0 to 1.2
const glowLights = [ // Blur in the units of the flower, and strength at a glow of 1
	{ blur: 1.5, strength: 0.95 },
	{ blur: 5, strength: 0.45 },
	{ blur: 12, strength: 0.76 }
];
const inkBleedBlur = 1.2; // At a glow of 1

function getFlowerFilters() {
	const region = 'x="-300%" y="-300%" width="700%" height="700%" color-interpolation-filters="sRGB"';
	const lights = glowLights.map(({ blur, strength }, index) =>
		`<feGaussianBlur in="SourceGraphic" stdDeviation="${blur}" result="light${index}" />
		<feComposite class="flower-light" data-strength="${strength}" in="${index ? `sum${index - 1}` : "SourceGraphic"}" in2="light${index}" operator="arithmetic" k2="1" k3="${strength * flowerGlow}" result="sum${index}" />`);
	return `<filter id="hexFlowerBloom" ${region}>${lights.join("")}</filter>
	<filter id="hexFlowerInkBleed" ${region}>
		<feGaussianBlur class="flower-halo" in="SourceGraphic" stdDeviation="${inkBleedBlur * flowerGlow}" result="halo" />
		<feMerge><feMergeNode in="halo" /><feMergeNode in="SourceGraphic" /></feMerge>
	</filter>`;
}

// SnapDOM only sees blend modes and filters that are written on the elements themselves, so write them there
// while the image is made
function setFlowerStylesInline(isInline) {
	document.querySelectorAll(".hex-petal").forEach(function (element) {
		const { mixBlendMode, filter } = getComputedStyle(element);
		element.style.mixBlendMode = isInline ? mixBlendMode : "";
		element.style.filter = isInline ? filter : "";
	});
}

function setFlowerGlow(strength) {
	flowerGlow = strength;
	document.documentElement.classList.toggle("has-no-glow", strength === 0);
	document.querySelectorAll(".flower-light").forEach((light) => light.setAttribute("k3", light.dataset.strength * strength));
	document.querySelectorAll(".flower-halo").forEach((halo) => halo.setAttribute("stdDeviation", inkBleedBlur * strength));
}

// Opacity scale of the hazard symbols, shared by the map layers, the popup and the legend
const hazardLayerOpacity = 0.8; // Applied to each circle after its glow
const defaultScoreOpacityStops = [
	{ value: 0, opacity: 0.01 },
	{ value: 70, opacity: 0.05 },
	{ value: 85, opacity: 0.10 },
	{ value: 100, opacity: 1 }
];
const scoreOpacityStops = defaultScoreOpacityStops.map((stop) => ({ ...stop }));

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
	return getScoreOpacity(score).toFixed(4);
}

// Read the scale at any score, in a straight line between stops as the map does
function getScoreOpacity(score) {
	const stops = scoreOpacityStops;
	const clamped = Math.max(0, Math.min(score, 100));
	const upperIndex = Math.max(1, stops.findIndex((stop) => clamped <= stop.value));
	const lower = stops[upperIndex - 1];
	const upper = stops[upperIndex];
	const share = (clamped - lower.value) / (upper.value - lower.value);
	return lower.opacity + (upper.opacity - lower.opacity) * share;
}

function createFlowerCircle(index, attributes) {
	// Counterclockwise from the right, the same as the symbols on the map and the legend
	const angle = index * 2 * Math.PI / layerNames.length;
	return createSvgElement("circle", {
		cx: (flowerCircleOffset * Math.cos(angle)).toFixed(3),
		cy: (-flowerCircleOffset * Math.sin(angle)).toFixed(3),
		r: flowerCircleRadius * circleSizeFactor,
		opacity: hazardLayerOpacity,
		...attributes
	});
}

// Popup content: a flower that mirrors the map symbol, and bars ranked from high to low
function createHexPopupContent(event) {
	const attributes = event.graphic.attributes;
	const level = getMapLevel(attributes);
	const hazards = layerNames.map((name, index) => ({
		name: name,
		index: index,
		color: colors[colorIndices[index]],
		score: Number(attributes[`score${scoreFields[index]}`]) || 0,
		isRated: attributes[`score${scoreFields[index]}`] !== null
	}));
	const ranked = hazards.filter((hazard) => hazard.score > 0).sort((a, b) => b.score - a.score);
	const zeroHazards = hazards.filter((hazard) => hazard.isRated && hazard.score <= 0);
	const unratedHazards = hazards.filter((hazard) => !hazard.isRated); // Counties and tracts only
	const formatScore = (score) => score.toFixed(1);

	const container = document.createElement("div");
	container.className = "hex-chart";

	// Flower
	const overview = document.createElement("div");
	overview.className = "hex-overview";
	const flower = createSvgElement("svg", {
		class: "hex-flower",
		viewBox: getFlowerViewBox(),
		role: "img",
		"aria-label": "Hazard scores drawn like the map symbol: higher scores are more opaque"
	});
	flower.innerHTML = getFlowerFilters();
	const petals = createSvgElement("g", { class: "hex-flower-petals" });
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

	function addNote(text) {
		const note = document.createElement("p");
		note.className = "hex-zero";
		note.textContent = text;
		container.appendChild(note);
	}
	const listNames = (items) => items.map((hazard) => hazard.name).join(", ");
	if (zeroHazards.length > 0) {
		addNote(`Score 0: ${listNames(zeroHazards)}`);
	}
	if (unratedHazards.length > 0) {
		addNote(`Not rated by FEMA: ${listNames(unratedHazards)}`);
	}
	if (tractLevels.includes(level)) {
		addNote("FEMA ranks census tracts against each other, so these scores cannot be compared with county scores.");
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
const legendHeader = document.createElement("div");
legendHeader.id = "legendHeader";

// Add icon to the legend header
const legendIcon = document.createElement("img");
legendIcon.src = "img/icon.png?v=2";
legendHeader.appendChild(legendIcon);

legendHeader.innerHTML += "LEGEND (Interactive)";

// Add toggle button to the legend header
const toggleButton = document.createElement("button");
toggleButton.id = "toggleButton";
toggleButton.className = "mapButton"; // Add mapButton class
toggleButton.innerHTML = "<i class='fas fa-chevron-up'></i>";

legendHeader.appendChild(toggleButton);

legendContainer.appendChild(legendHeader);

const legendContent = document.createElement("div");
legendContent.id = "legendContent";
const legendWheel = document.createElement("div"); // Filled by renderLegend
legendWheel.id = "legendWheel";
const legendScale = document.createElement("div");
legendScale.id = "legendScale";
legendScale.title = "Opacity of a circle for each score. Higher scores are more opaque";
legendScale.innerHTML = "<span>Score 0</span><span id='legendScaleBar'></span><span>100</span>";
legendContent.append(legendWheel, legendScale);
legendContainer.appendChild(legendContent);

function setLegendExpandedState(isExpanded) {
	legendContent.style.display = isExpanded ? "block" : "none";
	legendContainer.style.maxHeight = isExpanded ? "520px" : "60px";
	legendContainer.style.width = isExpanded ? "440px" : "270px";
	toggleButton.innerHTML = `<i class='fas fa-chevron-${isExpanded ? "down" : "up"}'></i>`;
}

legendHeader.addEventListener("click", function () {
	document.getElementById("infoDialog").style.display = "none";
	const isOpening = legendContent.style.display === "none";
	if (isOpening) {
		closeOtherPanels("legend");
	}
	setLegendExpandedState(isOpening);
});

// The layers and the legend start open, except on phones, where they would cover the map
const isPhone = () => window.innerWidth <= 640;
const isSmallScreen = isPhone();
setLegendExpandedState(!isSmallScreen);

// Phones have room for one open panel at a time
function closeOtherPanels(openPanel) {
	if (!isPhone()) {
		return;
	}
	if (openPanel !== "legend") {
		setLegendExpandedState(false);
	}
	if (openPanel !== "settings") {
		setSettingsExpandedState(false);
	}
	if (openPanel !== "layers") {
		setLayerPanelExpandedState(false);
	}
}

// Create a collapsible layer panel
const layerPanelContainer = document.createElement("div");
layerPanelContainer.id = "layerPanelContainer";
layerPanelContainer.style.width = "52px";

const collapsedLayerPanelWidth = 52;
const minExpandedLayerPanelWidth = 144; // Room for the longest name beside the scrollbar
const maxExpandedLayerPanelWidth = 360;
let expandedLayerPanelWidth = "360px";

function updateExpandedLayerPanelWidth() {
	const previousWidth = layerPanelContainer.style.width;
	const previousMaxWidth = layerPanelContainer.style.maxWidth;

	layerPanelContainer.style.width = "auto";
	layerPanelContainer.style.maxWidth = `${maxExpandedLayerPanelWidth}px`;

	const sidePadding = 12; // Not part of the CSS width
	const measuredWidth = Math.ceil(layerPanelContainer.getBoundingClientRect().width) - sidePadding;
	const clampedWidth = Math.min(Math.max(measuredWidth, minExpandedLayerPanelWidth), maxExpandedLayerPanelWidth);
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
let isSettingsPanelReady = false; // The layer panel is built first

// Vertical space kept free below the layer panel for the settings panel
function getLayerPanelReserve() {
	if (!isSettingsPanelReady) {
		return 120;
	}
	// 96 = the settings panel's own spacing plus the margins around and between the panels
	const reserve = settingsHeader.offsetHeight + unitsSwitch.offsetHeight + (isSettingsExpanded ? settingsBody.scrollHeight : 0) + 96;
	return isPhone() ? reserve + 6 + legendContainer.offsetHeight : reserve; // On phones the settings sit above the legend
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
		layerPanelContainer.style.height = "102px";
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
	"Ice Storm", "Winter Weather", "Cold Wave", "Avalanche", "Inland Flooding",
	"Coastal Flooding", "Landslide", "Tsunami", "Earthquake", "Volcanic Activity",
	"Wildfire", "Drought"
];
const layerIndexByName = new Map(layerNames.map((name, index) => [name, index]));
window.layerIndexByName = layerIndexByName;

// The six categories of the legend, after the EM-DAT disaster classification. Every hazard belongs to one of them,
// and the hazards of a category sit next to each other on the wheel. Position: center of the
// title beside its hazards, measured from the center of the wheel in legend units; the four at the sides mirror each other.
// Colors: the middle hue of the category's hazards, lighter or darker where needed to be readable in the dark or light theme.
const legendCategories = [
	{ name: "Meteorological", layerNames: ["Hail", "Lightning", "Strong Wind"], position: [0, -76], colors: ["#e152c6", "#c823aa"] },
	{ name: "Meteorological (Hot)", layerNames: ["Tornado", "Hurricane", "Heat Wave"], position: [160, -38], colors: ["#df674c", "#c84223"] },
	{ name: "Climatological", layerNames: ["Drought", "Wildfire"], position: [165, 38], colors: ["#d89b26", "#936a1a"] },
	{ name: "Geophysical", layerNames: ["Volcanic Activity", "Earthquake", "Tsunami"], position: [0, 76], colors: ["#7ed826", "#497e16"] },
	{ name: "Hydrological", layerNames: ["Landslide", "Coastal Flooding", "Inland Flooding", "Avalanche"], position: [-168, 38], colors: ["#26d8b1", "#167e67"] },
	{ name: "Meteorological (Cold)", layerNames: ["Cold Wave", "Winter Weather", "Ice Storm"], position: [-160, -38], colors: ["#8780e9", "#3326d8"] }
];

// Text colors of the hazard names, in the order of layerNames (also used by the layer panel in the light theme)
const legendTextColors = [
	"#d86927", "#d84727", "#d72727", "#d72475", "#bf4397", "#964c9c",
	"#6b4d9e", "#444d9f", "#3f60ab", "#279bd6", "#51c2c4", "#54bc87",
	"#58b94c", "#5eba47", "#84c341", "#bed630", "#d8af28", "#d88928"
];

// The legend is drawn 436 by 194 units large and shrinks with its panel
const legendSize = { width: 436, height: 194, centerX: 218, centerY: 97 };
const legendRowOffsets = [0, 14, 28, 42, 55.5]; // Height of the hazard names above and below the center
const legendLabelRadius = 43; // Distance of the hazard names from the center, more for a large wheel
const legendWheelScale = 1.9; // Size of the wheel at the default symbol size
const legendLabels = []; // In the order of layerNames
const legendTitles = []; // In the order of legendCategories
const legendLines = [];
let legendPetals;

function createLegendButton(text, shownLayerNames, description) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "legend-label";
	button.textContent = text;
	button.setAttribute("aria-label", description);
	button.addEventListener("click", () => window.toggleLayerVisibilityByName?.(...shownLayerNames));
	legendWheel.appendChild(button);
	return button;
}

function placeInLegend(element, x, y) {
	element.style.left = `${(100 * x / legendSize.width).toFixed(3)}%`;
	element.style.top = `${(100 * y / legendSize.height).toFixed(3)}%`;
}

function renderLegend() {
	// The same flower as on the map, with a score of 100 for every hazard: same colors, opacity and blend mode,
	// but without the glow, so that the circles stay easy to tell apart
	const drawing = createSvgElement("svg", { viewBox: `0 0 ${legendSize.width} ${legendSize.height}`, "aria-hidden": "true" });
	legendPetals = createSvgElement("g", { id: "legendPetals", class: "hex-flower-petals" });
	layerNames.forEach(function (_, index) {
		const petal = createFlowerCircle(index, { class: "hex-petal", fill: colors[colorIndices[index]], "fill-opacity": getPetalOpacity(100) });
		petal.dataset.score = 100;
		legendPetals.appendChild(petal);
	});
	layerNames.forEach(() => legendLines.push(createSvgElement("line", { class: "legend-line" })));
	drawing.append(...legendLines, legendPetals);
	legendWheel.appendChild(drawing);

	layerNames.forEach(function (name, index) {
		const label = createLegendButton(name, [name], `Show only the ${name} layer, or all layers if it is already shown alone`);
		label.dataset.layerName = name;
		label.style.color = legendTextColors[index];
		legendLabels.push(label);
	});
	legendCategories.forEach(function (category) {
		const hazardList = category.layerNames.join(", ");
		const title = createLegendButton(category.name.replace(" (", "\n("), category.layerNames,
			`${category.name}: show only ${hazardList}, or all layers if they are already shown alone`);
		title.classList.add("legend-category");
		title.title = hazardList;
		title.style.setProperty("--dark-theme-color", category.colors[0]);
		title.style.setProperty("--light-theme-color", category.colors[1]);
		legendTitles.push(title);
	});
}

// A hazard that is off on the map leaves the wheel, and its name fades but can still be clicked.
// A category fades when all of its hazards are off.
function setLegendHazardVisible(index, isVisible) {
	legendPetals.children[index].setAttribute("display", isVisible ? "inline" : "none");
	legendLines[index].setAttribute("opacity", isVisible ? 1 : 0.35);
	legendLabels[index].classList.toggle("is-off", !isVisible);
	legendCategories.forEach(function (category, categoryIndex) {
		const isOff = category.layerNames.every((name) => legendLabels[layerIndexByName.get(name)].classList.contains("is-off"));
		legendTitles[categoryIndex].classList.toggle("is-off", isOff);
	});
}

// Size of the wheel, places of the hazard names, and opacity of each score
function updateLegend(symbolSizeFactor) {
	// The wheel grows more slowly than the symbols on the map, so that the largest one still fits
	const naturalRadius = (flowerCircleOffset + flowerCircleRadius * circleSizeFactor) * legendWheelScale * Math.sqrt(symbolSizeFactor);
	const wheelRadius = naturalRadius <= 30 ? naturalRadius : 30 + (naturalRadius - 30) * 0.3;
	const scale = wheelRadius / (flowerCircleOffset + flowerCircleRadius * circleSizeFactor);
	const labelRadius = Math.max(legendLabelRadius, wheelRadius + 13);
	const rowSpread = labelRadius / legendLabelRadius; // The rows of names move apart to make room for a large wheel
	const { centerX, centerY } = legendSize;
	legendPetals.setAttribute("transform", `translate(${centerX} ${centerY}) scale(${scale.toFixed(3)})`);

	layerNames.forEach(function (name, index) {
		const angle = index * 2 * Math.PI / layerNames.length;
		const sideX = Math.cos(angle) > 0 ? 1 : -1;
		const sideY = Math.sin(angle) > 0.01 ? -1 : 1;
		const row = index <= 9 ? Math.min(index, 9 - index) : Math.min(index - 9, 18 - index);
		const offsetY = legendRowOffsets[row] * rowSpread;
		const offsetX = Math.max(row === 3 ? 21 : 5.5, Math.sqrt(Math.max(0, labelRadius ** 2 - offsetY ** 2)));
		placeInLegend(legendLabels[index], centerX + sideX * offsetX, centerY + sideY * offsetY);
		legendLabels[index].classList.toggle("is-left", sideX < 0);

		// A short line from the edge of the circle to its name: to the side of the name, or for the
		// names at the very top and bottom, to the edge that faces the wheel
		const isEndRow = row === legendRowOffsets.length - 1;
		const line = {
			x1: centerX + (wheelRadius + 1) * Math.cos(angle),
			y1: centerY - (wheelRadius + 1) * Math.sin(angle),
			x2: centerX + sideX * (isEndRow ? offsetX + 3 : offsetX - 3),
			y2: centerY + sideY * (isEndRow ? offsetY - 7.5 : offsetY)
		};
		Object.entries(line).forEach(([end, value]) => legendLines[index].setAttribute(end, value.toFixed(2)));
	});

	// The bar is as strong as a circle on the map with the same score, without the glow
	legendCategories.forEach(function ({ position }, index) {
		placeInLegend(legendTitles[index], centerX + position[0], centerY + position[1] * rowSpread);
	});

	const barStops = scoreOpacityStops.map((stop) =>
		`rgba(var(--scale-ink), ${(stop.opacity * hazardLayerOpacity).toFixed(4)}) ${stop.value.toFixed(2)}%`);
	legendScale.querySelector("#legendScaleBar").style.backgroundImage = `linear-gradient(to right, ${barStops.join(", ")})`;
}

layerPanelContainer.appendChild(layerPanelContent);

layerPanelHeader.addEventListener("click", function () {
	if (layerPanelContent.style.display === "none") {
		closeOtherPanels("layers");
		setLayerPanelExpandedState(true);
	} else {
		setLayerPanelExpandedState(false);
	}
});

if (isSmallScreen) {
	setLayerPanelExpandedState(false);
}

window.addEventListener("resize", function () {
	if (layerPanelContent.style.display !== "none") {
		refreshLayerPanelExpandedWidth();
		layerPanelContainer.style.setProperty("--layer-panel-reserve", `${getLayerPanelReserve()}px`);
		layerPanelContainer.style.height = getExpandedLayerPanelHeight();
	}
});

// Tells which level is on the map; sits below the Hexagon and County/Tract buttons
const levelNote = document.createElement("div");
levelNote.id = "levelNote";
levelNote.setAttribute("role", "status");
function setLevelNote(level) {
	levelNote.textContent = mapLevels[level].note;
}
setLevelNote("large");

// Shown the first time the map changes from hexagons to census tracts by itself, until it is closed; see map.js
const tractNotice = document.createElement("div");
tractNotice.id = "tractNotice";
tractNotice.setAttribute("role", "status");
tractNotice.hidden = true;
const tractNoticeText = document.createElement("span");
tractNoticeText.textContent = "You're now viewing census tracts, the finest detail. Zoom out to return to hexagons.";
const tractNoticeButton = document.createElement("button");
tractNoticeButton.type = "button";
tractNoticeButton.textContent = "Got it";
tractNotice.append(tractNoticeText, tractNoticeButton);

// Small dialog in the middle of the map while data is loading: the color wheel of the legend, turning; see map.js
const loadingDialog = document.createElement("div");
loadingDialog.id = "loadingDialog";
loadingDialog.setAttribute("role", "status");
loadingDialog.hidden = true;
const loadingWheel = document.createElement("img");
loadingWheel.src = "img/icon.png?v=2";
loadingWheel.alt = "";
const loadingText = document.createElement("span");
loadingDialog.append(loadingWheel, loadingText);

// Map settings panel
const settingsContainer = document.createElement("div");
settingsContainer.id = "settingsContainer";

const settingsHeader = document.createElement("div");
settingsHeader.id = "settingsHeader";
const settingsIcon = document.createElement("i");
settingsIcon.className = "fas fa-sliders-h";
settingsHeader.appendChild(settingsIcon);
const settingsTitle = document.createElement("span");
settingsTitle.id = "settingsTitle";
settingsTitle.textContent = "MAP SETTINGS";
settingsHeader.appendChild(settingsTitle);

const settingsResetButton = document.createElement("button");
settingsResetButton.id = "settingsResetButton";
settingsResetButton.type = "button";
settingsResetButton.innerHTML = "<i class='fas fa-undo-alt'></i> Reset";
settingsResetButton.title = "Back to hexagons, with all sliders at their defaults";
settingsResetButton.addEventListener("click", function (event) {
	event.stopPropagation(); // The header itself opens and closes the panel
	unitsSwitch.querySelector("[data-units='hexagon']").click();
	settingsBody.querySelectorAll("input").forEach(function (slider) {
		if (slider.value !== slider.defaultValue) {
			slider.value = slider.defaultValue;
			slider.dispatchEvent(new Event("input"));
		}
	});
});
settingsHeader.appendChild(settingsResetButton);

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
	return row;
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
function addSettingSlider(group, id, labelText, min, max, value, formatValue, explanation) {
	const label = document.createElement("label");
	label.htmlFor = `${id}Slider`;
	label.textContent = labelText;

	const slider = document.createElement("input");
	slider.id = `${id}Slider`;
	slider.type = "range";
	slider.min = min;
	slider.max = max;
	slider.step = 1;
	slider.defaultValue = value;

	const valueText = document.createElement("span");
	valueText.id = `${id}Value`;
	valueText.className = "setting-value";
	valueText.textContent = formatValue(value);
	slider.addEventListener("input", function () {
		valueText.textContent = formatValue(Number(slider.value));
	});

	addSettingRow(group, label, slider, valueText).title = explanation;
}

// Switch between two choices; the first one is on at the start
function createSettingSwitch(id, name, options) {
	const switchElement = document.createElement("div");
	switchElement.id = `${id}Switch`;
	switchElement.className = "setting-switch";
	switchElement.setAttribute("role", "group");
	switchElement.setAttribute("aria-label", name);
	options.forEach(function (option, index) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "switch-option";
		button.dataset[id] = option.value;
		button.innerHTML = option.label;
		button.setAttribute("aria-pressed", String(index === 0));
		switchElement.appendChild(button);
	});
	return switchElement;
}

function formatPercent(number) {
	return `${number}%`;
}

function formatSignedNumber(number) {
	return number > 0 ? `+${number}` : String(number).replace("-", "\u2212");
}

// Order: what is on the map, how the symbols look, what is around them, then the theme
// The last text of each slider explains it when the mouse rests on it.
const createLineIcon = (path) => `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const hexagonIcon = createLineIcon("M8 1.5 13.6 4.75V11.25L8 14.5 2.4 11.25V4.75Z");
const countyIcon = createLineIcon("M1.75 2.5H9L10 5 14.25 4V12L11 14.25 7.5 13 1.75 13.5ZM1.75 8 6.5 7.5 10 5M6.5 7.5 7.5 13"); // Three areas with irregular borders
// The first switch stays on the screen when the panel is closed; map.js applies the choice to the map
const unitsSwitch = createSettingSwitch("units", "View by", [
	{ value: "hexagon", label: `${hexagonIcon} Hexagon` },
	{ value: "original", label: `${countyIcon} County/Tract` }
]);
settingsBody.appendChild(levelNote);

const symbolSettings = addSettingGroup("Symbols");
addSettingSlider(symbolSettings, "symbolSize", "Symbol size", 50, 200, 100, formatPercent,
	"Size of the whole symbol of a place");
addSettingSlider(symbolSettings, "circleSize", "Circle size", 25, 200, 100, formatPercent,
	"Size of the 18 hazard circles within each symbol. At 25% they do not overlap; at 200% they overlap heavily");
addSettingSlider(symbolSettings, "glow", "Glow", 0, 120, 50, formatPercent,
	"Strength of the soft light or color around the symbols");
addSettingSlider(symbolSettings, "scoreBoost", "Highlighted scores", -100, 100, 0, formatSignedNumber,
	"Plus: more scores stand out. Minus: only the highest scores stand out");
addSettingSlider(symbolSettings, "lowScoreOpacity", "Low-score opacity", 0, 300, 100, formatPercent,
	"How visible low scores are. At 0% they disappear");

const referenceSettings = addSettingGroup("Border and label opacity");
addSettingSlider(referenceSettings, "unitBorderOpacity", "Hexagon borders", 0, 100, 20, formatPercent, // Or county and tract borders
	"Borders of the areas that can be clicked");
addSettingSlider(referenceSettings, "borderOpacity", "State borders", 0, 100, 10, formatPercent,
	"Borders between states");
addSettingSlider(referenceSettings, "labelOpacity", "Place names", 0, 100, 100, formatPercent,
	"Names of cities, states and other places");

const themeSettings = addSettingGroup();
const themeLabel = document.createElement("span");
themeLabel.textContent = "Theme";
const themeSwitch = createSettingSwitch("theme", "Theme", [ // map.js applies the choice to the map
	{ value: "dark", label: "<i class='fas fa-moon'></i> Dark" },
	{ value: "light", label: "<i class='fas fa-sun'></i> Light" }
]);
addSettingRow(themeSettings, themeLabel, themeSwitch).classList.add("has-switch");

function setSettingsExpandedState(isExpanded) {
	isSettingsExpanded = isExpanded;
	settingsContainer.classList.toggle("is-collapsed", !isExpanded);
	settingsToggleButton.innerHTML = isExpanded
		? "<i class='fas fa-chevron-down'></i>"
		: "<i class='fas fa-chevron-up'></i>";
	const actionText = isExpanded ? "Hide map settings" : "Show map settings";
	settingsToggleButton.title = actionText;
	settingsToggleButton.setAttribute("aria-label", actionText);
	settingsToggleButton.setAttribute("aria-expanded", String(isExpanded));

	fitLayerPanel();
}

// The layer panel sits above this one, so leave it less room while the settings are open
function fitLayerPanel() {
	layerPanelContainer.style.setProperty("--layer-panel-reserve", `${getLayerPanelReserve()}px`);
	if (layerPanelContent.style.display !== "none") {
		layerPanelContainer.style.height = getExpandedLayerPanelHeight();
	}
}

// The heights change when a panel opens and as fonts and icons arrive
const panelResizeObserver = new ResizeObserver(function () {
	document.documentElement.style.setProperty("--legend-height", `${legendContainer.offsetHeight}px`); // For phones, see style.css
	document.documentElement.style.setProperty("--settings-height", `${settingsContainer.offsetHeight}px`);
	fitLayerPanel();
});
panelResizeObserver.observe(settingsContainer);
panelResizeObserver.observe(legendContainer);

settingsHeader.addEventListener("click", function () {
	if (!isSettingsExpanded) {
		closeOtherPanels("settings");
	}
	setSettingsExpandedState(!isSettingsExpanded);
});

settingsContainer.appendChild(settingsHeader);
settingsContainer.appendChild(unitsSwitch);
settingsContainer.appendChild(settingsBody);
isSettingsPanelReady = true;
setSettingsExpandedState(false);

// Define 18 colors in the specified sequence
const colors = [
	"#d82626", "#d84726", "#d86826", "#d88926", "#d8ae26", "#c0d826",
	"#7ed826", "#3cd826", "#26d84e", "#26d890", "#26d8d2", "#269cd8",
	"#265ad8", "#3326d8", "#7626d8", "#b826d8", "#d826b7", "#d82675"
];

// Define the order of colors and score fields
const colorIndices = [2, 1, 0, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3];
const scoreFields = [7, 8, 14, 13, 11, 6, 9, 18, 3, 1, 12, 2, 10, 15, 5, 16, 17, 4];

renderLegend();

let glowShare = 1; // The smaller symbols of the finer levels glow less, see map.js

// Fit the legend and an open pop-up to the sliders in Map Settings; map.js calls this whenever one of them moves
function updateSymbolStyle() {
	const getValue = (id) => Number(document.getElementById(`${id}Slider`).value);
	setScoreOpacityScale(getValue("lowScoreOpacity"), getValue("scoreBoost"));
	setCircleSize(getValue("circleSize") / 100);
	setFlowerGlow(getValue("glow") / 100 * glowShare);
	updateLegend(getValue("symbolSize") / 100);
}
