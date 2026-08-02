/*
 * Lian Li HydroShift II OLED Curved - SignalRGB Plugin (LED Only)
 * ----------------------------------------------------------------
 * Targets the HS2 LED controller: VID 0x0416, PID 0x8051
 * (device enumerates as "lianli-HS2-LED-xxxxxxxxxx").
 *
 * Scope: pump/ambient RGB LEDs only.
 * Out of scope: OLED screen content, screen motors (tilt/height), pump speed,
 * fan RPM — use L-Connect 3 for those. Best used alongside L-Connect for the
 * OLED panel (separate USB device); do not also install a SignalRGB screen
 * plugin if L-Connect should own the display.
 *
 * LED PROTOCOL - reverse-engineered from L-Connect 3 USB
 * traffic and verified on physical hardware:
 *
 *   - WinUSB vendor-class device (USB class 0xFF, NOT HID) -> Type() "rawusb".
 *   - All lighting writes are 64-byte bulk OUT transfers to endpoint 0x01.
 *   - One frame = 3 packets: [0x11, ledOffset, 0x00, 0x00, R,G,B x count]
 *     with (offset, count) = (0, 15), (15, 15), (30, 5)  ->  35 LEDs total.
 *   - Byte order is plain RGB (red=FE0000, green=00FE00, blue=0000FE observed).
 *   - No init/handshake sequence; L-Connect streams frames continuously (~15 Hz).
 *   - L-Connect also polls 8-byte commands 0x60/0x61/0x62 about once per second
 *     (pump telemetry/speed related). NEVER send these from this plugin.
 *
 * Physical LED map is hardware-verified (U-strip).
 */

const TOTAL_LED_COUNT = 35;
const LEDS_PER_PACKET = 15;
const LED_COMMAND = 0x11;
const OUT_ENDPOINT = 0x01;
const PACKET_SIZE = 64;

// Stream continuously like L-Connect does, but never faster than this.
const MIN_FRAME_INTERVAL_MS = 33;
// Firmware needs a gap between the 3 chunk packets of a frame; L-Connect uses
// ~11 ms. Without it, chunk data occasionally gets applied at the wrong offset
// (ghost LED at index+15 observed during mapping).
const INTER_PACKET_PAUSE_MS = 10;

/*
 * Physical layout: a U-shaped strip around the curved
 * OLED screen - bottom edge, left edge, top edge; no LEDs on the right edge.
 * All 35 slots are populated. Clockwise order:
 *   index  0-14 (15 LEDs): bottom edge, right -> left (0 = bottom-right corner)
 *   index 15-19 ( 5 LEDs): left edge, bottom -> top
 *   index 20-34 (15 LEDs): top edge, left -> right (34 = top-right end)
 * The screen bend sits ~5 LEDs from the right end of both long edges.
 */
const CANVAS_LAYOUT_WIDTH = 16;
const CANVAS_LAYOUT_HEIGHT = 7;
const BOTTOM_LED_COUNT = 15;
const LEFT_LED_COUNT = 5;
const TOP_LED_COUNT = 15;

export function Name() {
	return "Lian Li HydroShift II OLED Curved (LED Only)";
}

export function VendorId() {
	return 0x0416;
}

export function ProductId() {
	return 0x8051;
}

export function Publisher() {
	return "HS2 OLED Curved community plugin";
}

export function Documentation() {
	return "troubleshooting/lian-li";
}

export function Size() {
	return [CANVAS_LAYOUT_WIDTH, CANVAS_LAYOUT_HEIGHT];
}

export function DefaultComponentBrand() {
	return "LianLi";
}

export function DeviceType() {
	return "lightingcontroller";
}

export function Type() {
	// The HS2 LED controller is a WinUSB vendor-class device, not HID.
	return "rawusb";
}

export function ImageUrl() {
	// HS2 OLED Curved official product photo (white, RGB lit).
	return "https://lian-li.com/wp-content/uploads/2026/05/hs2-curve-014.jpg";
}

export function Validate(endpoint) {
	// Raw USB vendor device: accept every endpoint; bulk transfers target
	// endpoint 0x01 explicitly at write time.
	return true;
}

export function ConflictingProcesses() {
	// Empty on purpose for L-Connect coexistence: SignalRGB owns LED 0x8051,
	// L-Connect owns OLED 0x1CBE. Listing L-Connect services here would make
	// SignalRGB kill them and take the OLED down. See README for optional
	// Delayed Start tips if L-Connect grabs the LED device first at boot.
	return [];
}

