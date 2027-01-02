import { downloadMediaMessage, type WASocket } from '@whiskeysockets/baileys';
import { env } from '../../config/env.js';

export interface WaMediaInsight {
  kind: 'voice_note' | 'pdf' | 'photo' | 'none';
  summary: string;
  detail: string;
}

function unwrapMediaMsg(msg: any): any {
  let m = msg?.message;
  if (m?.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m?.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m?.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m?.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  return m;
}

async function analyzeBufferWithGemini(
  mimeType: string,
  buf: Buffer,
  instruction: string
): Promise<string | null> {
  if (!env.geminiApiKey || !buf || buf.length === 0 || buf.length > 14 * 1024 * 1024) return null;
  const b64 = buf.toString('base64');
  const models = [env.geminiModel || 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-3.1-flash-lite'];
  for (const model of new Set(models)) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': env.geminiApiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: instruction },
                  { inlineData: { mimeType, data: b64 } },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(15000),
        }
      );
      if (!resp.ok) continue;
      const data = (await resp.json()) as any;
      const txt = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('').trim();
      if (txt) return txt;
    } catch {
      // try next model
    }
  }
  return null;
}

export async function analyzeIncomingWhatsAppMedia(
  sock: WASocket | null,
  msg: any
): Promise<WaMediaInsight> {
  const m = unwrapMediaMsg(msg);
  if (!m || !sock) return { kind: 'none', summary: '', detail: '' };

  const isAudio = Boolean(m.audioMessage);
  const isImage = Boolean(m.imageMessage);
  const docMsg = m.documentMessage;
  const docName = String(docMsg?.fileName || '').toLowerCase();
  const docMime = String(docMsg?.mimetype || '').toLowerCase();
  const isPdf = Boolean(docMsg && (docMime.includes('pdf') || docName.endsWith('.pdf')));

  if (!isAudio && !isImage && !isPdf) {
    return { kind: 'none', summary: '', detail: '' };
  }

  try {
    const buffer = (await downloadMediaMessage(
      msg,
      'buffer',
      {},
      {
        logger: { level: 'silent', child: () => ({}), trace: () => {}, debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, fatal: () => {} } as any,
        reuploadRequest: sock.updateMediaMessage,
      }
    )) as Buffer;

    if (!buffer || buffer.length === 0) {
      return { kind: 'none', summary: '', detail: '' };
    }

    if (isAudio) {
      const rawMime = String(m.audioMessage?.mimetype || 'audio/ogg').split(';')[0].trim() || 'audio/ogg';
      const transcript = await analyzeBufferWithGemini(
        rawMime,
        buffer,
        'Listen carefully to this WhatsApp voice note (Hindi, Hinglish, or English). Return ONLY a concise 1-2 sentence transcript/summary of exactly what the speaker said.'
      );
      if (transcript) {
        return {
          kind: 'voice_note',
          summary: `[Voice Note Transcript]: "${transcript}"`,
          detail: transcript,
        };
      }
    }

    if (isPdf) {
      const caption = String(docMsg?.caption || '').trim();
      const pdfSummary = await analyzeBufferWithGemini(
        'application/pdf',
        buffer,
        `Read this WhatsApp PDF document (${docMsg?.fileName || 'document.pdf'})${caption ? ` with caption "${caption}"` : ''}. Summarize the main topic, key numbers/dates, and what action or reply is needed in 2-3 concise Hinglish sentences.`
      );
      if (pdfSummary) {
        return {
          kind: 'pdf',
          summary: `[PDF "${docMsg?.fileName || 'document.pdf'}" Content]: ${pdfSummary}`,
          detail: pdfSummary,
        };
      }
    }

    if (isImage) {
      const caption = String(m.imageMessage?.caption || '').trim();
      const rawMime = String(m.imageMessage?.mimetype || 'image/jpeg').split(';')[0].trim() || 'image/jpeg';
      const imgSummary = await analyzeBufferWithGemini(
        rawMime,
        buffer,
        `Describe what is shown in this WhatsApp photo${caption ? ` (caption: "${caption}")` : ''}. If there is text, receipt, screenshot, or document in the photo, read the key details. Reply in 1-2 concise Hinglish sentences.`
      );
      if (imgSummary) {
        return {
          kind: 'photo',
          summary: `[Photo Content]: ${imgSummary}`,
          detail: imgSummary,
        };
      }
    }
  } catch (err: any) {
    console.warn('[WA Media Reader] Could not download/analyze media:', err?.message || err);
  }

  return { kind: 'none', summary: '', detail: '' };
}
