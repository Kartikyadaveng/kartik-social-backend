const GEMINI_API_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const MODEL_PRIORITY = [
  "gemini-1.5-flash",
  "gemini-pro",
];

let cachedModels = null;
let cachedAt = 0;

function createGeminiError(message, statusCode, details = {}) {
  const error = new Error(message);
  error.statusCode = statusCode;
  Object.assign(error, details);
  return error;
}

function getGeminiApiKey() {
  return String(process.env.GEMINI_API_KEY || "").trim();
}

function getGeminiModelOverride() {
  return String(process.env.GEMINI_MODEL || "").trim();
}

async function geminiFetch(path, init = {}) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw createGeminiError("AI service is not configured on the server.", 503, {
      code: "missing_api_key",
    });
  }

  let response;
  try {
    response = await fetch(`${GEMINI_API_ROOT}${path}${path.includes("?") ? "&" : "?"}key=${encodeURIComponent(apiKey)}`, init);
  } catch (cause) {
    throw createGeminiError("Unable to reach Google AI right now. Please try again.", 502, {
      code: "network_error",
      cause,
    });
  }

  const payload = await response.json().catch(() => ({}));
  return { response, payload };
}

function normalizeModelName(name) {
  return String(name || "").replace(/^models\//, "");
}

function modelSupportsGenerateContent(model) {
  return Array.isArray(model?.supportedGenerationMethods)
    && model.supportedGenerationMethods.includes("generateContent");
}

async function listAvailableModels({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedModels && now - cachedAt < MODEL_CACHE_TTL_MS) {
    return cachedModels;
  }

  const { response, payload } = await geminiFetch("/models");
  if (!response.ok) {
    const message = response.status === 404
      ? "Gemini model discovery is unavailable for this API version or API key."
      : payload?.error?.message || "Unable to list Gemini models.";
    const statusCode = response.status === 429 ? 429 : response.status === 404 ? 502 : response.status;
    throw createGeminiError(message, statusCode, {
      code: response.status === 429 ? "quota_exceeded" : "list_models_failed",
      payload,
    });
  }

  const models = Array.isArray(payload?.models)
    ? payload.models
      .filter(modelSupportsGenerateContent)
      .map((model) => ({
        ...model,
        normalizedName: normalizeModelName(model.name),
      }))
    : [];

  cachedModels = models;
  cachedAt = now;
  return models;
}

async function resolveCandidateModels() {
  const models = await listAvailableModels();
  if (models.length === 0) {
    throw createGeminiError("No Gemini text models are available for this API key.", 503, {
      code: "no_models_available",
    });
  }

  const modelMap = new Map(models.map((model) => [model.normalizedName, model]));
  const ordered = [];
  const seen = new Set();

  const pushModel = (name) => {
    const normalizedName = normalizeModelName(name);
    if (!normalizedName || seen.has(normalizedName) || !modelMap.has(normalizedName)) {
      return;
    }

    ordered.push(modelMap.get(normalizedName));
    seen.add(normalizedName);
  };

  pushModel(getGeminiModelOverride());
  MODEL_PRIORITY.forEach(pushModel);
  models.forEach((model) => pushModel(model.normalizedName));

  return ordered;
}

function extractReply(payload) {
  return payload?.candidates?.[0]?.content?.parts
    ?.map((part) => part?.text || "")
    .join("")
    .trim();
}

async function generateWithModel(modelName, prompt) {
  const { response, payload } = await geminiFetch(
    `/models/${encodeURIComponent(modelName)}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: prompt }],
          },
        ],
      }),
    }
  );

  if (!response.ok) {
    throw createGeminiError(payload?.error?.message || "Gemini request failed.", response.status, {
      code: response.status === 429
        ? "quota_exceeded"
        : response.status === 404
          ? "model_not_found"
          : "generate_failed",
      payload,
      model: modelName,
    });
  }

  const reply = extractReply(payload);
  if (!reply) {
    throw createGeminiError("Gemini returned an empty response.", 502, {
      code: "empty_response",
      model: modelName,
    });
  }

  return {
    reply,
    model: modelName,
  };
}

async function generateGeminiReply(message) {
  const attemptedModels = [];
  let lastError = null;
  let candidateModels = await resolveCandidateModels();

  for (let pass = 0; pass < 2; pass += 1) {
    for (const model of candidateModels) {
      if (!attemptedModels.includes(model.normalizedName)) {
        attemptedModels.push(model.normalizedName);
      }

      try {
        const result = await generateWithModel(model.normalizedName, message);
        return {
          ...result,
          attemptedModels,
        };
      } catch (error) {
        lastError = error;
        const canFallback = error?.statusCode === 404 || error?.statusCode === 429 || error?.code === "network_error";

        console.error("[ai] Gemini model attempt failed:", {
          model: model.normalizedName,
          statusCode: error?.statusCode,
          code: error?.code,
          message: error?.message,
        });

        if (!canFallback) {
          throw createGeminiError(error.message || "Gemini request failed.", error.statusCode || 500, {
            code: error.code || "generate_failed",
            attemptedModels,
          });
        }
      }
    }

    const shouldRefreshModels = pass === 0 && lastError?.statusCode === 404;
    if (!shouldRefreshModels) {
      break;
    }

    cachedModels = null;
    cachedAt = 0;
    await listAvailableModels({ forceRefresh: true });
    candidateModels = await resolveCandidateModels();
  }

  if (lastError?.statusCode === 429) {
    throw createGeminiError("AI quota is currently exhausted. Please try again later.", 429, {
      code: "quota_exceeded",
      attemptedModels,
    });
  }

  if (lastError?.statusCode === 404) {
    throw createGeminiError("No compatible Gemini model is available for this API key right now.", 502, {
      code: "model_not_found",
      attemptedModels,
    });
  }

  if (lastError?.code === "network_error") {
    throw createGeminiError("Unable to reach Google AI right now. Please try again.", 502, {
      code: "network_error",
      attemptedModels,
    });
  }

  throw createGeminiError(lastError?.message || "AI request failed.", lastError?.statusCode || 500, {
    code: lastError?.code || "generate_failed",
    attemptedModels,
  });
}

module.exports = {
  generateGeminiReply,
  getGeminiApiKey,
  getGeminiModelOverride,
  listAvailableModels,
  resolveCandidateModels,
};