export function DeviceMessage() {
	return [
		"Best with L-Connect 3 for the OLED screen and pump/fan control.",
		"This plugin only drives pump/ambient RGB. If RGB is dead after boot, delay L-Connect startup (see README).",
	];
}

/* global
shutdownColor:readonly
LightingMode:readonly
forcedColor:readonly
*/

export function ControllableParameters() {
	return [
		{
			property: "shutdownColor",
			group: "lighting",
			label: "Shutdown Color",
			min: "0",
			max: "360",
			type: "color",
			default: "#000000",
		},
		{
			property: "LightingMode",
			group: "lighting",
			label: "Lighting Mode",
			type: "combobox",
			values: ["Canvas", "Forced"],
			default: "Canvas",
		},
		{
			property: "forcedColor",
			group: "lighting",
			label: "Forced Color",
			min: "0",
			max: "360",
			type: "color",
			default: "#00ff00",
		},
	];
}

let controllableLedPositions = [];
let lastForcedRgb = [0, 0, 0];
let lastWriteAt = 0;
let lastWriteErrorAt = 0;

function toErrorMessage(error) {
	if (!error) {
		return "unknown error";
	}
	if (typeof error === "string") {
		return error;
	}
	if (error.message) {
		return error.message;
	}
	return String(error);
}

function logWriteFailure(message) {
	const now = Date.now();
	if (now - lastWriteErrorAt < 2000) {
		return;
	}
	lastWriteErrorAt = now;
	device.log("[HS2-OLED-RGB] " + message);
}

function clampByte(value) {
	if (typeof value !== "number" || Number.isNaN(value)) {
		return 0;
	}
	if (value < 0) {
		return 0;
	}
	if (value > 255) {
		return 255;
	}
	return value & 0xFF;
}

function toRgbByte(value) {
	return clampByte(Math.round(value));
}

/*
 * Core transmit: one frame = 3 packets of up to 15 LEDs each.
 * rgbTriplets is a flat [R,G,B, R,G,B, ...] array for all 35 LEDs.
 */
function sendLedFrame(rgbTriplets) {
	for (let offset = 0; offset < TOTAL_LED_COUNT; offset += LEDS_PER_PACKET) {
		const count = Math.min(LEDS_PER_PACKET, TOTAL_LED_COUNT - offset);
		const packet = [LED_COMMAND, offset, 0x00, 0x00];

		for (let i = 0; i < count; i++) {
			const src = (offset + i) * 3;
			packet.push(clampByte(rgbTriplets[src]));
			packet.push(clampByte(rgbTriplets[src + 1]));
			packet.push(clampByte(rgbTriplets[src + 2]));
		}

		try {
			device.bulk_transfer(OUT_ENDPOINT, packet, PACKET_SIZE);
		} catch (error) {
			try {
				device.write(packet, PACKET_SIZE);
			} catch (error2) {
				logWriteFailure(
					"chunk offset=" + offset +
					" bulk failed: " + toErrorMessage(error) +
					" | write failed: " + toErrorMessage(error2)
				);
			}
		}

		if (offset + LEDS_PER_PACKET < TOTAL_LED_COUNT) {
			device.pause(INTER_PACKET_PAUSE_MS);
		}
	}
}

function sendSolidColor(rgb) {
	const triplets = [];
	for (let i = 0; i < TOTAL_LED_COUNT; i++) {
		triplets.push(clampByte(rgb[0]), clampByte(rgb[1]), clampByte(rgb[2]));
	}
	sendLedFrame(triplets);
}

/* ----- color parsing helpers (SignalRGB passes colors in several shapes) ----- */

function normalizeRgbTripletFromInput(r, g, b) {
	const values = [r, g, b];
	for (let i = 0; i < values.length; i++) {
		if (typeof values[i] !== "number" || !Number.isFinite(values[i])) {
			return null;
		}
	}

	const looksUnitRange =
		values[0] >= 0 && values[0] <= 1 &&
		values[1] >= 0 && values[1] <= 1 &&
		values[2] >= 0 && values[2] <= 1;

	if (looksUnitRange) {
		return [
			toRgbByte(values[0] * 255),
			toRgbByte(values[1] * 255),
			toRgbByte(values[2] * 255),
		];
	}

	return [
		toRgbByte(values[0]),
		toRgbByte(values[1]),
		toRgbByte(values[2]),
	];
}

