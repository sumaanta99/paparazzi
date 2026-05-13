/**
 * Optional WhatsApp delivery for anomaly alerts.
 *
 * Meta Cloud API: https://developers.facebook.com/docs/whatsapp/cloud-api
 * Twilio WhatsApp: https://www.twilio.com/docs/whatsapp
 *
 * Note: Meta often requires an approved *message template* for business-initiated
 * chats outside the 24h customer-care window. Set WHATSAPP_TEMPLATE_NAME (+ lang)
 * when plain text fails with policy errors.
 */

import type { Anomaly } from "./types.js";

const MAX_TEXT = 4090;

function normalizePhoneE164(digits: string): string {
  return digits.replace(/\D/g, "");
}

function buildAlertText(venueName: string, anomalies: Anomaly[], attribution?: string): string {
  const lines = anomalies.map((a) => `• [${a.severity}] ${a.code}: ${a.message}`);
  let t = `*Paparazzi* — ${venueName}\n\n${lines.join("\n")}`;
  if (attribution?.trim()) {
    t += `\n\n_Attribution_\n${attribution.trim()}`;
  }
  if (t.length > MAX_TEXT) return `${t.slice(0, MAX_TEXT - 20)}\n…(truncated)`;
  return t;
}

async function sendMetaCloudApi(params: {
  token: string;
  phoneNumberId: string;
  toDigits: string;
  body: string;
  templateName?: string;
  templateLang?: string;
  graphVersion: string;
}): Promise<void> {
  const url = `https://graph.facebook.com/${params.graphVersion}/${params.phoneNumberId}/messages`;
  let payload: Record<string, unknown>;

  if (params.templateName) {
    payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: params.toDigits,
      type: "template",
      template: {
        name: params.templateName,
        language: { code: params.templateLang ?? "en" },
        components: [
          {
            type: "body",
            parameters: [{ type: "text", text: params.body.slice(0, 1024) }],
          },
        ],
      },
    };
  } else {
    payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: params.toDigits,
      type: "text",
      text: { preview_url: false, body: params.body },
    };
  }

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Meta WhatsApp ${res.status}: ${errText.slice(0, 800)}`);
  }
}

export async function sendTwilioWhatsApp(toDigitsRaw: string, body: string): Promise<void> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_WHATSAPP_FROM;
  if (!accountSid || !authToken || !from) {
    throw new Error(
      "Missing Twilio env: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM (see .env.example)",
    );
  }
  await sendTwilio({ accountSid, authToken, from, toDigits: normalizePhoneE164(toDigitsRaw), body });
}

async function sendTwilio(params: {
  accountSid: string;
  authToken: string;
  from: string;
  toDigits: string;
  body: string;
}): Promise<void> {
  const auth = Buffer.from(`${params.accountSid}:${params.authToken}`).toString("base64");
  const from = params.from.startsWith("whatsapp:") ? params.from : `whatsapp:${params.from}`;
  const to = `whatsapp:+${params.toDigits.replace(/^\+/, "")}`;
  const body = new URLSearchParams({ From: from, To: to, Body: params.body });
  const url = `https://api.twilio.com/2010-04-01/Accounts/${params.accountSid}/Messages.json`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Twilio WhatsApp ${res.status}: ${errText.slice(0, 800)}`);
  }
}

type MetaCfg = {
  kind: "meta";
  token: string;
  phoneNumberId: string;
  to: string;
  templateName?: string;
  templateLang?: string;
  graphVersion: string;
};

type TwilioCfg = {
  kind: "twilio";
  accountSid: string;
  authToken: string;
  from: string;
  to: string;
};

function readMetaCfg(): MetaCfg | null {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const to = process.env.WHATSAPP_TO;
  if (!token || !phoneNumberId || !to) return null;
  return {
    kind: "meta",
    token,
    phoneNumberId,
    to,
    templateName: process.env.WHATSAPP_TEMPLATE_NAME || undefined,
    templateLang: process.env.WHATSAPP_TEMPLATE_LANG || undefined,
    graphVersion: process.env.WHATSAPP_GRAPH_API_VERSION ?? "v21.0",
  };
}

function readTwilioCfg(): TwilioCfg | null {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_WHATSAPP_FROM;
  const to = process.env.WHATSAPP_TO;
  if (!accountSid || !authToken || !from || !to) return null;
  return { kind: "twilio", accountSid, authToken, from, to };
}

export function getWhatsAppConfig(): MetaCfg | TwilioCfg | null {
  const explicit = (process.env.WHATSAPP_PROVIDER ?? "").toLowerCase();

  if (explicit === "meta") {
    const m = readMetaCfg();
    if (!m) console.warn("[paparazzi] WHATSAPP_PROVIDER=meta but WHATSAPP_ACCESS_TOKEN / PHONE_NUMBER_ID / TO incomplete");
    return m;
  }
  if (explicit === "twilio") {
    const t = readTwilioCfg();
    if (!t) console.warn("[paparazzi] WHATSAPP_PROVIDER=twilio but TWILIO_* / WHATSAPP_TO incomplete");
    return t;
  }

  return readMetaCfg() ?? readTwilioCfg();
}

export async function notifyWhatsApp(
  venueName: string,
  anomalies: Anomaly[],
  attribution?: string,
): Promise<void> {
  const cfg = getWhatsAppConfig();
  if (!cfg) return;

  const body = buildAlertText(venueName, anomalies, attribution);
  const toDigits = normalizePhoneE164(cfg.kind === "meta" ? cfg.to : cfg.to);

  try {
    if (cfg.kind === "meta") {
      await sendMetaCloudApi({
        token: cfg.token,
        phoneNumberId: cfg.phoneNumberId,
        toDigits,
        body,
        templateName: cfg.templateName,
        templateLang: cfg.templateLang,
        graphVersion: cfg.graphVersion,
      });
    } else {
      await sendTwilio({
        accountSid: cfg.accountSid,
        authToken: cfg.authToken,
        from: cfg.from,
        toDigits,
        body,
      });
    }
  } catch (e) {
    console.error("[paparazzi] WhatsApp send failed:", e instanceof Error ? e.message : e);
  }
}
