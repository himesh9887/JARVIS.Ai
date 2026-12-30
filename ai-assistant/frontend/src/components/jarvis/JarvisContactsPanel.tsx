import { useEffect, useState } from 'react';
import { BookUser, MessageCircle, MessageSquare, Phone, Plus, Search, Trash2, Upload } from 'lucide-react';
import { api } from '../../services/api';
import { importBulkContacts, openDialerSafe, openWhatsAppChatSafe, prepareSmsSafe } from '../../utils/nativeBridge';

interface SavedContact {
  jid: string;
  name: string;
  phone: string;
  updated_at?: string;
}

export default function JarvisContactsPanel() {
  const [contacts, setContacts] = useState<SavedContact[]>([]);
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState('');

  async function loadContacts(search = query) {
    setLoading(true);
    try {
      const res = await api.jarvisMobileContacts(search);
      setContacts(res.contacts || []);
    } catch (e: any) {
      setNotice(e?.message || 'Contacts load nahi ho paaye.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadContacts('');
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) {
      setNotice('Naam aur phone number dono daalein.');
      return;
    }
    setSaving(true);
    setNotice('');
    try {
      await api.jarvisMobileSaveContact(name.trim(), phone.trim());
      setName('');
      setPhone('');
      setNotice('Contact successfully save ho gaya!');
      await loadContacts(query);
    } catch (err: any) {
      setNotice(err?.message || 'Contact save nahi ho paaya.');
    } finally {
      setSaving(false);
    }
  }

  async function handleBulkImport() {
    setImporting(true);
    setNotice('');
    try {
      const list = await importBulkContacts();
      const res = await api.jarvisMobileImportContacts(list);
      setNotice(`${res.imported} contacts save ho gaye!`);
      await loadContacts(query);
    } catch (err: any) {
      setNotice(err?.message || 'Contacts import nahi ho paaye.');
    } finally {
      setImporting(false);
    }
  }

  async function handleDelete(jid: string) {
    try {
      await api.jarvisMobileDeleteContact(jid);
      setContacts((prev) => prev.filter((c) => c.jid !== jid));
    } catch (err: any) {
      setNotice(err?.message || 'Delete failed.');
    }
  }

  return (
    <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-5">
      <div className="max-w-4xl mx-auto space-y-4">
        <div className="rounded-2xl border border-white/10 bg-[#0f1624]/90 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookUser className="w-5 h-5 text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white">Saved Contacts ({contacts.length})</h3>
              <p className="text-[11px] text-slate-400">
                Yahan save kiye gaye saare contacts permanently database mein rehte hain — Call, WhatsApp ya SMS 1 tap mein karein.
              </p>
            </div>
          </div>
          <button
            onClick={() => void handleBulkImport()}
            disabled={importing}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 px-3 py-2 text-xs font-semibold text-emerald-200 disabled:opacity-50 shrink-0"
          >
            <Upload className="w-3.5 h-3.5" /> {importing ? 'Importing...' : 'Import All Contacts'}
          </button>
        </div>

        {notice && (
          <div className="rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3.5 py-2 text-xs text-cyan-100 flex items-center justify-between gap-2">
            <span>{notice}</span>
            <button onClick={() => setNotice('')} className="text-cyan-300 hover:text-white">×</button>
          </div>
        )}

        {/* Add Contact Form */}
        <form onSubmit={handleSave} className="rounded-2xl border border-white/10 bg-[#0f1624]/85 p-4 space-y-3">
          <div className="text-xs font-semibold text-white">Naya Contact Save Karein</div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contact Name (e.g. Chacha Ji, Rahul)"
              className="flex-1 min-w-0 rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
            />
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Phone Number (e.g. 9876543210)"
              className="flex-1 min-w-0 rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
            />
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-semibold px-4 py-2 text-xs disabled:opacity-50 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Contact'}
            </button>
          </div>
        </form>

        {/* Search */}
        <div className="flex items-center gap-2 rounded-xl bg-[#0f1624]/85 border border-white/10 px-3 py-2">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            value={query}
            onChange={(e) => {
              const v = e.target.value;
              setQuery(v);
              void loadContacts(v);
            }}
            placeholder="Naam ya number se search karein..."
            className="flex-1 min-w-0 bg-transparent text-xs text-white outline-none placeholder:text-slate-500"
          />
        </div>

        {/* Contact List */}
        <div className="rounded-2xl border border-white/10 bg-[#0f1624]/85 divide-y divide-white/[0.06]">
          {loading ? (
            <div className="p-6 text-center text-xs text-slate-400">Loading contacts...</div>
          ) : contacts.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              Abhi koi contact save nahi hai. Upar form se add karein ya "Import All Contacts" dabayein.
            </div>
          ) : (
            contacts.map((c) => (
              <div key={c.jid} className="p-3 sm:px-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">{c.name}</div>
                  <div className="text-[11px] font-mono text-slate-400">+{c.phone}</div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => openDialerSafe(`+${c.phone}`)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/35 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200"
                  >
                    <Phone className="w-3 h-3" /> Call
                  </button>
                  <button
                    onClick={() => openWhatsAppChatSafe(c.phone, '', false)}
                    className="inline-flex items-center gap-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/35 px-2.5 py-1.5 text-[11px] font-medium text-cyan-200"
                  >
                    <MessageCircle className="w-3 h-3" /> WhatsApp
                  </button>
                  <button
                    onClick={() => prepareSmsSafe(`+${c.phone}`, '')}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/35 px-2.5 py-1.5 text-[11px] font-medium text-indigo-200"
                  >
                    <MessageSquare className="w-3 h-3" /> SMS
                  </button>
                  <button
                    onClick={() => void handleDelete(c.jid)}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/30 px-2 py-1.5 text-[11px] text-rose-200"
                    title="Delete Contact"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
