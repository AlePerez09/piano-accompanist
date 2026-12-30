// What the player has chosen on the Settings tab, kept in this browser.
const KEY = "accompanist-settings";

export const DEFAULTS = {
  // Percentages, for sound from this device.
  volume: 80, computer: 60, mine: 90,
  /** Whether a MIDI piano also sounds through this device. */
  echo: false,
  theme: "light", // Or "dark", or "device" to match the device.
  /** The colour of the page, as an angle around the colour wheel. */
  hue: 11,
  /** Whether to light up the next key. */
  hints: true,
  /** Whether to keep the screen on while playing. */
  awake: true,
  /** How the simulated player plays: see simulator.rs. */
  scenario: 7,
};

export const settings = { ...DEFAULTS, ...load() };

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return {}; // Damaged, so start again.
  }
}

export function change(name, value) {
  settings[name] = value;
  localStorage.setItem(KEY, JSON.stringify(settings));
  applyLook();
}

function applyLook() {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.hints = settings.hints ? "on" : "off";
  root.style.setProperty("--hue", settings.hue);
}

applyLook();
