// ====================================================================
// 1. VARIABLE DECLARATIONS (DOM Elements and ArcGIS Imports)
// ====================================================================

// DOM Element References (Sliders & Map Interaction)
const opacityInput = document.getElementById('sliderDiv'); // Opacity range input for historic map
const rangeOutput = document.getElementById('rangeValue'); // Opacity value display
const viewElement = document.querySelector("arcgis-map"); // The main map component
window.SHOC_VIEW = viewElement; 
const dateSlider_l = document.getElementById('dateSlider_l'); // Left handle of the date range slider (min year)
const dateSlider_r = document.getElementById('dateSlider_r'); // Right handle of the date range slider (max year)
const dateMinValue = document.getElementById('dateMinValue'); // Min year display
const dateMaxValue = document.getElementById('dateMaxValue'); // Max year display
const searchBar = document.querySelector("#searchBar"); // Map/points search input field
const searchButton = document.querySelector("#searchButton"); // Map/points search button

// DOM Element References (Sidebar/Results)
const featureNode = document.querySelector("#feature-node"); // The sidebar container
const expandCollapse = document.querySelector("#expandCollapse"); // Button to show/hide the sidebar
const collapseIcon = document.getElementById('collapse-icon'); // Icon for 'collapse' state
const expandIcon = document.getElementById('expand-icon'); // Icon for 'expand' state
const pointsFilterMenu = document.querySelector("#pointsFilter"); // Radio button group for point filtering
const pointsSwitch = document.querySelector("calcite-switch"); // Switch to toggle points layer visibility
const resultsList = document.querySelector("#result-list"); // UL for Map results (maps tab)
const pointsList = document.querySelector("#point-list"); // UL for Point results (places tab)
const pointListElement = document.getElementById("point-list"); // Reference for point list
const personListElement = document.getElementById("people-list"); // Reference for point list
const mapsInfo = document.getElementById('mapsInfo'); // Div to display selected map information
const mapsCounter = document.getElementById("mapsCounter"); // Tab link for Maps count
const pointsCounter = document.getElementById("pointsCounter"); // Tab link for Places count
const pointsInfo = document.getElementById('pointsInfo'); // Div to display selected point information

// ArcGIS Imports & Layer-related Variables
const FeatureLayer = await $arcgis.import("@arcgis/core/layers/FeatureLayer.js");
const TileLayer = await $arcgis.import("@arcgis/core/layers/TileLayer.js");
const webMercatorUtils = await $arcgis.import("@arcgis/core/geometry/support/webMercatorUtils.js");
const Extent = await $arcgis.import("@arcgis/core/geometry/Extent.js");
const GraphicsLayer = await $arcgis.import("@arcgis/core/layers/GraphicsLayer.js");
const defaultOption = document.querySelector("#defaultOption");
const defaultPointOption = document.querySelector("#defaultPointOption");
const SimpleRenderer = await $arcgis.import("@arcgis/core/renderers/SimpleRenderer.js");
let whereClause = defaultOption.value; // Query string for historic map filter
let wherePointClause = defaultPointOption.value; // Query string for points filter (not used consistently)
const zoom = viewElement.zoom; // Initial map zoom level
let highlight; // Placeholder for map feature highlight object
let objectId; // Placeholder for selected feature OBJECTID
let clickedGraphic = null; // Reference to the last clicked graphic on the map
let currentHighlight = null; // Reference to the current highlight graphic
let tileLayer; // Variable to hold the dynamically loaded TileLayer
let pointsLayer;
let placesLayer;
let peopleLayer;
let lastSelectedAddress = null;
let relatedGraphicsLayer;
const reactiveUtils = await $arcgis.import("@arcgis/core/core/reactiveUtils.js");
const FeatureFilter = await $arcgis.import("@arcgis/core/layers/support/FeatureFilter.js");
let currentLoaderHandle = null; // Stores the active watcher
let loadingTimer; // Stores the debounce timer
let timelineFilter = "1=1";
let trackLoadingStatus = () => {}; // Set up once the map is ready
let hiddenPointId = null; // OBJECTID of the red dot hidden while its details are shown
let viewInitialized = false; // Guards against running the map setup twice

// Request counters, so a slow old reply can't overwrite a newer one
let mapListRequest = 0;
let placeSearchRequest = 0;
let peopleSearchRequest = 0;
let timelineRequest = 0;

// The people come from the 1888 city directory, so they are only linked to 1888 buildings
const PEOPLE_YEAR = "1888";

// TEST: with ?spaces at the end of the page address, addresses are drawn as shaded spaces when zoomed in (see spaces.js)
const SHOW_SPACES = new URLSearchParams(window.location.search).has("spaces");
let spaces = null;

async function startSpaces() {
    if (!SHOW_SPACES || spaces) return;
    const { createSpaces } = await import(new URL("spaces.js", document.baseURI).href);
    spaces = await createSpaces({
        view: viewElement.view,
        FeatureLayer,
        reactiveUtils,
        pointsLayer,
        range: () => [Number(dateSlider_l.value), Number(dateSlider_r.value)],
        getRecords: async (year) => {
            const results = await queryWithRetry(() => placesLayer.queryFeatures({
                where: `source_year = '${year}'`,
                outFields: ["orig_no_street_address"],
                returnGeometry: true,
                outSpatialReference: { wkid: 102100 }
            }));
            return results.features.filter(f => f.geometry).map(f => ({
                address: f.attributes.orig_no_street_address, year, x: f.geometry.x, y: f.geometry.y
            }));
        }
    });
}

// Show the structures and people of one space
function selectSpace({ space_name: address, obs_year: year }) {
    applyPointsFilter();
    lastSelectedAddress = null; // A space belongs to one year, so the date slider doesn't change its details
    spaces.highlight(address, year).catch(error => console.error("Could not outline the space:", error));
    queryAndDisplayPlaces(address, String(year));
    if (String(year) === PEOPLE_YEAR) {
        queryAndDisplayPeople(address);
    } else {
        document.getElementById("personInfo").innerHTML = `<h3>People at ${address}</h3><p>The people come from the ${PEOPLE_YEAR} city directory, so none are linked to this ${year} space.</p>`;
        document.getElementById("peopleCounter").innerHTML = "People";
    }
    featureNode.style.display = "block";
    collapseIcon.style.display = "block";
    expandIcon.style.display = "none";
    $('#pointsCounter').tab('show');
}

// Spaces can overlap. If a click lands on more than one, list them and let the user pick.
function chooseSpace(found) {
    if (found.length === 1) return selectSpace(found[0]);
    spaces.clear();
    placesLayer.definitionExpression = "1=0";
    lastSelectedAddress = null;
    pointsInfo.innerHTML = "<h3>Spaces here</h3><p>These spaces overlap. Choose one:</p>";
    const list = document.createElement("ul");
    list.className = "list-group";
    for (const space of found) {
        const item = document.createElement("li");
        item.className = "list-group-item";
        item.style.cursor = "pointer";
        item.textContent = `${space.space_name} (${space.obs_year}), ${space.place_count} structure${space.place_count === 1 ? "" : "s"}`;
        item.addEventListener("click", () => selectSpace(space));
        list.appendChild(item);
    }
    pointsInfo.appendChild(list);
    featureNode.style.display = "block";
    collapseIcon.style.display = "block";
    expandIcon.style.display = "none";
    $('#pointsCounter').tab('show');
}

const SERVICE_MESSAGE = "This information is temporarily unavailable. Please try again in a few minutes.";