function normalizeRgbTuple(rgb, fallbackRgb) {
	const fallback = Array.isArray(fallbackRgb) ? fallbackRgb : [0, 0, 0];
	const source = Array.isArray(rgb) ? rgb : fallback;
	return [
		clampByte(source[0]),
		clampByte(source[1]),
		clampByte(source[2]),
	];
}

function tryResolveRgbFromObject(value) {
	if (!value || typeof value !== "object") {
		return null;
	}

	if (
		typeof value.length === "number" &&
		value.length >= 3 &&
		typeof value[0] === "number" &&
		typeof value[1] === "number" &&
		typeof value[2] === "number"
	) {
		const normalizedLikeArray = normalizeRgbTripletFromInput(value[0], value[1], value[2]);
		if (Array.isArray(normalizedLikeArray)) {
			return normalizedLikeArray;
		}
	}

	const channelTripletCandidates = [
		["r", "g", "b"],
		["red", "green", "blue"],
		["R", "G", "B"],
	];

	for (let i = 0; i < channelTripletCandidates.length; i++) {
		const keys = channelTripletCandidates[i];
		if (
			typeof value[keys[0]] === "number" &&
			typeof value[keys[1]] === "number" &&
			typeof value[keys[2]] === "number"
		) {
			const normalized = normalizeRgbTripletFromInput(
				value[keys[0]],
				value[keys[1]],
				value[keys[2]]
			);
			if (Array.isArray(normalized)) {
				return normalized;
			}
		}
	}

	if (
		typeof value.red === "function" &&
		typeof value.green === "function" &&
		typeof value.blue === "function"
	) {
		try {
			const normalizedMethodRgb = normalizeRgbTripletFromInput(
				value.red(),
				value.green(),
				value.blue()
			);
			if (Array.isArray(normalizedMethodRgb)) {
				return normalizedMethodRgb;
			}
		} catch (error) {
			// Ignore and continue with other conversion paths.
		}
	}

	return null;
}

function isBlackRgb(rgb) {
	if (!Array.isArray(rgb) || rgb.length < 3) {
		return true;
	}
	return clampByte(rgb[0]) === 0 && clampByte(rgb[1]) === 0 && clampByte(rgb[2]) === 0;
}

function normalizeColorHexInput(value) {
	if (typeof value === "string") {
		const trimmed = value.trim();
		const longMatch = /^#?([a-f\d]{6})$/i.exec(trimmed);
		if (longMatch) {
			return "#" + longMatch[1].toLowerCase();
		}

		// Accept #RRGGBBAA and ignore alpha.
		const match8 = /^#?([a-f\d]{8})$/i.exec(trimmed);
		if (match8) {
			return "#" + match8[1].substring(0, 6).toLowerCase();
		}

		const shortMatch = /^#?([a-f\d]{3})$/i.exec(trimmed);
		if (shortMatch) {
			return "#" + shortMatch[1].toLowerCase();
		}

		return "";
	}

	if (value && typeof value === "object") {
		if (typeof value.hex === "string") {
			return normalizeColorHexInput(value.hex);
		}
		if (typeof value.value === "string") {
			return normalizeColorHexInput(value.value);
		}
	}

	return "";
}

function isExplicitBlackHex(hex) {
	return /^#?0{6}$/i.test(hex);
}

function createRgbFromHexString(hex, fallbackRgb) {
	const fallback = Array.isArray(fallbackRgb) ? fallbackRgb : [0, 0, 0];

	if (typeof hex !== "string") {
		return fallback;
	}

	const value = normalizeColorHexInput(hex);
	if (value.length === 0) {
		return fallback;
	}

	const longMatch = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(value);
	if (longMatch) {
		return [
			parseInt(longMatch[1], 16),
			parseInt(longMatch[2], 16),
			parseInt(longMatch[3], 16),
		];
	}

	const shortMatch = /^#?([a-f\d])([a-f\d])([a-f\d])$/i.exec(value);
	if (shortMatch) {
		return [
			parseInt(shortMatch[1] + shortMatch[1], 16),
			parseInt(shortMatch[2] + shortMatch[2], 16),
			parseInt(shortMatch[3] + shortMatch[3], 16),
		];
	}

	return fallback;
}

