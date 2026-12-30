export type SensitivityKind =
  | 'file_delete'
  | 'external_message'
  | 'payment'
  | 'system_power'
  | 'unrestricted_shell'
  | 'screen_capture';

export interface SafetyAssessment {
  blocked: boolean;
  requiresConfirmation: boolean;
  kind: SensitivityKind | null;
  reason: string;
}

const RULES: Array<{ kind: SensitivityKind; blocked?: boolean; pattern: RegExp; reason: string }> = [
  {
    kind: 'unrestricted_shell',
    blocked: true,
    pattern: /\b(rm\s+-rf|del\s+\/[sfq]|format\s+[a-z]:|powershell\s+-enc|invoke-expression|iex\s+\(|curl\s+.*\|\s*sh|wget\s+.*\|\s*bash|reg\s+delete|bcdedit|diskpart|chmod\s+777\s+\/|sudo\s+su|arbitrary\s+shell|unrestricted\s+shell|execute\s+shell\s+command)\b/i,
    reason: 'Unrestricted shell or destructive OS command execution is disabled by JARVIS security policy.',
  },
  {
    kind: 'system_power',
    pattern: /\b(shut\s*down|shutdown|shut\s+(?:kr|kar|karo|dde|de|it)|(?:laptop|pc|computer|system)\s+(?:ko\s+)?(?:band|off)\s+(?:kr|kar|karo|karna)|restart\s+(?:pc|computer|system|laptop|machine|kr|kar|karo)|reboot|power\s*off|sleep\s+(?:pc|computer|system|laptop)|hibernate|log\s*off)\b|(?:शट\s*डाउन|रीस्टार्ट|रीबूट|लैपटॉप\s*बंद)/iu,
    reason: 'System power actions (shutdown, restart, reboot, sleep) require explicit user confirmation.',
  },
  {
    kind: 'payment',
    pattern: /\b(pay\s+\$?\d+|make\s+a?\s*payment|send\s+money|wire\s+money|upi\s+transfer|bank\s+transfer|purchase|buy\s+now|checkout|credit\s+card|charge\s+card|transfer\s+funds)\b/i,
    reason: 'Payments and financial transactions always require explicit user confirmation.',
  },
  {
    kind: 'file_delete',
    pattern: /\b(delete|remove|erase|wipe|trash|permanently\s+remove)\b.*\b(file|folder|directory|document|repo|project|data|desktop|downloads)\b/i,
    reason: 'Deleting files or folders always requires explicit user confirmation.',
  },
  {
    kind: 'external_message',
    pattern: /\b(send|post|publish|reply|forward|broadcast|msg|message|bhej|bhejo|kr|kar)\b.*\b(email|mail|whatsapp|sms|message|msg|slack|discord|telegram|tweet|linkedin|instagram)\b|\b(whatsapp)\b.*\b(msg|message|send|bhej|bhejo|kar|kr)\b/i,
    reason: 'Sending external messages or public posts always requires explicit user confirmation.',
  },
];

export function assessSafety(input: string): SafetyAssessment {
  const text = String(input || '').trim();
  // Cancelling a pending shutdown/restart is always safe and should execute immediately.
  if (/\b(cancel|abort|stop|rok|roko|band\s*kar)\b.*\b(shut\s*down|shutdown|restart|reboot)\b|\b(shut\s*down|shutdown|restart|reboot)\b.*\b(cancel|abort|stop|rok|roko|mat\s*kar|mat\s*kr|nahi)\b/i.test(text)) {
    return { blocked: false, requiresConfirmation: false, kind: null, reason: '' };
  }
  for (const rule of RULES) {
    if (rule.pattern.test(text)) {
      if (rule.blocked) {
        return { blocked: true, requiresConfirmation: false, kind: rule.kind, reason: rule.reason };
      }
      return { blocked: false, requiresConfirmation: true, kind: rule.kind, reason: rule.reason };
    }
  }
  return { blocked: false, requiresConfirmation: false, kind: null, reason: '' };
}

/** Registry of live AbortControllers for real Stop Execution & Emergency Stop. */
const activeControllers = new Map<string, { userId: string; kind: 'orchestrate' | 'workflow'; label: string; controller: AbortController; startedAt: string }>();

export function registerRun(runId: string, userId: string, kind: 'orchestrate' | 'workflow', label: string): AbortController {
  const controller = new AbortController();
  activeControllers.set(runId, {
    userId,
    kind,
    label,
    controller,
    startedAt: new Date().toISOString(),
  });
  return controller;
}

export function unregisterRun(runId: string): void {
  activeControllers.delete(runId);
}

export function stopRun(userId: string, runId: string): boolean {
  const entry = activeControllers.get(runId);
  if (!entry || entry.userId !== userId) return false;
  entry.controller.abort('Stopped by user');
  activeControllers.delete(runId);
  return true;
}

export function emergencyStopUser(userId: string): { stoppedCount: number; stoppedIds: string[] } {
  const stoppedIds: string[] = [];
  for (const [id, entry] of activeControllers.entries()) {
    if (entry.userId === userId) {
      entry.controller.abort('Emergency stop triggered by user');
      activeControllers.delete(id);
      stoppedIds.push(id);
    }
  }
  return { stoppedCount: stoppedIds.length, stoppedIds };
}

export function listActiveRuns(userId: string): Array<{ id: string; kind: string; label: string; startedAt: string }> {
  const out: Array<{ id: string; kind: string; label: string; startedAt: string }> = [];
  for (const [id, entry] of activeControllers.entries()) {
    if (entry.userId === userId) {
      out.push({ id, kind: entry.kind, label: entry.label, startedAt: entry.startedAt });
    }
  }
  return out;
}
