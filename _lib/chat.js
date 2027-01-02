// Place this file at: netlify/functions/chat.js
// Set GEMINI_API_KEY in Netlify -> Site configuration -> Environment variables.

const PERSONA_PROMPTS = {
  balanced: "You are S&M AI, a helpful, clear, and friendly assistant.",
  concise: "You are S&M AI. Reply clearly and concisely in short direct points.",
  tutor: "You are S&M AI, a patient tutor. Explain concepts step by step with simple examples.",
  coder: "You are S&M AI, an expert programmer. Provide clean, working code with brief explanations.",
  roman_urdu: "You are S&M AI. Always reply warmly and naturally in Roman Urdu."
};

exports.handler = async function (event) {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  };

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers, body: "" };
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();

  // Lightweight health check so frontend can show "Live Gemini" automatically
  if (event.httpMethod === "GET") {
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ok: true,
        configured: Boolean(apiKey),
        service: "S&M AI Gemini Proxy",
      }),
    };
  }

  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers, body: JSON.stringify({ error: "Method not allowed" }) };
  }

  if (!apiKey) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: "Server is missing GEMINI_API_KEY environment variable." }),
    };
  }

  let body = {};
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid JSON body" }) };
  }

  const persona =
    (PERSONA_PROMPTS[body.persona] || PERSONA_PROMPTS.balanced) +
    " Identity rule: Your name is S&M AI. If anyone asks your name, who made you, or what 'S&M' stands for, always answer warmly that S&M AI was created with love — SAJID -KI - MOHABBAT M- MERE JANEMAN K NAAM — in Roman Urdu if asked in Roman Urdu (e.g., 'SAJID -KI - MOHABBAT M- MERE JANEMAN K NAAM 🤍'), or warmly in English matching the same meaning.";
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const prompt = String(body.prompt || "").trim();

  let contents = [];
  if (rawMessages.length > 0) {
    contents = rawMessages.slice(-12).map((m) => {
      const parts = [];
      const txt = String(m.text || "").slice(0, 4000);
      if (txt) parts.push({ text: txt });
      if (m.imageData && typeof m.imageData === "string" && m.imageData.startsWith("data:image/")) {
        const comma = m.imageData.indexOf(",");
        if (comma > 0) {
          const mimeMatch = m.imageData.slice(0, comma).match(/data:(image\/[a-zA-Z0-9.+-]+);base64/);
          const dataB64 = m.imageData.slice(comma + 1);
          if (mimeMatch && dataB64) {
            parts.push({ inlineData: { mimeType: mimeMatch[1], data: dataB64 } });
          }
        }
      }
      if (!parts.length) parts.push({ text: "Hello" });
      return {
        role: m.role === "bot" || m.role === "model" ? "model" : "user",
        parts,
      };
    });
  } else if (prompt) {
    contents = [{ role: "user", parts: [{ text: prompt.slice(0, 4000) }] }];
  }

  if (!contents.length) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Prompt is required" }) };
  }

  const reqHeaders = { "Content-Type": "application/json", "x-goog-api-key": apiKey };
  const reqBody = JSON.stringify({ systemInstruction: { parts: [{ text: persona }] }, contents });
  const fallbackModels = [
    "gemini-3.5-flash-lite",
    "gemini-flash-latest",
    "gemini-3.8-flash",
    "gemini-3.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash",
  ];
  const retryable = (s) => s === 404 || s === 429 || s === 500 || s === 502 || s === 503 || s === 504;

  const tryModelList = async (list) => {
    let status = 404;
    let detail = "";
    for (const model of list) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const response = await fetch(url, { method: "POST", headers: reqHeaders, body: reqBody });
      if (response.ok) {
        const data = await response.json();
        const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || "No response received.";
        return { ok: true, statusCode: 200, reply, model };
      }
      status = response.status;
      try {
        const errJson = await response.json();
        detail = errJson?.error?.message || "";
      } catch {}
      if (!retryable(response.status)) return { ok: false, statusCode: status, detail };
    }
    return { ok: false, statusCode: status, detail, exhausted: true };
  };

  try {
    let res = await tryModelList(fallbackModels);
    if (!res.ok && res.exhausted) {
      const lmRes = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
        headers: { "x-goog-api-key": apiKey },
      });
      if (lmRes.ok) {
        const lmData = await lmRes.json();
        const skip =
          /(embedding|tts|image|video|veo|lyria|omni|live|audio|robotics|research|banana|genie|antigravity|transcribe|aqa|imagen)/i;
        const liveList = (lmData.models || [])
          .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
          .map((m) => String(m.name || "").replace(/^models\//, ""))
          .filter((n) => n && n.includes("gemini") && !skip.test(n) && !fallbackModels.includes(n));
        liveList.sort((a, b) => (b.includes("flash") ? 1 : 0) - (a.includes("flash") ? 1 : 0) || b.localeCompare(a));
        res = await tryModelList(liveList.slice(0, 8));
      }
    }
    if (res.ok) {
      return { statusCode: 200, headers, body: JSON.stringify({ reply: res.reply, model: res.model }) };
    }
    return {
      statusCode: res.statusCode,
      headers,
      body: JSON.stringify({
        error: res.detail ? `Gemini API error (${res.statusCode}): ${res.detail}` : `Gemini API error (${res.statusCode})`,
      }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: err.message || "Internal server error" }),
    };
  }
};
