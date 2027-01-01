/* Thin wrapper around supabase-js: the only file that knows table and function names.
   The Supabase library (js/vendor/supabase.js, MIT) is loaded only when someone uses cloud sync,
   so the app stays small and fully offline for everyone else. */
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './constants.js';

let clientPromise = null;

function loadLibrary() {
  if (typeof window !== 'undefined' && window.supabase?.createClient) return Promise.resolve(window.supabase);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('./vendor/supabase.js', import.meta.url).href;
    s.async = true;
    s.onload = () => (window.supabase?.createClient ? resolve(window.supabase) : reject(new Error('Supabase library did not load')));
    s.onerror = () => reject(new Error('Could not load the sync library. Check your connection.'));
    document.head.appendChild(s);
  });
}

export function getClient() {
  if (!clientPromise) {
    clientPromise = loadLibrary()
      .then((lib) => lib.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'mbp-auth' },
      }))
      .catch((err) => { clientPromise = null; throw err; });
  }
  return clientPromise;
}

const redirectUrl = () => (typeof location !== 'undefined' ? location.origin + location.pathname : undefined);

const must = ({ data, error }) => {
  if (error) throw Object.assign(new Error(error.message || 'Cloud request failed'), { code: error.code, status: error.status });
  return data;
};

export const CloudAPI = {
  /* ---------- Sign-in with a 6-digit email code (works inside installed apps, unlike links) ---------- */
  async sendCode(email) {
    const c = await getClient();
    must(await c.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: redirectUrl() } }));
  },
  async verifyCode(email, token) {
    const c = await getClient();
    return must(await c.auth.verifyOtp({ email, token, type: 'email' })).user;
  },

  /* ---------- Email or username + password ---------- */
  async signUp(email, password, username) {
    const c = await getClient();
    const data = must(await c.auth.signUp({ email, password, options: { data: username ? { username } : {}, emailRedirectTo: redirectUrl() } }));
    // An email that already has an account comes back as a user with no identities (and no email is sent)
    return { user: data.user, session: data.session, exists: !!data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0 };
  },
  async signInPassword(email, password) {
    const c = await getClient();
    return must(await c.auth.signInWithPassword({ email, password })).user;
  },
  /* null when the username doesn't exist or the password is wrong (the email is never revealed otherwise) */
  async emailForUsername(username, password) {
    const c = await getClient();
    return must(await c.rpc('login_email', { p_username: username, p_password: password }));
  },
  async usernameAvailable(username) {
    const c = await getClient();
    return must(await c.rpc('username_available', { p_username: username }));
  },
  async myUsername() {
    const c = await getClient();
    return must(await c.rpc('my_username'));
  },
  async claimUsername(username) {
    const c = await getClient();
    return must(await c.rpc('claim_username', { p_username: username || '' }));
  },
  async resendSignup(email) {
    const c = await getClient();
    must(await c.auth.resend({ type: 'signup', email, options: { emailRedirectTo: redirectUrl() } }));
  },
  async sendReset(email) {
    const c = await getClient();
    must(await c.auth.resetPasswordForEmail(email, { redirectTo: redirectUrl() }));
  },
  /* type: 'email' (sign-in code), 'signup' (confirm a new account), 'recovery' (forgot password) */
  async verifyTyped(email, token, type) {
    const c = await getClient();
    return must(await c.auth.verifyOtp({ email, token, type })).user;
  },
  async setPassword(password) {
    const c = await getClient();
    return must(await c.auth.updateUser({ password })).user;
  },

  async currentUser() {
    const c = await getClient();
    const { data } = await c.auth.getSession();
    return data?.session?.user || null;
  },
  async onAuthChange(cb) {
    const c = await getClient();
    c.auth.onAuthStateChange((_event, session) => cb(session?.user || null));
  },
  async signOut() {
    const c = await getClient();
    await c.auth.signOut();
  },

  /* ---------- Household (one shared budget) ---------- */
  async myHousehold(uid) {
    const c = await getClient();
    const mine = must(await c.from('household_members').select('household_id, role').eq('user_id', uid).maybeSingle());
    if (!mine) return null;
    const household = must(await c.from('households').select('id, name, invite_code, created_by').eq('id', mine.household_id).maybeSingle());
    const members = must(await c.from('household_members').select('user_id, role, display_name, joined_at').eq('household_id', mine.household_id).order('joined_at'));
    return household ? { household, members, role: mine.role } : null;
  },
  async createHousehold(name, displayName) {
    const c = await getClient();
    return must(await c.rpc('create_household', { p_name: name, p_display_name: displayName || null }));
  },
  async joinHousehold(code, displayName) {
    const c = await getClient();
    return must(await c.rpc('join_household', { p_code: code, p_display_name: displayName || null }));
  },
  async leaveHousehold() {
    const c = await getClient();
    must(await c.rpc('leave_household'));
  },
  async newInviteCode() {
    const c = await getClient();
    return must(await c.rpc('new_invite_code'));
  },
  async deleteMyCloudData() {
    const c = await getClient();
    must(await c.rpc('delete_my_cloud_data'));
  },
  async setDisplayName(hid, uid, name) {
    const c = await getClient();
    must(await c.from('household_members').update({ display_name: (name || '').slice(0, 40) || null }).eq('household_id', hid).eq('user_id', uid));
  },
  async renameHousehold(hid, name) {
    const c = await getClient();
    const clean = String(name || '').trim().slice(0, 60);
    if (!clean) throw new Error('Enter a name for your shared budget.');
    must(await c.from('households').update({ name: clean }).eq('id', hid));
    return clean;
  },

  /* ---------- Cloud receipts (private Supabase Storage bucket) ---------- */
  async uploadReceipt(hid, id, blob) {
    const c = await getClient();
    const { error } = await c.storage.from('receipts').upload(`${hid}/${id}`, blob, {
      upsert: true,
      contentType: blob.type || 'application/octet-stream',
    });
    if (error) throw Object.assign(new Error(error.message || 'Receipt upload failed'), { status: error.statusCode });
  },
  async downloadReceipt(hid, id) {
    const c = await getClient();
    const { data, error } = await c.storage.from('receipts').download(`${hid}/${id}`);
    if (error) {
      if (error.statusCode === '404' || error.status === 404 || /not found/i.test(error.message || '')) return null;
      throw Object.assign(new Error(error.message || 'Receipt download failed'), { status: error.statusCode });
    }
    return data || null;
  },
  async deleteReceipt(hid, id) {
    const c = await getClient();
    const { error } = await c.storage.from('receipts').remove([`${hid}/${id}`]);
    if (error && !/not found/i.test(error.message || '')) {
      throw Object.assign(new Error(error.message || 'Receipt delete failed'), { status: error.statusCode });
    }
  },

  /* ---------- Budget documents ---------- */
  async pullDocs(hid, since) {
    const c = await getClient();
    let q = c.from('budget_docs').select('doc_key, kind, data, deleted, client_t, version, updated_at, updated_by').eq('household_id', hid);
    if (since) q = q.gt('updated_at', since);
    return must(await q.order('updated_at', { ascending: true }));
  },
  /* Saves changed documents; rows edited by someone else meanwhile come back as conflicts to merge */
  async pushDocs(hid, rows) {
    if (!rows.length) return { applied: [], conflicts: [] };
    const c = await getClient();
    return must(await c.rpc('push_docs', { p_hid: hid, p_rows: rows })) || { applied: [], conflicts: [] };
  },
  async subscribe(hid, onRow) {
    const c = await getClient();
    const ch = c.channel(`budget-${hid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'budget_docs', filter: `household_id=eq.${hid}` }, (p) => { if (p.new && p.new.doc_key) onRow(p.new); })
      .subscribe();
    return () => { try { c.removeChannel(ch); } catch {} };
  },

  /* ---------- Reports and history ---------- */
  async putSummaries(hid, rows) {
    if (!rows.length) return;
    const c = await getClient();
    must(await c.from('month_summaries').upsert(rows.map((r) => ({ ...r, household_id: hid })), { onConflict: 'household_id,month' }));
  },
  async dropSummaries(hid, months) {
    if (!months.length) return;
    const c = await getClient();
    must(await c.from('month_summaries').delete().eq('household_id', hid).in('month', months.map((k) => `${k}-01`)));
  },
  async report(months) {
    const c = await getClient();
    return must(await c.rpc('budget_report', { p_months: months }));
  },
  async activity(limit = 30) {
    const c = await getClient();
    return must(await c.rpc('recent_activity', { p_limit: limit })) || [];
  },
  async docVersions(hid, docKey) {
    const c = await getClient();
    return must(await c.from('budget_doc_versions').select('id, version, data, deleted, saved_by, saved_at').eq('household_id', hid).eq('doc_key', docKey).order('version', { ascending: false }).limit(30));
  },

  /* ---------- Personal profile (name, language, look) ---------- */
  async getProfile(uid) {
    const c = await getClient();
    return must(await c.from('profiles').select('data, updated_at').eq('user_id', uid).maybeSingle());
  },
  async putProfile(uid, data) {
    const c = await getClient();
    must(await c.from('profiles').upsert({ user_id: uid, data }, { onConflict: 'user_id' }));
  },

  /* ---------- Feedback (insert-only; readable only in the Supabase dashboard) ---------- */
  async sendFeedback(payload) {
    const c = await getClient();
    must(await c.from('feedback').insert({
      type: payload.type,
      rating: payload.rating || null,
      message: payload.message,
      contact: payload.contact || null,
      lang: payload.lang,
      version: payload.version,
      device: payload.device,
    }));
  },
};
