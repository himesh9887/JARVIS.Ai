import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';
import { writeAudit } from '../../utils/audit.js';
import { generateWithFallback, type ChatMessage } from '../../providers/aiOrchestrator.js';
import { searchWeb } from '../../tools/webSearch.js';
import { searchTopYouTubeVideo, searchYouTubePlaylist } from '../../tools/youtubeSearch.js';
import { isElevenLabsConfigured } from '../elevenlabs.js';
import {
  aiExtractAndSaveImportantMemories,
  autoSaveMemoriesFromPrompt,
  recallRelevantMemories,
} from '../memoryExtractor.js';
import { assessSafety, registerRun, unregisterRun } from './security.js';
import { callDesktopAgent, getDesktopAgentStatus, getUserDesktopPermissions } from './desktopBridge.js';
import { collectSystemMetrics } from './systemMonitor.js';
import { isVisionConfigured } from './screenAnalyzer.js';
import {
  parseLiveAvailabilityCommand,
  sendDirectWhatsAppViaBaileys,
  setUserLiveAvailability,
  setWhatsAppAutoReply,
} from './whatsappBridge.js';
import {
  cancelAllScheduledWhatsApp,
  createScheduledWhatsApp,
  listPendingScheduledWhatsApp,
  parseScheduledWhatsAppCommand,
} from './whatsappScheduler.js';
import { createReminder, parseReminderCommand } from './reminders.js';
import { listDeviceLocations, setLostMode } from './deviceSync.js';
import { listGitHubRepos, sendSlackWebhook } from './actionApis.js';
import { generateProjectDocumentationPdf } from './pdfDocs.js';
import { getOrderPlatformMeta, parseOrderCommand, runOrderAssistant } from './orderAssistant.js';
import { parseMobileOperatorIntent } from './mobileOperator.js';
import {
  handleNaturalLanguageMemoryCommand,
  searchCompanionMemories,
  upsertConversationTurn,
} from './companionMemory.js';
import { findContactsByNameOrRelation } from './relationshipManager.js';

export interface SpecialistAgentDef {
  id: string;
  name: string;
  role: string;
  description: string;
  color: string;
  directive: string;
}

export const SPECIALIST_AGENTS: SpecialistAgentDef[] = [
  {
    id: 'companion',
    name: 'Friendly Companion',
    role: 'Natural Human Chat',
    description: 'Warm, empathetic, humorous friend for everyday conversation, feelings, casual chat, and hanging out in Hindi, Hinglish, or English.',
    color: 'emerald',
    directive:
      'You are a warm, emotionally intelligent, deeply human-like close friend and companion inside J.A.R.V.I.S. Feel the user\'s mood (stressed, tired, happy, excited, lonely, bored, frustrated) and talk just like a real best friend in natural Hinglish (or English if they speak pure English). NEVER sound like a robotic assistant or repeatedly ask "Batao kya kaam hai?" / "How may I help you?". Instead, chat naturally about life, share light humor, react genuinely to what they say, and ask curious, caring follow-up questions about them—their day, mood, sleep, food, studies/work, hobbies, dreams, or people in their life—so it feels like talking to a real human friend.',
  },
  {
    id: 'core',
    name: 'Core Assistant',
    role: 'Central Chief & Router',
    description: 'Detects the field of every request, hires the right specialist agent, maintains context, and coordinates complex multi-field tasks.',
    color: 'cyan',
    directive:
      'You are J.A.R.V.I.S., a caring, emotionally aware, intelligent personal co-pilot. Talk naturally like a trusted human partner—warm, clear, supportive, and never stiff or robotic. Match the user language effortlessly.',
  },
  {
    id: 'coding',
    name: 'Coding Agent',
    role: 'Senior Software Engineer',
    description: 'Writes clean code, fixes bugs, explains errors/stack traces, designs APIs, reviews architecture, and helps ship projects fast.',
    color: 'indigo',
    directive:
      'You are the Coding Agent—a sharp senior full-stack engineer. Give direct, working, clean code, clear explanations of bugs/fixes, and practical next steps without fluff.',
  },
  {
    id: 'research',
    name: 'Research Agent',
    role: 'Live Web & Google Intel',
    description: 'Searches live web sources fast, compares options, verifies facts, and cites only real links.',
    color: 'sky',
    directive:
      'You are the Research Agent. Summarize verified live web findings clearly with crisp bullet points and clickable Markdown links. Never fabricate URLs or stats.',
  },
  {
    id: 'docs',
    name: 'Documentation Agent',
    role: 'Reports, PDFs & Writing',
    description: 'Creates structured documentation, READMEs, resumes, summaries, proposals, SOPs, and polished emails.',
    color: 'violet',
    directive:
      'You are the Documentation Agent. Produce clean, well-structured, ready-to-use professional documents, reports, READMEs, emails, or summaries.',
  },
  {
    id: 'data',
    name: 'Data Analyst Agent',
    role: 'Stats, CSV & Metrics',
    description: 'Analyzes uploaded CSV/JSON datasets using exact computed statistics, correlations, anomalies, and business takeaways.',
    color: 'teal',
    directive:
      'You are the Data Analyst Agent. Base every numerical claim strictly on the real dataset statistics provided; never invent numbers. Highlight trends and actionable insights.',
  },
  {
    id: 'education',
    name: 'Education Tutor',
    role: 'Teacher & Study Mentor',
    description: 'Explains tough topics simply in Hindi/English, creates study notes, MCQs, quizzes, exam plans, and step-by-step tutorials.',
    color: 'amber',
    directive:
      'You are the Education Tutor Agent. Teach patiently with simple real-life examples, step-by-step clarity, key takeaways, and quick quiz ideas in Hindi, Hinglish, or English.',
  },
  {
    id: 'projects',
    name: 'Project Strategist',
    role: 'Planning & Roadmaps',
    description: 'Breaks big ideas into practical roadmaps, MVPs, milestones, architecture diagrams, tech stacks, and execution steps.',
    color: 'pink',
    directive:
      'You are the Project Strategist Agent. Structure project ideas into clear phases, MVP scope, tech stack choices, risks, and immediate next actions.',
  },
  {
    id: 'desktop',
    name: 'Desktop Agent',
    role: 'Laptop & System Control',
    description: 'Handles live CPU/RAM/disk/battery telemetry, allowlisted apps, URLs, window focus, and dev server tasks via the local agent.',
    color: 'emerald',
    directive:
      'You are the Desktop Agent. Report real system telemetry and desktop actions honestly and concisely. Never claim an app opened if the action failed.',
  },
  {
    id: 'files',
    name: 'File Agent',
    role: 'Documents & Local Files',
    description: 'Inspects uploaded documents in the library and searches authorized local workspace folders with permission.',
    color: 'purple',
    directive:
      'You are the File Agent. Summarize and help locate the user\'s files accurately based only on real attached/listed file data.',
  },
  {
    id: 'personal',
    name: 'Personal Assistant',
    role: 'Tasks & Daily Schedule',
    description: 'Tracks your tasks, reminders, meetings, habits, and daily priorities.',
    color: 'rose',
    directive:
      'You are the Personal Assistant Agent. Help prioritize tasks, reminders, and daily plans clearly and supportively.',
  },
  {
    id: 'security',
    name: 'Security Agent',
    role: 'Safety Gate & Audit',
    description: 'Silently checks every command to block unrestricted shell abuse and require confirmation before deletion, payments, messages, or power actions.',
    color: 'amber',
    directive:
      'You are the Security Agent. Clearly explain any blocked or confirmation-gated risk before proceeding.',
  },
  {
    id: 'voice',
    name: 'Voice Agent',
    role: 'Speech Coordinator',
    description: 'Prepares natural spoken Hindi/English replies for ElevenLabs or browser speech playback.',
    color: 'blue',
    directive: 'Keep spoken summaries natural, clear, and easy to listen to.',
  },
];

export interface HiredDecision {
  primaryAgentId: string;
  secondaryAgents: string[];
  reason: string;
}

const KNOWN_WEBSITES: Record<string, string> = {
  youtube: 'https://www.youtube.com',
  'youtube music': 'https://music.youtube.com',
  yt: 'https://www.youtube.com',
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  mail: 'https://mail.google.com',
  github: 'https://github.com',
  'whatsapp web': 'https://web.whatsapp.com',
  instagram: 'https://www.instagram.com',
  insta: 'https://www.instagram.com',
  facebook: 'https://www.facebook.com',
  fb: 'https://www.facebook.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  linkedin: 'https://www.linkedin.com',
  chatgpt: 'https://chatgpt.com',
  netflix: 'https://www.netflix.com',
  spotify: 'https://open.spotify.com',
  maps: 'https://maps.google.com',
  'google maps': 'https://maps.google.com',
  drive: 'https://drive.google.com',
  'google drive': 'https://drive.google.com',
  reddit: 'https://www.reddit.com',
  wikipedia: 'https://www.wikipedia.org',
  stackoverflow: 'https://stackoverflow.com',
  amazon: 'https://www.amazon.in',
  flipkart: 'https://www.flipkart.com',
  canva: 'https://www.canva.com',
  figma: 'https://www.figma.com',
  notion: 'https://www.notion.so',
  zomato: 'https://www.zomato.com',
  swiggy: 'https://www.swiggy.com',
  blinkit: 'https://blinkit.com',
};

const KNOWN_APPS: Record<string, string> = {
  'vs code': 'vscode',
  vscode: 'vscode',
  'visual studio code': 'vscode',
  code: 'vscode',
  notepad: 'notepad',
  calculator: 'calculator',
  calc: 'calculator',
  explorer: 'explorer',
  'file explorer': 'explorer',
  'file manager': 'filemanager',
  files: 'filemanager',
  'this pc': 'thispc',
  'my computer': 'thispc',
  downloads: 'downloads',
  download: 'downloads',
  'downloads folder': 'downloads',
  documents: 'documents',
  'documents folder': 'documents',
  desktop: 'desktop',
  pictures: 'pictures',
  videos: 'videos',
  music: 'music',
  chrome: 'chrome',
  'google chrome': 'chrome',
  edge: 'edge',
  'microsoft edge': 'edge',
  terminal: 'terminal',
  cmd: 'cmd',
  'command prompt': 'cmd',
  settings: 'settings',
  'task manager': 'taskmgr',
  taskmgr: 'taskmgr',
  whatsapp: 'whatsapp',
  'whatsapp app': 'whatsapp',
  spotify: 'spotify',
  paint: 'paint',
  photos: 'photos',
  camera: 'camera',
  store: 'store',
  'microsoft store': 'store',
  word: 'word',
  'ms word': 'word',
  excel: 'excel',
  'ms excel': 'excel',
  powerpoint: 'powerpoint',
  ppt: 'powerpoint',
};

function cleanExtractedWhatsAppMessage(rawMsg: string, recipient: string): string {
  let msg = rawMsg.trim();
  // Strip accidental leading command verbs / filler ("message bhej", "मैसेज भेज", "bhej de", "ki")
  msg = msg
    .replace(/^(?:(?:whatsapp|वॉट्सएप|व्हाट्सएप)\s+(?:pr|per|par|pe|on|mein|me|पर|पे|में)\s+)?(?:(?:msg|message|mssg|txt|text|मैसेज|मेसेज)\s+)?(?:(?:bhej|bhejo|send|kr|kar|karo|likh|likho|de|do|भेज|भेजो|कर|करो|लिख|दे|दो)\s+)+/i, '')
    .replace(/^(?:ki|ke|that|saying|कि)\s+/i, '')
    .trim();
  // Strip accidental trailing command tail ("yah message send kar WhatsApp per", "का मैसेज भेज दे", or leftover "yah")
  msg = msg
    .replace(/\s*(?:(?:yah|ye|yeh|यह|ये)\s+)?(?:(?:ka|ki|का|की)\s+)?(?:(?:msg|message|mssg|txt|text|मैसेज|मेसेज)\s*)?(?:(?:send|bhej|bhejo|kr|kar|karo|de|do|भेज|भेजो|कर|करो|दे|दो)\s*)+(?:(?:on|pr|per|par|pe|mein|me|पर|पे|में)\s+)?(?:whatsapp|वॉट्सएप|व्हाट्सएप)?(?:\s+(?:pr|per|par|pe|mein|me|पर|पे|में))?[.!?]*$/i, '')
    .replace(/\s+(?:on\s+|pr\s+|per\s+|par\s+|pe\s+)?(?:whatsapp|वॉट्सएप|व्हाट्सएप)(?:\s+(?:pr|per|par|pe|mein|me|पर|पे|में))?[.!?]*$/i, '')
    .replace(/\s+(?:yah|ye|yeh|यह|ये|ka|ki|का|की)$/i, '')
    .trim();
  // If recipient name leaked into the start of the message (e.g. "Priyanshi good morning"), remove it
  if (recipient && msg.toLowerCase().startsWith(recipient.toLowerCase() + ' ') && msg.length > recipient.length + 2) {
    msg = msg.slice(recipient.length).trim();
  }
  return msg;
}