// Escape apostrophes so text such as O'Neill is safe inside a SQL string
const sqlText = (text) => String(text ?? '').replace(/'/g, "''");

// Run a query, trying again if the server fails. After a quiet spell some of the server's connections
// are dead, and a request that lands on one takes about 17 seconds to fail. So if there is no reply
// after a few seconds, ask once more and use whichever answer comes first. There are never more than
// two requests waiting for one query, because more than that fills the server's queue and slows everything.
// stillWanted stops the repeats when a newer search has replaced this one.
// Bad requests and permission errors are not retried.
function queryWithRetry(runQuery, { attempts = 6, patience = 5000, pause = 1000, stillWanted = () => true } = {}) {
    return new Promise((resolve, reject) => {
        let started = 0, running = 0, finished = false, timer = null;
        const finish = (settle, value) => {
            finished = true;
            clearTimeout(timer);
            settle(value);
        };
        const start = async () => {
            if (finished || running >= 2 || started >= attempts || (started > 0 && !stillWanted())) return;
            started++;
            running++;
            clearTimeout(timer);
            timer = setTimeout(start, patience); // No reply yet: ask once more
            try {
                const result = await runQuery();
                if (!finished) finish(resolve, result);
            } catch (error) {
                running--;
                if (finished) return;
                const status = error?.details?.httpStatus;
                const permanent = error?.name === "AbortError" || [400, 401, 403, 498, 499].includes(status);
                if (permanent || (running === 0 && (started >= attempts || !stillWanted()))) {
                    finish(reject, error);
                } else {
                    clearTimeout(timer);
                    timer = setTimeout(start, pause);
                }
            }
        };
        start();
    });
}

// Resolve to null if an optional lookup fails or takes too long
function optionalLookup(promise, ms = 5000) {
    return Promise.race([
        promise.catch(() => null),
        new Promise(resolve => setTimeout(() => resolve(null), ms))
    ]);
}

// Convert a point to [longitude, latitude], or null if the record has no location
function toLngLat(geometry) {
    if (!geometry || !Number.isFinite(geometry.x) || !Number.isFinite(geometry.y)) return null;
    return webMercatorUtils.xyToLngLat(geometry.x, geometry.y);
}

// Number of people at an address, or null if unknown. Remembered so each address is only asked once.
const peopleCounts = new Map();
async function peopleCountAt(address) {
    if (!address) return 0;
    if (peopleCounts.has(address)) return peopleCounts.get(address);
    const query = peopleLayer.createQuery();
    query.where = `UPPER(USER_street_number_name) = '${sqlText(address).toUpperCase()}'`;
    const count = await optionalLookup(peopleLayer.queryFeatureCount(query));
    if (count !== null) peopleCounts.set(address, count);
    return count;
}

// Whether there is a building record from the directory's year at an address (null if unknown)
async function hasBuildingInPeopleYear(address) {
    const count = await optionalLookup(placesLayer.queryFeatureCount({
        where: `UPPER(orig_no_street_address) = '${sqlText(address).toUpperCase()}' AND source_year = '${PEOPLE_YEAR}'`
    }));
    return count === null ? null : count > 0;
}

// Addresses are compared without regard to capitals or extra spaces
const normalizeAddress = (text) => String(text ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

// The list of red dots (OBJECTID, address and location), fetched once and reused, so that opening a dot
// doesn't need another trip to the server.
// Dots are linked to place records by address, because place_ID in places_index
// does not match place_ID in places.
let pointsIndexRequest = null;
function getPointsIndex() {
    if (!pointsIndexRequest) {
        pointsIndexRequest = queryWithRetry(() => pointsLayer.queryFeatures({
            where: "1=1",
            outFields: ["OBJECTID", "orig_no_street_address"],
            returnGeometry: true
        })).then(results => results.features);
        pointsIndexRequest.catch(() => { pointsIndexRequest = null; }); // Allow another try later
    }
    return pointsIndexRequest;
}

// Red dots whose address appears in a set of place records
async function findDotsForPlaces(placeFeatures) {
    const addresses = new Set(placeFeatures.map(f => normalizeAddress(f.attributes.orig_no_street_address)));
    addresses.delete('');
    return (await getPointsIndex()).filter(f => addresses.has(normalizeAddress(f.attributes.orig_no_street_address)));
}

// Filter the red dots in the browser, so the server isn't sent a huge list of IDs
function applyPointsFilter(excludeId = null) {
    hiddenPointId = excludeId;
    const parts = [];
    if (timelineFilter !== "1=1") parts.push(timelineFilter);
    if (hiddenPointId !== null) parts.push(`OBJECTID <> ${hiddenPointId}`);
    const where = parts.join(" AND ");
    viewElement.view.whenLayerView(pointsLayer).then(layerView => {
        layerView.filter = where ? new FeatureFilter({ where }) : null;
    }).catch(error => console.error("Could not filter points:", error));
}

// Helper function to handle map centering, highlighting, and fetching related details
function handlePointSelection(objectId) {
    
    // Clear previous highlight
    if (currentHighlight) {
        currentHighlight.remove();
    }

    // Find the dot in the list that's already loaded
    getPointsIndex().then(dots => {
        const selectedFeature = dots.find(f => Number(f.attributes.OBJECTID) === Number(objectId));
        if (selectedFeature) {
            const attributes = selectedFeature.attributes;
        	const addressFromIndex = attributes.orig_no_street_address;
            
            //  Save state globally (used by updateSliders for refreshing details)
            lastSelectedAddress = addressFromIndex;

            // Center map and highlight point
            viewElement.view.goTo(selectedFeature.geometry);
            //viewElement.view.whenLayerView(pointsLayer).then(layerView => {
                //currentHighlight = layerView.highlight(graphicToHighlight); 
            //});

            spaces?.highlight(addressFromIndex).catch(error => console.error("Could not outline the space:", error));

            //  Query the detailed placesLayer and update the sidebar
            queryAndDisplayPlaces(addressFromIndex);

            //  Update UI state (show sidebar/switch tab)
            featureNode.style.display = "block";
            if (window.innerWidth < 850) {
                featureNode.style.width= "80vw";
                featureNode.style.zindex="1001";
            } else {
                featureNode.style.width="25vw";
                viewElement.style.width="75vw";
            }
            collapseIcon.style.display = "block";
            expandIcon.style.display = "none";
            $('#pointsCounter').tab('show');
            
            
        } else {
            document.getElementById('pointsInfo').innerHTML = "Error: Point data not found.";
        }
    }).catch(error => {
        console.error("Error highlighting or populating feature:", error);
        document.getElementById('pointsInfo').innerHTML = SERVICE_MESSAGE;
    });
}

//See if any variable is null
function createStringIfNotNull(...variables) {
    const dataPart = variables[1]; 
    if (dataPart === null || dataPart === undefined) {
        return null;
    }
    if (String(dataPart).trim() === '') {
        return null;
    }
    return variables.join('');
}

// Globally define the function to query the placesLayer for related features
// onlyYear limits the records to one year, whatever the date slider says
function queryAndDisplayPlaces(originalAddress, onlyYear = null) {
    if (!originalAddress) {
        document.getElementById('pointsInfo').innerHTML = `<h3>[Address Unknown]</h3><p>Could not retrieve details.</p>`;
        return;
    }

    const minYear = document.getElementById('dateSlider_l').value;
    const maxYear = document.getElementById('dateSlider_r').value;

    // 1. Update the filter to show ONLY the points related to this address and year range
    const finalWhereClause = `UPPER(orig_no_street_address) = '${sqlText(originalAddress).toUpperCase()}' AND ${onlyYear
        ? `source_year = '${onlyYear}'`
        : `CAST(source_year AS INTEGER) >= ${minYear} AND CAST(source_year AS INTEGER) <= ${maxYear}`}`;
    
    // This line replaces .removeAll() and .add()
    placesLayer.definitionExpression = finalWhereClause;
    placesLayer.visible = true;

    // 2. Query for the attributes to fill the sidebar
    const query = placesLayer.createQuery();
    query.where = finalWhereClause;
    query.outFields = ["*"];
    query.returnGeometry = true;

    document.getElementById('pointsInfo').innerHTML = `<h3>${originalAddress}</h3><p>Loading records...</p>`;

    queryWithRetry(() => placesLayer.queryFeatures(query)).then(async (results) => {
    	
        const features = results.features;
        let contentHTML = `<h3>Structures at ${originalAddress}${onlyYear ? ` (${onlyYear})` : ""}</h3>`;

        if (features.length > 0) {
            for (const feature of features) {
                const attributes = feature.attributes;
                const y = feature.geometry.y;
                	const x = feature.geometry.x;
                	const [long, lat] = webMercatorUtils.xyToLngLat(x, y);
                    
                    // Helper function usage for clean display
                    const concatAddress = [attributes.orig_address_no, attributes.orig_address_street]
    				.filter(part => part) 
   					.join(" ");
   					// Create an escaped version of the address for the function call
					const escapedAddrForPeople = (attributes.orig_no_street_address ?? "").replace(/'/g, "\\'");
   					const currConcatAddress = [attributes.curr_address_no, attributes.curr_address_street]
    				.filter(part => part) 
   					.join(" ");
               		//const contentTitle = createStringIfNotNull(`<h4>`, attributes.orig_address_no, ` `, attributes.orig_address_street,`</h4>`);
               		const targetId = `placeDetail_${attributes.place_ID}_${attributes.OBJECTID}`;
               		
                // Only buildings from the directory's year are linked to people
                const checkCount = String(attributes.source_year) === PEOPLE_YEAR
                    ? await peopleCountAt(attributes.orig_no_street_address)
                    : 0;
                
const contentTitle = `
    <a style="padding-left:0px;" 
       onclick="highlightPointByCoords(${long}, ${lat})" 
       class="dropdown-toggle btn d-flex justify-content-between align-items-center" 
       role="button" 
       data-toggle="collapse" 
       data-target="#${targetId}" 
       aria-expanded="false">
        <h4>${attributes.function_prime ?? "use not recorded"} (${attributes.source_year})</h4>
    </a>
`;
const startOfCollapse = `<div class="collapse" id="${targetId}" data-parent="#pointsInfo">`;
					const endOfCollapse = `</div>`;
        			const sourceData = [
    					attributes.source_year ?? '', 
    					attributes.place_source ?? ''
					].filter(s => s).join(' ');
					const sourcePlat = sourceData ? `<b>Source:</b> ${sourceData}<br>` : null;
        			const origAdd = createStringIfNotNull(`<b>Original Address:</b> `, concatAddress,`<br>`);
        			const altTitle = `<h4>${attributes.place_descript}</h4>`;
        			const muni = createStringIfNotNull(`<b>Original Municipality:</b> `,attributes.orig_city,`<br>`);
        			const primMat = createStringIfNotNull(`<b>Primary Material:</b> `,attributes.prime_material,`<br>`);
        			const secMat = createStringIfNotNull(`<b>Additional Material(s):</b> `,attributes.add_material,`<br>`);
        			const primFunc = createStringIfNotNull(`<b>Primary Function:</b> `,attributes.function_prime,`<br>`);
        			const secFunc = createStringIfNotNull(`<b>Secondary Function:</b> `,attributes.function_second,`<br>`);
        			const placeDesc = createStringIfNotNull(`<b>Place Description:</b> `,attributes.place_descript,`<br>`);
        			const max_stories = createStringIfNotNull(`<b>Max Number of Stories:</b> `,attributes.max_stories,`<br>`);
        			const currAdd = createStringIfNotNull(`<b>Current Address:</b> `, currConcatAddress,`<br>`);
        			const currMuni = createStringIfNotNull(`<b>Current Municipality:</b> `,attributes.curr_city,`<br>`);
        			const mapURL = attributes.map_url;
        			const peopleLink = (checkCount === null || checkCount > 0) ? `<br><a href="javascript:void(0)" onclick="linkToPeopleFromAddress('${escapedAddrForPeople}')">View People at this Address</a>` : "";

                    contentHTML += `
                        <div class="pointsResultList" style="border-top: 1px solid #ccc; padding-top: 10px; margin-top: 10px;">
                            ${contentTitle}
        					${startOfCollapse}
                    		${sourcePlat ?? ``}
                			${origAdd ?? ``}
                    		${primMat ?? ``}
                    		${secMat ?? ``}
                    		${primFunc ?? ``}
                    		${secFunc ?? ``}
                    		${placeDesc ?? ``}
                    		${max_stories ?? ``}
                    		${currAdd ?? ``}
                    		<a href="javascript:void(0)" onclick="window.SHOC_VIEW.view.goTo({center: [${long}, ${lat}], zoom: 19}); highlightPointByCoords(${long}, ${lat}); return false;">Zoom to Point</a><br>
                    		<a href="#" value="${mapURL}"">View Source Map</a>
							${peopleLink ?? ``}
                    		${endOfCollapse}
                        </div>
                    `;
                };
            } else {
                contentHTML += "<p>No matching records found.</p>";
            }

            // 3. Populate the pointsInfo div
            document.getElementById('pointsInfo').innerHTML = contentHTML;
        })
        .catch(error => {
            console.error("Error querying placesLayer:", error);
            document.getElementById('pointsInfo').innerHTML = `<h3>${originalAddress}</h3><p>${SERVICE_MESSAGE}</p>`;
        });
}
// ---- People from the 1888 directory ----
// The directory is in the public domain, and each entry links to its own page in Google Books
const DIRECTORY = {
    name: "1888 Charleston City Directory",
    page: (number) => `https://books.google.com/books?id=Vu8CAAAAYAAJ&pg=PA${number}`
};

// Show text from the data as text, even if it contains characters such as & or <
const safeText = (text) => String(text ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// One labelled line, or nothing if there is no value
const detailLine = (label, value) => String(value ?? '').trim() ? `<b>${label}:</b> ${safeText(value)}<br>` : '';

// Firms, churches and schools have an entry of their own, and it is not a person's
const isBusiness = (attr) => attr.record_type === "business";

function directoryName(attr) {
    if (isBusiness(attr)) return attr.USER_business_name_employer || attr.USER_Name_as_given || "Unknown";
    const parts = [attr.USER_Salutation, attr.USER_Given_Name, attr.USER_Surname];
    return parts.filter(p => p && String(p).trim() !== '').join(" ") || attr.USER_Name_as_given || "Unknown";
}

// Everything the directory says in this entry, and where it says it
function directoryDetails(attr) {
    const business = isBusiness(attr);
    const status = { r: "resides", bds: "boards", rooms: "rooms" }[attr.USER_resident_boards];
    const page = parseInt(attr.USER_F_page_no__, 10);
    const ownEntry = /^cd1888_\d{6}$/.test(attr.business_entry_ID ?? '')
        ? `<a href="javascript:void(0)" onclick="openDirectoryEntry('${attr.business_entry_ID}')">View this business</a><br>` : '';
    const marked = !attr.USER_POC ? ''
        : business ? `<b>Marked in the directory as:</b> colored<br>` : `<b>Person of Color:</b> True<br>`;
    return [
        detailLine("Occupation", attr.USER_cccupation_title),
        detailLine("Type of Business", attr.industry),
        business ? '' : detailLine("Business or Employer", attr.USER_business_name_employer),
        detailLine("Department", attr.department),
        business ? '' : ownEntry,
        detailLine(business ? "Address" : "Business Address", attr.USER_Office_Business_Address),
        detailLine("Owners", attr.owners),
        detailLine("Officers", attr.officers),
        detailLine("Residence", attr.USER_Residence_cityDirect),
        detailLine("Other Description", attr.USER_Other_desription),
        status && !business ? `<b>Boards or Resides:</b> ${status}<br>` : '',
        marked,
        detailLine("Note", attr.entry_note),
        `<b>Source:</b> ` + (page > 0
            ? `<a href="${DIRECTORY.page(page)}" target="_blank" rel="noopener">${DIRECTORY.name}, p. ${page}</a>`
            : DIRECTORY.name) + `<br>`
    ].join('');
}

// Open the directory entry of a business from the entry of someone who works there
window.openDirectoryEntry = async function(entryId) {
    const info = document.getElementById('personInfo');
    try {
        const results = await queryWithRetry(() => peopleLayer.queryFeatures({
            where: `USER_cd_1888_ID = '${sqlText(entryId)}'`, outFields: ["*"], returnGeometry: true
        }));
        if (results.features.length) openPeoplePanel(results.features[0]);
        else info.insertAdjacentHTML('beforeend', `<p>That entry could not be found.</p>`);
    } catch (error) {
        console.error("Error opening the directory entry:", error);
        info.insertAdjacentHTML('beforeend', `<p>${SERVICE_MESSAGE}</p>`);
    }
};

let peopleCount = 0;
async function queryAndDisplayPeople(streetAddress) {
    if (!streetAddress) return;

    // Sanitize address for SQL
    const sanitizedAddress = streetAddress.replace(/'/g, "''");
    const where = `UPPER(USER_street_number_name) = '${sanitizedAddress.toUpperCase()}'`;

    const query = peopleLayer.createQuery();
    query.where = where;
    query.outFields = ["*"];
    query.returnGeometry = true;
    query.outSpatialReference = { wkid: 102100 };

    document.getElementById('personInfo').innerHTML = `<p>Loading people at ${streetAddress}...</p>`;

    if (await hasBuildingInPeopleYear(streetAddress) === false) {
        document.getElementById('personInfo').innerHTML = `<h3>People at ${streetAddress}</h3><p>There is no ${PEOPLE_YEAR} building record at this address, so no people are linked to it.</p>`;
        document.getElementById("peopleCounter").innerHTML = "People";
        return;
    }
    
    queryWithRetry(() => peopleLayer.queryFeatures(query)).then(async (results) => {
        const features = results.features;
        let contentHTML = `<h3>People at ${streetAddress}</h3>`;

        // Many people have no location of their own, so use the address's location if there is one
        let fallbackCoords = null;
        if (features.some(f => !toLngLat(f.geometry))) {
            const addrQuery = pointsLayer.createQuery();
            addrQuery.where = `orig_no_street_address = '${sanitizedAddress}'`;
            addrQuery.returnGeometry = true;
            const addrResults = await optionalLookup(pointsLayer.queryFeatures(addrQuery));
            fallbackCoords = toLngLat(addrResults?.features[0]?.geometry);
        }

        if (features.length > 0) {
        	for (const feature of features) {
                const attr = feature.attributes;
                const coords = toLngLat(feature.geometry) ?? fallbackCoords;
                	
                const targetId = `personDetail_${attr.ObjectID}`;
                	
				const escapedLinkAddr = streetAddress.replace(/'/g, "\\'");
                const concatName = safeText(directoryName(attr));

                const contentTitle = `
    <a style="padding-left:0px;" 
       onclick="${coords ? `highlightPointByCoords(${coords[0]}, ${coords[1]})` : ''}" 
       class="dropdown-toggle btn d-flex justify-content-between align-items-center" 
       role="button" 
       data-toggle="collapse" 
       data-target="#${targetId}" 
       aria-expanded="false">
        <h4>${concatName}</h4>
    </a>
`;

const startOfCollapse = `<div class="collapse" id="${targetId}" data-parent="#personInfo">`;
					const endOfCollapse = `</div>`;
                contentHTML += `
				<div class="pointsResultList" style="border-top: 1px solid #ccc; padding-top: 10px; margin-top: 10px;">
                            ${contentTitle}
        					${startOfCollapse}
                ${directoryDetails(attr)}
                ${coords ? `<a href="javascript:void(0)" onclick="window.SHOC_VIEW.view.goTo({center: [${coords[0]}, ${coords[1]}], zoom: 19}); highlightPointByCoords(${coords[0]}, ${coords[1]}); return false;">${isBusiness(attr) ? "Zoom to Business" : "Zoom to Person"}</a><br>` : ''}
                <a href="javascript:void(0)" onclick="linkToPlaceFromAddress('${escapedLinkAddr}')">View Place Info</a>
                ${endOfCollapse}</div>
                    `;
                };
            } else {
                contentHTML += "<p>No matching records found.</p>";
            }
        document.getElementById('personInfo').innerHTML = contentHTML;
        // Update the tab counter
        document.getElementById("peopleCounter").innerHTML = `People (${features.length})`;
    })
        .catch(error => {
        console.error("Error querying peopleLayer:", error);
        document.getElementById('personInfo').innerHTML = `<h3>People at ${streetAddress}</h3><p>${SERVICE_MESSAGE}</p>`;
        });
}
// Function to highlight a visible point by coordinates (used by Zoom link)
window.highlightPointByCoords = function(long, lat) {
    // 1. Clear any existing highlight
    if (currentHighlight) {
        currentHighlight.remove();
        currentHighlight = null;
    }
    
    // Query the placesLayer using a small distance buffer (units are map meters)
    const query = placesLayer.createQuery();
    query.geometry = { type: "point", longitude: long, latitude: lat };
    query.distance = 3; 
    query.units = "meters";
    query.returnGeometry = true;

    placesLayer.queryFeatures(query).then(results => {
        if (results.features.length > 0) {
            const graphicToHighlight = results.features[0];
            viewElement.view.whenLayerView(placesLayer).then(layerView => {
                currentHighlight = layerView.highlight(graphicToHighlight);
                
                // Automatically remove the highlight after 3 seconds
               setTimeout(() => {
                    if (currentHighlight) currentHighlight.remove();
                }, 5000);
            });
        }
    }).catch(error => {
        console.error("Highlight query failed:", error);
    });
};

// Globally define the Zoom to Tile Layer Extent function
window.zoomToTileLayerExtent = function () {
    if (!tileLayer) {
        console.warn("Cannot zoom: No historic map layer is currently loaded.");
        return;
    }

    // Use tileLayer.when() to ensure the layer is loaded before accessing its extent.
    // Use the layer's fullExtent property, NOT the unsupported queryExtent() method.
    tileLayer.when(function() {
        
        // Ensure the fullExtent property exists (it's a Promise that resolves to the Extent object)
        if (tileLayer.fullExtent) {
            
            // Go to the extent using the globally accessible view
            window.SHOC_VIEW.view.goTo(tileLayer.fullExtent).catch((error) => {
                console.error("Error zooming to full extent:", error);
            });
        } else {
            console.error("Error: The tile layer does not report a valid full extent.");
        }
    }).catch(function(error) {
        console.error("Error loading tile layer for zoom:", error);
    });
};


// === Points Layer Renderer Definition ===
    
// Define size visual variable for points (makes them smaller when zoomed out)
const sizeVV = {
    type: "size",
    valueExpression: "$view.scale",
    stops: [
        { size: 12, value: 70 },
        { size: 9, value: 564 },
        { size: 4, value: 4513 },
        { size: 2, value: 36111 },
        { size: 1, value: 144447},
        { size: 1, value: 4622324},
    ],
};
    
// Simple point renderer with visual size variable
const points = {
    type: "simple",
    visualVariables: [sizeVV],
    symbol: {
        type: "simple-marker",
        style: "circle",
        color: "#660000",
        size: 7.0,
        angle: 0.0,
        xoffset: 0,
        yoffset: 0,
        outline: {
            color: "#efbb3c",
            width: 0.5
        }
    }
};

    
// ====================================================================
// 2. ARCGIS VIEW READY HANDLER
// (Initialization and Event Listeners that require a loaded view)
// ====================================================================

const initializeView = () => {
    if (viewInitialized || !viewElement.ready) return;
    viewInitialized = true;
    // === Debounce Function and Map Extent Watcher ===
 const loaderContainer = document.getElementById("loader-container");
    
    // Start with the loader visible
    loaderContainer.style.display = "block";


    // Function to show/hide loader based on layer status
trackLoadingStatus = (layer) => {
    const loaderContainer = document.getElementById("loader-container");
    if (!layer || !loaderContainer) return;

    if (currentLoaderHandle) {
        currentLoaderHandle.remove();
    }

    viewElement.view.whenLayerView(layer).then((layerView) => {
        currentLoaderHandle = reactiveUtils.watch(
            () => layerView.updating || viewElement.view.updating, // Watch both layer and view
            (updating) => {
                clearTimeout(loadingTimer);
                if (updating) {
                    loadingTimer = setTimeout(() => {
                        loaderContainer.style.display = "block";
                    }, 300);
                    
                    // SAFETY NET: Force hide after 5 seconds if something hangs
                    setTimeout(() => { loaderContainer.style.display = "none"; }, 5000);
                } else {
                    loaderContainer.style.display = "none";
                }
            },
            { initial: true }
        );
    }).catch((error) => {
        console.error("Layer could not be displayed:", error);
        loaderContainer.style.display = "none";
    });
};

// Watch map extent changes (pan/zoom) to update the map list dynamically
reactiveUtils.watch(
  () => viewElement.view.extent, 
  (extent) => {
    debounceQuery(extent);
  }, 
);

    // A simple debounce function to limit how often a query is called during pan/zoom
    let timeout;
    let searchPending = false;
    function debounceQuery(extent, searchChanged = false) {
        searchPending = searchPending || searchChanged;
        clearTimeout(timeout);
        timeout = setTimeout(() => {
            queryCount(extent); // Queries historic maps in the current extent
            // Places and people don't depend on the extent, so only re-query them when the search changes
            if (searchPending) {
                searchPending = false;
                queryPoints(searchBar.value.trim());
                queryPeople(searchBar.value.trim());
            }
        }, 500); // Wait 500ms after the user stops panning, zooming or typing
    }
    
    // === Points Layer Initialization ===
    
    // Initialize the FeatureLayer for the places_index points
    pointsLayer = new FeatureLayer({
    	url: "https://lyre.cofc.edu/server/rest/services/shoc/places_index/FeatureServer/0",
    	outFields: ["*"],
    	gdbVersion: null,
        //url: "https://lyre.cofc.edu/server/rest/services/shoc/places/FeatureServer/0",
        //outFields: ["orig_address_no", "orig_address_street", "orig_city", "prime_material", "add_material", "function_prime", "place_descript", "place_source", "source_year", "OBJECTID", "max_stories","function_second", "curr_address_no","curr_address_street","curr_city", "bldg_ID","map_url","place_ID"],
        renderer: points,
    });
    
    // Initialize the FeatureLayer for the places results
   placesLayer = new FeatureLayer({
    url: "https://lyre.cofc.edu/server/rest/services/shoc/places/FeatureServer/0",
    outFields: ["*"],
    definitionExpression: "1=0",
    renderer: {
        type: "simple",
        visualVariables: [sizeVV],
        symbol: {
            type: "simple-marker",
            style: "circle",
            color: "#efbb3c", 
            size: "12px",     
            outline: {
                color: "#792530", 
                width: 1
            }
        }
    }
});

	peopleLayer = new FeatureLayer({
    url: "https://lyre.cofc.edu/server/rest/services/shoc/DBO_people_cd1888/FeatureServer/64",
    outFields: ["*"],
    visible: false,
    renderer: {
        type: "simple",
        visualVariables: [sizeVV],
        symbol: {
            type: "simple-marker",
            style: "circle",
            color: "#007bff", // Blue for people
            size: "12px",
            outline: { color: "#ffffff", width: 1 }
        }
    }
});
    
    // Draw the dots from the list that is fetched once, so that zooming and panning don't ask the server
    // for them again. If the list can't be loaded, let the map ask the server for the dots itself.
    const addPointsLayer = () => {
        viewElement.map.add(pointsLayer, Math.max(viewElement.map.layers.indexOf(placesLayer), 0));
        applyPointsFilter(hiddenPointId);
        trackLoadingStatus(pointsLayer);
        startSpaces().catch(error => console.error("Could not start the spaces:", error));
    };
    getPointsIndex().then(dots => {
        pointsLayer = new FeatureLayer({
            title: "Places index",
            source: dots.map(({ attributes, geometry }) => ({ attributes: { ...attributes }, geometry })),
            objectIdField: "OBJECTID",
            fields: [
                { name: "OBJECTID", type: "oid" },
                { name: "orig_no_street_address", type: "string" }
            ],
            outFields: ["*"],
            geometryType: "point",
            spatialReference: { wkid: 102100 },
            renderer: points,
            visible: pointsLayer.visible
        });
        addPointsLayer();
    }).catch(error => {
        console.error("Could not load the list of places:", error);
        addPointsLayer();
    });
    
    // Initialize Graphics Layer for related points
	//relatedGraphicsLayer = new GraphicsLayer({
    	//id: "relatedGraphics"
	//});

	// Add it to the map above the main pointsLayer
	viewElement.map.add(placesLayer, 2);
	
	viewElement.map.add(peopleLayer, 3);
    
    // === Event Listeners for Map/Sidebar Interaction ===
    
    // Listener for clicking a point in the sidebar list
    pointListElement.addEventListener("click", (event) => {
        const clickedItem = event.target.closest("li");
        if (!clickedItem || clickedItem.value === undefined) {
            return; // Exit if not a list item or default option
        }
        
        // Toggle 'active' class for styling
        const allListItems = pointListElement.querySelectorAll('li');
        allListItems.forEach(item => item.classList.remove('active'));
        clickedItem.classList.add('active');

        const objectId = clickedItem.value;

        handlePointSelection(objectId);
    });


    
    // Listener for typing in the search bar
    searchBar.addEventListener('input', () => {
        debounceQuery(viewElement.extent, true);
        // Show/expand sidebar when search input starts
        featureNode.style.display = "block";
        if (window.innerWidth < 850) {
                featureNode.style.width= "80vw";
                featureNode.style.zindex="1001";
                } else {
				featureNode.style.width= "25vw";
				viewElement.style.width="75vw";
				}
        collapseIcon.style.display = "block";
        expandIcon.style.display = "none";
        searchButton.innerHTML= "Clear";
    });

    // Listener for clicking the search button
    searchButton.addEventListener('click', () => {
		searchBar.value = "";
		searchButton.innerHTML= "Search";
		debounceQuery(viewElement.extent, true);
    });
    
    // Listener for map click (hitTest for points)
viewElement.view.on("click", (event) => {
    viewElement.view.hitTest(event).then(function(response) {
        // Find if we clicked a Detailed Result (Yellow) or an Index Point (Red)
        const detailedResult = response.results.find(result => result.graphic.layer === placesLayer);
        const indexResult = response.results.find(result => result.graphic.layer === pointsLayer);
        const personResult = response.results.find(result => result.graphic.layer === peopleLayer);

        // 1. Logic for clicking a Yellow Detailed Point (Expand Accordion)
        if (detailedResult) {
    		const feature = detailedResult.graphic;
    		const attrs = feature.attributes;
    		
    		const [long, lat] = webMercatorUtils.xyToLngLat(feature.geometry.x, feature.geometry.y);
    		highlightPointByCoords(long, lat);
    
    		// Use the exact ID combining place_ID and OBJECTID
    		const specificId = `placeDetail_${attrs.place_ID}_${attrs.OBJECTID}`;
    		const targetCollapse = document.getElementById(specificId);
    
    		if (targetCollapse) {
        		// Close any currently open ones first (optional accordion behavior)
        		$('#pointsInfo .collapse').collapse('hide'); 
        
        		// Open the specific one
        		$(targetCollapse).collapse('show');
        		targetCollapse.scrollIntoView({ behavior: 'smooth', block: 'center' });
    		}
    		return;
		}
		
		if (personResult) {
    		const graphic = personResult.graphic;
    		openPeoplePanel(graphic);
    		return;
		}

        // A shaded space (test version only)
        const spacesHere = spaces?.under(response.results) ?? [];
        if (!indexResult && spacesHere.length) {
            chooseSpace(spacesHere);
            return;
        }
        spaces?.clear();

        // 2. Logic for clicking a Red Index Point (Initial Selection)
        if (indexResult) {
            const graphic = indexResult.graphic;
    		const prefix = graphic.attributes;
    		const objectId = prefix.OBJECTID;
    		const streetAddress = prefix.orig_no_street_address;
            
            // Clear existing highlights
            if (currentHighlight) {
                currentHighlight.remove();
                currentHighlight = null;
            }

            // Hide the red dot to show the yellow detail underneath
            applyPointsFilter(objectId);
    		
    		if (peopleLayer) {
        		const sanitizedAddress = sqlText(streetAddress);
        		peopleLayer.definitionExpression = `USER_Street_number_name = '${sanitizedAddress}'`;
    		}
    		
    		queryAndDisplayPeople(streetAddress);

            // Save state and fetch detailed records
    		lastSelectedAddress = streetAddress;
    		queryAndDisplayPlaces(streetAddress);

            // Open and switch sidebar tabs
            featureNode.style.display = "block";
            collapseIcon.style.display = "block";
            expandIcon.style.display = "none";
            $('#pointsCounter').tab('show');
        } 
        // Reset if clicking empty map space
        else if (!detailedResult && !indexResult) {
            applyPointsFilter();
    		if (placesLayer) placesLayer.definitionExpression = "1=0";
    		if (peopleLayer) {
        peopleLayer.visible = false;
        peopleLayer.definitionExpression = "1=0";
    }
    		pointsInfo.innerHTML = "No points selected";
    		document.getElementById('personInfo').innerHTML = "No person point selected";
    document.getElementById("peopleCounter").innerHTML = `People`;
        }
    });
});

    // Listener for Points Layer visibility switch
    pointsSwitch.addEventListener("calciteSwitchChange", () => {
        pointsLayer.visible = pointsSwitch.checked;
    });

    // Listener for Points Filter (Brick/Wood/Everything)
    pointsFilterMenu.addEventListener("change", (event) => {
        const selectedValue = event.target.id;
        
        // Update active button styling
        const buttons = pointsFilterMenu.querySelectorAll('label');
    	buttons.forEach(button => button.classList.remove('active'));
    	event.target.closest('label').classList.add('active');
        
        // Toggle layer visibility
if (selectedValue === "places") {
        pointsLayer.visible = true;
        if (peopleLayer) peopleLayer.visible = false;
    } else if (selectedValue === "people") {
        pointsLayer.visible = false;
        if (peopleLayer) {
            peopleLayer.visible = false;
            queryPeople(searchBar.value.trim()); // Populate list when switching
        }
    } else if (selectedValue === "both") {
        pointsLayer.visible = true;
        if (peopleLayer) peopleLayer.visible = false;
    }
});

    // Listener for Sidebar Expand/Collapse button
    expandCollapse.addEventListener('click', () => {
        // Toggle sidebar visibility and map width
        if (featureNode.style.display === "block") {
            // Collapse it
            featureNode.style.display = "none";
            viewElement.style.width = "100vw";
            collapseIcon.style.display = "none";
            expandIcon.style.display = "block";
        } else {
            // Expand it
            featureNode.style.display = "block";
            viewElement.style.width = "75vw";
            collapseIcon.style.display = "block";
            expandIcon.style.display = "none";
        }
    });
    
    // Load the lists straight away, so they still appear if the red dots are slow
    updateSliders();
    queryPeople("");

};

// ====================================================================
// 3. STANDALONE FUNCTIONS AND LISTENERS
// (Map Query, Opacity, Date Sliders)
// ====================================================================

// Define the FeatureLayer for historic map index (static layer)
const parcelLayer = new FeatureLayer({
    url: "https://lyre.cofc.edu/server/rest/services/shoc/map_index/FeatureServer/0",
});

// The list of historic maps is short, so it is fetched once and searched here in the browser.
// Moving the map or choosing a map then needs nothing more from the database.
let mapListPromise = null;
function getMapList() {
    if (!mapListPromise) {
        mapListPromise = queryWithRetry(() => parcelLayer.queryFeatures({
            where: "1=1",
            outFields: ["*"],
            returnGeometry: true,
            outSpatialReference: { wkid: 102100 }
        })).then(results => results.features);
        mapListPromise.catch(() => { mapListPromise = null; }); // Allow another try later
    }
    return mapListPromise;
}
const MAP_SEARCH_FIELDS = ["title", "source_caption", "mapyear", "publisher", "map_author", "cartographer", "orig_reposistory", "source_type"];

// Function to query historic map features based on extent, year range, and search text
function queryCount(extent) {
    // Reset the map results list
    resultsList.innerHTML = `<li
    id="defaultOption"
    value="1=0" class="list-group-item"><h3>Hide Map</h3></li>`;

    const minYear = dateSlider_l.value;
    const maxYear = dateSlider_r.value;

    const searchText = searchBar.value.trim().toUpperCase();
    const isWanted = ({ attributes, geometry }) => {
        const year = parseInt(attributes.mapyear, 10);
        return year >= Number(minYear) && year <= Number(maxYear)
            && (!searchText || MAP_SEARCH_FIELDS.some(field => String(attributes[field] ?? '').toUpperCase().includes(searchText)))
            && (!extent || !geometry?.extent || extent.intersects(geometry.extent));
    };

    const loading = document.createElement("li");
    loading.className = "list-group-item";
    loading.textContent = "Loading maps...";
    resultsList.appendChild(loading);

    const requestId = ++mapListRequest;
    getMapList()
        .finally(() => loading.remove())
        .then((maps) => {
            if (requestId !== mapListRequest) return; // A newer request has replaced this one
            const results = { features: maps.filter(isWanted) };
            // 1. Extract and sort features by mapyear
            const sortedFeatures = results.features
            .filter((feature) => feature.attributes.mapyear)
            .sort((a, b) => a.attributes.mapyear - b.attributes.mapyear);
            
            mapsCounter.innerHTML = `Maps (${sortedFeatures.length})`; // Update map count in tab

            // 2. Track seen services to avoid duplicate map entries (two maps can share a year)
            const seenServices = new Set();

            // 3. Create and append sorted options to the results list
            sortedFeatures.forEach((feature) => {
                const year = feature.attributes.mapyear;
                const title = feature.attributes.title;
                const service_url = feature.attributes.service_url;

                if (seenServices.has(service_url)) return;
                seenServices.add(service_url);

                const option = document.createElement("li");
                option.innerHTML = `${year} ${title}`;
                
                // Value is the SQL condition for the specific service URL
                option.setAttribute("value", `service_url = '${service_url}'`);
                option.setAttribute("class", `list-group-item`);
                resultsList.appendChild(option);
            });
        })
        .catch((error) => {
            if (requestId !== mapListRequest) return;
            console.error("Error querying map index:", error);
            mapsCounter.innerHTML = "Maps";
            resultsList.insertAdjacentHTML("beforeend", `<li value="1=0" class="list-group-item">${SERVICE_MESSAGE}</li>`);
        });
};

// Function to query point features based on search bar text
function queryPoints(searchText) {
    const pointListElement = document.getElementById("point-list");
    pointListElement.innerHTML = '';
    pointsCounter.innerHTML = `Places`;
    const requestId = ++placeSearchRequest;
    
    // Get the current date range values from the sliders
    const minYear = document.getElementById('dateSlider_l').value;
    const maxYear = document.getElementById('dateSlider_r').value;
    
    let whereClause = `CAST(source_year AS INTEGER) >= ${minYear} AND CAST(source_year AS INTEGER) <= ${maxYear}`;
    
    // If search text is empty, reset the list
    if (!searchText) {
        pointListElement.innerHTML = `<li id="defaultPointOption" value="undefined" class="list-group-item">Use the search bar and date range slider to search points on the map.</li>`;
        pointsCounter.innerHTML = `Places`;
        return; 
    }
    
    pointListElement.innerHTML = '<li class="list-group-item">Searching...</li>';
    
    //  Add text filter if available
    if (searchText) {
        const term = sqlText(searchText).toUpperCase();
        const searchFilter = `(
            UPPER(orig_address_no) LIKE '%${term}%' OR
            UPPER(orig_address_street) LIKE '%${term}%' OR
            UPPER(prime_material) LIKE '%${term}%' OR
            UPPER(add_material) LIKE '%${term}%' OR
            UPPER(function_prime) LIKE '%${term}%' OR
            UPPER(function_second) LIKE '%${term}%' OR
            UPPER(place_source) LIKE '%${term}%' OR
            UPPER(place_descript) LIKE '%${term}%' OR
            UPPER(curr_address_no) LIKE '%${term}%' OR
            UPPER(curr_address_street) LIKE '%${term}%' OR
            UPPER(orig_city) LIKE '%${term}%' OR
            UPPER(curr_city) LIKE '%${term}%' OR
            UPPER(source_year) LIKE '%${term}%' OR
            UPPER(orig_address_no || ' ' || orig_address_street) LIKE '%${term}%' OR
            UPPER(curr_address_no || ' ' || curr_address_street) LIKE '%${term}%'
        )`;
        whereClause = `${whereClause} AND ${searchFilter}`;
    } else {
        // If no text search, do not show all places records, only search when text is entered.
        pointListElement.innerHTML = `<li id="defaultPointOption" value="1=0" class="list-group-item">Use the search bar and date range slider to search points on the map.</li>`;
        return; 
    }
    
    // Query the detailed placesLayer for matching records
    const placesQuery = {
        where: whereClause,
        // The address links each record back to its red dot
        outFields: ["orig_no_street_address"],
        returnGeometry: false,
        returnDistinctValues: true, // Only return unique addresses
    };
    
    queryWithRetry(() => placesLayer.queryFeatures(placesQuery), { stillWanted: () => requestId === placeSearchRequest })
        .then(placesResults => {
            if (requestId !== placeSearchRequest) return null; // A newer search has replaced this one
            if (!placesResults || placesResults.features.length === 0) {
                // If no features found in detailed layer, update UI and exit promise chain cleanly
                pointListElement.innerHTML = `<li class="list-group-item">No records found matching your search and date range.</li>`;
                pointsCounter.innerHTML = `Places (0)`;
                return null; // Return null to signal subsequent .then blocks to stop
            }

            // Find the red dots at those addresses
            return findDotsForPlaces(placesResults.features);
        })
        .then(pointResults => {
        
        	// Check if we received valid results from the previous step
            if (!pointResults || requestId !== placeSearchRequest) {
                return; // Exit if the previous step returned null
            }
            
            const features = pointResults;

            pointsCounter.innerHTML = `Places (${features.length})`;
            
            if (features.length === 0) {
                 pointListElement.innerHTML = `<li class="list-group-item">No points found for the matching records.</li>`;
                 return;
            }

            // Sort features alphabetically by address
            const sortedFeatures = features.sort((a, b) => {
                const addressA = a.attributes.orig_no_street_address || '';
                const addressB = b.attributes.orig_no_street_address || '';
                return addressA.localeCompare(addressB);
            });
            
            // 5. Populate the list
            pointListElement.innerHTML = '';
            sortedFeatures.forEach(feature => {
                const attributes = feature.attributes;
                const listItem = document.createElement("li");

                // Use the simplified address from the pointsLayer for the display list
                const fullTitle = attributes.orig_no_street_address ?? "[Address Unknown]";

                listItem.value = attributes.OBJECTID;
                listItem.textContent = fullTitle;
                listItem.className = "list-group-item";
                pointListElement.appendChild(listItem);
            });
            
        })
        .catch(error => {
            if (requestId !== placeSearchRequest) return;
            console.error("Error querying places/points layers:", error);
            pointListElement.innerHTML = `<li class="list-group-item">${SERVICE_MESSAGE}</li>`;
            pointsCounter.innerHTML = `Places`;
        });
}

function queryPeople(searchText) {
	peopleCount = 0;
    const peopleListElement = document.getElementById("people-list");
    const peopleCounter = document.getElementById("peopleCounter");
    
    if (!peopleLayer) return;
    
    const requestId = ++peopleSearchRequest;

    // Clear list and show default if no search
    if (!searchText) {
        peopleListElement.innerHTML = `<li class="list-group-item">Use the search bar to search people on the map.</li>`;
        peopleCounter.innerHTML = `People`;
        return; 
    }
	
    peopleListElement.innerHTML = '<li class="list-group-item">Searching...</li>';
    peopleCounter.innerHTML = `People`;

    // Build the query
    const term = sqlText(searchText).toUpperCase();
    const searchFilter = `(
    UPPER(USER_Given_Name || ' ' || USER_Surname) LIKE '%${term}%' OR
    UPPER(USER_Name_as_given) LIKE '%${term}%' OR 
    UPPER(USER_Occupation_title__business_CityDir) LIKE '%${term}%' OR 
    UPPER(USER_cccupation_title) LIKE '%${term}%' OR
    UPPER(USER_business_name_employer) LIKE '%${term}%' OR
    UPPER(USER_Office_Business_Address) LIKE '%${term}%' OR
    UPPER(USER_Street) LIKE '%${term}%' OR 
    UPPER(USER_Given_Name) LIKE '%${term}%' OR
    UPPER(USER_Surname) LIKE '%${term}%' OR
    UPPER(USER_Salutation) LIKE '%${term}%' OR
    UPPER(industry) LIKE '%${term}%' OR
    UPPER(owners) LIKE '%${term}%' OR
    UPPER(officers) LIKE '%${term}%'
)`;

    const peopleQuery = {
        where: searchFilter,
        outFields: ["*"],
        returnGeometry: true,
        returnDistinctValues: false
    };

    queryWithRetry(() => peopleLayer.queryFeatures(peopleQuery), { stillWanted: () => requestId === peopleSearchRequest }).then((results) => {
        if (requestId !== peopleSearchRequest) return; // A newer search has replaced this one
        peopleListElement.innerHTML = "";
        const features = results.features;
        peopleCount = features.length;
        peopleCounter.innerHTML = `People (${features.length})`;

        if (features.length === 0) {
            peopleListElement.innerHTML = '<li class="list-group-item">No records found matching your search.</li>';
            return;
        }

        features.forEach((feature) => {
            const attr = feature.attributes;
            const li = document.createElement("li");
            li.className = "list-group-item";
            li.textContent = directoryName(attr);
            
            li.addEventListener("click", () => {
            	const allItems = peopleListElement.querySelectorAll('li');
                allItems.forEach(item => item.classList.remove('active'));
                li.classList.add('active');
        		openPeoplePanel(feature);
    		});
            peopleListElement.appendChild(li);
        });
    }).catch(error => {
        if (requestId !== peopleSearchRequest) return;
        console.error("Error querying people:", error);
        peopleListElement.innerHTML = `<li class="list-group-item">${SERVICE_MESSAGE}</li>`;
    });
}
//	Listener for clicking the source map link in the points info tab
pointsInfo.addEventListener("click", (event) => {
    const clickedAnchor = event.target.closest('a');

    if (!clickedAnchor || clickedAnchor.getAttribute('value') === null) {
        return;
    }
    
    // Stop the default action of the link (like trying to navigate away)
    event.preventDefault();

    // Update the whereClause with the selected map's service URL condition
    whereClause = `service_url = '${clickedAnchor.getAttribute('value')}'`;
    
    // Remove the current active map selection
    const allListItems = resultsList.querySelectorAll('li');
    allListItems.forEach(item => {
        item.classList.remove('active');
    });

    // Switch to the Maps tab if not already there
    $('#mapsCounter').tab('show');

    // Load the selected historic map
    queryFeatureLayer(viewElement.extent);
});

// Listener for clicking a map in the results list
resultsList.addEventListener("click", (event) => {
    const clickedLi = event.target.closest('li');

    if (!clickedLi) {
        return;
    }

    // Toggle 'active' class for styling
    const allListItems = resultsList.querySelectorAll('li');
    allListItems.forEach(item => {
        item.classList.remove('active');
    });

    clickedLi.classList.add('active');

    // Update the whereClause with the selected map's service URL condition
    whereClause = clickedLi.getAttribute('value');

    // Load the selected historic map
    queryFeatureLayer(viewElement.extent);
});

// Function to query a *single* historic map feature and display it as a TileLayer
function queryFeatureLayer(extent) {
    
    // Handle the 'No Map' default option
    if (whereClause === '1=0') {
        if (tileLayer) {
            viewElement.map.remove(tileLayer);
            mapsInfo.innerHTML = "No maps selected"
        }
        viewElement.graphics.removeAll(); // Clear the map boundary graphic
        return;
    }
    
    getMapList()
        .then((maps) => {
            // Pass the chosen map to the display function
            displayResults({ features: maps.filter(f => whereClause === `service_url = '${f.attributes.service_url}'`) });
        })
        .catch((error) => {
            console.error("Error loading historic map:", error);
            mapsInfo.innerHTML = SERVICE_MESSAGE;
        });
}

// Function to handle map display and attribute presentation
function displayResults(results) {
    const service_url = results.features[0]?.attributes?.service_url;
    const mapPrefix = results.features[0]?.attributes;
    //const extent = results.queryExtent();
    //console.log(extent);
    
    if (!service_url) {
        console.error("No service_url found in feature attributes.");
        return;
    }

    // Remove previous tile layer
    if (tileLayer) {
        viewElement.map.remove(tileLayer);
        mapsInfo.innerHTML = "No maps selected"
    }
    
    // Create the new TileLayer with current opacity setting
    const initialOpacity = parseFloat(opacityInput.value) / 100;
    tileLayer = new TileLayer({
        url: service_url,
        opacity: initialOpacity,
    });

    spaces?.matchMap(mapPrefix.mapyear);

    // Add the tile layer at index 0 (bottom), underneath the existing points layers
    viewElement.map.add(tileLayer, 0);
    
    //Concat date
    const monthNumber = parseInt(mapPrefix.mapmonth, 10);
    const m = monthNumber >= 1 && monthNumber <= 12
        ? Intl.DateTimeFormat('en', { month: 'long' }).format(new Date(2000, monthNumber - 1, 1))
        : null; // No month recorded
    let d = mapPrefix.mapday;

	if (mapPrefix.mapday !== null && mapPrefix.mapday !== undefined) {
		d = mapPrefix.mapday + ",";
	}
	
    const date = [m, d, mapPrefix.mapyear]
    	.filter(item => item !== null && item !== undefined)
    	.join(" ");
    
	const platType = createStringIfNotNull(`<b>Source Type:</b> `,mapPrefix.source_type,`<br>`);
    const platDesc = createStringIfNotNull(`<b>Description:</b> `,mapPrefix.source_caption,`<br>`);
    const platPub = createStringIfNotNull(`<b>Publisher:</b> `,mapPrefix.publisher,`<br>`);
    const platAuth = createStringIfNotNull(`<b>Author:</b> `,mapPrefix.map_author,`<br>`);
    const platCart = createStringIfNotNull(`<b>Cartographer/Surveyor:</b> `, mapPrefix.cartographer,`<br>`);
            
    // Show/expand the sidebar and display map info
    featureNode.style.display = "block";
    if (window.innerWidth < 850) {
                featureNode.style.width= "80vw";
                featureNode.style.zindex="1001";
                } else {
				featureNode.style.width= "25vw";
				viewElement.style.width="75vw";
				}
    mapsInfo.innerHTML = `<h3>${mapPrefix.mapyear ?? '[date unknown]'} ${mapPrefix.title ?? '[untitled]'}</h3>
        <b>Title:</b> ${mapPrefix.title ?? '[untitled]'}<br>
        <b>Date:</b> ${date || `[unknown]`}<br>
        ${platType ?? ''}
        ${platDesc ?? ''}
        ${platPub ?? ''}
        ${platAuth ?? ''}
        ${platCart ?? ''}
        <b>Original Repository:</b> ${mapPrefix.repository_url
            ? `<a target="_blank" href="${mapPrefix.repository_url}">${mapPrefix.orig_reposistory ?? 'View repository'}</a>`
            : (mapPrefix.orig_reposistory ?? '[unknown]')}<hr>
        <a target="_blank" href="${mapPrefix.service_url}">View Service URL</a><br>
        <a href="javascript:void(0)" onclick="window.zoomToTileLayerExtent(); return false;">Zoom to Map Extent</a>
        `;

    // Define the symbol for the map extent boundary graphic
    const symbol = {
        type: "simple-fill",
        color: [20, 130, 200, 0], // Transparent fill
        outline: {
            color: [20, 130, 200, 0], // Transparent outline
            width: 0.5,
        },
    };

    // Apply the symbol to the feature and add to map graphics
    results.features.map((feature) => {
        feature.symbol = symbol;
        return feature;
    });

    viewElement.closePopup();
    viewElement.graphics.removeAll(); // Clear previous map boundary
    viewElement.graphics.addMany(results.features); // Add the new map boundary graphic
    trackLoadingStatus(tileLayer);
}

// Listener for Opacity Slider input
opacityInput.addEventListener('input', function() {
    if (this.value >= 0) {
        rangeOutput.innerHTML = this.value + "%";
        // Update the visible tile layer's opacity if it exists
        if (tileLayer) {
            tileLayer.opacity = parseFloat(this.value) / 100;
        }
    }
});

let sliderTimeout;

// Work out which places fall in the date range, then filter the red dots to match
function syncPointsWithTimeline(minVal, maxVal) {
    const requestId = ++timelineRequest;

    // The full range includes everything, so there is nothing to ask the server
    if (minVal <= Number(dateSlider_l.min) && maxVal >= Number(dateSlider_r.max)) {
        timelineFilter = "1=1";
        applyPointsFilter(hiddenPointId);
        return;
    }

    const pointQuery = {
        where: `CAST(source_year AS INTEGER) >= ${minVal} AND CAST(source_year AS INTEGER) <= ${maxVal}`,
        outFields: ["orig_no_street_address"],
        returnDistinctValues: true,
        returnGeometry: false
    };

    queryWithRetry(() => placesLayer.queryFeatures(pointQuery))
        .then((results) => findDotsForPlaces(results.features))
        .then((dots) => {
        if (requestId !== timelineRequest) return; // The slider has moved again
        timelineFilter = dots.length > 0
            ? `OBJECTID IN (${dots.map(f => f.attributes.OBJECTID).join(",")})`
            : "1=0";
        applyPointsFilter(hiddenPointId);
    }).catch(err => console.error("Timeline Sync Error:", err));
}

// Function to handle dual date range slider updates and debounce map query
function updateSliders() {
    let minVal = parseInt(dateSlider_l.value);
    let maxVal = parseInt(dateSlider_r.value);

    // Logic to prevent min from exceeding max and vice-versa
    if (minVal > maxVal) {
        const temp = minVal;
        minVal = maxVal;
        maxVal = temp;
    }

    // Update the slider positions (useful for the swap logic above)
    dateSlider_l.value = minVal;
    dateSlider_r.value = maxVal;

    // Update the displayed min/max year values
    dateMinValue.textContent = minVal;
    dateMaxValue.textContent = maxVal;
    
    // Debounce the map query to avoid excessive calls while sliding
    clearTimeout(sliderTimeout);
    sliderTimeout = setTimeout(() => {
    	if (!placesLayer || !pointsLayer) {
            console.log("Layers not ready yet...");
            return;
        }
    	
        queryCount(viewElement.extent); // Re-query maps with new date range
        syncPointsWithTimeline(minVal, maxVal);
        spaces?.applyYears();

        // 3. Refresh Search/Selection (Existing logic)
        const searchText = searchBar.value.trim();
        if (searchText) {
            queryPoints(searchText);
        }
        if (lastSelectedAddress !== null) {
            queryAndDisplayPlaces(lastSelectedAddress);
        }
    }, 300);
}
// Listeners for both date slider handles
dateSlider_l.addEventListener('input', updateSliders);
dateSlider_r.addEventListener('input', updateSliders);

function openPeoplePanel(feature) {
    if (!feature || !feature.attributes) return;
    const attr = feature.attributes;

    // 1. Open and Switch Sidebar
    featureNode.style.display = "block";
    if (window.innerWidth < 850) {
        featureNode.style.width = "80vw";
    } else {
        featureNode.style.width = "25vw";
        viewElement.style.width = "75vw";
    }
    collapseIcon.style.display = "block";
    expandIcon.style.display = "none";
    $('#peopleCounter').tab('show');

    // 2. Extract Geometry safely
    let lon = null, lat = null;
    if (feature.geometry) {
        lon = feature.geometry.longitude || feature.geometry.x;
        lat = feature.geometry.latitude || feature.geometry.y;
    } else {
        // We log a warning instead of returning so the rest of the function runs
        console.warn("No geometry found for this record. Populating text fields only.");
    }

    // 3. Prepare the Content Strings
    const streetAddress = attr.USER_street_number_name;
    const concatName = safeText(directoryName(attr));

                let contentHTML = `
        <div class="person-detail-header">
            <h3>${concatName}</h3>
        </div>
        <div class="person-detail-body" style="padding-top: 10px;">
            ${directoryDetails(attr)}
            <hr>
    `;
    // 5. Contextual Map Link
    const escapedAddrForLink = streetAddress ? streetAddress.replace(/'/g, "\\'") : "";
    if (lon && lat) {
        contentHTML += `<a href="javascript:void(0)" onclick="window.SHOC_VIEW.view.goTo({center: [${lon}, ${lat}], zoom: 19})">${isBusiness(attr) ? "Zoom to Business" : "Zoom to Person"}</a><br>`;
    } else {
        contentHTML += `<p style="color: #666; font-style: italic;">Zoom to point currently unavailable.</p>`;
    }
    if (escapedAddrForLink) {
        contentHTML += `<a href="javascript:void(0)" onclick="linkToPlaceFromAddress('${escapedAddrForLink}')">View Place Info</a>`;
    }
	
    contentHTML += `</div>`;

    // 6. Update DOM
    document.getElementById('personInfo').innerHTML = contentHTML;

    // 7. Map Actions: Only run if we actually have spatial data
    if (currentHighlight) {
        currentHighlight.remove();
        currentHighlight = null;
    }

    if (lon && lat && peopleLayer) {
        viewElement.view.goTo({ target: [lon, lat], zoom: 18 });
    }
}
window.linkToPlaceFromAddress = function(address) {
    if (!address) return;

    // 1. Find the dot for this address in the list that's already loaded
    getPointsIndex().then(dots => {
        const placeFeature = dots.find(f => normalizeAddress(f.attributes.orig_no_street_address) === normalizeAddress(address));
        if (placeFeature) {
            const addr = placeFeature.attributes.orig_no_street_address;

            // 2. Switch to the Places tab
            $('#pointsCounter').tab('show');

            // 3. Populate the Places information using your existing function
            queryAndDisplayPlaces(addr, PEOPLE_YEAR);
            spaces?.highlight(addr, PEOPLE_YEAR).catch(error => console.error("Could not outline the space:", error));
            
            // 4. Highlight on map
            viewElement.view.goTo(placeFeature.geometry);
        } else {
            $('#pointsCounter').tab('show');
            queryAndDisplayPlaces(address, PEOPLE_YEAR); // No red dot here, but there may still be records
        }
    }).catch(err => {
        console.error("Error linking to place:", err);
        $('#pointsCounter').tab('show');
        pointsInfo.innerHTML = `<h3>${address}</h3><p>${SERVICE_MESSAGE}</p>`;
    });
};

window.linkToPeopleFromAddress = function(address) {
    if (!address) return;

    // 1. Switch to the People tab
    $('#peopleCounter').tab('show');

    // 2. Ensure the sidebar is visible/expanded
    featureNode.style.display = "block";
    if (window.innerWidth < 850) {
        featureNode.style.width = "80vw";
    } else {
        featureNode.style.width = "25vw";
        viewElement.style.width = "75vw";
    }
    collapseIcon.style.display = "block";
    expandIcon.style.display = "none";

    // 3. Trigger the existing search logic for people
    // This updates the list in the People tab
    queryPeople(address);

    // 4. Populate the specific info box for this address
    // This fills the "personInfo" div underneath the list
    queryAndDisplayPeople(address);
};

window.startTour = function() {
    introJs.tour().setOptions({
        steps: [
        	{
                element: document.querySelector('#slider-container'),
                intro: "Use this slider to adjust the visibility of the selected historic map. Lowering the opacity lets you see the present-day base map underneath more visible."
            },
            {
                element: document.querySelector('#navbarDropdownMenuLink'),
                intro: "This dropdown provides links to learn more about the Spatial History of Charleston project."
            },
            {
                element: document.querySelector('#searchGroup'),
                intro: "Search for maps, places, and people."
            },
            {
                element: document.querySelector('#date-slider-container'),
                intro: "Filter the date range of search results, maps, and points."
            },
            {
                element: document.querySelector('#pointToggle'),
                intro: "Toggle the visibility of the map points on and off."
            },
        	{
                element: document.querySelector('.arcgis-zoom'),
                intro: "Zoom in or out of the map to change the maps available."
            },
            {
                element: document.querySelector('.esri-home'),
                intro: "Return to the original map extent."
            },
            {
            	element: document.querySelector('.esri-locate'),
                intro: "Zoom to your present location using your device's internal GPS."
            },
            {
                element: document.querySelector('.esri-compass'),
                intro: "Return the map to its original north-south orientation. On a desktop you can right-click and drag the map to rotate, and on touch screens you can use two fingers."
            },
            {
                element: document.querySelector('.esri-basemap-toggle'),
                intro: "Switch the modern base map from a street map to a satellite view and back again."
            },
            {
                element: document.querySelector('.expandButton'),
                intro: "This information panel shows you information on search results as well as selected points and maps."
            },
            {
                element: document.querySelector('#infoTabsMenu'),
                intro: "Use these tabs to select the kind of information you want to see results for."
            },
            {
                element: document.querySelector('#mapSearchResults'),
                intro: "This area will show the results that fit the search criteria of the search bar and date range. In the map panel, the results are also dependent on the zoom extent of the base map."
            },
            {
                element: document.querySelector('#mapsInfo'),
                intro: "Selecting a map or a point from the search results or the map itself will populate additional information on the source here."
            },
            {
                element: document.querySelector('#tourButton'),
                intro: "View this tour again at any time if you need help."
            }
        ],
    })
    .onBeforeChange(function(targetElement) {
		console.log("About to change to a new step. The target element is:", targetElement.id);
		if (targetElement.id === "infoTabsMenu") {
			featureNode.style.display = "block";
        if (window.innerWidth < 850) {
            featureNode.style.width= "80vw";
            featureNode.style.zindex="1001";
            } 
        else {
			featureNode.style.width= "25vw";
			viewElement.style.width="75vw";
			}
        	collapseIcon.style.display = "block";
        	expandIcon.style.display = "none";
		}
		if (targetElement.id === "tourButton") {
		featureNode.style.display = "none";
            viewElement.style.width = "100vw";
            collapseIcon.style.display = "none";
            expandIcon.style.display = "block";
            }
    })
    .start();
}

// Start once the map is ready, whether that already happened or is still to come
viewElement.addEventListener("arcgisViewReadyChange", initializeView);
initializeView();
