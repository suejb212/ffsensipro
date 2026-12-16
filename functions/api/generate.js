const PROFILES = {
  balanced: {
    general: 185, redDot: 175, scope2x: 165,
    scope4x: 150, sniperScope: 90, freeLook: 130,
    fireButtonSize: 48, dpi: 420
  },
  rush: {
    general: 190, redDot: 182, scope2x: 172,
    scope4x: 158, sniperScope: 92, freeLook: 140,
    fireButtonSize: 50, dpi: 440
  },
  headshot: {
    general: 192, redDot: 188, scope2x: 174,
    scope4x: 155, sniperScope: 88, freeLook: 135,
    fireButtonSize: 48, dpi: 430
  },
  sniper: {
    general: 175, redDot: 160, scope2x: 150,
    scope4x: 135, sniperScope: 75, freeLook: 120,
    fireButtonSize: 44, dpi: 400
  }
};

const SENSITIVITY_KEYS = [
  "general",
  "redDot",
  "scope2x",
  "scope4x",
  "sniperScope",
  "freeLook"
];

const ALL_KEYS = [
  ...SENSITIVITY_KEYS,
  "fireButtonSize",
  "dpi"
];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// Device classification
function isIPhone(brand) {
  return /apple|iphone/i.test(brand);
}

function getDeviceClass(brand, model) {
  const name = `${brand} ${model}`.toLowerCase();

  if (
    /iphone\s+(1[5-9]|[2-9]\d).*pro|galaxy s2[3-9]|ultra|oneplus 1[1-9]|poco f[5-9]|gt 6|gt 7|find x/i.test(name)
  ) {
    return "flagship";
  }

  if (
    /iphone|galaxy s|xiaomi 1[2-9]|oneplus|poco x|poco f|reno|vivo x/i.test(name)
  ) {
    return "upper-midrange";
  }

  if (
    /redmi|galaxy a|moto g|oppo a|realme c|infinix hot|tecno spark/i.test(name)
  ) {
    return "entry-or-midrange";
  }

  return "unknown";
}

// Stable model fingerprint
function hashString(value) {
  let hash = 2166136261;

  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
}

function getModelVariation(identity, key) {
  const hash = hashString(identity + ":" + key);

  return (hash % 7) - 3;
}

// Generate personalized settings
function buildSettings(device) {
  const {
    brand,
    model,
    ram,
    hz,
    style,
    scale
  } = device;

  const profile = PROFILES[style];
  const deviceClass = getDeviceClass(brand, model);

  const identity = `${brand.toLowerCase()}|${model.toLowerCase()}`;

  const classAdjustment = {
    flagship: 2,
    "upper-midrange": 0,
    "entry-or-midrange": -3,
    unknown: -1
  }[deviceClass];

  // Small hardware-context adjustments.
  // These are heuristic recommendations, not measured performance.
  const ramAdjustment =
    ram <= 3 ? -1 :
    ram >= 8 ? 1 : 0;

  const hzAdjustment =
    hz >= 144 ? 2 :
    hz >= 120 ? 1 :
    hz >= 90 ? 0 : -1;

  const settings = {};

  for (const key of SENSITIVITY_KEYS) {
    const modelAdjustment = getModelVariation(identity, key);

    const adjustment = clamp(
      classAdjustment + ramAdjustment + hzAdjustment + modelAdjustment,
      -7,
      7
    );

    const value = profile[key] + adjustment;

    settings[key] = clamp(
      Math.round(value * (scale / 200)),
      0,
      scale
    );
  }

  // Fire button has its own smaller adjustments.
  const fireVariation = getModelVariation(identity, "fire");

  settings.fireButtonSize = clamp(
    profile.fireButtonSize +
    Math.sign(fireVariation) +
    (deviceClass === "entry-or-midrange" ? 1 : 0),
    35,
    60
  );

  // DPI is optional for Android only.
  if (isIPhone(brand)) {
    settings.dpi = 0;
  } else {
    const dpiVariation = getModelVariation(identity, "dpi");

    settings.dpi = clamp(
      profile.dpi +
      (deviceClass === "flagship" ? 15 :
       deviceClass === "entry-or-midrange" ? -15 : 0) +
      dpiVariation * 5,
      300,
      650
    );
  }

  return {
    settings,
    deviceClass
  };
}

export async function onRequestPost({ request }) {
  try {
    const body = await request.json();

    const brand = String(body.brand || "").trim().slice(0, 60);
    const model = String(body.model || "").trim().slice(0, 80);

    const ram = Number(body.ram || 4);
    const hz = Number(body.refreshRate || body.hz || 60);

    const style = String(
      body.playStyle || body.style || "balanced"
    );

    const scale = Number(body.scale) === 100 ? 100 : 200;

    if (!brand || !model) {
      return Response.json({
        success: false,
        error: "Phone brand and model required"
      }, { status: 400 });
    }

    if (
      !Number.isFinite(ram) ||
      ram < 1 ||
      ram > 64 ||
      ![60, 90, 120, 144, 165, 240].includes(hz) ||
      !PROFILES[style]
    ) {
      return Response.json({
        success: false,
        error: "Invalid device settings"
      }, { status: 400 });
    }

    const device = {
      brand,
      model,
      ram,
      hz,
      style,
      scale
    };

    const result = buildSettings(device);

    for (const key of ALL_KEYS) {
      if (!Number.isFinite(result.settings[key])) {
        throw new Error("Invalid setting: " + key);
      }
    }

    return Response.json({
      success: true,
      settings: result.settings,
      source: "Device Adaptive Algorithm 3.0",
      deviceClass: result.deviceClass,
      note: "Personalized estimated starting settings. Test in training mode."
    });

  } catch (error) {
    console.error("Generation error:", error);

    return Response.json({
      success: false,
      error: "Generation failed",
      detail: String(error.message)
    }, { status: 500 });
  }
}