function tryColorValueToRgb(value) {
	const extractedHex = normalizeColorHexInput(value);

	if (Array.isArray(value) && value.length >= 3) {
		const normalizedArray = normalizeRgbTripletFromInput(value[0], value[1], value[2]);
		if (Array.isArray(normalizedArray)) {
			return normalizedArray;
		}
		return [clampByte(value[0]), clampByte(value[1]), clampByte(value[2])];
	}

	if (value && typeof value === "object") {
		const objectResolved = tryResolveRgbFromObject(value);
		if (Array.isArray(objectResolved) && objectResolved.length >= 3) {
			return objectResolved;
		}
	}

	if (extractedHex.length > 0) {
		return createRgbFromHexString(extractedHex, [0, 0, 0]);
	}

	try {
		const converted = device.createColorArray(value, 1, "Inline", "RGB");
		if (Array.isArray(converted) && converted.length >= 3) {
			const convertedRgb = [
				clampByte(converted[0]),
				clampByte(converted[1]),
				clampByte(converted[2]),
			];
			if (!isBlackRgb(convertedRgb) || isExplicitBlackHex(extractedHex)) {
				return convertedRgb;
			}
		}
	} catch (error) {
		// Fall through.
	}

	return null;
}

function getForcedRgb() {
	const resolved = tryColorValueToRgb(forcedColor);
	if (Array.isArray(resolved) && resolved.length >= 3) {
		lastForcedRgb = normalizeRgbTuple(resolved, [0, 0, 0]);
	}
	return normalizeRgbTuple(lastForcedRgb, [0, 0, 0]);
}

function resolveShutdownRgb() {
	const resolved = tryColorValueToRgb(shutdownColor);
	if (Array.isArray(resolved) && resolved.length >= 3) {
		return normalizeRgbTuple(resolved, [0, 0, 0]);
	}
	return createRgbFromHexString(shutdownColor, [0, 0, 0]);
}

/* ----- canvas layout & sampling ----- */

function buildStripLayout() {
	const names = [];
	const positions = [];
	const bottomY = CANVAS_LAYOUT_HEIGHT - 1;

	// Indices 0-14: bottom edge, right -> left.
	for (let i = 0; i < BOTTOM_LED_COUNT; i++) {
		names.push("Bottom " + (i + 1) + " (R to L)");
		positions.push([CANVAS_LAYOUT_WIDTH - 1 - i, bottomY]);
	}

	// Indices 15-19: left edge, bottom -> top.
	for (let i = 0; i < LEFT_LED_COUNT; i++) {
		names.push("Left " + (i + 1) + " (B to T)");
		positions.push([0, bottomY - 1 - i]);
	}

	// Indices 20-34: top edge, left -> right.
	for (let i = 0; i < TOP_LED_COUNT; i++) {
		names.push("Top " + (i + 1) + " (L to R)");
		positions.push([1 + i, 0]);
	}

	return { names: names, positions: positions };
}

function setupControllableLeds() {
	const layout = buildStripLayout();
	controllableLedPositions = layout.positions;
	if (typeof device.setControllableLeds === "function") {
		device.setControllableLeds(layout.names, layout.positions);
	}
}

function getCanvasTriplets() {
	const output = [];
	for (let i = 0; i < TOTAL_LED_COUNT; i++) {
		const position = controllableLedPositions[i];
		let rgb = null;
		if (Array.isArray(position) && position.length >= 2) {
			try {
				rgb = tryColorValueToRgb(device.color(position[0], position[1]));
			} catch (error) {
				// Treat as black below.
			}
		}
		if (Array.isArray(rgb) && rgb.length >= 3) {
			output.push(clampByte(rgb[0]), clampByte(rgb[1]), clampByte(rgb[2]));
		} else {
			output.push(0, 0, 0);
		}
	}
	return output;
}

/* ----- SignalRGB lifecycle ----- */

export function Initialize() {
	device.SetLedLimit(TOTAL_LED_COUNT);
	setupControllableLeds();
	lastWriteAt = 0;
}

export function Render() {
	const now = Date.now();
	if (now - lastWriteAt < MIN_FRAME_INTERVAL_MS) {
		return;
	}

	try {
		if (LightingMode === "Forced") {
			sendSolidColor(getForcedRgb());
		} else {
			sendLedFrame(getCanvasTriplets());
		}
	} catch (error) {
		logWriteFailure("render exception: " + toErrorMessage(error));
	} finally {
		// Always throttle retries so a disconnected device cannot create a hot loop.
		lastWriteAt = now;
	}
}

export function Shutdown() {
	const shutdownRgb = resolveShutdownRgb();

	sendSolidColor(shutdownRgb);
	device.pause(25);
	sendSolidColor(shutdownRgb);
}

export function onLightingModeChanged() {
	lastWriteAt = 0;
}

export function onforcedColorChanged() {
	lastWriteAt = 0;
}
