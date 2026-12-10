const AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const PROFILES = {
  balanced: {
    general: 185,
    redDot: 175,
    scope2x: 165,
    scope4x: 150,
    sniperScope: 90,
    freeLook: 130,
    fireButtonSize: 48,
    dpi: 420
  },
  rush: {
    general: 190,
    redDot: 182,
    scope2x: 172,
    scope4x: 158,
    sniperScope: 92,
    freeLook: 140,
    fireButtonSize: 50,
    dpi: 440
  },
  headshot: {
    general: 192,
    redDot: 188,
    scope2x: 174,
    scope4x: 155,
    sniperScope: 88,
    freeLook: 135,
    fireButtonSize: 48,
    dpi: 430
  },
  sniper: {
    general: 175,
    redDot: 160,
    scope2x: 150,
    scope4x: 135,
    sniperScope: 75,
    freeLook: 120,
    fireButtonSize: 44,
    dpi: 400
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

function isIPhone(brand) {
  return /apple|iphone/i.test(brand);
}

function getDeviceClass(brand, model) {
  const name = `${brand} ${model}`.toLowerCase();

  if (/iphone (1[5-9]|[2-9]\d).*pro|galaxy s2[3-9]|ultra|oneplus 1[1-9]|poco f[5-9]|gt 6|gt 7|find x/i.test(name)) {
    return "flagship";
  }

  if (/iphone|galaxy s|xiaomi 1[2-9]|oneplus|poco x|poco f|reno|vivo x/i.test(name)) {
    return "upper-midrange";
  }

  if (/redmi|galaxy a|moto g|oppo a|realme c|infinix hot|tecno spark/i.test(name)) {
    return "entry-or-midrange";
  }

  return "unknown";
}

function buildBaseSettings(style, scale, brand, model, hz) {
  const profile = PROFILES[style] || PROFILES.balanced;
  const multiplier = scale / 200;

  const deviceClass = getDeviceClass(brand, model);
  const refreshRate = Number(hz);

  const settings = {};

  for (const key of SENSITIVITY_KEYS) {
    settings[key] = Math.round(profile[key] * multiplier);
  }

  settings.fireButtonSize = profile.fireButtonSize;

  // DPI is optional and is not a normal adjustable setting on iPhone.
  settings.dpi = isIPhone(brand) ? 0 : profile.dpi;

  return { settings, deviceClass, refreshRate };
}

function extractJSON(raw) {
  if (typeof raw !== "string") return null;

  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;

  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

async function refineWithAI(env, device, baseSettings, scale) {
  if (!env.AI) return baseSettings;

  const prompt = `
You are a Free Fire sensitivity adjustment assistant.

Your job is to make VERY SMALL adjustments to an existing
starting profile. Do not invent guaranteed or tested settings.

DEVICE:
Brand: ${device.brand}
Model: ${device.model}
RAM: ${device.ram} GB
Refresh rate: ${device.hz} Hz
Device class estimate: ${device.deviceClass}
Play style: ${device.style}
Sensitivity scale: 0-${scale}

EXISTING BASE SETTINGS:
${JSON.stringify(baseSettings)}

RULES:
1. Return adjustment DELTAS, not replacement settings.
2. Each sensitivity delta must be between -3 and +3.
3. Fire button delta must be between -1 and +1.
4. DPI delta must be between -20 and +20.
5. Do not make large changes.
6. Do not claim that settings are tested or guaranteed.
7. Keep sniper sensitivity suitable for precision.
8. Return ONLY JSON.

Required JSON keys:
general, redDot, scope2x, scope4x,
sniperScope, freeLook, fireButtonSize, dpi.

Every value must be a numeric delta.
`;

  try {
    const response = await env.AI.run(AI_MODEL, {
      messages: [
        {
          role: "system",
          content:
            "You are a conservative settings adjustment engine. " +
            "Return only valid JSON containing numeric adjustment deltas. " +
            "Never return replacement settings."
        },
        {
          role: "user",
          content: prompt
        }
      ],
      max_tokens: 200,
      temperature: 0.1
    });

    const raw = typeof response.response === "string"
      ? response.response
      : JSON.stringify(response);

    const deltas = extractJSON(raw);

    if (!deltas) return baseSettings;

    const refined = { ...baseSettings };

    for (const key of ALL_KEYS) {
      const delta = Number(deltas[key]);

      if (!Number.isFinite(delta)) continue;

      const maxDelta =
        key === "dpi" ? 20 :
        key === "fireButtonSize" ? 1 : 3;

      const safeDelta = clamp(
        Math.round(delta),
        -maxDelta,
        maxDelta
      );

      if (key === "dpi" && baseSettings.dpi === 0) {
        continue;
      }

      const minimum =
        key === "dpi" ? 300 :
        key === "fireButtonSize" ? 20 : 0;

      const maximum =
        key === "dpi" ? 650 :
        key === "fireButtonSize" ? 70 : scale;

      refined[key] = clamp(
        baseSettings[key] + safeDelta,
        minimum,
        maximum
      );
    }

    return refined;

  } catch (error) {
    console.error("AI refinement unavailable:", error.message);
    return baseSettings;
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();

    const brand = String(body.brand || "").trim().slice(0, 60);
    const model = String(body.model || "").trim().slice(0, 80);
    const ram = Number(body.ram || 4);
    const hz = Number(body.refreshRate || body.hz || 60);
    const style = String(body.playStyle || body.style || "balanced");
    const scale = Number(body.scale) === 100 ? 100 : 200;

    if (!brand || !model) {
      return Response.json(
        { success: false, error: "Phone brand and model required" },
        { status: 400 }
      );
    }

    if (
      !Number.isFinite(ram) ||
      ram < 1 || ram > 64 ||
      ![60, 90, 120, 144, 165, 240].includes(hz) ||
      !PROFILES[style]
    ) {
      return Response.json(
        { success: false, error: "Invalid device settings" },
        { status: 400 }
      );
    }

    const device = {
      brand,
      model,
      ram,
      hz,
      style,
      deviceClass: getDeviceClass(brand, model)
    };

    const { settings: baseSettings } = buildBaseSettings(
      style,
      scale,
      brand,
      model,
      hz
    );

    const settings = await refineWithAI(
      env,
      device,
      baseSettings,
      scale
    );

    for (const key of ALL_KEYS) {
      if (!Number.isFinite(settings[key])) {
        throw new Error("Invalid setting: " + key);
      }
    }

    return Response.json({
      success: true,
      settings,
      source: env.AI ? "Hybrid Algorithm 2.0" : "Algorithm 2.0",
      deviceClass: device.deviceClass,
      note: "Estimated starting settings. Test and adjust in training mode."
    });

  } catch (error) {
    console.error("Generation error:", error);

    return Response.json(
      {
        success: false,
        error: "Generation failed",
        detail: String(error.message)
      },
      { status: 500 }
    );
  }
}
