const OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_OPENROUTER_MODEL = "openai/gpt-4o-mini";

function createAiError(message, statusCode, details = {}) {
  const error = new Error(message);
  error.statusCode = statusCode;
  Object.assign(error, details);
  return error;
}

function getOpenRouterApiKey() {
  return String(process.env.OPENROUTER_API_KEY || "").trim();
}

function getOpenRouterModel() {
  return String(process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL).trim();
}

function getOpenRouterReferer() {
  const rawValue =
    process.env.BACKEND_PUBLIC_URL ||
    process.env.FRONTEND_URL ||
    process.env.RAILWAY_PUBLIC_DOMAIN ||
    "http://localhost:3000";

  const trimmed = String(rawValue || "").trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  return `https://${trimmed}`;
}

function getOpenRouterHeaders() {
  return {
    Authorization: `Bearer ${getOpenRouterApiKey()}`,
    "Content-Type": "application/json",
    "HTTP-Referer": getOpenRouterReferer(),
    "X-Title": "Spark Social App",
  };
}

function extractReplyText(payload) {
  const content = payload?.choices?.[0]?.message?.content;

  if (typeof content === "string") {
    return content.trim();
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }

        if (part && typeof part === "object" && typeof part.text === "string") {
          return part.text;
        }

        return "";
      })
      .join("")
      .trim();
  }

  return "";
}

async function generateOpenRouterReply(prompt) {
  const apiKey = getOpenRouterApiKey();
  const model = getOpenRouterModel();

  if (!apiKey) {
    throw createAiError("AI service is not configured on the server.", 503, {
      code: "missing_openrouter_api_key",
    });
  }

  if (!model) {
    throw createAiError("AI model is not configured on the server.", 503, {
      code: "missing_openrouter_model",
    });
  }

  let response;
  try {
    response = await fetch(OPENROUTER_API_URL, {
      method: "POST",
      headers: getOpenRouterHeaders(),
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: prompt,
          },
        ],
      }),
    });
  } catch (cause) {
    throw createAiError("Unable to reach OpenRouter right now.", 502, {
      code: "openrouter_network_error",
      cause: cause instanceof Error ? cause.message : cause,
    });
  }

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    console.error("[ai] OpenRouter request failed:", {
      status: response.status,
      model,
      payload,
    });

    throw createAiError(
      payload?.error?.message || payload?.message || "OpenRouter request failed.",
      response.status,
      {
        code: "openrouter_request_failed",
        model,
        payload,
      }
    );
  }

  const reply = extractReplyText(payload);
  if (!reply) {
    throw createAiError("OpenRouter returned an empty response.", 502, {
      code: "openrouter_empty_response",
      model,
      payload,
    });
  }

  return { reply, model, payload };
}

module.exports = {
  generateOpenRouterReply,
  getOpenRouterApiKey,
  getOpenRouterModel,
};