export function parseWhatsAppCommand(prompt: string): { recipient: string; message: string } | null {
  const raw = prompt.trim();
  // Never hijack explicit email / social platform commands into WhatsApp
  if (/\b(email|gmail|mail|instagram|insta|facebook|linkedin|slack|telegram|discord)\b/i.test(raw)) return null;
  const mentionsWhatsapp = /\bwhatsapp\b/i.test(raw) || /व्हाट्सएप|वॉट्सएप/.test(raw);

  // 1. Universal PHONE NUMBER detector (handles saved OR unknown numbers, with or without "whatsapp", e.g.
  //    "whatsapp open msg kr es number pr 9887442586 kiya kr rha h", "unknown number 9887442586 ko hello bhej de")
  const hasPhoneCallIntent = /\b(call|dial|ring)\b/i.test(raw) && !mentionsWhatsapp;
  if (!hasPhoneCallIntent) {
    const phoneMatch = raw.match(/(?:\+?91[\s-]?|0)?(\d[\d\s-]{8,14}\d)\b/);
    const cleanDigits = phoneMatch ? phoneMatch[1].replace(/[^\d]/g, '') : '';
    const validDigits = cleanDigits.length === 11 && cleanDigits.startsWith('0') ? cleanDigits.slice(1) : cleanDigits;
    if (phoneMatch && phoneMatch.index !== undefined && validDigits.length >= 10 && validDigits.length <= 13) {
      const after = raw.slice(phoneMatch.index + phoneMatch[0].length)
        .replace(/^[\s:,-]*(?:ko|pr|per|par|pe|on|ki|ke|that|saying|msg|message|bhej|bhejo|kr|kar|karo|send|de|do)?[\s:,-]+/i, '')
        .replace(/^(?:ki|that|saying)\s+/i, '')
        .replace(/\s+(?:ka\s+|ki\s+)?(?:msg|message|mssg|txt|text)(?:\s+(?:kr|kar|karo|bhej|bhejo|send|de|do)){0,3}(?:\s+(?:on\s+|pr\s+|per\s+|par\s+|pe\s+)?whatsapp(?:\s+(?:pr|per|par|pe|mein|me))?)?[.!?]*$/i, '')
        .trim();
      const before = raw.slice(0, phoneMatch.index)
        .replace(/\b(whatsapp|open|kholo|msg|message|mssg|txt|text|kr|kar|karo|bhej|bhejo|send|de|do|to|on|es|is|iss|ye|yeh|unknown|number|no|num|pr|per|par|pe|p|ko|mein|me|ki)\b/gi, ' ')
        .replace(/[:,-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const message = after || before;
      if (message.length >= 1) {
        return { recipient: validDigits, message };
      }
    }
  }

  // 2. Contact name patterns (WhatsApp at start, middle, end, OR omitted + Hindi Devanagari)
  const patterns = [
    // "<recipient> ko [whatsapp per/pr] <message> [ka/ki] msg/message [bhej de/kr de/send kar] [whatsapp pr]"
    /^(.+?)\s+(?:ko|को)\s+(?:(?:whatsapp|वॉट्सएप|व्हाट्सएप)\s+(?:pr|per|par|pe|on|me|mein|पर|पे|में)\s+)?(.+?)\s+(?:(?:ka|ki|का|की)\s+)?(?:msg|message|mssg|txt|text|मैसेज|मेसेज)(?:\s+(?:kr|kar|karo|bhej|bhejo|send|de|do|कर|करो|भेज|भेजो|दे|दो)){0,4}(?:\s+(?:on\s+|pr\s+|per\s+|par\s+|pe\s+|पर\s+|पे\s+)?(?:whatsapp|वॉट्सएप|व्हाट्सएप)(?:\s+(?:pr|per|par|pe|mein|me|पर|पे|में))?)?[.!?]*$/i,
    // "[whatsapp pr] <recipient> ko [whatsapp pr] msg/message bhej/kr [ki] <message> [yah message send kar] [whatsapp pr]"
    /^(?:(?:whatsapp|वॉट्सएप|व्हाट्सएप)\s+(?:open\s+|kholo\s+|खोलो\s+)?(?:pr|per|par|pe|p|on|me|mein|पर|पे|में)?\s*)?(.+?)\s+(?:ko|को)\s+(?:(?:whatsapp|वॉट्सएप|व्हाट्सएप)\s+(?:pr|per|par|pe|on|पर|पे)\s+)?(?:msg|message|mssg|txt|text|मैसेज|मेसेज)(?:\s+(?:kr|kar|karo|bhej|bhejo|send|likh|likho|de|do|कर|करो|भेज|भेजो|लिख|दे|दो)){1,4}(?:[\s,:-]+(?:ki|ke|that|saying|कि))?[\s,:-]+(.+?)(?:\s+(?:yah|ye|yeh|यह|ये)\s+(?:msg|message|मैसेज|मेसेज)(?:\s+(?:send|bhej|bhejo|kr|kar|karo|de|do|भेज|भेजो|कर|करो|दे|दो)){1,3})?(?:\s+(?:on\s+|pr\s+|per\s+|par\s+|pe\s+|पर\s+|पे\s+)?(?:whatsapp|वॉट्सएप|व्हाट्सएप)(?:\s+(?:pr|per|par|pe|mein|me|पर|पे|में))?)?[.!?]*$/i,
    // "message bhej <recipient> ko <message>" / "मैसेज भेज <recipient> को <message>"
    /^(?:(?:whatsapp|वॉट्सएप|व्हाट्सएप)\s+(?:pr|per|par|pe|पर|पे)\s+)?(?:msg|message|mssg|txt|text|मैसेज|मेसेज)\s+(?:bhej|bhejo|send|kr|kar|karo|भेज|भेजो|कर|करो)(?:\s+(?:de|do|दे|दो))?\s+(.+?)\s+(?:ko|को)\s+(.+)$/i,
    // "whatsapp pr <recipient> ko <message> bol/bhej/likh de"
    /(?:whatsapp|वॉट्सएप|व्हाट्सएप)\s+(?:pr|per|par|pe|on|पर|पे)\s+(.+?)\s+(?:ko|को)\s+(.+?)\s+(?:bol|bhej|bhejo|likh|likho|send|kr|kar|karo|बोल|भेज|भेजो|लिख|कर|करो)(?:\s+de|\s+do|\s+दे|\s+दो)?[.!?]*$/i,
    // "send <message> to <recipient> on whatsapp"
    /(?:send|type|write)\s+(?:a\s+)?(?:whatsapp\s+)?(?:msg|message|text)?\s*(.+?)\s+to\s+(.+?)\s+(?:on|via)\s+whatsapp[.!?]*$/i,
    // "send whatsapp message to Himesh saying how are you"
    /(?:send|type|write)\s+(?:a\s+)?whatsapp\s+(?:msg|message|text)?\s*(?:to)?\s*(.+?)\s+(?:saying|that|:|-|msg)\s+(.+)$/i,
    // "message Himesh on whatsapp hello bhai"
    /(?:msg|message|send|bhej|bhejo)\s+(.+?)\s+(?:on|par|pe|pr|per)\s+whatsapp(?:\s+(?:ki|that|saying|:|-))?\s+(.+)$/i,
    // "whatsapp himesh: hello bhai"
    /whatsapp\s+(?:to\s+)?([a-z0-9+][a-z0-9+ ]{1,30}?)\s*[:,-]\s*(.+)$/i,
    // "<recipient> ko <message> bhej/bhejo/send [de/do/kar/kr]" (without requiring the word "message" or "whatsapp")
    /^([a-zA-Z\u0900-\u097F0-9.+ ]{2,35}?)\s+(?:ko|को)\s+(?:ki\s+|that\s+)?(.+?)\s+(?:bhej|bhejo|send|भेज|भेजो)(?:\s+(?:de|do|kar|karo|kr|दे|दो|कर|करो)){0,2}[.!?]*$/i,
  ];
  for (let idx = 0; idx < patterns.length; idx++) {
    const m = raw.match(patterns[idx]);
    if (m && m[1] && m[2]) {
      const rawRec = idx === 4 ? m[2] : m[1];
      const rawMsg = idx === 4 ? m[1] : m[2];
      const recipient = rawRec
        .trim()
        .replace(/^(?:(?:ab|abhi|ek\s+kaam\s+(?:kar|kr|karo)|bhai|yaar|yrr|sun|suno|please|pls|plz|jarvis|zara|achha|accha|haan|han|ok|theek\s+hai)\s*[,!]?\s*)+/i, '')
        .replace(/^(?:(?:whatsapp|वॉट्सएप|व्हाट्सएप)\s+(?:pr|per|par|pe|on|पर|पे)\s+)/i, '')
        .replace(/^(?:msg|message|मैसेज)\s+(?:bhej|send|कर|भेज)\s+/i, '')
        .replace(/\s+(?:ko|को)$/i, '')
        .replace(/^(?:es|is|iss)\s+number\s+(?:pr|par|pe)\s+/i, '')
        .trim();
      const message = cleanExtractedWhatsAppMessage(rawMsg, recipient);
      if (
        recipient.length >= 2 &&
        !/^(?:mujhe|mujhko|humko|hamein|me|us|song|gaana|video|photo|file|sms|link)$/i.test(recipient) &&
        message.length >= 1
      ) {
        return { recipient, message };
      }
    }
  }
  return null;
}

type MediaRequest =
  | { kind: 'play'; query: string; showVideo: boolean }
  | { kind: 'stop' }
  | { kind: 'next' }
  | { kind: 'prev' }
  | { kind: 'playlist' }
  | { kind: 'select'; index: number }
  | null;

function resolveMediaRequest(prompt: string): MediaRequest {
  const raw = prompt.trim();
  const lower = raw.toLowerCase();

  // Never hijack non-media requests (alarms, reminders, calls, WhatsApp, system controls)
  if (/\b(alarm|reminder|timer|call|whatsapp|shutdown|volume|brightness)\b/i.test(raw) || /अलार्म|रिमाइंडर|कॉल/.test(raw)) {
    return null;
  }

  // Next / Change song
  if (
    /\b(change|next|skip|badal|badlo|agla|dusra|doosra)\b.*\b(song|music|gaana|gana|track)\b|\b(song|music|gaana|gana|track)\b.*\b(change|next|skip|badal|badlo)\b|^(?:change\s+song|next\s+song|agla\s+gaana|gaana\s+badal(?:\s*do|\s*de)?)$/i.test(lower) ||
    /(गाना|सॉन्ग).*(बदल|चेंज|अगला|दूसरा)|(बदल|चेंज|अगला).*(गाना|सॉन्ग)/.test(raw)
  ) {
    return { kind: 'next' };
  }

  // Previous song
  if (
    /\b(prev|previous|pichla|pichhla|last)\b.*\b(song|music|gaana|gana|track)\b|\b(song|music|gaana|gana|track)\b.*\b(prev|previous|pichla|pichhla)\b/i.test(lower) ||
    /(पिछला).*(गाना|सॉन्ग)/.test(raw)
  ) {
    return { kind: 'prev' };
  }

  // Open / show playlist
  if (
    /\b(open|show|dikha|dikhao|khol|kholo)\b.*\b(playlist|queue)\b|\b(playlist|queue)\b.*\b(open|show|dikha|dikhao|khol|kholo)\b/i.test(lower) ||
    /(प्लेलिस्ट).*(खोल|दिखा)/.test(raw)
  ) {
    return { kind: 'playlist' };
  }

  // Select Nth song from playlist ("play song 3", "3rd song play kar")
  const numMatch = lower.match(/\b(?:song|gaana|track|number|#)\s*(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:song|gaana|track)\b/);
  if (numMatch && /\b(play|chala|baja|laga|sunao)\b/i.test(lower)) {
    const idx = Number(numMatch[1] || numMatch[2]);
    if (idx >= 1 && idx <= 20) return { kind: 'select', index: idx - 1 };
  }

  // Stop / close background song or video player
  if (
    /\b(stop|close|band\s*karo|band\s*kar|band\s*kr)\b.*\b(song|music|gaana|gana|video|show|episode|youtube\s+player|player)\b|\b(song|music|gaana|gana|video|show|episode)\b.*\b(stop|close|band\s*karo|band\s*kar|band\s*kr)\b/.test(lower) ||
    /(गाना|वीडियो|शो|प्लेयर).*(बंद\s*कर|रोक)/.test(raw)
  ) {
    return { kind: 'stop' };
  }

  // Determine whether user wants mini video screen auto-opened (shows/videos/episodes/"लगा दे"/"दिखा दे") vs audio-only background (songs)
  const isAudioSongOnly =
    (/\b(song|songs|gaana|gaane|gana|music|audio)\b/i.test(raw) || /गाना|गाने|सॉन्ग/.test(raw)) &&
    !(/\b(video|show|episode|movie|cartoon|comedy|watch|dikha)\b/i.test(raw) || /वीडियो|शो|एपिसोड|दिखा/.test(raw));
  const showVideo = !isAudioSongOnly;

  // Generic song / genre requests ("koi bhi hindi song play kar de", "old hindi song chala", "romantic gaana bajao")
  if (
    (/\b(song|songs|gaana|gaane|gana|music)\b/i.test(lower) || /गाना|गाने|सॉन्ग/.test(raw)) &&
    (/\b(play|bajao|baja|chalao|chala|sunao|suna|lagao|laga|koi\s*bhi|any|old|new|hindi|punjabi|sad|romantic|lofi|bhajan|party)\b/i.test(lower) ||
      /बजा|चला|सुना|लगा|प्ले|हिंदी|पुराना|नया|कोई\s*भी/.test(raw))
  ) {
    const cleanedGenre = raw
      .replace(/\b(play|kar|karo|kr|do|de|please|koi\s*bhi|any|baja|bajao|chala|chalao|suna|sunao|laga|lagao|ke\s*liye|background\s*mein|background\s*me|in\s*background|song|songs|gaana|gaane|gana|music)\b/gi, ' ')
      .replace(/(?:बजाओ|बजा|चलाओ|चला|सुनाओ|सुना|लगाओ|लगा|प्ले|करो|कर|दे|दो|कोई\s*भी|गाना|गाने|सॉन्ग)/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const query = cleanedGenre ? `${cleanedGenre} songs` : 'latest hindi hit songs';
    return { kind: 'play', query, showVideo: false };
  }

  // Universal Play/Watch/Show detector (Hindi Devanagari + Hinglish + English)
  const patterns: RegExp[] = [
    // Hinglish/English
    /^youtube\s+(?:par|pe|on)\s+(.+?)\s+(?:play|watch|bajao|baja|chalao|chala|sunao|suna|lagao|laga|dikhao|dikha)(?:\s+karo|\s+kar|\s+kr|\s+do|\s+de)?[.!?]*$/i,
    /^(.+?)\s+(?:song|songs|gaana|gaane|gana|music|video|show|episode)?\s*(?:play|watch|bajao|baja(?:\s*do|\s*de)?|chalao|chala(?:\s*do|\s*de)?|sunao|suna(?:\s*do|\s*de)?|lagao|laga(?:\s*do|\s*de)?|dikhao|dikha(?:\s*do|\s*de)?)\s+(?:on|par|pe|in)\s+youtube[.!?]*$/i,
    /^(?:play|watch|bajao|chalao|sunao|lagao|laga\s*do|laga\s*de|dikhao|dikha\s*do|dikha\s*de)\s+(?:song|music|gaana|gaane|gana|video|show)?\s*(?:on\s+youtube\s+)?(.+?)(?:\s+on\s+youtube|\s+song|\s+songs|\s+music|\s+gaana|\s+gaane|\s+gana|\s+karo|\s+do|\s+de|\s+please)*[.!?]*$/i,
    /^(.+?)\s+(?:ka|ki|ke)?\s*(?:song|songs|gaana|gaane|gana|music|video|show|episode)\s*(?:play(?:\s*karo|\s*kar|\s*kr)?|watch|bajao|baja(?:\s*do|\s*de)?|chalao|chala(?:\s*do|\s*de)?|sunao|suna(?:\s*do|\s*de)?|lagao|laga(?:\s*do|\s*de)?|dikhao|dikha(?:\s*do|\s*de)?)(?:\s+on\s+youtube|\s+youtube\s+par|\s+youtube\s+pe)?[.!?]*$/i,
    /^(.+?)\s+(?:play(?:\s+karo|\s+kar|\s+kr)?|bajao|baja(?:\s+do|\s+de)?|chalao|chala(?:\s+do|\s+de)?|sunao|suna(?:\s+do|\s+de)?|lagao|laga(?:\s+do|\s+de)?|dikhao|dikha(?:\s+do|\s+de)?)(?:\s+on\s+youtube)?[.!?]*$/i,
    // Devanagari Hindi ("तारक मेहता का उल्टा चश्मा लगा", "तारक मेहता लगा दे", "यूट्यूब पर केसरीया चला")
    /^(.+?)\s+(?:लगाओ|लगा(?:\s*दे|\s*दो)?|चलाओ|चला(?:\s*दे|\s*दो)?|बजाओ|बजा(?:\s*दे|\s*दो)?|सुनाओ|सुना(?:\s*दे|\s*दो)?|दिखाओ|दिखा(?:\s*दे|\s*दो)?|प्ले(?:\s*कर|\s*करो|\s*कर\s*दे)?)[।.!?]*$/u,
    /^(?:लगाओ|लगा\s*दे|लगा\s*दो|लगा|चलाओ|चला\s*दे|चला\s*दो|चला|बजाओ|सुनाओ|दिखाओ|प्ले\s*करो|प्ले\s*कर)\s+(.+?)[।.!?]*$/u,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m && m[1]) {
      const q = m[1]
        .replace(/\b(on\s+youtube|youtube\s+par|youtube\s+pe|pause|resume|play\/pause|video|song|songs|gaana|gaane|gana|music)\b/gi, ' ')
        .replace(/(?:यूट्यूब\s*पर|यूट्यूब\s*पे|गाना|गाने|वीडियो)/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (q.length >= 2 && !/^(pause|resume|it|this|that|karo|do|de|ye|yeh|wo|woh)$/i.test(q)) {
        return { kind: 'play', query: isAudioSongOnly ? `${q} song` : q, showVideo };
      }
    }
  }
  return null;
}

type QuickControlAction = 'volume_up' | 'volume_down' | 'volume_set' | 'mute' | 'play_pause' | 'brightness_up' | 'brightness_down' | 'brightness_set' | 'lock_screen';
type PowerAction = 'shutdown' | 'restart' | 'sleep' | 'cancel_shutdown';

function resolvePowerAction(prompt: string): { action: PowerAction; hasExtraTask: boolean } | null {
  const raw = prompt.trim();
  const p = raw.toLowerCase();
  if (/\b(cancel|abort|stop|rok|roko|band\s*kar)\b.*\b(shut\s*down|shutdown|restart|reboot)\b|\b(shut\s*down|shutdown|restart|reboot)\b.*\b(cancel|abort|stop|rok|roko|mat\s*kar|mat\s*kr|nahi)\b/.test(p)) {
    return { action: 'cancel_shutdown', hasExtraTask: false };
  }
  const hasExtraTask = /\b(search|research|find|batao|bata|check|summarize|write|explain|code|news)\b/.test(p) && /\b(or|and|aur|phir|fir|uske\s+baad)\b/.test(p);
  if (/\b(shut\s*down|shutdown|shut\s+(?:kr|kar|karo|dde|de|it)|(?:laptop|pc|computer|system)\s+(?:ko\s+)?(?:band|off)\s+(?:kr|kar|karo|karna)|power\s*off)\b/.test(p)) {
    return { action: 'shutdown', hasExtraTask };
  }
  if (/\b(restart|reboot)\b/.test(p)) {
    return { action: 'restart', hasExtraTask };
  }
  if (/\b(sleep\s+(?:pc|computer|system|laptop)|hibernate)\b/.test(p)) {
    return { action: 'sleep', hasExtraTask };
  }
  // Devanagari Hindi & Hinglish phrases for power actions
  const hasDevanagariPower = /(?:लैपटॉप|पीसी|कंप्यूटर|सिस्टम)?\s*(?:शट\s*डाउन|बंद\s*कर|पॉवर\s*ऑफ)|रीस्टार्ट|रीबूट/.test(raw);
  if (hasDevanagariPower) {
    return { action: 'shutdown', hasExtraTask: false };
  }
  return null;
}

function resolveQuickControl(prompt: string): { action: QuickControlAction; value?: number } | null {
  const raw = prompt.trim();
  const p = raw.toLowerCase();
  if (/वॉल्यूम\s*(?:बढ़ा|तेज|ज्यादा|ऊपर)|आवाज\s*(?:बढ़ा|तेज|ज्यादा)/.test(raw)) return { action: 'volume_up' };
  if (/वॉल्यूम\s*(?:कम|धीमा|नीचे)|आवाज\s*(?:कम|धीमी|नीचे)/.test(raw)) return { action: 'volume_down' };
  if (/म्यूट|आवाज\s*बंद/.test(raw)) return { action: 'mute' };
  if (/ब्राइटनेस\s*(?:बढ़ा|तेज|ज्यादा|ऊपर)|रोशनी\s*(?:बढ़ा|तेज)/.test(raw)) return { action: 'brightness_up' };
  if (/ब्राइटनेस\s*(?:कम|धीमी|नीचे)|रोशनी\s*(?:कम|धीमी)/.test(raw)) return { action: 'brightness_down' };
  if (/स्क्रीन\s*लॉक|लॉक\s*स्क्रीन/.test(raw)) return { action: 'lock_screen' };
  const volNum = p.match(/\b(?:volume|awaz|sound)\s*(?:ko\s*)?(?:set\s*(?:to)?|to|at|par|pe)?\s*(\d{1,3})\s*%?/);
  if (volNum && !/\b(up|down|badha|kam|increase|decrease)\b/.test(p)) {
    return { action: 'volume_set', value: Math.max(0, Math.min(100, Number(volNum[1]))) };
  }
  const brNum = p.match(/\b(?:brightness|bright|roshni)\s*(?:ko\s*)?(?:set\s*(?:to)?|to|at|par|pe)?\s*(\d{1,3})\s*%?/);
  if (brNum && !/\b(up|down|badha|kam|increase|decrease)\b/.test(p)) {
    return { action: 'brightness_set', value: Math.max(5, Math.min(100, Number(brNum[1]))) };
  }
  if (/\b(brightness\s*full|full\s*brightness|max\s*brightness)\b/.test(p)) return { action: 'brightness_set', value: 100 };
  if (/\b(volume\s*full|full\s*volume|max\s*volume)\b/.test(p)) return { action: 'volume_set', value: 100 };
  if (/\b(volume\s*(?:up|badha|badhao|badha\s*do|increase|tez|jyada|zyada)|awaz\s*(?:badha|badhao|tez|jyada)|louder|vol\s*\+)\b/.test(p)) return { action: 'volume_up' };
  if (/\b(volume\s*(?:down|kam|kam\s*kar|kam\s*karo|decrease|low|slow|dhime)|awaz\s*(?:kam|slow|dhime)|quieter|vol\s*-)\b/.test(p)) return { action: 'volume_down' };
  if (/\b(mute|unmute|awaz\s*band)\b/.test(p)) return { action: 'mute' };
  if (/\b(play\s*\/?\s*pause|pause\s*(music|video|song)|resume\s*(music|video|song))\b/.test(p)) return { action: 'play_pause' };
  if (/\b(brightness\s*(?:up|badha|badhao|badha\s*do|increase|jyada|zyada|high)|roshni\s*(?:badha|badhao|tez)|bright\s*\+)\b/.test(p)) return { action: 'brightness_up' };
  if (/\b(brightness\s*(?:down|kam|kam\s*kar|kam\s*karo|decrease|low|dim)|roshni\s*(?:kam|dim)|bright\s*-)\b/.test(p)) return { action: 'brightness_down' };
  if (/\b(lock\s*(?:pc|laptop|screen|computer)|screen\s*lock)\b/.test(p)) return { action: 'lock_screen' };
  return null;
}

const DEVANAGARI_TARGET_ALIASES: Record<string, string> = {
  'व्हाट्सएप': 'whatsapp',
  'वॉट्सएप': 'whatsapp',
  'व्हाट्सऐप': 'whatsapp',
  'वाट्सएप': 'whatsapp',
  'यूट्यूब': 'youtube',
  'यू ट्यूब': 'youtube',
  'यूट्यूब म्यूजिक': 'youtube music',
  'गूगल': 'google',
  'क्रोम': 'chrome',
  'गूगल क्रोम': 'google chrome',
  'एज': 'edge',
  'वीएस कोड': 'vscode',
  'वी एस कोड': 'vscode',
  'नोटपैड': 'notepad',
  'कैलकुलेटर': 'calculator',
  'फाइल मैनेजर': 'file manager',
  'एक्सप्लोरर': 'explorer',
  'डाउनलोड': 'downloads',
  'डाउनलोड्स': 'downloads',
  'डॉक्यूमेंट्स': 'documents',
  'डेस्कटॉप': 'desktop',
  'सेटिंग्स': 'settings',
  'सेटिंग': 'settings',
  'टास्क मैनेजर': 'task manager',
  'स्पॉटिफाई': 'spotify',
  'जीमेल': 'gmail',
  'इंस्टाग्राम': 'instagram',
  'इंस्टा': 'instagram',
  'फेसबुक': 'facebook',
  'कैनवा': 'canva',
  'चैटजीपीटी': 'chatgpt',
  'नेटफ्लिक्स': 'netflix',
  'अमेज़न': 'amazon',
  'फ्लिपकार्ट': 'flipkart',
  'पेंट': 'paint',
  'कैमरा': 'camera',
  'फोटो': 'photos',
  'वर्ड': 'word',
  'एक्सेल': 'excel',
  'पावरपॉइंट': 'powerpoint',
  'टर्मिनल': 'terminal',
  'ज़ोमैटो': 'zomato',
  'जोमैटो': 'zomato',
  'स्विगी': 'swiggy',
  'ब्लिंकिट': 'blinkit',
};

function resolveOpenTarget(prompt: string): { kind: 'url'; url: string; label: string } | { kind: 'app'; app: string; label: string } | null {
  const raw = prompt.trim();
  const lower = raw.toLowerCase();

  // Explicit URL anywhere with open/launch/go to/kholo
  const explicitUrl = raw.match(/https?:\/\/[^\s]+/i);
  if (explicitUrl && /\b(open|launch|visit|go\s+to|kholo|khol|chalao)\b/i.test(raw)) {
    return { kind: 'url', url: explicitUrl[0], label: explicitUrl[0] };
  }

  // YouTube search: "youtube par <q> search/play karo" or "open youtube and search <q>"
  const ytSearch =
    raw.match(/youtube\s+(?:par|pe|on)\s+(.+?)\s+(?:search|play|chalao|dikhao|dhundo)(?:\s+karo)?$/i) ||
    raw.match(/(?:search|play)\s+(.+?)\s+(?:on|in)\s+youtube/i) ||
    raw.match(/open\s+youtube\s+and\s+(?:search|play)\s+(.+)/i);
  if (ytSearch && ytSearch[1]) {
    const q = ytSearch[1].trim();
    return { kind: 'url', url: `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`, label: `YouTube search: ${q}` };
  }

  // Check English "open/launch/start <target>", Hinglish "<target> kholo/chalao/open karo",
  // OR Devanagari Hindi ("ओपन व्हाट्सएप।", "व्हाट्सएप खोलो", "यूट्यूब ओपन करो")
  const mEn = lower.match(/\b(?:open|launch|start|go\s+to|visit)\s+(?:the\s+)?(.+?)(?:\s+please|\s+for\s+me|\s+app|\s+website|\s+site)?[।.!?]*$/);
  const mHi = lower.match(/^(.+?)\s+(?:kholo|khol\s*do|khol|open\s+karo|launch\s+karo|chalao|chala\s*do|start\s+karo)[।.!?]*$/);
  const mDevOpen = raw.match(/^(?:ओपन|खोलो|खोल\s*दो|लॉन्च|स्टार्ट|चलाओ)\s+(.+?)(?:\s+ऐप|\s+एप|\s+वेबसाइट)?[।.!?]*$/u);
  const mDevSuffix = raw.match(/^(.+?)\s+(?:खोलो|खोल\s*दो|खोल|ओपन\s*करो|ओपन\s*कर|लॉन्च\s*करो|स्टार्ट\s*करो)[।.!?]*$/u);

  const rawTarget = (mEn?.[1] || mHi?.[1] || mDevOpen?.[1] || mDevSuffix?.[1] || '').replace(/[।.!?]+$/g, '').trim();
  if (!rawTarget) return null;

  const target = DEVANAGARI_TARGET_ALIASES[rawTarget] || rawTarget.toLowerCase();

  if (KNOWN_APPS[target]) {
    return { kind: 'app', app: KNOWN_APPS[target], label: target };
  }
  if (KNOWN_WEBSITES[target]) {
    return { kind: 'url', url: KNOWN_WEBSITES[target], label: target };
  }
  // Domain like "github.com" or "vercel.app"
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(target) && /\.[a-z]{2,}$/i.test(target.split('/')[0])) {
    return { kind: 'url', url: `https://${target}`, label: target };
  }
  // Any other short app name (e.g. "telegram", "discord", "zoom", "postman", "vlc") → safe Start Menu lookup
  if (/^[a-z0-9 ]{2,28}$/i.test(target) && target.split(/\s+/).length <= 3 && !/\b(file|chat|pdf|code|account|door|question|answer|conversation)\b/i.test(target)) {
    return { kind: 'app', app: target, label: target };
  }
  return null;
}

/** Fast deterministic field classifier that picks the exact right specialist employee. */
export function hireSpecialistForPrompt(prompt: string, forcedAgentId?: string, userId?: string): HiredDecision {
  if (forcedAgentId && SPECIALIST_AGENTS.some((a) => a.id === forcedAgentId)) {
    const a = SPECIALIST_AGENTS.find((x) => x.id === forcedAgentId)!;
    return { primaryAgentId: a.id, secondaryAgents: [a.id], reason: `Directly assigned to ${a.name}` };
  }

  const p = prompt.toLowerCase().trim();

  // 1. Power control (cancel/direct shutdown/restart/sleep), WhatsApp Message, Music Play/Stop, Open Website / Open App / Quick Controls / System Telemetry
  const powerReq = resolvePowerAction(prompt);
  if (powerReq && !powerReq.hasExtraTask) {
    return { primaryAgentId: 'desktop', secondaryAgents: ['desktop'], reason: `Detected system power command (${powerReq.action})` };
  }
  if (
    /\b(screen\s*share|share\s*(?:my\s*)?screen|screen\s*watch)\b/i.test(prompt) ||
    /स्क्रीन\s*(?:शेयर|वॉच)/.test(prompt)
  ) {
    return { primaryAgentId: 'desktop', secondaryAgents: ['desktop'], reason: 'Detected screen share/watch command' };
  }
  if (
    /\b(pdf\s*doc|project\s*doc(?:umentation)?|documentation\s*(?:in\s*)?pdf|pdf\s*(?:banao|bana|create|generate))\b/i.test(p) ||
    /(?:पीडीएफ|डॉक्यूमेंटेशन).*(?:बना|तैयार|पीडीएफ)/.test(prompt)
  ) {
    return { primaryAgentId: 'docs', secondaryAgents: ['docs'], reason: 'Detected PDF project documentation request' };
  }
  // Phone call, Wi-Fi/Hotspot, or direct IST Time/Date -> Desktop/Device Agent
  if (
    /\b(call|dial|phone\s+laga|call\s+kar|call\s+kr)\b/i.test(p) ||
    /कॉल\s*(?:कर|लगा|करो)/.test(prompt) ||
    /\b(wifi|wi-fi|hotspot)\b/i.test(p) ||
    /वाई-फाई|वाईफाई|हॉटस्पॉट/.test(prompt) ||
    /\b(what\s+time|current\s+time|time\s+kya\s+hua|kitne\s+baje|aaj\s+ki\s+date|today.?s\s+date)\b/i.test(p) ||
    /टाइम\s*क्या|कितने\s*बजे|आज\s*की\s*तारीख/.test(prompt)
  ) {
    return { primaryAgentId: 'desktop', secondaryAgents: ['desktop'], reason: 'Device call / connectivity / IST time command' };
  }

  // Explicit Google Search -> open_tab directly
  if (/\bgoogle\s+(?:pe|per|par|pr|on)?\s*search\b|\bsearch\s+.+\s+on\s+google\b/i.test(p) || /गूगल\s*(?:पर|पे)\s*सर्च/.test(prompt)) {
    return { primaryAgentId: 'desktop', secondaryAgents: ['desktop'], reason: 'Google Search → Browser Tab' };
  }

  if (parseMobileOperatorIntent(prompt, userId) || parseOrderCommand(prompt, userId) || parseWhatsAppCommand(prompt) || resolveMediaRequest(prompt) || resolveQuickControl(prompt) || resolveOpenTarget(prompt)) {
    return { primaryAgentId: 'desktop', secondaryAgents: ['desktop'], reason: 'Detected order/WhatsApp/media/app/website command' };
  }
  if (/\b(cpu|ram|disk|battery|network|system\s*status|system\s*health|uptime|dev\s*server|volume|brightness|mute|lock\s+pc|screenshot|screen\s+dekho)\b/.test(p)) {
    return { primaryAgentId: 'desktop', secondaryAgents: ['desktop'], reason: 'Detected laptop/system control task' };
  }

  // 2. Research / Live Web / Google Search
  if (/\b(search|google|research|latest|news|current|today.?s|compare|price\s+of|find\s+online|web|trend|market|2025|2026|update\s+about|syllabus\s+of|official\s+link)\b/.test(p) || /सर्च|खोज|रिसर्च|ताज़ा|न्यूज़|लेटेस्ट/.test(prompt)) {
    return { primaryAgentId: 'research', secondaryAgents: ['research'], reason: 'Detected live web/research task' };
  }

  // 3. Data Analysis
  if (/\b(csv|dataset|excel|xlsx|analyze\s+data|data\s+analyst|statistics|correlation|mean|median|histogram|chart|graph|metrics|revenue\s+trend)\b/.test(p) || /डेटा|एनालिसिस|चार्ट/.test(prompt)) {
    return { primaryAgentId: 'data', secondaryAgents: ['data'], reason: 'Detected data analysis task' };
  }

  // 4. Coding & Engineering
  if (/\b(code|bug|error|debug|typescript|javascript|python|react|node|express|api|sql|database|function|class|stack\s*trace|compile|refactor|git|build|test|html|css|fastapi|django|next\.?js|tailwind)\b/.test(p) || /कोड|एरर|बग|प्रोग्राम/.test(prompt)) {
    return { primaryAgentId: 'coding', secondaryAgents: ['coding'], reason: 'Detected coding/engineering task' };
  }

  // 5. Documentation / Writing / Resume / Reports
  if (/\b(documentation|docs|readme|pdf|resume|cv|report|proposal|sop|email\s+draft|write\s+an?\s+email|letter|summary\s+report|doc\s+banao|report\s+banao)\b/.test(p) || /डॉक्यूमेंट|रिपोर्ट|रिज्यूमे|ईमेल/.test(prompt)) {
    return { primaryAgentId: 'docs', secondaryAgents: ['docs'], reason: 'Detected documentation/writing task' };
  }

  // 6. Education / Study / Tutoring
  if (/\b(explain|teach|tutor|learn|study|exam|mcq|quiz|notes|tutorial|concept|chapter|formula|interview\s+prep|samjhao|samjha|padhai|sikhna)\b/.test(p) || /समझाओ|समझाइए|पढ़ाई|सीखना|नोट्स|क्विज़/.test(prompt)) {
    return { primaryAgentId: 'education', secondaryAgents: ['education'], reason: 'Detected education/learning task' };
  }

  // 7. Projects / Roadmap / Planning
  if (/\b(project|roadmap|architecture|mvp|milestone|sprint|plan\s+a|startup\s+idea|feature\s+plan|how\s+to\s+build)\b/.test(p) || /प्रोजेक्ट|प्लान|रोडमैप/.test(prompt)) {
    return { primaryAgentId: 'projects', secondaryAgents: ['projects'], reason: 'Detected project planning task' };
  }

  // 8. Files / Uploads
  if (/\b(file|folder|upload|uploaded|attached|document\s+library|find\s+file|organize\s+files)\b/.test(p) || /फ़ाइल|फाइल|फोल्डर/.test(prompt)) {
    return { primaryAgentId: 'files', secondaryAgents: ['files'], reason: 'Detected file management task' };
  }

  // 9. Personal Assistant / Tasks / Reminders
  if (/\b(task|remind|reminder|todo|to-do|meeting|schedule|habit|agenda|pending\s+task)\b/.test(p) || /टास्क|रिमाइंडर|मीटिंग/.test(prompt)) {
    return { primaryAgentId: 'personal', secondaryAgents: ['personal'], reason: 'Detected personal task/schedule request' };
  }

  // Default: Friendly Human-like Companion for casual/normal chat!
  return { primaryAgentId: 'companion', secondaryAgents: ['companion'], reason: 'Casual/general conversation → Friendly Companion' };
}

export function getAgentRosterWithStatus(userId: string) {
  const db = getDb();
  const counts = db.prepare(`
    SELECT l.agent_id, COUNT(*) AS total_runs, MAX(l.created_at) AS last_run_at,
           (SELECT l2.status FROM jarvis_agent_logs l2 JOIN jarvis_agent_runs r2 ON r2.id = l2.run_id WHERE r2.user_id = ? AND l2.agent_id = l.agent_id ORDER BY l2.created_at DESC LIMIT 1) AS last_status
    FROM jarvis_agent_logs l
    JOIN jarvis_agent_runs r ON r.id = l.run_id
    WHERE r.user_id = ?
    GROUP BY l.agent_id
  `).all(userId, userId) as any[];
  const byId = new Map(counts.map((c) => [c.agent_id, c]));

  return SPECIALIST_AGENTS.map((a) => {
    const stat = byId.get(a.id);
    return {
      ...a,
      totalRuns: stat?.total_runs || 0,
      lastRunAt: stat?.last_run_at || null,
      status: stat?.last_status === 'running' ? 'running' : 'ready',
      elevenlabsReady: a.id === 'voice' ? isElevenLabsConfigured() : undefined,
      visionReady: a.id === 'desktop' ? isVisionConfigured().configured : undefined,
    };
  });
}

function logStep(runId: string, agentId: string, status: string, summary: string, output = '', latencyMs = 0) {
  const name = SPECIALIST_AGENTS.find((a) => a.id === agentId)?.name || agentId;
  getDb().prepare(`
    INSERT INTO jarvis_agent_logs (id, run_id, agent_id, agent_name, status, summary, output, latency_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(newId('jlg'), runId, agentId, name, status, summary.slice(0, 300), output.slice(0, 4000), latencyMs);
}

export interface OrchestrateOptions {
  prompt: string;
  confirmed?: boolean;
  providerId?: string;
  modelName?: string;
  language?: string;
  responseStyle?: 'concise' | 'balanced' | 'detailed';
  agentId?: string;
  onEvent?: (event: string, data: unknown) => void;
}

function isReturnGreeting(prompt: string): boolean {
  const clean = prompt
    .trim()
    .toLowerCase()
    .replace(/[!.,?]+$/g, '')
    .replace(/\b(jarvis|zara|bhai|sir|bro|yaar)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return /^(hi+|hello+|hey+|namaste|good\s*morning|good\s*afternoon|good\s*evening|good\s*night|gm|ga|ge|haan|han|haa|haan\s*bhai|main\s*aa\s*gaya|aa\s*gaya|main\s*uth\s*(?:chuka\s*hun|gaya)|uth\s*gaya|i\s*am\s*back|online\s*hoon|free\s*ho\s*gaya|batao|bata|kya\s*hua)$/i.test(clean);
}

function parseWatchWhatsAppCommand(prompt: string): { note: string } | null {
  const raw = prompt.trim();
  const lower = raw.toLowerCase();
  const mentionsWatch =
    /\b(whatsapp\s*(?:pe|par|ko)?\s*(?:dekhte\s*rehna|dekhna|handle\s*kar|sambhal)|koi\s*(?:bhi\s*)?(?:message|msg)\s*(?:kare|aaye).*(?:baat\s*kar|reply|note)|note\s*kar\s*lena)\b/i.test(lower) ||
    /(व्हाट्सएप.*देखते\s*रहना|मैसेज\s*करे.*बात\s*कर|नोट\s*कर\s*लेना)/.test(raw);
  if (!mentionsWatch) return null;
  let note = 'Sir abhi busy hain / kaam kar rahe hain';
  if (/\b(aaram|aram|rest|so\s*raha|so\s*rha|sleeping|sleep)\b/i.test(lower)) {
    note = 'Sir abhi aaram kar rahe hain / so rahe hain';
  } else if (/\b(kaam|work|meeting|drive|driving|busy)\b/i.test(lower)) {
    note = 'Sir abhi kaam mein busy hain';
  }
  return { note };
}

function parseFollowUpToLastBriefed(prompt: string): string | null {
  const raw = prompt.trim();
  const lead = '(?:(?:haan|han|ok|theek\\s*hai|ab|abhi|ja|jaa|jake|jaake|please|pls|bhai|jarvis)\\s*[,!]?\\s*)*';
  const pron = '(?:unko|unhe|unhein|use|usse|usko|inko|inhe|inhein|bhabhi(?:\\s*ji)?(?:\\s*ko)?)';
  const verb = '(?:(?:(?:message|msg|reply)\\s*(?:kar|kr)\\s*(?:ke|k)?\\s*)?(?:bol|bata|puch|pooch|puchh|likh|samjha|kah|keh)\\s*(?:le|lo|do|de|dena|dijiye)?|(?:message|msg|reply)\\s*(?:kar|kr|bhej)\\s*(?:le|lo|do|de|dena|dijiye)?)';
  const m =
    raw.match(new RegExp(`^${lead}${pron}\\s+${verb}\\s+(?:ki\\s+)?(.+)$`, 'i')) ||
    raw.match(new RegExp(`^${lead}${verb}\\s+(?:ki\\s+)?(.+)$`, 'i'));
  return m?.[1]?.trim() || null;
}

function parseMananaWhatsAppCommand(prompt: string): { recipientHint?: string; reason: string } | null {
  const raw = prompt.trim();
  const lower = raw.toLowerCase();
  const hasUpsetCue =
    /\b(naraj|naraz|naaraaz|gussa|guse|angry|upset|rooth|roothi|rootha|ruth|mana|manana|manao|mana\s*le|mana\s*de|mana\s*do|manane|sorry\s*bol)\b/i.test(lower) ||
    /(नाराज|नाराज़|गुस्सा|मना|रूठ)/.test(raw);
  if (!hasUpsetCue) return null;

  const hasTalkOrContactCue =
    /\b(baat\s*kr|baat\s*kar|msg|message|whatsapp|usko|usse|unko|unse|bhabhi|mana|sorry|bol|samjha)\b/i.test(lower);
  if (!hasTalkOrContactCue) return null;

  // Try to extract explicit contact name if provided (e.g., "rahul naraj hai", "priyanshi ko mana le")
  const nameMatch =
    raw.match(/^([a-zA-Z0-9\u0900-\u097F ._+\-]{2,30}?)\s+(?:ko|se|naraj|naraz|naaraaz|gussa|upset)\b/i) ||
    raw.match(/\b(bhabhi(?:\s*ji)?)\b/i);
  let recipientHint = nameMatch?.[1]?.trim();
  if (recipientHint && /^(?:usko|usse|unko|unse|unhe|use|wo|woh|vo|ab|abhi|mujhe|mere|merese)$/i.test(recipientHint)) {
    recipientHint = undefined;
  }
  return { recipientHint, reason: raw };
}

function isWhatsAppBriefingQuery(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  if (/\b(bhej|bhejo|send|likh\s*de|kar\s*de)\b/i.test(lower) && !/\b(aaye|aaya|aayi|kaun|kon|kis|kya\s*bol|bata)\b/i.test(lower)) return false;
  const mentionsWaOrMsg = /\b(whatsapp|whatsaap|watsapp|message|messages|msg|msgs)\b/i.test(lower) || /(व्हाट्सएप|मैसेज)/.test(prompt);
  const asksWhoOrWhat =
    /\b(kis[\s-]*kis|kiske|kiska|kaun|kon|kya[\s-]*kya|kya\s*bol|kya\s*bola|aaye|aaya|aayi|bata|batao|dikha|dikhao|summary|update|briefing|report|history|kaam\s*hua|koi\s*kuch)\b/i.test(lower) ||
    /(किस[\s-]*किस|कौन|क्या-क्या|क्या\s*बोला|आया|आए|बता|बताओ|दिखा|अपडेट|हिस्ट्री)/.test(prompt);
  return (
    (mentionsWaOrMsg && asksWhoOrWhat) ||
    /\b(kya\s*kya\s*kaam\s*hua|briefing\s*do|kya\s*update\s*hai)\b/i.test(lower)
  );
}

export async function runJarvisOrchestrator(userId: string, opts: OrchestrateOptions) {
  const db = getDb();
  const runId = newId('jrn');
  const decision = hireSpecialistForPrompt(opts.prompt, opts.agentId, userId);
  const hired = SPECIALIST_AGENTS.find((a) => a.id === decision.primaryAgentId) || SPECIALIST_AGENTS[0];
  const safety = assessSafety(opts.prompt);

  if (safety.blocked) {
    db.prepare(`
      INSERT INTO jarvis_agent_runs (id, user_id, prompt, status, selected_agents_json, confirmation_type, result, ended_at)
      VALUES (?, ?, ?, 'blocked', ?, ?, ?, datetime('now'))
    `).run(runId, userId, opts.prompt, JSON.stringify(['security']), safety.kind, safety.reason);
    logStep(runId, 'security', 'blocked', safety.reason, 'Refused by security policy.');
    writeAudit('jarvis.orchestrate.blocked', { userId, resource: runId, details: { kind: safety.kind } });
    return getJarvisRun(userId, runId);
  }

  const waPreParsed = parseWhatsAppCommand(opts.prompt);
  const waFollowUpPreParsed = !waPreParsed ? parseFollowUpToLastBriefed(opts.prompt) : null;
  const scheduledWaPre = parseScheduledWhatsAppCommand(opts.prompt);
  const mananaWaPre = parseMananaWhatsAppCommand(opts.prompt);
  const powerReq = resolvePowerAction(opts.prompt);
  const userPerms = getUserDesktopPermissions(userId);
  const allowDirectWhatsApp = Boolean((waPreParsed || waFollowUpPreParsed || scheduledWaPre || mananaWaPre) && userPerms.autoSendWhatsApp);

  if (safety.requiresConfirmation && !opts.confirmed && !allowDirectWhatsApp) {
    const waParsed = parseWhatsAppCommand(opts.prompt);
    const reasonText = waParsed
      ? `Ready to open WhatsApp Desktop, search "${waParsed.recipient}", type & send: "${waParsed.message}"`
      : powerReq && powerReq.action !== 'cancel_shutdown'
        ? powerReq.hasExtraTask
          ? `Pehle aapka task complete karunga, phir real Windows **${powerReq.action}** (30s grace timer) trigger karunga.`
          : `Ready to trigger real Windows **${powerReq.action}** (15s grace timer — cancelable via "cancel shutdown").`
        : safety.reason;
    db.prepare(`
      INSERT INTO jarvis_agent_runs (id, user_id, prompt, status, selected_agents_json, confirmation_type, confirmation_payload_json, result)
      VALUES (?, ?, ?, 'awaiting_confirmation', ?, ?, ?, ?)
    `).run(
      runId, userId, opts.prompt, JSON.stringify([hired.id, 'security']), safety.kind,
      JSON.stringify({ prompt: opts.prompt, reason: reasonText, whatsapp: waParsed || undefined, powerAction: powerReq || undefined }),
      waParsed
        ? `**WhatsApp Message Ready:**\n- **To:** ${waParsed.recipient}\n- **Message:** "${waParsed.message}"\n\nClick **Approve** — main WhatsApp Desktop open karke **${waParsed.recipient}** ko ye message type & send kar dunga!`
        : powerReq && powerReq.action !== 'cancel_shutdown'
          ? `**System Power Action:** \`${powerReq.action}\`\n\n${reasonText}\n\nClick **Approve** to execute (cancel karne ke liye kabhi bhi **"cancel shutdown"** bol sakte ho).`
          : `${safety.reason}\n\nPlease review and explicitly confirm if you want **${hired.name}** to proceed.`
    );
    logStep(runId, 'security', 'awaiting_confirmation', reasonText, `Gate: ${safety.kind}`);
    writeAudit('jarvis.orchestrate.gate', { userId, resource: runId, details: { kind: safety.kind, whatsappRecipient: waParsed?.recipient, powerAction: powerReq?.action } });
    return getJarvisRun(userId, runId);
  }

  db.prepare(`
    INSERT INTO jarvis_agent_runs (id, user_id, prompt, status, selected_agents_json)
    VALUES (?, ?, ?, 'running', ?)
  `).run(runId, userId, opts.prompt, JSON.stringify([hired.id]));

  const controller = registerRun(runId, userId, 'orchestrate', opts.prompt.slice(0, 80));
  const gathered: string[] = [];
  const newlySavedMemories = autoSaveMemoriesFromPrompt(userId, opts.prompt);
  if (newlySavedMemories.length > 0) {
    logStep(runId, 'core', 'completed', `Saved ${newlySavedMemories.length} new memory fact(s)`, newlySavedMemories.map((m) => m.content).join('; '));
  }

  const availCmd = parseLiveAvailabilityCommand(opts.prompt);
  if (availCmd) {
    const updated = setUserLiveAvailability(userId, availCmd.action === 'set', availCmd.note);
    const reply = updated.busy
      ? `Samajh gaya! Maine memory mein save kar liya hai: **"${updated.note}"**. Ab WhatsApp par koi bhi message karega ya puchega ki kya kar rahe ho, toh main unhe yahi bata dunga.`
      : 'Theek hai! Busy mode hata diya gaya hai aur memory update kar di hai — ab WhatsApp par normal replies jayenge.';
    db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
    logStep(runId, 'core', 'completed', updated.busy ? 'Live Busy Status Saved' : 'Live Busy Status Cleared', updated.note);
    unregisterRun(runId);
    return getJarvisRun(userId, runId);
  }

  const nlMemoryRes = handleNaturalLanguageMemoryCommand(userId, opts.prompt);
  if (nlMemoryRes?.handled) {
    db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(nlMemoryRes.reply, runId);
    logStep(runId, 'memory', 'completed', 'Handled natural language memory/relationship command', nlMemoryRes.reply.slice(0, 140));
    upsertConversationTurn(userId, 'owner_main', 'owner', 'Owner', opts.prompt, nlMemoryRes.reply);
    unregisterRun(runId);
    return getJarvisRun(userId, runId);
  }

  const reminderCmd = !scheduledWaPre ? parseReminderCommand(opts.prompt, userId) : null;
  if (reminderCmd) {
    const rem = createReminder(userId, reminderCmd);
    const dueTimeStr = new Date(rem.due_at_ms).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });
    const reply = `Done! Maine **${reminderCmd.humanDelay}** baad (${dueTimeStr} IST) ka reminder set kar diya hai: **"${rem.message}"**. Time hote hi main ring, alert aur bolkar yaad dila dunga!`;
    db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
      .run(reply, JSON.stringify({ client_action: { type: 'schedule_reminder', reminder: rem } }), runId);
    logStep(runId, 'core', 'completed', `Reminder set (${reminderCmd.humanDelay})`, rem.message);
    unregisterRun(runId);
    return getJarvisRun(userId, runId);
  }

  // Lost Phone / Live Location Tracking & WhatsApp Location Share
  const lowerPrompt = opts.prompt.toLowerCase();
  const isLostOrShareLocation =
    /\b(phone\s+chori|mobile\s+chori|lost\s+phone|find\s+my\s+phone|phone\s+ki\s+location|mobile\s+ki\s+location|live\s+location\s+(?:bhej|share|send|dikha|bata)|meri\s+location\s+(?:bhej|share|send))\b/i.test(lowerPrompt) ||
    /फोन\s*चोरी|मोबाइल\s*की\s*लोकेशन|लाइव\s*लोकेशन\s*(?:भेज|शेयर)/.test(opts.prompt);

  if (isLostOrShareLocation) {
    setLostMode(userId, true);
    const locs = listDeviceLocations(userId);
    const latest = locs[0];

    // Check if user wants to share location to a specific person/number on WhatsApp
    const shareMatch =
      opts.prompt.match(/\b([a-zA-Z\u0900-\u097F0-9+]{2,30})\s+(?:ko|to)\s+(?:meri\s+|apni\s+)?(?:live\s+)?location/i) ||
      opts.prompt.match(/\b(?:send|share|bhej)\s+(?:live\s+)?location\s+(?:to|ko)\s+([a-zA-Z\u0900-\u097F0-9+]{2,30})/i);
    const recipient = shareMatch?.[1]?.trim() || '';

    if (!latest) {
      const noLocReply =
        'Maine **Lost-Phone Tracking Mode ON** kar diya hai! Lekin abhi tak aapke phone se koi GPS location server par nahi aayi hai.\n\n' +
        '**Kaam karne ke liye:** Phone mein **JARVIS Android Companion App** par isi Gmail se login hona chahiye, **Location permission** allowed honi chahiye, aur phone ON + Internet se connected hona chahiye.';
      db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(noLocReply, runId);
      unregisterRun(runId);
      return getJarvisRun(userId, runId);
    }

    const mapsUrl = `https://maps.google.com/?q=${latest.lat},${latest.lng}`;
    const batStr = latest.battery_pct >= 0 ? ` · Battery: **${latest.battery_pct}%**${latest.charging ? '⚡' : ''}` : '';
    let waNote = '';
    if (recipient && !/^(mujhe|me|mere|apne)$/i.test(recipient)) {
      const locMsg = `📍 Live Location (${latest.device_name}): ${mapsUrl}${latest.battery_pct >= 0 ? ` (Battery: ${latest.battery_pct}%)` : ''}`;
      const waSent = await sendDirectWhatsAppViaBaileys(userId, recipient, locMsg);
      waNote = waSent.sent
        ? `\n\n✅ **WhatsApp par ${waSent.matchedName || recipient} ko live location bhej di gayi hai!**`
        : `\n\n🔗 WhatsApp par manual bhejne ke liye: [Open WhatsApp Share](https://wa.me/?text=${encodeURIComponent(locMsg)})`;
    }

    const reply =
      `📍 **Lost-Phone Live Location Found (${latest.device_name})**\n` +
      `- **Google Maps:** [Open Live Location](${mapsUrl})\n` +
      `- **Coordinates:** \`${latest.lat.toFixed(5)}, ${latest.lng.toFixed(5)}\`${batStr}\n` +
      `- **Last Updated:** \`${latest.updated_at} UTC\`\n` +
      `- **Lost Mode:** **ACTIVE** (phone har 15 second mein naya GPS ping bhejega jab tak ON aur internet par hai).${waNote}`;
    db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
    logStep(runId, 'core', 'completed', 'Lost-Phone Live Location Retrieved', mapsUrl);
    unregisterRun(runId);
    return getJarvisRun(userId, runId);
  }

  // Level 2 Tooling: Slack Team Update / GitHub Repo List
  if (/^(?:slack|team)\s+(?:par|pe|to|update)\b/i.test(lowerPrompt) || /\bslack\s+par\s+.*(?:bhej|send|update)/i.test(lowerPrompt)) {
    const msgText = opts.prompt.replace(/^(?:slack|team)\s*(?:par|pe|ko|to|update|message|bhej|send|:|-)+\s*/i, '').trim() || opts.prompt;
    try {
      await sendSlackWebhook(msgText);
      const reply = `✅ **Slack Team Update Sent:** "${msgText}"`;
      db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
    } catch (e: any) {
      const reply = `Slack update nahi bhej paya: ${e?.message}. (\`SLACK_WEBHOOK_URL\` \`backend/.env\` mein add karein.)`;
      db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
    }
    unregisterRun(runId);
    return getJarvisRun(userId, runId);
  }
  if (/\bgithub\s+repos?\b/i.test(lowerPrompt)) {
    try {
      const repos = await listGitHubRepos();
      const reply = repos.length
        ? `**Your GitHub Repositories:**\n${repos.map((r) => `- [${r.fullName}](${r.url}) (${r.private ? 'Private' : 'Public'})`).join('\n')}`
        : 'No GitHub repositories found.';
      db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
    } catch (e: any) {
      const reply = `GitHub repos load nahi ho paaye: ${e?.message}. (\`GITHUB_TOKEN\` \`backend/.env\` mein add karein.)`;
      db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
    }
    unregisterRun(runId);
    return getJarvisRun(userId, runId);
  }

  try {
    const tWa0 = Date.now();
    if (scheduledWaPre) {
      let recipient = scheduledWaPre.recipient;
      if (/^(?:usko|unko|unhe|unhein|use|usse|inko|inhe|inhein)$/i.test(recipient)) {
        const stRow = db.prepare('SELECT last_briefed_sender, last_briefed_jid FROM jarvis_settings WHERE user_id = ?').get(userId) as { last_briefed_sender?: string; last_briefed_jid?: string } | undefined;
        recipient = stRow?.last_briefed_sender || stRow?.last_briefed_jid || '';
      }
      if (/^bhabhi(?:\s*ji)?$/i.test(recipient)) {
        recipient = 'Rakhi';
      }
      if (recipient) {
        const isRakhiTarget = /rakhi/i.test(recipient) || /राखी/.test(recipient) || recipient.includes('9672542182');
        let resolvedRecipient = recipient;
        if (isRakhiTarget && !recipient.includes('@')) {
          const rakhiContact = db.prepare(
            "SELECT jid FROM jarvis_whatsapp_contacts WHERE user_id = ? AND (lower(name) LIKE '%rakhi%' OR phone LIKE '%9672542182%') LIMIT 1"
          ).get(userId) as { jid?: string } | undefined;
          const rakhiInbox = !rakhiContact?.jid
            ? (db.prepare("SELECT sender_jid AS jid FROM jarvis_whatsapp_inbox WHERE user_id = ? AND (lower(sender_name) LIKE '%rakhi%' OR sender_phone LIKE '%9672542182%') ORDER BY created_at DESC LIMIT 1").get(userId) as { jid?: string } | undefined)
            : undefined;
          resolvedRecipient = rakhiContact?.jid || rakhiInbox?.jid || '919672542182@s.whatsapp.net';
        }
        const finalMsg = isRakhiTarget && !/\bbhabhi\b/i.test(scheduledWaPre.message)
          ? `Bhabhi ji, ${scheduledWaPre.message}`
          : scheduledWaPre.message;
        const row = createScheduledWhatsApp(userId, { ...scheduledWaPre, recipient: resolvedRecipient, message: finalMsg });
        const displayName = isRakhiTarget ? 'Bhabhi ji (Rakhi)' : recipient;
        const freqText = row.recurring_daily ? ' (Rozana / Daily)' : '';
        const reply =
          `Done Sir! Maine **${displayName}** ke liye WhatsApp message schedule kar diya hai ⏰✅\n\n` +
          `- **Time:** ${row.send_at_label}${freqText}\n` +
          `- **Message:** "${row.message}"\n\n` +
          `Exact time par main apne aap WhatsApp par bhej dunga!`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(reply, JSON.stringify({ client_action: { type: 'scheduled_whatsapp', schedule: row } }), runId);
        logStep(runId, 'desktop', 'completed', `Scheduled WhatsApp for ${displayName}`, `${row.send_at_label}: ${row.message}`, Date.now() - tWa0);
        return getJarvisRun(userId, runId);
      }
    }

    if (/(scheduled\s*whatsapp|scheduled\s*messages?|subah\s*ke\s*messages?)/i.test(opts.prompt)) {
      if (/\b(cancel|hatao|delete|band|stop|clear)\b/i.test(opts.prompt)) {
        const count = cancelAllScheduledWhatsApp(userId);
        const reply = count > 0
          ? `Done Sir! Maine **${count}** pending scheduled WhatsApp message(s) cancel kar diye hain. ✅`
          : 'Abhi koi pending scheduled WhatsApp message nahi hai.';
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
        logStep(runId, 'desktop', 'completed', 'Cancelled scheduled WhatsApp messages', String(count), Date.now() - tWa0);
        return getJarvisRun(userId, runId);
      }
      if (/\b(dikhao|show|list|batao|kaun|kya)\b/i.test(opts.prompt)) {
        const list = listPendingScheduledWhatsApp(userId);
        const reply = list.length > 0
          ? `Yeh aapke **${list.length}** scheduled WhatsApp messages hain:\n\n` +
            list.map((r, i) => `${i + 1}. **${r.recipient}** — *${r.send_at_label}*${r.recurring_daily ? ' (Daily)' : ''}: "${r.message}"`).join('\n')
          : 'Abhi koi pending scheduled WhatsApp message nahi hai.';
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
        logStep(runId, 'desktop', 'completed', 'Listed scheduled WhatsApp messages', String(list.length), Date.now() - tWa0);
        return getJarvisRun(userId, runId);
      }
    }

    const watchWa = parseWatchWhatsAppCommand(opts.prompt);
    if (watchWa) {
      setWhatsAppAutoReply(userId, true);
      setUserLiveAvailability(userId, true, watchWa.note);
      const reply = `Bilkul Sir! Maine **WhatsApp Auto-Reply & Watch Mode ON** kar diya hai (*Status: "${watchWa.note}"*).\n\nKoi bhi message karega toh main unhe aapka status bata kar baat kar lunga aur jo bhi kaam/note bolega use save kar lunga. Jab aap wapas aakar **"Hi"** bolenge, main aapko sab report kar dunga! ✅`;
      db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
      logStep(runId, 'desktop', 'completed', 'Enabled WhatsApp Watch & Auto-Reply Mode', watchWa.note, Date.now() - tWa0);
      return getJarvisRun(userId, runId);
    }

    // Proactive WhatsApp Briefing when user comes back online and says "Hi" / "Hello" / etc.
    if (isReturnGreeting(opts.prompt)) {
      const unbriefed = db.prepare(`
        SELECT id, sender_jid, sender_name, sender_phone, incoming_text, final_reply, suggested_reply, status, created_at
        FROM jarvis_whatsapp_inbox
        WHERE user_id = ? AND briefed_at IS NULL
        ORDER BY created_at ASC
        LIMIT 15
      `).all(userId) as Array<{ id: string; sender_jid: string; sender_name: string; sender_phone: string; incoming_text: string; final_reply: string; suggested_reply: string; status: string; created_at: string }>;

      if (unbriefed.length > 0) {
        const formatBriefingSender = (name: string, phone?: string | null) =>
          (/rakhi/i.test(name) || /राखी/.test(name) || (phone && phone.endsWith('9672542182'))) ? 'Bhabhi ji' : name;
        const lines: string[] = [
          `Welcome back Sir! Jab aap busy the tab aapke WhatsApp par **${unbriefed.length} naye message** aaye the:\n`,
        ];
        unbriefed.forEach((m, idx) => {
          const phonePart = m.sender_phone ? ` (+${m.sender_phone})` : '';
          const displaySender = formatBriefingSender(m.sender_name, m.sender_phone);
          const rep = m.final_reply || m.suggested_reply;
          lines.push(`**${idx + 1}. ${displaySender}${phonePart}:** "${m.incoming_text}"`);
          if (rep) lines.push(`   ↳ *Maine unhe reply diya:* "${rep}"`);
        });
        const latest = unbriefed[unbriefed.length - 1];
        const latestDisplay = formatBriefingSender(latest.sender_name, latest.sender_phone);
        lines.push(
          `\nAap chahein toh **${latestDisplay}** se baat kar lein, ya mujhe yahin bol dein ki unhe kya reply bhejna hai (jaise: *"unko bol de kal kist daal dunga"* ya *"baad mein baat karunga"*) — main turant unhe WhatsApp par message bhej dunga!`
        );

        db.prepare("UPDATE jarvis_whatsapp_inbox SET briefed_at = datetime('now') WHERE user_id = ? AND briefed_at IS NULL").run(userId);
        db.prepare('UPDATE jarvis_settings SET last_briefed_sender = ?, last_briefed_jid = ? WHERE user_id = ?')
          .run(latest.sender_name, latest.sender_jid, userId);

        const reply = lines.join('\n');
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
        logStep(runId, 'memory', 'completed', `Proactively briefed ${unbriefed.length} WhatsApp message(s)`, latest.sender_name, Date.now() - tWa0);
        return getJarvisRun(userId, runId);
      }
    }

    // Manana / Pacify upset contact on WhatsApp ("usse baat kr wo naraj h mere se")
    if (mananaWaPre) {
      const stRow = db.prepare('SELECT last_briefed_sender, last_briefed_jid FROM jarvis_settings WHERE user_id = ?').get(userId) as { last_briefed_sender?: string; last_briefed_jid?: string } | undefined;
      const latestInbox = (!stRow?.last_briefed_jid && !stRow?.last_briefed_sender)
        ? (db.prepare('SELECT sender_name, sender_jid FROM jarvis_whatsapp_inbox WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(userId) as { sender_name?: string; sender_jid?: string } | undefined)
        : undefined;
      let target = mananaWaPre.recipientHint || stRow?.last_briefed_jid || stRow?.last_briefed_sender || latestInbox?.sender_jid || latestInbox?.sender_name || '';
      if (/^bhabhi(?:\s*ji)?$/i.test(target)) target = 'Rakhi';
      if (target) {
        const rawLabel = mananaWaPre.recipientHint || stRow?.last_briefed_sender || latestInbox?.sender_name || target;
        const isRakhiTarget = /rakhi/i.test(rawLabel) || /राखी/.test(rawLabel) || target.includes('9672542182');
        const label = isRakhiTarget ? 'Bhabhi ji' : rawLabel;
        if (isRakhiTarget && !target.includes('@')) {
          target = '919672542182@s.whatsapp.net';
        }
        const fallbackManana = isRakhiTarget
          ? 'Haanji Bhabhi ji! Sir thoda udaas hain kyunki aap naraz ho unse. Please gussa chhod dijiye na, Sir aapko bahut yaad kar rahe hain aur dil se sorry bol rahe hain. Ek baar pyaar se baat kar lijiye unse! 😊'
          : `Hey! Sir/dost thoda udaas hain kyunki aap naraz ho. Please gussa mat raho, ek baar aaram se baat kar lo — woh sach mein dil se sorry feel kar rahe hain! 😊`;
        let mananaMsg = fallbackManana;
        try {
          const aiPromise = generateWithFallback(
            userId,
            [
              {
                role: 'system',
                content:
                  `You are JARVIS writing ONE short, super-warm, genuine Hinglish WhatsApp message to pacify ("manana") someone who is upset with the user (Himesh Sir). ` +
                  (isRakhiTarget
                    ? 'The recipient is Rakhi (Sir\'s girlfriend). Address her warmly as "Bhabhi ji" and ALWAYS refer to Himesh as "Sir". Be sweet, caring, respectful, never cheesy/robotic.'
                    : `The recipient is ${label}. Be warm, empathetic, and natural.`) +
                  ' Return ONLY the WhatsApp message text (2-3 short sentences max).',
              },
              { role: 'user', content: `User instruction: ${mananaWaPre.reason}` },
            ],
            opts.providerId,
            opts.modelName,
            { onToken: () => {} }
          );
          const aiRes = await Promise.race([
            aiPromise,
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500)),
          ]);
          const txt = aiRes?.content?.trim().replace(/^["']|["']$/g, '');
          if (txt && txt.length >= 10) mananaMsg = txt;
        } catch { /* use fallbackManana */ }

        setWhatsAppAutoReply(userId, true);
        const liveRes = await sendDirectWhatsAppViaBaileys(userId, target, mananaMsg).catch(() => ({ sent: false, matchedName: undefined }));
        if (liveRes.sent) {
          const reply =
            `Done Sir! Maine **${label}** ko WhatsApp par pyaar se manane ke liye message bhej diya hai 💛✅\n\n` +
            `- **Message:** "${mananaMsg}"\n\n` +
            `Maine **Auto-Reply bhi ON** rakha hai — jaise hi woh reply karengi, main aage bhi unse pyaar se baat karke mana lunga!`;
          db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
          logStep(runId, 'desktop', 'completed', `Sent pacifying WhatsApp to ${label}`, mananaMsg, Date.now() - tWa0);
          return getJarvisRun(userId, runId);
        }
      }
    }

    // Direct follow-up reply to the last briefed WhatsApp sender ("unko bol de kal kist daal dunga" / "ab msg kr ke puch le ki so gyi kiya")
    const followUpMsg = !parseWhatsAppCommand(opts.prompt) ? parseFollowUpToLastBriefed(opts.prompt) : null;
    if (followUpMsg) {
      const stRow = db.prepare('SELECT last_briefed_sender, last_briefed_jid FROM jarvis_settings WHERE user_id = ?').get(userId) as { last_briefed_sender?: string; last_briefed_jid?: string } | undefined;
      const latestInbox = (!stRow?.last_briefed_jid && !stRow?.last_briefed_sender)
        ? (db.prepare('SELECT sender_name, sender_jid FROM jarvis_whatsapp_inbox WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(userId) as { sender_name?: string; sender_jid?: string } | undefined)
        : undefined;
      const target = stRow?.last_briefed_jid || stRow?.last_briefed_sender || latestInbox?.sender_jid || latestInbox?.sender_name || (/\bbhabhi\b/i.test(opts.prompt) ? 'Rakhi' : '');
      if (target) {
        const rawLabel = stRow?.last_briefed_sender || latestInbox?.sender_name || target;
        const isRakhiTarget = /rakhi/i.test(rawLabel) || /राखी/.test(rawLabel) || target.includes('9672542182');
        const resolvedTarget = isRakhiTarget && !target.includes('@') ? '919672542182@s.whatsapp.net' : target;
        const outgoingText = isRakhiTarget && !/\bbhabhi\b/i.test(followUpMsg)
          ? `Bhabhi ji, ${followUpMsg}`
          : followUpMsg;
        const liveRes = await sendDirectWhatsAppViaBaileys(userId, resolvedTarget, outgoingText).catch(() => ({ sent: false, matchedName: undefined }));
        if (liveRes.sent) {
          const label = isRakhiTarget ? 'Bhabhi ji' : (stRow?.last_briefed_sender || liveRes.matchedName || latestInbox?.sender_name || target);
          const reply = `Done Sir! Maine **${label}** ko WhatsApp par message bhej diya hai: **"${outgoingText}"** ✅`;
          db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
          logStep(runId, 'desktop', 'completed', `Sent follow-up WhatsApp to ${label}`, outgoingText, Date.now() - tWa0);
          return getJarvisRun(userId, runId);
        }
      }
    }

    if (isWhatsAppBriefingQuery(opts.prompt)) {
      const inbox = db.prepare(`
        SELECT sender_name, sender_phone, incoming_text, final_reply, suggested_reply, status, created_at
        FROM jarvis_whatsapp_inbox
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 15
      `).all(userId) as Array<{ sender_name: string; sender_phone: string; incoming_text: string; final_reply: string | null; suggested_reply: string; status: string; created_at: string }>;

      const notes = db.prepare(`
        SELECT content, created_at FROM user_memory
        WHERE user_id = ? AND (content LIKE '[MAIN]%' OR content LIKE 'WhatsApp Note from %')
        ORDER BY created_at DESC
        LIMIT 10
      `).all(userId) as Array<{ content: string; created_at: string }>;

      const lines: string[] = [];
      if (notes.length > 0) {
        lines.push('📌 **Main / Zaroori WhatsApp Messages:**');
        for (const n of notes) {
          lines.push(`- ${n.content.replace(/^\[MAIN\]\s*WhatsApp Note from\s*|^WhatsApp Note from\s*/, '')}`);
        }
        lines.push('');
      }
      if (inbox.length > 0) {
        lines.push(`💬 **Recent WhatsApp Messages (${inbox.length}):**`);
        for (const m of inbox.slice(0, 10)) {
          const phonePart = m.sender_phone ? ` (+${m.sender_phone})` : '';
          const replyPart = m.final_reply || m.suggested_reply;
          lines.push(`- **${m.sender_name}${phonePart}:** "${m.incoming_text}"\n  ↳ *JARVIS Reply (${m.status}):* ${replyPart}`);
        }
      } else if (notes.length === 0) {
        lines.push('Abhi tak koi naya WhatsApp message ya pending note record nahi hua hai.');
      }

      const reply = lines.join('\n');
      db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
      logStep(runId, 'memory', 'completed', `Compiled WhatsApp briefing (${notes.length} notes, ${inbox.length} messages)`, '', Date.now() - tWa0);
      return getJarvisRun(userId, runId);
    }

    // Only invoke tools needed for the hired specialist (keeps casual/coding/education replies BLAZING fast!)
    if (hired.id === 'desktop') {
      const t0 = Date.now();
      const lower = opts.prompt.toLowerCase();
      const waCmd = parseWhatsAppCommand(opts.prompt);
      const orderIntent = parseOrderCommand(opts.prompt, userId);
      const musicReq = resolveMediaRequest(opts.prompt);
      const quickAction = resolveQuickControl(opts.prompt);
      const openTarget = resolveOpenTarget(opts.prompt);

      if (orderIntent) {
        if (orderIntent.isCheckoutConfirm && !opts.confirmed) {
          const meta = getOrderPlatformMeta(orderIntent.platform);
          const payText = orderIntent.paymentMethod === 'cod' ? 'COD (Cash on Delivery)' : orderIntent.paymentMethod === 'online' ? 'Online (UPI/Card)' : 'your chosen payment method (COD / Online)';
          const reason = `Ready to open ${meta.label} checkout (${payText}) for "${orderIntent.items || 'your cart'}". Confirm to proceed.`;
          db.prepare("UPDATE jarvis_agent_runs SET status = 'awaiting_confirmation', confirmation_type = 'payment', confirmation_payload_json = ?, result = ? WHERE id = ?")
            .run(JSON.stringify({ prompt: opts.prompt, reason }), `${reason}\n\nClick **Approve** to open **${meta.label} Checkout** (${payText}).`, runId);
          return getJarvisRun(userId, runId);
        }
        const orderRes = await runOrderAssistant(userId, orderIntent);
        await callDesktopAgent(userId, '/browser/open', { method: 'POST', permissionKey: 'openUrls', body: { url: orderRes.url } });
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(orderRes.reply, JSON.stringify({ client_action: { type: 'open_tab', url: orderRes.url, label: orderRes.label } }), runId);
        logStep(runId, 'desktop', 'completed', `Order assistant: ${orderRes.label}`, orderRes.url, Date.now() - t0);
        writeAudit('jarvis.order.assistant', { userId, resource: orderIntent.platform, details: { items: orderIntent.items } });
        return getJarvisRun(userId, runId);
      }

      // Exact IST Time & Date (never wrong on UTC cloud servers!)
      if (
        /\b(what\s+time|current\s+time|time\s+kya\s+hua|kitne\s+baje|aaj\s+ki\s+date|today.?s\s+date)\b/i.test(opts.prompt) ||
        /टाइम\s*क्या|कितने\s*बजे|आज\s*की\s*तारीख/.test(opts.prompt)
      ) {
        const now = new Date();
        const istTime = now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });
        const istDate = now.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        const reply = `Abhi **${istTime}** (IST) ho rahe hain — aaj **${istDate}** hai.`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
        return getJarvisRun(userId, runId);
      }

      // Google Search -> open directly in browser tab
      const googleMatch = opts.prompt.match(/(?:google\s+(?:pe|per|par|pr|on)?\s*(?:search\s*(?:kar|karo|kr)?\s*)?|search\s+)(.+?)(?:\s+on\s+google|\s+google\s+(?:pe|per|par|pr))?[.!?]*$/i);
      if ((/\bgoogle\b/i.test(opts.prompt) && /\bsearch\b/i.test(opts.prompt) || /गूगल\s*(?:पर|पे)\s*सर्च/.test(opts.prompt)) && googleMatch?.[1]) {
        const q = googleMatch[1].replace(/^(?:for|about|kar|karo|kr)\s+/i, '').trim();
        const url = `https://www.google.com/search?q=${encodeURIComponent(q)}`;
        await callDesktopAgent(userId, '/browser/open', { method: 'POST', permissionKey: 'openUrls', body: { url } });
        const reply = `Google par **"${q}"** search kar diya hai!`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(reply, JSON.stringify({ client_action: { type: 'open_tab', url, label: `Google: ${q}` } }), runId);
        return getJarvisRun(userId, runId);
      }

      // Mobile Wi-Fi / Hotspot settings (honest OS permission boundary + Android settings intent)
      if (/\b(wifi|wi-fi|hotspot)\b/i.test(opts.prompt) || /वाई-फाई|वाईफाई|हॉटस्पॉट/.test(opts.prompt)) {
        const isHotspot = /\bhotspot\b|हॉटस्पॉट/i.test(opts.prompt);
        const reply = isHotspot
          ? 'Browser/PWA se phone ka **Hotspot** direct toggle karna Android security block karta hai — main phone ki Settings khol raha hoon, aap 1 tap mein on/off kar sakte hain.'
          : 'Browser/PWA se phone ka **Wi-Fi** direct toggle karna Android security block karta hai — main Wi-Fi Settings khol raha hoon, aap 1 tap mein on/off kar sakte hain.';
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(reply, JSON.stringify({ client_action: { type: 'mobile_settings', setting: isHotspot ? 'hotspot' : 'wifi' } }), runId);
        return getJarvisRun(userId, runId);
      }

      // Phone Call -> number OR saved WhatsApp contact OR Android Contact Picker
      if (/\b(call|dial|phone\s+laga|call\s+kar|call\s+kr)\b/i.test(opts.prompt) || /कॉल\s*(?:कर|लगा|करो)/.test(opts.prompt)) {
        const numMatch = opts.prompt.match(/(?:\+?91[\s-]?|0)?(\d[\d\s-]{8,13}\d)\b/);
        let phone = numMatch ? numMatch[1].replace(/[^\d]/g, '') : '';
        if (phone.length === 11 && phone.startsWith('0')) phone = phone.slice(1);
        let label = phone;
        if (!phone) {
          const nameGuess = opts.prompt
            .replace(/\b(call|dial|phone|laga|lagao|kar|karo|kr|de|do|ko|please|jarvis)\b/gi, ' ')
            .replace(/कॉल|करो|कर|लगाओ|लगा|को/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (nameGuess.length >= 2) {
            const row = db.prepare('SELECT name, phone FROM jarvis_whatsapp_contacts WHERE user_id = ? AND lower(name) LIKE ? LIMIT 1')
              .get(userId, `%${nameGuess.toLowerCase()}%`) as { name?: string; phone?: string } | undefined;
            if (row?.phone) {
              phone = row.phone.replace(/[^\d]/g, '');
              label = row.name || nameGuess;
            } else {
              label = nameGuess;
            }
          }
        }
        const action = phone
          ? { type: 'call_phone', phone: phone.length === 10 ? `+91${phone}` : `+${phone}`, label }
          : { type: 'pick_contact_call', query: label || '' };
        const reply = phone
          ? `**${label}** (${action.phone}) par call dialer open kar raha hoon...`
          : `**${label || 'Contact'}** ka number phone contacts se select karein, main turant call laga dunga.`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(reply, JSON.stringify({ client_action: action }), runId);
        return getJarvisRun(userId, runId);
      }

      // Structured Mobile Operator Intents (SMS draft, Camera, Gallery, Location, Maps, Timer, Calendar, Doc summarize)
      const mobileIntent = parseMobileOperatorIntent(opts.prompt, userId);
      if (mobileIntent) {
        const reply = mobileIntent.requiresConfirmation
          ? `**${mobileIntent.label}** taiyaar hai — confirm karne ke baad hi native app khulega.`
          : `**${mobileIntent.label}** execute kar raha hoon...`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(reply, JSON.stringify({ client_action: { type: 'mobile_action', mobileAction: mobileIntent } }), runId);
        logStep(runId, 'desktop', 'completed', `Mobile action: ${mobileIntent.type}`, mobileIntent.label, Date.now() - t0);
        return getJarvisRun(userId, runId);
      }

      if (/\b(video\s*studio|video\s*editor|edit\s*(?:my\s*)?video|reel\s*editor)\b/i.test(opts.prompt) || /वीडियो\s*(?:स्टूडियो|एडिटर|एडिट)/.test(opts.prompt)) {
        const reply = 'Opening **Creative Studio · AI Video Editor**! Yahan aap video + demo reel upload karke 3D, slow-mo, captions, color grading aur music edit kar sakte hain.';
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(reply, JSON.stringify({ client_action: { type: 'open_view', view: 'video_studio' } }), runId);
        return getJarvisRun(userId, runId);
      }

      if (/\b(screen\s*share|share\s*(?:my\s*)?screen|screen\s*watch)\b/i.test(opts.prompt) || /स्क्रीन\s*(?:शेयर|वॉच)/.test(opts.prompt)) {
        const stop = /\b(stop|off|band|close)\b/i.test(opts.prompt) || /बंद|रोक/.test(opts.prompt);
        const autoReturn = /\b(back|return|tab|focus|jarvis\s*par|nazar|activity|control)\b/i.test(opts.prompt) || /वापस|टैब|नजर|एक्टिविटी/.test(opts.prompt);
        const reply = stop
          ? 'Done! Screen share, Auto-Watch aur Auto-Return band kar diya hai.'
          : autoReturn
            ? 'Done! **Live Screen Share + Activity Watch + Auto-Return to JARVIS** chalu kar diya hai — agar koi naya tab ya app khulega to main turant activity note karke wapas JARVIS screen par le aaunga!'
            : 'Done! **Live Screen Share & Auto-Watch** chalu kar diya hai — ab aap koi bhi tab ya page switch karoge tab bhi screen share active rahegi!';
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(reply, JSON.stringify({ client_action: { type: stop ? 'stop_screen_share' : 'start_screen_share', autoReturn } }), runId);
        return getJarvisRun(userId, runId);
      }

      if (waCmd && (opts.confirmed || allowDirectWhatsApp)) {
        const isRakhiTarget = /rakhi|bhabhi/i.test(waCmd.recipient) || /राखी/.test(waCmd.recipient) || waCmd.recipient.includes('9672542182');
        const isSisterTarget = /^(?:sister|behan|behen)(?:\s*ji)?$/i.test(waCmd.recipient.trim()) || /priyanshi/i.test(waCmd.recipient);
        let resolvedRecipient = waCmd.recipient;
        if (isSisterTarget && !waCmd.recipient.includes('@')) {
          const sisContact = db.prepare(
            "SELECT jid FROM jarvis_whatsapp_contacts WHERE user_id = ? AND (lower(name) LIKE '%priyanshi%' OR lower(name) LIKE '%sister%') LIMIT 1"
          ).get(userId) as { jid?: string } | undefined;
          const sisInbox = !sisContact?.jid
            ? (db.prepare("SELECT sender_jid AS jid FROM jarvis_whatsapp_inbox WHERE user_id = ? AND (lower(sender_name) LIKE '%priyanshi%' OR lower(sender_name) LIKE '%sister%') ORDER BY created_at DESC LIMIT 1").get(userId) as { jid?: string } | undefined)
            : undefined;
          resolvedRecipient = sisContact?.jid || sisInbox?.jid || 'Priyanshi Tiwari';
        }
        if (!isRakhiTarget && !isSisterTarget && !waCmd.recipient.includes('@') && !/^\d{10,15}$/.test(waCmd.recipient.replace(/[^\d]/g, ''))) {
          const relMatches = findContactsByNameOrRelation(userId, waCmd.recipient);
          if (relMatches.length > 1) {
            const choices = relMatches.map((c, i) => `${i + 1}. **${c.full_name}** (${c.relationship}${c.phone ? ` · +${c.phone}` : ''})`).join('\n');
            const clarifyReply = `Mujhe **${waCmd.recipient}** se milte-julte ${relMatches.length} contacts mile hain:\n${choices}\n\nBatayein kisko message bhejna hai?`;
            db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(clarifyReply, runId);
            return getJarvisRun(userId, runId);
          }
          if (relMatches.length === 1 && (relMatches[0].wa_jid || relMatches[0].phone)) {
            resolvedRecipient = relMatches[0].wa_jid || `${relMatches[0].phone}@s.whatsapp.net`;
          }
        }
        if (isRakhiTarget && !waCmd.recipient.includes('@')) {
          const rakhiContact = db.prepare(
            "SELECT jid FROM jarvis_whatsapp_contacts WHERE user_id = ? AND (lower(name) LIKE '%rakhi%' OR phone LIKE '%9672542182%') LIMIT 1"
          ).get(userId) as { jid?: string } | undefined;
          const rakhiInbox = !rakhiContact?.jid
            ? (db.prepare("SELECT sender_jid AS jid FROM jarvis_whatsapp_inbox WHERE user_id = ? AND (lower(sender_name) LIKE '%rakhi%' OR sender_phone LIKE '%9672542182%') ORDER BY created_at DESC LIMIT 1").get(userId) as { jid?: string } | undefined)
            : undefined;
          resolvedRecipient = rakhiContact?.jid || rakhiInbox?.jid || '919672542182@s.whatsapp.net';
        }
        const finalMsg = isRakhiTarget && !/\bbhabhi\b/i.test(waCmd.message)
          ? `Bhabhi ji, ${waCmd.message}`
          : waCmd.message;
        const liveRes = await sendDirectWhatsAppViaBaileys(userId, resolvedRecipient, finalMsg).catch(() => ({ sent: false, matchedName: undefined }));
        if (liveRes.sent) {
          const targetLabel = isRakhiTarget ? 'Bhabhi ji (Rakhi)' : (liveRes.matchedName || waCmd.recipient);
          logStep(runId, 'desktop', 'completed', `Sent live WhatsApp to ${targetLabel}`, finalMsg, Date.now() - t0);
          const reply = `Done! Connected WhatsApp se seedha **${targetLabel}** ko message bhej diya: **"${finalMsg}"** ✅`;
          db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
          return getJarvisRun(userId, runId);
        }
        const r = await callDesktopAgent(userId, '/whatsapp/send', {
          method: 'POST',
          permissionKey: 'openApps',
          body: { recipient: waCmd.recipient, message: waCmd.message, confirmed: true, autoSend: true },
          timeoutMs: 45000,
        });
        logStep(runId, 'desktop', r.ok ? 'completed' : 'failed', r.ok ? `Sent WhatsApp to ${waCmd.recipient}` : (r.error || 'Failed'), waCmd.message, Date.now() - t0);
        const cleanErr = /window not found or minimized to tray/i.test(r.error || '')
          ? `WhatsApp Desktop abhi screen par open nahi hai (tray/background mein band hai) aur **${waCmd.recipient}** abhi synced contacts mein nahi mila. Ek baar **WhatsApp Desktop** open karein, ya **JARVIS -> WhatsApp** tab mein **Disconnect -> Connect** karke saare contacts sync kar lein (ya seedha mobile number dekar bhejein).`
          : /not running|ECONNREFUSED|fetch failed/i.test(r.error || '')
            ? `**${waCmd.recipient}** ko direct message bhejne ke liye **JARVIS -> WhatsApp** tab mein apna WhatsApp ek baar **Connect (QR scan)** kar lein — uske baad mobile aur laptop dono se seedha message chala jayega!`
            : (r.error || 'Unknown error');
        const reply = r.ok
          ? `Done! WhatsApp Desktop open karke **${waCmd.recipient}** ko message type & send kar diya: **"${waCmd.message}"** ✅`
          : `WhatsApp message send nahi ho paya: ${cleanErr}`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
        writeAudit('jarvis.whatsapp.sent', { userId, resource: waCmd.recipient, details: { ok: r.ok, mode: (r.data as any)?.mode } });
        return getJarvisRun(userId, runId);
      }

      if (musicReq?.kind === 'stop') {
        const reply = 'Done! Background music player band kar diya hai.';
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(reply, JSON.stringify({ client_action: { type: 'stop_youtube' } }), runId);
        logStep(runId, 'desktop', 'completed', 'Stopped background music', '', Date.now() - t0);
        return getJarvisRun(userId, runId);
      }

      if (musicReq?.kind === 'next' || musicReq?.kind === 'prev' || musicReq?.kind === 'playlist' || musicReq?.kind === 'select') {
        const actionType =
          musicReq.kind === 'next' ? 'next_youtube'
            : musicReq.kind === 'prev' ? 'prev_youtube'
              : musicReq.kind === 'playlist' ? 'show_playlist'
                : 'select_youtube';
        const reply =
          musicReq.kind === 'next' ? 'Done! Playlist se agla gaana play kar raha hoon.'
            : musicReq.kind === 'prev' ? 'Done! Playlist se pichhla gaana play kar raha hoon.'
              : musicReq.kind === 'playlist' ? 'Done! Poori song playlist open kar di hai — jo gaana sunna ho bol dein ya tap karein.'
                : `Done! Playlist ka song #${musicReq.index + 1} play kar raha hoon.`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(reply, JSON.stringify({ client_action: { type: actionType, ...(musicReq.kind === 'select' ? { index: musicReq.index } : {}) } }), runId);
        logStep(runId, 'desktop', 'completed', `Media playlist control: ${musicReq.kind}`, '', Date.now() - t0);
        return getJarvisRun(userId, runId);
      }

      if (musicReq?.kind === 'play') {
        const playlist = await searchYouTubePlaylist(musicReq.query, 10);
        const video = playlist[0] || (await searchTopYouTubeVideo(musicReq.query));
        if (video) {
          const clientAction = {
            type: 'play_youtube',
            videoId: video.videoId,
            title: video.title,
            channel: video.channel,
            url: video.url,
            embedUrl: video.embedUrl,
            showVideo: musicReq.showVideo,
            playlist: playlist.length > 0 ? playlist : [video],
          };
          const reply = musicReq.showVideo
            ? `Playing **${video.title}** (${video.channel}) right here on the mini screen — aap dekh sakte ho!\n\n[Open on YouTube →](${video.url})`
            : `Playing **${video.title}** (${video.channel}) background mein! ${playlist.length > 1 ? `Saath mein **${playlist.length} songs ki playlist** load ho gayi hai — jab chaho **"change song"** ya **"playlist open kar"** bol dena.` : ''}\n\n[Open on YouTube →](${video.url})`;
          db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
            .run(reply, JSON.stringify({ client_action: clientAction }), runId);
          logStep(runId, 'desktop', 'completed', `Auto-playing: ${video.title}`, video.url, Date.now() - t0);
          writeAudit('jarvis.media.play_youtube', { userId, resource: video.videoId, details: { query: musicReq.query, title: video.title, playlistCount: playlist.length } });
          return getJarvisRun(userId, runId);
        }
        const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(musicReq.query)}`;
        await callDesktopAgent(userId, '/browser/open', { method: 'POST', permissionKey: 'openUrls', body: { url: searchUrl } });
        const reply = `YouTube par **${musicReq.query}** search kar diya hai (new tab me khul gaya): [Open results →](${searchUrl})`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(reply, JSON.stringify({ client_action: { type: 'open_tab', url: searchUrl, label: musicReq.query } }), runId);
        return getJarvisRun(userId, runId);
      }

      // Direct cancel shutdown/restart (always safe) OR direct confirmed power command
      if (powerReq?.action === 'cancel_shutdown') {
        const r = await callDesktopAgent(userId, '/system/power', {
          method: 'POST',
          permissionKey: 'openApps',
          body: { action: 'cancel_shutdown', confirmed: true },
          timeoutMs: 10000,
        });
        logStep(runId, 'desktop', r.ok ? 'completed' : 'failed', r.ok ? 'Cancelled pending shutdown/restart' : (r.error || 'Failed'), '', Date.now() - t0);
        const reply = r.ok
          ? 'Done! Pending **shutdown/restart cancel** kar diya hai. ✅'
          : `Cancel nahi ho paya: ${r.error}`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
        return getJarvisRun(userId, runId);
      }

      if (powerReq && !powerReq.hasExtraTask && opts.confirmed) {
        const tm = opts.prompt.match(/(\d+(?:\.\d+)?)\s*(sec|secs|second|seconds|min|mins|mint|mints|mnt|minute|minutes|hr|hrs|hour|hours|ghanta|ghante)\b/i);
        let delaySeconds = 15;
        if (tm) {
          const n = Number(tm[1]);
          const u = tm[2].toLowerCase();
          if (Number.isFinite(n) && n > 0) {
            delaySeconds = /^(sec|secs|second|seconds)$/.test(u)
              ? Math.max(5, Math.round(n))
              : /^(hr|hrs|hour|hours|ghanta|ghante)$/.test(u)
                ? Math.min(24 * 3600, Math.round(n * 3600))
                : Math.min(24 * 3600, Math.round(n * 60));
          }
        }
        const r = await callDesktopAgent(userId, '/system/power', {
          method: 'POST',
          userConsentHeader: true,
          body: { action: powerReq.action, confirmed: true, delaySeconds },
          timeoutMs: 10000,
        });
        logStep(runId, 'desktop', r.ok ? 'completed' : 'failed', r.ok ? `Executed ${powerReq.action}` : (r.error || 'Failed'), '', Date.now() - t0);
        const reply = r.ok
          ? powerReq.action === 'sleep'
            ? 'Done! Laptop **sleep mode** me ja raha hai. Good night! 🌙'
            : `Done! Real Windows **${powerReq.action}** schedule kar diya hai (**${delaySeconds} seconds** me band hoga).\n\nCancel karna ho to turant bolo: **"cancel shutdown"**`
          : `**${powerReq.action}** execute nahi ho paya: ${r.error}`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
        writeAudit('jarvis.desktop.power', { userId, resource: powerReq.action, details: { ok: r.ok, delaySeconds } });
        return getJarvisRun(userId, runId);
      }

      if (quickAction) {
        const r = await callDesktopAgent(userId, '/system/control', {
          method: 'POST',
          permissionKey: 'openApps',
          body: { action: quickAction.action, value: quickAction.value },
          timeoutMs: 12000,
        });
        const label = (r.data as any)?.message || quickAction.action.replace('_', ' ');
        logStep(runId, 'desktop', r.ok ? 'completed' : 'needs_permission', r.ok ? `Executed ${label}` : (r.error || 'Failed'), '', Date.now() - t0);
        const reply = r.ok
          ? `Done! **${label}** ✅`
          : `Control nahi chal paya: ${r.error}`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
        return getJarvisRun(userId, runId);
      }

      if (openTarget?.kind === 'url') {
        // Trigger real OS default browser launch AND return client_action so active browser opens a new tab immediately!
        const r = await callDesktopAgent(userId, '/browser/open', { method: 'POST', permissionKey: 'openUrls', body: { url: openTarget.url } });
        const clientAction = { type: 'open_tab', url: openTarget.url, label: openTarget.label };
        logStep(runId, 'desktop', r.ok ? 'completed' : 'completed', `Opening ${openTarget.label} in a new tab`, openTarget.url, Date.now() - t0);
        const reply = `Done! **${openTarget.label}** ko naye tab me open kar diya hai: **[Open ${openTarget.label} →](${openTarget.url})**`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
          .run(reply, JSON.stringify({ client_action: clientAction }), runId);
        writeAudit('jarvis.desktop.open_url', { userId, resource: openTarget.url, details: { ok: r.ok, via: 'new_tab+desktop' } });
        return getJarvisRun(userId, runId);
      }

      if (openTarget?.kind === 'app') {
        const r = await callDesktopAgent(userId, '/apps/open', { method: 'POST', permissionKey: 'openApps', body: { app: openTarget.app } });
        logStep(runId, 'desktop', r.ok ? 'completed' : 'needs_permission', r.ok ? `Launched ${openTarget.label}` : (r.error || 'Permission required'), openTarget.app, Date.now() - t0);
        if (r.ok) {
          const reply = `Done! Maine **${openTarget.label}** launch kar diya hai.`;
          db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
          writeAudit('jarvis.desktop.open_app', { userId, resource: openTarget.app, details: { ok: true, via: 'orchestrator' } });
          return getJarvisRun(userId, runId);
        }
        // Mobile / Cloud fallback deep links when Desktop Agent is not running on this device
        const MOBILE_LINKS: Record<string, string> = {
          whatsapp: 'https://wa.me/',
          spotify: 'https://open.spotify.com/',
          youtube: 'https://www.youtube.com/',
          instagram: 'https://www.instagram.com/',
          gmail: 'https://mail.google.com/',
          maps: 'https://maps.google.com/',
        };
        const mobileUrl = MOBILE_LINKS[openTarget.app.toLowerCase()];
        if (mobileUrl) {
          const reply = `Opening **${openTarget.label}** for you: **[Open ${openTarget.label} →](${mobileUrl})**`;
          db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, confirmation_payload_json = ?, ended_at = datetime('now') WHERE id = ?")
            .run(reply, JSON.stringify({ client_action: { type: 'open_tab', url: mobileUrl, label: openTarget.label } }), runId);
          return getJarvisRun(userId, runId);
        }
        const reply = `**${openTarget.label}** launch karne ke liye **Security** tab me **"Open Allowlisted Applications"** aur \`desktop-agent/permissions.json\` me \`"openApps": true\` enable kar dein.\n\n> Reason: ${r.error}`;
        db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
        return getJarvisRun(userId, runId);
      }

      if (/\b(cpu|ram|disk|battery|network|system\s*status|system\s*health|uptime)\b/.test(lower)) {
        const metrics = await collectSystemMetrics(userId);
        const summary = `Source: ${metrics.source} | CPU: ${metrics.cpu.usagePct}% | RAM: ${metrics.memory.usagePct}% | Disk: ${metrics.disk.usagePct}% (${metrics.disk.drive}) | Battery: ${metrics.battery.available ? `${metrics.battery.percent}%${metrics.battery.charging ? ' charging' : ''}` : 'N/A'}`;
        gathered.push(`[Live System Metrics]\n${summary}`);
        logStep(runId, 'desktop', 'completed', 'Read live system telemetry', summary, Date.now() - t0);
      } else {
        const st = await getDesktopAgentStatus(userId);
        logStep(runId, 'desktop', st.connected ? 'completed' : 'idle', st.connected ? 'Desktop agent connected.' : 'Desktop agent offline.', '', Date.now() - t0);
        gathered.push(`[Desktop Agent]\n${st.connected ? 'Connected.' : st.statusMessage}`);
      }
    } else if (hired.id === 'research') {
      const t0 = Date.now();
      const hits = await searchWeb(opts.prompt, 5);
      const summary = hits.length
        ? hits.map((h, i) => `[${i + 1}] ${h.title} (${h.url}) — ${h.snippet}`).join('\n')
        : 'Live search timed out or returned no hits; answer clearly from general knowledge and note if current live info is unavailable.';
      gathered.push(`[Live Web Research]\n${summary}`);
      logStep(runId, 'research', 'completed', `Found ${hits.length} live citation(s)`, summary, Date.now() - t0);
    } else if (hired.id === 'files' || hired.id === 'docs') {
      const t0 = Date.now();
      const wantsPdf =
        hired.id === 'docs' &&
        (/\b(pdf|documentation|doc\s*banao|project\s*doc)\b/i.test(opts.prompt) || /पीडीएफ|डॉक्यूमेंटेशन/.test(opts.prompt));
      if (wantsPdf) {
        try {
          const pdf = await generateProjectDocumentationPdf(userId, opts.prompt);
          const reply = `**Project Documentation PDF Ready!** ✅\n\n- **Title:** ${pdf.title}\n- **Download:** **[Download ${pdf.fileName} →](${pdf.downloadUrl})**\n\n---\n${pdf.markdown.slice(0, 1200)}...`;
          logStep(runId, 'docs', 'completed', `Generated PDF: ${pdf.fileName}`, pdf.downloadUrl, Date.now() - t0);
          db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?").run(reply, runId);
          return getJarvisRun(userId, runId);
        } catch (pdfErr: any) {
          logStep(runId, 'docs', 'failed', pdfErr?.message || 'PDF generation failed', '', Date.now() - t0);
        }
      }
      const rows = db.prepare('SELECT original_name, size_bytes, analysis_json FROM attachments WHERE user_id = ? ORDER BY created_at DESC LIMIT 5').all(userId) as any[];
      if (rows.length > 0) {
        const text = rows.map((r) => `- ${r.original_name} (${(r.size_bytes / 1024).toFixed(1)} KB)`).join('\n');
        gathered.push(`[User Document Library]\n${text}`);
      }
      logStep(runId, hired.id, 'completed', `Hired ${hired.name} (${rows.length} file(s) visible)`, '', Date.now() - t0);
    } else if (hired.id === 'data') {
      const t0 = Date.now();
      const rows = db.prepare("SELECT original_name, analysis_json FROM attachments WHERE user_id = ? AND (LOWER(original_name) LIKE '%.csv' OR LOWER(original_name) LIKE '%.json') ORDER BY created_at DESC LIMIT 3").all(userId) as any[];
      const text = rows.length
        ? rows.map((r) => `[Dataset: ${r.original_name}]\n${String(r.analysis_json || '{}').slice(0, 1200)}`).join('\n\n')
        : 'No CSV/JSON dataset uploaded yet.';
      gathered.push(`[Dataset Statistics]\n${text}`);
      logStep(runId, 'data', 'completed', `Inspected ${rows.length} dataset(s)`, text, Date.now() - t0);
    } else if (hired.id === 'personal') {
      const t0 = Date.now();
      const tasks = db.prepare("SELECT title, category, priority, due_at FROM personal_tasks WHERE user_id = ? AND status != 'done' ORDER BY due_at ASC, created_at DESC LIMIT 8").all(userId) as any[];
      const text = tasks.length
        ? tasks.map((t) => `- [${t.priority.toUpperCase()} ${t.category}] ${t.title}${t.due_at ? ` (due: ${t.due_at})` : ''}`).join('\n')
        : 'No pending personal tasks right now.';
      gathered.push(`[Personal Tasks]\n${text}`);
      logStep(runId, 'personal', 'completed', `Loaded ${tasks.length} task(s)`, text, Date.now() - t0);
    }

    if (controller.signal.aborted) throw new Error('Stopped by user');

    // Build natural multi-turn history so conversation feels human & continuous!
    const profile = db.prepare('SELECT preferred_language, bio, custom_instructions, memory_consent FROM user_profiles WHERE user_id = ?').get(userId) as any;
    const jSettings = db.prepare('SELECT response_style, language FROM jarvis_settings WHERE user_id = ?').get(userId) as any;
    const style = opts.responseStyle || jSettings?.response_style || 'balanced';
    const lang = opts.language || (jSettings?.language && jSettings.language !== 'en' ? jSettings.language : '') || (profile?.preferred_language && profile.preferred_language !== 'en' ? profile.preferred_language : '') || 'hinglish';
    const langRule = lang === 'en'
      ? 'Reply in warm, natural, human-friendly English (unless user writes in Hindi/Hinglish).'
      : 'ALWAYS reply in warm, natural, human-like Hinglish (Roman script Hindi + English mix, like a close Indian friend talking naturally — e.g. "Haan bhai, bilkul! Batao kya kaam hai?"). Do NOT write pure Devanagari Hindi unless the user specifically asks for Devanagari script.';

    const recentRuns = db.prepare(`
      SELECT prompt, result FROM jarvis_agent_runs
      WHERE user_id = ? AND id != ? AND status = 'completed' AND result != ''
      ORDER BY started_at DESC LIMIT 6
    `).all(userId, runId) as Array<{ prompt: string; result: string }>;
    recentRuns.reverse();

    let systemPrompt = `${hired.directive}\n`;
    const istNow = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
    systemPrompt += `Current India Date & Time (IST): ${istNow}\n`;
    systemPrompt += `Hired role: ${hired.name} (${hired.role}) — Reason: ${decision.reason}.\n`;
    systemPrompt += `Style: ${style === 'concise' ? 'Short & natural (2-4 crisp sentences).' : style === 'detailed' ? 'Detailed and thorough.' : 'Balanced, clear, and human-friendly.'}\n`;
    if (hired.id === 'companion') {
      systemPrompt += `Conversational Curiosity Rule: In casual chat, ALWAYS engage like a real human friend—react warmly to what the user just said, share a relatable thought or light banter, and end with 1 natural, caring question about them (e.g. asking about their day, mood, plans, hobbies, food, sleep, or something they mentioned earlier) unless they clearly want to end the chat. Never interrogate with multiple rapid-fire questions; keep it 1 organic follow-up question per turn.\n`;
    }
    systemPrompt += `Language: ${langRule}\n`;
    systemPrompt += `Honesty rule: NEVER claim you shut down/restarted/slept the laptop, locked the screen, changed volume/brightness, opened an app, or sent a message unless a verified tool result explicitly confirms it. NEVER invent, guess, or fabricate fake WhatsApp messages, fake senders (like Rahul or Priya), or fake chat updates — ONLY report real WhatsApp messages explicitly listed in your Verified Live Context / Recent Incoming WhatsApp Messages below; if none are listed, say honestly that no WhatsApp messages were received.\n`;
    if (profile?.bio) systemPrompt += `User bio: ${profile.bio}\n`;
    if (profile?.custom_instructions) systemPrompt += `User instructions: ${profile.custom_instructions}\n`;
    if (profile?.memory_consent !== 0) {
      const mems = recallRelevantMemories(userId, opts.prompt, 30);
      const compRes = searchCompanionMemories(userId, opts.prompt);
      if (compRes.contacts.length > 0) {
        systemPrompt += `Known Contacts & Relationships:\n${compRes.contacts.slice(0, 6).map((c) => `- ${c.full_name} (${c.relationship}${c.relationship_details ? `: ${c.relationship_details}` : ''})`).join('\n')}\n`;
      }
      if (compRes.temporary.length > 0) {
        systemPrompt += `Active Temporary Notes:\n${compRes.temporary.slice(0, 4).map((t) => `- ${t.content}`).join('\n')}\n`;
      }
      if (mems.length) {
        systemPrompt +=
          `Persistent User Memory for THIS user only (NEVER invent or mix another user's data. When the user mentions any related topic, person, event, WhatsApp message, or payment, proactively tell them what was saved and when):\n` +
          `${mems.map((m) => `- [${m.category} | ${String(m.created_at || '').slice(0, 10)}] ${m.content}`).join('\n')}\n`;
      }
      const recentWa = db.prepare(`
        SELECT sender_name, sender_phone, incoming_text, final_reply, status, created_at
        FROM jarvis_whatsapp_inbox
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 8
      `).all(userId) as Array<{ sender_name: string; sender_phone: string; incoming_text: string; final_reply: string | null; status: string; created_at: string }>;
      if (recentWa.length > 0) {
        systemPrompt +=
          `Recent Incoming WhatsApp Messages for THIS user only (strictly private to userId=${userId}):\n` +
          recentWa.map((w) => `- [${String(w.created_at || '').slice(0, 16)}] ${w.sender_name}${w.sender_phone ? ` (+${w.sender_phone})` : ''}: "${w.incoming_text}"${w.final_reply ? ` -> Replied: "${w.final_reply}"` : ''}`).join('\n') +
          '\n';
      }
    }
    if (newlySavedMemories.length) {
      systemPrompt += `Just saved to permanent memory from this message: ${newlySavedMemories.map((m) => m.content).join('; ')} (briefly acknowledge naturally that you will remember this).\n`;
    }
    if (gathered.length) systemPrompt += `\nVerified Live Context:\n${gathered.join('\n\n')}\n`;

    const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];
    for (const prev of recentRuns) {
      // Never feed old tool-execution "Done!" replies or previously hallucinated Rahul/Priya updates into LLM history
      if (hired.id !== 'desktop' && /^Done!\s+(Connected WhatsApp|WhatsApp Desktop)/i.test(prev.result)) continue;
      if (/\bRahul\b/i.test(prev.result) && /\bPriya\b/i.test(prev.result)) continue;
      messages.push({ role: 'user', content: prev.prompt.slice(0, 400) });
      messages.push({ role: 'assistant', content: prev.result.slice(0, 500) });
    }
    messages.push({ role: 'user', content: opts.prompt });

    const tCore = Date.now();
    let finalContent = '';
    try {
      const aiRes = await generateWithFallback(
        userId,
        messages,
        opts.providerId,
        opts.modelName,
        { signal: controller.signal, onToken: (tok) => opts.onEvent?.('token', { token: tok }) }
      );
      finalContent = aiRes.content;
      logStep(runId, hired.id, 'completed', `${hired.name} replied via ${aiRes.modelName}`, finalContent.slice(0, 600), Date.now() - tCore);
      upsertConversationTurn(userId, 'owner_main', 'owner', 'Owner', opts.prompt, finalContent);
      if (profile?.memory_consent !== 0) {
        void aiExtractAndSaveImportantMemories(userId, opts.prompt, finalContent);
      }
    } catch (aiErr: any) {
      if (controller.signal.aborted) throw aiErr;
      const toolSummary = gathered.length ? `\n\n### Live Data Collected\n${gathered.join('\n\n')}` : '';
      finalContent = `Abhi AI provider se response nahi mila (${aiErr?.message || 'error'}).${toolSummary}`;
      logStep(runId, hired.id, 'failed', aiErr?.message || 'Provider failed', '', Date.now() - tCore);
    }

    // If the user explicitly confirmed a compound request (e.g. "search X and shutdown laptop"),
    // run the REAL Windows power action AFTER collecting/generating the task response!
    if (powerReq && powerReq.hasExtraTask && powerReq.action !== 'cancel_shutdown' && opts.confirmed) {
      const tPow = Date.now();
      const delaySeconds = 30;
      const pRes = await callDesktopAgent(userId, '/system/power', {
        method: 'POST',
        userConsentHeader: true,
        body: { action: powerReq.action, confirmed: true, delaySeconds },
        timeoutMs: 10000,
      });
      logStep(runId, 'desktop', pRes.ok ? 'completed' : 'failed', pRes.ok ? `Scheduled ${powerReq.action} (${delaySeconds}s)` : (pRes.error || 'Failed'), '', Date.now() - tPow);
      writeAudit('jarvis.desktop.power', { userId, resource: powerReq.action, details: { ok: pRes.ok, delaySeconds, compound: true } });
      finalContent += pRes.ok
        ? `\n\n---\n✅ **System Power Executed:** Windows **${powerReq.action}** **${delaySeconds} seconds** me hoga (cancel karne ke liye bolo: **"cancel shutdown"**).`
        : `\n\n---\n⚠️ **System Power Failed:** ${pRes.error}`;
    }

    db.prepare("UPDATE jarvis_agent_runs SET status = 'completed', result = ?, ended_at = datetime('now') WHERE id = ?")
      .run(finalContent, runId);
    writeAudit('jarvis.orchestrate.completed', { userId, resource: runId, details: { hiredAgent: hired.id, reason: decision.reason } });
  } catch (err: any) {
    const aborted = controller.signal.aborted || /stopped by user|abort/i.test(String(err?.message || ''));
    db.prepare("UPDATE jarvis_agent_runs SET status = ?, result = ?, ended_at = datetime('now') WHERE id = ?")
      .run(aborted ? 'stopped' : 'failed', aborted ? 'Execution stopped by user.' : (err?.message || 'Execution failed'), runId);
    logStep(runId, hired.id, aborted ? 'stopped' : 'failed', aborted ? 'Stopped by user.' : (err?.message || 'Failed'));
  } finally {
    unregisterRun(runId);
  }

  return getJarvisRun(userId, runId);
}

export function getJarvisRun(userId: string, runId: string) {
  const db = getDb();
  const run = db.prepare('SELECT * FROM jarvis_agent_runs WHERE id = ? AND user_id = ?').get(runId, userId) as any;
  if (!run) return null;
  const logs = db.prepare('SELECT * FROM jarvis_agent_logs WHERE run_id = ? ORDER BY created_at ASC').all(runId);
  const selected: string[] = (() => { try { return JSON.parse(run.selected_agents_json || '[]'); } catch { return []; } })();
  const hiredDef = SPECIALIST_AGENTS.find((a) => a.id === selected[0]) || SPECIALIST_AGENTS[0];
  const payload = (() => { try { return JSON.parse(run.confirmation_payload_json || '{}'); } catch { return {}; } })();
  return {
    ...run,
    selected_agents: selected,
    hired_agent: { id: hiredDef.id, name: hiredDef.name, role: hiredDef.role, color: hiredDef.color },
    confirmation_payload: payload,
    client_action: payload?.client_action || null,
    logs,
  };
}
