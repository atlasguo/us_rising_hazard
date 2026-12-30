// Create zoom in and zoom out buttons
const zoomInButton = document.createElement("button");
zoomInButton.className = "control-button";
zoomInButton.id = "zoomInButton";
const zoomInIcon = document.createElement("i");
zoomInIcon.className = "fas fa-plus";
zoomInIcon.id = "zoomInIcon";
zoomInButton.appendChild(zoomInIcon);

const zoomOutButton = document.createElement("button");
zoomOutButton.className = "control-button";
zoomOutButton.id = "zoomOutButton";
const zoomOutIcon = document.createElement("i");
zoomOutIcon.className = "fas fa-minus";
zoomOutIcon.id = "zoomOutIcon";
zoomOutButton.appendChild(zoomOutIcon);

// Create home button
const homeButton = document.createElement("button");
homeButton.className = "control-button";
homeButton.id = "homeButton";
const homeIcon = document.createElement("i");
homeIcon.className = "fas fa-home";
homeIcon.id = "homeIcon";
homeButton.appendChild(homeIcon);

// Create compass button; map.js turns the arrow with the map
const compassButton = document.createElement("button");
compassButton.className = "control-button";
compassButton.id = "compassButton";
compassButton.innerHTML = `<span id="compassFace"><svg id="compassArrow" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
	<path d="M12 9 16 16H8Z" fill="#e5484d"/>
	<path d="M12 23 16 16H8Z" fill="currentColor" opacity="0.55"/>
	<path d="M9.7 7V1.2L14.3 7V1.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
</svg></span>`;

// Create info button
const infoButton = document.createElement("button");
infoButton.className = "control-button";
infoButton.id = "infoButton";
const infoIcon = document.createElement("i");
infoIcon.className = "fas fa-info-circle";
infoIcon.id = "infoIcon";
infoButton.appendChild(infoIcon);

// Create export button; map.js draws and saves the image
const exportButton = document.createElement("button");
exportButton.className = "control-button";
exportButton.id = "exportButton";
exportButton.innerHTML = "<i class='fas fa-download'></i>";

// Name every button for tooltips and screen readers
[
	[infoButton, "About this map"],
	[homeButton, "Reset view"],
	[zoomInButton, "Zoom in"],
	[zoomOutButton, "Zoom out"],
	[compassButton, "Point north up. To rotate the map, drag with the right mouse button or turn two fingers"],
	[exportButton, "Export as image (PNG)"]
].forEach(function ([button, name]) {
	button.title = name;
	button.setAttribute("aria-label", name);
});

// Two groups below the search box: moving the map, then the page itself
const mapControls = document.createElement("div");
mapControls.id = "mapControls";
[
	["Move the map", zoomInButton, zoomOutButton, homeButton, compassButton],
	["Information and image", infoButton, exportButton]
].forEach(function ([name, ...buttons]) {
	const group = document.createElement("div");
	group.className = "control-group";
	group.setAttribute("role", "group");
	group.setAttribute("aria-label", name);
	group.append(...buttons);
	mapControls.appendChild(group);
});

// Add event listener for info button
infoButton.addEventListener("click", function () {
	const infoDialog = document.getElementById("infoDialog");
	const legendContent = document.getElementById("legendContent");
	const legendContainer = document.getElementById("legendContainer");
	const toggleButton = document.getElementById("toggleButton");

	if (infoDialog.style.display === "block") {
		infoDialog.style.display = "none";
	} else {
		infoDialog.style.display = "block";
		// Collapse the legend
		legendContent.style.display = "none";
		legendContainer.style.maxHeight = "60px";
		legendContainer.style.width = "270px";
		toggleButton.innerHTML = "<i class='fas fa-chevron-up'></i>";
	}
});
