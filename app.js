import { supabase, supabaseConfigured, signInWithGoogle, signInWithFacebook, handleNativeAuthUrl, sendPhoneOtp, verifyPhoneOtp, startPhoneLink, verifyPhoneLink, signUpUsername, signInUsername, signInEmailPassword, signUpEmailPassword, signInPhonePassword, setAccountPassword, isUsernameEmail, setUsername } from "./supabase.js";
import { importGedcomFile, treeToGedcom } from "./gedcom.js";
import { webPushSupported, webPushPermission, getWebPushToken, requestWebPush } from "./webpush.js";
import { createCalendar, fetchGoogleHolidays } from "./calendar.js";

/* ==========================================================================
   FamilyTree — integrated app (V1 core + V3 Tree, V4 Merge, V5 Profiles,
   V6 Wall/Events, V9 Sharing, V10 Admin, V11 Support/Production)
   Vanilla JS SPA, localStorage-backed demo state (swap for Supabase calls
   using supabase-client-example.js + the supabase-*.sql schemas).
   ========================================================================== */

const seed = {
  account: { name: "Saurabh Sharma", email: "saurabh@example.com", role: "member", personId: "P-10003" },
  people: [
    { id: "P-10000", name: "Ramesh Sharma", gender: "Male", status: "claimed" },
    { id: "P-10009", name: "Sunita Sharma", gender: "Female", status: "claimed" },
    { id: "P-10001", name: "Rakesh Sharma", gender: "Male", status: "claimed", dob: "14 Mar 1968", mobile: "98XXXXXX10" },
    { id: "P-10008", name: "Neha Sharma", gender: "Female", status: "claimed" },
    { id: "P-10002", name: "Sunita Devi", gender: "Female", status: "claimed" },
    { id: "P-10003", name: "Saurabh Sharma", gender: "Male", status: "claimed", me: true, privacy: "Family only", about: "Family profile information can be shown here." },
    { id: "P-10004", name: "Rahul Sharma", gender: "Male", status: "unclaimed", dob: "12 May 1995", mobile: "98XXXXXX21" },
    { id: "P-10006", name: "Rahul Kumar Sharma", gender: "Male", status: "unclaimed", dob: "12 May 1995", mobile: "98XXXXXX21" },
    { id: "P-10005", name: "Amit Sharma", gender: "Male", status: "claimed" }
  ],
  /* Real family graph: normalized relationship edges (see V3_IMPLEMENTATION.md).
     type "parent": `from` is parent of `to`.  type "spouse": undirected link. */
  relationships: [
    { id: "R1", from: "P-10000", to: "P-10001", type: "parent", status: "confirmed" },
    { id: "R2", from: "P-10000", to: "P-10008", type: "parent", status: "confirmed" },
    { id: "R3", from: "P-10009", to: "P-10001", type: "parent", status: "confirmed" },
    { id: "R4", from: "P-10009", to: "P-10008", type: "parent", status: "confirmed" },
    { id: "R5", from: "P-10000", to: "P-10009", type: "spouse", status: "confirmed" },
    { id: "R6", from: "P-10001", to: "P-10003", type: "parent", status: "confirmed" },
    { id: "R7", from: "P-10001", to: "P-10005", type: "parent", status: "confirmed" },
    { id: "R8", from: "P-10002", to: "P-10003", type: "parent", status: "confirmed" },
    { id: "R9", from: "P-10002", to: "P-10005", type: "parent", status: "confirmed" },
    { id: "R10", from: "P-10001", to: "P-10002", type: "spouse", status: "confirmed" },
    { id: "R11", from: "P-10008", to: "P-10004", type: "parent", status: "confirmed" },
    { id: "R12", from: "P-10008", to: "P-10006", type: "parent", status: "confirmed" }
  ],
  connections: [
    { id: "P-10004", name: "Rahul Sharma", relation: "Cousin", status: "pending" },
    { id: "P-10005", name: "Amit Sharma", relation: "Family member", status: "connected" }
  ],
  mergeRequests: [],
  events: [
    { emoji: "🎂", title: "Ramesh Sharma", sub: "Birthday · Tomorrow" },
    { emoji: "💍", title: "Amit & Neha", sub: "Engagement anniversary · 25 August" },
    { emoji: "💒", title: "Rahul & Priya", sub: "Marriage anniversary · 02 September" }
  ],
  posts: [
    { id: 1, author: "Priya Sharma", text: "🎉 Family dinner this Sunday!", likes: 12, comments: 3 },
    { id: 2, author: "Rahul Sharma", text: "📷 Sharing a family memory.", likes: 28, comments: 7 }
  ],
  tickets: [
    { id: "FT-10280", subject: "OTP not received", category: "Login / OTP", priority: "Urgent", status: "Open",
      messages: [{ from: "user", text: "I'm not getting the OTP on my phone." }] },
    { id: "FT-10283", subject: "Two profiles need merging", category: "Duplicate / Merge", priority: "Medium", status: "Open",
      messages: [{ from: "user", text: "There are two entries for my cousin Rahul." }] },
    { id: "FT-10284", subject: "OTP claim not working", category: "Profile Claim", priority: "High", status: "In Progress",
      messages: [
        { from: "user", text: "I created my profile but OTP claim is not working." },
        { from: "staff", text: "Hello! We are checking your claim request." },
        { from: "user", text: "Okay, thank you." }
      ] }
  ],
  audit: [
    { text: "Admin reviewed merge request", time: "2 min ago" },
    { text: "Admin suspended account", time: "1 hr ago" }
  ]
};

let state = { account: {}, people: [], relationships: [], connections: [], mergeRequests: [], events: [], posts: [], tickets: [], audit: [], treeId: null };
let loggedIn = false;
let currentUser = null;
let treeScale = 1;
const removedEdgeKeys = new Set(); // links the user removed on purpose (so auto-fixers never re-create them)
const edgeKey = (a, b, t) => t === "spouse" ? [a, b].sort().join("|") + "|spouse" : a + "|" + b + "|" + t;
let activeProfileId = null;
let activeTicketId = null;
let addRelativeTargetId = null;
let addRelativeTypeKey = null;
let addRelativeMode = "new";
let addRelativePhotoFile = null;
let addRelativePersonId = null;
const RELATION_TYPES = {
  wife: { label: "Wife", gender: "Female", edgeType: "spouse" },
  husband: { label: "Husband", gender: "Male", edgeType: "spouse" },
  son: { label: "Son", gender: "Male", edgeType: "child" },
  daughter: { label: "Daughter", gender: "Female", edgeType: "child" },
  father: { label: "Father", gender: "Male", edgeType: "parent" },
  mother: { label: "Mother", gender: "Female", edgeType: "parent" },
  brother: { label: "Brother", gender: "Male", edgeType: "sibling" },
  sister: { label: "Sister", gender: "Female", edgeType: "sibling" }
};

function save() { return persistState(); }

/* Joined tree: every write goes through the join_sync() database function, which decides per row what this
   member may do. We only send rows that are new, or that this member is allowed to edit. */
function personToRow(p) {
  return { id: p.id, person_code: p.personCode || p.id, full_name: p.name, dob: normalizeDate(p.dob), gender: p.gender || null, mobile: p.mobile || null, email: p.email || null, avatar_url: p.avatar_url || null, status: p.status || "unclaimed",
    nickname: p.nickname || null, show_nickname: !!p.showNickname, birth_place: p.birthPlace || null, current_place: p.currentPlace || null, life_status: p.lifeStatus || "living", details: p.details || {}};
}
let joinSyncChain = Promise.resolve();
function joinSyncState() {
  joinSyncChain = joinSyncChain.then(async () => {
    const j = state.joined; if (!j) return true;
    const joinSnapKey = r => JSON.stringify(r);
    const people = state.people.filter(p => !p.external && (!j.known.has(p.id) || canEditPerson(p))).map(personToRow).filter(r => personSnap.get("j:" + r.id) !== joinSnapKey(r));
    const rels = state.relationships.filter(r => !j.knownRels.has(r.id) || r.status === "removed").map(r => ({ id: isUuid(r.id) ? r.id : crypto.randomUUID(), person_a_id: r.from, person_b_id: r.to, relationship_type: r.type, created_at: r.created_at || new Date().toISOString(), status: r.status === "removed" ? "removed" : "active" }));
    if (!people.length && !rels.length) return true;
    const { data, error } = await supabase.rpc("join_sync", { p_tree_id: j.treeId, p_people: people, p_rels: rels });
    if (error) { console.error("join_sync failed", error); toast("Server save failed: " + error.message); return false; }
    people.forEach(r => personSnap.set("j:" + r.id, joinSnapKey(r)));
    state.people.forEach(p => j.known.add(p.id));
    state.relationships.forEach(r => { if (isUuid(r.id)) j.knownRels.add(r.id); });
    if (data && data.skipped) toast("Kuch changes allowed nahi the (approval ke baad purane profile edit ho sakte hain)");
    return !(data && data.skipped);
  }).catch(e => { console.error(e); toast("Server save failed: " + (e.message || e)); return false; });
  return joinSyncChain;
}

/* Last version of each profile that this device loaded from / wrote to the server. persistState() only sends profiles that differ. */
const personSnap = new Map();
function ownedPersonRows() {
  return state.people.filter(p => p.me || p.claimed_by === currentUser.id || p.created_by === currentUser.id).map(p => ({
    id: p.id, person_code: p.personCode || p.id, full_name: p.name, dob: normalizeDate(p.dob), gender: p.gender || null, mobile: p.mobile || null, email: p.email || null, avatar_url: p.avatar_url || null, status: p.status || 'unclaimed', claimed_by: p.claimed_by || (p.me ? currentUser.id : null), created_by: p.created_by || currentUser.id,
    nickname: p.nickname || null, show_nickname: !!p.showNickname, birth_place: p.birthPlace || null, current_place: p.currentPlace || null, life_status: p.lifeStatus || 'living', details: p.details || {}
  }));
}
function markPersonsPersisted() { personSnap.clear(); try { ownedPersonRows().forEach(r => personSnap.set(r.id, JSON.stringify(r))); } catch (e) { logErr("markPersonsPersisted", e); } }
async function persistState() {
  if (treeViewing) { toast("This tree is read-only"); return false; }
  if (!supabase || !currentUser || !state.treeId) { toast("Server save unavailable: sign in and open your own tree"); return false; }
  if (state.joined) return await joinSyncState();
  try {
    // Only write persons this user owns/claims; rewriting other people's rows is what RLS rejects (403 / 42501) and it fails the whole batch.
    // Write ONLY profiles that really changed on this device. Re-sending every owned profile from a stale copy
    // silently overwrote edits made meanwhile by other admins/members (and logged them under the owner's name).
    const peopleRows = ownedPersonRows().filter(r => personSnap.get(r.id) !== JSON.stringify(r));
    if (peopleRows.length) { const { error } = await supabase.from('persons').upsert(peopleRows, { onConflict: 'id' }); if (error) throw error; peopleRows.forEach(r => personSnap.set(r.id, JSON.stringify(r))); }
    const memberRows = state.people.filter(p => !p.external).map(p => ({ tree_id: state.treeId, person_id: p.id, added_by: currentUser.id, role: personTreeRole(p) }));
    // Insert only missing members (ON CONFLICT DO NOTHING) so existing rows never hit the UPDATE policy; role changes are updated explicitly below.
    if (memberRows.length) { const { error } = await supabase.from('tree_members').upsert(memberRows, { onConflict: 'tree_id,person_id', ignoreDuplicates: true }); if (error) throw error; }
    for (const p of state.people.filter(x => !x.external)) {
      const role = personTreeRole(p);
      if (p.savedRole && p.savedRole !== role) {
        const { error } = await supabase.from('tree_members').update({ role }).eq('tree_id', state.treeId).eq('person_id', p.id); if (error) throw error;
      }
      p.savedRole = role;
    }
    const relRows = state.relationships.filter(r => !r.tree_id || r.tree_id === state.treeId).map(r => ({ id: isUuid(r.id) ? r.id : crypto.randomUUID(), tree_id: state.treeId, person_a_id: r.from, person_b_id: r.to, relationship_type: r.type, created_by: currentUser.id, created_at: r.created_at || new Date().toISOString(), status: r.status === 'removed' ? 'removed' : 'active' }));
    if (relRows.length) { const { error } = await supabase.from('relationships').upsert(relRows, { onConflict: 'id' }); if (error) throw error; }
    return true;
  } catch (e) { console.error('Supabase save failed', e); toast('Server save failed: ' + (e?.message || String(e))); return false; }
}
function isUuid(v) { return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v); }
function normalizeDate(v) { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0,10); }
function initials(n) { return n.split(" ").map(x => x[0]).slice(0, 2).join("").toUpperCase(); }
/* Privacy: other people's mobile numbers and e-mails are never shown in full. Only the person themself (p.me) sees their own.
   Display only: the real values stay in state/DB, so saving never writes a masked value. */
function maskMobile(m) { const d = String(m || "").replace(/\D/g, ""); return d ? "XXXXXX" + d.slice(-4) : ""; }
function maskEmail(e) { const [u, dom] = String(e || "").split("@"); return dom ? (u[0] || "") + "*****@" + dom : (e ? "*****" : ""); }
function showMobile(p) { return p ? (p.me ? p.mobile || "" : maskMobile(p.mobile)) : ""; }
function showEmail(p) { return p ? (p.me ? p.email || "" : maskEmail(p.email)) : ""; }
function avatarHTML(p, cls) {
  cls = cls || "";
  const [bg, fg] = avatarPalette(p);
  // If the photo link is dead (404 / expired short link) the onerror handler swaps in the initials avatar.
  if (p.avatar_url) return `<div class="avatar ${cls}" style="padding:0;overflow:hidden"><img src="${esc(p.avatar_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-ini="${esc(initials(p.name))}" data-bg="${bg}" data-fg="${fg}" onerror="avatarFallback(this)" style="width:100%;height:100%;object-fit:cover;border-radius:inherit"></div>`;
  return `<div class="avatar ${cls}" style="background:${bg};color:${fg}">${esc(initials(p.name))}</div>`;
}
/* Gender-based tint (blue/rose, the common family-tree convention), with a
   deterministic hash-based fallback palette when gender isn't set, so the
   same person always gets the same color without needing to store one. */
function avatarFallback(img) {
  const b = img.parentNode; if (!b) return;
  b.style.padding = ""; b.style.overflow = "";
  b.style.background = img.dataset.bg; b.style.color = img.dataset.fg;
  b.textContent = img.dataset.ini;
}
function avatarPalette(p) {
  if (p.gender === "Male") return ["#e6effb", "#2f6fb8"];
  if (p.gender === "Female") return ["#fbe4ec", "#c23572"];
  const palette = [
    ["#efe9f5", "#6b4a94"], // plum/lavender
    ["#e8f2ea", "#3f7a54"], // sage
    ["#fdf0dc", "#b8811f"], // gold
    ["#fde8df", "#c2612f"], // terracotta
  ];
  const seed = p.id || p.name || "";
  let h = 0;
  for (let i = 0; i < String(seed).length; i++) h = (h * 31 + String(seed).charCodeAt(i)) >>> 0;
  return palette[h % palette.length];
}
function toast(msg) { const x = document.createElement("div"); x.className = "toast"; x.textContent = msg; document.body.appendChild(x); setTimeout(() => x.remove(), 2200); }
function esc(s) { return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
/* Safe value for a JS string INSIDE an inline onclick="fn('...')": esc() alone is not enough there, because the browser
   decodes &#39; back to a quote before the JS runs. This hex-escapes every character that could break out. */
function jsq(v) { return String(v ?? "").replace(/[\\'"<>&\n\r\u2028\u2029]/g, c => "\\x" + c.charCodeAt(0).toString(16).padStart(2, "0")); }
/* Failures that used to be swallowed silently now leave a trace in the browser console (open DevTools / chrome://inspect). */
function logErr(where, e) { try { console.warn("[FamilyTree] " + where + ":", e && e.message ? e.message : e); } catch (_) {} }
/* "View another person's own tree" mode: state.people/relationships are temporarily swapped for that
   person's tree (read-only). treeViewing.backup holds MY tree so "Back to my tree" restores it instantly. */
let treeViewing = null; // { ownerId, ownerName, backup: { people, relationships, treeCenterId, treeExpanded, treeScale } }
function me() {
  if (treeViewing) return state.people.find(p => p.id === treeViewing.ownerId) || state.people[0];
  return state.people.find(p => p.me);
}
function myself() { return treeViewing ? treeViewing.backup.people.find(p => p.me) : me(); } // the signed-in user's own person card
function isStaff() { return state.account.role === "admin" || state.account.role === "support" || state.account.mainAdmin === true; }
function isMainAdmin() { return state.account.mainAdmin === true; } // checked on the server (is_main_admin); Production page is for this person only
function isAdmin() { return state.account.role === "admin"; }
/* Per-tree admin role (distinct from the system-wide isStaff/isAdmin above).
   Owner = created the tree. Admin = promoted by the owner, can add/edit
   relatives in THIS tree only. Member = view-only for role management. */
function personTreeRole(p) { return (p && p.treeRole) || (p && p.me ? "owner" : "member"); }
function myTreeRole() { return personTreeRole(me()); }
function isTreeOwner() { return myTreeRole() === "owner"; }
function canEditTree() { if (treeViewing) return false; return myTreeRole() === "owner" || myTreeRole() === "admin"; }
/* Any tree admin (or the owner) can add or remove other admins. The owner itself can never be removed. */
function canManageAdmins() { return canEditTree(); }
/* Backup (GEDCOM export): the owner AND every tree admin (e.g. the 2nd admin who joined this tree). Plain members and pending joiners cannot. */
function canBackupTree() { return !treeViewing && !isPendingJoiner() && (!state.joined || canEditTree()); }
/* Anyone can add relatives directly onto their own card, even if they're
   not a tree owner/admin. Everyone else's card still needs edit rights. */
function canAddRelativeTo(targetId) { if (treeViewing) return false; if (state.joined) return true; return canEditTree() || targetId === me().id; }
/* Joined-tree mode: a new member who asked to join someone else's tree.
   pending  = may ADD new profiles/links only (cannot edit or delete anything that existed before)
   approved = may also edit old unclaimed profiles. The server (join_sync) enforces the same rules. */
function isPendingJoiner() { return !!state.joined && state.joined.status === "pending"; }
function treeRoleLabel(r) { return r === "owner" ? "Owner" : r === "admin" ? "Admin" : "Member"; }
function treeRoleBadgeClass(r) { return r === "owner" ? "sage" : r === "admin" ? "plum" : ""; }

/* ==========================================================================
   Real Family Graph engine
   Relationships are stored as edges (see state.relationships), not as
   hard-coded text. Everything below derives labels/paths/layout from those
   edges — satisfies V3_IMPLEMENTATION.md acceptance tests 4–8.
   ========================================================================== */
function personById(id) { return state.people.find(p => p.id === id); }
function nextRelId() { return crypto.randomUUID(); }

function edgeExists(from, to, type) {
  return state.relationships.some(r =>
    r.type === type && ((r.from === from && r.to === to) || (type === "spouse" && r.from === to && r.to === from))
  );
}
function addEdge(from, to, type) {
  if (from === to) return null;
  if (edgeExists(from, to, type)) return null; // acceptance test 7: no duplicate edges
  const e = { id: nextRelId(), from, to, type, status: "confirmed", created_at: new Date().toISOString() };
  removedEdgeKeys.delete(edgeKey(from, to, type));
  state.relationships.push(e);
  return e;
}
/* "Father: X · Husband: Y" — a short who-is-this line, so people with the same name can be told apart. */
function kinLine(p) {
  if (!p) return "";
  const pars = parentsOf(p.id).map(personById).filter(Boolean);
  const father = pars.find(x => x.gender === "Male"), mother = pars.find(x => x.gender === "Female");
  const sps = spousesOf(p.id).map(personById).filter(Boolean).map(x => x.name);
  const spLabel = p.gender === "Female" ? "Husband" : p.gender === "Male" ? "Wife" : "Spouse";
  const bits = [];
  if (father) bits.push("Father: " + father.name); else if (mother) bits.push("Mother: " + mother.name); else if (pars[0]) bits.push("Parent: " + pars[0].name);
  if (sps.length) bits.push(spLabel + ": " + sps.join(", ")); else if (p.details?.marriage?.spouse) bits.push(spLabel + ": " + p.details.marriage.spouse);
  return bits.join(" · ");
}
/* Marriage date belongs to the COUPLE: use my own date, otherwise my spouse's. */
function marriageDateOf(p) {
  if (!p) return "";
  if (p.details?.marriage?.date) return p.details.marriage.date;
  for (const sid of spousesOf(p.id)) { const d = personById(sid)?.details?.marriage?.date; if (d) return d; }
  return "";
}
/* Short "who is the husband / wife" text for tree cards. Empty when the person is not married. */
function spouseCardLine(p) {
  if (!p) return "";
  const names = spousesOf(p.id).map(personById).filter(Boolean).map(x => x.name);
  if (!names.length && p.details?.married === "yes" && p.details?.marriage?.spouse) names.push(p.details.marriage.spouse);
  return names.length ? names[0] + (names.length > 1 ? " +" + (names.length - 1) : "") : "";
}
/* Setting the marriage date on the wife also sets it on the husband (and the other way round). */
function syncMarriageDate(id) {
  const p = personById(id); if (!p) return;
  const date = marriageDateOf(p); if (!date) return;
  [p, ...spousesOf(id).map(personById)].filter(Boolean).forEach(x => {
    if (x.details?.marriage?.date === date) return;
    if (x !== p && !canEditPerson(x)) return;   // someone else's own profile: it still shows the shared date (marriageDateOf)
    x.details = { ...(x.details || {}), married: "yes", marriage: { ...(x.details?.marriage || {}), date } };
  });
}
function clearSpouseMarriageDate(id) {
  spousesOf(id).map(personById).filter(x => x && x.details?.marriage?.date && canEditPerson(x))
    .forEach(x => { x.details = { ...x.details, marriage: { ...x.details.marriage, date: "" } }; });
}
/* Always unique: the same link can exist twice in the data (e.g. imported both ways, or A-B and B-A), which used to draw the same person twice. */
function parentsOf(id) { return [...new Set(state.relationships.filter(r => r.type === "parent" && r.to === id).map(r => r.from))]; }
function childrenOf(id) { return [...new Set(state.relationships.filter(r => r.type === "parent" && r.from === id).map(r => r.to))]; }
function spousesOf(id) { return [...new Set(state.relationships.filter(r => r.type === "spouse" && (r.from === id || r.to === id)).map(r => r.from === id ? r.to : r.from))]; }
function siblingsOf(id) {
  const ps = parentsOf(id);
  const set = new Set();
  ps.forEach(p => childrenOf(p).forEach(c => { if (c !== id) set.add(c); }));
  return [...set];
}

/* Redirect/merge all edges from a removed person onto a kept person (acceptance test 8) */
function reassignEdges(removedId, keptId) {
  state.relationships = state.relationships
    .map(r => ({ ...r, from: r.from === removedId ? keptId : r.from, to: r.to === removedId ? keptId : r.to }))
    .filter(r => r.from !== r.to); // drop self-edges created by the merge
  // de-duplicate
  const seen = new Set(); const out = [];
  for (const r of state.relationships) {
    const key = r.type + ":" + (r.type === "spouse" ? [r.from, r.to].sort().join("-") : r.from + "-" + r.to);
    if (seen.has(key)) continue;
    seen.add(key); out.push(r);
  }
  state.relationships = out;
}

/* BFS shortest path between two people, returning a list of steps:
   { dir: 'up'|'down'|'spouse', personId } — 'up' = moved to a parent,
   'down' = moved to a child, 'spouse' = moved to a spouse. */
function findRelationshipPath(fromId, toId) {
  if (fromId === toId) return [];
  const visited = new Set([fromId]);
  const queue = [[fromId, []]];
  while (queue.length) {
    const [cur, path] = queue.shift();
    const neighbors = [
      ...parentsOf(cur).map(id => ({ id, dir: "up" })),
      ...childrenOf(cur).map(id => ({ id, dir: "down" })),
      ...spousesOf(cur).map(id => ({ id, dir: "spouse" }))
    ];
    for (const n of neighbors) {
      if (visited.has(n.id)) continue;
      const newPath = [...path, { dir: n.dir, personId: n.id }];
      if (n.id === toId) return newPath;
      visited.add(n.id);
      queue.push([n.id, newPath]);
    }
  }
  return null; // not connected
}

function ordinal(n) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
function repeat(str, n) { return n > 0 ? str.repeat(n) : ""; }

/* Turn an ups/downs generational distance into a relationship label. */
function labelFromUpsDowns(ups, downs, gender) {
  const pick = (m, f, n) => gender === "Male" ? m : gender === "Female" ? f : n;
  if (ups === 0 && downs === 0) return "Self";
  if (downs === 0) {
    if (ups === 1) return pick("Father", "Mother", "Parent");
    return repeat("Great-", ups - 2) + pick("Grandfather", "Grandmother", "Grandparent");
  }
  if (ups === 0) {
    if (downs === 1) return pick("Son", "Daughter", "Child");
    return repeat("Great-", downs - 2) + pick("Grandson", "Granddaughter", "Grandchild");
  }
  if (ups === 1 && downs === 1) return pick("Brother", "Sister", "Sibling");
  if (downs === 1) return repeat("Great-", ups - 2) + pick("Uncle", "Aunt", "Aunt/Uncle");
  if (ups === 1) {
    if (downs === 2) return pick("Nephew", "Niece", "Niece/Nephew");
    return repeat("Great-", downs - 3) + "Grand-" + pick("Nephew", "Niece", "Niece/Nephew");
  }
  const degree = Math.min(ups, downs) - 1, removed = Math.abs(ups - downs);
  return `${ordinal(degree)} cousin` + (removed ? `, ${removed}x removed` : "");
}

/* Label for ONE path (shared by the single-answer and the all-relationships code) */
function labelOfPath(path, toId) {
  const spouseHops = path.filter(s => s.dir === "spouse").length;
  const blood = path.filter(s => s.dir !== "spouse");
  const ups = blood.filter(s => s.dir === "up").length;
  const downs = blood.filter(s => s.dir === "down").length;
  const targetGender = personById(toId)?.gender;
  if (blood.length === 0 && spouseHops === 1) return targetGender === "Male" ? "Husband" : targetGender === "Female" ? "Wife" : "Spouse";
  let label = labelFromUpsDowns(ups, downs, targetGender);
  if (spouseHops > 0) label = label.replace(/^[^,]+/, "$&-in-law");   // "2nd cousin-in-law, 1x removed"
  return label;
}

/* Full derivation: path -> { label, chainNames, hasInLaw } */
function deriveRelationship(fromId, toId) {
  const path = findRelationshipPath(fromId, toId);
  if (path === null) return { label: "Not connected", chain: [], path: null };
  if (path.length === 0) return { label: "Same person", chain: [personById(fromId)?.name], path: [] };
  const chain = [personById(fromId)?.name, ...path.map(s => personById(s.personId)?.name)];
  return { label: labelOfPath(path, toId), chain, path };
}

/* Two people can be related in MORE than one way (e.g. 2nd cousins by blood AND brothers-in-law through a marriage).
   The shortest path only finds one of them, so this walks every simple path that is at most 3 steps longer than the shortest,
   keeps the shortest path for each DIFFERENT label, and returns them shortest-first (at most `max`). */
function findRelationshipPaths(fromId, toId, max = 4) {
  if (fromId === toId) return [];
  const shortest = findRelationshipPath(fromId, toId);
  if (shortest === null) return [];
  const limit = Math.max(shortest.length + 3, 8);
  const nbrs = id => [
    ...parentsOf(id).map(x => ({ id: x, dir: "up" })),
    ...childrenOf(id).map(x => ({ id: x, dir: "down" })),
    ...spousesOf(id).map(x => ({ id: x, dir: "spouse" }))
  ];
  const dist = new Map([[toId, 0]]);                 // steps from every person to the target (the graph is symmetric)
  for (let q = [toId], i = 0; i < q.length; i++) nbrs(q[i]).forEach(n => { if (!dist.has(n.id)) { dist.set(n.id, dist.get(q[i]) + 1); q.push(n.id); } });
  const found = new Map();                            // label -> shortest path with that label
  const consider = path => { const l = labelOfPath(path, toId); const old = found.get(l); if (!old || path.length < old.length) found.set(l, path); };
  consider(shortest);
  let budget = 30000;
  const seen = new Set([fromId]);
  const walk = (cur, path) => {
    if (budget-- <= 0) return;
    for (const n of nbrs(cur)) {
      if (seen.has(n.id)) continue;
      const d = dist.get(n.id); if (d === undefined || path.length + 1 + d > limit) continue;
      const np = [...path, { dir: n.dir, personId: n.id }];
      const last = path[path.length - 1];
      if (last) {
        const prev = path.length > 1 ? path[path.length - 2].personId : fromId;
        if (last.dir === "down" && n.dir === "up") continue;                                            // child -> other parent is not a second relation
        if (last.dir === "up" && n.dir === "spouse" && parentsOf(prev).includes(n.id)) continue;        // mother -> father is just "Father"
        if (last.dir === "spouse" && n.dir === "down" && childrenOf(prev).includes(n.id)) continue;     // spouse -> own child is just "Son/Daughter"
      }
      if (n.id === toId) { consider(np); continue; }
      seen.add(n.id); walk(n.id, np); seen.delete(n.id);
    }
  };
  walk(fromId, []);
  return [...found.entries()].map(([label, path]) => ({ label, path })).sort((x, y) => x.path.length - y.path.length).slice(0, max);
}

/* Generation index of every person reachable from `rootId` (0 = root,
   negative = ancestors, positive = descendants; spouses share their
   partner's generation). Used to lay the tree out in rows. */
/* A married woman's OWN parents/siblings are hidden in the default tree. They show only when
   her tree icon is clicked ("branch view"). */
function hidesParents(id) {
  const p = personById(id);
  return !!p && !p.me && p.gender === "Female" && spousesOf(id).length > 0 && parentsOf(id).length > 0;
}
let branchView = null; // { id, prevCenter } while a married woman's own family branch is open

/* A married woman's tree opens with BOTH families: husband and wife in the middle, his family (maa-baap, bhai-behen) on the
   left, her family on the right. Returns { w, h } when `id` is a married woman, else null. */
function coupleOf(id) {
  const p = personById(id);
  if (!p || p.gender !== "Female") return null;
  const h = spousesOf(id).find(x => personById(x));
  return h ? { w: id, h } : null;
}
function coupleFocus() { return coupleOf((branchView && branchView.id) || treeCenterId || (me() && me().id)); }
/* id + every ancestor of id */
function lineOf(id) {
  const out = new Set([id]);
  out.forEach(x => parentsOf(x).forEach(p => out.add(p)));   // a Set also visits what is added while looping
  return out;
}
/* Everybody who belongs to id's OWN family (ancestors, brothers/sisters and their children...), not id and not id's own children. */
function familyOf(id) {
  const out = lineOf(id);
  out.delete(id);
  [...out].forEach(a => spousesOf(a).forEach(s => out.add(s)));
  out.forEach(x => childrenOf(x).forEach(c => { if (c !== id) { out.add(c); spousesOf(c).forEach(s => { if (s !== id) out.add(s); }); } }));
  return out;
}

function computeBranchGenerations(xId) {
  // Branch view of X: X + husband/wife; X's parents (and the other parent); X's brothers & sisters with their spouses and ALL their
  // descendants; and X's OWN children, their spouses, grandchildren... For a married woman the husband's parents and
  // brothers & sisters (with their families) are shown too.
  const gen = { [xId]: 0 };
  const place = (id, g) => { if (id && !(id in gen)) { gen[id] = g; return true; } return false; };
  const addSpouses = (id, g) => spousesOf(id).forEach(sp => place(sp, g));
  const down = (id, g) => childrenOf(id).forEach(c => { if (place(c, g + 1)) { addSpouses(c, g + 1); down(c, g + 1); } });
  addSpouses(xId, 0);
  const parents = parentsOf(xId);
  parents.forEach(pa => place(pa, -1));
  parents.forEach(pa => addSpouses(pa, -1));
  parents.forEach(pa => down(pa, -1));
  down(xId, 0);
  const couple = coupleOf(xId);
  if (couple) {
    const his = parentsOf(couple.h);
    his.forEach(pa => place(pa, -1));
    his.forEach(pa => addSpouses(pa, -1));
    his.forEach(pa => down(pa, -1));
    down(couple.h, 0);
  }
  return gen;
}
function openBranch(id) {
  if (!personById(id)) return;
  if (!parentsOf(id).length) { toast("Is ke parents ki details abhi add nahi hain"); return; }
  if (!branchView) branchView = { prevCenter: treeCenterId };
  branchView.id = id;
  treeExpanded = new Set();
  // nobody of their own recorded yet (no wife/husband, no children): open with the "+ Add wife / son / daughter" boxes already showing
  if (!spousesOf(id).length && !childrenOf(id).length && canAddRelativeTo(id)) treeExpanded.add(id);
  treeCenterId = id; treeScale = 1;
  go("tree"); requestAnimationFrame(drawTreeConnectors);
}
function exitBranch() {
  if (!branchView) return;
  treeCenterId = branchView.prevCenter; branchView = null; treeExpanded = new Set(); treeScale = 1;
  go("tree"); requestAnimationFrame(drawTreeConnectors);
}

/* Default tree: me + my siblings (+ spouses, + all our children); my parents (+ their siblings, spouses and the
   uncles' children - a bua's husband shows but NOT her children); grandparents and higher ancestors with the
   BROTHERS of each ancestor and their wives (no children). A married woman's own parents/siblings stay hidden
   (they open from her tree icon). */
function computeDefaultGenerations(rootId) {
  const gen = {};
  const place = (id, g) => { if (id && !(id in gen)) { gen[id] = g; return true; } return false; };
  const addSpouses = (id, g) => spousesOf(id).forEach(sp => place(sp, g));
  const addDesc = (id, g) => childrenOf(id).forEach(c => { if (place(c, g + 1)) { addSpouses(c, g + 1); addDesc(c, g + 1); } });
  const sibs = id => { const out = new Set(); parentsOf(id).forEach(p => { if (p in gen) childrenOf(p).forEach(c => { if (c !== id) out.add(c); }); }); return [...out]; };
  const isFemale = id => (personById(id) || {}).gender === "Female";
  place(rootId, 0); addSpouses(rootId, 0);
  // ancestors, level by level (a married woman's own parents are not walked)
  const levels = [];
  let frontier = [rootId], g = 0;
  while (frontier.length) {
    const next = [];
    frontier.forEach(id => {
      if (id !== rootId && hidesParents(id)) return;
      parentsOf(id).forEach(p => { place(p, g - 1); if (!next.includes(p)) next.push(p); });
    });
    g--;
    next.forEach(p => addSpouses(p, g));
    if (next.length) levels.push(next);
    frontier = next;
  }
  // my own generation: siblings + spouses + everybody's children
  sibs(rootId).forEach(sb => { if (place(sb, 0)) addSpouses(sb, 0); });
  addDesc(rootId, 0);
  sibs(rootId).forEach(sb => addDesc(sb, 0));
  // siblings of my ancestors
  levels.forEach((lvl, i) => {
    const k = i + 1, lg = -k;
    lvl.forEach(a => sibs(a).forEach(sb => {
      if (isFemale(sb) && k > 1) return;               // dada's sisters etc: not shown
      if (place(sb, lg)) {
        addSpouses(sb, lg);                              // uncle's wife / bua's husband
        if (k === 1 && !isFemale(sb)) childrenOf(sb).forEach(c => place(c, lg + 1)); // cousins only via uncles, not via bua
      }
    }));
  });
  return gen;
}

function computeGenerations(rootId) {
  if (branchView) return computeBranchGenerations(branchView.id);
  if (!treeViewing || treeViewing.defaultRules) {
    const gen = computeDefaultGenerations(rootId), couple = coupleOf(rootId);
    if (couple) Object.entries(computeDefaultGenerations(couple.h)).forEach(([id, g]) => { if (!(id in gen)) gen[id] = g; });   // husband's family too
    return gen;
  }
  const gen = { [rootId]: 0 };
  const queue = [rootId];
  while (queue.length) {
    const cur = queue.shift();
    const g = gen[cur];
    // Married-in women (and relatives with their OWN account/tree) are shown as a card, but THEIR parents/siblings
    // are not pulled into this tree; they open via the top-right tree icon on that card.
    const cp = personById(cur) || {};
    const ownAcct = !treeViewing && !!cp.claimed_by && !cp.me && cp.claimed_by !== (currentUser && currentUser.id);
    const boundary = cur !== rootId && (ownAcct || (!treeViewing && hidesParents(cur)));
    if (!boundary) parentsOf(cur).forEach(id => { if (!(id in gen)) { gen[id] = g - 1; queue.push(id); } });
    childrenOf(cur).forEach(id => { if (!(id in gen)) { gen[id] = g + 1; queue.push(id); } });
    spousesOf(cur).forEach(id => { if (!(id in gen)) { gen[id] = g; queue.push(id); } });
  }
  return gen;
}

/* ---------------- nav config ---------------- */
const INDIAN_STATES = ["Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh", "Chhattisgarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal"];
/* State dropdown. A saved value that is not in the list (older free-text entry, or another country) stays selectable so nothing is lost. */
function stateSelectHTML(id, current, cityPrefix) {
  const cur = String(current || "").trim();
  const extra = cur && !INDIAN_STATES.some(s => s.toLowerCase() === cur.toLowerCase()) ? [cur] : [];
  const match = s => cur && s.toLowerCase() === cur.toLowerCase();
  return `<select id="${id}" ${cityPrefix ? `onchange="cityStateChanged('${cityPrefix}')"` : ""}><option value="">— Select state —</option>${[...INDIAN_STATES, ...extra].map(s => `<option value="${esc(s)}" ${match(s) || (extra.length && s === cur) ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>`;
}
/* ---------------- City dropdown that follows the State ----------------
   Cities come from /data/india-cities.json (loaded once, ~19 KB gzipped). The real value always lives in the text input
   #<prefix>City (so every existing save/read keeps working); the <select> is just a picker on top of it. Villages / places that are
   not in the list: choose "Other" and type them. If the file cannot load, the field simply stays a normal text box. */
let CITY_DATA = null, cityLoading = null;
function loadCities() {
  if (CITY_DATA) return Promise.resolve(CITY_DATA);
  if (!cityLoading) cityLoading = fetch("/data/india-cities.json").then(r => r.ok ? r.json() : null).then(j => (CITY_DATA = j)).catch(() => null);
  return cityLoading;
}
function cityFieldHTML(prefix, current) {
  return `<select id="${prefix}CitySel" data-city-prefix="${prefix}" onchange="cityPicked('${prefix}')" style="display:none"></select>
    <input id="${prefix}City" value="${esc(current || "")}" placeholder="Pehle state chunein, ya yahin shehar likhein" style="margin-top:6px">`;
}
function syncCityWidget(prefix) {
  const sel = document.getElementById(prefix + "CitySel"), inp = document.getElementById(prefix + "City"), st = document.getElementById(prefix + "State");
  if (!sel || !inp) return;
  const list = CITY_DATA && st && CITY_DATA[st.value];
  if (!list || !list.length) { sel.style.display = "none"; inp.style.display = ""; inp.placeholder = "Shehar / gaon likhein"; sel.dataset.state = st ? st.value : ""; return; }
  const cur = inp.value.trim();
  const inList = list.find(c => c.toLowerCase() === cur.toLowerCase());
  sel.innerHTML = `<option value="">— Select city —</option>` + list.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join("") + `<option value="__other__">Other (type manually)…</option>`;
  sel.style.display = "";
  if (inList) { sel.value = inList; inp.value = inList; inp.style.display = "none"; }
  else if (cur) { sel.value = "__other__"; inp.style.display = ""; inp.placeholder = "Shehar / gaon likhein"; }
  else { sel.value = ""; inp.style.display = "none"; }
  sel.dataset.state = st.value;
}
function cityPicked(prefix) {
  const sel = document.getElementById(prefix + "CitySel"), inp = document.getElementById(prefix + "City"); if (!sel || !inp) return;
  if (sel.value === "__other__") { inp.value = ""; inp.style.display = ""; inp.placeholder = "Shehar / gaon likhein"; inp.focus(); }
  else { inp.value = sel.value; inp.style.display = "none"; }
}
async function cityStateChanged(prefix) {
  const sel = document.getElementById(prefix + "CitySel"), inp = document.getElementById(prefix + "City"); if (!sel || !inp) return;
  await loadCities();
  const prevList = (CITY_DATA && CITY_DATA[sel.dataset.state]) || [];
  // a city that was PICKED from the old state's list no longer applies; something the user typed is kept
  if (prevList.some(c => c.toLowerCase() === inp.value.trim().toLowerCase())) inp.value = "";
  syncCityWidget(prefix);
}
/* Fill every city picker that appears on screen (profile edit, add relative…), whichever way it was rendered. */
function initCityPickers() {
  document.querySelectorAll("select[data-city-prefix]:not([data-ready])").forEach(sel => {
    sel.dataset.ready = "1";
    const p = sel.dataset.cityPrefix;
    loadCities().then(() => syncCityWidget(p));
  });
}
let cityObserverQueued = false;
new MutationObserver(() => { if (cityObserverQueued) return; cityObserverQueued = true; requestAnimationFrame(() => { cityObserverQueued = false; initCityPickers(); }); })
  .observe(document.body, { childList: true, subtree: true });
/* Dashboard "Poora horoscope dekhein": paste a full https:// address here to open that site in a new tab; leave "" to open the in-app Horoscope page. */
const HOROSCOPE_URL = "";
/* Android APK download link shown on the dashboard. Upload the APK as public/FamilyTree.apk in the repo (Vercel serves it at /FamilyTree.apk),
   or paste a full https:// link here (e.g. a GitHub Release link). Set to "" to hide the card. */
const APK_URL = "/FamilyTree.apk";
const GAMES_URL = "https://games.1infinity.online/games/auth.html?redirect=index.html";
const NAV = [
  { group: "Family", items: [
    ["home", "Home", "🏠"], ["tree", "My Tree", "img:/assets/tree-logo-icon.png"], ["people", "Members", "👨‍👩‍👧"],
    ["importGed", "Import/Export", "🔄"], ["relationship", "Relationship", "🔗"], ["horoscope", "Horoscope", "img:/assets/horoscope-icon.png"], ["calendar", "Calendar", "📅"]
  ]},
  { group: "Social", items: [
    ["wall", "Family Wall", "📝"], ["events", "Events", "📅"], ["invitations", "Invitation Checklist", "✉️"], ["friends", "Friends", "🧑‍🤝‍🧑"], ["sharing", "Connections", "🤝"], ["games", "Games", "🎮"]
  ]},
  { group: "Account", items: [
    ["profile", "My Profile", "👤"], ["support", "Support", "🎧"]
  ]}
];
const ADMIN_NAV = { group: "Admin", items: [ ["admin", "Admin & Safety", "🛡️"] ] };   // live system status for the main admin now sits inside this page
const adminNavItems = () => ADMIN_NAV.items;

function navHTML(page, withLogout = true) {
  if (page === "add" || page === "addRelative" || page === "treeAdmins" || page === "merge") page = "people";   // Add Person + Tree Admins both live inside the Members page now
  const groups = NAV.map(g => ({ group: g.group, items: g.items.filter(([id]) => (id !== "add" || canEditTree()) && true) }));
  if (canEditTree()) groups[0].items.push(["editlog", "Activity Log", "📜"]);   // tree owner / admin only
  if (isStaff()) groups.push({ group: ADMIN_NAV.group, items: adminNavItems() });
  return groups.map(g => `<div class="navgroup"><div class="navgroup-label">${g.group}</div>${
    g.items.map(([id, label, icon]) => navItem(id, label, icon, page)).join("")
  }</div>`).join("") + (withLogout ? `<button class="nav logout" onclick="logout()"><span class="ic">🚪</span><span>Logout</span></button>` : "");
}
/* Desktop sidebar: the toggle collapses it to an icon rail; hovering the rail opens it over the page. The choice is remembered on this device. */
const SIDEBAR_KEY = "ft-sidebar-collapsed";
let sidebarCollapsed = false;
try { sidebarCollapsed = localStorage.getItem(SIDEBAR_KEY) === "1"; } catch (_) {}
function sidebarHTML(page) {
  const label = sidebarCollapsed ? "Menu khula rakhein" : "Menu chhota karein";
  return `<aside class="sidebar${sidebarCollapsed ? " collapsed" : ""}" onmouseleave="this.classList.remove('no-peek')"><div class="sidebar-panel">
    <button type="button" class="sidebar-toggle" title="${label}" aria-label="${label}" aria-expanded="${!sidebarCollapsed}" onclick="toggleSidebar(this)"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    ${navHTML(page)}</div></aside>`;
}
function toggleSidebar(btn) {
  sidebarCollapsed = !sidebarCollapsed;
  try { localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed ? "1" : "0"); } catch (_) {}
  const bar = btn.closest(".sidebar");
  bar.classList.toggle("collapsed", sidebarCollapsed);
  bar.classList.toggle("no-peek", sidebarCollapsed);   // the mouse is still over it: stay shut until it leaves
  const label = sidebarCollapsed ? "Menu khula rakhein" : "Menu chhota karein";
  btn.title = label; btn.setAttribute("aria-label", label); btn.setAttribute("aria-expanded", String(!sidebarCollapsed));
  btn.blur();
  setTimeout(() => window.dispatchEvent(new Event("resize")), 220);   // page width changed
}
function navItem(id, label, icon, page) {
  const ic = String(icon).startsWith("img:") ? `<img class="nav-img" src="${esc(String(icon).slice(4))}" alt="" width="22" height="22">` : icon;   // "img:/path.png" = picture icon
  return `<button class="nav ${page === id ? "active" : ""}" onclick="${id === "profile" ? "openMyProfile()" : `go('${jsq(id)}')`}"><span class="ic">${ic}</span><span>${label}${id === "friends" && friendRequestCount() ? ` (${friendRequestCount()})` : ""}</span></button>`;
}
/* Phones: the sidebar is hidden, so every page that is not a bottom tab lives in this "More" sheet. */
const BOTTOM_TABS = ["home", "tree", "people", "wall", "horoscope"];   // Chat is inside the Wall feed now
const BOTTOM_LABELS = { tree: "Tree", wall: "Wall", people: "Members" };
function openMoreMenu() {
  closeMoreMenu();
  const page = (location.hash || "#home").slice(1).split("/")[0];
  const el = document.createElement("div");
  el.id = "moreSheet"; el.className = "modal-overlay";
  el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Menu");
  el.addEventListener("click", e => { if (e.target === el || (e.target.closest && e.target.closest(".nav, .more-close"))) closeMoreMenu(); });
  el.innerHTML = `<div class="modal-card more-sheet"><div class="modal-head"><h3>Menu</h3><button type="button" class="iconbtn more-close" aria-label="Close menu">✕</button></div><div class="modal-body more-body">${navHTML(page, false)}</div></div>`;
  document.body.appendChild(el);
}
function closeMoreMenu() { const el = document.getElementById("moreSheet"); if (el) el.remove(); }
document.addEventListener("keydown", e => { if (e.key === "Escape") closeMoreMenu(); });
function go(id) {
  if (id === "games") { window.open(GAMES_URL, "_blank", "noopener"); return; } // external site: open in a new tab, stay on the dashboard
  location.hash = id; window.scrollTo(0, 0); render();
}
function gamesPage() { // only reached by typing #games in the address bar
  return `<div class="page-head"><h2>🎮 Games</h2><p class="muted">Games alag site par khulte hain.</p></div><div class="card"><a class="primary" style="display:inline-block;padding:10px 18px;border-radius:12px;text-decoration:none" href="${GAMES_URL}" target="_blank" rel="noopener">🎮 Open Games ↗</a></div>`;
}

/* ---------------- login ---------------- */
function renderLogin() {
  const G = '<svg width="20" height="20" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>';
  const I = {
    fam: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.4"/><path d="M16 14.2c3 .2 5 2.3 5 5.8"/></svg>',
    mem: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-8 9"/></svg>',
    sec: '<svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>',
    ph: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#b9a0ff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/></svg>'
  };
  const FB = '<svg width="20" height="20" viewBox="0 0 24 24"><path fill="#fff" d="M24 12a12 12 0 1 0-13.9 11.9v-8.4H7.1V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12z"/></svg>';
  const invite = localStorage.getItem(INVITE_KEY);
  document.getElementById("app").innerHTML = `<main class="login2"><section class="login2-shell">
  <div class="login2-art" aria-hidden="true"></div>
  <div class="login2-panel">
    <div class="login2-brand"><img src="/assets/logo.png" alt="FamilyTree"><span class="nm">Family<em>Tree</em></span></div>
    <p class="login2-tag">Your Family <i>•</i> Your Roots <i>•</i> Forever</p>
    <div class="mhero" aria-hidden="true"></div>
    <h1>Welcome Back!</h1>
    <p class="sub">Build your family tree, connect with relatives, and keep memories in one place.</p>
    ${invite ? `<div class="login2-invite"><b>🔗 Aapko family tree ka invite mila hai.</b><br><span>Neeche login karo — uske baad aap invite accept kar paoge.</span></div>` : ''}
    ${!supabaseConfigured ? `<div class="login2-warn"><strong>Supabase is not configured.</strong><br>Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in Vercel/local environment variables.</div>` : ''}
    <div class="login2-actions">
      <button class="btn-google" onclick="googleLogin()">${G} Continue with Google</button>
      <!-- Facebook login hidden until Meta business verification is done. To enable, add back:
      <button class="btn-fb" onclick="facebookLogin()">${FB} Continue with Facebook</button> -->
      <button class="btn-otp" onclick="phoneLogin()">${I.ph} Continue with WhatsApp OTP</button>
    </div>
    <div class="login2-or">OR</div>
    ${passwordLoginHTML()}
    <div class="login2-feats">
      <div>${I.fam}Add Family<br>Members</div>
      <div>${I.mem}Preserve<br>Memories</div>
      <div>${I.sec}Private<br>&amp; Secure</div>
    </div>
    <div class="login2-foot"><div>⚡ Powered by Supabase Auth</div><div>🔒 Secure • Reliable • Always with You</div></div>
  </div></section></main>`;
  newCaptcha("lgCap");
}
/* ---------------- password login: Username / Email (Gmail) / Phone ---------------- */
const loginUI = { tab: "username", mode: "login" };
function passwordLoginHTML() {
  const signup = loginUI.mode === "signup";
  return `<div class="lg-pw">
    <div class="field"><label>${signup ? "Username ya Email" : "Username / Email / Phone"}</label><input id="lgId" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="${signup ? "username ya name@gmail.com" : "username, email ya phone number"}" onkeydown="if(event.key==='Enter')submitLogin()"></div>
    <div class="field"><label>Password</label><input id="lgPass" type="password" autocomplete="${signup ? "new-password" : "current-password"}" placeholder="${signup ? "Kam se kam 8 akshar" : "Password"}" onkeydown="if(event.key==='Enter')submitLogin()"></div>
    ${signup ? `<div class="field"><label>Confirm password</label><input id="lgPass2" type="password" autocomplete="new-password" placeholder="Password dobara" onkeydown="if(event.key==='Enter')submitLogin()"></div>` : ""}
    ${captchaHTML("lgCap")}
    <button type="button" id="lgBtn" class="primary full" onclick="submitLogin()">${signup ? "Create account" : "Login"}</button>
    <p class="muted lg-note">${signup ? "Pehle se account hai?" : "Naya account?"} <a href="#" onclick="setLoginMode('${signup ? "login" : "signup"}');return false">${signup ? "Login karo" : "Create account"}</a></p>
    ${signup ? `<p class="muted lg-note" style="margin-top:4px">Phone number se account banane ke liye upar <b>WhatsApp OTP</b> use karo.</p>` : `<p class="muted lg-note" style="margin-top:4px">Phone + password ke liye pehle WhatsApp OTP se login karke Profile → <b>Set password</b> karo.</p>`}
  </div>`;
}
function setLoginTab() {}   // tabs removed: one box now
function setLoginMode(m) { loginUI.mode = m; renderLogin(); }
function normUsername(raw) { const u = String(raw || "").trim().toLowerCase(); return /^[a-z0-9._]{3,24}$/.test(u) && /[a-z]/.test(u) ? u : null; }
function friendlyAuthError(e) {
  const m = String(e?.message || e || "");
  if (/invalid login|invalid credentials/i.test(m)) return "Login ID ya password galat hai.";
  if (/not confirmed/i.test(m)) return "Email abhi confirm nahi hua. Mail me aaye link par click karo.";
  if (/already (been )?registered|already exists|already in use|taken/i.test(m)) return "Ye pehle se registered hai. Login karo ya doosra naam/email use karo.";
  if (/rate limit|too many|only request this after/i.test(m)) return "Bahut zyada try ho gaye. Thodi der baad dobara try karo.";
  if (/password/i.test(m) && /(short|least|characters|weak)/i.test(m)) return "Password kam se kam 8 akshar ka rakho.";
  return m || "Login nahi ho paya";
}
async function submitLogin() {
  if (!supabase) return toast("Supabase is not configured");
  const g = id => (document.getElementById(id)?.value || "");
  const signup = loginUI.mode === "signup";
  const idRaw = g("lgId").trim(), pw = g("lgPass");
  if (!idRaw) return toast("Username, email ya phone number daalo");
  // one box: phone number -> phone, contains @ -> email, otherwise username
  const phone = normPhone(idRaw);
  const kind = phone ? "phone" : idRaw.includes("@") ? "email" : "username";
  if (pw.length < (signup ? 8 : 1)) return toast(signup ? "Password kam se kam 8 akshar ka rakho" : "Password daalo");
  if (signup && pw !== g("lgPass2")) return toast("Dono password same nahi hain");
  if (signup && kind === "phone") return toast("Phone number se account banane ke liye WhatsApp OTP use karo");
  if (!captchaOk("lgCap")) { toast("Security check ka jawab galat hai"); newCaptcha("lgCap"); return; }
  const b = document.getElementById("lgBtn"); if (b) { b.disabled = true; b.textContent = "Please wait…"; }
  try {
    if (kind === "username") {
      const u = normUsername(idRaw);
      if (!u) throw new Error("Username 3-24 akshar ka ho (a-z, 0-9, . ya _), aur usme kam se kam ek letter ho");
      if (signup) await signUpUsername(u, pw);
      await signInUsername(u, pw);
    } else if (kind === "email") {
      const em = idRaw.toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) throw new Error("Sahi email daalo");
      if (signup) { const now = await signUpEmailPassword(em, pw); if (!now) { toast(em + " par confirmation link bheja gaya. Link par click karke phir login karo."); loginUI.mode = "login"; renderLogin(); return; } }
      else await signInEmailPassword(em, pw);
    } else {
      await signInPhonePassword(phone, pw);
    }
    // success: onAuthStateChange(SIGNED_IN) starts the app boot; show the loader meanwhile (no login-page flash)
    showBootLoader(); setTimeout(() => { if (!loggedIn && !bootRunning) bootAuthenticatedApp(); }, 1500);
  } catch (e) { toast(friendlyAuthError(e)); newCaptcha("lgCap"); const b2 = document.getElementById("lgBtn"); if (b2) { b2.disabled = false; b2.textContent = signup ? "Create account" : "Login"; } }
}

/* Set / change password (profile page) - works for Google, WhatsApp, email and username accounts. */
function openSetPassword() {
  profileModalShell(`<div class="modal-head"><h3>🔑 Set / change password</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="form modal-body">
      <p class="muted" style="font-size:13px;margin:0 0 8px">Password set karne ke baad aap Email + password ya Phone + password se bhi login kar sakte ho.</p>
      <div class="field"><label>New password</label><input id="spPass" type="password" autocomplete="new-password" placeholder="Kam se kam 8 akshar"></div>
      <div class="field"><label>Confirm password</label><input id="spPass2" type="password" autocomplete="new-password"></div>
    </div>
    <div class="actions modal-foot"><button type="button" class="ghost" onclick="closeEditProfile()">Cancel</button><button type="button" class="primary" onclick="saveNewPassword()">Save password</button></div>`);
}
async function openSetUsername() {
  let cur = "";
  try { const { data } = await supabase.from("profiles").select("username").eq("id", currentUser.id).maybeSingle(); cur = data?.username || ""; } catch (e) {}
  profileModalShell(`<div class="modal-head"><h3>👤 Set username</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="form modal-body">
      <p class="muted" style="font-size:13px;margin:0 0 8px">Username + password se login karne ke liye pehle <b>Set password</b> karo, phir yahan username chuno.</p>
      <div class="field"><label>Username</label><input id="suName" value="${esc(cur)}" autocapitalize="none" spellcheck="false" placeholder="e.g. saurabh_sharma"></div>
      <p class="muted" style="font-size:12px;margin:0">3-24 akshar: a-z, 0-9, . ya _</p>
    </div>
    <div class="actions modal-foot"><button type="button" class="ghost" onclick="closeEditProfile()">Cancel</button><button type="button" class="primary" onclick="saveUsername()">Save username</button></div>`);
}
async function saveUsername() {
  const u = normUsername(document.getElementById("suName")?.value);
  if (!u) return toast("Username 3-24 akshar ka ho: a-z, 0-9, . ya _");
  try { await setUsername(u); closeEditProfile(); toast("Username set ho gaya ✅  Ab " + u + " + password se login kar sakte ho"); }
  catch (e) { toast(friendlyAuthError(e)); }
}
async function saveNewPassword() {
  const p1 = document.getElementById("spPass")?.value || "", p2 = document.getElementById("spPass2")?.value || "";
  if (p1.length < 8) return toast("Password kam se kam 8 akshar ka rakho");
  if (p1 !== p2) return toast("Dono password same nahi hain");
  try { await setAccountPassword(p1); closeEditProfile(); toast("Password set ho gaya ✅"); }
  catch (e) { toast(friendlyAuthError(e)); }
}
async function googleLogin() { try { await signInWithGoogle(); } catch(e) { toast(e.message); } }
async function facebookLogin() { try { await signInWithFacebook(); } catch(e) { toast(e.message); } }
/* "Signing you in..." screen: shown while the session is being loaded, so the login page never flashes after a successful login. */
const BOOT_RIBBON_MASK = "iVBORw0KGgoAAAANSUhEUgAAAMwAAABYCAYAAAC51RinAAAitklEQVR42u1d93cb15m9IMDee1eXLdmRaxJnd//93VTHUSTFki2JauxFBHsH9gfce96Hx5nBzKAQoIVzcChSKK989+slUywW8enx6fHpEe+Ri/i/jHnC/PQfRfOzaH5v5oe/NzTxHuxar3J9rXRmaWm6Ii2HAaYNQCeAbgAd/D0KMAUApwCOAJzw92Z9BO0NTboHrbWLd3UO4PgK1tdKZ4YqaLoiLedCUNgJYBzALIAxXlhbyEIKvMRNAEsANvh7sQ4cIM4jikuE7Q013EMtuaHWOgOgH8AegOUGry/tmaW9y3poLHFpuiIt50KQ2M0P/gOABwAGAWQjALMD4AWAvwPYJ0IvEgIkC6CdG2mvINUqHXgBwBk3e8a1FL29/ZF7G+D78txDMeEe6skRuwmW7wFMAVjl/zVyfXYdv+eZDfH/dnlmPwI45HoKfE/au4y6v7QACrr3wRDARNJymITJ8QNvAfgGwDQ3HvS4IBILABYAvIlxOAKI1I0O/nsQwCh/5iKkWtSjQNVlB8AWf57wecaDGwNwH8B3AEb49xUSQD+/O4Orfege+gmWef690euz65ghsc3wvj7yHtcAbPMui6SVtHcZdn+nRh29SAicDGlsDMBnFATjAUJAtFwkHb/1zzkXgvALLvCcXzQMoCfkkkSMnRU4SYb/L12ynxsYJ8fq4++zPOjOKiTMCQ9bYnUXwLrh0PZzz8lJNiiK9/m3qzZii1zHnln3Kn9v5PqK5ow2CZJJ3leW4LnHez3l37p4h2nu0r8/3Umed7TBMzgmuIoJQCPaGzDr8gED0mOgGZILQfgJD2adCD/nm7MBB3nMzem1pwF2gzW4esnVZwHcBnATwAQvYMjjSpkqLlgcapuH/gLAvyhJ8gBecV1dfN0bvmaZBt9VG7AFrmPZSJa9K1hfkXe8BuA/PC/dZTe1j28A3KFkaSeTlYQZiFDng9RzUOLv8l7yBMw6gHe8t7dczwFfW4yxh1PSxDo/d4Tr9OksG8X4oyTMERd6FCACLfd7D+ApgJ9JjMfmMjM8wF6CYobqxQzVvdsEzhAvocPTe6shtnEAc1z/Jj9/h78fAHjGtRfNQYp7nTSJhDkxa/K9ZI0y+LN8npN4V0lwxwSFHBJFQ4Bt/Ck1/tQQdjGE83cY9TxDepnje0/43YukG9HbEoF1XEFNkzG/wveNkR5uJlVxcxGH1E2u383fM+YizwxYfgLwVxLgOjcHI5oHCYqHfN6gSJ/gwvt5SFmE+/rTPNq59n4ejsS6dO4d2lz73MsB194M6ph/0SdobBwmY+5PqrNldGNU0bvIDPs9FVf24oGRFNJUCgEGeZdRx8d5X7o/MfAx0swk/z1GjeAD6W4/AjhiPuuk0w4j9SxoUgFG6tMIFzdidNALLmqHaH8C4C9Udd5z0QUjVSYpRR4C+ArA5zx4AbHTA2OtL10Sro9AbeOlL1G8L3AfR01g5EdJmkYB2AKlz3D5OwTKLFWwGdq1HUb3l+TOe6qUXLRbIZKxjUz1c3rhukmX1lGQNaqemOAkif0lgNe8x/UI++aC63nvMX+QNvrj0EASCVPggayS0J4DeEzxKLCAr5dU+YJAeUjgTBBIuSrcxtX44PtIAB95iQsBB74fQ8Rft0fGcPp+A5S79Cbe4X2O8P4U/CuSJtZpW63w6RvrVsL4cZqc8VSOE4gZSjDrSBLzG+B3DxG4d3l/L/mUfeM7b6wZ8c5jSGf0QvZWsg0r2TBWVTnlofwbwD+pCy4Y4wskSF+qfMHDHjSeh0Zz8zajH/cb6TnvHfhvETgZTyO4RZDc59nMkZD7DQG3GafEKmniiSHWTc8d7Ku6bSaUkDGEvEQa2ud3jhqJY+N1ApMvBW9yLWLiexVAI7DsA/gd31+IuvNchN68wQNY4IFmSFT/APA3/l+eB5Ixas8jek0kVSZ5Ge1XrPZYAzYXwk1/S8CxUsVqBI8Ya5k33ssuT3W2NPIraeLvPDOpRCJUSRHRQNaL0wwZO6mNgDs0nkBJFKlkbcap0GvUR4UoBg1dvzOgQQhoTmhn7ZDxD5Cuj4OkTS7CBbdBo6qXHAN0vf6bP7eIziwXfBPAtwD+i5Jl7oqlSiVi8Q+8EnDS+P5bRaoEaQQDAUCxbuZ1AL/Q6fOENLHN88nys4MC0h1enGYM5fldJwaQUuWkog0Y27fdhDp6zHe1G9f0MVykPsjLu+t5Hg+pfSh+d8nmCvMM6MNe88Ne8O8KJuUNWPoNWP4bpej5DTRPxLwWwJFuvE4u5KdqFFtcqnwVUyOQCiMP449wsa0MpYUvPfyAdJcXpxk033XO8z0yRK3As+yWQdJWLwGiZ46AumHWuMX3ngXEa2R6HBgmuMP1hsa7chWCVeKsFrVHIWD5H/68yS9tM27ErAkItRpwpBs/JUeV61zZEK2QqRtXqkRpBDacsEwm+gu1jz56z/o9gIzhckDaqmV+zK1giPuUxH5EQt439oZ1Ow/SUSCJJsfOQ65zk7S866lm1gQ5MqGGyHhXLkEMwLo4s8ZmCQJLhu9VQl43xWZ7C0oc+f+VNbzCAz5CefrGUROra1aqzCWUKnLJnsBF3N+SGC9o6yjXbTwAIEEB6QzCY27tRrrIydBHWiqY+M4+v9/ekbx4vXRefIXyYHSYHRo73lUpWBMWme3kIf+ONosPliOqbTvc8IgRm/UAjL/BagOgFjjy/Uvc5w3HekPJ84rgOTTSpthETEBu9Xu8s28TSBXF3pRiJALs52eM8e5nEJyxkTQgbV3IkkTDBIpUti3jjVtjmGCDNDnNdYxwv4v0mG0Y501cWkdSwISJ9UFypm+I4hsGLAdwiYxncGnU9TD8i4b7KRUcnrivJoPA+v5FdKfGxpNxPIpSxHnZeNaaJWNABvg8SoHBH1AKEk5XsFVsiv0eXOLlOc9hklrDqFG9apmxYeOBXWZNgzzzQT43yMTWjf0zY5hADy5nq6R+5FIcfh/KU13m+DcY/fa98Tj0ctHVShffyFZl3J7hfLt87UCIStCRArxhFzfEfYl5vEUpOfFZSAzgqtzovSTo2wC+5J3N8O9RtsqhsR2UC6bE2T641BglY9Y7YwNeWKCDaximxPlIsGxzrRnSxCIuB00bAhirij0E8DUvYYAHv8/FvaCer/oJ655MC5SCkSJyE56RsyxRNXpn3N8jIUbnsOE4SS856OImub85qiWjcMmD764INH7UftKoYrfh8sCyIees1CdF7U95nuPGO5WW+dQSQJL+Q7zPETLMQ6PlvEYpI2UVNcrwziV87YAxph7yMjp5qOsEy89wyXLDRrqkBcu5MTaVmi/wbJAw38BlroIXG+TWnKZxOGEM1K6U3NFmD/Saz7KewEaDJixq/wAuGNkbAhbZB6uUlq955oPc24CxRYNiM9YGKFZYYzV2poCtJE95YnUXKu04gEvpP0CNqlNzCS7CGo4PSIC9cCW9K9Tjd+GySoeRvhBM3hklzNkSgiNzGLKX9vg32TCLKA+cyZOijNs7lAwTVQAnY9zltuQ102DQVIra3+A++0PuQ/GID1Qrn1O1buN7eowKljVEWzTSXjZkIQZgbAlzUkll398OF6k/gqsMHeUaNkkH23B5b1U5ZXIJXtdPArtPTiVVzBr5IEHe4Wv6q5AuNlfpCYD/JWjWjIvwDMFlq4oXiaA3KIF6jLp2B+X5UtUCR2d0M4CbyqY5qwNo9N1ReXxRUXvZLNsoBSN/JpEps1tJs2p8ce6pxycoLyc+r6D6KK1lMKWarP12Gxewvv+AnzvBz5rnOfTw/pfgch/P6wUYK13u8jlOznBi/PIfeQAzJJqplNLFJn/a9IvHvNA9VI60279ZYO1wnWvkpq/hMnKrBU4UaNqN8VnL9Bp9dj+JI24en874HOUBWEW9Jwm0+5TGqn9XUeGG8U7FSeEPoqfREDW5H5XTqdpQHvC0bu9duP4CGZRq+OcpMZ+SjpaQMjcwl0K6zMEVDO0Zwjvj4m4TLD1IFtm3Pv99EvUCSpnRT426l4ZL67NFJHKVrpOQw4AT5/KiQGPd0s9pa63VwO3sq2Bz5KQ/IDqPzxr2+wYg7Vz3BF/XTSKbNh7QbeN1WqCqKRd6HsEp/FFnFKQm3+PPOAm7+pweAk3dZeTaP4ULritOVOD5b1WIySQCjG+MqRruDp+SLqdEtA5umEb2sPF7JzHifCJ+hVIm7HNe0E6NVBpr4B4bh4IPnPsJLi8KNLaa8DHCU8+rVcG+oYSRKhwkVbTvNe43z7uao6oqZqEyiCxfv2nO5yXvY8k4YE49GyaOw8RXk+eoqTxCspIQuc5n4VJj3vGMt42XVP/Xa+JFiSV9LmAjttNiEa7RgervbcxliZz/kEgeTuhCtl6wNR6Ykh1fw5WfKlO4lvp/FHDEQZNenk/USk1XXGjAEHIaZ4AFY1gpRV9AzMumtH8wTOjcqM/dvL9zPm3qj5+9vWGcLGl7hvlq8jpc9H4rxp6CGEjOeCw7DP3Inl0zcbozzwmQGDBBnRbVAWYe5WWpSv9fIJI7vYVmYhLsmbnEpyiVDsSt064ncDb5/UGXF1fa2GKndriEwbQeNGuvKIcvTimFD5anKAVX8yaOJIlUIPPb8CRKPeqDfDVZdpS0jCUjNStlv4eddTs1lddwzTL6UMp0kIRL1EU050kXdQf8PS/hkF80BZdKUeSmFnmYH6iHnhsRV6xAUDZA9oFesL/x5yLidQKpJ3CCLu+rKqSN7JibKdzOYfaKcvhuhKhglikpqPycTpRtMr97ZASD5LRSsV+isYV0WucuXJbylmezxunw4jtBMsYDeEBQ3eFdLCFFl9MwCfOAxKEgUD8JpYsL2KR0eQ3XN0vidAQufSHscNQ+6BU53k/GsK+X+7Way5OkSaIqxPGgVQJNJXsljPP6UftVo+Iqw/guOe0oXHr7c95Do6W8lTiHPP+TADqICxqd2azxkqpV1BxtmgukqNkKsmG64BoMdJNoOow+vmvsDemzGV7IbQIuyiVrg2Q/UrK84KU2U9dJe3lW2iyHECxqDJpq7ZUD4z5fJNjb6MyYNR6wPF/zghI+Sb+vejOsd+ZvOsM4bZH8s5P2tEZGInspseOlUteYUeOJsJ1jNkg4H/n7tpEwti4kExKMVKdJG1U+QPPVkwRJm49wHXK6UJ6hW0vQ2NcltVf2SfS/8pz3zGfd5r3KU/UzvXfW7R23o2S91WPb4cVv9hc3wCn1TPQnh8cbpOgimqvg+ms3r1EVZh6l9JQNuBydjGdshWXBqmfuKy78LUF2iKvtlJ9E2qjpxzClsK31QRWg0XnJ69jDi/6OYPkuhr0SBZZbVMNGTbzimWc71jqwWivQvIcrKxmD6w3QnsAFPwHXNF996eIEWmMDJsz22ISbUXICV+AzQzE/EKIXygOjBoBPSBwHTQyWMK/eKonxPVwn+16kD3D6jhcZ5V8C+BNcgV6Yzu2D5SXPOYPyBny9RgV7DteSqBlsx0qgUSb8TePFTWI/CjQTZEaFBHGjSMDYhDoZXnqd8oY2jQdDBqk20hfyubJdxP1epUF4k13gc3K7IlxHzxzSZwV00AYUYB6ilJZ/owJYzgxYXnFtMCrYGN+3HqKCNVPBW5Ra/IHMQOlZnTGkjHVoqS7oFiVMPimTyEW4e9fgMkCVvKdovGqkM+Ra416cJuhST+E6Ti7BFfwU0FoPKyn/yX3tIzrKHhc0Skk54LlOweW2RXnCdo3UW+L/z9NtPMHXqgnjX5pUBYuj3ajG5TVcilZcBuWneC2Q8Z8mAU0uZFEv4CrshuAyVvNwXQ1P4Qp4pgmaoFoLoLyz4RtebjPbLXEvTxWf+3ApIkn7sdmsALn1ZfSrmjHMuFeQcQmuQ0qGKthduNywFZTaIf2FLvx6Zk/X62ElezVSRiUqSumK6igTCRh5sMShXvMS78HVQmzy8DeNu3mM0mUcwUNoJF02CZY35v2t2hBPZ6UItdLcd5E+TuOXQUdNLRbxLPM8V/j9XZRKN+iMOCZzegrXNP6qKkFryagW+JyPsJnD6F1FkI/g0q5iTzXLhRD2IVx3wm64XC4/AtuL8jypjhBjXz3O3hGQe0hZj9CkuvU7lA8T/aYKFS0T04ZS7OQD3zMFl2Utx4Fv3L9vUbAEaSqSEGp4EXdok8rsH5DRLML1LrtIApiwC/KdAKp2LBjfuD+OOkjC7Hrq3HXoU2xbjvopHWlVtLhu1qd0npxTJ79H1bhVjfu4Z2ArbXdSOI2U3TxJSTxFabWbFDB2cKYdbSC//Q5tmKMEYLFS5tQD23V5BKV0VKuiVQLLEwJml1Jsjhff0eLGfVx1+MRzPiWhJ9/NrD5mW3FsurDkyz+glKSWhevOskUkbhiDv5I6dt3BEkdFW0YpjqJUmj4kj3/5YHnC+5ig8TvN+1umVPlzCxv3cW0ZG94YR7KuqkoBk3d3DG6w1kUSCWOTL782xv8LlKLyalYnA3OMlzVmvDlh6tiWUV2K1xg0VkXbgyt8s+MD/RGI9g7CwPLOA8sYSoHNz+iUWaNk+XOLG/dxJYx1QM0hWdGitKk4DD/ShrFp5JNGH5a3RQlrFzEljDa3BTdMtBUad9dCRVMakZL+tj21SCMQLxDcsN0Hy2NKjQ1Kli/5HOZnP7kGnrAkdky1TNh2rok9hDhuxqeaTcuNeo7wDuxBxBM1kfm6PWz9yhDKW05Zt7sqDtVk2zZshwcWxVDekDnNUwuYRinI+ZaAUrrRdQWLZcQ2E6VQxV0l6o0WFelfN5enIqMJvucM8XroRk1kLl5TsPgjJb6gDXOPAGqD69CikYhZlCdxXnhg+T+CQe13x/ns5l3twBVJneP6PyQdOlH9iPpEj0qRfo1JmyBHG6CkUFp/JsbG1FJnCq5pd0XjqoWlStSgoi4S/RbP+RBuKKpczkqitGD5F43SHvM9dkbKOErBuB3eYzPVFtXjrFPZH7UGjB/pf2WcAN/yUqfhRj1fIF4EW5tTWnYnmntGTJqHfPtT9C4GNdLLwSWfvqax2kvP2QDBAOMNs2B5R3B1oLyYSpnin5t/D6G5M5BrIV06YzicGiph9uDarE7z5xCfOePp0fuKMTbYj/JJvNeJ4yl6/A2A72mM34Ebs56Bi84/I8MBpfYw3CDTgxCw7OHyCAoZuj1w3XxG4HLSOnD9YjD2vFUbU42ESdztJsyGOTFGv1JgFNRUPyoF5yr1o7Ib1JTbjWvE+Wz8Ss307hppWkB5dF4Bxxs8jxGe7WEEWM75Pae0VVbgGoUP8vvbDVA6cbl54ME1OfNaMWDLfGI7DnIRqNOH7lCFOIIbmLkK1yBDrr2w4JF07gmqc7Nw/ZHPromR309JfIserFFKYEX7F1FKVXkGF3BUM/RuguVDBFhsKv8qbcxZSvwu411TZxrbPNDW6be6tJGKb5lv2nbEqVzTcXLJlDi5CzcwU5WWcYJHNuVG3TNb3fXpu47nCRYNRs2gvDmhCuZ24QKODyhdTlAKBv+E6KCjVGb1m57h947BJR/6zQPHCN7RayJtFOaYJWNQk/SkEiYo+BkrPpiL+eFBAzMvEiC0JsU7TWzkf4lS6ssU/2+XHF0TydTeaIZq25ckZk0niJt+r6rVNapvq3B9tuSutw3tlF0wcQ2kjc1EEeMdS2m/BKXX1ETCIMKwt13fK+WI2c3eJ1FsGJWllSSNNfK/RqnpoebldJKBbJKjPyZhgxxRnrNhBNfWV0q/DxswNeqpw7Z54HWQNnY/8yhvip9mnErqBM5clRtJklhpi3e+gcuxaqU0Djtdec4AZoKHvgDXu0xMQQNZNV9yEKU4lgCVNP3elnsr3ShIHb5O0sbOVn2AUhB4vAb2i8pNYpcIVAOYoC+Oyhr1x5VbEdiMWbV+FoPKGXrgailuknOf0U6R+rXPs52EmwagcXlbJNa/Inn6vTxE3caDaRuCV+LOrShtRDcKnj8i0x2oQrpo3OOyMQ0yuBwqKdYSMEGVlJp52V6BU9zA5QBcvXsq+wDIVCDMdpRX8mWpSk0ZW6wfrlvLj7RB8nAdX76lCjbFz1wjSGTcJ2EUVq29ATdLRTGcSk3tWlXayLkyxTP93NBZmtiL7MANSugDuHk17XBlGkdBqlotJIz6LKvG2nbyKAYQbNDAoUHUvp+vBUhQomil3rwaKdcNl008RYmhNJd9uL7Fz7j2Phqk31H1nEF515a06fc23vM9P/sef++O6SlqRWkjRqFMEwWDs1XQbN7QWRdpcYR0WYArNb/U2b9aGyaqk4eaP58bl2cbggcOjcOl3ATNICkgekRfxnv6Q0c7DQAGzVqiLkjjB/sMcNXwIwcXW3kFF8wdoET5gfbNND9TXVuqqVWxQL7F77kJF9lPMlowrrS5qv7K/lq7uM+wWZ1J6XWVoGinxJqh1B7lfn8B8HcEdPavFjBB/aJmjY6tbFwFm3qM9LExgyEu+i6Cp1xpHFtQZNava8gaqRU0eny0AoHZoaUj3Ms5yjO0pYY+JUc+42sfAPgjvWHjPJtadW2RK18l0FmUTyGuxvPkS5sxT+LvXYGaZoPCk2Q+I1WoYrZz6yLBMEemI69bH1VS8F7f+t+Vq8HGrJT5Ba5cNkvRvkGg2Baf7R6n64SrsZ4jcBaMp0m5U/60Xnjqk3ruquPNLC9fY9tGY+j8VkLJx38EF3NaoYH/b6pZWX7P53DZySMp3cZxbMZNfu4Kz7ob6ZtrhEmbSSPxX8L1kmtE+YCf+T1v3PHTSBeotHSqqXkXpLPvqEIPGsfOUNj31AIwNgL9nIe/yS9b4UH3csO/Q3AXFblquwxw5uE6g2iGokbIqXITKJ/IO2q4rgVRpwFSnPqJonGZ+8NjX8M1Ue8gUB5RusgTVo3bOI7N+IpqmcZrJ+nNFUfaSOLf5p7+SdAvwU1ZqKcL2QaFv4BrWzVRhSvZ9jT7wH2OcJ/SOi7gql4z9YjDWPTukpiOKc4BV9zUDTemOqyLig+cfm7GqmNxJEx7gJEfVezm20YWKHZ03SsCRQHXQZTq6X9PRiBP2DqJK43bOO45vyUYtd84g4aSSBtJ/FF6/LJGFd7w7JoiajdCXY6NGdqA3xMwdwy9ZFOAxe/NrKl5FwEe08g91QowNudsz7iVz/jsIFjk+xbHCBpIJOCoUtMS8jglVJQN0xbgBIhSc2yvNQEzT266QKAswLW37eEaPjOqwjg/S7Pg/5rCbZyEU67RK2ftl1qABh7jajcq6SG/6y1KGdNB05OLCUAU5MXsIUgfoNS56AdK0iGk6+sW1P3/JdzUPGV9y6FwYeghMIO5VoCxOvYJLndEOYLrnKlSWnGTzgCvhz1we0jtBkRRMZa46z3yAlhHxk54y+cyDzxDe+gzgv1zqisyFBvVZfKCqt37gP3WCjQ6U6ln93gPI1Qv5ZLNG4kf5ZiJinNZL+Y4XLXq13DDn9LWu+isNEf1MVweY4HewBG+Vk3b1RlpGwH5ZbUEDCI4S8E8c7yEW3BFVrYgTSrRmQFJhyc5wtSpOK1WbVeXTRrwj0kI6lgpA1+TxgZ4kQLLZwQPyO1/5YU0ostk0HSueoJGpRndcNH2PNy0admUYY6ZYoU4l/VizlEdm4ObRVlNcZiVxn/jT2kK52RsoM05xX8v8e/LRo2uG2Di+NMHqRf3IHw+4z4JArx8O98+SJ2SymOj81LjBLQLc6kn5CCyBX4i57ESIcd1aoDqff6co7qiOZ0veMCNjJSHgUbfFzWpLIzBhTEbaQIdJOxpc4YWHGGOmWJEnCvIizkM1zClGheybN43KO+oI0ZWoJQ+pro2yPfmqaqtBa0/1yCw2FHQj+DKeCVd2jzv1Inh7h24PDPTej2WjIjtp4jtMeqBjP5DchJxx3Ue5i8Ey5axtwZIGKrN/4ycb4DfvR4iVRoZHY8CzRkq93S2klwMImx2ZJBdeeHZlGGOmUJEnCvIiyltoq0KsFi75Wc+Fz2GeG40ig1+LwzwT+ptw4Tpqr4//Qf+nDdxk4znKZGXBgiej2IbdvyDRH9M7qTpwOqh1sF97htbRfr3Jp/qgDNEIpg3cZUH9NBk+Z73VyRV4oDGeoSsN7LXkzZWkuf5HpX9dpsz98/dSqGsZ1OGOWaKEXGuOF7MtOfx3tgtb4ydZQvyLozdmmmklyxMstgBNo8YJIoaA2EbRXcaGyZMddsxatUWL0/ReV/CaHrzrvGISWVTt5VZ2lVSv+bhZrovw43mbuaJw3bshu1cY6WNleR5uPZMvXzdAM+wO4RhIUKN8x0zQYBBjQASdQ5qfvgsTL2qYHej0YCxPvVvURpu+tBIgFyEztxpRGQmREWQeqBeXbtwc+mtDaNAVME4EpSmr84j43A1+beM+pUxXrRfmkSqRBGLHbuxSQaxFSBtlEun6Qtycizzb71kIhM8mx6U5wLGcRc3ev9nRrLYcu/3lKQ16YNXbwkjXXWWhBh3cGqlQ7cp3w9oUxzA5QiJiO1sd3WkVM6URh3MwjUZHOT62giIVROLeUlp1qx1I/7YjSO4LAVf2gyY85jgfs8JGE0z6zH3pnGMtbAxar1n261VE7rr1mM614AL1MXZRMwM0mecWnVvAqUouyRHFwn61OwvyH05Q5CMGSdBEa62RTljbwmYRVxdEmJabhskbTbhUnjGeR6SOFKlFgmcPFzGwwjPTz3UeuBaO9XK/ki7T/U4eAOXjlS3OFg9ASPkr6DUDEL1I+rH1R8QX0ly6LYYTbrzGL/v2DgMlKY/xoseMMatJJ0O/S2figCvUyWrRX1OM0ibNXJd6yKXyiUAqXfzqgHbCs97gKAZQ3knUz9Pr152it2bAuFLVJMbEgfLFIt1vX+lWExRh77P5x24vlp+7lcSkR/UFMJGaHPmkrvN60VAu3CTiN/Bje3+yL+r6q6VJw7Y7F/VvSgj3AJHDAXc+7ax3z4YAIHnOYPwTPA2XI7mV6vGWaDovhseB6s3YMIu6w5KEelxXM4uHvZEfpxUbuUAHRsfuiSCLuqIQNjk5fsu5g3+bruIXJf2qtZRYjPCw4DTbYCzARf8+xfcENphhNcaZVHecG8owAaqBihKiH3ZaNuy3nEYqxqceJxBnQv9+hWVoY4hXr26bwBK71a/Kc0R2TJG7TrKO4bYYNV1nV8j6XoQQnx3jfSfgasPURytFy5bWU0+gqpZ2+EC1XPULGa9O43KQLBxkAsEZ47bytyG2pa5Bl/WIQ9ANoMkSC7Ee1WpOjLoewSOsBynbaNunaH2aeqtDhwr/dUbOs//z8PNtikYqSViVsysi6CDsRe7CLqeCLvGb7auOJEyx32gNNy2zDXwonRIapqt7z4xatEKXHwkTv190IHbns9BWbSn11DdqiVwrPTXHdkBt/4UuQvjWBCABgmYIaOS5eCCx9mI9eju8mZN7+BK1qVGSxsAylOr6sr4GgkYOx9do54zcEGzPFy+10fDsZIYiv5IiDR1Gr914OwRGNZ+tA0bgyLmQUmcUtU0qlBaRdjYRl878O1L1eBkyFR7UZ7O4q+x0MqA8WeoPKLKlTHgkDdmkYd16F1C3MvHJ3BUBZwLIy3CbIs4nyPgydiXBrGF4D7GQdrBiVHNlMJkS9EtoG1K0KX2SK0GGBmP0yhlKf+JBmEWLhr9ge7BQoDI/fRoLHCqITQlxi6j1NzwLe9/D9F1MkHagSRRG1wG+fcoZY8PGtXugp/7K1wA+rQe9NPoehg7HDYHl2gpTrGB2hU/fXpcHeBOjDdtgXdZqRIzSjuQY0gTve+gFGC1gPlI9b6u9NNoL9kODbhuwyHs/63i+o/M/i08wsrV00ovq+Ypv28rQMLUnX5yDTxAO3D2TYQOKk9M4RPd/aZVu0pq3pXQT70j/b4do87zHZ73q2Fejk+Pln00Bf38P9Mz78vsBvTOAAAAAElFTkSuQmCC"; // ribbon-only mask of the logo infinity (light runs only over the ribbon)
function showBootLoader() {
  const app = document.getElementById("app"); if (!app) return;
  if (!document.getElementById("bootLoaderCss")) {
    const st = document.createElement("style"); st.id = "bootLoaderCss";
    st.textContent = `
#bootLoader{min-height:100vh;min-height:100dvh;display:grid;place-items:center;font-family:var(--font-body);color:var(--ink-soft,#6b5b73);
  background:radial-gradient(ellipse at 50% 38%,#fffdf6 0%,#fbf3de 48%,#f1e6cf 100%);overflow:hidden;position:relative}
#bootLoader .bl-wrap{text-align:center;position:relative;z-index:1;animation:blIn .7s ease both}
#bootLoader .bl-logo{position:relative;width:min(62vw,230px);aspect-ratio:1;margin:0 auto;animation:blBreathe 3.6s ease-in-out infinite}
#bootLoader .bl-logo:before{content:"";position:absolute;inset:8%;border-radius:50%;background:radial-gradient(circle,rgba(255,214,102,.45),rgba(255,214,102,0) 70%);filter:blur(10px);animation:blHalo 3.6s ease-in-out infinite}
#bootLoader .bl-logo img{position:relative;width:100%;height:100%;object-fit:contain;display:block}
#bootLoader .bl-shine{position:absolute;left:19.34%;top:40.18%;width:60.72%;height:26.19%;
  -webkit-mask:url(data:image/png;base64,__MASK__) center/100% 100% no-repeat;mask:url(data:image/png;base64,__MASK__) center/100% 100% no-repeat}
#bootLoader .bl-shine svg{width:100%;height:100%;display:block;overflow:visible}
#bootLoader .bl-shine path{fill:none;stroke-linecap:round;stroke-linejoin:round;animation:blRun 2.6s linear infinite}
#bootLoader .bl-shine .glow{stroke:#fff3b8;stroke-width:46;opacity:.55;stroke-dasharray:15 35;filter:blur(9px)}
#bootLoader .bl-shine .core{stroke:#fff;stroke-width:26;stroke-dasharray:5 45;filter:blur(3px)}
#bootLoader .bl-branches{position:absolute;left:7%;top:0;width:86%;height:55%;pointer-events:none;overflow:visible;z-index:2}
#bootLoader .bl-branches svg{width:100%;height:100%;display:block;overflow:visible}
#bootLoader .bl-branches path{fill:none;stroke:#e9b83d;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round;pathLength:100;stroke-dasharray:10 90;stroke-dashoffset:100;filter:drop-shadow(0 0 2px rgba(255,190,45,.95)) drop-shadow(0 0 5px rgba(255,211,95,.75));animation:blBranchFlow 3.4s ease-in-out infinite}
#bootLoader .bl-branches .b2{animation-delay:.22s}#bootLoader .bl-branches .b3{animation-delay:.42s}#bootLoader .bl-branches .b4{animation-delay:.62s}#bootLoader .bl-branches .b5{animation-delay:.82s}#bootLoader .bl-branches .b6{animation-delay:1.02s}#bootLoader .bl-branches .b7{animation-delay:1.22s}
#bootLoader .bl-branches .leaf-glow{stroke:#fff6c7;stroke-width:2.4;stroke-dasharray:3 97;animation-duration:3.4s;opacity:.9}
@keyframes blBranchFlow{0%{stroke-dashoffset:100;opacity:0}12%{opacity:1}72%{stroke-dashoffset:0;opacity:1}100%{stroke-dashoffset:0;opacity:0}}
#bootLoader .bl-txt{margin-top:18px;font-size:15px;letter-spacing:.2px}
#bootLoader .bl-txt i{font-style:normal;display:inline-block;animation:blDot 1.2s infinite both}
#bootLoader .bl-txt i:nth-child(2){animation-delay:.2s}#bootLoader .bl-txt i:nth-child(3){animation-delay:.4s}
#bootLoader .bl-bar{width:min(46vw,150px);height:3px;margin:14px auto 0;border-radius:3px;background:rgba(120,90,40,.14);overflow:hidden}
#bootLoader .bl-bar:after{content:"";display:block;width:40%;height:100%;border-radius:3px;background:linear-gradient(90deg,transparent,#d9a520,#2f8f3a,transparent);animation:blBar 1.5s ease-in-out infinite}
@keyframes blRun{from{stroke-dashoffset:0}to{stroke-dashoffset:-50}}
@keyframes blIn{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}
@keyframes blBreathe{0%,100%{transform:scale(1)}50%{transform:scale(1.035)}}
@keyframes blHalo{0%,100%{opacity:.5}50%{opacity:1}}
@keyframes blDot{0%,80%,100%{opacity:.2}40%{opacity:1}}
@keyframes blBar{from{transform:translateX(-110%)}to{transform:translateX(280%)}}
@media (prefers-reduced-motion:reduce){#bootLoader *,#bootLoader *:before{animation-duration:0s!important;animation-iteration-count:1!important}}`.replace(/__MASK__/g, BOOT_RIBBON_MASK);
    document.head.appendChild(st);
  }
  app.innerHTML = `<div id="bootLoader"><div class="bl-wrap">
    <div class="bl-logo"><img src="/assets/logo.png" alt="Family Tree">
      <div class="bl-shine"><svg viewBox="148.57 308.57 466.29 201.14" preserveAspectRatio="none" aria-hidden="true">
        <path class="glow" pathLength="100" d="M573.5 410.5 L572.3 423.0 L568.7 434.9 L562.9 445.9 L555.3 455.5 L546.3 463.5 L536.2 469.7 L525.5 474.2 L514.5 477.0 L503.5 478.3 L492.6 478.2 L482.1 476.8 L472.0 474.5 L462.4 471.3 L453.2 467.4 L444.6 462.9 L436.4 458.0 L428.6 452.7 L421.1 447.1 L414.0 441.3 L407.2 435.3 L400.6 429.2 L394.1 423.0 L387.8 416.8 L381.5 410.5 L375.2 404.2 L368.9 398.0 L362.4 391.8 L355.8 385.7 L349.0 379.7 L341.9 373.9 L334.4 368.3 L326.6 363.0 L318.4 358.1 L309.8 353.6 L300.6 349.7 L291.0 346.5 L280.9 344.2 L270.4 342.8 L259.5 342.7 L248.5 344.0 L237.5 346.8 L226.8 351.3 L216.7 357.5 L207.7 365.5 L200.1 375.1 L194.3 386.1 L190.7 398.0 L189.5 410.5 L190.7 423.0 L194.3 434.9 L200.1 445.9 L207.7 455.5 L216.7 463.5 L226.8 469.7 L237.5 474.2 L248.5 477.0 L259.5 478.3 L270.4 478.2 L280.9 476.8 L291.0 474.5 L300.6 471.3 L309.8 467.4 L318.4 462.9 L326.6 458.0 L334.4 452.7 L341.9 447.1 L349.0 441.3 L355.8 435.3 L362.4 429.2 L368.9 423.0 L375.2 416.8 L381.5 410.5 L387.8 404.2 L394.1 398.0 L400.6 391.8 L407.2 385.7 L414.0 379.7 L421.1 373.9 L428.6 368.3 L436.4 363.0 L444.6 358.1 L453.2 353.6 L462.4 349.7 L472.0 346.5 L482.1 344.2 L492.6 342.8 L503.5 342.7 L514.5 344.0 L525.5 346.8 L536.2 351.3 L546.3 357.5 L555.3 365.5 L562.9 375.1 L568.7 386.1 L572.3 398.0 Z"/><path class="core" pathLength="100" d="M573.5 410.5 L572.3 423.0 L568.7 434.9 L562.9 445.9 L555.3 455.5 L546.3 463.5 L536.2 469.7 L525.5 474.2 L514.5 477.0 L503.5 478.3 L492.6 478.2 L482.1 476.8 L472.0 474.5 L462.4 471.3 L453.2 467.4 L444.6 462.9 L436.4 458.0 L428.6 452.7 L421.1 447.1 L414.0 441.3 L407.2 435.3 L400.6 429.2 L394.1 423.0 L387.8 416.8 L381.5 410.5 L375.2 404.2 L368.9 398.0 L362.4 391.8 L355.8 385.7 L349.0 379.7 L341.9 373.9 L334.4 368.3 L326.6 363.0 L318.4 358.1 L309.8 353.6 L300.6 349.7 L291.0 346.5 L280.9 344.2 L270.4 342.8 L259.5 342.7 L248.5 344.0 L237.5 346.8 L226.8 351.3 L216.7 357.5 L207.7 365.5 L200.1 375.1 L194.3 386.1 L190.7 398.0 L189.5 410.5 L190.7 423.0 L194.3 434.9 L200.1 445.9 L207.7 455.5 L216.7 463.5 L226.8 469.7 L237.5 474.2 L248.5 477.0 L259.5 478.3 L270.4 478.2 L280.9 476.8 L291.0 474.5 L300.6 471.3 L309.8 467.4 L318.4 462.9 L326.6 458.0 L334.4 452.7 L341.9 447.1 L349.0 441.3 L355.8 435.3 L362.4 429.2 L368.9 423.0 L375.2 416.8 L381.5 410.5 L387.8 404.2 L394.1 398.0 L400.6 391.8 L407.2 385.7 L414.0 379.7 L421.1 373.9 L428.6 368.3 L436.4 363.0 L444.6 358.1 L453.2 353.6 L462.4 349.7 L472.0 346.5 L482.1 344.2 L492.6 342.8 L503.5 342.7 L514.5 344.0 L525.5 346.8 L536.2 351.3 L546.3 357.5 L555.3 365.5 L562.9 375.1 L568.7 386.1 L572.3 398.0 Z"/></svg></div>
      <div class="bl-branches" aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <path class="b1" d="M50 100 C49 85 49 73 50 58 C49 46 48 34 49 17"/>
        <path class="b2" d="M50 61 C43 55 37 49 31 40 C26 33 21 27 14 22"/>
        <path class="b3" d="M49 58 C42 52 35 47 26 45 C19 43 13 39 8 34"/>
        <path class="b4" d="M50 61 C57 55 63 49 69 40 C74 33 79 27 86 22"/>
        <path class="b5" d="M51 58 C58 52 65 47 74 45 C81 43 87 39 92 34"/>
        <path class="b6" d="M49 43 C43 36 39 29 37 20 C35 14 32 10 28 6"/>
        <path class="b7" d="M51 43 C57 36 61 29 63 20 C65 14 68 10 72 6"/>
        <path class="leaf-glow" d="M50 58 C43 52 35 47 26 45"/>
      </svg></div></div>
    <div class="bl-txt">Aapki Family Tree khul rahi hai<i>.</i><i>.</i><i>.</i></div>
    <div class="bl-bar"></div></div></div>`;
}
function hasStoredSession() { try { return Object.keys(localStorage).some(k => /^sb-.+-auth-token$/.test(k)); } catch (e) { return false; } }

/* ---------------- simple "I'm not a bot" check (math question) ----------------
   Client-side only: it stops casual spam clicks that would send paid WhatsApp messages.
   For real bot protection later, switch on Cloudflare Turnstile in Supabase > Auth > Attack Protection. */
const captchas = {};
function newCaptcha(id) {
  const a = 2 + Math.floor(Math.random() * 8), b = 1 + Math.floor(Math.random() * 8);
  const plus = Math.random() > 0.35;
  captchas[id] = plus ? { q: `${a} + ${b}`, a: a + b } : { q: `${Math.max(a, b)} − ${Math.min(a, b)}`, a: Math.abs(a - b) };
  const q = document.getElementById(id + "Q"); if (q) q.textContent = captchas[id].q + " = ?";
  const i = document.getElementById(id + "A"); if (i) i.value = "";
}
function captchaHTML(id) {
  return `<div class="field"><label>Security check: <b id="${id}Q" style="letter-spacing:.5px"></b></label>
    <div style="display:flex;gap:8px"><input id="${id}A" inputmode="numeric" maxlength="3" placeholder="Answer" autocomplete="off" style="flex:1"><button type="button" class="ghost" aria-label="New question" onclick="newCaptcha('${id}')">↻</button></div>
    <input id="${id}H" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:0;height:0;opacity:0"></div>`;
}
function captchaOk(id) {
  const hp = document.getElementById(id + "H"); if (hp && hp.value) return false; // hidden field: bots fill it, people do not
  const v = (document.getElementById(id + "A")?.value || "").trim(), c = captchas[id];
  return !!c && v !== "" && Number(v) === c.a;
}

/* ---------------- WhatsApp OTP login (in-page, no browser prompt()) ---------------- */
function normPhone(raw) {
  let s = String(raw || "").replace(/[\s\-().]/g, "");
  if (/^\+\d{11,15}$/.test(s)) return s;
  if (/^91\d{10}$/.test(s)) return "+" + s;
  if (/^0?\d{10}$/.test(s)) { s = s.replace(/^0/, ""); return /^[6-9]/.test(s) ? "+91" + s : null; }
  return null;
}
function friendlyOtpError(e) {
  const m = String(e?.message || e || "");
  if (/rate limit|too many|only request this after/i.test(m)) return "Bahut zyada try ho gaye. Thodi der baad dobara try karo.";
  if (/expired|invalid/i.test(m) && /token|otp|code/i.test(m)) return "OTP galat ya expire ho gaya. Naya OTP mangwao.";
  if (/hook|sms|whatsapp/i.test(m)) return "WhatsApp par OTP nahi bhej paaye. Thodi der baad dobara try karo.";
  return m;
}
let otpCooldownUntil = 0, otpTick = null;
const phoneFlow = { phone: null };
function otpCooldownStart(btnId, label) {
  otpCooldownUntil = Date.now() + 30000;
  clearInterval(otpTick);
  const paint = () => {
    const b = document.getElementById(btnId); if (!b) { clearInterval(otpTick); return; }
    const s = Math.ceil((otpCooldownUntil - Date.now()) / 1000);
    if (s > 0) { b.disabled = true; b.textContent = `${label} (${s}s)`; } else { b.disabled = false; b.textContent = label; clearInterval(otpTick); }
  };
  paint(); otpTick = setInterval(paint, 500);
}
function openPhoneLogin() {
  if (!supabase) return toast("Supabase is not configured");
  closePhoneLogin();
  const m = document.createElement("div");
  m.id = "phoneLoginModal"; m.className = "modal-overlay";
  m.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" style="max-width:420px">
    <div class="modal-head"><h3>📱 WhatsApp OTP login</h3><button type="button" class="ghost" aria-label="Close" onclick="closePhoneLogin()">✕</button></div>
    <div class="form modal-body">
      <div id="plStep1">
        <p class="muted" style="font-size:13px;margin:0 0 8px">Apna WhatsApp number daalo, us par OTP aayega.</p>
        <div class="field"><label>WhatsApp number</label><input id="plPhone" type="tel" inputmode="tel" placeholder="98XXXXXXXX  (ya +country code)" autocomplete="tel" onkeydown="if(event.key==='Enter'){event.preventDefault();plSend()}"></div>
        ${captchaHTML("plCap")}
        <button type="button" id="plSendBtn" class="primary full" onclick="plSend()">Send OTP</button>
      </div>
      <div id="plStep2" style="display:none">
        <p class="muted" style="font-size:13px;margin:0 0 8px">OTP <b id="plShown"></b> par WhatsApp se bheja gaya hai.</p>
        <div class="field"><label>6 digit OTP</label><input id="plOtp" type="text" inputmode="numeric" maxlength="8" placeholder="______" autocomplete="one-time-code" onkeydown="if(event.key==='Enter'){event.preventDefault();plVerify()}"></div>
        <button type="button" id="plVerifyBtn" class="primary full" onclick="plVerify()">Verify &amp; login</button>
        <div style="display:flex;gap:8px;margin-top:8px"><button type="button" id="plResendBtn" class="ghost" style="flex:1" onclick="plResend()">Resend OTP</button><button type="button" class="ghost" style="flex:1" onclick="plBack()">Number badlein</button></div>
      </div>
    </div></div>`;
  document.body.appendChild(m);
  newCaptcha("plCap");
  document.getElementById("plPhone")?.focus();
}
function closePhoneLogin() { clearInterval(otpTick); document.getElementById("phoneLoginModal")?.remove(); }
async function plSend() {
  const phone = normPhone(document.getElementById("plPhone")?.value);
  if (!phone) return toast("Sahi WhatsApp number daalo (10 digit)");
  if (!captchaOk("plCap")) { toast("Security check ka jawab galat hai"); newCaptcha("plCap"); return; }
  const wait = Math.ceil((otpCooldownUntil - Date.now()) / 1000);
  if (wait > 0) return toast(`${wait} second baad dobara try karo`);
  const b = document.getElementById("plSendBtn"); if (b) { b.disabled = true; b.textContent = "Sending…"; }
  try {
    await sendPhoneOtp(phone);
    phoneFlow.phone = phone;
    document.getElementById("plStep1").style.display = "none";
    document.getElementById("plStep2").style.display = "";
    document.getElementById("plShown").textContent = phone.slice(0, -6).replace(/\d/g, "•") + phone.slice(-4);
    document.getElementById("plOtp")?.focus();
    otpCooldownStart("plResendBtn", "Resend OTP");
  } catch (e) { toast(friendlyOtpError(e)); newCaptcha("plCap"); }
  finally { const b2 = document.getElementById("plSendBtn"); if (b2) { b2.disabled = false; b2.textContent = "Send OTP"; } }
}
async function plResend() {
  if (!phoneFlow.phone || Date.now() < otpCooldownUntil) return;
  try { await sendPhoneOtp(phoneFlow.phone); toast("OTP dobara bheja gaya"); otpCooldownStart("plResendBtn", "Resend OTP"); }
  catch (e) { toast(friendlyOtpError(e)); }
}
function plBack() {
  document.getElementById("plStep2").style.display = "none";
  document.getElementById("plStep1").style.display = "";
  newCaptcha("plCap");
}
async function plVerify() {
  const token = (document.getElementById("plOtp")?.value || "").replace(/\D/g, "");
  if (token.length < 4) return toast("OTP daalo");
  const b = document.getElementById("plVerifyBtn"); if (b) { b.disabled = true; b.textContent = "Checking…"; }
  try { await verifyPhoneOtp(phoneFlow.phone, token); closePhoneLogin(); showBootLoader(); setTimeout(() => { if (!loggedIn && !bootRunning) bootAuthenticatedApp(); }, 1500); }
  catch (e) { toast(friendlyOtpError(e)); const b2 = document.getElementById("plVerifyBtn"); if (b2) { b2.disabled = false; b2.textContent = "Verify & login"; } }
}
function phoneLogin() { openPhoneLogin(); }

/* ---------------- link a WhatsApp number to an account made with Google/email ----------------
   Logged in with Google -> Profile -> "Link WhatsApp login". After this, WhatsApp OTP opens the SAME profile. */
function openLinkPhone(id) {
  const p = personById(id);
  if (!p || !p.me) { toast("Ye sirf aapke apne profile ke liye hai"); return; }
  profileModalOrigin = "edit"; profileModalLocked = true;
  const guess = String(p.mobile || "").replace(/\D/g, "").slice(-10);
  profileModalShell(`<div class="modal-head"><h3>📱 Link WhatsApp login</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="form modal-body">
      <div id="lpStep1">
        <p class="muted" style="font-size:13px;margin:0 0 8px">Is number ko apne account se jodo. Phir WhatsApp OTP se login karne par <b>yahi profile</b> khulega, naya nahi banega.</p>
        <div class="field"><label>WhatsApp number</label><input id="lpPhone" type="tel" inputmode="tel" value="${esc(guess)}" placeholder="98XXXXXXXX"></div>
        ${captchaHTML("lpCap")}
        <button type="button" id="lpSendBtn" class="primary full" onclick="lpSend()">Send OTP</button>
      </div>
      <div id="lpStep2" style="display:none">
        <p class="muted" style="font-size:13px;margin:0 0 8px">OTP aapke WhatsApp par bheja gaya hai.</p>
        <div class="field"><label>6 digit OTP</label><input id="lpOtp" type="text" inputmode="numeric" maxlength="8" placeholder="______" autocomplete="one-time-code"></div>
        <button type="button" id="lpVerifyBtn" class="primary full" onclick="lpVerify()">Verify &amp; link</button>
      </div>
    </div>
    <div class="actions modal-foot"><button type="button" class="ghost" onclick="closeEditProfile()">Cancel</button></div>`);
  newCaptcha("lpCap");
}
async function lpSend() {
  const phone = normPhone(document.getElementById("lpPhone")?.value);
  if (!phone) return toast("Sahi WhatsApp number daalo (10 digit)");
  if (!captchaOk("lpCap")) { toast("Security check ka jawab galat hai"); newCaptcha("lpCap"); return; }
  const wait = Math.ceil((otpCooldownUntil - Date.now()) / 1000);
  if (wait > 0) return toast(`${wait} second baad dobara try karo`);
  const b = document.getElementById("lpSendBtn"); if (b) { b.disabled = true; b.textContent = "Sending…"; }
  try {
    await startPhoneLink(phone);
    phoneFlow.link = phone; otpCooldownUntil = Date.now() + 30000;
    document.getElementById("lpStep1").style.display = "none";
    document.getElementById("lpStep2").style.display = "";
    document.getElementById("lpOtp")?.focus();
  } catch (e) {
    const taken = e?.code === "phone_exists" || /already (been )?registered|already exists|already in use/i.test(e?.message || "");
    toast(taken ? "Ye number pehle se kisi aur (khali) account me juda hai. Support ko ticket bhejo, wo hata denge." : friendlyOtpError(e));
    newCaptcha("lpCap");
  } finally { const b2 = document.getElementById("lpSendBtn"); if (b2) { b2.disabled = false; b2.textContent = "Send OTP"; } }
}
async function lpVerify() {
  const token = (document.getElementById("lpOtp")?.value || "").replace(/\D/g, "");
  if (token.length < 4) return toast("OTP daalo");
  try {
    const data = await verifyPhoneLink(phoneFlow.link, token);
    if (data?.user) currentUser = data.user;
    try { await supabase.from("profiles").update({ phone: phoneFlow.link.replace(/\D/g, "") }).eq("id", currentUser.id); } catch (e) { console.warn("profile phone sync failed", e); }
    toast("WhatsApp login link ho gaya ✅");
    closeEditProfile(); render();
  } catch (e) { toast(friendlyOtpError(e)); }
}

/* ---------------- OTP login must not silently create a 2nd profile ----------------
   If this verified number is already written on a profile made with Google/email, stop and ask first. */
let skipPhoneConflict = false;
async function phoneConflictStep(user) {
  if (skipPhoneConflict || !user?.phone) return false;
  const { data: mine, error } = await supabase.from("persons").select("id").eq("claimed_by", user.id).limit(1);
  if (error || (mine && mine.length)) return false; // already has its own profile
  let rows = [];
  try { const r = await supabase.rpc("my_phone_conflict"); rows = r.error ? [] : (r.data || []); } catch (e) { logErr("my_phone_conflict", e); }
  if (!rows.length) return false;
  renderPhoneConflict(rows[0]);
  return true;
}
function phoneConflictVia(r) { return r.login_provider === "google" ? "Google" : r.login_provider === "facebook" ? "Facebook" : "email"; }
function renderPhoneConflict(r) {
  const via = phoneConflictVia(r);
  window.__phoneConflict = r;
  document.getElementById("app").innerHTML = `<main class="login"><section class="login-card" style="max-width:520px">
    <div class="eyebrow">Ek minute</div>
    <h1 style="font-size:26px">Is number ka profile pehle se bana hai</h1>
    <p class="muted">Is mobile number wala profile <b>${esc(r.full_name)}</b>${r.person_code ? ` (${esc(r.person_code)})` : ""} pehle se maujood hai, jo <b>${esc(via)}</b> login${r.masked_email ? ` (${esc(r.masked_email)})` : ""} se bana tha. Abhi naya profile banaoge to aapka purana tree alag reh jayega.</p>
    <div class="card" style="margin:12px 0"><b>Kya karein:</b><br><span class="muted" style="font-size:13px">1) ${esc(via)} se login karo &nbsp; 2) Profile me <b>📱 Link WhatsApp login</b> dabao &nbsp; 3) Uske baad WhatsApp OTP se bhi wahi profile khulega.</span></div>
    <button class="primary full" onclick="useExistingLogin()">Wo mera hai — ${esc(via)} se login karunga</button>
    <button class="ghost full" style="margin-top:8px" onclick="forceNewPhoneProfile()">Ye mera profile nahi hai — naya profile banao</button>
    <button class="ghost full" style="margin-top:8px" onclick="logout()">Logout</button>
  </section></main>`;
}
async function useExistingLogin() {
  const via = phoneConflictVia(window.__phoneConflict || {});
  try { await supabase.rpc("discard_empty_phone_account"); } catch (e) { logErr("discard_empty_phone_account", e); } // frees this number so it can be linked to the old account
  await logout();
  alert(`${via} se login karo. Phir Profile me "Link WhatsApp login" dabao. Uske baad WhatsApp OTP se bhi wahi purana profile khulega.`);
}
function forceNewPhoneProfile() {
  if (!confirm("Pakka? Is number se naya alag profile banega aur purana tree isse juda nahi hoga.")) return;
  skipPhoneConflict = true; bootAuthenticatedApp();
}

/* Light / dark theme: remembered in this browser; first visit follows the device setting. */
function currentTheme() { return document.documentElement.dataset.theme === "dark" ? "dark" : "light"; }
function royalOn() { try { return localStorage.getItem("ft-royal") !== "0"; } catch (e) { return true; } }
function toggleRoyal() {
  try { localStorage.setItem("ft-royal", royalOn() ? "0" : "1"); } catch (e) {}
  if (typeof render === "function" && loggedIn) render();
}
function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("ft-theme", next); } catch (e) {}
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = next === "dark" ? "#211a2c" : "#ffffff";
  document.querySelectorAll(".theme-toggle").forEach(b => { b.textContent = next === "dark" ? "☀️" : "🌙"; b.title = next === "dark" ? "Light mode" : "Dark mode"; });
  if (typeof render === "function" && loggedIn) render();   // tree connector lines are drawn with theme colours
}
/* ---------------- Native (Android APK) push notifications via Firebase Cloud Messaging ----------------
   Only runs inside the Capacitor app. In a normal browser nothing here does anything. The device token is saved in
   public.device_tokens (see supabase/supabase-push.sql) and the send-push Edge Function delivers the messages. */
let nativePushReady = false, nativePushToken = null;
const isNativeApp = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
async function saveDeviceToken(token, platform = "android") {
  if (!supabase || !currentUser || !token) return;
  const { error } = await supabase.from("device_tokens").upsert({ token, user_id: currentUser.id, platform, updated_at: new Date().toISOString() }, { onConflict: "token" });
  if (error) console.warn("device token not saved (run supabase-push.sql):", error.message);
}
async function initNativePush() {
  if (!isNativeApp() || !currentUser) return;
  const PN = window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications; if (!PN) return;
  try {
    if (!nativePushReady) {
      nativePushReady = true;
      await PN.addListener("registration", t => { nativePushToken = t.value; saveDeviceToken(t.value); });
      await PN.addListener("registrationError", e => console.warn("push registration error", e));
      // App open: show the same in-app toast + refresh the bell
      await PN.addListener("pushNotificationReceived", n => { toast("🔔 " + (n.title || "Naya notification")); try { pollNotifications(); } catch (e) { logErr("pollNotifications(push)", e); } });
      // Tapped a notification: open the right place
      await PN.addListener("pushNotificationActionPerformed", a => {
        const d = (a.notification && a.notification.data) || {};
        if (d.page) { try { go(d.page); } catch (e) {} } else { try { openNotifications(); } catch (e) {} }
      });
    }
    let perm = await PN.checkPermissions();
    if (perm.receive === "prompt" || perm.receive === "prompt-with-rationale") perm = await PN.requestPermissions();
    if (perm.receive === "granted") await PN.register();
  } catch (e) { console.warn("push init failed", e); }
}
async function removeDeviceToken() {
  if (!supabase) return;
  for (const t of [nativePushToken, webPushToken]) {
    if (!t) continue;
    try { await supabase.from("device_tokens").delete().eq("token", t); } catch (e) { logErr("delete device token", e); }
  }
}
/* ---------------- Web push (Chrome / installed PWA) via Firebase Cloud Messaging ----------------
   Needs firebase-config.js filled in (see SCHEDULED_PUSH_SETUP.md). The browser asks permission only after the user
   taps the button in the 🔔 sheet; once granted, the token is silently refreshed at every login. */
let webPushToken = null;
async function initWebPush() {
  if (!currentUser || !webPushSupported() || webPushPermission() !== "granted") return;
  try { const t = await getWebPushToken(); if (t) { webPushToken = t; await saveDeviceToken(t, "web"); } } catch (e) { console.warn("web push init failed", e); }
}
async function enableWebPushClick() {
  try {
    const r = await requestWebPush();
    if (r.status === "granted") { webPushToken = r.token; await saveDeviceToken(r.token, "web"); toast("🔔 Notifications chalu ho gaye"); }
    else if (r.status === "denied") toast("Notifications blocked hain — browser ke 🔒 icon se allow karein");
    else if (r.status === "default") toast("Notifications allow nahi kiye gaye");
    else toast("Is browser mein push supported nahi hai");
  } catch (e) { logErr("enableWebPush", e); toast("Notifications chalu nahi ho paaye"); }
  if (document.getElementById("notifSheet")) openNotifications(true);
}
function webPushCardHTML() {
  if (!webPushSupported()) return "";
  const perm = webPushPermission();
  if (perm === "granted") return `<p class="muted" style="font-size:12.5px;margin:0 0 10px">🔔 Phone notifications chalu hain — janmadin, nayi post aur weekly reminder aayenge.</p>`;
  if (perm === "denied") return `<p class="muted" style="font-size:12.5px;margin:0 0 10px">🔕 Browser mein notifications blocked hain. Address bar ke 🔒 icon se "Notifications" allow karein.</p>`;
  return `<div class="notif-item new"><div class="notif-t">📲 <b>Phone par notification</b> chahiye? Janmadin, shaadi ki saalgirah, nayi post aur weekly reminder seedha phone par.</div>
    <div class="actions" style="margin-top:8px"><button type="button" class="primary" onclick="enableWebPushClick()">Notifications chalu karein</button></div></div>`;
}
/* The service worker tells the open page about a push (toast) or a tapped notification (open that page). */
if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", e => {
  const m = e.data || {};
  if (m.type === "ft-push") { toast("🔔 " + (m.title || "Naya notification") + (m.body ? " — " + m.body : "")); try { pollNotifications(); } catch (_) {} }
  if (m.type === "ft-open" && m.page) { try { go(m.page); } catch (_) {} }
});
let authEpoch = 0;   // bumped on logout so a boot that was still running cannot bring the old session back
async function logout() {
  authEpoch++; bootQueued = false; prodCache = null;
  try { await removeDeviceToken(); } catch (e) {}
  try { if (typeof joinPoll !== "undefined" && joinPoll) { clearInterval(joinPoll); joinPoll = null; } } catch (e) {}
  skipClaimSearch = false; skipPhoneConflict = false;
  loggedIn = false; currentUser = null;
  state = { account: {}, people: [], relationships: [], connections: [], mergeRequests: [], events: [], posts: [], tickets: [], audit: [], treeId: null, joined: null };
  bootRunning = false;
  location.hash = 'home';
  renderLogin();   // show the login page at once - never wait for signOut() (it was leaving "Signing you in..." on screen)
  try { if (supabase) await Promise.race([supabase.auth.signOut(), new Promise(r => setTimeout(r, 4000))]); } catch (e) {}
  try { Object.keys(localStorage).filter(k => /^sb-.+-auth-token$/.test(k)).forEach(k => localStorage.removeItem(k)); } catch (e) {}
  bootRunning = false; loggedIn = false; renderLogin();
}

/* ---------------- Notifications (🔔 in the header) ----------------
   Counts everything that waits for me: people asking to join the tree, profile-claim requests, "add you to my tree" requests,
   and "you are now a tree admin". Admin notices stay "new" until the bell is opened. */
let notifTimer = null, notifLastCount = null;
const notifSeenKey = () => "ft_notif_seen:" + (currentUser?.id || "x");
function notifSeenAt() { try { return Number(localStorage.getItem(notifSeenKey())) || 0; } catch (e) { return 0; } }
function notifAdminItems() { return (state.adminNotes || []).filter(n => !(n.detail && n.detail.self)); }
function notifNewAdminCount() { const t = notifSeenAt(); return notifAdminItems().filter(n => new Date(n.created_at).getTime() > t).length; }
function notifCount() { return (state.incomingJoins || []).length + (state.incomingClaims || []).length + (state.incoming || []).length + notifNewAdminCount() + (canEditTree() ? (state.editLogNew || 0) : 0); }
function notifBellHTML() {
  const n = notifCount();
  return `<button type="button" class="iconbtn notif-btn" title="Notifications" aria-label="Notifications${n ? ", " + n + " new" : ""}" onclick="openNotifications()">🔔<span class="notif-badge" ${n ? "" : "hidden"}>${n > 99 ? "99+" : n}</span></button>`;
}
function notifUpdateBadge() {
  const n = notifCount();
  document.querySelectorAll(".notif-badge").forEach(b => { b.textContent = n > 99 ? "99+" : String(n); b.hidden = !n; });
}
async function loadAdminNotes(user) {
  state.adminNotes = [];
  try {
    const tid = state.joined ? state.joined.treeId : state.treeId;
    if (!supabase || !user || !tid) return;
    const { data, error } = await supabase.from("tree_admin_log").select("id,action,detail,created_at").eq("tree_id", tid).in("action", ["admin_added", "admin_by_claim"]).order("created_at", { ascending: false }).limit(30);
    if (error) return;   // table missing (supabase-admin-claim.sql not run) or no access: just no admin notices
    state.adminNotes = (data || []).filter(r => (r.detail?.target_user || r.detail?.user) === user.id).slice(0, 5);
  } catch (e) { state.adminNotes = []; }
}
async function pollNotifications() {
  if (!supabase || !loggedIn || !currentUser || document.hidden) return;
  try {
    const [ic, inc, ij] = await Promise.all([supabase.rpc("my_incoming_claims"), supabase.rpc("my_incoming_connections"), supabase.rpc("my_incoming_join_requests")]);
    if (!ic.error) state.incomingClaims = ic.data || [];
    if (!inc.error) state.incoming = inc.data || [];
    if (!ij.error) state.incomingJoins = ij.data || [];
    await loadAdminNotes(currentUser);
    await loadEditLogCount();
    const n = notifCount();
    if (notifLastCount !== null && n > notifLastCount) toast("🔔 Naya notification aaya hai");
    notifLastCount = n; notifUpdateBadge();
    if (document.getElementById("notifSheet")) openNotifications(true);   // keep an open list fresh
  } catch (e) { /* offline: try again next time */ }
}
function startNotifPoll() {
  notifLastCount = notifCount(); notifUpdateBadge();
  loadEditLogCount().then(() => { notifLastCount = notifCount(); notifUpdateBadge(); });
  if (!notifTimer) notifTimer = setInterval(pollNotifications, 60000);
}
function closeNotifications() { document.getElementById("notifSheet")?.remove(); }
function openNotifications(keepScroll) {
  const old = document.getElementById("notifSheet"), prevScroll = old?.querySelector(".modal-body")?.scrollTop || 0;
  const seen = notifSeenAt(), items = [];
  notifAdminItems().forEach(n => {
    const isNew = new Date(n.created_at).getTime() > seen;
    items.push(`<div class="notif-item${isNew ? " new" : ""}"><div class="notif-t">👑 Aap ab is tree ke <b>Admin</b> hain${isNew ? ' <span class="badge plum">NEW</span>' : ""}</div>
      <div class="muted" style="font-size:12.5px">${esc(n.action === "admin_by_claim" ? "Aapka profile claim hone par" : "Tree admin ne aapko admin banaya")} · ${esc(fmtDateTime(n.created_at))}. Ab aap relatives add/edit kar sakte ho aur join requests approve kar sakte ho.</div>
      <div class="actions" style="margin-top:8px"><button type="button" class="secondary" onclick="closeNotifications();go('people')">Members dekho</button></div></div>`);
  });
  if (canEditTree() && state.editLogNew > 0) items.push(`<div class="notif-item new"><div class="notif-t">📜 <b>${state.editLogNew}</b> naye changes aapke family tree mein</div>
      <div class="muted" style="font-size:12.5px">Kisi ne profile ya relation edit kiya hai. Kisne, kab, kya badla — Activity Log mein dekho.</div>
      <div class="actions" style="margin-top:8px"><button type="button" class="primary" onclick="closeNotifications();go('editlog')">Activity Log kholo</button></div></div>`);
  (state.incomingJoins || []).forEach(r => items.push(`<div class="notif-item new"><div class="notif-t">🙋 <b>${esc(r.requester_name)}</b> tree join karna chahta hai${r.person_name ? ` (profile: <b>${esc(r.person_name)}</b>)` : ""}</div>
      <div class="muted" style="font-size:12.5px">${esc(r.tree_name || "")} · ${esc(fmtDateTime(r.created_at))}. Approve karne par ye person tree ka admin ban jayega.</div>
      <div class="actions" style="margin-top:8px"><button type="button" class="primary" onclick="notifAct('joinApprove','${esc(r.request_id)}')">Approve</button><button type="button" class="danger" onclick="notifAct('joinReject','${esc(r.request_id)}',${Number(r.added_profiles) || 0})">Reject</button></div></div>`));
  (state.incomingClaims || []).forEach(r => items.push(`<div class="notif-item new"><div class="notif-t">🪪 <b>${esc(r.requester_name || "Someone")}</b> kehta hai profile <b>${esc(r.person_name)}</b> wo khud hai</div>
      <div class="muted" style="font-size:12.5px">Sirf tab approve karo jab aap is insaan ko jaante ho.</div>
      <div class="actions" style="margin-top:8px"><button type="button" class="primary" onclick="notifAct('claimApprove','${esc(r.request_id)}')">Approve</button><button type="button" class="ghost" onclick="notifAct('claimReject','${esc(r.request_id)}')">Decline</button></div></div>`));
  (state.incoming || []).forEach(r => {
    const rl = RELATION_TYPES[r.relation_type]?.label;
    items.push(`<div class="notif-item new"><div class="notif-t">🔗 <b>${esc(r.requester_name || "A family member")}</b> aapko apni tree me add karna chahta hai${rl && r.target_name ? ` (<b>${esc(rl)}</b> of <b>${esc(r.target_name)}</b>)` : ""}</div>
      <div class="muted" style="font-size:12.5px">${esc(r.tree_name || "")}</div>
      <div class="actions" style="margin-top:8px"><button type="button" class="primary" onclick="notifAct('connApprove','${esc(r.request_id)}')">Accept</button><button type="button" class="ghost" onclick="notifAct('connReject','${esc(r.request_id)}')">Decline</button></div></div>`);
  });
  const el = old || document.createElement("div");
  el.id = "notifSheet"; el.className = "modal-overlay"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Notifications");
  el.onclick = e => { if (e.target === el) closeNotifications(); };
  el.innerHTML = `<div class="modal-card notif-sheet"><div class="modal-head"><h3>🔔 Notifications</h3><button type="button" class="iconbtn" aria-label="Close" onclick="closeNotifications()">✕</button></div>
    <div class="modal-body">${webPushCardHTML()}${items.join("") || '<p class="muted" style="text-align:center;padding:18px 0">Abhi koi naya notification nahi hai. 🎉</p>'}</div>
    ${items.length ? `<div class="actions modal-foot"><button type="button" class="ghost" onclick="closeNotifications();go('sharing')">Connections & Sharing kholo</button></div>` : ""}</div>`;
  if (!old) document.body.appendChild(el);
  if (keepScroll) { const b = el.querySelector(".modal-body"); if (b) b.scrollTop = prevScroll; }
  if (!keepScroll) { try { localStorage.setItem(notifSeenKey(), String(Date.now())); } catch (e) {} notifUpdateBadge(); }   // admin notices are "seen" once the bell is opened
}
async function notifAct(kind, id, extra) {
  const fn = { joinApprove: () => approveJoin(id), joinReject: () => rejectJoin(id, extra), claimApprove: () => approveClaim(id), claimReject: () => rejectClaim(id), connApprove: () => approveIncoming(id), connReject: () => rejectIncoming(id) }[kind];
  if (!fn) return;
  try { await fn(); } catch (e) { console.error(e); }
  notifUpdateBadge();
  if (document.getElementById("notifSheet")) openNotifications(true);
}
document.addEventListener("keydown", e => { if (e.key === "Escape") closeNotifications(); });

/* ---------------- shell ---------------- */
function topCenterHTML(page) {
  if (page !== "tree" && page !== "wall" && page !== "events") return "";
  const search = page === "tree" ? `<div class="top-search-wrap"><input id="treeSearch" class="top-search" placeholder="Search name, nickname or Person ID…" autocomplete="off" oninput="treeSearchInput(this.value)" onfocus="treeSearchInput(this.value)" onkeydown="treeSearchKey(event)"><div id="treeSearchResults" class="search-results" hidden></div></div>` : "";
  return `<div class="topbar-center"><span class="top-title">${treeViewing ? esc(treeViewing.ownerName) + "'s Family Tree" : "My Family Tree"}</span>${search}${page === "tree" ? treeStyleSwitchHTML() : `<div class="view-switch"><button class="${page === "wall" ? "active" : ""}" onclick="go('wall')">Family Wall</button><button class="${page === "events" ? "active" : ""}" onclick="go('events')">📅 Events</button><button type="button" onclick="openChatSheet()">💬 Chat<span class="dm-badge" hidden></span></button></div>`}</div>`;
}
function render() {
  if (!loggedIn) { if (bootRunning) { showBootLoader(); return; } renderLogin(); return; }
  const hashParts = (location.hash || "#home").slice(1).split("/");
  let page = hashParts[0];
  if (page === "profile") {   // URL shows the Person ID:  #profile/P-20899  (also works after refresh / when shared)
    const code = decodeURIComponent(hashParts[1] || "");
    if (code) { const q = state.people.find(p => String(p.personCode || p.id) === code); if (q) activeProfileId = q.id; }
    const pp = state.people.find(p => p.id === (activeProfileId || me()?.id));
    const want = pp ? "#profile/" + encodeURIComponent(pp.personCode || pp.id) : "";
    if (want && location.hash !== want) history.replaceState(null, "", want);
  }
  if (page === "production") { history.replaceState(null, "", "#admin"); page = "admin"; }   // old #production links: merged into Admin
  if (page === "chat") { history.replaceState(null, "", "#wall"); page = "wall"; setTimeout(openChatSheet, 0); }   // old #chat links: Wall + chat sheet
  if (treeViewing && page !== "tree" && page !== "profile") exitTreeView(false);
  if (!document.getElementById("chatSheet")) teardownChat();
  const app = document.getElementById("app");
  const navPage = page === "events" ? "wall" : (page === "treeAdmins" || page === "merge" || page === "addRelative" || page === "add") ? "people" : page;   // Events is inside the Wall tab
  const flatNav = NAV.flatMap(g => g.items).filter(([id]) => id !== "add" || canEditTree()).concat(isStaff() ? adminNavItems() : []);
  app.innerHTML = `<div class="shell">
    <header class="topbar${["tree", "wall", "events", "people", "treeAdmins", "add", "addRelative", "merge", "horoscope"].includes(page) ? " tb-slim" : ""}">
      <div class="brand"><img src="/assets/logo.png" alt="FamilyTree" style="height:32px;width:32px;object-fit:contain;vertical-align:middle;margin-right:6px"><span>Family<em>Tree</em></span><small>V11</small></div>
      ${topCenterHTML(page)}
      <div class="top-actions">
        <button type="button" class="theme-toggle" title="${currentTheme() === "dark" ? "Light mode" : "Dark mode"}" onclick="toggleTheme()">${currentTheme() === "dark" ? "☀️" : "🌙"}</button>
        ${notifBellHTML()}
        <span class="muted top-name" style="font-size:13px;cursor:pointer" title="My Profile" onclick="openMyProfile()">${esc(state.account.name)}</span>
        <div style="cursor:pointer" title="My Profile" onclick="openMyProfile()">${myself() ? avatarHTML(myself()) : `<div class="avatar">${esc(initials(state.account.name))}</div>`}</div>
        ${page === "home" ? `<button type="button" class="top-logout" title="Logout" onclick="logout()">🚪 Logout</button>` : ""}
      </div>
    </header>
    <div class="layout">
      ${sidebarHTML(page)}
      <main class="content${page === "tree" ? " content-wide" : ""}">${joinBannerHTML()}${pageView(page)}</main>
    </div>
    <nav class="bottomnav">${BOTTOM_TABS.map(id => flatNav.find(x => x[0] === id)).filter(Boolean).map(([id, label, icon]) => navItem(id, BOTTOM_LABELS[id] || label, icon, navPage).replace("</button>", id === "wall" ? '<i class="dm-badge dm-dot" hidden></i></button>' : "</button>")).join("")}<button class="nav ${BOTTOM_TABS.includes(navPage) ? "" : "active"}" onclick="openMoreMenu()" aria-label="More pages"><span class="ic">☰</span><span>More</span></button></nav>
  </div>`;
  if (page === "tree") requestAnimationFrame(treeStyle === "chart" ? chartAfterRender : drawTreeConnectors);
  if (page === "home") requestAnimationFrame(dailyQuoteInit);
  if (page === "wall") requestAnimationFrame(loadWallFeed);
  if (page === "invitations" && state.treeId && invitationLoadedTreeId !== state.treeId) { invitationLoadedTreeId = state.treeId; requestAnimationFrame(loadPrivateInvitations); }
  if (page === "horoscope") { requestAnimationFrame(loadHoroscope); requestAnimationFrame(loadAstroKundli); }
  if (page === "editlog") requestAnimationFrame(editlogInit);
  if (page === "friends") requestAnimationFrame(friendsAfterRender);
  if (page === "invitations") loadFriends().then(() => { const b = document.getElementById("invFriends"); if (b) b.innerHTML = invFriendsHTML(); });   // only this box, so typed fields survive
  if (page === "merge") mergeInitSelects();
  if (page === "profile") requestAnimationFrame(() => loadMemories(activeProfileId || me()?.id));
  refreshDmBadge();
}
function switchRole() {}

function pageView(p) {
  const map = {
    home, tree, add, addRelative, people, merge, relationship, profile: () => profile(activeProfileId || me().id),
    wall, friends: friendsPage, events: eventsPage, invitations: invitationsPage, sharing, support, admin, treeAdmins: people, importGed, horoscope: horoscopePage, calendar: calendarPage, editlog: editlogPage, games: gamesPage
  };
  if (p === "admin" && !isStaff()) return accessDenied();
  if (p === "editlog" && !canEditTree()) return accessDenied("Tree admin access required", "Only this tree's owner or admins can see the activity log.");
  if (p === "add" && !canEditTree()) return accessDenied("Tree admin access required", "Only this tree's owner or admins can add relatives. Ask the owner to promote you from the Members page.");
  if (p === "addRelative" && !canAddRelativeTo(addRelativeTargetId)) return accessDenied("Tree admin access required", "Only this tree's owner or admins can add relatives to other people. Ask the owner to promote you from the Members page.");
  return (map[p] || home)();
}
function accessDenied(title, msg) {
  return `<div class="empty card"><span class="big">🔒</span><h3>${esc(title || "Staff access required")}</h3><p class="muted">${esc(msg || "Switch the demo role selector above to Admin or Support to view this area.")}</p></div>`;
}

/* ---------------- Horoscope (FreeHoroscopeAPI — https://freehoroscopeapi.com) ---------------- */
const HORO_API = "https://freehoroscopeapi.com/api/v1/get-horoscope";
const HORO_SIGNS = [
  ["capricorn", "♑", 1, 19], ["aquarius", "♒", 2, 18], ["pisces", "♓", 3, 20], ["aries", "♈", 4, 19],
  ["taurus", "♉", 5, 20], ["gemini", "♊", 6, 20], ["cancer", "♋", 7, 22], ["leo", "♌", 8, 22],
  ["virgo", "♍", 9, 22], ["libra", "♎", 10, 22], ["scorpio", "♏", 11, 21], ["sagittarius", "♐", 12, 21], ["capricorn", "♑", 12, 31]
]; // [sign, symbol, month, last day (inclusive) of that sign in that month]
const horoCache = new Map();   // "sign|period|YYYY-MM-DD" -> data
let horoState = { personId: null, sign: null, period: "daily" };
function signFromDob(dob) {
  if (!dob) return null;
  let m, d;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob));
  if (iso) { m = +iso[2]; d = +iso[3]; }
  else { const x = new Date(dob); if (Number.isNaN(x.getTime())) return null; m = x.getMonth() + 1; d = x.getDate(); }
  const hit = HORO_SIGNS.find(([, , mm, last]) => m < mm || (m === mm && d <= last));
  return hit ? hit[0] : null;
}
function horoSymbol(sign) { return (HORO_SIGNS.find(x => x[0] === sign) || [])[1] || "✨"; }
/* Vedic rashi (sidereal Moon sign) computed locally from DOB + birth time.
   Moon longitude: Meeus ch.47 (main terms, ~0.05-0.1 deg), minus Lahiri ayanamsa. Birth time is taken as IST (UTC+5:30). */
const MOON_TERMS = [[0,0,1,0,6288774],[2,0,-1,0,1274027],[2,0,0,0,658314],[0,0,2,0,213618],[0,1,0,0,-185116],[0,0,0,2,-114332],[2,0,-2,0,58793],[2,-1,-1,0,57066],[2,0,1,0,53322],[2,-1,0,0,45758],[0,1,-1,0,-40923],[1,0,0,0,-34720],[0,1,1,0,-30383],[2,0,0,-2,15327],[0,0,1,2,-12528],[0,0,1,-2,10980],[4,0,-1,0,10675],[0,0,3,0,10034],[4,0,-2,0,8548],[2,1,-1,0,-7888],[2,1,0,0,-6766],[1,0,-1,0,-5163],[1,1,0,0,4987],[2,-1,1,0,4036],[2,0,2,0,3994],[4,0,0,0,3861],[2,0,-3,0,3665]];
const RASHI = [["aries","Mesh"],["taurus","Vrishabh"],["gemini","Mithun"],["cancer","Kark"],["leo","Singh"],["virgo","Kanya"],["libra","Tula"],["scorpio","Vrishchik"],["sagittarius","Dhanu"],["capricorn","Makar"],["aquarius","Kumbh"],["pisces","Meen"]];
const NAKSHATRAS = ["Ashwini","Bharani","Krittika","Rohini","Mrigashira","Ardra","Punarvasu","Pushya","Ashlesha","Magha","Purva Phalguni","Uttara Phalguni","Hasta","Chitra","Swati","Vishakha","Anuradha","Jyeshtha","Mula","Purva Ashadha","Uttara Ashadha","Shravana","Dhanishta","Shatabhisha","Purva Bhadrapada","Uttara Bhadrapada","Revati"];
function moonSiderealLongitude(jd) {
  const T = (jd - 2451545.0) / 36525, rad = Math.PI / 180, mod = x => ((x % 360) + 360) % 360;
  const L = mod(218.3164477 + 481267.88123421 * T), D = mod(297.8501921 + 445267.1114034 * T),
    M = mod(357.5291092 + 35999.0502909 * T), Mp = mod(134.9633964 + 477198.8675055 * T), F = mod(93.272095 + 483202.0175233 * T);
  const E = 1 - 0.002516 * T;
  let sum = 0;
  for (const [d, m, mp, f, c] of MOON_TERMS) sum += c * Math.pow(E, Math.abs(m)) * Math.sin((d * D + m * M + mp * Mp + f * F) * rad);
  const A1 = mod(119.75 + 131.849 * T), A2 = mod(53.09 + 479264.29 * T);
  sum += 3958 * Math.sin(A1 * rad) + 1962 * Math.sin((L - F) * rad) + 318 * Math.sin(A2 * rad);
  const tropical = mod(L + sum / 1e6);
  const ayanamsa = 23.85306 + 0.01396 * ((jd - 2451545.0) / 365.25); // Lahiri
  return mod(tropical - ayanamsa);
}
function rashiFromBirth(dob, time) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob || "")), tm = /^(\d{1,2}):(\d{2})/.exec(String(time || ""));
  if (!iso || !tm) return null;
  const utc = Date.UTC(+iso[1], +iso[2] - 1, +iso[3], +tm[1], +tm[2]) - 5.5 * 3600e3; // IST -> UTC
  const lon = moonSiderealLongitude(utc / 86400000 + 2440587.5);
  const r = RASHI[Math.floor(lon / 30)];
  return { sign: r[0], hindi: r[1], nakshatra: NAKSHATRAS[Math.floor(lon / (360 / 27))], pada: Math.floor((lon % (360 / 27)) / (360 / 108)) + 1 };
}
function horoCardHTML() {
  // Based ONLY on the logged-in user's own profile: DOB + birth time -> Vedic rashi (Moon sign).
  const m = myself();
  const r = m ? rashiFromBirth(normalizeDate(m.dob) || m.dob, m.details?.birth_time) : null;
  horoState.sign = r ? r.sign : null; horoState.rashi = r;
  if (!r) {
    const missing = !m?.dob ? "Date of Birth aur Birth time" : "Birth time";
    return `<div class="card" id="horoCard"><h3>🔮 Aapka Horoscope</h3>
      <p class="muted">Apni <b>rashi</b> ka horoscope dekhne ke liye profile complete karein — ${missing} bharna zaroori hai (rashi Moon se nikalti hai, jo time par depend karta hai).</p>
      ${m ? `<button type="button" class="primary" onclick="openEditProfile('${esc(m.id)}', false)">✏️ Profile complete karein</button>` : ""}
    </div>`;
  }
  const tabs = ["daily", "weekly", "monthly"].map(pr => `<button type="button" class="${pr === horoState.period ? "primary" : "secondary"}" onclick="setHoroscope({period:'${pr}'})">${pr[0].toUpperCase() + pr.slice(1)}</button>`).join("");
  return `<div class="card" id="horoCard"><h3>🔮 Aapka Horoscope</h3>
    <div class="muted" style="margin-bottom:8px;font-size:13px">${horoSymbol(r.sign)} Rashi: <b>${r.hindi} (${r.sign[0].toUpperCase() + r.sign.slice(1)})</b> · Nakshatra: ${r.nakshatra} (pada ${r.pada})</div>
    <div class="actions" style="margin-bottom:8px">${tabs}</div>
    <div class="actions" style="margin-bottom:10px">${[["hi", "हिन्दी"], ["hinglish", "Hinglish"], ["en", "English"]].filter(([k]) => k !== "hinglish" || horoTranslateApiOk).map(([k, l]) => `<button type="button" class="${horoLang() === k ? "primary" : "secondary"}" style="padding:4px 12px;font-size:13px" onclick="setHoroscope({lang:'${k}'})">${l}</button>`).join("")}</div>
    <div id="horoBody" class="muted">Loading…</div>
    <div class="muted" style="font-size:11.5px;margin-top:10px">Powered by <a href="https://freehoroscopeapi.com" target="_blank" rel="noopener">FreeHoroscopeAPI</a> · Vedic rashi (Moon sign, Lahiri), birth time IST maana gaya. Entertainment only.</div>
  </div>`;
}
function setHoroscope(patch) {
  if (patch.period) horoState.period = patch.period;
  if (patch.lang) { try { localStorage.setItem("ft_horo_lang", patch.lang); } catch (e) {} }
  const card = document.getElementById("horoCard");
  if (card) { card.outerHTML = horoCardHTML(); loadHoroscope(); }
}
/* ---- Horoscope text in Hindi / Hinglish ----
   1) /api/translate (optional Vercel function using Claude; Hindi + Hinglish; see api/translate.js)
   2) falls back to the free MyMemory translator (Hindi only, no key). The result is cached per day on this device. */
const HORO_TRANSLATE_API = "/api/translate";
let horoTranslateApiOk = true;                      // flips to false once /api/translate turns out not to be deployed
function horoLang() { try { return localStorage.getItem("ft_horo_lang") || "hi"; } catch (e) { return "hi"; } }
function horoSplit(text, max = 450) {              // sentence-aware chunks (MyMemory allows ~500 chars per request)
  const parts = (text.match(/[^.!?]+[.!?]+\s*|[^.!?]+$/g) || [text]).map(x => x.trim()).filter(Boolean), out = []; let cur = "";
  for (const p of parts) { if (cur && (cur + " " + p).length > max) { out.push(cur); cur = p; } else cur = cur ? cur + " " + p : p; }
  if (cur) out.push(cur);
  return out.flatMap(c => c.length <= max ? [c] : c.match(new RegExp(`.{1,${max}}`, "g")));
}
function horoUnescape(t) { const x = document.createElement("textarea"); x.innerHTML = t; return x.value; }
async function horoViaMyMemory(text) {
  const chunks = horoSplit(text);
  const res = await Promise.all(chunks.map(async c => {
    const r = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(c)}&langpair=en|hi`);
    const j = await r.json(), t = j?.responseData?.translatedText || "";
    if (String(j?.responseStatus) !== "200" || !t || /MYMEMORY WARNING|INVALID|QUERY LENGTH/i.test(t)) throw new Error("mymemory");
    return horoUnescape(t);
  }));
  return res.join(" ");
}
async function horoViaClaude(text, to) {
  const { data } = supabase ? await supabase.auth.getSession() : { data: null };
  const token = data?.session?.access_token; if (!token) throw new Error("no session");
  const r = await fetch(HORO_TRANSLATE_API, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ text, to }) });
  if (r.status === 404 || r.status === 501 || r.status === 405) { horoTranslateApiOk = false; throw new Error("api not deployed"); }
  const ct = r.headers.get("content-type") || "";
  if (!ct.includes("json")) { horoTranslateApiOk = false; throw new Error("api not deployed"); }
  const j = await r.json(); if (!r.ok || !j.text) throw new Error(j.error || "translate failed");
  return j.text;
}
async function horoTranslate(text, lang, cacheKey) {
  const ck = `ft_horo_tr:${lang}:${cacheKey}`;
  try { const hit = localStorage.getItem(ck); if (hit) return { text: hit, fallback: false }; } catch (e) {}
  let out = null;
  if (horoTranslateApiOk) { try { out = await horoViaClaude(text, lang); } catch (e) { /* use the free translator */ } }
  if (out) { try { localStorage.setItem(ck, out); } catch (e) {} return { text: out, fallback: false }; }
  out = await horoViaMyMemory(text);                 // free translator: Hindi (Devanagari) only
  try { localStorage.setItem(`ft_horo_tr:hi:${cacheKey}`, out); } catch (e) {}
  return { text: out, fallback: lang === "hinglish" };
}
async function loadHoroscope() {
  const body = document.getElementById("horoBody");
  if (!body || !horoState.sign) return;
  const { sign, period } = horoState;
  const key = `${sign}|${period}|${new Date().toISOString().slice(0, 10)}`;
  const show = d => {
    const el = document.getElementById("horoBody");
    if (!el || horoState.sign !== sign || horoState.period !== period) return; // user moved on
    el.className = "";
    el.innerHTML = `<div style="font-weight:600;margin-bottom:2px">${horoSymbol(sign)} ${esc(d.sign || sign)} · ${esc(d.period || period)} · <span class="muted" style="font-weight:400">${esc(d.date || "")}</span></div><p id="horoText" style="margin:0;line-height:1.55">${esc(d.horoscope)}</p><div id="horoNote" class="muted" style="font-size:12px;margin-top:6px"></div>`;
    const lang = horoLang();
    if (lang !== "en") {
      const note = document.getElementById("horoNote"); if (note) note.textContent = "Hindi mein badla ja raha hai…";
      horoTranslate(d.horoscope, lang, `${d.date || ""}|${sign}|${period}`).then(r => {
        if (horoState.sign !== sign || horoState.period !== period || horoLang() !== lang) return;
        const p = document.getElementById("horoText"), n = document.getElementById("horoNote");
        if (p) p.textContent = r.text; if (n) n.textContent = r.fallback ? "Hinglish ke liye Vercel function (api/translate.js) chahiye — abhi Hindi dikha rahe hain." : "";
      }).catch(() => {
        const n = document.getElementById("horoNote"); if (n && horoLang() === lang) n.textContent = "Hindi anuvaad abhi nahi mil paaya, English dikha rahe hain.";
      });
    }
  };
  if (horoCache.has(key)) return show(horoCache.get(key));
  body.className = "muted"; body.textContent = "Loading…";
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12000);
    const r = await fetch(`${HORO_API}/${period}?sign=${encodeURIComponent(sign)}`, { signal: ctrl.signal });
    clearTimeout(t);
    const j = await r.json();
    if (!r.ok || !j?.data?.horoscope) throw new Error(j?.error || `HTTP ${r.status}`);
    horoCache.set(key, j.data);
    show(j.data);
  } catch (e) {
    const el = document.getElementById("horoBody");
    if (el && horoState.sign === sign && horoState.period === period) {
      el.className = "muted";
      el.innerHTML = `Horoscope abhi load nahi ho paya. <button type="button" class="ghost" onclick="loadHoroscope()">Retry</button>`;
    }
  }
}

/* ---------------- import (moved from dashboard; lives under More) ---------------- */
function importGed() {
  const n = state.people.length, own = canBackupTree();
  return `<div class="page-head"><h2>Import / Export</h2><p class="muted">Family tree laayein ya apni tree ka backup (GEDCOM) nikaalein.</p></div>
  <div class="card"><h3>Import from GEDCOM</h3>
    <p class="muted">Upload a .ged file (from iMeUsWe, Ancestry, MyHeritage, etc.) to add all its people and relationships to your tree.</p>
    <div class="actions">
      <button class="primary" onclick="document.getElementById('gedFile').click()">📥 Import .ged file</button>
      <input type="file" id="gedFile" accept=".ged,.gedcom" hidden onchange="importGedcomPicked(this)">
    </div>
  </div>
  <div class="card"><h3>Export to GEDCOM</h3>
    <p class="muted">Apni poori tree (${n} log, unke rishte, DOB, jagah, photo links aur notes) ek .ged file mein download karein. Ye file Ancestry, MyHeritage, Gramps jaise apps mein import ho sakti hai, aur backup ke kaam bhi aati hai.</p>
    ${own ? "" : `<p class="muted"><b>Note:</b> Backup / export sirf tree ke owner aur admins nikaal sakte hain.</p>`}
    <div class="actions">
      <button class="primary" onclick="exportGedcom()" ${own && n ? "" : "disabled"}>📤 Export .ged file</button>
    </div>
  </div>`;
}

async function exportGedcom() {
  if (!canBackupTree()) return toast("Backup / export sirf tree ke owner aur admins nikaal sakte hain");
  if (!state.people.length) return toast("Export karne ke liye tree mein koi person nahi hai");
  try {
    const text = treeToGedcom(state.people, state.relationships);
    const who = ((myself() && myself().name) || "FamilyTree").replace(/[^\w\u0900-\u097F]+/g, "-").replace(/^-+|-+$/g, "") || "FamilyTree";
    const d = new Date(), pad = x => String(x).padStart(2, "0");
    const fname = `FamilyTree-${who}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.ged`;
    const file = new File([text], fname, { type: "text/plain" });
    const native = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    if (native && navigator.canShare && navigator.canShare({ files: [file] })) {   // Android app: share sheet (save to Drive/Files, WhatsApp...)
      try { await navigator.share({ files: [file], title: fname }); toast("GEDCOM file tayyar ho gayi"); return; }
      catch (e) { if (e && e.name === "AbortError") return; }
    }
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = fname; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast(`${state.people.length} log export hue (${fname})`);
  } catch (e) { console.error("GEDCOM export failed", e); toast("GEDCOM export failed: " + e.message); }
}

/* ---------------- Horoscope tab: Panchang, Rahu Kaal, Tarot, Family Rashi (all computed locally, IST) ---------------- */
const TITHIS = ["Pratipada","Dwitiya","Tritiya","Chaturthi","Panchami","Shashthi","Saptami","Ashtami","Navami","Dashami","Ekadashi","Dwadashi","Trayodashi","Chaturdashi"];
const YOGAS = ["Vishkambha","Priti","Ayushman","Saubhagya","Shobhana","Atiganda","Sukarma","Dhriti","Shula","Ganda","Vriddhi","Dhruva","Vyaghata","Harshana","Vajra","Siddhi","Vyatipata","Variyana","Parigha","Shiva","Siddha","Sadhya","Shubha","Shukla","Brahma","Indra","Vaidhriti"];
const KARANAS_MOVABLE = ["Bava","Balava","Kaulava","Taitila","Gara","Vanija","Vishti (Bhadra)"];
const WEEKDAYS = ["Ravivar (Sunday)","Somvar (Monday)","Mangalvar (Tuesday)","Budhvar (Wednesday)","Guruvar (Thursday)","Shukravar (Friday)","Shanivar (Saturday)"];
const RAHU_SEGMENT = [8, 2, 7, 5, 6, 4, 3]; // Sun..Sat -> which 1/8th of the day (from sunrise) is Rahu Kaal
const HORO_CITIES = [["Delhi",28.6139,77.209],["Gurugram",28.4595,77.0266],["Mumbai",19.076,72.8777],["Pune",18.5204,73.8567],["Kolkata",22.5726,88.3639],["Chennai",13.0827,80.2707],["Bengaluru",12.9716,77.5946],["Hyderabad",17.385,78.4867],["Ahmedabad",23.0225,72.5714],["Jaipur",26.9124,75.7873],["Lucknow",26.8467,80.9462],["Varanasi",25.3176,82.9739],["Patna",25.5941,85.1376],["Bhopal",23.2599,77.4126],["Indore",22.7196,75.8577],["Chandigarh",30.7333,76.7794]];
function mod360(x) { return ((x % 360) + 360) % 360; }
function ayanamsaAt(jd) { return 23.85306 + 0.01396 * ((jd - 2451545.0) / 365.25); } // Lahiri
function sunSiderealLongitude(jd) {
  const T = (jd - 2451545.0) / 36525, rad = Math.PI / 180;
  const L0 = mod360(280.46646 + 36000.76983 * T), M = mod360(357.52911 + 35999.05029 * T - 0.0001537 * T * T);
  const C = (1.914602 - 0.004817 * T) * Math.sin(M * rad) + 0.019993 * Math.sin(2 * M * rad) + 0.000289 * Math.sin(3 * M * rad);
  const om = 125.04 - 1934.136 * T;
  return mod360(L0 + C - 0.00569 - 0.00478 * Math.sin(om * rad) - ayanamsaAt(jd));
}
function panchangAt(jd) {
  const ms = moonSiderealLongitude(jd), ss = sunSiderealLongitude(jd), el = mod360(ms - ss);
  const tn = Math.floor(el / 12) + 1;                         // 1..30
  const tithi = tn === 15 ? "Purnima" : tn === 30 ? "Amavasya" : TITHIS[(tn - 1) % 15];
  const k = Math.floor(el / 6);                               // 0..59 half-tithis
  const karana = k === 0 ? "Kimstughna" : k === 57 ? "Shakuni" : k === 58 ? "Chatushpada" : k === 59 ? "Naga" : KARANAS_MOVABLE[(k - 1) % 7];
  return { tithi, tn, paksha: tn <= 15 ? "Shukla" : "Krishna", yoga: YOGAS[Math.floor(mod360(ms + ss) / (360 / 27))], karana,
    nakshatra: NAKSHATRAS[Math.floor(ms / (360 / 27))], moonRashi: RASHI[Math.floor(ms / 30)][1], sunRashi: RASHI[Math.floor(ss / 30)][1] };
}
function sunTimesIST(y, m, d, lat, lng) { // minutes after local (IST) midnight; NOAA algorithm, ~1-2 min accuracy
  const rad = Math.PI / 180, jd = Date.UTC(y, m - 1, d, 6, 30) / 86400000 + 2440587.5, T = (jd - 2451545.0) / 36525;
  const L0 = mod360(280.46646 + T * (36000.76983 + T * 0.0003032)), M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * rad) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * rad) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * rad) * 0.000289;
  const om = 125.04 - 1934.136 * T, app = L0 + C - 0.00569 - 0.00478 * Math.sin(om * rad);
  const ob = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(om * rad);
  const decl = Math.asin(Math.sin(ob * rad) * Math.sin(app * rad)), vy = Math.tan(ob * rad / 2) ** 2;
  const eqT = 4 * (vy * Math.sin(2 * L0 * rad) - 2 * e * Math.sin(M * rad) + 4 * e * vy * Math.sin(M * rad) * Math.cos(2 * L0 * rad) - 0.5 * vy * vy * Math.sin(4 * L0 * rad) - 1.25 * e * e * Math.sin(2 * M * rad)) / rad;
  const ha = Math.acos(Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl)) / rad;
  const noon = 720 - 4 * lng - eqT;
  return { rise: noon - 4 * ha + 330, set: noon + 4 * ha + 330 };
}
function istNowParts() { const t = new Date(Date.now() + 5.5 * 3600e3); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay() }; }
function fmtMin(x) { let t = Math.round(x), h = Math.floor(t / 60) % 24, mm = t % 60; return `${h % 12 || 12}:${String(mm).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; }
function horoCity() {
  if (!horoState.city) {
    const c = String(myself()?.details?.city || "").trim().toLowerCase();
    horoState.city = (HORO_CITIES.find(x => c && x[0].toLowerCase() === c) || HORO_CITIES[0])[0];
  }
  return HORO_CITIES.find(x => x[0] === horoState.city) || HORO_CITIES[0];
}
function setHoroCity(name) { horoState.city = name; const el = document.getElementById("horoPlaceCards"); if (el) el.innerHTML = horoPlaceCardsHTML(); }
function horoPlaceCardsHTML() {
  const [name, lat, lng] = horoCity(), t = istNowParts(), st = sunTimesIST(t.y, t.m, t.d, lat, lng);
  const pj = panchangAt(Date.UTC(t.y, t.m - 1, t.d) / 86400000 + 2440587.5 + (st.rise - 330) / 1440);
  const seg = (st.set - st.rise) / 8, rs = st.rise + (RAHU_SEGMENT[t.wd] - 1) * seg;
  const row = (a, b) => `<div class="row"><span class="muted">${a}</span><span>${esc(b)}</span></div>`;
  return `<div class="card"><h3>🪔 Aaj ka Panchang</h3>
      ${row("Din", WEEKDAYS[t.wd])}${row("Tithi", `${pj.paksha} ${pj.tithi}`)}${row("Nakshatra", pj.nakshatra)}${row("Yoga", pj.yoga)}${row("Karana", pj.karana)}${row("Chandra rashi", pj.moonRashi)}${row("Surya rashi (nirayana)", pj.sunRashi)}
      <div class="muted" style="font-size:11.5px;margin-top:8px">Sooryoday ke samay ka panchang · ${esc(name)} · tithi/nakshatra din mein badalte hain.</div></div>
    <div class="card"><h3>🌅 Rahu Kaal aur Sun timing</h3>
      ${row("Sunrise", fmtMin(st.rise))}${row("Sunset", fmtMin(st.set))}${row("Rahu Kaal", `${fmtMin(rs)} – ${fmtMin(rs + seg)}`)}
      <div class="muted" style="font-size:11.5px;margin-top:8px">Rahu Kaal mein naya shubh kaam shuru karne se parhez kiya jata hai (parampara). Approx. ±2 min.</div></div>`;
}
/* ---- Tarot ---- */
const TAROT_MAJOR = [["The Fool","naya shuruaat, bharosa, risk lena"],["The Magician","ichchashakti aur kaushal"],["The High Priestess","intuition, gehri samajh"],["The Empress","samriddhi, palan-poshan"],["The Emperor","anushasan, neturitv"],["The Hierophant","parampara, guru ki seekh"],["The Lovers","rishte aur sahi chunav"],["The Chariot","jeet, drudh sankalp"],["Strength","dhairya, aatmavishwas"],["The Hermit","ekant aur aatm-chintan"],["Wheel of Fortune","badalta samay, kismat"],["Justice","nyay, sachchai"],["The Hanged Man","nazariya badalna, ruk kar sochna"],["Death","ek daur ka ant, parivartan"],["Temperance","santulan, sabr"],["The Devil","bandhan, lalach"],["The Tower","achanak badlav"],["The Star","asha, shanti"],["The Moon","bhram, andeshe"],["The Sun","khushi, safalta"],["Judgement","jaagruti, naya nirnay"],["The World","poorti, safal samapti"]];
const TAROT_RANKS = [["Ace","naya mauka"],["Two","faisla aur santulan"],["Three","vistar aur sahyog"],["Four","sthirta, thehrav"],["Five","takraav, chunauti"],["Six","sudhar, aage badhna"],["Seven","parakh aur dhairya"],["Eight","mehnat aur gati"],["Nine","manzil ke kareeb"],["Ten","poornata ya bojh"],["Page","seekhna, sandesh"],["Knight","josh aur gati"],["Queen","samajh aur dekhbhal"],["King","niyantran, paripakvata"]];
const TAROT_SUITS = [["Wands","🔥","kaam aur jazbe"],["Cups","💧","bhavnaon aur rishton"],["Swords","🌬️","vichar aur nirnay"],["Pentacles","🪙","paise aur kaam"]];
function tarotCard(i) { // 0..77
  if (i < 22) return { name: TAROT_MAJOR[i][0], icon: "🃏", text: TAROT_MAJOR[i][1][0].toUpperCase() + TAROT_MAJOR[i][1].slice(1) };
  const j = i - 22, suit = TAROT_SUITS[Math.floor(j / 14)], rank = TAROT_RANKS[j % 14];
  return { name: `${rank[0]} of ${suit[0]}`, icon: suit[1], text: `${rank[1][0].toUpperCase() + rank[1].slice(1)} — ${suit[2]} ke kshetra mein` };
}
function tarotDailyIndex() { const t = istNowParts(); let h = 0; for (const ch of `${t.y}-${t.m}-${t.d}|${myself()?.id || ""}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % 78; }
function tarotCardHTML() {
  const i = horoState.tarot ?? tarotDailyIndex(), c = tarotCard(i);
  return `<div class="card" id="tarotCard"><h3>🃏 Tarot — ${horoState.tarot == null ? "aaj ka card" : "aapka naya card"}</h3>
    <div style="font-size:42px;line-height:1">${c.icon}</div><div style="font-weight:700;margin:6px 0 2px">${esc(c.name)}</div><p style="margin:0 0 10px">${esc(c.text)}.</p>
    <button type="button" class="secondary" onclick="tarotDraw()">🔄 Ek aur card</button>
    <div class="muted" style="font-size:11.5px;margin-top:8px">Sirf manoranjan ke liye.</div></div>`;
}
function tarotDraw() { horoState.tarot = Math.floor(Math.random() * 78); const el = document.getElementById("tarotCard"); if (el) el.outerHTML = tarotCardHTML(); }
/* ---- Family rashi ---- */
function familyRashiHTML() {
  const rows = [], missing = [];
  state.people.forEach(p => { const r = rashiFromBirth(normalizeDate(p.dob) || p.dob, p.details?.birth_time); (r ? rows : missing).push({ p, r }); });
  const list = rows.map(({ p, r }) => `<div class="row"><span>${esc(p.name)}${p.me ? " (aap)" : ""}</span><span>${horoSymbol(r.sign)} ${r.hindi} · ${r.nakshatra}</span></div>`).join("");
  return `<div class="card"><h3>👨‍👩‍👧 Family ki Rashi</h3>${list || `<p class="muted">Abhi kisi ki DOB aur Birth time nahi bhari.</p>`}
    ${missing.length ? `<div class="muted" style="font-size:12.5px;margin-top:8px">${missing.length} logon ki DOB ya Birth time baaki hai.</div>` : ""}</div>`;
}
function horoscopePage() {
  const cityOpts = HORO_CITIES.map(c => `<option ${c[0] === horoCity()[0] ? "selected" : ""}>${c[0]}</option>`).join("");
  return `<div class="page-head"><h2>🔮 Horoscope</h2><p class="muted">Rashi, panchang, rahu kaal aur tarot.</p></div>
    ${horoCardHTML()}
    <div class="card"><div class="field" style="margin:0"><label>Shehar (panchang aur sunrise ke liye)</label><select onchange="setHoroCity(this.value)">${cityOpts}</select></div></div>
    <div id="horoPlaceCards">${horoPlaceCardsHTML()}</div>
    ${tarotCardHTML()}
    ${familyRashiHTML()}
    ${astroKundliCardHTML()}
    ${astroLinkCardHTML()}`;
}
/* ---------------- Calendar tab ---------------- */
const calState = { y: 0, m: 0, d: 0, mode: "all" };
let calApi;
const calGoogle = {};   // year -> "loading" | "ok" | "error"
function calLoadHolidays(year) {
  const key = import.meta.env.VITE_GOOGLE_CALENDAR_API_KEY;
  if (!key || calGoogle[year]) return;
  calGoogle[year] = "loading";
  fetchGoogleHolidays(year, key)
    .then(map => { calApi.addHolidays(map); calGoogle[year] = "ok"; })
    .catch(e => { console.warn("Google holidays:", e.message); calGoogle[year] = "error"; })
    .finally(() => { if (location.hash === "#calendar") render(); });
}
const CAL_HI_TITHI = ["एकम्","द्वितीया","तृतीया","चतुर्थी","पंचमी","षष्ठी","सप्तमी","अष्टमी","नवमी","दशमी","एकादशी","द्वादशी","त्रयोदशी","चतुर्दशी"];
const CAL_HI_MONTH = { Chaitra:"चैत्र", Vaishakh:"वैशाख", Jyeshtha:"ज्येष्ठ", Ashadh:"आषाढ़", Shravan:"श्रावण", Bhadrapad:"भाद्रपद", Ashwin:"आश्विन", Kartik:"कार्तिक", Margashirsha:"मार्गशीर्ष", Paush:"पौष", Magh:"माघ", Phalgun:"फाल्गुन" };
const CAL_MONTHS_HI = ["जनवरी","फ़रवरी","मार्च","अप्रैल","मई","जून","जुलाई","अगस्त","सितंबर","अक्तूबर","नवंबर","दिसंबर"];
const CAL_DAYS = [["रवि","SUN"],["सोम","MON"],["मंगल","TUE"],["बुध","WED"],["गुरु","THU"],["शुक्र","FRI"],["शनि","SAT"]];
const calTithi = n => n === 15 ? "पूर्णिमा" : n === 30 ? "अमावस्या" : CAL_HI_TITHI[(n - 1) % 15];
const calVrat = n => ({ 11:"एकादशी", 26:"एकादशी", 13:"प्रदोष व्रत", 28:"प्रदोष व्रत", 15:"पूर्णिमा", 30:"अमावस्या", 19:"संकष्टी चतुर्थी" })[n];
const calHiMonth = m => (m.startsWith("Adhik ") ? "अधिक " : "") + CAL_HI_MONTH[m.replace("Adhik ", "")];
function calYearHTML(y, lat, lng) {
  const t = istNowParts();
  return `<div class="cal-year"><h3>${y}</h3><div class="cal-months">${Array.from({ length: 12 }, (_, k) => {
    const m = k + 1, first = new Date(Date.UTC(y, k, 1)).getUTCDay(), n = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const name = new Date(Date.UTC(y, k, 1)).toLocaleString("en-IN", { month: "long", timeZone: "UTC" });
    const days = Array.from({ length: n }, (_, i) => {
      const iso = `${String(m).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`;
      const red = (first + i) % 7 === 0 || ["01-26", "08-15", "10-02"].includes(iso);
      return `<span class="${red ? "off" : ""}${t.y === y && t.m === m && t.d === i + 1 ? " today" : ""}">${i + 1}</span>`;
    }).join("");
    return `<button type="button" onclick="calOpenMonth(${m})"><b>${name}</b><div>${["S","M","T","W","T","F","S"].map(w => `<em>${w}</em>`).join("")}${"<span></span>".repeat(first)}${days}</div></button>`;
  }).join("")}</div></div>`;
}
function calendarPage() {
  calApi ||= createCalendar({ panchangAt, sunTimes: sunTimesIST, moon: moonSiderealLongitude, sun: sunSiderealLongitude });
  if (!calState.y) { const t = istNowParts(); Object.assign(calState, { y: t.y, m: t.m, d: t.d }); }
  const { y, m, d, mode } = calState, [city, lat, lng] = horoCity(), t = istNowParts();
  calLoadHolidays(y);
  const panch = mode === "all" || mode === "panchang", showH = mode !== "panchang";
  const title = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  const tab = (id, label) => `<button type="button" class="${mode === id ? "primary" : "secondary"}" aria-pressed="${mode === id}" onclick="calMode('${id}')">${label}</button>`;
  const head = `<div class="page-head"><h2>📅 Calendar</h2><p class="muted">Panchang, tyohaar aur chhuttiyan · ${esc(city)}</p></div>
    <div class="cal-tabs">${tab("all", "Sab")}${tab("panchang", "Panchang")}${tab("holiday", "Holiday")}${tab("year", "Saal")}</div>`;
  const nav = (step, label) => `<div class="cal-banner"><button type="button" aria-label="Pichhla" onclick="calMove(${-step})">‹</button><h3>${label}</h3><button type="button" aria-label="Agla" onclick="calMove(${step})">›</button></div>`;
  if (mode === "year") return head + `<div class="cal-sheet plain">${nav(12, "Poora saal")}${calYearHTML(y, lat, lng)}</div>`;
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let cells = "", list = "";
  for (let i = 1; i <= count; i++) {
    const x = calApi.day(y, m, i, lat, lng), slot = first + i - 1, vrat = panch ? calVrat(x.tn) : "";
    const names = [...(showH ? x.holidays : []), ...x.fest];
    const all = [...new Set([...names, ...(vrat ? [vrat] : [])])];
    const red = slot % 7 === 0 || (showH && x.holidays.length);
    /* weekdays are rows, weeks are columns; a sixth week wraps into the first column, as on a printed calendar */
    cells += `<button type="button" class="cal-day${i === d ? " sel" : ""}${red ? " off" : ""}${t.y === y && t.m === m && t.d === i ? " today" : ""}" style="grid-row:${slot % 7 + 1};grid-column:${Math.floor(slot / 7) % 5 + 2}" aria-pressed="${i === d}" aria-label="${i} ${esc(all.join(", "))}" onclick="calPick(${i})">
      ${panch ? `<small class="top">${calHiMonth(x.month)} ${x.paksha === "Shukla" ? "शुक्ल" : "कृष्ण"} ${x.tn === 30 ? 30 : (x.tn - 1) % 15 + 1}</small>` : ""}<b>${i}</b><small>${esc(all[0] || (panch ? calTithi(x.tn) : ""))}</small></button>`;
    if (all.length) list += `<li${names.length ? ' class="fest"' : ""}><b>${i}.</b> ${esc(all.join(", "))}</li>`;
  }
  const labels = CAL_DAYS.map(([hi, en], k) => `<div class="cal-wd w${k}" style="grid-row:${k + 1};grid-column:1">${panch ? `<span>${hi}</span>` : ""}<em>${en}</em></div>`).join("");
  const x = calApi.day(y, m, d, lat, lng), row = (a, b) => `<div class="row"><span class="muted">${a}</span><span>${esc(b)}</span></div>`;
  const vs = y + (m < 4 || (m === 4 && (x.month === "Phalgun" || (x.month === "Chaitra" && x.paksha === "Krishna"))) ? 56 : 57);
  const banner = panch ? `<div class="cal-samvat"><span>विक्रम सम्वत् ${vs}</span><span>शक सम्वत् ${vs - 135}</span></div>${nav(1, `${CAL_MONTHS_HI[m - 1]} ${y}`)}` : nav(1, title);
  return head + `<div class="cal-sheet ${panch ? "panch" : "plain"}">${banner}<div class="cal-grid">${labels}${cells}</div>
      <div class="cal-list"><h4>${panch ? "व्रत और त्यौहार" : "Holidays aur tyohaar"}</h4><ul>${list || "<li>Is mahine kuch nahi hai.</li>"}</ul></div></div>
    <div class="card"><h3>${d} ${title}</h3>${[...(showH ? x.holidays : []), ...x.fest].map(n => `<p><b>${esc(n)}</b></p>`).join("")}
      ${panch ? row("Hindu mahina", x.month) + row("Tithi", `${x.paksha} ${x.tithi}`) + row("Nakshatra", x.nakshatra) + row("Yoga", x.yoga) + row("Karana", x.karana) + row("Sunrise / Sunset", `${fmtMin(x.st.rise)} / ${fmtMin(x.st.set)}`) : ""}</div>
    ${showH ? `<div class="muted" style="font-size:11.5px">${calGoogle[y] === "ok" ? "Chhuttiyan: Google Calendar (Holidays in India)" : calGoogle[y] === "loading" ? "Google se chhuttiyan aa rahi hain…" : "Chhuttiyan app ki local list se"}</div>` : ""}`;
}
function calOpenMonth(m) { Object.assign(calState, { m, d: 1, mode: "holiday" }); render(); }
function calPick(d) { calState.d = d; render(); }
function calMode(mode) { calState.mode = mode; render(); }
function calMove(step) { const t = new Date(Date.UTC(calState.y, calState.m - 1 + step, 1)); Object.assign(calState, { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: 1 }); render(); }
Object.assign(window, { calPick, calMode, calMove, calOpenMonth });

function openHoroscope() {
  if (/^https:\/\//i.test(HOROSCOPE_URL)) window.open(HOROSCOPE_URL, "_blank", "noopener");
  else go("horoscope");
}
/* Full kundli / dasha / matching reports: opens AstroSage's free reports page in a new tab (nothing is sent from this app). */
const ASTROSAGE_FREE_URL = "https://www.astrosage.com/free/";
function openAstroSage() { window.open(ASTROSAGE_FREE_URL, "_blank", "noopener"); }
/* ---- Kundli card: Mangal Dosh, Sade Sati, Vimshottari Dasha (own profile; needs DOB + birth time, Lagna also needs birth place) ----
   Maths lives in ./astro.js (+ the astronomy-engine library, both loaded only when this page is opened). */
let astroHits = [];
function astroGeoKey() { return "ft_birth_geo_" + (myself()?.id || ""); }
function astroGeoLoad() {
  try { const j = JSON.parse(localStorage.getItem(astroGeoKey()) || "null"); if (j && isFinite(j.lat) && isFinite(j.lng)) return j; } catch (e) { /* storage unavailable */ }
  const m = myself(), txt = String(m?.birthPlace || m?.details?.city || "").toLowerCase();
  const c = txt && HORO_CITIES.find(x => txt.includes(x[0].toLowerCase()));
  return c ? { name: c[0], lat: c[1], lng: c[2], guess: true } : null;
}
function astroGeoSave(g) { try { if (g) localStorage.setItem(astroGeoKey(), JSON.stringify(g)); else localStorage.removeItem(astroGeoKey()); } catch (e) { /* ignore */ } }
async function astroGeoSearch() {
  const q = (document.getElementById("astroPlaceName")?.value || "").trim();
  const box = document.getElementById("astroPlaceResults"); if (!box) return;
  if (q.length < 3) { toast("Shehar ka naam likho (kam se kam 3 akshar)"); return; }
  box.innerHTML = '<p class="muted">Dhundh rahe hain…</p>';
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`, { headers: { "Accept-Language": "en" } });
    astroHits = await r.json();
  } catch (e) { box.innerHTML = '<p class="muted">Search nahi ho paya. Internet check karke dobara try karo.</p>'; return; }
  box.innerHTML = astroHits.length
    ? astroHits.map((h, i) => `<button type="button" class="secondary" style="display:block;width:100%;text-align:left;margin:4px 0;font-size:13px" onclick="astroGeoPick(${i})">📍 ${esc(h.display_name)}</button>`).join("")
    : '<p class="muted">Kuchh nahi mila. Thoda alag likh ke try karo.</p>';
}
function astroGeoPick(i) {
  const h = astroHits[i]; if (!h) return;
  astroGeoSave({ name: h.display_name.split(", ").slice(0, 2).join(", "), lat: +h.lat, lng: +h.lon });
  loadAstroKundli();
}
function astroGeoClear() { astroGeoSave(null); loadAstroKundli(); }
function astroKundliCardHTML() {
  return `<div class="card" id="astroKundli"><h3>🪐 Mangal Dosh · Sade Sati · Dasha</h3><div id="astroBody" class="muted">Calculate ho raha hai…</div></div>`;
}
async function loadAstroKundli() {
  const el = document.getElementById("astroBody"); if (!el) return;
  const m = myself();
  if (!m || !rashiFromBirth(normalizeDate(m.dob) || m.dob, m.details?.birth_time)) {
    el.innerHTML = "Apni <b>janm tareekh</b> aur <b>janm ka samay</b> My Profile mein bharein, tab yahan Mangal Dosh, Sade Sati aur Dasha dikhengi."; return;
  }
  let A, X;
  try { [A, X] = await Promise.all([import("astronomy-engine"), import("./astro.js")]); }
  catch (e) { el.innerHTML = 'Load nahi ho paya. <button type="button" class="ghost" onclick="loadAstroKundli()">Retry</button>'; return; }
  const jd = X.birthJd(normalizeDate(m.dob) || m.dob, m.details?.birth_time);
  if (jd == null) { el.innerHTML = "Ye tareekh calculation ki seema (1800-2100) se bahar hai."; return; }
  const geo = astroGeoLoad(), nowJd = X.jdFromDate(new Date());
  let k;
  try { k = X.kundliSummary(A, moonSiderealLongitude, jd, geo, nowJd); }
  catch (e) { el.innerHTML = "Calculation mein dikkat aayi. Thodi der baad try karo."; return; }
  const R = i => RASHI[i][1], fd = j => X.dateFromJd(j).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  const row = (a, b) => `<div class="row"><span class="muted">${a}</span><span style="text-align:right">${b}</span></div>`;
  const sub = t => `<div class="muted" style="font-size:12.5px;margin:2px 0 10px">${t}</div>`;

  // ---- Mangal Dosh
  const md = k.mangal; let mdHead, mdNote = `Mangal ${R(md.marsSign)} rashi mein · Chandra se ${md.hMoon}wen ghar`;
  if (md.hLagna != null) mdNote += ` · Lagna (${R(X.signOf(k.lagna))}) se ${md.hLagna}wen ghar`;
  if (md.present) mdHead = "⚠️ Mangal Dosh hai (parampara ke niyam se)";
  else if (md.hLagna == null) mdHead = "✅ Chandra se Mangal Dosh nahi · Lagna se dekhne ke liye janm sthan chunein";
  else mdHead = "✅ Mangal Dosh nahi dikhta";
  if (md.present && md.strongSign) mdNote += ". Mangal apni/uchch rashi mein hai, jise parampara mein dosh ka parihar (kam prabhav) mana jata hai";

  // ---- Sade Sati
  const st = k.saturn, PH = { 1: "Pehla charan", 2: "Doosra charan (sabse bhaari mana jata hai)", 3: "Teesra charan" };
  let ssHead, ssNote = `Shani abhi ${R(k.saturnNowSign)} rashi mein`;
  if (st.kind === "sadesati") ssHead = `🪐 Sade Sati chal rahi hai: ${PH[st.phase]}`;
  else if (st.kind === "dhaiya") ssHead = `🪐 Dhaiya chal rahi hai (Shani Chandra se ${st.house}wen ghar mein)`;
  else ssHead = "✅ Abhi Sade Sati ya Dhaiya nahi";
  if (k.sade.current) ssNote += ` · Ye daur: ${k.sade.current.startJd ? fd(k.sade.current.startJd) : "pehle se"} se ${k.sade.current.endJd ? fd(k.sade.current.endJd) : "aage tak"} (Shani ke vakri hone se beech mein thodi der bahar bhi aata hai)`;
  else if (k.sade.next) ssNote += ` · Agli Sade Sati: ${fd(k.sade.next.startJd)} se ${fd(k.sade.next.endJd)}`;

  // ---- Dasha
  const cd = X.currentDasha(k.dasha, nowJd);
  const dashaHead = cd.md ? `Mahadasha: <b>${cd.md.lord}</b> (${fd(cd.md.startJd)} – ${fd(cd.md.endJd)})` : "Dasha nikaalne mein dikkat";
  const dashaNote = cd.ad ? `Antardasha: <b>${cd.ad.lord}</b> (${fd(cd.ad.startJd)} – ${fd(cd.ad.endJd)})` : "";
  const bal = k.dasha.balanceYears, balY = Math.floor(bal), balM = Math.round((bal - balY) * 12);
  const allDasha = k.dasha.list.map(d => `<div class="row"><span>${d.lord}</span><span class="muted">${X.dateFromJd(d.startJd).getFullYear()} – ${X.dateFromJd(d.endJd).getFullYear()}</span></div>`).join("");

  // ---- Birth place (needed for Lagna only)
  const place = geo
    ? `Janm sthan: <b>${esc(geo.name)}</b>${geo.guess ? " (profile se anuman)" : ""} · <a href="#" onclick="astroGeoClear();return false">badlein</a>`
    : "Lagna aur Lagna-se Mangal Dosh ke liye janm sthan chunein:";
  const placeForm = `<div style="display:flex;gap:6px;margin-top:6px"><input id="astroPlaceName" placeholder="Janm ka shehar (jaise Jaipur)" value="${esc(geo ? "" : (m.birthPlace || m.details?.city || ""))}" style="flex:1;min-width:0"><button type="button" class="secondary" onclick="astroGeoSearch()">Dhundho</button></div><div id="astroPlaceResults"></div>
    <div class="muted" style="font-size:11.5px;margin-top:4px">Shehar ka naam OpenStreetMap se dhundha jaata hai. Chuna hua sthan sirf is device par yaad rehta hai.</div>`;

  el.className = ""; el.style.color = "";
  el.innerHTML = `
    ${row("Chandra rashi", `${R(k.moonSign)} · ${NAKSHATRAS[Math.floor(k.moon / (360 / 27))]}`)}
    ${k.lagna != null ? row("Lagna", R(X.signOf(k.lagna))) : ""}
    <div style="font-weight:600;margin-top:12px">Mangal Dosh</div><div>${mdHead}</div>${sub(mdNote)}
    <div style="font-weight:600">Shani: Sade Sati / Dhaiya</div><div>${ssHead}</div>${sub(ssNote)}
    <div style="font-weight:600">Vimshottari Dasha</div><div>${dashaHead}</div>${sub(dashaNote + `${dashaNote ? " · " : ""}Janm par ${k.dasha.firstLord} dasha ka ${balY} saal ${balM} mahine bacha tha`)}
    <details style="margin:0 0 10px"><summary class="muted" style="cursor:pointer;font-size:13px">Saari Mahadasha dekhein</summary>${allDasha}</details>
    <div style="font-size:13px">${place}</div>${geo && !geo.guess ? "" : placeForm}
    <div class="muted" style="font-size:11.5px;margin-top:10px">Nirayana (Lahiri), samay IST maana gaya, tareekhein ±1-2 din. Ye parampara ke niyam hain aur alag-alag jyotishi alag maante hain, kisi bade faisle (shaadi, sehat, paisa) ka aadhar na banayein. Sirf jaankari ke liye.</div>`;
}
function astroLinkCardHTML() {
  return `<div class="card"><h3>📜 Poori Kundli & Reports</h3>
    <p class="muted" style="margin-top:0">Kundli, Kundli Matching, Dasha, Mangal Dosh aur Sade Sati ki free reports AstroSage par dekhein. Apni janm tareekh, samay aur shehar wahan bharni hogi.</p>
    <button type="button" class="primary" onclick="openAstroSage()">AstroSage par kundli dekhein ↗</button>
    <div class="muted" style="font-size:11.5px;margin-top:10px">Ye ek bahari website hai (AstroSage). Entertainment only.</div></div>`;
}
function horoMiniHTML() {
  const m = myself(), r = m ? rashiFromBirth(normalizeDate(m.dob) || m.dob, m.details?.birth_time) : null;
  return `<div class="card"><h3 style="display:flex;align-items:center;gap:8px"><img src="/assets/horoscope-icon.png" alt="" width="26" height="26" style="border-radius:6px;object-fit:contain"> Horoscope</h3>
    <p class="muted" style="margin-top:0">${r ? `${horoSymbol(r.sign)} Aapki rashi: <b>${r.hindi} (${r.sign[0].toUpperCase() + r.sign.slice(1)})</b> · ${r.nakshatra}` : "Rashi dekhne ke liye profile mein DOB aur Birth time bharein."}</p>
    <button type="button" class="primary" onclick="openHoroscope()">Poora horoscope dekhein →</button></div>`;
}

/* ---------------- Daily quote image (dashboard) ----------------
   One quote a day, drawn as a picture. The pick depends on the signed-in person + the date, so every admin / member sees a different one,
   and it changes by itself every day. To add your own lines, just add them to DAILY_QUOTES. */
const DAILY_QUOTES = [
  "Parivaar wo jagah hai jahan har kahani ki shuruaat aur har dil ka sukoon milta hai.",
  "Jadein jitni gehri hongi, ped utna hi unchaa uthega.",
  "Rishte nibhane ke liye waqt nikalna padta hai, bahane nahi.",
  "Ghar deewaron se nahi, apno ki hansi se banta hai.",
  "Bade-buzurgon ka saath ho to har musibat chhoti lagti hai.",
  "Family: where life begins and love never ends.",
  "Jo parivaar saath baithkar khaata hai, wo saath mein hi muskurata hai.",
  "Apno ke liye nikala gaya ek pal, poori zindagi ki yaad ban jaata hai.",
  "Ek chhota sa phone call, kisi ka poora din roshan kar sakta hai.",
  "Rishton ki khoobsurti unme hai jo bina kahe samajh liye jaate hain.",
  "Roots give us strength; branches give us reach.",
  "Dadi-Nani ki kahaniyan, sabse keemti virasat hain.",
  "Jahan pyaar hai, wahan ghar hai.",
  "Parivaar ka matlab: har haal me, har kisi ke saath.",
  "Khoon ke rishte ho ya dil ke, nibhane se hi gehre hote hain.",
  "Aaj kisi apne ko yaad karo, unhe bahut accha lagega.",
  "A family tree is a story that keeps growing.",
  "Maa ki duaon me wo taqat hai jo taqdeer badal deti hai.",
  "Pita ka saath wo chhaaon hai jo dhoop me bhi thandak deti hai.",
  "Bhai-behen: bachpan ke sabse pyaare saathi.",
  "Jo apni jadon ko yaad rakhta hai, wo kabhi bhatakta nahi.",
  "Choti-choti khushiyan milke bante hain bade tyohaar.",
  "Rishte paison se nahi, bharose se chalte hain.",
  "Ek-dusre ka haath thaame rakho, raaste khud aasaan ho jaate hain.",
  "Purane photos dekhna, apno ko dobara jeena hai.",
  "Our ancestors planted the seeds; we grow in their shade.",
  "Kabhi kisi apne se naraaz ho to pehle baat kar lo, ho sakta hai wo intezaar kar raha ho.",
  "Parivaar ke saath bitaya hua har din ek tyohaar hai.",
  "Dua, pyaar aur saath, isse badi koi daulat nahi.",
  "Har pidhi ek nayi kahani likhti hai, par jadein wahi rehti hain.",
  "Jahan buzurgon ka samman hai, wahan barkat hai.",
  "Love makes a house a home.",
  "Sabse sundar tasveer wo hai jisme saara parivaar saath ho.",
  "Rishton me meethaas ghulne me waqt lagta hai, par rang gehra chadhta hai.",
  "Apno ki kami tab samajh aati hai jab wo paas nahi hote, isliye abhi mil lo.",
  "Ek parivaar, anginat yaadein.",
  "Sabr, samman aur sneh: parivaar ki teen neev.",
  "Jin gharon me hansi goonjti hai, wahan bhagwan khud baste hain.",
  "Be the reason your family smiles today.",
  "Chhote ko pyaar, bade ko samman, yehi hai sanskaar.",
  "Aaj ka din apno ke naam, ek message to banta hai.",
  /* ---- general suvichar (any topic) ---- */
  "Mehnat itni khamoshi se karo ki safalta shor macha de.",
  "Girna haar nahi hai, girkar na uthna haar hai.",
  "Jo waqt ki keemat samajhta hai, waqt use keemti bana deta hai.",
  "Chhote kadam bhi roz chalo to manzil door nahi rehti.",
  "Sabr ka phal der se milta hai, par meetha hota hai.",
  "Sochne se kuch nahi hota, shuruaat karne se sab kuch hota hai.",
  "Jo aaj ka kaam kal par taalta hai, wo apna kal kho deta hai.",
  "Imaandari sabse badi daulat hai, jo kabhi kam nahi hoti.",
  "Muskurahat sabse sasti dawa hai, aur sabse asardaar bhi.",
  "Achhe vichar man ka bagicha hain, roz paani do to phool khilte hain.",
  "Gussa ek pal ka hota hai, par pachtava umar bhar ka.",
  "Seekhne ki koi umar nahi hoti, bas man me lagan honi chahiye.",
  "Jo dusron ki madad karta hai, uski madad khud upar wala karta hai.",
  "Haar ke baad bhi jo muskura de, jeet usi ki hoti hai.",
  "Kal kisne dekha hai, aaj ko poori tarah jee lo.",
  "Meethi zubaan se kathin se kathin kaam bhi aasaan ho jaata hai.",
  "Sapne wo nahi jo neend me aaye, sapne wo hain jo neend uda de.",
  "Insaan ki pehchaan uske kapdon se nahi, uske vyavhaar se hoti hai.",
  "Jo mushkilon se ghabrata nahi, mushkilein uske aage jhuk jaati hain.",
  "Dhairya rakho, har andhere ke baad savera zaroor aata hai.",
  "Jitna jhukna seekhoge, utna hi unchaa uthoge.",
  "Achhi sehat sabse bada dhan hai, usse mat kho.",
  "Dusron me kami dhoondhne se pehle apne andar jhaank lo.",
  "Kaam chhota ya bada nahi hota, soch chhoti ya badi hoti hai.",
  "Jo mila usme khush raho, jo nahi mila uski koshish karte raho.",
  "Sachchai ka raasta kathin zaroor hai, par manzil sukoon wali hai.",
  "Vidya wo dhan hai jo baantne se badhta hai.",
  "Waqt, kisi ka intezaar nahi karta, isliye har pal ka sadupyog karo.",
  "Naakaami wo seedhi hai jo safalta tak le jaati hai.",
  "Shaant man ke paas har sawaal ka jawab hota hai.",
  "Aaj ka din dobara nahi aayega, ise yaadgaar bana lo.",
  "Jo khud par bharosa rakhta hai, use kisi sahare ki zaroorat nahi.",
  "Kisi ki burai karne me jo waqt lagta hai, usme apni achhai badha lo.",
  "Seedhe raaste thode lambe lagte hain, par kabhi bhatakate nahi.",
  "Dhoop me tapne wala hi chhaaon ki keemat jaanta hai.",
  "Badlaav se mat daro, wahi tarakki ka doosra naam hai.",
  "Subah ki pehli kiran ki tarah har din naye iraade ke saath shuru karo.",
  "Dene wala hamesha lene wale se amir hota hai.",
  "Jo gir kar uthna jaanta hai, use duniya salaam karti hai.",
  "Ek achha vichar poore din ko badal sakta hai.",
  "Himmat wo nahi ki dar na lage, himmat wo hai ki dar ke saath bhi aage badho.",
  "Kitaabein wo dost hain jo kabhi saath nahi chhodte.",
  "Roz thoda sa behtar bano, saal bhar me bada badlaav dikhega.",
  "Dusron ko maaf karna, khud ko aazad karna hai.",
  "Jaisi soch hogi, waisi hi zindagi banegi.",
  "Dhairya aur lagan se pahaad bhi raasta de dete hain.",
  "Kal ki chinta me aaj ki khushi mat gawao.",
  "Jo kaam dil se karte ho, usme thakaan nahi hoti.",
  "Prakriti se pyaar karo, wo tumhe kabhi khaali haath nahi lautayegi.",
  "Sach bolne wale ko kuch yaad nahi rakhna padta.",
  "Roshni ki khoj me nikle ho to pehle ek diya khud jala lo.",
  "Jeet ka maza tabhi hai jab usme mehnat ki khushboo ho.",
  "Shukriya kehna seekho, zindagi aur haseen lagegi.",
  "Jo dusron ke liye jeeta hai, wo kabhi akela nahi hota.",
  "Har subah ek nayi kitaab ka pehla panna hai, use sundar likho.",
  "Be kind; everyone you meet is fighting a battle you know nothing about.",
  "Small steps every day lead to big changes over time.",
  "Today is a gift, that is why it is called the present.",
  "A calm mind is the best answer to a noisy world.",
  "Do what you can, with what you have, where you are.",
  "Courage is not the absence of fear, it is moving ahead in spite of it."
];
const DQ_THEMES = [["#4a2c6e", "#b07d1e"], ["#14532d", "#d4a017"], ["#7c2d12", "#f59e0b"], ["#1e3a5f", "#e0a526"], ["#831843", "#f4b942"], ["#134e4a", "#e6c97a"]];
let dqShift = 0, dqUrl = "";
function dqHash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function dqPick() {
  const d = new Date(), day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  const who = currentUser?.id || state.account?.email || state.account?.name || "guest";
  const h = dqHash(who + "|" + day);
  return { quote: DAILY_QUOTES[(h + dqShift) % DAILY_QUOTES.length], theme: DQ_THEMES[(h + dqShift * 7) % DQ_THEMES.length], day: d };
}
function dqWrap(ctx, text, maxW) {
  const words = text.split(" "), lines = []; let line = "";
  words.forEach(w => { const t = line ? line + " " + w : w; if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; });
  if (line) lines.push(line); return lines;
}
async function dqDraw() {
  const { quote, theme, day } = dqPick(), W = 1080, H = 1080, c = document.createElement("canvas"); c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  try { await document.fonts.ready; } catch (e) {}
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, theme[0]); g.addColorStop(1, "#0f0a1a"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = .08; ctx.fillStyle = theme[1]; ctx.beginPath(); ctx.arc(W - 120, 140, 330, 0, 7); ctx.fill(); ctx.beginPath(); ctx.arc(80, H - 60, 260, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
  ctx.strokeStyle = theme[1]; ctx.lineWidth = 4; ctx.globalAlpha = .7; ctx.strokeRect(44, 44, W - 88, H - 88); ctx.globalAlpha = 1;
  ctx.fillStyle = theme[1]; ctx.font = "700 220px Georgia, serif"; ctx.textAlign = "left"; ctx.fillText("\u201C", 90, 290);
  ctx.fillStyle = "#fff"; ctx.textAlign = "center";
  let size = 64, lines;
  for (; size >= 40; size -= 4) { ctx.font = `600 ${size}px Fraunces, Georgia, serif`; lines = dqWrap(ctx, quote, W - 240); if (lines.length * size * 1.35 < 560) break; }
  const top = 330 + (560 - lines.length * size * 1.35) / 2;
  lines.forEach((l, i) => ctx.fillText(l, W / 2, top + size + i * size * 1.35));
  ctx.fillStyle = theme[1]; ctx.fillRect(W / 2 - 60, 905, 120, 4);
  ctx.fillStyle = "#f3e9d2"; ctx.font = "600 30px Inter, Arial, sans-serif";
  ctx.fillText(day.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" }), W / 2, 960);
  ctx.font = "700 34px Fraunces, Georgia, serif"; ctx.fillStyle = "#fff"; ctx.fillText("FamilyTree", W / 2, 1010);
  try { const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = "/assets/tree-logo-icon.png"; }); ctx.drawImage(img, W - 190, 70, 110, 110); } catch (e) {}
  return c.toDataURL("image/png");
}
async function dailyQuoteInit() {
  const el = document.getElementById("dqImg"); if (!el) return;
  try { dqUrl = await dqDraw(); const now = document.getElementById("dqImg"); if (now) { now.src = dqUrl; now.hidden = false; } } catch (e) { console.warn("daily quote failed", e); }
}
function dailyQuoteCardHTML() {
  return `<div class="card dq-card"><div class="dq-body">
    <img id="dqImg" class="dq-img" alt="Aaj ka quote" title="Bada dekhne ke liye dabayein" onclick="this.closest('.dq-card').classList.toggle('dq-open')" hidden>
    <div class="dq-side"><div class="dq-head"><h3>✨ Aaj ka vichar</h3><button type="button" class="ghost" onclick="dqAnother()">🔄 Doosra</button></div>
      <p class="muted dq-hint">Tasveer dabakar bada dekhein.</p>
      <div class="actions"><button type="button" class="secondary" onclick="dqShare()">📤 Share</button><button type="button" class="secondary" onclick="dqDownload()">⬇ Download</button></div></div>
  </div></div>`;
}
function dqAnother() { dqShift++; dailyQuoteInit(); }
/* Inside the installed Android app (WebView) a data-URL download and file-sharing do not work. There the picture is uploaded once to
   the public "avatars" bucket and opened / shared as a normal https link (Download = browser download, Share = share sheet or WhatsApp). */
let dqRemote = { src: "", plain: "", dl: "" };
async function dqJpegBlob() {
  const png = await (await fetch(dqUrl)).blob(), bmp = await createImageBitmap(png);
  const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
  c.getContext("2d").drawImage(bmp, 0, 0); bmp.close?.();
  const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.92));
  if (!blob) throw new Error("image ban nahi payi");
  return blob;
}
async function dqRemoteUrl(forDownload) {
  if (!supabase || !currentUser) throw new Error("Pehle login karo");
  if (dqRemote.src !== dqUrl) {
    const d = new Date(), key = `${d.getFullYear()}${d.getMonth() + 1}${d.getDate()}`;
    const path = `${currentUser.id}/dq-${key}-${dqShift}-${dqHash(dqUrl.slice(-300)).toString(36)}.jpg`;
    const { error } = await supabase.storage.from("avatars").upload(path, await dqJpegBlob(), { upsert: true, cacheControl: "3600", contentType: "image/jpeg" });
    if (error) throw error;
    const bucket = supabase.storage.from("avatars");
    dqRemote = { src: dqUrl, plain: bucket.getPublicUrl(path).data.publicUrl, dl: bucket.getPublicUrl(path, { download: "familytree-quote.jpg" }).data.publicUrl };
  }
  return forDownload ? dqRemote.dl : dqRemote.plain;
}
async function dqOpenExternal(url) {
  const B = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Browser;
  if (B && B.open) { await B.open({ url }); return; }
  window.open(url, "_blank");
}
/* Links that must leave the app (WhatsApp, Google Maps, games...). In the Android WebView a plain <a target="_blank"> does nothing,
   so: WhatsApp links go straight to the WhatsApp app (whatsapp://send), everything else opens in the in-app browser. */
async function openExternalUrl(url) {
  const P = window.Capacitor && window.Capacitor.Plugins;
  try {
    const u = new URL(url);
    if ((u.hostname === "wa.me" || u.hostname.endsWith("whatsapp.com")) && isNativeApp() && P && P.App && P.App.openUrl) {
      const to = u.pathname.replace(/\D/g, "");
      const r = await P.App.openUrl({ url: "whatsapp://send?" + (to ? "phone=" + to + "&" : "") + "text=" + encodeURIComponent(u.searchParams.get("text") || "") });
      if (!r || r.completed !== false) return;   // WhatsApp opened
    }
  } catch (e) {}
  await dqOpenExternal(url);
}
document.addEventListener("click", e => {
  const a = e.target && e.target.closest ? e.target.closest('a[target="_blank"][href]') : null;
  if (!a || !isNativeApp() || !/^https?:/i.test(a.href)) return;
  e.preventDefault();
  openExternalUrl(a.href).catch(() => { window.location.href = a.href; });
});
function dqDownloadLocal() { const a = document.createElement("a"); a.href = dqUrl; a.download = "familytree-quote.png"; document.body.appendChild(a); a.click(); a.remove(); }
async function dqDownload() {
  if (!dqUrl) return;
  if (isNativeApp()) {
    try { toast("Download shuru ho raha hai…"); await dqOpenExternal(await dqRemoteUrl(true)); }
    catch (e) { console.error(e); toast("Download nahi ho paya: " + (e.message || e)); }
    return;
  }
  dqDownloadLocal();
}
async function dqShare() {
  if (!dqUrl) return;
  if (isNativeApp()) {
    let text = "";
    try {
      const u = await dqRemoteUrl(false);
      text = dqPick().quote + "\n\n" + u;
      if (navigator.share) { await navigator.share({ title: "FamilyTree", text }); return; }
    } catch (e) { if (e && e.name === "AbortError") return; if (!text) { toast("Share nahi ho paya: " + (e.message || e)); return; } }
    try { await openExternalUrl("https://wa.me/?text=" + encodeURIComponent(text)); } catch (e) { toast("Share nahi ho paya"); }   // no share sheet in this WebView: WhatsApp link
    return;
  }
  try {
    const blob = await (await fetch(dqUrl)).blob(), file = new File([blob], "familytree-quote.png", { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: "FamilyTree" }); return; }
  } catch (e) { if (e && e.name === "AbortError") return; }
  dqDownloadLocal();
}

/* Android app download card (hidden inside the installed app itself) */
function apkCardHTML() {
  if (!APK_URL || isNativeApp() || !/Android/i.test(navigator.userAgent || "")) return ""; // only useful on an Android phone
  return `<div class="card"><h3>📱 Android App</h3>
    <p class="muted" style="margin:4px 0 10px">Install the FamilyTree app on your Android phone. If the phone warns about an unknown source, allow it once for your browser/file manager.</p>
    <div class="actions"><a class="primary" style="display:inline-block;text-decoration:none;padding:10px 16px;border-radius:10px" href="${esc(APK_URL)}" download="FamilyTree.apk" rel="noopener">⬇️ Download Android APK</a></div></div>`;
}

/* ---------------- home ---------------- */
function todayCardHTML() {   // aaj ki tareekh, din aur tithi; tap = Calendar
  calApi ||= createCalendar({ panchangAt, sunTimes: sunTimesIST, moon: moonSiderealLongitude, sun: sunSiderealLongitude });
  const t = istNowParts(), [, lat, lng] = horoCity(), x = calApi.day(t.y, t.m, t.d, lat, lng);
  const names = [...x.holidays, ...x.fest];
  return `<button type="button" class="card today-card" onclick="go('calendar')">
    <b>${t.d}</b><span><strong>${WEEKDAYS[t.wd]}</strong>${t.d} ${CAL_MONTHS_HI[t.m - 1]} ${t.y}<small>${calHiMonth(x.month)} ${x.paksha === "Shukla" ? "शुक्ल" : "कृष्ण"} ${calTithi(x.tn)}${names.length ? " · " + esc(names.join(", ")) : ""}</small></span></button>`;
}
function home() {
  const upcoming = state.events.slice(0, 2);
  return `${todayCardHTML()}
  <div class="grid g4">
    <div class="card stat-card"><div class="muted">People in tree</div><div class="stat">${state.people.length}</div></div>
    <div class="card stat-card"><div class="muted">Unclaimed profiles</div><div class="stat">${state.people.filter(p => p.status === "unclaimed").length}</div></div>
    <div class="card stat-card"><div class="muted">Duplicate requests</div><div class="stat">${state.mergeRequests.length}</div></div>
    <div class="card stat-card"><div class="muted">Connections</div><div class="stat">${state.connections.filter(c => c.status === "connected").length}</div></div>
  </div>
  <div class="card"><h3>Quick actions</h3><div class="actions">
    <button class="primary" onclick="go('tree')">🌳 Open Family Tree</button>
    <button class="secondary" onclick="go('add')">➕ Add Relative</button>
    <button class="secondary" onclick="go('relationship')">🔗 Find Relationship</button>
    <button class="secondary" onclick="go('wall')">📝 Family Wall</button>
    <button class="secondary" onclick="go('games')">🎮 Games ↗</button>
  </div></div>
  ${upcoming.length ? `<div class="card"><h3>Upcoming</h3>${upcoming.map(e => `<div class="event-chip"><span class="em">${e.emoji}</span><div><strong>${esc(e.title)}</strong><div class="muted" style="font-size:12.5px">${e.sub}</div></div></div>`).join("")}
  <button class="ghost" style="margin-top:8px" onclick="go('wall')">See all events →</button></div>` : ""}
  ${dailyQuoteCardHTML()}
  ${horoMiniHTML()}
  ${apkCardHTML()}`;
}

/* ---------------- V3: tree — rendered live from the relationship graph ---------------- */
let treeCenterId = null; // person the tree is currently focused/centered on
let treeExpanded = new Set(); // person ids currently showing their "add relative" placeholders
function nodeElId(id) { return "node-" + String(id).replace(/[^a-zA-Z0-9_-]/g, "_"); }
function placeholderId(typeKey, targetId) { return "add-" + typeKey + "-" + targetId; }

/* Order people inside each generation row so that (1) spouses are adjacent and
   (2) every child sits roughly under its own parent(s). Without this the rows were
   in arbitrary order and connector lines crossed each other. */
function orderGenerations(byGen, levels) {
  const idx = {}; // personId -> position inside its (already ordered) row
  levels.forEach(g => {
    const row = (byGen[g] || []).slice();
    const info = {};
    row.forEach((id, i) => {
      const ps = parentsOf(id).filter(x => x in idx);
      info[id] = { i, pos: ps.length ? ps.reduce((sum, x) => sum + idx[x], 0) / ps.length : null };
    });
    row.forEach(id => {
      if (info[id].pos !== null) return;
      const sp = spousesOf(id).find(x => info[x] && info[x].pos !== null);
      if (sp) info[id].pos = info[sp].pos + 0.001;
    });
    row.sort((a, b) => {
      const pa = info[a].pos, pb = info[b].pos;
      if (pa === null && pb === null) return info[a].i - info[b].i;
      if (pa === null) return 1;
      if (pb === null) return -1;
      return (pa - pb) || (info[a].i - info[b].i);
    });
    const out = [], used = new Set();
    row.forEach(id => {
      if (used.has(id)) return;
      out.push(id); used.add(id);
      spousesOf(id).forEach(sp => { if (row.includes(sp) && !used.has(sp)) { out.push(sp); used.add(sp); } });
    });
    byGen[g] = out;
    out.forEach((id, i) => { idx[id] = i; });
  });
}
/* ==========================================================================
   Chart view — classic top-down descendant chart (iMeUsWe-style):
   white portrait cards, coloured initials / photo, spouse line with a small hollow circle,
   a bus line that drops from that circle to each child. Built from the same relationship graph.
   ========================================================================== */
let treeStyle = (() => { try { return localStorage.getItem("ft_tree_style") === "chart" ? "chart" : "branch"; } catch (e) { return "branch"; } })();
let chartRootId = null, chartScale = null, chartDragMoved = false;
const CHD = { cw: 112, ch: 150, gapS: 48, gap: 22, vgap: 64, pad: 40, avY: 44 };
let chartHistory = [], chartFocusId = null;
function setTreeStyle(s) { treeStyle = s === "chart" ? "chart" : "branch"; try { localStorage.setItem("ft_tree_style", treeStyle); } catch (e) {} chartScale = null; render(); }
function treeStyleSwitchHTML() {
  return `<div class="view-switch style-switch"><button class="${treeStyle === "branch" ? "active" : ""}" onclick="setTreeStyle('branch')">🌿 Branch</button><button class="${treeStyle === "chart" ? "active" : ""}" onclick="setTreeStyle('chart')">🧬 Chart</button></div>`;
}
/* climb to the top of the family line (father's side first; a married-in person with no parents climbs via the spouse) */
function chartTopAncestor(id) {
  const seen = new Set(); let cur = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const ps = parentsOf(cur).filter(x => personById(x));
    if (!ps.length) {
      // only a married-in person who is the START of the climb (no parents of their own) follows the spouse's line
      const sp = cur === id && spousesOf(cur).find(s => !seen.has(s) && parentsOf(s).some(x => personById(x)));
      if (sp) { cur = sp; continue; }
      break;
    }
    cur = ps.find(x => personById(x).gender === "Male") || ps[0];
  }
  return cur;
}
function chartRoots() {
  const seen = new Set(), out = [];
  state.people.forEach(p => { const r = chartTopAncestor(p.id); if (r && !seen.has(r)) { seen.add(r); out.push(r); } });
  return out;
}
function chartLayout(rootId) {
  const placed = new Set();
  const dobKey = id => String(personById(id)?.dob || "9999");
  const byBirth = (a, b) => dobKey(a).localeCompare(dobKey(b));
  const kidsOf = x => childrenOf(x).filter(c => personById(c) && !placed.has(c));
  function unit(pid) {
    placed.add(pid);
    const sps = spousesOf(pid).filter(s => personById(s) && !placed.has(s));
    sps.forEach(s => placed.add(s));
    const left = [], right = [];
    sps.forEach((s, i) => (i % 2 === 0 ? right : left).push(s));
    const cards = [...left.reverse(), pid, ...right];
    const map = new Map();
    new Set([...kidsOf(pid), ...sps.flatMap(kidsOf)]).forEach(c => {
      const ps = parentsOf(c); const key = sps.find(s => ps.includes(s)) || pid;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(c);
    });
    const groups = [];
    cards.forEach(cid => { if (map.has(cid)) groups.push({ key: cid, kids: map.get(cid).sort(byBirth) }); });
    groups.forEach(g => { g.nodes = g.kids.filter(k => !placed.has(k)).map(k => unit(k)); });
    const kids = groups.flatMap(g => g.nodes);
    const uw = cards.length * CHD.cw + (cards.length - 1) * CHD.gapS;
    const kw = kids.reduce((s, n) => s + n.w, 0) + Math.max(0, kids.length - 1) * CHD.gap;
    return { pid, cards, groups, kids, uw, kw, w: Math.max(uw, kw) };
  }
  const root = unit(rootId);
  const cardsOut = [], lines = []; let maxY = 0;
  const X = (x, i) => x + i * (CHD.cw + CHD.gapS);
  function place(n, x0, y) {
    const ux = x0 + (n.w - n.uw) / 2;
    n.cards.forEach((id, i) => cardsOut.push({ id, x: X(ux, i), y, spouse: id !== n.pid }));
    maxY = Math.max(maxY, y + CHD.ch);
    const midY = y + CHD.avY, bottom = y + CHD.ch, busY = bottom + CHD.vgap / 2, topY = bottom + CHD.vgap;
    const hasKids = key => n.groups.some(g => g.key === key && g.nodes.length);
    const pi = n.cards.indexOf(n.pid);
    // spouse lines (+ circle when that couple has children)
    n.cards.forEach((id, i) => {
      if (i === pi) return;
      const near = i > pi ? i - 1 : i + 1;                       // the neighbour on the side facing the main person
      const a = Math.min(i, near), b = Math.max(i, near);
      const xa = X(ux, a) + CHD.cw, xb = X(ux, b);
      lines.push(`M${xa} ${midY}H${xb}`);
      if (hasKids(id)) lines.push({ circle: [(xa + xb) / 2, midY] });
    });
    // children
    let cx = x0 + (n.w - n.kw) / 2;
    n.groups.forEach(g => {
      if (!g.nodes.length) return;
      const i = n.cards.indexOf(g.key);
      let dx, dy;
      if (g.key === n.pid && n.cards.length === 1) { dx = X(ux, i) + CHD.cw / 2; dy = bottom; }
      else if (g.key === n.pid) { dx = X(ux, i) + CHD.cw / 2; dy = bottom; }
      else { const near = i > pi ? i - 1 : i + 1; dx = (X(ux, Math.min(i, near)) + CHD.cw + X(ux, Math.max(i, near))) / 2; dy = midY; }
      g.nodes.forEach(k => {
        const kux = cx + (k.w - k.uw) / 2, kpi = k.cards.indexOf(k.pid);
        const ax = X(kux, kpi) + CHD.cw / 2, r = 7;
        if (Math.abs(ax - dx) < 2 * r) lines.push(`M${dx} ${dy}V${topY}`);
        else { const s = ax > dx ? 1 : -1; lines.push(`M${dx} ${dy}V${busY - r}Q${dx} ${busY} ${dx + s * r} ${busY}H${ax - s * r}Q${ax} ${busY} ${ax} ${busY + r}V${topY}`); }
        place(k, cx, topY);
        cx += k.w + CHD.gap;
      });
    });
  }
  place(root, CHD.pad, CHD.pad);
  return { cards: cardsOut, lines, W: root.w + CHD.pad * 2, H: maxY + CHD.pad };
}
function chartCardHTML(c) {
  const p = personById(c.id); if (!p) return "";
  const [bg, fg] = avatarPalette(p);
  const yearOf = v => { const m = String(v || "").match(/\b(1[0-9]{3}|20[0-9]{2})\b/); return m ? m[1] : ""; };
  const by = yearOf(p.dob), dod = yearOf(p.details?.dod || p.details?.death_date);
  const yrs = by ? `${by} -${dod ? " " + dod : ""}` : (dod ? `- ${dod}` : "-");
  const reg = p.claimed_by || p.status === "claimed" || p.me;
  const av = p.avatar_url
    ? `<span class="ch-av${reg ? " reg" : ""}"><img src="${esc(p.avatar_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-ini="${esc(initials(p.name))}" data-bg="${bg}" data-fg="${fg}" onerror="avatarFallback(this)"></span>`
    : `<span class="ch-av${reg ? " reg" : ""}" style="background:${bg};color:${fg}">${esc(initials(p.name))}</span>`;
  const badge = c.spouse && parentsOf(p.id).some(x => personById(x))
    ? `<span class="ch-badge" role="button" title="Inke parivaar ka tree dekhein" onclick="event.stopPropagation();chartGoFamily('${esc(p.id)}')"><svg viewBox="0 0 24 24" width="15" height="15"><circle cx="12" cy="7" r="4.2" fill="#b3b3b3"/><circle cx="7" cy="14.5" r="4.2" fill="#b3b3b3"/><circle cx="17" cy="14.5" r="4.2" fill="#b3b3b3"/></svg></span>` : "";
  const add = canAddRelativeTo(p.id)
    ? `<span class="ch-add" role="button" title="Relative add karein" onclick="event.stopPropagation();chartAddMenu(event,'${esc(p.id)}')"><svg viewBox="0 0 24 24" width="19" height="19"><circle cx="10" cy="7" r="4" fill="#f07d3c"/><path d="M2 20c0-4 3.5-6.5 8-6.5s8 2.5 8 6.5z" fill="#f07d3c"/><circle cx="19" cy="17" r="4.4" fill="#f07d3c" stroke="#fff" stroke-width="1.2"/><path d="M19 15v4M17 17h4" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/></svg></span>` : "";
  return `<button type="button" class="ch-card${p.me ? " me" : ""}${p.lifeStatus === "deceased" ? " gone" : ""}" data-id="${esc(p.id)}" style="left:${c.x}px;top:${c.y}px" title="${esc(p.name)}" onclick="chartOpen('${esc(p.id)}')">${add}${badge}${av}<b>${esc(p.name)}</b><span class="ch-yrs">${esc(yrs)}</span></button>`;
}
function treeChart() {
  const roots = chartRoots();
  if (!chartRootId || !personById(chartRootId) || !roots.includes(chartRootId)) {
    const startFrom = treeCenterId && personById(treeCenterId) ? treeCenterId : (me() && me().id);
    chartRootId = chartTopAncestor(startFrom) || roots[0];
  }
  if (!chartRootId) return `<div class="empty card"><span class="big">🌳</span><h3>Tree khali hai</h3><p class="muted">Pehle kuch family members add karein.</p></div>`;
  const L = chartLayout(chartRootId);
  const rp = personById(chartRootId), last = rp ? nameParts(rp).last : "";
  const title = treeViewing ? `${treeViewing.ownerName}'s Family Tree` : `${last ? last + " " : ""}Family Tree`;
  const sc = chartScale || 1;
  const svg = `<svg class="ch-lines" width="${L.W}" height="${L.H}" viewBox="0 0 ${L.W} ${L.H}">${L.lines.map(l => typeof l === "string" ? `<path d="${l}"/>` : `<circle cx="${l.circle[0]}" cy="${l.circle[1]}" r="4"/>`).join("")}</svg>`;
  return `<div class="ch-wrap">
    <div class="ch-bar"><b>${chartHistory.length ? `<button class="ghost" style="padding:3px 10px;margin-right:8px" onclick="chartBack()">← Wapas</button>` : ""}${esc(title)}</b>
      <span class="ch-tools">
        ${roots.length > 1 ? `<select onchange="chartSetRoot(this.value)" title="Chart kahan se shuru ho">${roots.map(r => `<option value="${esc(r)}" ${r === chartRootId ? "selected" : ""}>${esc(personById(r)?.name || "?")}</option>`).join("")}</select>` : ""}
        <button class="ghost" onclick="chartZoom(1/1.2)" title="Zoom out">－</button><span id="chartPct" class="muted">${Math.round(sc * 100)}%</span><button class="ghost" onclick="chartZoom(1.2)" title="Zoom in">＋</button><button class="ghost" onclick="chartFit()">Fit</button>
      </span></div>
    <div class="ch-canvas" id="chartCanvas" data-w="${L.W}" data-h="${L.H}" onpointerdown="chartPanStart(event)" onwheel="chartWheel(event)">
      <div id="chartSizer" style="width:${L.W * sc}px;height:${L.H * sc}px"><div id="chartInner" style="width:${L.W}px;height:${L.H}px;transform:scale(${sc})">${svg}${L.cards.map(chartCardHTML).join("")}</div></div>
    </div>
    <p class="muted" style="font-size:12.5px;margin:8px 2px 0">Kisi bhi card par tap karein — profile khulega. Drag karke ghumayein, ＋/－ se zoom karein.</p>
  </div>`;
}
function chartApplyScale(s, keepCenter) {
  const cv = document.getElementById("chartCanvas"), inner = document.getElementById("chartInner"), sizer = document.getElementById("chartSizer");
  if (!cv || !inner) return;
  const W = +cv.dataset.w, H = +cv.dataset.h, old = chartScale || 1;
  const cxr = (cv.scrollLeft + cv.clientWidth / 2) / old, cyr = (cv.scrollTop + cv.clientHeight / 2) / old;
  chartScale = Math.max(0.15, Math.min(2.5, s));
  inner.style.transform = `scale(${chartScale})`;
  sizer.style.width = W * chartScale + "px"; sizer.style.height = H * chartScale + "px";
  if (keepCenter) { cv.scrollLeft = cxr * chartScale - cv.clientWidth / 2; cv.scrollTop = cyr * chartScale - cv.clientHeight / 2; }
  const pct = document.getElementById("chartPct"); if (pct) pct.textContent = Math.round(chartScale * 100) + "%";
}
function chartZoom(f) { chartApplyScale((chartScale || 1) * f, true); }
function chartFit() {
  const cv = document.getElementById("chartCanvas"); if (!cv) return;
  const s = Math.min(1, (cv.clientWidth - 8) / +cv.dataset.w, (cv.clientHeight - 8) / +cv.dataset.h);
  chartApplyScale(Math.max(0.15, s), false); cv.scrollLeft = 0; cv.scrollTop = 0;
}
function chartAfterRender() { // first draw: fit the whole chart on screen, then centre on "me"
  const cv = document.getElementById("chartCanvas"); if (!cv) return;
  if (chartScale === null) {
    const w = +cv.dataset.w; chartApplyScale(Math.max(0.3, Math.min(1, (cv.clientWidth - 8) / w)), false);
  }
  const m = (chartFocusId && [...document.querySelectorAll(".ch-card")].find(x => x.dataset.id === chartFocusId)) || document.querySelector(".ch-card.me");
  chartFocusId = null;
  if (m) { cv.scrollLeft = Math.max(0, (m.offsetLeft + CHD.cw / 2) * chartScale - cv.clientWidth / 2); cv.scrollTop = 0; }
}
function chartSetRoot(id) { chartRootId = id; chartHistory = []; chartScale = null; render(); }
function chartGoFamily(personId) { // open the family line this married-in person comes from
  const top = chartTopAncestor(personId); if (!top) return;
  chartHistory.push({ root: chartRootId, focus: personId });
  chartRootId = top; chartFocusId = personId; chartScale = null; render();
}
function chartBack() {
  const h = chartHistory.pop(); if (!h) return;
  chartRootId = h.root; chartFocusId = h.focus; chartScale = null; render();
}
function chartAddMenu(e, id) {
  document.getElementById("chartMenu")?.remove();
  const np = parentsOf(id).length;
  const items = Object.entries(RELATION_TYPES).filter(([k, t]) => !(t.edgeType === "parent" && np >= 2));
  const m = document.createElement("div"); m.id = "chartMenu"; m.className = "ch-menu";
  m.innerHTML = `<div class="ch-menu-h">${esc(personById(id)?.name || "")} ka…</div>` + items.map(([k, t]) => `<button type="button" data-k="${k}">${esc(t.label)} add karein</button>`).join("");
  document.body.appendChild(m);
  const r = e.currentTarget.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - m.offsetWidth - 8)) + "px";
  m.style.top = Math.max(8, Math.min(r.bottom + 4, window.innerHeight - m.offsetHeight - 8)) + "px";
  m.onclick = ev => { const k = ev.target.dataset && ev.target.dataset.k; m.remove(); if (k) openAddRelative(id, k); };
  setTimeout(() => document.addEventListener("click", function once() { document.getElementById("chartMenu")?.remove(); document.removeEventListener("click", once); }), 0);
}
function chartOpen(id) { if (chartDragMoved) return; openProfilePopup(id); }
function chartWheel(e) { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); chartZoom(e.deltaY < 0 ? 1.1 : 1 / 1.1); }
let chartPan = null;
function chartPanStart(e) {
  if (e.pointerType !== "mouse" || e.button !== 0) return; // touch keeps native scrolling
  const cv = document.getElementById("chartCanvas"); if (!cv) return;
  chartPan = { x: e.clientX, y: e.clientY, l: cv.scrollLeft, t: cv.scrollTop }; chartDragMoved = false; cv.classList.add("grab");
  const mv = ev => { if (!chartPan) return; const dx = ev.clientX - chartPan.x, dy = ev.clientY - chartPan.y; if (Math.abs(dx) + Math.abs(dy) > 5) chartDragMoved = true; cv.scrollLeft = chartPan.l - dx; cv.scrollTop = chartPan.t - dy; };
  const up = () => { chartPan = null; cv.classList.remove("grab"); window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); setTimeout(() => { chartDragMoved = false; }, 0); };
  window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
}

function tree() { return treeStyle === "chart" ? treeChart() : treeBranch(); }
/* ---- Shrink / expand a family: everything is open by default; the tree icon on a relative with children hides
   (or shows again) their children and grandchildren, leaving just husband + wife. ---- */
let treeFolded = new Set();   // people whose children are hidden right now
let treeFoldable = new Set(); // people in the current view whose tree icon shrinks / expands
function isFolded(id) { return [id, ...spousesOf(id)].some(x => treeFolded.has(x)); }
function toggleFold(id) {
  const key = nodeElId(id), el = document.getElementById(key), r0 = el ? el.getBoundingClientRect() : null;
  if (isFolded(id)) [id, ...spousesOf(id)].forEach(x => treeFolded.delete(x)); else treeFolded.add(id);
  refreshTreeInPlace(key, r0);
}
/* ---- Open a relative's family IN PLACE: the tree icon on someone whose husband/wife or children are not on screen adds
   them below that card. The tree is not re-centred, so everybody already shown keeps the same order. ---- */
let treeOpened = new Set();     // people whose family was opened in place
let treeExpandable = new Set(); // people in the current view with a husband/wife or child that is not on screen
function toggleOpen(id) {
  const key = nodeElId(id), el = document.getElementById(key), r0 = el ? el.getBoundingClientRect() : null;
  if (treeOpened.has(id)) treeOpened.delete(id); else { treeOpened.add(id); treeFolded.delete(id); }
  refreshTreeInPlace(key, r0);
}
/* Adds the opened families to `gens` (always at the end, so the existing order does not change). */
function applyTreeOpen(gens) {
  const done = new Set();
  const add = (id, g) => { if (personById(id) && !(id in gens)) gens[id] = g; };
  let again = true;
  while (again) {   // repeat: an opened child of an opened person appears only after the parent is processed
    again = false;
    treeOpened.forEach(id => {
      if (done.has(id) || !(id in gens)) return;
      done.add(id); again = true;
      const g = gens[id];
      spousesOf(id).forEach(s => add(s, g));
      [id, ...spousesOf(id)].forEach(a => childrenOf(a).forEach(c => { add(c, g + 1); spousesOf(c).forEach(s => add(s, g + 1)); }));
    });
  }
  treeExpandable = new Set(Object.keys(gens).filter(id =>
    [...spousesOf(id), ...childrenOf(id)].some(x => personById(x) && !(x in gens))));
  return gens;
}
/* Takes the hidden people out of `gens` and remembers who can be shrunk. */
function applyTreeFold(gens, centerId) {
  const couple = coupleOf((branchView && branchView.id) || centerId);
  const keep = new Set([...lineOf(centerId), ...(couple ? lineOf(couple.h) : [])]);   // never hide the focus person or their elders
  treeFoldable = new Set(Object.keys(gens).filter(id => !(id === centerId || (couple && (id === couple.w || id === couple.h))) && !(branchView && branchView.id === id) &&
    parentsOf(id).some(p => p in gens) && childrenOf(id).some(c => c in gens)));
  const hidden = new Set();
  // Hiding an elder (e.g. father or grandfather) hides the whole line below, including me; the elder's own card stays.
  const hideKidsOf = (id, all) => [id, ...spousesOf(id)].forEach(a => childrenOf(a).forEach(c => {
    if (!(c in gens) || (!all && keep.has(c)) || hidden.has(c)) return;
    hidden.add(c);
    spousesOf(c).forEach(s => { if ((all || !keep.has(s)) && !parentsOf(s).some(p => p in gens)) hidden.add(s); });
    hideKidsOf(c, all);
  }));
  treeFoldable.forEach(id => { if (treeFolded.has(id)) hideKidsOf(id, keep.has(id)); });
  hidden.forEach(id => delete gens[id]);
  return gens;
}
function treeBranch() {
  const centerId = treeCenterId || me().id;
  const gens = applyTreeFold(applyTreeOpen(computeGenerations(centerId)), centerId); // {personId: genIndex}
  const byGen = {};
  Object.entries(gens).forEach(([id, g]) => { (byGen[g] = byGen[g] || []).push(id); });

  // Which "+ Add ..." placeholder groups to show, based on which cards are expanded.
  const groups = [];
  const lvl = new Set(Object.keys(byGen).map(Number));
  const seenChildFamilies = new Set();
  treeExpanded.forEach(id => {
    if (!(id in gens)) return; // not part of the currently visible tree
    const p = personById(id);
    if (!p) return;
    const g = gens[id];
    if (spousesOf(id).length === 0) {
      groups.push({ kind: "spouse", gen: g, targetId: id, typeKey: p.gender === "Female" ? "husband" : "wife" });
    }
    // missing parent(s): both if none, or only the missing one if one parent already exists
    const ps = parentsOf(id).map(personById).filter(Boolean);
    if (ps.length < 2) {
      const hasF = ps.some(x => x.gender === "Male"), hasM = ps.some(x => x.gender === "Female");
      const keys = [];
      if (!hasF) keys.push("father");
      if (!hasM) keys.push("mother");
      const use = keys.slice(0, 2 - ps.length);
      if (use.length) { groups.push({ kind: "parents", gen: g - 1, targetId: id, keys: use }); lvl.add(g - 1); }
    }
    groups.push({ kind: "siblings", gen: g, targetId: id });
    const spouse = spousesOf(id)[0];
    const familyKey = spouse ? [id, spouse].sort().join("|") : id;
    if (!seenChildFamilies.has(familyKey)) {
      seenChildFamilies.add(familyKey);
      groups.push({ kind: "kids", gen: g + 1, targetId: id, parentIds: spouse ? [id, spouse] : [id] });
      lvl.add(g + 1);
    }
  });

  const levels = Array.from(lvl).sort((a, b) => a - b);
  // order each row so children sit under their own parents and spouses stay adjacent
  orderGenerations(byGen, levels);

  // Row items: real people first, then placeholders are slotted in NEXT TO the people they belong to
  // (instead of being dumped at the end of the row, which made lines cross whole rows).
  const rowItems = {};
  levels.forEach(g => { rowItems[g] = (byGen[g] || []).map(id => ({ pid: id })); });
  const idxIn = (g, id) => (rowItems[g] || []).findIndex(it => it.pid === id);
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  const isSpousePh = it => it && it.ph && (it.ph === "husband" || it.ph === "wife");
  // never drop a placeholder between two spouses (or between a person and their "Add spouse" box)
  const skipCouple = (row, at) => {
    while (at > 0 && at < row.length) {
      const a = row[at - 1], b = row[at];
      const couple = (a.pid && b.pid && spousesOf(a.pid).includes(b.pid)) || (a.pid && isSpousePh(b) && b.target === a.pid);
      if (!couple) break;
      at++;
    }
    return at;
  };

  // 1) "Add Husband/Wife" right beside the person
  groups.filter(x => x.kind === "spouse").forEach(gr => {
    const row = rowItems[gr.gen]; const i = idxIn(gr.gen, gr.targetId);
    row.splice(i < 0 ? row.length : i + 1, 0, { ph: gr.typeKey, target: gr.targetId });
  });

  // 1b) "Add Brother/Sister" next to the person's existing siblings (never between a couple)
  groups.filter(x => x.kind === "siblings").forEach(gr => {
    const row = rowItems[gr.gen];
    const fam = [gr.targetId, ...siblingsOf(gr.targetId)].map(id => idxIn(gr.gen, id)).filter(i => i >= 0);
    if (!fam.length) return;
    const at = skipCouple(row, Math.max(...fam) + 1);
    const pIdx = parentsOf(gr.targetId).map(pid => idxIn(gr.gen - 1, pid)).filter(i => i >= 0);
    const ref = pIdx.length ? mean(pIdx) : undefined;
    row.splice(at, 0, { ph: "brother", target: gr.targetId, pos: ref }, { ph: "sister", target: gr.targetId, pos: ref });
  });

  // 2) "Add Father/Mother" above the person (top rows first)
  groups.filter(x => x.kind === "parents").sort((a, b) => a.gen - b.gen).forEach(gr => {
    const P = gr.gen, g = P + 1;
    const row = rowItems[P];
    const items = gr.keys.map(k => ({ ph: k, target: gr.targetId }));
    const realIdx = parentsOf(gr.targetId).map(pid => idxIn(P, pid)).filter(i => i >= 0);
    let at;
    if (realIdx.length) {
      // one parent already shown -> put the missing one right beside it
      at = gr.keys.includes("father") ? Math.min(...realIdx) : Math.max(...realIdx) + 1;
    } else {
      const xi = idxIn(g, gr.targetId);
      let found = false; at = 0;
      row.forEach((it, i) => {
        if (!it.pid) return;
        const ks = childrenOf(it.pid).map(c => idxIn(g, c)).filter(v => v >= 0);
        if (!ks.length) return;
        found = true;
        if (mean(ks) < xi) at = i + 1;
      });
      if (!found) at = row.length;
      at = skipCouple(row, at);
    }
    row.splice(at, 0, ...items);
  });

  // 3) "Add Son/Daughter" below their parents (top rows first)
  groups.filter(x => x.kind === "kids").sort((a, b) => a.gen - b.gen).forEach(gr => {
    const g = gr.gen - 1, C = gr.gen;
    const row = rowItems[C];
    const pi = gr.parentIds.map(id => idxIn(g, id)).filter(v => v >= 0);
    const ref = pi.length ? mean(pi) : 0;
    let at = 0, found = false;
    row.forEach((it, i) => {
      let pos = null;
      if (it.pid) { const pp = parentsOf(it.pid).map(x => idxIn(g, x)).filter(v => v >= 0); if (pp.length) pos = mean(pp); }
      else if (typeof it.pos === "number") pos = it.pos;
      if (pos === null) return;
      found = true;
      if (pos <= ref + 1e-9) at = i + 1;
    });
    if (!found) at = row.length;
    at = skipCouple(row, at);
    row.splice(at, 0, { ph: "son", target: gr.targetId, pos: ref }, { ph: "daughter", target: gr.targetId, pos: ref });
  });

  const rows = levels.map(g => {
    const html = (rowItems[g] || []).map(it => it.pid
      ? branchNode(personById(it.pid), it.pid === centerId)
      : addRelativeNode(it.ph, it.target)).join("");
    return `<div class="gen" data-gen="${g}">${html}</div>`;
  }).join("");
  const banner = treeViewing ? `<div class="tree-view-banner"><img src="/assets/tree-icon.png" alt=""><span>Aap <b>${esc(treeViewing.ownerName)}</b> ki tree dekh rahe hain (sirf dekhne ke liye). Aapki apni tree chhupi hui hai.</span>${treeViewing.trail && treeViewing.trail.length ? `<button type="button" class="ghost" onclick="treeViewBack()">← Pichli tree</button>` : ""}<button type="button" class="primary" onclick="exitTreeView()">← Meri tree par wapas</button></div>` : "";
  const bp = branchView && personById(branchView.id);
  const banner2 = bp ? `<div class="tree-view-banner"><span><b>${esc(bp.name)}</b> ki family tree (maika aur sasural: dono taraf ke parents, bhai-behen aur unke bachhe)</span><button type="button" class="primary" onclick="exitBranch()">← Meri tree par wapas</button></div>` : "";
  return `${treeViewing?.friend ? banner : ""}<div class="tree-canvas" id="treeCanvas">
    <div class="tree-sizer" id="treeSizer"><div class="tree-stage${royalOn() ? " royal" : ""}" id="treeStage">
      <svg id="treeLines" style="position:absolute;top:0;left:0;pointer-events:none;overflow:visible"></svg>
      ${rows || "<p class='muted'>No relationships recorded yet — tap the ＋ badge on your card to start the graph.</p>"}
    </div></div>
  </div>
  <div class="tree-controls">
    <button class="secondary" onclick="treeZoom(1.15)">＋ Zoom</button>
    <button class="secondary" onclick="treeZoom(0.87)">－ Zoom</button>
    <button class="ghost" onclick="treeFit()">⤢ Fit</button>
    <button class="ghost" onclick="treeReset()">Reset</button>
    <button class="ghost" onclick="treeFocusMe()">🎯 Focus Me</button>
    <button class="ghost" onclick="toggleRoyal()" title="Royal / Simple card look">${royalOn() ? "✨ Royal: On" : "✨ Royal: Off"}</button>
  </div>`;
}

function addRelativeNode(typeKey, targetId) {
  const t = RELATION_TYPES[typeKey];
  return `<div class="branch-node add-node" id="${nodeElId(placeholderId(typeKey, targetId))}" data-ph="${typeKey}" data-target="${esc(targetId)}" onclick="openAddRelative('${jsq(targetId)}','${typeKey}')">+ Add ${t.label}</div>`;
}

function kidsCaption(id) {
  const kids = childrenOf(id).map(personById).filter(Boolean);
  if (!kids.length) return "";
  const names = kids.map(k => (k.nickname && k.showNickname ? k.nickname : (k.name || "").split(" ")[0])).join(", ");
  return `<div class="mini of" title="Parent of ${esc(kids.map(k => k.name).join(", "))}">Parent of ${esc(names)}</div>`;
}
function branchNode(p, isCenter) {
  if (!p) return "";
  const expanded = treeExpanded.has(p.id);
  const addBadge = canAddRelativeTo(p.id) ? `<button type="button" class="tree-badge left${expanded ? " open" : ""}" title="${expanded ? "Close" : "Add relative"}" onclick="event.stopPropagation();toggleTreeExpand('${jsq(p.id)}')">${expanded ? "✕" : "＋"}</button>` : "";
  // Top-right badge is ALWAYS the tree logo. If the person has their OWN account/tree, clicking opens (and shows) their tree
  // instead of mine; otherwise it just centres the tree on that person.
  const ownTree = !treeViewing?.friend && !!supabase && !!currentUser && !!p.claimed_by && (treeViewing ? true : p.claimed_by !== currentUser.id);
  const backToMine = ownTree && treeViewing && p.claimed_by === currentUser.id;
  const branchable = !ownTree && !treeViewing && hidesParents(p.id);
  const isBranchRoot = !!branchView && branchView.id === p.id;
  const badgeTitle = ownTree ? (backToMine ? "Back to my tree" : "Open " + esc(p.name) + "'s own tree")
    : isBranchRoot ? "Back to my tree" : (branchable || branchView) ? "Open " + esc(p.name) + "'s family tree" : "Center tree on " + esc(p.name);
  const badgeClick = ownTree ? `openPersonTree('${p.id}')`
    : isBranchRoot ? `exitBranch()` : (branchable || branchView) ? `openBranch('${p.id}')` : `centerTree('${p.id}')`;
  // The tree icon only shows when this person really HAS a tree of their own: an account/tree of their own, or their own parents
  // recorded (e.g. a wife whose mother/father are added). Otherwise there is nothing to open, so no icon.
  const hasOwnTree = ownTree || isBranchRoot || parentsOf(p.id).some(x => personById(x));
  // Relative with children: the same icon shrinks / expands their family. Green = open, orange = shrunk.
  const foldable = treeFoldable.has(p.id), folded = foldable && isFolded(p.id);
  const opened = treeOpened.has(p.id), canOpen = opened || treeExpandable.has(p.id);
  const centerBadge = canOpen
    ? `<button type="button" class="tree-badge right own-tree"${opened ? ' style="border:3px solid #2e9e5b"' : ""} title="${opened ? "Family band karein" : "Family yahin kholein"}" aria-expanded="${opened}" onclick="event.stopPropagation();toggleOpen('${jsq(p.id)}')"><img src="/assets/tree-icon-grey.png" alt="Tree"${opened ? '' : ""}></button>`
    : foldable
    ? `<button type="button" class="tree-badge right own-tree" style="border:3px solid ${folded ? "#f08a24" : "#2e9e5b"}" title="${folded ? "Bachhe dikhayein" : "Bachhe chhupayein"}" aria-expanded="${!folded}" onclick="event.stopPropagation();toggleFold('${jsq(p.id)}')"><img src="/assets/tree-icon-grey.png" alt="Tree"></button>`
    : hasOwnTree ? `<button type="button" class="tree-badge right own-tree" title="${badgeTitle}" onclick="event.stopPropagation();${badgeClick}"><img src="/assets/tree-icon-grey.png" alt="Tree"></button>` : "";
  const dodYear = p.details?.dod ? new Date(p.details.dod).getFullYear() : "";
  const years = p.dob ? `${new Date(p.dob).getFullYear()} –${dodYear ? " " + dodYear : ""}` : (dodYear ? `– ${dodYear}` : "–");
  return `<div class="branch-node ${p.me ? "me" : ""} ${isCenter && !p.me ? "me" : ""}${p.lifeStatus === "deceased" ? " gone" : ""}" id="${nodeElId(p.id)}" style="position:relative;cursor:pointer" title="View profile" onclick="openProfilePopup('${jsq(p.id)}')">
    ${addBadge}${centerBadge}
    ${avatarHTML(p, "photo" + (p.status !== "unclaimed" ? " claimed" : ""))}
    <strong>${esc(p.name)}</strong>
    <div class="mini">${years}${p.status === "unclaimed" ? " · Unclaimed" : ""}</div>
    <div class="mini rel">${p.id === me().id ? "You" : deriveRelationship(me().id, p.id).label}</div>
  </div>`;
}

/* Open the OWN tree of a person who has an account (e.g. my wife), hiding mine until I go back. */
async function fetchPersonTree(person) {
  const r = await supabase.rpc("get_person_tree", { p_person_id: person.id });
  if (!r.error && r.data) return r.data;
  if (r.error && !/get_person_tree|function|schema cache/i.test(r.error.message)) throw r.error; // installed, but refused
  // Fallback when the SQL helper isn't installed: plain queries (only works if RLS lets you read that tree)
  const { data: ft } = await supabase.from("family_trees").select("id").eq("owner_id", person.claimed_by).order("created_at").limit(1).maybeSingle();
  if (!ft) throw new Error("Is person ki apni tree nahi mili. Run supabase-view-other-tree.sql in Supabase.");
  const { data: members } = await supabase.from("tree_members").select("person_id, role").eq("tree_id", ft.id);
  const ids = (members || []).map(m => m.person_id);
  const { data: persons } = ids.length ? await supabase.from("persons").select("*").in("id", ids) : { data: [] };
  const { data: relationships } = await supabase.from("relationships").select("*").eq("tree_id", ft.id);
  return { tree_id: ft.id, members: members || [], persons: persons || [], relationships: relationships || [] };
}
/* claimed_by (= "this person has their own account/tree") can be missing on a person's card when that card is loaded from
   ANOTHER person's tree. Remember every claim we have ever seen, so a card never loses its own-tree link while hopping
   between trees (me -> mummy -> cousin -> cousin's husband -> back to cousin). */
const claimCache = {};
function rememberClaims(list) { (list || []).forEach(q => { if (q && q.id && q.claimed_by) claimCache[q.id] = q.claimed_by; }); }
function healClaims(list) { (list || []).forEach(q => { if (q && q.id && !q.claimed_by && claimCache[q.id]) q.claimed_by = claimCache[q.id]; }); }
async function openPersonTree(id) {
  rememberClaims(state.people); if (treeViewing) rememberClaims(treeViewing.backup.people);
  let p = personById(id);
  if (p && !p.claimed_by && claimCache[id]) p = { ...p, claimed_by: claimCache[id] };
  if (!p || !supabase || !currentUser) return;
  if (p.claimed_by === currentUser.id) { exitTreeView(); return; } // that's me -> back to my own tree
  if (!p.claimed_by) { toast("Is person ki apni tree nahi hai"); return; }
  toast("Opening " + p.name + "'s tree…");
  let data;
  try { data = await fetchPersonTree(p); } catch (e) { toast(e.message || "Couldn't open this tree"); return; }
  const roleById = Object.fromEntries((data.members || []).map(m => [m.person_id, m.role]));
  const people = (data.persons || []).filter(x => !(x.details && x.details.deleted)).map(x => ({
    id: x.id, personCode: x.person_code, name: x.full_name, gender: x.gender, status: x.status, dob: x.dob, mobile: x.mobile, email: x.email,
    avatar_url: x.avatar_url, me: false, claimed_by: x.claimed_by, created_by: x.created_by, privacy: "Family only", nickname: x.nickname,
    showNickname: x.show_nickname, birthPlace: x.birth_place, currentPlace: x.current_place, lifeStatus: x.life_status, details: x.details || {},
    treeRole: roleById[x.id] || "member", external: true
  }));
  healClaims(people); rememberClaims(people);
  let rels = (data.relationships || []).filter(r => r.status !== "removed" && people.some(x => x.id === r.person_a_id) && people.some(x => x.id === r.person_b_id))
    .map(r => ({ id: r.id, from: r.person_a_id, to: r.person_b_id, type: r.relationship_type, status: r.status, tree_id: r.tree_id }));
  /* A claimed person's OWN tree can be empty (or thin) even though the family added links for them in someone else's
     tree (e.g. her daughter, her brother, her parents). In that case use the family tree I already have loaded as the
     source, with HER as the centre: the normal tree rules then show her parents, brother(s) + their wives, husband and
     children, and the tree icon appears on every relative who has parents of their own recorded. */
  let usedFallback = false;
  if (!rels.some(r => r.from === p.id || r.to === p.id)) {
    usedFallback = true;
    const base = treeViewing ? treeViewing.backup : { people: state.people, relationships: state.relationships };
    const known = new Set(people.map(x => x.id));
    (base.people || []).forEach(q => {
      if (known.has(q.id) || (q.details && q.details.deleted)) return;
      people.push({ ...q, me: false, external: true, treeRole: "member" }); known.add(q.id);
    });
    const seen = new Set(rels.map(r => r.id));
    (base.relationships || []).forEach(r => {
      if (r.status !== "removed" && known.has(r.from) && known.has(r.to) && !seen.has(r.id)) { rels.push({ ...r }); seen.add(r.id); }
    });
  }
  healClaims(people);
  if (people.length <= 1) { toast(p.name + " ne abhi apni tree mein koi family member add nahi kiya"); return; }
  if (!treeViewing) treeViewing = { trail: [], backup: { people: state.people, relationships: state.relationships, treeCenterId, treeExpanded, treeScale } };
  treeViewing.trail = treeViewing.trail || [];
  if (treeViewing.ownerId && treeViewing.ownerId !== p.id)
    treeViewing.trail.push({ ownerId: treeViewing.ownerId, ownerName: treeViewing.ownerName, people: state.people, relationships: state.relationships, treeCenterId, treeScale, defaultRules: !!treeViewing.defaultRules });
  treeViewing.defaultRules = usedFallback; // borrowed family data -> show only HER relatives (normal rules), not the whole family
  treeViewing.ownerId = p.id;
  treeViewing.ownerName = p.name;
  state.people = people;
  state.relationships = rels;
  treeExpanded = new Set();
  treeCenterId = p.id;
  treeScale = 1;
  go("tree");
}
function treeViewBack() {
  const t = treeViewing && treeViewing.trail && treeViewing.trail.pop();
  if (!t) { exitTreeView(); return; }
  treeViewing.ownerId = t.ownerId; treeViewing.ownerName = t.ownerName; treeViewing.defaultRules = !!t.defaultRules;
  state.people = t.people; state.relationships = t.relationships;
  treeExpanded = new Set(); treeCenterId = t.treeCenterId; treeScale = t.treeScale || 1;
  go("tree"); requestAnimationFrame(drawTreeConnectors);
}
function exitTreeView(rerender = true) {
  if (!treeViewing) return;
  const b = treeViewing.backup;
  state.people = b.people; state.relationships = b.relationships;
  treeCenterId = b.treeCenterId; treeExpanded = b.treeExpanded; treeScale = b.treeScale;
  treeViewing = null;
  if (rerender) { go("tree"); requestAnimationFrame(drawTreeConnectors); }
}

/* Re-draw ONLY the tree (not the whole app) and keep the view steady:
   - scroll position + zoom are preserved (a full render() rebuilt the canvas, reset scroll and re-centred on "me",
     which is what made the layout "jump" on every ＋ tap)
   - the card you tapped is anchored: it stays under your finger even if the layout re-flows around it. */
function refreshTreeInPlace(anchorKey, r0) {
  const main = document.querySelector("main.content"), oldCv = document.getElementById("treeCanvas");
  if (!main || !oldCv || (location.hash || "").slice(1) !== "tree") { render(); requestAnimationFrame(drawTreeConnectors); return; }
  const sl = oldCv.scrollLeft, st = oldCv.scrollTop;
  main.style.minHeight = main.offsetHeight + "px"; // page must not collapse (and scroll-jump) while we swap the markup
  main.innerHTML = pageView("tree");
  const cv = document.getElementById("treeCanvas");
  if (cv) cv.dataset.centered = "1"; // do NOT re-centre on "me"
  drawTreeConnectors();               // synchronous: sizes the canvas, so scroll can be restored below
  if (cv) {
    cv.scrollLeft = sl; cv.scrollTop = st;
    const el = anchorKey && document.getElementById(anchorKey);
    if (el && r0) {
      const r1 = el.getBoundingClientRect();
      cv.scrollLeft += r1.left - r0.left;
      window.scrollBy(0, r1.top - r0.top);
    }
  }
  main.style.minHeight = "";
}
/* Open this relative's own tree / family branch (what the tree icon did before it became shrink / expand). */
function openFamilyOf(id) {
  const p = personById(id); if (!p) return;
  closeEditProfile();
  const ownTree = !treeViewing?.friend && !!supabase && !!currentUser && !!p.claimed_by && (treeViewing ? true : p.claimed_by !== currentUser.id);
  if (ownTree) openPersonTree(id);
  else if (!treeViewing && (hidesParents(id) || branchView)) openBranch(id);
  else centerTree(id);
}
function toggleTreeExpand(id) {
  const key = nodeElId(id), el = document.getElementById(key), r0 = el ? el.getBoundingClientRect() : null;
  if (treeExpanded.has(id)) treeExpanded.delete(id); else treeExpanded.add(id);
  refreshTreeInPlace(key, r0);
}

function centerTree(id) { branchView = null; treeCenterId = id; treeScale = 1; go("tree"); requestAnimationFrame(drawTreeConnectors); }
/* Live tree search: type part of a name, nickname or Person ID; pick a result to jump to that person
   (Branch view re-centres on them, Chart view opens their family line) and flash their card. */
function treeSearchMatches(val) {
  const q = String(val || "").trim().toLowerCase(); if (!q) return [];
  const tokens = q.split(/\s+/);
  const hay = p => [p.name, p.nickname, p.personCode, p.id].filter(Boolean).join(" ").toLowerCase();
  const startsAt = p => (p.name || "").toLowerCase().startsWith(q) ? 0 : (p.personCode || p.id || "").toLowerCase() === q ? 0 : 1;
  return state.people.filter(p => !(p.details && p.details.deleted) && tokens.every(t => hay(p).includes(t)))
    .sort((a, b) => startsAt(a) - startsAt(b) || String(a.name).localeCompare(String(b.name))).slice(0, 8);
}
function treeSearchInput(val) {
  const box = document.getElementById("treeSearchResults"); if (!box) return;
  if (!String(val || "").trim()) { box.hidden = true; box.innerHTML = ""; return; }
  const list = treeSearchMatches(val);
  const meId = (myself() || me() || {}).id;
  box.innerHTML = list.length ? list.map(p => {
    let rel = ""; try { if (meId) rel = p.id === meId ? "You" : deriveRelationship(meId, p.id).label; } catch (e) {}
    const yr = p.dob ? String(p.dob).slice(0, 4) : "";
    return `<button type="button" class="sr-item" onmousedown="event.preventDefault();treeSearchPick('${esc(p.id)}')">${avatarHTML(p, "sr-av")}<span class="sr-txt"><b>${esc(p.name)}</b><span class="muted">${esc([rel && rel !== "Not connected" ? rel : "", yr, p.personCode || p.id].filter(Boolean).join(" · "))}${p.status === "unclaimed" ? " · Unclaimed" : ""}${kinLine(p) ? `<br>${esc(kinLine(p))}` : ""}</span></span></button>`;
  }).join("") : `<div class="sr-empty muted">Koi match nahi mila</div>`;
  box.hidden = false;
}
function treeSearchKey(e) {
  if (e.key === "Escape") { const b = document.getElementById("treeSearchResults"); if (b) b.hidden = true; e.target.blur(); return; }
  if (e.key === "Enter") { e.preventDefault(); const first = treeSearchMatches(e.target.value)[0]; if (first) treeSearchPick(first.id); else toast("Person not found"); }
}
function treeSearchPick(id) {
  const box = document.getElementById("treeSearchResults"); if (box) box.hidden = true;
  if (!personById(id)) { toast("Person not found"); return; }
  if (treeStyle === "chart") chartGoFamily(id); else centerTree(id);
  flashFoundCard(id);
}
function flashFoundCard(id, tries) {
  tries = tries || 0;
  const el = document.getElementById(nodeElId(id)) || [...document.querySelectorAll(".ch-card")].find(x => x.dataset.id === id);
  if (!el) { if (tries < 12) setTimeout(() => flashFoundCard(id, tries + 1), 100); return; }
  try { el.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" }); } catch (e) {}
  el.classList.add("search-hit"); setTimeout(() => el.classList.remove("search-hit"), 2600);
}
document.addEventListener("click", e => { if (!e.target.closest || !e.target.closest(".top-search-wrap")) { const b = document.getElementById("treeSearchResults"); if (b) b.hidden = true; } });
function treeSearch(val) { const m = treeSearchMatches(val)[0]; if (m) treeSearchPick(m.id); else toast("Person not found"); }
/* ---- Zoom: buttons, two-finger pinch (mobile) and Ctrl+wheel / trackpad pinch (desktop) ----
   The stage is scaled with a transform, and #treeSizer is given the SCALED size, so the canvas always
   scrolls over exactly what is visible (zoomed-in tree is never cut off on the left/top). The point
   between your two fingers stays fixed while zooming. */
const TREE_MIN_SCALE = 0.35, TREE_MAX_SCALE = 2.5;
function syncTreeSize() {
  const stage = document.getElementById("treeStage"), sizer = document.getElementById("treeSizer");
  if (!stage || !sizer) return;
  stage.style.transform = `scale(${treeScale})`;
  sizer.style.width = Math.ceil(stage.offsetWidth * treeScale) + "px";
  sizer.style.height = Math.ceil(stage.offsetHeight * treeScale) + "px";
}
function setTreeScale(next, fx, fy) {
  next = Math.max(TREE_MIN_SCALE, Math.min(TREE_MAX_SCALE, next));
  const canvas = document.getElementById("treeCanvas"), sizer = document.getElementById("treeSizer");
  if (!canvas || !sizer) { treeScale = next; return; }
  if (fx === undefined) { // buttons: zoom around the middle of the visible canvas
    const r = canvas.getBoundingClientRect();
    fx = r.left + r.width / 2; fy = Math.min(Math.max(window.innerHeight / 2, r.top), r.bottom);
  }
  const before = sizer.getBoundingClientRect();
  const px = (fx - before.left) / treeScale, py = (fy - before.top) / treeScale; // point under the fingers, in unscaled tree px
  treeScale = next;
  syncTreeSize();
  const after = sizer.getBoundingClientRect();
  canvas.scrollLeft += (after.left + px * next) - fx;
  window.scrollBy(0, (after.top + py * next) - fy);
}
function treeZoom(n) { setTreeScale(treeScale * n); }
function treeFit() { // whole tree visible on screen
  const canvas = document.getElementById("treeCanvas"), stage = document.getElementById("treeStage");
  if (!canvas || !stage) return;
  treeScale = Math.max(0.2, Math.min(1, (canvas.clientWidth - 48) / Math.max(stage.offsetWidth, 1)));   // Fit may go below the pinch minimum so a wide tree really fits
  syncTreeSize(); canvas.scrollLeft = 0;
}
function treeReset() { treeScale = 1; if (treeFolded.size || treeOpened.size) { treeFolded = new Set(); treeOpened = new Set(); render(); requestAnimationFrame(() => { drawTreeConnectors(); centerTreeOnMe(); }); return; } syncTreeSize(); centerTreeOnMe(); }
function centerTreeOnMe() {
  const canvas = document.getElementById("treeCanvas"), sizer = document.getElementById("treeSizer"), stage = document.getElementById("treeStage");
  if (!canvas || !sizer || !stage) return;
  const couple = coupleFocus();
  const node = (couple && document.getElementById(nodeElId(couple.w))) || stage.querySelector(".branch-node.me"); if (!node) return;
  const midOf = el => { let x = 0, n = el; while (n && n !== stage) { x += n.offsetLeft; n = n.offsetParent; } return x + el.offsetWidth / 2; };
  const hus = couple && document.getElementById(nodeElId(couple.h));
  const mid = hus ? (midOf(node) + midOf(hus)) / 2 : midOf(node);
  canvas.scrollLeft = Math.max(0, sizer.offsetLeft + mid * treeScale - canvas.clientWidth / 2);
  /* Vertical too: the tree is tall, and at 100% on a phone the top-left of the canvas is empty (the oldest
     ancestors sit at the far right), so without this the user lands on a blank area and must zoom out to see it. */
  const r = node.getBoundingClientRect();
  const dy = r.top + r.height / 2 - window.innerHeight / 2;
  if (Math.abs(dy) > 40) window.scrollBy(0, dy);
}
/* Mouse drag-to-pan for the Branch tree (touch keeps native scrolling). A drag never counts as a click on a card/button. */
(function initTreeMousePan() {
  let pan = null, moved = false;
  document.addEventListener("pointerdown", e => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const cv = e.target.closest && e.target.closest("#treeCanvas"); if (!cv) return;
    if (e.target.closest("input,textarea,select,a")) return;
    pan = { x: e.clientX, y: e.clientY, l: cv.scrollLeft, t: cv.scrollTop, wy: window.scrollY, cv }; moved = false;
  });
  window.addEventListener("pointermove", e => {
    if (!pan) return;
    const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
    if (!moved && Math.abs(dx) + Math.abs(dy) > 5) { moved = true; pan.cv.classList.add("grab"); }
    if (moved) {
      pan.cv.scrollLeft = pan.l - dx;
      // The tree grows with its content, so up/down is the PAGE's scroll, not the canvas's: drag moves the page too.
      if (pan.cv.scrollHeight > pan.cv.clientHeight + 1) pan.cv.scrollTop = pan.t - dy; else window.scrollTo(window.scrollX, pan.wy - dy);
      e.preventDefault();
    }
  });
  const end = () => { if (!pan) return; pan.cv.classList.remove("grab"); pan = null; setTimeout(() => { moved = false; }, 0); };
  window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
  document.addEventListener("click", e => { if (moved) { e.stopPropagation(); e.preventDefault(); } }, true);
  document.addEventListener("dragstart", e => { if (e.target.closest && e.target.closest("#treeCanvas")) e.preventDefault(); });
})();
(function initTreePinch() {
  let pinch = null;
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const inCanvas = e => !!(e.target && e.target.closest && e.target.closest("#treeCanvas"));
  document.addEventListener("touchstart", e => {
    if (e.touches.length === 2 && inCanvas(e)) { pinch = { d0: Math.max(dist(e.touches), 1), s0: treeScale }; e.preventDefault(); }
  }, { passive: false });
  document.addEventListener("touchmove", e => {
    if (!pinch) return;
    if (e.touches.length !== 2) return;
    e.preventDefault();
    const fx = (e.touches[0].clientX + e.touches[1].clientX) / 2, fy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    setTreeScale(pinch.s0 * dist(e.touches) / pinch.d0, fx, fy);
  }, { passive: false });
  const end = e => { if (pinch && e.touches.length < 2) pinch = null; };
  document.addEventListener("touchend", end);
  document.addEventListener("touchcancel", end);
  // iOS Safari would otherwise zoom the whole page on pinch
  document.addEventListener("gesturestart", e => { if (inCanvas(e)) e.preventDefault(); });
  document.addEventListener("gesturechange", e => { if (inCanvas(e)) e.preventDefault(); });
  // Plain mouse-wheel scroll over the tree zooms (Ctrl/trackpad-pinch too). Scroll up = zoom in, down = zoom out.
  document.addEventListener("wheel", e => {
    if (!inCanvas(e)) return;
    e.preventDefault();
    // mouse wheels send big steps (deltaMode 0 with ~100, or lines mode); trackpads send small ones
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    const k = (e.ctrlKey || e.metaKey) ? 0.0025 : 0.0015;
    setTreeScale(treeScale * Math.exp(-Math.max(-250, Math.min(250, dy)) * k), e.clientX, e.clientY);
  }, { passive: false });
})();
/* Mobile: ONE finger drags the tree freely in every direction (diagonal too), with a little momentum.
   Native scrolling is switched off on the canvas (touch-action:none) because the browser would otherwise lock
   the gesture to a single axis (the canvas scrolls sideways, the page scrolls up/down). A tap still opens the card. */
(function initTreeTouchPan() {
  if (!document.getElementById("treeTouchCss")) {
    const st = document.createElement("style"); st.id = "treeTouchCss";
    st.textContent = "#treeCanvas{touch-action:none;overscroll-behavior:contain}" +
      "@media(max-width:700px){.tree-controls{flex-wrap:wrap;justify-content:center;gap:6px;max-width:calc(100vw - 16px);box-sizing:border-box}" +
      ".tree-controls button{padding:8px 10px;font-size:13px;white-space:nowrap}}";
    document.head.appendChild(st);
  }
  let g = null, moved = false, raf = 0, vx = 0, vy = 0, lt = 0;
  const inCanvas = e => !!(e.target && e.target.closest && e.target.closest("#treeCanvas"));
  const panBy = (cv, dx, dy) => {
    cv.scrollLeft -= dx;
    if (cv.scrollHeight > cv.clientHeight + 1) cv.scrollTop -= dy; else window.scrollBy(0, -dy);
  };
  document.addEventListener("touchstart", e => {
    cancelAnimationFrame(raf);
    if (e.touches.length !== 1 || !inCanvas(e)) { g = null; return; }
    if (e.target.closest("input,textarea,select")) { g = null; return; }
    const t = e.touches[0];
    g = { x: t.clientX, y: t.clientY, cv: document.getElementById("treeCanvas") }; moved = false; vx = vy = 0; lt = e.timeStamp;
  }, { passive: true });
  document.addEventListener("touchmove", e => {
    if (!g) return;
    if (e.touches.length !== 1) { g = null; return; } // second finger -> pinch handler takes over
    const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 8) return;
    moved = true;
    if (e.cancelable) e.preventDefault();
    const dt = Math.max(e.timeStamp - lt, 1); lt = e.timeStamp;
    vx = dx / dt; vy = dy / dt;
    g.x = t.clientX; g.y = t.clientY;
    panBy(g.cv, dx, dy);
  }, { passive: false });
  const end = () => {
    if (!g) return;
    const cv = g.cv; g = null;
    if (!moved) return;
    setTimeout(() => { moved = false; }, 0);
    let f = 16; vx *= f; vy *= f; // px per frame
    const step = () => {
      if (Math.abs(vx) < 0.4 && Math.abs(vy) < 0.4) return;
      panBy(cv, vx, vy); vx *= 0.94; vy *= 0.94; raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };
  document.addEventListener("touchend", end); document.addEventListener("touchcancel", end);
  // a drag must never count as a tap on a card / button
  document.addEventListener("click", e => { if (moved && inCanvas(e)) { e.stopPropagation(); e.preventDefault(); } }, true);
})();
function treeFocusMe() { // always lands on MY OWN tree, even from someone else's tree / a branch view
  if (treeViewing) exitTreeView(false);
  branchView = null; treeExpanded = new Set(); treeCenterId = me().id; treeScale = 1;
  go("tree"); requestAnimationFrame(() => { drawTreeConnectors(); centerTreeOnMe(); });
}

/* Draw the org-chart style connector lines (branch lines + junction dots)
   between rendered tree nodes, using their actual DOM positions so the
   layout always matches whatever the browser/flexbox produced. */
/* ---- Tree row layout: every family's children sit directly UNDER their own parents ----
   (instead of every generation row being centred as one block). Pure function: takes the measured
   cards of each generation row (top to bottom) and returns an x position for every card.
   Classic "tidy tree": a unit (person + partner) owns a slot as wide as its children need, sits
   centred over them, and sibling families never overlap. */
function computeTreeRowLayout(rows, opts) {
  const GAP = (opts && opts.gap) || 30, UNIT_GAP = (opts && opts.unitGap) || 38;
  const inTree = new Set();
  rows.forEach(r => r.forEach(c => { if (c.pid) inTree.add(c.pid); }));
  const present = id => inTree.has(id);
  const famParents = childId => {
    let ps = parentsOf(childId).filter(present);
    if (ps.length === 1) {
      const sp = spousesOf(ps[0]).find(x => present(x) && !ps.includes(x) && childrenOf(ps[0]).some(c => c !== childId && parentsOf(c).includes(x)));
      if (sp) ps = [ps[0], sp];
    }
    return ps;
  };
  const parentsFor = c => {
    if (c.pid) return famParents(c.pid);
    if (c.ph === "brother" || c.ph === "sister") return famParents(c.target);
    if (c.ph === "son" || c.ph === "daughter") {
      const firstKid = childrenOf(c.target).find(k => present(k));
      if (firstKid) return famParents(firstKid);
      return [c.target, spousesOf(c.target).find(present)].filter(x => x && present(x));
    }
    return [];
  };
  const isParentPh = c => c.ph === "father" || c.ph === "mother";
  const partner1 = (a, b) => // is b the partner of a?
    (a.pid && b.pid && (spousesOf(a.pid).includes(b.pid) || spousesOf(b.pid).includes(a.pid))) ||
    ((b.ph === "husband" || b.ph === "wife") && b.target === a.pid) ||
    (isParentPh(b) && a.pid && parentsOf(b.target).includes(a.pid)) ||
    (isParentPh(a) && b.pid && parentsOf(a.target).includes(b.pid)) ||
    (isParentPh(a) && isParentPh(b) && a.target === b.target);
  const partner = (a, b) => !!a && !!b && (partner1(a, b) || partner1(b, a));

  // 1) units per row (a person + their partner / "Add partner" box)
  const unitsByRow = rows.map(cards => {
    const us = [];
    cards.forEach((c, i) => { const u = us[us.length - 1]; if (u && partner(cards[i - 1], c)) u.cards.push(c); else us.push({ cards: [c], kids: [], parent: null }); });
    if (opts && opts.sortUnits) opts.sortUnits(us);
    us.forEach(u => { u.w = u.cards.reduce((t, c) => t + c.w, 0) + GAP * (u.cards.length - 1); u.pids = u.cards.map(c => c.pid).filter(Boolean); });
    return us;
  });
  // 2) link every unit to the unit of its parents in the row above
  unitsByRow.forEach((us, r) => {
    const next = unitsByRow[r + 1] || [];
    us.forEach(u => next.forEach(k => {
      if (k.parent) return;
      const hit = k.cards.some(c => parentsFor(c).some(p => u.pids.includes(p))) ||
        u.cards.some(c => isParentPh(c) && k.pids.includes(c.target));
      if (hit) { k.parent = u; u.kids.push(k); }
    }));
  });
  // 2b) Marriage between two branches of this same tree (both partners' parents are on screen): bring the two families
  //     next to each other. The partner already linked above stays on the left, the other partner's parents on the right.
  const chainOf = u => { const out = []; for (; u && !out.includes(u); u = u.parent) out.push(u); return out; };
  const moveTo = (list, u, at) => { list.splice(list.indexOf(u), 1); list.splice(at(), 0, u); };
  const crosses = [];
  unitsByRow.forEach((us, r) => (unitsByRow[r + 1] || []).forEach(k => {
    if (!k.parent) return;
    const other = us.find(u => u !== k.parent && k.cards.some(c => parentsFor(c).some(p => u.pids.includes(p))));
    if (!other) return;
    const card = k.cards.find(c => parentsFor(c).some(p => other.pids.includes(p)));
    const a = chainOf(k.parent), b = chainOf(other);
    const i = a.findIndex(u => b.includes(u));
    if (i < 1) return;                       // the two sides have no common ancestor on screen
    const top = a[i], j = b.indexOf(top);
    if (j < 1) return;
    k.cards.splice(k.cards.indexOf(card), 1); k.cards.push(card);
    moveTo(k.parent.kids, k, () => k.parent.kids.length);                        // last among her brothers & sisters
    for (let n = 0; n < i - 1; n++) moveTo(a[n + 1].kids, a[n], () => a[n + 1].kids.length);
    for (let n = 0; n < j - 1; n++) moveTo(b[n + 1].kids, b[n], () => 0);
    moveTo(top.kids, b[j - 1], () => top.kids.indexOf(a[i - 1]) + 1);             // the two branches side by side
    if (opts && opts.sortUnits) [...a.slice(1, i + 1), ...b.slice(1, j)].forEach(u => opts.sortUnits(u.kids));
    crosses.push({ card, chain: b.slice(0, j) });
  }));
  // 3) slot width = widest of (the unit itself, all its children side by side)
  const slot = u => {
    if (u.slot !== undefined) return u.slot;
    u.kidsW = u.kids.length ? u.kids.reduce((t, k) => t + slot(k), 0) + UNIT_GAP * (u.kids.length - 1) : 0;
    return (u.slot = Math.max(u.w, u.kidsW));
  };
  const left = new Map();
  const place = (u, edge) => {
    let x = edge + (slot(u) - u.w) / 2;
    u.cards.forEach(c => { left.set(c.key, x); x += c.w + GAP; });
    let kx = edge + (u.slot - u.kidsW) / 2;
    u.kids.forEach(k => { place(k, kx); kx += k.slot + UNIT_GAP; });
  };
  // 4) place every family tree that starts at a unit without parents, left to right
  unitsByRow.forEach((us, r) => us.forEach(u => {
    if (u.parent) return;
    let edge = 0;
    rows.forEach((cards, rr) => cards.forEach(c => { if (left.has(c.key)) edge = Math.max(edge, left.get(c.key) + c.w + UNIT_GAP); }));
    place(u, edge);
  }));
  // 5) slide the other partner's parent (and the single-child line above) so it sits right over that partner
  crosses.forEach(({ card, chain }) => {
    const movers = [];
    for (const u of chain) { if (u.kids.length > (movers.length ? 1 : 0)) break; movers.push(u); }
    if (!movers.length) return;
    const first = movers[0].cards, last = first[first.length - 1];
    let dx = left.get(card.key) + card.w / 2 - (left.get(first[0].key) + left.get(last.key) + last.w) / 2;
    let lo = -Infinity, hi = Infinity;       // never overlap a neighbour in the same row
    movers.forEach(u => {
      const row = rows.find(r => r.includes(u.cards[0]));
      const from = left.get(u.cards[0].key), to = from + u.w;
      row.filter(c => !u.cards.includes(c)).forEach(c => {
        const x = left.get(c.key);
        if (x < from) lo = Math.max(lo, x + c.w + UNIT_GAP - from);
        else hi = Math.min(hi, x - UNIT_GAP - to);
      });
    });
    if (lo > hi) return;
    dx = Math.min(hi, Math.max(lo, dx));
    movers.forEach(u => u.cards.forEach(c => left.set(c.key, left.get(c.key) + dx)));
  });
  const all = rows.flat();
  const minX = Math.min(...all.map(c => left.get(c.key)));
  const maxX = Math.max(...all.map(c => left.get(c.key) + c.w));
  return { positions: all.map(c => ({ key: c.key, x: left.get(c.key) - minX })), width: maxX - minX };
}
/* Married woman's tree: his family is laid out on the left, hers on the right, so the two never get mixed.
   His brothers & sisters end up left of the husband, hers right of the wife, each set of parents above its own side. */
function computeCoupleRowLayout(rows, couple) {
  const GAP = 30, UNIT_GAP = 38;
  const all = rows.flat();
  const wifeCard = all.find(c => c.pid === couple.w), husCard = all.find(c => c.pid === couple.h);
  const coupleRow = rows.findIndex(r => r.includes(wifeCard));
  if (!wifeCard || !husCard || !rows[coupleRow].includes(husCard)) return computeTreeRowLayout(rows);
  const hers = familyOf(couple.w), his = familyOf(couple.h);
  const isRight = c => {
    if (c.pid) return hers.has(c.pid) && !his.has(c.pid) && c.pid !== couple.h;
    if (c.target === couple.w) return ["father", "mother", "brother", "sister"].includes(c.ph);   // "+ Add" boxes
    return hers.has(c.target) && !his.has(c.target);
  };
  const ghost = { ...wifeCard, key: "__wife" };   // lets her parents centre over her + her brothers & sisters
  const leftRows = rows.map(r => r.filter(c => !isRight(c)));
  const rightRows = rows.map((r, i) => i === coupleRow ? [ghost, ...r.filter(isRight)] : r.filter(isRight));
  // in every row the direct line (husband, his father...) sits at the inner edge: rightmost on the left side, leftmost on the right
  const order = (line, dir) => units => {
    units.forEach(u => {
      const w = u.cards.findIndex(c => c.pid === couple.w), h = u.cards.findIndex(c => c.pid === couple.h);
      if (w >= 0 && h >= 0 && w < h) { const [wc] = u.cards.splice(w, 1); u.cards.splice(h, 0, wc); }   // husband left, wife right
    });
    const rank = u => u.cards.some(c => c.pid && line.has(c.pid)) ? dir : 0;
    units.sort((a, b) => rank(a) - rank(b));
  };
  const solve = (rr, line, dir) => {
    if (!rr.some(r => r.length)) return new Map();
    return new Map(computeTreeRowLayout(rr, { sortUnits: order(line, dir) }).positions.map(p => [p.key, p.x]));
  };
  const L = solve(leftRows, lineOf(couple.h), 1), R = solve(rightRows, lineOf(couple.w), -1);
  const centre = (L.get(husCard.key) + L.get(wifeCard.key) + wifeCard.w) / 2;
  const upper = i => i < coupleRow;
  // his parents and elders stay on the left of the couple's centre line
  let over = 0;
  leftRows.forEach((r, i) => { if (upper(i)) r.forEach(c => { over = Math.max(over, L.get(c.key) + c.w - (centre - UNIT_GAP / 2)); }); });
  leftRows.forEach((r, i) => { if (upper(i)) r.forEach(c => L.set(c.key, L.get(c.key) - over)); });
  // her side: brothers & sisters start right after her; parents and elders stay on the right of the centre line
  const base = L.get(wifeCard.key) - R.get(ghost.key);
  let low = base, high = base;
  rows.forEach((_, i) => {
    const mine = rightRows[i].filter(c => c !== ghost);
    if (!mine.length) return;
    const min = Math.min(...mine.map(c => R.get(c.key)));
    const edge = leftRows[i].length ? Math.max(...leftRows[i].map(c => L.get(c.key) + c.w)) + UNIT_GAP : -Infinity;
    if (upper(i)) high = Math.max(high, edge - min, centre + UNIT_GAP / 2 - min);
    else low = Math.max(low, edge - min);
  });
  const x = new Map(L);
  rightRows.forEach((r, i) => r.forEach(c => { if (c !== ghost) x.set(c.key, R.get(c.key) + (upper(i) ? high : low)); }));
  const minX = Math.min(...all.map(c => x.get(c.key)));
  const maxX = Math.max(...all.map(c => x.get(c.key) + c.w));
  return { positions: all.map(c => ({ key: c.key, x: x.get(c.key) - minX })), width: maxX - minX };
}
function layoutTreeRows(stage) {
  const rowEls = [...stage.querySelectorAll(":scope > .gen")];
  if (!rowEls.length) return;
  const elToPid = new Map(state.people.map(p => [nodeElId(p.id), p.id]));
  rowEls.forEach(row => {
    row.style.cssText = "";
    [...row.children].forEach(el => {
      if (el.dataset.basePos === undefined) el.dataset.basePos = el.style.position || "";
      el.style.position = el.dataset.basePos; el.style.left = ""; el.style.top = ""; el.style.flex = "";
    });
  });
  const rows = rowEls.map(row => [...row.children].map(el => ({ el, key: el.id, pid: elToPid.get(el.id) || null, ph: el.dataset.ph || null, target: el.dataset.target || null, w: el.offsetWidth, h: el.offsetHeight })));
  const couple = coupleFocus();
  const res = couple ? computeCoupleRowLayout(rows, couple) : computeTreeRowLayout(rows);
  const posOf = new Map(res.positions.map(p => [p.key, p.x]));
  rowEls.forEach((row, i) => {
    const cs = getComputedStyle(row), pad = parseFloat(cs.paddingBottom) || 0;
    const maxH = Math.max(...rows[i].map(c => c.h));
    row.style.display = "block"; row.style.position = "relative"; row.style.width = res.width + "px";
    row.style.height = (cs.boxSizing === "border-box" ? maxH + pad : maxH) + "px";
    rows[i].forEach(c => { c.el.style.position = "absolute"; c.el.style.top = "0"; c.el.style.left = posOf.get(c.key) + "px"; c.el.style.flex = "none"; });
  });
}
function drawTreeConnectors() {
  const stage = document.getElementById("treeStage");
  const svg = document.getElementById("treeLines");
  if (!stage || !svg) return;
  layoutTreeRows(stage);
  const ROY = royalOn();
  const LINE = ROY ? "#c9962f" : (currentTheme() === "dark" ? "#6f6480" : "#c9bfa8"), DOT = ROY ? "#e3a63d" : (currentTheme() === "dark" ? "#d9c6f3" : "#4a2e6b");
  const get = key => document.getElementById(nodeElId(key));
  // IMPORTANT: .gen rows are position:relative, so offsetLeft/offsetTop are relative to the ROW,
  // not the stage. Walk the offsetParent chain so every coordinate is relative to the stage.
  const rect = el => {
    let x = 0, y = 0, n = el;
    while (n && n !== stage) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
    return { x, y, w: el.offsetWidth, h: el.offsetHeight };
  };
  const mean = arr => arr.reduce((s, v) => s + v, 0) / arr.length;
  const parts = [];
  const dot = (x, y) => parts.push(`<circle cx="${x}" cy="${y}" r="4" fill="${DOT}"${ROY ? ' stroke="#b8811f" stroke-width="1.5"' : ""}/>`);
  const line = (x1, y1, x2, y2) => parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${LINE}" stroke-width="2"/>`);

  // 1) spouse links (real + "Add Husband/Wife" placeholder), dot in the middle of the link
  const pairs = [];
  state.people.forEach(p => {
    if (!get(p.id)) return;
    spousesOf(p.id).forEach(s => { if (get(s)) pairs.push([p.id, s]); });
    if (treeExpanded.has(p.id) && !spousesOf(p.id).length) {
      const ph = placeholderId(p.gender === "Female" ? "husband" : "wife", p.id);
      if (get(ph)) pairs.push([p.id, ph]);
    }
  });
  const seenPairs = new Set();
  const gapOf = (a, b) => { // couple gap geometry, or null if the two cards are not side by side
    const ra = rect(a), rb = rect(b);
    const L = ra.x < rb.x ? ra : rb, R = ra.x < rb.x ? rb : ra;
    if (Math.abs(L.y - R.y) > 6) return null;
    const x1 = L.x + L.w, x2 = R.x;
    if (x2 - x1 > 90) return null;
    return { x1, x2, mid: (x1 + x2) / 2, y: L.y + L.h / 2 };
  };
  pairs.forEach(([a, b]) => {
    const k = [a, b].sort().join("|");
    if (seenPairs.has(k)) return;
    seenPairs.add(k);
    const g = gapOf(get(a), get(b));
    if (!g) return;
    line(g.x1, g.y, g.x2, g.y);
    dot(g.mid, g.y);
  });

  // 2) parent(s) -> child units. Every child's OWN parents connect to THAT child's top-centre
  //    (never to the middle of the husband+wife couple).
  const units = new Map();
  const addUnit = (parentKeys, kidKey) => {
    const keys = [...new Set(parentKeys)].filter(get);
    if (!keys.length || !get(kidKey)) return;
    const k = [...keys].sort().join("|");
    if (!units.has(k)) units.set(k, { parents: keys, kids: new Set() });
    units.get(k).kids.add(kidKey);
  };
  // Siblings must share ONE bus line. If only one parent is recorded for this child but that parent's
  // spouse is also on screen and they share another child, treat the couple as the parent unit.
  const familyKeys = (childId, keys) => {
    keys = keys.filter(get);
    if (keys.length === 1) {
      const sp = spousesOf(keys[0]).find(s => get(s) && !keys.includes(s) &&
        childrenOf(keys[0]).some(c => c !== childId && parentsOf(c).includes(s)));
      if (sp) keys = [keys[0], sp];
    }
    return keys;
  };
  state.people.forEach(p => {
    if (!get(p.id)) return;
    let keys = familyKeys(p.id, parentsOf(p.id));
    if (treeExpanded.has(p.id)) ["father", "mother"].forEach(t => { const ph = placeholderId(t, p.id); if (get(ph)) keys.push(ph); });
    addUnit(keys, p.id);
  });
  treeExpanded.forEach(id => {
    if (!get(id)) return;
    // "Add Brother/Sister" boxes hang off the SAME parent bus as the person's real siblings
    const sibPhs = ["brother", "sister"].map(t => placeholderId(t, id)).filter(get);
    if (sibPhs.length) { const fk = familyKeys(id, parentsOf(id)); sibPhs.forEach(k => addUnit(fk, k)); }
    const kidPhs = ["son", "daughter"].map(t => placeholderId(t, id)).filter(get);
    if (!kidPhs.length) return;
    const firstKid = childrenOf(id).find(c => get(c));
    let parentKeys;
    if (firstKid) parentKeys = parentsOf(firstKid); // join the existing family bus instead of drawing a second one
    else { const sp = spousesOf(id).find(s => get(s)); parentKeys = sp ? [id, sp] : [id]; }
    kidPhs.forEach(k => addUnit(parentKeys, k));
  });

  const info = [];
  units.forEach(u => {
    const pr = u.parents.map(k => rect(get(k)));
    const kr = [...u.kids].map(k => ({ r: rect(get(k)) }));
    const pBottom = Math.max(...pr.map(r => r.y + r.h));
    const kTop = Math.min(...kr.map(o => o.r.y));
    if (kTop <= pBottom) return;
    let dropX, startY, bottomStart = false;
    if (u.parents.length === 2 && gapOf(get(u.parents[0]), get(u.parents[1]))) {
      const g = gapOf(get(u.parents[0]), get(u.parents[1]));
      dropX = g.mid; startY = g.y; // from the dot between the two parents
      const pk = [u.parents[0], u.parents[1]].sort().join("|");
      if (!seenPairs.has(pk)) { seenPairs.add(pk); line(g.x1, g.y, g.x2, g.y); dot(g.mid, g.y); } // two parents shown side by side but not linked as spouses: still draw the couple link so the line doesn't start from thin air
    } else if (u.parents.length === 1) {
      const pk = u.parents[0];
      const pair = pairs.find(([a, b]) => a === pk || b === pk);
      const g = pair ? gapOf(get(pair[0]), get(pair[1])) : null;
      if (g) { dropX = g.mid; startY = g.y; }
      else { dropX = pr[0].x + pr[0].w / 2; startY = pBottom; bottomStart = true; }
    } else {
      dropX = mean(pr.map(r => r.x + r.w / 2)); startY = pBottom; bottomStart = true;
    }
    const kx = kr.map(o => o.r.x + o.r.w / 2);
    info.push({ dropX, startY, bottomStart, kids: kr, pBottom, kTop, minX: Math.min(dropX, ...kx), maxX: Math.max(dropX, ...kx) });
  });
  // ---- Every family unit (a couple + THEIR children) gets its own bus line ("lane"). ----
  // Lanes are ordered so that as few lines as possible cross each other, and any crossing that is
  // still unavoidable is drawn as a small "hop" so it never looks like two families are joined.
  info.forEach((u, i) => { u.uid = i; u.straight = u.kids.length === 1 && Math.abs(u.maxX - u.minX) < 1.5; });
  const laneGroups = {};
  info.filter(u => !u.straight).forEach(u => { const k = u.pBottom + "|" + u.kTop; (laneGroups[k] = laneGroups[k] || []).push(u); });
  Object.values(laneGroups).forEach(assignConnectorLanes);

  const H = [], V = [], dots = [];
  info.forEach(u => {
    if (u.bottomStart) dots.push([u.dropX, u.startY]);
    if (u.straight) { // one child straight below its parents: no bus needed
      const o = u.kids[0], cx = o.r.x + o.r.w / 2;
      V.push({ x: cx, y1: u.startY, y2: o.r.y, uid: u.uid }); dots.push([cx, o.r.y]);
      return;
    }
    const busY = u.pBottom + (u.kTop - u.pBottom) * (u.lane + 1) / (u.laneCount + 1);
    V.push({ x: u.dropX, y1: u.startY, y2: busY, uid: u.uid });
    if (u.minX < u.maxX) H.push({ y: busY, x1: u.minX, x2: u.maxX, uid: u.uid });
    u.kids.forEach(o => { const cx = o.r.x + o.r.w / 2; V.push({ x: cx, y1: busY, y2: o.r.y, uid: u.uid }); dots.push([cx, o.r.y]); });
  });
  H.forEach(h => line(h.x1, h.y, h.x2, h.y));
  const HOP = 5;
  V.forEach(v => {
    const cuts = H.filter(h => h.uid !== v.uid && h.y > v.y1 + HOP + 2 && h.y < v.y2 - HOP - 2 && v.x > h.x1 + 3 && v.x < h.x2 - 3).map(h => h.y).sort((a, b) => a - b);
    let d = `M ${v.x} ${v.y1}`;
    cuts.forEach(y => { d += ` V ${y - HOP} A ${HOP} ${HOP} 0 0 1 ${v.x} ${y + HOP}`; });
    d += ` V ${v.y2}`;
    parts.push(`<path d="${d}" fill="none" stroke="${LINE}" stroke-width="2"/>`);
  });
  dots.forEach(([x, y]) => dot(x, y));

  svg.setAttribute("width", stage.scrollWidth);
  svg.setAttribute("height", stage.scrollHeight);
  svg.innerHTML = parts.join("");
  syncTreeSize();
  const cv = document.getElementById("treeCanvas");
  if (cv && cv.dataset.centered !== "1") { cv.dataset.centered = "1"; centerTreeOnMe(); } // first draw: bring "me" into view (matters on phones)
}
/* Choose the vertical order (lane) of the family bus lines inside one parent-row/child-row gap.
   Tries every order (up to 7 families) and keeps the one with the fewest line crossings. */
function assignConnectorLanes(list) {
  list.sort((a, b) => a.minX - b.minX);
  const EPS = 0.5;
  const overlap = (a, b) => !(a.maxX + 14 < b.minX || a.minX - 14 > b.maxX);
  const inside = (x, u) => x > u.minX + EPS && x < u.maxX - EPS;
  const crossCost = (a, b) => { // a's bus is ABOVE b's bus
    let c = 0;
    a.kids.forEach(o => { if (inside(o.r.x + o.r.w / 2, b)) c++; }); // a child drop of a passes b's bus
    if (inside(b.dropX, a)) c++;                                     // b's parent drop passes a's bus
    return c;
  };
  const layout = order => {
    const lane = new Map(); let cost = 0, maxLane = 0;
    order.forEach((u, i) => {
      let l = 0;
      for (let j = 0; j < i; j++) { const v = order[j]; if (overlap(u, v)) { l = Math.max(l, lane.get(v) + 1); cost += crossCost(v, u); } }
      lane.set(u, l); if (l > maxLane) maxLane = l;
    });
    return { lane, maxLane, cost: cost * 100 + maxLane };
  };
  let best = layout(list);
  if (list.length > 1 && list.length <= 7) {
    const perm = (arr, k) => {
      if (k === arr.length) { const r = layout(arr); if (r.cost < best.cost) best = r; return; }
      for (let i = k; i < arr.length; i++) { [arr[k], arr[i]] = [arr[i], arr[k]]; perm(arr, k + 1); [arr[k], arr[i]] = [arr[i], arr[k]]; }
    };
    perm(list.slice(), 0);
  }
  list.forEach(u => { u.lane = best.lane.get(u); u.laneCount = best.maxLane + 1; });
}
window.addEventListener("resize", () => { if ((location.hash || "").slice(1) === "tree") drawTreeConnectors(); });
// web fonts (Fraunces/Inter) load late and change text metrics -> re-measure so cards and connector lines stay aligned
if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener("loadingdone", () => { if ((location.hash || "").slice(1) === "tree") drawTreeConnectors(); });
// phone rotation / address-bar show-hide
window.addEventListener("orientationchange", () => setTimeout(() => { if ((location.hash || "").slice(1) === "tree") drawTreeConnectors(); }, 250));

/* ---------------- add person — creates real graph edges ---------------- */
function add() {
  const opts = state.people.map(p => `<option value="${p.id}" ${p.id === me().id ? "selected" : ""}>${esc(p.name)} — ${esc(p.personCode || p.id)}</option>`).join("");
  return `<div class="page-head"><h2>Add Family Member</h2><p class="muted">Connect an existing person by Unique ID, or create a new profile and link it into the family graph with a real relationship edge.</p></div>
  <div class="card form">
    <div class="field"><label>Unique Person ID</label><input id="pid" placeholder="e.g. P-10004"></div>
    <button class="secondary" style="justify-self:start" onclick="findPerson()">Search Existing Person</button>
  </div>
  <div class="card form">
    <h3>Create New Person</h3>
    <div class="field"><label>Name</label><input id="pname" placeholder="Full name"></div>
    <div class="field"><label>Gender</label><select id="pgender"><option>Male</option><option>Female</option><option>Other</option></select></div>
    <div class="field"><label>Mobile</label><input id="pmobile" placeholder="Optional"></div>
    <hr class="divider">
    <div class="field"><label>Add as</label><select id="prel">
      <option value="parent">Parent of…</option><option value="child">Child of…</option>
      <option value="spouse">Spouse of…</option><option value="sibling">Sibling of…</option>
    </select></div>
    <div class="field"><label>Relative to</label><select id="prelto">${opts}</select></div>
    <button class="primary" style="justify-self:start" onclick="createPerson()">Create Person &amp; Link</button>
  </div>`;
}
async function findPerson() {
  const id = document.getElementById("pid").value.trim();
  const p = state.people.find(x => x.id === id) || (supabase ? (await supabase.from('persons').select('*').eq('person_code',id).maybeSingle()).data : null);
  if (p) { const personId=p.id; if(supabase) { const {error}=await supabase.from('connection_requests').insert({tree_id:state.treeId,requested_by:currentUser.id,person_id:personId}); if(error) return toast(error.message); } toast(`${p.name || p.full_name} found — connection request created`); await loadProductionState(currentUser); render(); }
  else toast("Person not found");
}
function createPerson() {
  if (!canEditTree()) { toast("Only this tree's owner or admins can add people"); return; }
  const name = document.getElementById("pname").value.trim();
  if (!name) { toast("Enter a name"); return; }
  const id = crypto.randomUUID();
  const gender = document.getElementById("pgender").value;
  const mode = document.getElementById("prel").value;
  const relTo = document.getElementById("prelto").value;
  state.people.push({ id, personCode: "P-" + Math.floor(10000 + Math.random() * 89999), name, gender, status: "unclaimed", mobile: document.getElementById("pmobile").value || undefined, created_by: currentUser?.id });

  // acceptance tests 4/5: adding a parent/spouse/child updates the graph on both sides
  if (mode === "parent") addEdge(id, relTo, "parent");
  else if (mode === "child") addEdge(relTo, id, "parent");
  else if (mode === "spouse") addEdge(relTo, id, "spouse");
  else if (mode === "sibling") parentsOf(relTo).forEach(parentId => addEdge(parentId, id, "parent"));

  save();
  toast(`Unclaimed profile created: ${id} — linked to the family graph`);
  treeCenterId = id;
  go("people");
}

/* ---------------- Add Relative — rich form (photo, contact, life details) ---------------- */
function openAddRelative(targetId, typeKey, mode) {
  if (!canAddRelativeTo(targetId)) { toast("Only this tree's owner or admins can add relatives to other people"); return; }
  if ((RELATION_TYPES[typeKey] || {}).edgeType === "sibling" && !parentsOf(targetId).length) { toast("Brother/Sister add karne ke liye pehle parents (Father/Mother) add karein"); return; }
  addRelativeTargetId = targetId;
  addRelativeTypeKey = typeKey;
  addRelativeMode = mode === "existing" || mode === "uid" ? mode : "new";
  arFoundPerson = null;
  addRelativePhotoFile = null;
  addRelativePersonId = crypto.randomUUID();
  go("addRelative");
  if (addRelativeMode === "existing") refreshExistingOptions();
  if (addRelativeMode === "uid") document.getElementById("arUid")?.focus();
}

/* ---- "Add Relative" wizard (opened from the profile popup after tapping a card) ----
   Step 1: choose the relation (Father, Mother, Husband, Wife, Brother, Sister, Son, Daughter) — impossible ones are disabled.
   Step 2: choose how to add (New member / From tree / By Unique ID). Then the normal add form opens. */
const ADD_REL_ORDER = ["father", "mother", "husband", "wife", "brother", "sister", "son", "daughter"];
const ADD_REL_ICON = { father: "👨", mother: "👩", husband: "🤵", wife: "👰", brother: "👦", sister: "👧", son: "👶", daughter: "👶" };
let arWizard = { id: null, rel: null };
/* Which relations may be added to this person? Returns { key: reason } for every DISABLED one (enabled ones are absent). */
function relationBlockers(id) {
  const p = personById(id), out = {}; if (!p) return out;
  const pars = parentsOf(id).map(personById).filter(Boolean);
  const nm = x => esc(x.name);
  const dad = pars.find(x => x.gender === "Male"), mom = pars.find(x => x.gender === "Female");
  if (dad) out.father = "Already added: " + nm(dad);
  else if (pars.length >= 2) out.father = "Parents already added";
  if (mom) out.mother = "Already added: " + nm(mom);
  else if (pars.length >= 2) out.mother = "Parents already added";
  const sps = spousesOf(id).map(personById).filter(Boolean);
  if (p.gender === "Male") out.husband = "Male ke liye Husband nahi";
  else if (sps.length) out.husband = "Already added: " + nm(sps[0]);
  if (p.gender === "Female") out.wife = "Female ke liye Wife nahi";
  else if (sps.length) out.wife = "Already added: " + nm(sps[0]);
  if (!pars.length) { out.brother = "Pehle Father/Mother add karein"; out.sister = "Pehle Father/Mother add karein"; }
  return out;
}
function openAddRelativeWizard(id, step) {
  const p = personById(id); if (!p) return;
  if (!canAddRelativeTo(id)) { toast("Only this tree's owner or admins can add relatives to other people"); return; }
  if (arWizard.id !== id) arWizard = { id, rel: null };
  profileModalOrigin = "view"; profileModalLocked = false;
  const back = `<button type="button" class="ghost" onclick="openProfilePopup('${esc(id)}')">← Profile</button>`;
  if (step === 2 && arWizard.rel) {
    const t = RELATION_TYPES[arWizard.rel], cand = existingCandidates(id, arWizard.rel).length;
    const opts = [
      ["new", "➕", "New member", "Naya profile banayein"],
      ["existing", "👥", "From tree", cand ? "Tree me pehle se maujood vyakti chunein" : "Koi eligible member nahi", !cand],
      ["uid", "🔎", "By Unique ID", state.joined ? "Join approve hone ke baad" : "Unique ID (Person ID) se link karein", !!state.joined]
    ];
    profileModalShell(`<div class="modal-head"><h3>${esc(t.label)} add karein</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
      <div class="modal-body"><p class="muted" style="margin:0">${esc(p.name)} ka <b>${esc(t.label)}</b> kaise add karna hai?</p>
        <div class="ar-grid one">${opts.map(([k, ic, lb, sub, off], i) => `<label class="ar-opt${off ? " off" : ""}"><input type="radio" name="arHow" value="${k}" ${off ? "disabled" : i === 0 ? "checked" : ""}><span class="ar-ic">${ic}</span><span><b>${lb}</b><small>${sub}</small></span></label>`).join("")}</div>
      </div>
      <div class="actions modal-foot"><button type="button" class="ghost" onclick="openAddRelativeWizard('${esc(id)}',1)">← Back</button>
        <button type="button" class="primary" onclick="addRelativeWizardGo()">Next →</button></div>`);
    return;
  }
  const blocked = relationBlockers(id);
  if (arWizard.rel && blocked[arWizard.rel]) arWizard.rel = null;
  profileModalShell(`<div class="modal-head"><h3>➕ Add Relative</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="modal-body"><p class="muted" style="margin:0"><b>${esc(p.name)}</b> ka kaun add karna hai?</p>
      <div class="ar-grid">${ADD_REL_ORDER.map(k => { const why = blocked[k], t = RELATION_TYPES[k];
        return `<label class="ar-opt${why ? " off" : ""}"><input type="radio" name="arRel" value="${k}" ${why ? "disabled" : ""} ${arWizard.rel === k ? "checked" : ""} onchange="arPickRel(this.value)"><span class="ar-ic">${ADD_REL_ICON[k]}</span><span><b>${t.label}</b>${why ? `<small>${why}</small>` : ""}</span></label>`; }).join("")}</div>
    </div>
    <div class="actions modal-foot">${back}<button type="button" id="arNext" class="primary" ${arWizard.rel ? "" : "disabled"} onclick="addRelativeWizardNext()">Next →</button></div>`);
}
function arPickRel(k) { arWizard.rel = k; const b = document.getElementById('arNext'); if (b) b.disabled = false; }
function addRelativeWizardNext() {
  const k = document.querySelector('input[name="arRel"]:checked')?.value;
  if (!k) { toast("Pehle relation chunein"); return; }
  if (relationBlockers(arWizard.id)[k]) { toast("Ye relation abhi add nahi ho sakta"); return; }
  arWizard.rel = k;
  openAddRelativeWizard(arWizard.id, 2);
}
function addRelativeWizardGo() {
  const how = document.querySelector('input[name="arHow"]:checked')?.value || "new";
  const { id, rel } = arWizard; if (!id || !rel) return;
  closeEditProfile();
  openAddRelative(id, rel, how);
}
function pickAddRelativePhoto() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/webp,image/gif";
  input.onchange = () => {
    const file = input.files && input.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) { toast("Please choose an image file"); return; }
    if (file.size > 5 * 1024 * 1024) { toast("Image must be under 5MB"); return; }
    addRelativePhotoFile = file;
    const preview = document.getElementById("arPhotoPreview");
    if (preview) preview.innerHTML = `<img src="${URL.createObjectURL(file)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`;
  };
  input.click();
}
function addRelative() {
  const target = personById(addRelativeTargetId) || me();
  const t = RELATION_TYPES[addRelativeTypeKey] || RELATION_TYPES.son;
  const isSpouseRel = t.edgeType === "spouse";
  const gOpt = v => `<option value="${v}" ${t.gender === v ? "selected" : ""}>${v}</option>`;
  return `<div class="page-head"><h2>Add ${esc(t.label)} to ${esc(target.name)}</h2><p class="muted">Fill in what you know — you can always add more later.</p></div>
  <div class="card form">
    <div class="field"><label>Who do you want to add?</label>
      <div class="view-switch" id="arModeSwitch">
        <button type="button" data-mode="new" class="${addRelativeMode === 'new' ? 'active' : ''}" onclick="setAddRelativeMode('new')">➕ New member</button>
        <button type="button" data-mode="existing" class="${addRelativeMode === 'existing' ? 'active' : ''}" onclick="setAddRelativeMode('existing')">👥 From tree</button>
        <button type="button" data-mode="uid" class="${addRelativeMode === 'uid' ? 'active' : ''}" onclick="setAddRelativeMode('uid')">🔎 Add by Unique ID</button>
      </div>
    </div>
    <div class="field"><label>Relationship type</label>
      <select id="arRelType" onchange="arRelTypeChanged()">${Object.entries(RELATION_TYPES).map(([k, v]) => `<option value="${k}" ${k === addRelativeTypeKey ? "selected" : ""}>${v.label}</option>`).join("")}</select>
    </div>
  </div>
  <div id="arNewWrap" style="${addRelativeMode === 'new' ? '' : 'display:none'}">
  <div class="card form">
    <div style="display:flex;align-items:center;gap:14px;margin-bottom:6px">
      <div id="arPhotoPreview" onclick="pickAddRelativePhoto()" style="width:64px;height:64px;border-radius:50%;background:var(--sand,#f1e9d8);display:flex;align-items:center;justify-content:center;cursor:pointer;font-size:22px;color:var(--muted,#8a8478);flex-shrink:0">+</div>
      <button class="ghost" onclick="pickAddRelativePhoto()">Add a profile picture</button>
    </div>
    <div class="field"><label>First Name *</label><input id="arFirst" placeholder="First name"></div>
    <div class="field"><label>Middle Name</label><input id="arMiddle" placeholder="Optional"></div>
    <div class="field"><label>Surname *</label><input id="arSurname" placeholder="Surname" value="${esc((target.name || "").split(" ").slice(-1)[0] || "")}"></div>
    <div class="field"><label>Gender</label><select id="arGender">${gOpt("Male")}${gOpt("Female")}${gOpt("Other")}</select></div>
    <div class="field"><label>Married</label><select id="arMarried"><option value="" ${isSpouseRel ? "" : "selected"}>— Select —</option><option value="yes" ${isSpouseRel ? "selected" : ""}>Married</option><option value="no">Unmarried</option></select></div>
    <div class="field"><label>Nickname</label><input id="arNickname" placeholder="Optional"></div>
    <div class="field" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="arShowNick" style="width:auto"><label style="margin:0">Display nickname on tree instead of full name</label></div>
    <div class="field"><label>Email ID</label><input id="arEmail" type="email" placeholder="Optional"></div>
    <div class="field"><label>Phone Number</label><input id="arPhone" placeholder="+91 98XXXXXXXX"></div>
    <div class="field"><label>Status</label>
      <div style="display:flex;gap:16px">
        <label style="display:flex;align-items:center;gap:6px;margin:0"><input type="radio" name="arStatus" value="living" checked style="width:auto">Living</label>
        <label style="display:flex;align-items:center;gap:6px;margin:0"><input type="radio" name="arStatus" value="deceased" style="width:auto">Deceased</label>
      </div>
    </div>
    <div class="field"><label>Birth Date</label><input id="arDob" type="date"></div>
    <div class="field"><label>Birth Place</label><input id="arBirthPlace" placeholder="Optional"></div>
    <div class="field"><label>Current Place</label><input id="arCurrentPlace" placeholder="Optional"></div>
    <div class="field"><label>State</label>${stateSelectHTML("arState", "", "ar")}</div>
    <div class="field"><label>City</label>${cityFieldHTML("ar", "")}</div>
  </div>
  <div class="card">
    <details id="arMarriageBox" ${isSpouseRel ? "open" : ""}><summary>💍 Marriage Details</summary>
      <div class="form" style="margin-top:10px">
        <div class="field"><label>Spouse name</label><input id="arMarriageSpouse" placeholder="Optional" value="${isSpouseRel ? esc(target.name || "") : ""}"></div>
        <div class="field"><label>Marriage date</label><input id="arMarriageDate" type="date"></div>
      </div>
    </details>
    <details><summary>📖 Education History</summary>
      <div class="form" style="margin-top:10px">
        <div class="field"><label>Degree / qualification</label><input id="arEduDegree" placeholder="Optional"></div>
        <div class="field"><label>Institute</label><input id="arEduInstitute" placeholder="Optional"></div>
      </div>
    </details>
    <details><summary>💼 Work History</summary>
      <div class="form" style="margin-top:10px">
        <div class="field"><label>Company / occupation</label><input id="arWorkCompany" placeholder="Optional"></div>
        <div class="field"><label>Role</label><input id="arWorkRole" placeholder="Optional"></div>
      </div>
    </details>
    <details><summary>❤️ Medical History</summary>
      <div class="form" style="margin-top:10px">
        <div class="field"><label>Notes</label><input id="arMedicalNotes" placeholder="Optional"></div>
      </div>
    </details>
    <details><summary>📋 Community Details</summary>
      <div class="form" style="margin-top:10px">
        <div class="field"><label>Caste / community</label><input id="arCommunityCaste" placeholder="Optional"></div>
        <div class="field"><label>Gotra</label><input id="arCommunityGotra" placeholder="Optional"></div>
      </div>
    </details>
    <details><summary>📞 Social Media</summary>
      <div class="form" style="margin-top:10px">
        <div class="field"><label>Facebook / Instagram handle</label><input id="arSocialHandle" placeholder="Optional"></div>
      </div>
    </details>
  </div>
  </div>
  <div id="arExistingWrap" style="${addRelativeMode === 'existing' ? '' : 'display:none'}">
    <div class="card form">
      <div class="field"><label>Select member from tree *</label><select id="arExistingPerson"></select></div>
      <p class="muted" id="arExistingHint" style="font-size:13px"></p>
    </div>
  </div>
  <div id="arUidWrap" style="${addRelativeMode === 'uid' ? '' : 'display:none'}">
    <div class="card form">
      <div class="field"><label>Unique ID of the existing profile *</label>
        <div style="display:flex;gap:8px"><input id="arUid" placeholder="e.g. P-10004" autocomplete="off" style="flex:1" onkeydown="if(event.key==='Enter'){event.preventDefault();searchRelativeByUid()}">
        <button type="button" class="secondary" onclick="searchRelativeByUid()">🔎 Search</button></div>
      </div>
      <p class="muted" style="font-size:13px">Profile already bana hua hai? Uski Unique ID (Person ID) daalo — naya profile nahi banega, bas link hoga.</p>
      <div id="arUidResult"></div>
    </div>
  </div>
  <div class="actions" style="margin-top:14px">
    <button class="ghost" onclick="go('tree')">Cancel</button>
    <button class="primary" onclick="saveAddRelative()">${addRelativeMode === 'new' ? 'Add Relative' : 'Link Member'}</button>
  </div>`;
}
function descendantsOf(id) {
  const out = new Set(); const stack = [...childrenOf(id)];
  while (stack.length) { const c = stack.pop(); if (out.has(c)) continue; out.add(c); childrenOf(c).forEach(x => stack.push(x)); }
  return out;
}
function ancestorsOf(id) {
  const out = new Set(); const stack = [...parentsOf(id)];
  while (stack.length) { const c = stack.pop(); if (out.has(c)) continue; out.add(c); parentsOf(c).forEach(x => stack.push(x)); }
  return out;
}
function existingCandidates(targetId, typeKey) {
  const t = RELATION_TYPES[typeKey] || RELATION_TYPES.son;
  const desc = descendantsOf(targetId), anc = ancestorsOf(targetId);
  return state.people.filter(p => {
    if (p.id === targetId) return false;
    if (t.edgeType === "spouse") return !spousesOf(targetId).includes(p.id);
    if (t.edgeType === "parent") return !parentsOf(targetId).includes(p.id) && !desc.has(p.id);
    if (t.edgeType === "sibling") return !siblingsOf(targetId).includes(p.id) && !desc.has(p.id) && !anc.has(p.id) && !spousesOf(targetId).includes(p.id);
    return !childrenOf(targetId).includes(p.id) && !anc.has(p.id);
  });
}
/* Relationship dropdown changed: re-apply the defaults that belong to it (Wife -> Female + Married, Son -> Male, Daughter -> Female ...) */
function arRelTypeChanged() {
  refreshExistingOptions();
  const t = RELATION_TYPES[document.getElementById("arRelType")?.value]; if (!t) return;
  const target = personById(addRelativeTargetId) || me();
  const g = document.getElementById("arGender"); if (g) g.value = t.gender;
  const m = document.getElementById("arMarried"); if (m) m.value = t.edgeType === "spouse" ? "yes" : "";
  const sp = document.getElementById("arMarriageSpouse"); if (sp) sp.value = t.edgeType === "spouse" ? (target.name || "") : "";
  const box = document.getElementById("arMarriageBox"); if (box) box.open = t.edgeType === "spouse";
}
function refreshExistingOptions() {
  const sel = document.getElementById("arExistingPerson"); if (!sel) return;
  const typeKey = document.getElementById("arRelType")?.value || addRelativeTypeKey;
  const list = existingCandidates(addRelativeTargetId, typeKey);
  const keep = sel.value;
  sel.innerHTML = list.length
    ? `<option value="">— Choose a person —</option>` + list.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${p.me ? " (You)" : ""} · ${esc(p.personCode || p.id)}</option>`).join("")
    : `<option value="">No eligible members</option>`;
  if (keep && list.some(p => p.id === keep)) sel.value = keep;
  const hint = document.getElementById("arExistingHint");
  if (hint) hint.textContent = list.length ? "Only a relationship link will be created — no new profile." : "Everyone in this tree is already linked this way, or linking would create a loop. Use New member instead.";
}
function setAddRelativeMode(mode) {
  addRelativeMode = mode === "existing" ? "existing" : mode === "uid" ? "uid" : "new";
  const show = (id, on) => { const el = document.getElementById(id); if (el) el.style.display = on ? "" : "none"; };
  show("arNewWrap", addRelativeMode === "new");
  show("arExistingWrap", addRelativeMode === "existing");
  show("arUidWrap", addRelativeMode === "uid");
  document.querySelectorAll("#arModeSwitch button").forEach(b => b.classList.toggle("active", b.dataset.mode === addRelativeMode));
  const btn = document.querySelector(".actions .primary[onclick^='saveAddRelative']"); if (btn) btn.textContent = addRelativeMode === "new" ? "Add Relative" : "Link Member";
  if (addRelativeMode === "existing") refreshExistingOptions();
  if (addRelativeMode === "uid") document.getElementById("arUid")?.focus();
}
/* ---- Add by Unique ID: link an ALREADY-CREATED profile (in this tree, or elsewhere) instead of creating a new one ---- */
let arFoundPerson = null; // { person, inTree }
function normUid(v) { return String(v || "").trim().toUpperCase().replace(/\s+/g, ""); }
function mapRemotePerson(r) {
  return { id: r.id, personCode: r.person_code, name: r.full_name, gender: r.gender, status: r.status, dob: r.dob, mobile: r.mobile, email: r.email,
    avatar_url: r.avatar_url, me: false, claimed_by: r.claimed_by, created_by: r.created_by, privacy: "Family only", nickname: r.nickname,
    showNickname: r.show_nickname, birthPlace: r.birth_place, currentPlace: r.current_place, lifeStatus: r.life_status, details: r.details || {}, treeRole: "member" };
}
async function searchRelativeByUid() {
  const box = document.getElementById("arUidResult"); if (!box) return;
  const code = normUid(document.getElementById("arUid")?.value);
  arFoundPerson = null;
  if (!code) { toast("Enter a Unique ID (e.g. P-10004)"); return; }
  const note = (html, cls) => { box.innerHTML = `<div class="card" style="margin-top:6px"><p class="${cls || "muted"}" style="margin:0">${html}</p></div>`; };
  const target = addRelativeTargetId;
  let p = state.people.find(x => normUid(x.personCode) === code || normUid(x.id) === code);
  let inTree = !!p;
  if (!p && supabase && currentUser) {
    note("Searching…");
    // Row Level Security hides other accounts' profiles from a plain table query, so search through the
    // find_person_by_code() database function (see supabase-find-person.sql); fall back to the table if it isn't installed.
    let row = null, rpcErr = null;
    const r1 = await supabase.rpc("find_person_by_code", { p_code: code });
    if (r1.error) {
      rpcErr = r1.error;
      const r2 = await supabase.from("persons").select("*").eq("person_code", code).maybeSingle();
      if (r2.error) { note("Search failed: " + esc(r2.error.message)); return; }
      row = r2.data;
    } else row = Array.isArray(r1.data) ? r1.data[0] : r1.data;
    if (row) p = mapRemotePerson(row);
    else if (rpcErr) { note(`No profile found with ID <strong>${esc(code)}</strong> in your own tree. Profiles of other accounts need <strong>supabase-find-person.sql</strong> to be run once in Supabase.`); return; }
  }
  if (!p) { note(`No profile found with ID <strong>${esc(code)}</strong>. Check the ID or create a new member instead.`); return; }
  if (p.id === target) { note("A person can't be linked to themselves."); return; }
  const typeKey = document.getElementById("arRelType")?.value || addRelativeTypeKey;
  const t = RELATION_TYPES[typeKey] || RELATION_TYPES.son;
  let status, ok = true;
  if (inTree) {
    ok = existingCandidates(target, typeKey).some(x => x.id === p.id);
    status = ok ? `Already in your tree — will be linked as <strong>${esc(t.label)}</strong>.` : "Already linked this way, or linking would create a loop. Choose a different relationship type.";
  } else if (p.status !== "unclaimed" && p.claimed_by && (!currentUser || p.claimed_by !== currentUser.id)) {
    status = `This person has their own account. A <strong>connection request</strong> will be sent; they get linked as <strong>${esc(t.label)}</strong> once they accept.`;
  } else {
    status = `Will be added to your tree and linked as <strong>${esc(t.label)}</strong>.`;
  }
  if (ok) arFoundPerson = { person: p, inTree };
  box.innerHTML = `<div class="card" style="margin-top:6px"><div style="display:flex;gap:12px;align-items:center">${avatarHTML(p)}
    <div><strong>${esc(p.name)}</strong><div class="muted" style="font-size:12.5px">${esc(p.gender || "Gender not set")} · ${esc(p.personCode || p.id)} · ${p.status === "unclaimed" ? "Unclaimed" : "Claimed"}</div></div></div>
    <p class="muted" style="margin:10px 0 0;font-size:13px">${status}</p></div>`;
}
async function linkByUniqueId() {
  if ((RELATION_TYPES[document.getElementById("arRelType")?.value] || {}).edgeType === "sibling" && !parentsOf(addRelativeTargetId).length) {
    toast("Brother/Sister add karne ke liye pehle is person ke parents (Father/Mother) add karein"); return;
  }
  const f = arFoundPerson;
  if (!f) { toast("Search a Unique ID first"); return; }
  const typeKey = document.getElementById("arRelType").value;
  const t = RELATION_TYPES[typeKey];
  const p = f.person, targetId = addRelativeTargetId;
  if (f.inTree) {
    if (!existingCandidates(targetId, typeKey).some(x => x.id === p.id)) { toast("This link already exists or would create a loop"); return; }
  } else {
    if (p.status !== "unclaimed" && p.claimed_by && (!currentUser || p.claimed_by !== currentUser.id)) {
      const { error } = await supabase.rpc("request_connection", { p_tree_id: state.treeId, p_person_id: p.id, p_relation_type: typeKey, p_target_person_id: targetId });
      if (error) { toast(/request_connection|function|schema cache/i.test(error.message) ? "Run supabase-connections.sql in Supabase first" : error.message); return; }
      toast(`Request sent to ${p.name} — they'll be linked as ${t.label} once they accept`);
      go("tree"); return;
    }
    if (supabase && currentUser && state.treeId) {
      const { error } = await supabase.from("tree_members").upsert({ tree_id: state.treeId, person_id: p.id, added_by: currentUser.id, role: "member" }, { onConflict: "tree_id,person_id" });
      if (error) { toast("Couldn't add this profile: " + error.message); return; }
    }
    state.people.push(p);
  }
  linkRelative(targetId, p.id, t);
  save();
  toast(`${p.name} linked as ${t.label}`);
  arFoundPerson = null;
  treeCenterId = targetId;
  go("tree");
}
function linkRelative(targetId, personId, t) {
  if (t.edgeType === "sibling") {
    // A sibling is simply another child of the SAME parent(s) — so they share one connector line on the tree.
    const ps = new Set(parentsOf(targetId));
    [...ps].forEach(pid => { const sp = spousesOf(pid); if (sp.length === 1) ps.add(sp[0]); });
    let e = null;
    ps.forEach(pid => { e = addEdge(pid, personId, "parent") || e; });
    return e;
  }
  if (t.edgeType === "spouse") {
    const e = addEdge(targetId, personId, "spouse");
    [targetId, personId].forEach(id => { const p = personById(id); if (p && p.details?.married !== "yes" && (id === personId || canEditPerson(p))) p.details = { ...(p.details || {}), married: "yes" }; });
    syncMarriageDate(personId);   // one marriage date for both
    // New spouse should also show as parent of the target's existing single-parent children
    childrenOf(targetId).forEach(c => { if (parentsOf(c).length === 1) addEdge(personId, c, "parent"); });
    return e;
  }
  if (t.edgeType === "parent") {
    const e = addEdge(personId, targetId, "parent"); // other person is parent OF target
    // If the target already has exactly one other parent, the two parents are a couple
    const others = parentsOf(targetId).filter(x => x !== personId);
    if (others.length === 1 && spousesOf(personId).length === 0 && spousesOf(others[0]).length === 0) addEdge(others[0], personId, "spouse");
    return e;
  }
  const e = addEdge(targetId, personId, "parent"); // target is parent OF other person (child)
  // Child must show in BOTH parents' profiles: also link the target's spouse (when there is exactly one)
  const sp = spousesOf(targetId);
  if (sp.length === 1) addEdge(sp[0], personId, "parent");
  return e;
}
/* Backfill: existing children that have only one parent, whose parent has exactly one spouse,
   get linked to that spouse too. Returns true if anything changed. */
function syncSpouseParents() {
  let changed = false;
  state.people.forEach(c => {
    const ps = parentsOf(c.id);
    if (ps.length !== 1) return;
    const sp = spousesOf(ps[0]);
    if (sp.length === 1 && !removedEdgeKeys.has(edgeKey(sp[0], c.id, "parent")) && addEdge(sp[0], c.id, "parent")) changed = true;
  });
  return changed;
}
async function saveAddRelative() {
  if ((RELATION_TYPES[document.getElementById("arRelType")?.value] || {}).edgeType === "sibling" && !parentsOf(addRelativeTargetId).length) {
    toast("Brother/Sister add karne ke liye pehle is person ke parents (Father/Mother) add karein"); return;
  }
  if (!canAddRelativeTo(addRelativeTargetId)) { toast("Only this tree's owner or admins can add relatives to other people"); return; }
  // Joined members may link an existing profile by Unique ID; join_sync() enforces
  // which rows/relationships can be written while the membership is pending.
  if (addRelativeMode === "uid") { await linkByUniqueId(); return; }
  if (addRelativeMode === "existing") {
    const exId = document.getElementById("arExistingPerson").value;
    const ex = personById(exId);
    const exT = RELATION_TYPES[document.getElementById("arRelType").value];
    if (!ex) { toast("Please select a member from the tree"); return; }
    if (!existingCandidates(addRelativeTargetId, document.getElementById("arRelType").value).some(p => p.id === exId)) { toast("This link already exists or would create a loop"); return; }
    linkRelative(addRelativeTargetId, exId, exT);
    save();
    toast(`${ex.name} linked as ${exT.label}`);
    treeCenterId = addRelativeTargetId;
    go("tree");
    return;
  }
  const first = document.getElementById("arFirst").value.trim();
  const surname = document.getElementById("arSurname").value.trim();
  if (!first || !surname) { toast("First name and surname are required"); return; }
  const middle = document.getElementById("arMiddle").value.trim();
  const name = [first, middle, surname].filter(Boolean).join(" ");
  const relTypeKey = document.getElementById("arRelType").value;
  const t = RELATION_TYPES[relTypeKey];
  const id = addRelativePersonId || crypto.randomUUID();
  const lifeStatus = document.querySelector('input[name="arStatus"]:checked')?.value || "living";

  let avatar_url;
  if (addRelativePhotoFile && supabase && currentUser) {
    try {
      const ext = (addRelativePhotoFile.name.split(".").pop() || "jpg").toLowerCase();
      const path = `${currentUser.id}/${id}-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from("avatars").upload(path, addRelativePhotoFile, { upsert: true, cacheControl: "3600" });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from("avatars").getPublicUrl(path);
      avatar_url = pub.publicUrl;
    } catch (e) { console.error("Relative photo upload failed", e); toast("Photo upload failed, saving without photo: " + e.message); }
  }

  state.people.push({
    id, personCode: "P-" + Math.floor(10000 + Math.random() * 89999), name, gender: document.getElementById("arGender")?.value || t.gender,
    status: "unclaimed", created_by: currentUser?.id,
    nickname: document.getElementById("arNickname").value.trim() || undefined,
    showNickname: document.getElementById("arShowNick").checked,
    email: document.getElementById("arEmail").value.trim() || undefined,
    mobile: document.getElementById("arPhone").value.trim() || undefined,
    dob: document.getElementById("arDob").value || undefined,
    birthPlace: document.getElementById("arBirthPlace").value.trim() || undefined,
    currentPlace: document.getElementById("arCurrentPlace").value.trim() || undefined,
    lifeStatus, avatar_url,
    details: {
      married: document.getElementById("arMarried")?.value || "",
      state: document.getElementById("arState")?.value || "",
      city: document.getElementById("arCity")?.value.trim() || "",
      marriage: { spouse: document.getElementById("arMarriageSpouse").value.trim(), date: document.getElementById("arMarriageDate").value },
      education: { degree: document.getElementById("arEduDegree").value.trim(), institute: document.getElementById("arEduInstitute").value.trim() },
      work: { company: document.getElementById("arWorkCompany").value.trim(), role: document.getElementById("arWorkRole").value.trim() },
      medical: { notes: document.getElementById("arMedicalNotes").value.trim() },
      community: { caste: document.getElementById("arCommunityCaste").value.trim(), gotra: document.getElementById("arCommunityGotra").value.trim() },
      social: { handle: document.getElementById("arSocialHandle").value.trim() }
    }
  });

  linkRelative(addRelativeTargetId, id, t);

  save();
  toast(`${name} added as ${t.label}`);
  treeCenterId = addRelativeTargetId;
  go("tree");
}

/* ---------------- people ---------------- */
let peopleQuery = "";
let peopleOnlyUnlinked = false;
let peopleOnlyClaimed = false;
let peopleOnlyAdmins = false;    // Members opens on ALL so nobody looks "missing"; the Admins chip is one tap away
let peopleViewInit = false;
let peopleDupCount = 0;
let peopleSort = "name-asc";
const PEOPLE_SORTS = {
  "name-asc": "Name (A → Z)",
  "name-desc": "Name (Z → A)",
  "dob-asc": "Oldest first (DOB)",
  "dob-desc": "Youngest first (DOB)",
  "unclaimed": "Unclaimed first",
  "status-desc": "Claimed first",
  "created-desc": "Created: newest first",
  "created-asc": "Created: oldest first"
};
function peopleListHTML() {
  const q = peopleQuery.trim().toLowerCase();
  let rows = state.people.map(p => ({ p, label: p.me ? "Self" : deriveRelationship(me().id, p.id).label, kin: kinLine(p) }));
  const linked = new Set(); state.relationships.forEach(r => { linked.add(r.from); linked.add(r.to); });
  const isUnlinked = p => !linked.has(p.id);
  const unlinkedTotal = state.people.filter(isUnlinked).length;
  const isClaimedP = p => p.status !== "unclaimed";
  const claimedTotal = state.people.filter(isClaimedP).length;
  // Roles (merged from the old Tree Admins page). The owner is only shown as owner to the owner themself.
  const iAmOwner = isTreeOwner();
  const shownRole = p => { const r = personTreeRole(p); return r === "owner" ? (iAmOwner ? "owner" : "member") : r; };
  const isAdminRow = p => { const r = shownRole(p); return r === "owner" || r === "admin"; };
  const adminsTotal = state.people.filter(p => !p.external && isAdminRow(p)).length;
  if (peopleOnlyUnlinked) rows = rows.filter(r => isUnlinked(r.p));
  if (peopleOnlyClaimed) rows = rows.filter(r => isClaimedP(r.p));
  if (peopleOnlyAdmins) rows = rows.filter(r => !r.p.external && isAdminRow(r.p));
  if (q) rows = rows.filter(({ p, label, kin }) => [p.name, p.id, p.personCode, p.birthPlace, p.currentPlace, label, kin].some(v => (v || "").toString().toLowerCase().includes(q)));
  const byName = (a, b) => (a.p.name || "").localeCompare(b.p.name || "", undefined, { sensitivity: "base" });
  const dob = r => r.p.dob || "";   // ISO strings sort correctly; empty DOB always goes last
  const byDob = dir => (a, b) => (!dob(a) ? 1 : !dob(b) ? -1 : dir * dob(a).localeCompare(dob(b))) || byName(a, b);
  const created = r => { const t = new Date(r.p.created_at || "").getTime(); return Number.isNaN(t) ? null : t; };   // missing date always goes last
  const byCreated = dir => (a, b) => (created(a) === null ? (created(b) === null ? 0 : 1) : created(b) === null ? -1 : dir * (created(a) - created(b))) || byName(a, b);
  const sorters = {
    "name-asc": byName,
    "name-desc": (a, b) => byName(b, a),
    "dob-asc": byDob(1),
    "dob-desc": byDob(-1),
    "unclaimed": (a, b) => ((a.p.status === "unclaimed" ? 0 : 1) - (b.p.status === "unclaimed" ? 0 : 1)) || byName(a, b),
    "status-desc": (a, b) => ((a.p.status === "unclaimed" ? 1 : 0) - (b.p.status === "unclaimed" ? 1 : 0)) || byName(a, b),
    "created-desc": byCreated(-1),
    "created-asc": byCreated(1)
  };
  rows.sort(sorters[peopleSort] || byName);
  const chip = (label, on, fn, title) => `<button type="button" class="${on ? "primary" : "ghost"}" style="padding:6px 14px;font-size:13px;min-height:0" onclick="${fn}"${title ? ` title="${title}"` : ""}>${label}</button>`;
  const chips = `<div style="display:flex;gap:8px;flex-wrap:wrap;margin:0 0 8px">${chip(`👑 Admins (${adminsTotal})`, peopleOnlyAdmins, "setPeopleAdmins(true)", "Jo is tree mein add/edit kar sakte hain")}${chip(`ALL (${state.people.length})`, !peopleOnlyUnlinked && !peopleOnlyAdmins && !peopleOnlyClaimed, "setPeopleUnlinked(false)")}${chip(`✅ Claimed (${claimedTotal})`, peopleOnlyClaimed, "setPeopleClaimed(true)", "Jin profiles ko koi real user claim kar chuka hai")}${chip(`⚠️ Unlinked (${unlinkedTotal})`, peopleOnlyUnlinked, "setPeopleUnlinked(true)", "Jinka kisi se koi rishta link nahi hai")}${peopleDupCount ? chip(`🔀 Duplicates (${peopleDupCount})`, false, "go('merge')", "Same naam + same father (ya mother / spouse / DOB) wale profiles — ek mein jodo") : ""}</div>`;   // only shown when duplicates really exist
  const count = chips + `<p class="muted" style="font-size:12.5px;margin:0 0 8px">${rows.length === state.people.length ? rows.length + " members" : rows.length + " of " + state.people.length + " members"}</p><div class="people-legend"><span><i class="lg lg-admin"></i>Admin</span><span><i class="lg lg-claimed"></i>Claimed</span><span><i class="lg lg-unclaimed"></i>Unclaimed</span></div>`;
  if (!rows.length) return count + `<div class="card"><p class="muted">${peopleOnlyAdmins && !q ? "Abhi koi admin nahi hai. Koi bhi profile claim karne par automatically admin ban jata hai." : peopleOnlyUnlinked && !q ? "Koi unlinked profile nahi hai — sab kisi na kisi se juda hua hai. 🎉" : "Koi match nahi mila. Kuch aur search karke dekhein."}</p></div>`;
  const th = (label, asc, desc, cls) => { const on = peopleSort === asc || peopleSort === desc; return `<button type="button" class="ph-btn${on ? " on" : ""}" onclick="sortPeopleBy('${jsq(asc)}','${desc}')" title="${label} se sort karo">${label}<span class="ph-arrow">${peopleSort === asc ? "▲" : peopleSort === desc ? "▼" : "↕"}</span></button>`; };
  const head = `<div class="person-head"><div class="ph-main">${th("Name", "name-asc", "name-desc")}</div><div class="ph-created">${th("Created", "created-asc", "created-desc")}</div><div class="ph-status">${th("Status", "unclaimed", "status-desc")}</div><div class="ph-actions">Actions</div></div>`;
  return count + `${head}<div class="list">${rows.map(({ p, label, kin }) => `<div class="row person-row ${!p.external && isAdminRow(p) ? "pr-admin" : isClaimedP(p) ? "pr-claimed" : "pr-unclaimed"}" style="cursor:pointer" onclick="openProfile('${jsq(p.id)}')">
    <div class="person-main" style="display:flex;gap:12px;align-items:center">${avatarHTML(p)}<div class="person-txt"><strong>${esc(p.name)}</strong>${!p.external && isAdminRow(p) ? ` <span class="badge ${treeRoleBadgeClass(shownRole(p))}" title="Is tree mein add/edit kar sakta hai">👑 ${treeRoleLabel(shownRole(p))}</span>` : ""}${isUnlinked(p) ? ' <span class="badge" style="background:var(--terracotta-tint);color:var(--terracotta)" title="Kisi se link nahi hai">⚠️ Not linked</span>' : ""}<div class="muted" style="font-size:12.5px">${esc(label)} · ${esc(p.personCode || p.id)}</div>${kin ? `<div class="person-kin">${esc(kin)}</div>` : ""}</div></div>
    <div class="person-created muted" title="${esc(p.created_at ? fmtDateTime(p.created_at) : "Date available nahi")}">${p.created_at ? esc(fmtDate(p.created_at)) : "—"}</div>
    <div class="person-status">${p.status === "unclaimed" ? '<span class="badge">Unclaimed</span>' : '<span class="badge sage">Claimed</span>'}</div>
    <div class="person-side" style="display:flex;gap:8px;align-items:center;justify-content:flex-end">${adminToggleBtn(p)}${canInviteProfile(p) ? `<button type="button" class="secondary" style="padding:6px 12px;font-size:12.5px" title="Invite link bhejo" aria-label="Invite link bhejo" onclick="event.stopPropagation();openProfileInvite('${esc(p.id)}')">🔗<span class="person-act-txt"> Invite</span></button>` : ""}${canDeletePerson(p) ? `<button type="button" class="danger" style="padding:6px 12px;font-size:12.5px" title="Delete this profile" aria-label="Delete this profile" onclick="event.stopPropagation();deletePerson('${esc(p.id)}')">🗑<span class="person-del-txt"> Delete</span></button>` : ""}</div>
  </div>`).join("")}</div>`;
}
/* Make / Remove admin straight from the member row (only owner/admins; only claimed profiles can become admin). */
function adminToggleBtn(p) {
  if (!canManageAdmins() || p.external || treeViewing) return "";
  const role = personTreeRole(p);
  if (role === "owner") return "";
  const st = 'style="padding:6px 12px;font-size:12.5px"';
  if (role === "admin") return `<button type="button" class="ghost" ${st} title="Admin hatao" aria-label="Remove admin" onclick="event.stopPropagation();setTreeRole('${esc(p.id)}','member')">👑<span class="person-act-txt"> Remove admin</span></button>`;
  return (p.claimed_by || p.status === "claimed")
    ? `<button type="button" class="secondary" ${st} title="Admin banao" aria-label="Make admin" onclick="event.stopPropagation();setTreeRole('${esc(p.id)}','admin')">👑<span class="person-act-txt"> Make admin</span></button>` : "";
}
function refreshPeopleList() {
  const el = document.getElementById("peopleList"); if (el) el.innerHTML = peopleListHTML();
}
function setPeopleSearch(v) { peopleQuery = v || ""; if (peopleQuery.trim() && peopleOnlyAdmins) peopleOnlyAdmins = false; refreshPeopleList(); }
function clearPeopleSearch() { peopleQuery = ""; const i = document.getElementById("peopleSearch"); if (i) { i.value = ""; i.focus(); } refreshPeopleList(); }
function setPeopleUnlinked(on) { peopleOnlyUnlinked = !!on; peopleOnlyAdmins = false; peopleOnlyClaimed = false; refreshPeopleList(); }
function setPeopleClaimed(on) { peopleOnlyClaimed = !!on; if (on) { peopleOnlyUnlinked = false; peopleOnlyAdmins = false; } refreshPeopleList(); }
function setPeopleAdmins(on) { peopleOnlyAdmins = !!on; if (on) { peopleOnlyUnlinked = false; peopleOnlyClaimed = false; } refreshPeopleList(); }
function setPeopleSort(v) { peopleSort = PEOPLE_SORTS[v] ? v : "name-asc"; const sel = document.getElementById("peopleSort"); if (sel) sel.value = peopleSort; refreshPeopleList(); }
/* Column heading click: first click = ascending, click again = descending */
function sortPeopleBy(asc, desc) { setPeopleSort(peopleSort === asc ? desc : asc); }
function people() {
  if (!peopleViewInit) { peopleViewInit = true; peopleOnlyAdmins = false; }
  try { peopleDupCount = findDuplicateGroups().length; } catch (e) { peopleDupCount = 0; }
  return `<div class="page-head" style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start;justify-content:space-between"><div><h2>👨‍👩‍👧 Members</h2><p class="muted">Tree ke sab members — admins, claimed aur unclaimed profiles — ek hi jagah.</p></div>${canEditTree() ? `<button type="button" class="primary" onclick="go('add')">➕ Add Person</button>` : ""}</div>
  <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px">
    <input id="peopleSearch" type="search" value="${esc(peopleQuery)}" placeholder="🔍 Search by name, relation, place or ID…" oninput="setPeopleSearch(this.value)" style="flex:1;min-width:220px">
    <button type="button" class="secondary" onclick="clearPeopleSearch()">Clear</button>
    <select id="peopleSort" onchange="setPeopleSort(this.value)" title="Sort by">${Object.entries(PEOPLE_SORTS).map(([k, l]) => `<option value="${k}"${k === peopleSort ? " selected" : ""}>${l}</option>`).join("")}</select>
  </div>
  <div id="peopleList">${peopleListHTML()}</div>`;
}

/* ---------------- V5: profile ---------------- */
function openProfile(id) { activeProfileId = id; go("profile"); }
/* ---------------- memories: family members can write on a person's profile ---------------- */
let memoriesPersonId = null;
function memoriesCardHTML(p) {
  const gone = p.lifeStatus === "deceased";
  return `<div class="card"><h3>${gone ? "🕯️ In Memory of " + esc(p.name) : "💭 Memories of " + esc(p.name)}</h3>
    <p class="muted" style="font-size:13px;margin-bottom:10px">${gone ? "Share a memory, a story or a few words for them." : "Write a memory or a few kind words. Family members who can see this profile can read it."}</p>
    <div id="memoriesBox"><p class="muted">Loading…</p></div></div>`;
}
async function loadMemories(personId) {
  const box = document.getElementById("memoriesBox"); if (!box) return;
  memoriesPersonId = personId;
  if (!supabase || !currentUser) { box.innerHTML = '<p class="muted">Sign in to see memories.</p>'; return; }
  const { data, error } = await supabase.rpc("list_person_memories", { p_person_id: personId });
  const now = document.getElementById("memoriesBox");
  if (!now || memoriesPersonId !== personId) return; // user navigated away
  if (error) { now.innerHTML = `<p class="muted">${/list_person_memories|function|schema cache/i.test(error.message) ? "Run person-memories.sql in Supabase first" : esc(error.message)}</p>`; return; }
  const p = personById(personId);
  const list = (data || []).map(m => `<div class="row" style="align-items:flex-start"><span style="flex:1">
      <b>${esc(m.author_name || "Family member")}</b> <span class="muted" style="font-size:12.5px">· ${esc(fmtDate(m.created_at))}</span>
      <div style="white-space:pre-wrap;margin-top:4px">${esc(m.body)}</div></span>
      ${m.can_delete ? `<button class="ghost" title="Delete" onclick="deleteMemory('${esc(m.id)}')">🗑</button>` : ""}</div>`).join("");
  now.innerHTML = `<div class="field"><textarea id="memText" rows="3" maxlength="2000" placeholder="Write a memory of ${esc(p ? p.name : "them")}…" style="width:100%;resize:vertical"></textarea></div>
    <div class="actions" style="margin:8px 0 14px"><button class="primary" onclick="addMemory('${esc(personId)}')">Post memory</button></div>
    ${list || '<p class="muted">No memories yet. Be the first to write one.</p>'}`;
}
async function addMemory(personId) {
  const t = document.getElementById("memText"); const body = (t?.value || "").trim();
  if (!body) { toast("Write something first"); return; }
  const { error } = await supabase.rpc("add_person_memory", { p_person_id: personId, p_body: body });
  if (error) { toast(error.message); return; }
  toast("Memory added");
  loadMemories(personId);
}
async function deleteMemory(id) {
  if (!confirm("Delete this memory?")) return;
  const { error } = await supabase.rpc("delete_person_memory", { p_id: id });
  if (error) { toast(error.message); return; }
  loadMemories(memoriesPersonId);
}

function profile(id) {
  const p = state.people.find(x => x.id === id) || me();
  profilePanelMode = "details"; profileInline = false;
  return `<div class="page-head"><h2>Profile</h2><p class="muted">Person profile &amp; media.</p></div>
  <div class="card profile-head">
    <div>${avatarHTML(p, "lg " + (p.me ? "gold" : ""))}
      ${canChangePhoto(p) ? `<button class="ghost full" style="margin-top:10px" onclick="changePhoto('${jsq(p.id)}')">Change Photo</button>` : ""}</div>
    <div>
      <h1 style="font-family:var(--font-display);font-size:24px;margin-bottom:2px">${esc(p.name)}</h1>
      ${kinLine(p) ? `<p class="person-kin" style="margin:0 0 4px">${esc(kinLine(p))}</p>` : ""}
      <p class="muted">Person ID: <strong>${esc(p.personCode || p.id)}</strong> · ${p.status === "unclaimed" ? '<span class="badge">Unclaimed</span>' : '<span class="badge sage">Claimed</span>'}</p>
      <hr class="divider">
      ${p.about && p.about !== "Family profile information can be shown here." ? `<p><strong>About:</strong> ${esc(p.about)}</p>` : (p.me ? `<p class="muted"><strong>About:</strong> Apne baare me kuch likhein — <a href="#" onclick="setProfilePanel('edit','${p.id}');return false">Edit</a> dabayein.</p>` : "")}
      <p><strong>Relation:</strong> ${p.me ? "Self" : deriveRelationship(me().id, p.id).label}${p.gender ? ` · <strong>Gender:</strong> ${esc(p.gender)}` : ""}${p.dob ? ` · <strong>DOB:</strong> ${p.dob}` : ""}${p.mobile ? ` · <strong>Mobile:</strong> ${esc(showMobile(p))}` : ""}</p>
      <div class="field" style="max-width:240px;margin-top:10px"><label>Privacy</label>
        <select onchange="setPrivacy('${p.id}',this.value)"><option ${p.privacy === "Family only" || !p.privacy ? "selected" : ""}>Family only</option><option ${p.privacy === "Private" ? "selected" : ""}>Private</option><option ${p.privacy === "Selected family" ? "selected" : ""}>Selected family</option><option ${p.privacy === "Public" ? "selected" : ""}>Public</option></select>
      </div>
      <div class="profile-actions">
        ${canEditPerson(p) ? `<button type="button" class="secondary" data-pp="edit" onclick="setProfilePanel('edit','${p.id}')">✏️ Edit</button>` : ""}
        <button type="button" class="secondary" data-pp="log" onclick="setProfilePanel('log','${p.id}')">📜 Edit log</button>
        ${canDeletePerson(p) ? `<button type="button" class="danger" data-pp="delete" onclick="setProfilePanel('delete','${p.id}')">🗑 Delete profile</button>` : ""}
      </div>
    </div>
  </div>
  <div id="profilePanel">${profilePanelDefault(p)}</div>
  ${linksCardHTML(p)}
  ${memoriesCardHTML(p)}
  <div class="card"><h3>Photos &amp; Albums</h3><div class="photo-grid">
    <div class="album">📷</div><div class="album">👨‍👩‍👧</div><div class="album">🎉</div>
  </div>
  <div class="actions" style="margin-top:14px">
    <button class="secondary" onclick="toast('Demo: create album')">+ Create Album</button>
    <button class="secondary" onclick="toast('Demo: upload photo')">Upload Photo</button>
  </div></div>`;
}
function openMyProfile() { const m = me(); if (!m) { toast("Profile not loaded yet"); return; } activeProfileId = m.id; go("profile"); }
function nameParts(p) {
  const d = p.details || {};
  if (d.firstName || d.surname) return { first: d.firstName || "", middle: d.middleName || "", last: d.surname || "" };
  const t = (p.name || "").trim().split(/\s+/).filter(Boolean);
  if (t.length <= 1) return { first: t[0] || "", middle: "", last: "" };
  return { first: t[0], middle: t.slice(1, -1).join(" "), last: t[t.length - 1] };
}
function canEditPerson(p) {
  if (!p || treeViewing) return false;
  if (state.joined) {
    const mineAdded = !!currentUser && p.created_by === currentUser.id;
    if (isPendingJoiner()) return mineAdded;                       // pending: only what I added myself
    if (p.me) return true;
    return mineAdded || (p.status === "unclaimed" && !p.claimed_by); // approved: old unclaimed profiles too
  }
  if (p.me) return true;
  // other people's profiles: only while unclaimed, and only by the tree owner/admins or whoever created the profile
  return p.status === "unclaimed" && (canEditTree() || (!!currentUser && p.created_by === currentUser.id));
}
/* Profile photo: whoever can edit the profile, plus tree owner/admins for ANY profile (even claimed ones). */
function canChangePhoto(p) { return !!p && !treeViewing && (canEditPerson(p) || (!state.joined && canEditTree())); }
/* Profiles you (or the tree owner/admin) created and nobody has claimed yet can be deleted. Never your own profile. */
function canDeletePerson(p) { return !!p && !p.me && canEditPerson(p); }
async function deletePerson(id, skipConfirm) {
  const p = personById(id);
  if (!p || !canDeletePerson(p)) { toast("You can't delete this profile"); return; }
  const links = state.relationships.filter(r => r.from === id || r.to === id).length;
  if (!skipConfirm && !confirm(`Delete "${p.name}"?\n\nThis also removes ${links} relationship link${links === 1 ? "" : "s"} from the tree. Relatives connected only through this person may disappear from the tree.\n\nProfile Trash me surakshit rahegi; sirf tree owner use Activity Log → Deleted se restore kar sakta hai.`)) return;
  const name = p.name, oldDetails = { ...(p.details || {}) };
  const snapshot = { people: state.people, relationships: state.relationships };
  state.people = state.people.filter(x => x.id !== id);
  state.relationships = state.relationships.filter(r => r.from !== id && r.to !== id);
  treeExpanded.delete(id);
  if (treeCenterId === id) treeCenterId = null;
  const wasOnProfile = activeProfileId === id;
  if (activeProfileId === id) activeProfileId = null;
  closeEditProfile();
  if (supabase && currentUser) {   // keep a permanent copy first (Trash). If the trash SQL isn't installed yet, deletion still works.
    const tr = await supabase.rpc("trash_person", { p_tree_id: state.joined ? state.joined.treeId : state.treeId, p_person_id: id });
    if (tr.error && !/trash_person|schema cache|does not exist/i.test(tr.error.message || "")) {
      state.people = snapshot.people; state.relationships = snapshot.relationships; toast("Delete nahi hua: " + tr.error.message); render(); return;
    }
    if (tr.error) console.warn("Trash not installed (run supabase-trash.sql):", tr.error.message);
  }
  if (state.joined) {
    const { error } = await supabase.rpc("join_remove_person", { p_tree_id: state.joined.treeId, p_person_id: id });
    if (error) { state.people = snapshot.people; state.relationships = snapshot.relationships; toast("Delete failed: " + error.message); render(); return; }
  } else if (supabase && currentUser && state.treeId) {
    // NOTE: with Supabase Row Level Security a DELETE that isn't allowed does NOT raise an error - it just
    // deletes 0 rows, so the person came back after refresh. We now check how many rows were really removed
    // and fall back to a "soft delete" (hidden everywhere) when hard delete is blocked.
    const count = async q => { const { data, error } = await q.select(); if (error) throw error; return (data || []).length; };
    try {
      await count(supabase.from("relationships").delete().eq("tree_id", state.treeId).or(`person_a_id.eq.${id},person_b_id.eq.${id}`));
      const gone = await count(supabase.from("tree_members").delete().eq("tree_id", state.treeId).eq("person_id", id));
      if (gone > 0) {
        try { await supabase.from("persons").delete().eq("id", id); } catch (e) { /* person row may stay; it is no longer in this tree */ }
      } else {
        // hard delete blocked by RLS -> soft delete: hide the person + their links
        await count(supabase.from("relationships").update({ status: "removed" }).eq("tree_id", state.treeId).or(`person_a_id.eq.${id},person_b_id.eq.${id}`));
        const upd = await count(supabase.from("persons").update({ details: { ...oldDetails, deleted: true, deleted_at: new Date().toISOString() } }).eq("id", id));
        if (!upd) throw new Error("Server did not allow deleting this profile (permission). Run supabase-delete-policies.sql in Supabase.");
      }
    } catch (e) {
      console.error("Supabase delete failed", e);
      state.people = snapshot.people; state.relationships = snapshot.relationships;
      toast("Delete failed: " + (e.message || "server error"));
      render();
      return;
    }
  }
  await save();
  toast(`${name} deleted`);
  if (wasOnProfile) go("people"); else render();
}
/* "Linked family members": lets you remove a WRONG link (the two profiles stay, only the relationship goes). */
function linksCardHTML(p) {
  if (!p || treeViewing) return "";
  const seen = new Set(), rows = [];
  state.relationships.forEach(r => {
    if (r.from !== p.id && r.to !== p.id) return;
    const k = edgeKey(r.from, r.to, r.type); if (seen.has(k)) return; seen.add(k);
    const o = personById(r.from === p.id ? r.to : r.from); if (!o) return;
    const g = o.gender || (r.type === "spouse" ? (p.gender === "Male" ? "Female" : p.gender === "Female" ? "Male" : "") : "");   // one word, by gender; both only when gender is not filled
    const pick = (male, female, both) => g === "Male" ? male : g === "Female" ? female : both;
    const kind = r.type === "spouse" ? pick("Husband (pati)", "Wife (patni)", "Husband / Wife")
      : r.type === "parent" ? (r.from === p.id ? pick("Son (beta)", "Daughter (beti)", "Child (beta/beti)") : pick("Father (pita)", "Mother (maa)", "Parent (maa/baap)")) : r.type;
    rows.push(`<div class="row"><span><b>${esc(o.name)}</b><br><span class="muted" style="font-size:12.5px">${esc(kind)}</span></span>
      <button type="button" class="danger" style="padding:6px 12px;font-size:12.5px" onclick="removeLink('${esc(r.id)}')">✂️ Remove link</button></div>`);
  });
  if (!rows.length) return "";
  return `<div class="card"><h3>🔗 Linked family members</h3>
    <p class="muted" style="font-size:13px;margin:0 0 8px">Agar koi member galat link ho gaya hai to "Remove link" dabao. Dono profile rahenge, sirf rishta hat jayega.</p>${rows.join("")}</div>`;
}
async function removeLink(relId) {
  if (treeViewing) { toast("Yeh tree sirf dekhne ke liye hai"); return; }
  const r = state.relationships.find(x => x.id === relId); if (!r) return;
  const a = personById(r.from), b = personById(r.to);
  if (!confirm(`Remove the link between "${a ? a.name : "?"}" and "${b ? b.name : "?"}"?\n\nDono profile rahenge, sirf yeh rishta hat jayega.`)) return;
  const same = x => x.type === r.type && ((x.from === r.from && x.to === r.to) || (r.type === "spouse" && x.from === r.to && x.to === r.from));
  const snapshot = state.relationships;
  state.relationships = state.relationships.filter(x => !same(x));
  removedEdgeKeys.add(edgeKey(r.from, r.to, r.type));
  if (state.joined) {
    const rows = snapshot.filter(same).map(x => ({ id: x.id, person_a_id: x.from, person_b_id: x.to, relationship_type: x.type, status: "removed" }));
    const { data, error } = await supabase.rpc("join_sync", { p_tree_id: state.joined.treeId, p_people: [], p_rels: rows });
    if (error || (data && data.skipped && !data.updated)) { state.relationships = snapshot; removedEdgeKeys.delete(edgeKey(r.from, r.to, r.type)); toast(error ? "Remove failed: " + error.message : "Approval ke baad hi purane links hata sakte hain"); render(); return; }
  } else if (supabase && currentUser && state.treeId) {
    const restore = msg => { state.relationships = snapshot; removedEdgeKeys.delete(edgeKey(r.from, r.to, r.type)); toast(msg); render(); };
    const rpc = await supabase.rpc("remove_relationship_everywhere", { p_relationship_id: relId });
    if (rpc.error) {
      if (!/remove_relationship_everywhere|function|schema cache/i.test(rpc.error.message)) { restore("Remove failed: " + rpc.error.message); return; }
      // function not installed yet: remove the copies that live in MY tree
      const mine = snapshot.filter(x => same(x) && (!x.tree_id || x.tree_id === state.treeId));
      for (const x of mine) {
        let q = await supabase.from("relationships").delete().eq("id", x.id).select();
        if (q.error) { restore("Remove failed: " + q.error.message); return; }
        if (!(q.data || []).length) {
          q = await supabase.from("relationships").update({ status: "removed" }).eq("id", x.id).select();
          if (q.error || !(q.data || []).length) { restore("Server did not allow removing this link. Run supabase-remove-link.sql in Supabase."); return; }
        }
      }
      if (snapshot.some(x => same(x) && x.tree_id && x.tree_id !== state.treeId)) toast("Link removed from your tree; the other tree still has it. Run supabase-remove-link.sql to remove it everywhere.");
    }
  }
  toast("Link removed");
  render();
  if (popupPersonId && document.getElementById("editModal") && profileModalOrigin === "view" && personById(popupPersonId)) openProfilePopup(popupPersonId);   // refresh the open popup
}
/* Delete MY profile / account.
   - I am also in someone else's tree  -> my card stays there as UNCLAIMED (contact info + photo removed), account is deleted
   - I am in no one else's tree        -> my account and all my data are deleted
   Done by the delete_my_profile() database function (see supabase-delete-account.sql). */
async function openDeleteMyProfile() {
  if (!supabase || !currentUser) { toast("Please sign in"); return; }
  let info = {};
  try {
    const { data, error } = await supabase.rpc("my_profile_delete_preview");
    if (error) throw error;
    info = data || {};
  } catch (e) { showDeleteMyProfileBox("", deleteProfileErrorText(e), true); return; }
  const own = Math.max(0, (info.own_members || 0) - 1);
  const msg = info.in_other_trees
    ? `Aap doosron ke family tree mein bhi hain, isliye wahan aapka profile UNCLAIMED ban jayega (naam rahega; mobile, email aur photo hat jayenge).\n\nAapka account delete ho jayega${own ? `, aur aapka apna tree (${own} member) bhi hat jayega` : ""}. Yeh wapas nahi ho sakta.`
    : `Aap kisi aur ke family tree mein nahi hain, isliye aapka account aur saara data${own ? ` (aapka apna tree aur uske ${own} member bhi)` : ""} hamesha ke liye delete ho jayega. Yeh wapas nahi ho sakta.`;
  showDeleteMyProfileBox(msg, "", false);
}
function deleteProfileErrorText(e) {
  const m = (e && e.message) || String(e || "");
  return /function|schema cache|does not exist/i.test(m)
    ? "Database mein delete function nahi mila (supabase-delete-account.sql Supabase mein run nahi hui). Technical detail: " + m
    : m;
}
function showDeleteMyProfileBox(msg, err, setupOnly) {
  closeDeleteMyProfile();
  const el = document.createElement("div");
  el.id = "delMeModal"; el.className = "modal-overlay";
  el.innerHTML = `<div class="modal-card" role="dialog" aria-label="Delete my profile"><div class="modal-head"><h3>🗑 Delete my profile</h3><button type="button" class="ghost" aria-label="Close" onclick="closeDeleteMyProfile()">✕</button></div>
    <div class="modal-body">
      ${msg ? `<p style="margin:0 0 10px;white-space:pre-line">${esc(msg)}</p>` : ""}
      ${setupOnly ? "" : `<div class="field"><label>Confirm karne ke liye <b>DELETE</b> type karo</label><input id="delMeInput" autocomplete="off" autocapitalize="characters" placeholder="DELETE" onkeydown="if(event.key==='Enter')confirmDeleteMyProfile()"></div>`}
      <p id="delMeErr" style="color:var(--terracotta,#b3432f);font-size:13.5px;margin:10px 0 0;white-space:pre-line">${esc(err || "")}</p>
    </div>
    <div class="modal-foot"><button type="button" class="ghost" onclick="closeDeleteMyProfile()">${setupOnly ? "Close" : "Cancel"}</button>${setupOnly ? "" : `<button type="button" class="danger" id="delMeBtn" onclick="confirmDeleteMyProfile()">Delete forever</button>`}</div></div>`;
  document.body.appendChild(el);
  setTimeout(() => document.getElementById("delMeInput")?.focus(), 50);
}
function closeDeleteMyProfile() { document.getElementById("delMeModal")?.remove(); }
async function confirmDeleteMyProfile() {
  const err = document.getElementById("delMeErr"), btn = document.getElementById("delMeBtn");
  const typed = (document.getElementById("delMeInput")?.value || "").trim().toUpperCase();
  if (typed !== "DELETE") { if (err) err.textContent = "DELETE type karo (capital ya small, dono chalega)."; return; }
  if (btn) { btn.disabled = true; btn.textContent = "Deleting…"; }
  try {
    const r = await supabase.rpc("delete_my_profile");
    if (r.error) throw r.error;
    closeDeleteMyProfile();
    await logout();
    toast(r.data === "unclaimed" ? "Account delete ho gaya. Doosron ke tree mein aapka profile unclaimed ban gaya hai." : "Aapka account delete ho gaya.");
  } catch (e) {
    if (err) err.textContent = "Delete nahi ho paya: " + deleteProfileErrorText(e);
    if (btn) { btn.disabled = false; btn.textContent = "Delete forever"; }
  }
}
function fmtDate(d) { if (!d) return ""; const x = new Date(d); return Number.isNaN(x.getTime()) ? String(d) : x.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }); }
/* Read-only details card on the profile page, with an Edit button that opens the popup form. */
function detailRowsHTML(p) {
  const n = nameParts(p), d = p.details || {};
  const row = (label, val) => `<div class="row"><span class="muted">${label}</span><span>${val ? esc(val) : "—"}</span></div>`;
  const married = d.married === "yes" ? "Married" : d.married === "no" ? "Unmarried" : "";
  return `${row("First name", n.first)}${row("Middle name", n.middle)}${row("Surname", n.last)}
    ${row("Gender", p.gender)}
    ${row("Date of birth", fmtDate(p.dob))}${row("Birth time", d.birth_time)}${row("Date of death", fmtDate(d.dod))}
    ${row("Mobile", showMobile(p))}${row("Email", showEmail(p))}
    ${row("State", d.state)}${row("City", d.city)}${row("Married", married)}`;
}
/* Read-only details card on the profile page, with an Edit button that opens the popup form. */
function personDetailsCard(p) {
  return `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
      <h3 style="margin:0">Personal details</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap">${p.me ? `<button class="secondary" onclick="openChangeEmail('${esc(p.id)}')">✉️ Change email</button>` : ""}${p.me && supabase ? `<button class="secondary" onclick="openSetPassword()">🔑 Set password</button><button class="secondary" onclick="openSetUsername()">👤 Set username</button>` : ""}${p.me && supabase && currentUser && !currentUser.phone ? `<button class="secondary" onclick="openLinkPhone('${esc(p.id)}')">📱 Link WhatsApp login</button>` : ""}${p.me && supabase && personTreeRole(p) !== "owner" ? `<button class="secondary" onclick="openTransferProfile('${esc(p.id)}')">🔁 Transfer profile</button>` : ""}${p.me ? `<button class="danger" onclick="openDeleteMyProfile()">🗑 Delete my profile</button>` : ""}</div>
    </div>
    ${detailRowsHTML(p)}
  </div>`;
}
function editProfileFormHTML(p) {
  const n = nameParts(p), d = p.details || {};
  const v = x => esc(x || "");
  return `<div class="field"><label>First Name *</label><input id="mpFirst" value="${v(n.first)}" placeholder="First name"></div>
    <div class="field"><label>Middle Name</label><input id="mpMiddle" value="${v(n.middle)}" placeholder="Optional"></div>
    <div class="field"><label>Surname *</label><input id="mpSurname" value="${v(n.last)}" placeholder="Surname"></div>
    <div class="field"><label>Gender</label>
      <select id="mpGender"><option value="" ${p.gender ? "" : "selected"}>— Select —</option><option value="Male" ${p.gender === "Male" ? "selected" : ""}>Male</option><option value="Female" ${p.gender === "Female" ? "selected" : ""}>Female</option><option value="Other" ${p.gender === "Other" ? "selected" : ""}>Other</option></select>
    </div>
    <div class="field"><label>Date of Birth</label><input id="mpDob" type="date" value="${v(normalizeDate(p.dob))}"></div>
    <div class="field"><label>Birth time (rashi / horoscope ke liye)</label><input id="mpBirthTime" type="time" value="${v(d.birth_time)}"></div>
    <div class="field"><label>Life status</label><select id="mpLife" onchange="if(this.value==='living'){document.getElementById('mpDod').value=''}"><option value="living"${p.lifeStatus === "deceased" || d.dod ? "" : " selected"}>Living</option><option value="deceased"${p.lifeStatus === "deceased" || d.dod ? " selected" : ""}>Deceased (Swargvaas)</option></select></div>
    <div class="field"><label>Date of Death <span class="muted" style="font-weight:400">(pata na ho to khali chhod dein)</span></label><input id="mpDod" type="date" value="${v(d.dod)}" onchange="if(this.value)document.getElementById('mpLife').value='deceased'"></div>
    <div class="field"><label>Mobile</label><input id="mpMobile" type="tel" value="${v(showMobile(p))}" placeholder="+91 98XXXXXXXX"></div>
    <div class="field"><label>Email (Gmail)</label><input id="mpEmail" type="text" inputmode="email" value="${v(showEmail(p))}" placeholder="name@gmail.com"></div>
    <div class="field"><label>State</label>${stateSelectHTML("mpState", d.state, "mp")}</div>
    <div class="field"><label>City</label>${cityFieldHTML("mp", d.city)}</div>
    <div class="field"><label>Married</label>
      <select id="mpMarried"><option value="" ${d.married ? "" : "selected"}>— Select —</option><option value="yes" ${d.married === "yes" ? "selected" : ""}>Married</option><option value="no" ${d.married === "no" ? "selected" : ""}>Unmarried</option></select>
    </div>
    <div class="field"><label>Marriage date (anniversary ke liye)</label><input id="mpMarriageDate" type="date" value="${v(d.marriage?.date || marriageDateOf(p))}"></div>`;
}
let profileModalLocked = false; // true while the edit form is open: outside click / Esc must not discard typed data
let profileModalOrigin = "edit"; // "view" = opened from the tree (Cancel/Save go back to the view), "edit" = opened straight into the form
function profileModalShell(html) {
  let m = document.getElementById("editModal");
  if (!m) {
    m = document.createElement("div");
    m.id = "editModal"; m.className = "modal-overlay";
    m.onclick = e => { if (e.target === m && !profileModalLocked) closeEditProfile(); };
    document.body.appendChild(m);
    document.body.style.overflow = "hidden";
  }
  m.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true">${html}</div>`;
  return m;
}
/* Which profile fields are filled, and how much of the profile that is (middle name / date of death are optional, so not counted). */
function profileFieldList(p) {
  const n = nameParts(p), d = p.details || {};
  const married = d.married === "yes" ? "Married" : d.married === "no" ? "Unmarried" : "";
  return [
    ["Name", [n.first, n.middle, n.last].filter(Boolean).join(" "), !!(n.first && n.last)],
    ["Gender", p.gender, !!p.gender],
    ["Date of birth", fmtDate(p.dob), !!p.dob],
    ["Photo", p.avatar_url ? "Added" : "", !!p.avatar_url],
    ["Mobile", showMobile(p), !!p.mobile],
    ["Email", showEmail(p), !!p.email],
    ["State", d.state, !!d.state],
    ["City", d.city, !!d.city],
    ["Married", married, !!married]
  ];
}
function profileCompletion(p) {
  const f = profileFieldList(p), done = f.filter(x => x[2]).length;
  return { done, total: f.length, pct: Math.round(done * 100 / f.length), missing: f.filter(x => !x[2]).map(x => x[0]) };
}
/* Popup body: only the details that are actually filled, plus a completion bar. */
function filledDetailsHTML(p) {
  const c = profileCompletion(p), d = p.details || {};
  const row = (label, val) => val ? `<div class="row"><span class="muted">${label}</span><span>${esc(val)}</span></div>` : "";
  const married = d.married === "yes" ? "Married" : d.married === "no" ? "Unmarried" : "";
  const bar = `<div class="pc-wrap"><div class="pc-head"><b>Profile ${c.pct}% complete</b><span class="muted">${c.done}/${c.total} details</span></div>
    <div class="pc-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${c.pct}"><span style="width:${c.pct}%"></span></div>
    ${c.missing.length ? `<div class="muted pc-miss">Baaki: ${esc(c.missing.join(", "))}</div>` : `<div class="muted pc-miss">Saari details bhari hui hain ✓</div>`}</div>`;
  const spLabel = p.gender === "Female" ? "Husband" : p.gender === "Male" ? "Wife" : "Spouse";
  return bar + row("Date of death", fmtDate(d.dod)) + profileFieldList(p).map(([label, val]) => label === "Name" || label === "Photo" ? "" : row(label, val)).join("")
    + row(spLabel, spouseCardLine(p)) + row("Marriage date", fmtDate(marriageDateOf(p)));
}
/* ---------------- person wall: posts, likes, comments, tags. Used in the person's Wall popup (ctx "m") and in the Wall tab feed (ctx "f") ---------------- */
let wallPersonId = null, wallTags = [], wallOpenComments = new Set(), wallComposerOnly = false;
function fmtDateTime(d) { if (!d) return ""; const x = new Date(d); return Number.isNaN(x.getTime()) ? "" : x.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }); }
function wallErr(e) { const m = e.message || ""; if (/p_place_name|place_name|wall-location/i.test(m)) return "Run supabase-wall-location.sql in Supabase first"; if (/p_media|wall-media|bucket not found/i.test(m)) return "Run supabase-wall-media.sql in Supabase first"; if (/my_reaction|reactions|set_wall_reaction/i.test(m)) return "Run supabase-wall-reactions.sql in Supabase first"; return /No access/i.test(m) ? m : /list_person_wall|list_wall_feed|toggle_wall_like|add_person_wall_post|list_wall_comments|add_wall_comment|function|schema cache/i.test(m) ? "Run supabase-person-wall.sql in Supabase first" : (m || "Something went wrong"); }
function wallComposerHTML(placeholder) {
  return `<div class="wall-compose">
    <textarea id="wallText" rows="3" maxlength="2000" placeholder="${esc(placeholder)}"></textarea>
    <div id="wallTagChips" class="wall-chips"></div>
    <div id="wallTagPicker" hidden></div>
    <div id="wallMediaChips" class="wall-media-chips"></div>
    <div id="wallLocChip" class="wall-chips"></div>
    ${wallLocPanelHTML()}
    <div class="wall-compose-actions"><button type="button" class="ghost" onclick="wallToggleTagPicker()">🏷 Tag</button><button type="button" class="ghost" onclick="wallPickMedia()">📎 Photo / Video</button><button type="button" class="ghost" onclick="wallToggleLoc()">📍 Location</button><button type="button" class="primary" id="wallPostBtn" onclick="wallPost()">Post</button></div>
  </div>`;
}
function openPersonWall(id) {
  const p = personById(id); if (!p) return;
  wallPersonId = id; wallFiles = []; wallTags = []; wallOpenComments = new Set(); wallComposerOnly = false; wishKey = null;
  profileModalOrigin = "view"; profileModalLocked = false;
  profileModalShell(`<div class="modal-head"><h3>📝 ${esc(p.name)}'s Wall</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="modal-body">
      ${wallComposerHTML("Write on " + p.name + "'s wall…")}
      <div id="wallList"><p class="muted">Loading…</p></div>
    </div>
    <div class="actions modal-foot"><button type="button" class="ghost" onclick="openProfilePopup('${esc(id)}')">← Profile</button></div>`);
  loadPersonWall();
}
/* "New post" on the Wall tab: always writes on MY OWN wall. */
function openNewWallPost() {
  const mp = myself();
  if (!mp) { toast("Pehle apna profile claim karo"); return; }
  wallPersonId = mp.id; wallFiles = []; wallTags = []; wallOpenComments = new Set(); wallComposerOnly = true; wishKey = null;
  profileModalOrigin = "view"; profileModalLocked = false;
  profileModalShell(`<div class="modal-head"><h3>✍️ New post</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="modal-body">
      ${wallComposerHTML("Kya share karna hai, " + (mp.name || "") + "?")}
      <p class="muted" style="font-size:12.5px;margin:0">Ye post aapki apni wall par jayegi aur poori family ke feed me dikhegi.</p>
    </div>`);
}
function wallRenderTags() {
  const box = document.getElementById("wallTagChips"); if (!box) return;
  box.innerHTML = wallTags.map(t => `<span class="wall-chip">🏷 ${esc(personById(t)?.name || "")}<button type="button" aria-label="Remove tag" onclick="wallRemoveTag('${esc(t)}')">✕</button></span>`).join("");
}
function wallRenderTagPicker() {
  const el = document.getElementById("wallTagPicker"); if (!el) return;
  const opts = mergeCandidates().filter(x => x.id !== wallPersonId && !wallTags.includes(x.id)).sort((a, b) => a.name.localeCompare(b.name))
    .map(x => `<option value="${esc(x.id)}">${esc(x.name)}${kinLine(x) ? " — " + esc(kinLine(x)) : ""}</option>`).join("");
  el.innerHTML = `<select onchange="wallAddTag(this.value)"><option value="">Select a person to tag…</option>${opts}</select>`;
}
function wallToggleTagPicker() { const el = document.getElementById("wallTagPicker"); if (!el) return; el.hidden = !el.hidden; if (!el.hidden) wallRenderTagPicker(); }
function wallAddTag(pid) { if (!pid || wallTags.includes(pid)) return; wallTags.push(pid); wallRenderTags(); wallRenderTagPicker(); }
function wallRemoveTag(pid) { wallTags = wallTags.filter(x => x !== pid); wallRenderTags(); wallRenderTagPicker(); }
/* ---- photos / videos on posts (private bucket "wall-media"; run supabase-wall-media.sql) ---- */
const WALL_MAX_FILES = 4, WALL_MAX_VIDEO_MB = 40;
const WALL_VIDEO_EXT = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };
let wallFiles = [];
function wallPickMedia() {
  const input = document.createElement("input");
  input.type = "file"; input.multiple = true; input.accept = "image/*,video/mp4,video/quicktime,video/webm";
  input.onchange = () => wallAddFiles([...input.files]);
  input.click();
}
function wallAddFiles(list) {
  for (const f of list) {
    if (wallFiles.length >= WALL_MAX_FILES) { toast(`Ek post mein max ${WALL_MAX_FILES} files`); break; }
    const isV = f.type.startsWith("video/"), isI = f.type.startsWith("image/");
    if (!isV && !isI) { toast("Sirf photo ya video chun sakte hain"); continue; }
    if (isV && !WALL_VIDEO_EXT[f.type]) { toast("Video MP4, MOV ya WebM hona chahiye"); continue; }
    if (isV && f.size > WALL_MAX_VIDEO_MB * 1048576) { toast(`Video ${WALL_MAX_VIDEO_MB}MB se chhota hona chahiye`); continue; }
    f._url = isI ? URL.createObjectURL(f) : null;
    wallFiles.push(f);
  }
  wallRenderFiles();
}
function wallRemoveFile(i) { const f = wallFiles[i]; if (f?._url) URL.revokeObjectURL(f._url); wallFiles.splice(i, 1); wallRenderFiles(); }
function wallRenderFiles() {
  const box = document.getElementById("wallMediaChips"); if (!box) return;
  box.innerHTML = wallFiles.map((f, i) => `<div class="wall-thumb">${f._url ? `<img src="${f._url}" alt="">` : `<span class="vid">🎬<small>${esc(f.name.slice(0, 14))}</small></span>`}<button type="button" aria-label="Remove" onclick="wallRemoveFile(${i})">✕</button></div>`).join("");
}
async function wallPrepImage(file) {       // shrink to max 1600px JPEG (keeps GIFs as they are so they stay animated)
  if (file.type === "image/gif") return { blob: file, type: "image/gif", ext: "gif" };
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch (e) { throw new Error("Ye photo process nahi ho paayi (JPG ya PNG try karein)"); }
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.85));
  if (!blob) throw new Error("Photo process nahi ho paayi");
  return { blob, type: "image/jpeg", ext: "jpg" };
}
async function wallHydrateMedia(root) {    // turn data-wm paths into short-lived signed URLs
  if (!root || !supabase) return;
  const els = [...root.querySelectorAll("[data-wm]")]; if (!els.length) return;
  const { data, error } = await supabase.storage.from("wall-media").createSignedUrls([...new Set(els.map(e => e.dataset.wm))], 3600);
  if (error || !data) return;
  const urls = new Map(data.map(d => [d.path, d.signedUrl]));
  els.forEach(e => {
    const u = urls.get(e.dataset.wm);
    if (u) e.src = u; else { const n = document.createElement("div"); n.className = "muted"; n.textContent = "Media available nahi hai"; e.replaceWith(n); }
  });
}
/* ---- save / share a post's photo or video (WhatsApp etc. through the phone's share sheet; download as a fallback) ---- */
const WALL_MIME_EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };
async function wallMediaFile(url) {
  const r = await fetch(url); if (!r.ok) throw new Error("fetch failed");
  const blob = await r.blob();
  return new File([blob], `familytree-${Date.now()}.${WALL_MIME_EXT[blob.type] || "jpg"}`, { type: blob.type });
}
async function wallMediaDownload(url) {
  try {
    const f = await wallMediaFile(url), a = document.createElement("a");
    a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (e) { window.open(url, "_blank"); }
}
async function wallMediaShare(url) {
  try {
    const f = await wallMediaFile(url);
    if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: "FamilyTree" }); return; }
    toast("Is device par seedha share nahi ho sakta. Download ho raha hai, phir WhatsApp me bhej do");
    wallMediaDownload(url);
  } catch (e) { if (e && e.name === "AbortError") return; toast("Share nahi ho paya. Download try karo"); }
}
function wallSaveMedia(btn, mode) {   // buttons on a video
  const v = btn.closest(".wall-vwrap")?.querySelector("video"); if (!v?.src) { toast("Video abhi load ho raha hai"); return; }
  (mode === "share" ? wallMediaShare : wallMediaDownload)(v.src);
}
function wallViewImage(url) {
  if (!url) return;
  const el = document.createElement("div"); el.className = "modal-overlay wall-viewer"; el.style.zIndex = 140; el.style.background = "rgba(0,0,0,.88)";
  el.innerHTML = `<img src="${esc(url)}" alt="" style="max-width:100%;max-height:calc(100% - 64px);border-radius:8px">
    <div class="wall-viewer-bar"><button type="button" data-a="share">📤 Share</button><button type="button" data-a="download">⬇ Download</button><button type="button" data-a="close">✕ Close</button></div>`;
  el.onclick = e => {
    const a = e.target.closest && e.target.closest("button")?.dataset.a;
    if (a === "share") wallMediaShare(url); else if (a === "download") wallMediaDownload(url); else if (a === "close" || e.target === el) el.remove();
  };
  document.body.appendChild(el);
}
/* ---- location on posts ----
   Type a place name / lat+lng by hand, use phone GPS, search a place by name, paste a Google Maps link, or tap on a map.
   Search + map use OpenStreetMap (free, no API key). Viewers tap the 📍 tag to open it in Google Maps. */
let wallMap = null, wallMarker = null, wallLocHits = [];
function wallLocPanelHTML() {
  wallMap = null; wallMarker = null; wallLocHits = [];
  return `<div id="wallLocPanel" class="wall-loc" hidden>
    <input id="wallLocName" maxlength="160" placeholder="Jagah ka naam (e.g. Kuldevi Mandir, Jaipur)" oninput="wallLocRender()">
    <div class="wall-loc-row"><button type="button" class="ghost" onclick="wallLocGPS()">📡 Meri current location</button><button type="button" class="ghost" onclick="wallLocSearch()">🔍 Naam se dhundho</button></div>
    <div id="wallLocResults" class="wall-loc-results"></div>
    <input id="wallLocLink" placeholder="Google Maps link ya coordinates paste karo" onchange="wallLocPaste(this.value)" onpaste="setTimeout(() => wallLocPaste(this.value), 0)">
    <div class="wall-loc-row"><input id="wallLat" inputmode="decimal" placeholder="Latitude" oninput="wallLocRender()"><input id="wallLng" inputmode="decimal" placeholder="Longitude" oninput="wallLocRender()"></div>
    <div class="wall-loc-row"><button type="button" class="ghost" onclick="wallLocToggleMap()">🗺 Map pe chunein</button><button type="button" class="ghost" onclick="wallLocClear()">✕ Location hatao</button></div>
    <div id="wallLocMap" class="wall-loc-map" hidden></div>
  </div>`;
}
const wallMapsUrl = l => (l.lat != null && l.lng != null) ? `https://www.google.com/maps?q=${Number(l.lat)},${Number(l.lng)}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l.name || "")}`;
function wallLocTagHTML(m) {
  if (!m.place_name && m.lat == null) return "";
  const label = m.place_name || `${Number(m.lat).toFixed(5)}, ${Number(m.lng).toFixed(5)}`;
  return `<div class="wall-chips"><a class="wall-chip link wall-loc-tag" href="${esc(wallMapsUrl({ name: m.place_name, lat: m.lat, lng: m.lng }))}" target="_blank" rel="noopener">📍 ${esc(label)}</a></div>`;
}
function wallToggleLoc() { const el = document.getElementById("wallLocPanel"); if (el) el.hidden = !el.hidden; }
/* Returns {name, lat, lng} (any may be null), null if nothing entered, or false (after a toast) if the numbers are invalid. */
function wallLocRead() {
  const v = id => (document.getElementById(id)?.value || "").trim();
  const name = v("wallLocName"), la = v("wallLat"), lo = v("wallLng");
  if (!name && !la && !lo) return null;
  let lat = null, lng = null;
  if (la || lo) {
    lat = Number(la.replace(",", ".")); lng = Number(lo.replace(",", "."));
    if (!la || !lo || !isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) { toast("Latitude (-90 se 90) aur Longitude (-180 se 180) dono sahi likho"); return false; }
  }
  return { name: name || null, lat, lng };
}
function wallLocRender() {
  const box = document.getElementById("wallLocChip"); if (!box) return;
  const v = id => (document.getElementById(id)?.value || "").trim();
  const name = v("wallLocName"), la = v("wallLat"), lo = v("wallLng");
  const label = name || (la && lo ? `${la}, ${lo}` : "");
  box.innerHTML = label ? `<span class="wall-chip">📍 ${esc(label)}<button type="button" aria-label="Remove location" onclick="wallLocClear()">✕</button></span>` : "";
}
function wallLocClear() {
  ["wallLocName", "wallLat", "wallLng", "wallLocLink"].forEach(id => { const e = document.getElementById(id); if (e) e.value = ""; });
  const r = document.getElementById("wallLocResults"); if (r) r.innerHTML = "";
  if (wallMarker && wallMap) { wallMap.removeLayer(wallMarker); wallMarker = null; }
  wallLocRender();
}
async function wallLocSet(lat, lng, name, opts = {}) {
  lat = Number(lat); lng = Number(lng);
  if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
  document.getElementById("wallLat").value = lat.toFixed(6); document.getElementById("wallLng").value = lng.toFixed(6);
  const nm = document.getElementById("wallLocName");
  if (name) nm.value = name;
  wallLocRender();
  if (wallMap) wallMapPin(lat, lng, !opts.fromMap);
  if (!name && !nm.value.trim()) {          // fill the place name automatically (reverse geocode); user can still edit it
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&lat=${lat}&lon=${lng}`, { headers: { "Accept-Language": "en" } });
      const j = await r.json();
      const nmNow = document.getElementById("wallLocName");
      if (j?.display_name && nmNow && !nmNow.value.trim()) { nmNow.value = j.display_name.split(", ").slice(0, 3).join(", "); wallLocRender(); }
    } catch (e) { /* offline / blocked: coordinates are enough */ }
  }
}
function wallLocGPS() {
  if (!navigator.geolocation) { toast("Is browser mein GPS support nahi hai"); return; }
  toast("Location dhundh rahe hain…");
  navigator.geolocation.getCurrentPosition(
    pos => wallLocSet(pos.coords.latitude, pos.coords.longitude),
    err => toast(err.code === 1 ? "Location permission allow karo (browser/phone settings)" : "Location nahi mili, dobara try karo"),
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
}
async function wallLocSearch() {
  const q = (document.getElementById("wallLocName")?.value || "").trim();
  const box = document.getElementById("wallLocResults"); if (!box) return;
  if (q.length < 3) { toast("Pehle jagah ka naam likho (kam se kam 3 akshar)"); return; }
  box.innerHTML = '<p class="muted">Dhundh rahe hain…</p>';
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`, { headers: { "Accept-Language": "en" } });
    wallLocHits = await r.json();
  } catch (e) { box.innerHTML = '<p class="muted">Search nahi ho paya. Internet check karo ya lat/lng khud daalo.</p>'; return; }
  box.innerHTML = wallLocHits.length
    ? wallLocHits.map((h, i) => `<button type="button" class="wall-loc-hit" onclick="wallLocPick(${i})">📍 ${esc(h.display_name)}</button>`).join("")
    : '<p class="muted">Kuchh nahi mila. Thoda alag likh ke try karo, ya map pe chuno.</p>';
}
function wallLocPick(i) {
  const h = wallLocHits[i]; if (!h) return;
  wallLocSet(h.lat, h.lon, h.display_name.split(", ").slice(0, 3).join(", "));
  document.getElementById("wallLocResults").innerHTML = "";
}
/* Understands: full Google Maps links (.../@lat,lng,.. | ...!3dLAT!4dLNG | ?q=lat,lng | ?ll=lat,lng) and plain "lat, lng". */
function wallLocParse(s) {
  s = decodeURIComponent(String(s || "").trim());
  const num = "(-?\\d{1,3}(?:\\.\\d+)?)";
  const pats = [new RegExp("!3d" + num + "!4d" + num), new RegExp("@" + num + ",\\s*" + num), new RegExp("[?&](?:q|ll|query|destination|center)=" + num + ",\\s*" + num), new RegExp("^" + num + "\\s*[,\\s]\\s*" + num + "$")];
  for (const re of pats) { const m = s.match(re); if (m && Math.abs(m[1]) <= 90 && Math.abs(m[2]) <= 180) return { lat: +m[1], lng: +m[2] }; }
  return null;
}
function wallLocPaste(v) {
  v = (v || "").trim(); if (!v) return;
  const c = wallLocParse(v);
  if (c) { wallLocSet(c.lat, c.lng); toast("Location mil gayi"); return; }
  if (/maps\.app\.goo\.gl|goo\.gl\/maps/i.test(v)) toast("Ye chhota link hai. Browser mein khol ke poora link copy karo, ya map me pin dabake coordinates copy karo");
  else toast("Is link se coordinates nahi mile. Poora Google Maps link ya 'lat, lng' paste karo");
}
async function wallMapPin(lat, lng, pan) {
  if (!wallMap) return;
  const L = wallMap._L;
  if (wallMarker) wallMarker.setLatLng([lat, lng]);
  else {
    wallMarker = L.marker([lat, lng], { draggable: true }).addTo(wallMap);
    wallMarker.on("dragend", () => { const p = wallMarker.getLatLng(); wallLocSet(p.lat, p.lng, null, { fromMap: true }); });
  }
  if (pan) wallMap.setView([lat, lng], Math.max(wallMap.getZoom(), 15));
}
function wallLoadLeaflet() {   // Leaflet comes from a CDN on first use, so nothing needs to be installed with npm
  if (window.L) return Promise.resolve(window.L);
  return new Promise((res, rej) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
    css.integrity = "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY="; css.crossOrigin = ""; document.head.appendChild(css);
    const s = document.createElement("script"); s.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
    s.integrity = "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo="; s.crossOrigin = "";
    s.onload = () => window.L ? res(window.L) : rej(new Error("leaflet missing")); s.onerror = () => rej(new Error("leaflet load failed")); document.head.appendChild(s);
  });
}
async function wallLocToggleMap() {
  const box = document.getElementById("wallLocMap"); if (!box) return;
  box.hidden = !box.hidden; if (box.hidden) return;
  if (wallMap) { setTimeout(() => wallMap.invalidateSize(), 50); return; }
  box.textContent = "Map load ho raha hai…";
  try {
    const L = await wallLoadLeaflet();
    box.textContent = "";
    const la = parseFloat(document.getElementById("wallLat").value), lo = parseFloat(document.getElementById("wallLng").value), has = isFinite(la) && isFinite(lo);
    wallMap = L.map(box).setView(has ? [la, lo] : [22.5, 79], has ? 15 : 5);
    wallMap._L = L;
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(wallMap);
    wallMap.on("click", e => wallLocSet(e.latlng.lat, e.latlng.lng, null, { fromMap: true }));
    if (has) wallMapPin(la, lo, false);
    setTimeout(() => wallMap && wallMap.invalidateSize(), 80);
  } catch (e) { console.warn("map load failed", e); box.textContent = "Map load nahi hua. Lat/lng khud daal sakte ho."; }
}
async function wallPost() {
  const t = document.getElementById("wallText"); const body = (t?.value || "").trim();
  if (!body && !wallFiles.length) { toast("Kuch likho ya photo/video jodo"); return; }
  if (!supabase || !currentUser) { toast("Sign in to post"); return; }
  const loc = wallLocRead(); if (loc === false) return;
  const btn = document.getElementById("wallPostBtn");
  if (btn) { btn.disabled = true; btn.textContent = wallFiles.length ? "Uploading…" : "Posting…"; }
  const uploaded = [];
  try {
    for (const f of wallFiles) {
      const isV = f.type.startsWith("video/");
      const prep = isV ? { blob: f, type: f.type, ext: WALL_VIDEO_EXT[f.type] } : await wallPrepImage(f);
      const path = `${currentUser.id}/${crypto.randomUUID()}.${prep.ext}`;
      const { error: upErr } = await supabase.storage.from("wall-media").upload(path, prep.blob, { contentType: prep.type, cacheControl: "3600" });
      if (upErr) throw upErr;
      uploaded.push({ path, type: isV ? "video" : "image" });
    }
    const { error } = await supabase.rpc("add_person_wall_post", { p_person_id: wallPersonId, p_body: body, p_tagged: wallTags, p_media: uploaded, p_place_name: loc?.name || null, p_lat: loc?.lat ?? null, p_lng: loc?.lng ?? null });
    if (error) throw error;
  } catch (e) {
    if (uploaded.length) supabase.storage.from("wall-media").remove(uploaded.map(u => u.path)).catch(() => {});   // don't leave orphan files
    toast(wallErr(e));
    if (btn) { btn.disabled = false; btn.textContent = "Post"; }
    return;
  }
  toast(wishKey ? "Wish bhej di 🎉" : "Posted");
  evMarkWished();
  wallFiles.forEach(f => f._url && URL.revokeObjectURL(f._url)); wallFiles = [];
  if (wallComposerOnly) closeEditProfile();
  else { t.value = ""; wallTags = []; wallRenderTags(); wallRenderFiles(); wallLocClear(); if (btn) { btn.disabled = false; btn.textContent = "Post"; } const pk = document.getElementById("wallTagPicker"); if (pk) pk.hidden = true; loadPersonWall(); }
  if (document.getElementById("wallFeed")) loadWallFeed(); // Wall tab is open behind the popup: refresh it too
}
function wallPostHTML(m, ctx) {
  const tags = (m.tagged || []).map(t => `<button type="button" class="wall-chip link" onclick="openProfilePopup('${esc(t.id)}')">🏷 ${esc(t.name)}</button>`).join("");
  const id = esc(m.id), k = ctx + "-" + id;
  const onWall = m.person_id && !m.on_own_wall ? ` <span class="muted">›</span> <button type="button" class="wall-link" onclick="openPersonWall('${esc(m.person_id)}')">${esc(m.person_name || "")}'s wall</button>` : "";
  const media = Array.isArray(m.media) ? m.media : [];
  const mediaHTML = media.length ? `<div class="wall-media n${Math.min(media.length, 4)}">${media.map(x => x.type === "video"
    ? `<div class="wall-vwrap"><video data-wm="${esc(x.path)}" controls playsinline preload="metadata"></video><div class="wall-vact"><button type="button" title="Share" onclick="wallSaveMedia(this,'share')">📤</button><button type="button" title="Download" onclick="wallSaveMedia(this,'download')">⬇</button></div></div>`
    : `<img data-wm="${esc(x.path)}" alt="Post photo" loading="lazy" onclick="wallViewImage(this.src)">`).join("")}</div>` : "";
  return `<div class="wall-post" id="wp-${k}" data-media="${esc(JSON.stringify(media.map(x => x.path)))}">
    <div class="wall-post-head"><span><b>${esc(m.author_name || "Family member")}</b>${onWall} <span class="muted">· ${esc(fmtDateTime(m.created_at))}</span></span>
      ${m.can_delete ? `<button type="button" class="ghost" title="Delete" onclick="wallDeletePost('${jsq(id)}','${ctx}')">🗑</button>` : ""}</div>
    ${m.body ? `<div class="wall-body">${esc(m.body)}</div>` : ""}${mediaHTML}${wallLocTagHTML(m)}
    ${tags ? `<div class="wall-chips">With ${tags}</div>` : ""}
    <div class="wall-actions">
      <div class="wall-react" id="wr-${k}">${wallReactHTML(m.id, ctx, m.reactions || (Number(m.like_count) ? { heart: Number(m.like_count) } : {}), m.my_reaction || (m.liked_by_me ? "heart" : null))}</div>
      <button type="button" class="wall-act" onclick="wallToggleComments('${jsq(id)}','${ctx}')">💬 <span id="wcn-${k}">${Number(m.comment_count) || 0}</span></button>
    </div>
    <div class="wall-comments" id="wc-${k}" hidden></div>
  </div>`;
}
function wallReopenComments(ctx) { [...wallOpenComments].filter(x => x.startsWith(ctx + ":")).forEach(x => wallLoadComments(x.slice(ctx.length + 1), ctx)); }
async function loadPersonWall() {
  const pid = wallPersonId;
  const box = document.getElementById("wallList"); if (!box) return;
  if (!supabase || !currentUser) { box.innerHTML = '<p class="muted">Sign in to see the wall.</p>'; return; }
  const { data, error } = await supabase.rpc("list_person_wall", { p_person_id: pid });
  const now = document.getElementById("wallList");
  if (!now || wallPersonId !== pid) return; // closed or switched to another person
  if (error) { now.innerHTML = `<p class="muted">${esc(wallErr(error))}</p>`; return; }
  now.innerHTML = (data || []).map(m => wallPostHTML(m, "m")).join("") || '<p class="muted">Abhi kisi ne kuchh nahi likha. Pehli post aap likho.</p>';
  wallHydrateMedia(now);
  wallReopenComments("m");
}
/* Wall tab: everyone's posts in the tree, newest first. */
async function loadWallFeed() {
  const box = document.getElementById("wallFeed"); if (!box) return;
  if (!supabase || !currentUser || !state.treeId) { box.innerHTML = '<p class="muted">Sign in to see the family feed.</p>'; return; }
  const { data, error } = await supabase.rpc("list_wall_feed", { p_tree_id: state.treeId });
  const now = document.getElementById("wallFeed"); if (!now) return;
  if (error) { now.innerHTML = `<p class="muted">${esc(wallErr(error))}</p>`; return; }
  now.innerHTML = (data || []).map(m => wallPostHTML(m, "f")).join("") || '<p class="muted">Abhi kisi ne kuchh post nahi kiya. "New post" se shuruaat karo.</p>';
  wallHydrateMedia(now);
  wallReopenComments("f");
}
function wallRefresh(ctx) { if (ctx === "f") loadWallFeed(); else { loadPersonWall(); if (document.getElementById("wallFeed")) loadWallFeed(); } }
/* ---- reactions: one per person per post (tap the button, pick an emoji; pick the same one again to remove it) ---- */
const WALL_REACTIONS = [["like", "👍", "Like"], ["heart", "❤️", "Pyaar"], ["laugh", "😂", "Haha"], ["sad", "😢", "Dukh"], ["namaste", "🙏", "Namaste"], ["highfive", "🙌", "High five"]];
function wallReactHTML(postId, ctx, reactions, mine) {
  const id = esc(postId), cur = WALL_REACTIONS.find(r => r[0] === mine);
  const summary = WALL_REACTIONS.map(r => [r, Number((reactions || {})[r[0]]) || 0]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1])
    .map(([r, n]) => `<span class="wall-rx${r[0] === mine ? " mine" : ""}">${r[1]} ${n}</span>`).join("");
  return `<button type="button" class="wall-act${cur ? " on" : ""}" onclick="wallReactToggle('${jsq(id)}','${ctx}')">${cur ? cur[1] : "🙂 React"}</button>${summary}
    <div class="wall-picker" hidden>${WALL_REACTIONS.map(r => `<button type="button" class="${r[0] === mine ? "sel" : ""}" aria-label="${esc(r[2])}" onclick="wallReact('${jsq(id)}','${ctx}','${r[0]}')">${r[1]}</button>`).join("")}</div>`;
}
function wallReactToggle(postId, ctx) { const pk = document.querySelector(`#wr-${ctx}-${postId} .wall-picker`); if (pk) pk.hidden = !pk.hidden; }
async function wallReact(postId, ctx, key) {
  if (!supabase || !currentUser) { toast("Sign in to react"); return; }
  const { data, error } = await supabase.rpc("set_wall_reaction", { p_post_id: postId, p_reaction: key });
  if (error) { toast(/set_wall_reaction|function|schema cache/i.test(error.message || "") ? "Run supabase-wall-reactions.sql in Supabase first" : wallErr(error)); return; }
  const r = Array.isArray(data) ? data[0] : data; if (!r) return;
  const box = document.getElementById(`wr-${ctx}-${postId}`); if (box) box.innerHTML = wallReactHTML(postId, ctx, r.reactions || {}, r.my_reaction || null);
}
function wallToggleComments(postId, ctx) {
  const box = document.getElementById("wc-" + ctx + "-" + postId); if (!box) return;
  const key = ctx + ":" + postId;
  if (!box.hidden) { box.hidden = true; wallOpenComments.delete(key); return; }
  wallOpenComments.add(key); wallLoadComments(postId, ctx);
}
async function wallLoadComments(postId, ctx) {
  const k = ctx + "-" + postId;
  const box = document.getElementById("wc-" + k); if (!box) return;
  box.hidden = false;
  const { data, error } = await supabase.rpc("list_wall_comments", { p_post_id: postId });
  if (error) { box.innerHTML = `<p class="muted">${esc(wallErr(error))}</p>`; return; }
  const typed = document.getElementById("wci-" + k)?.value || "";
  const list = (data || []).map(c => `<div class="wall-comment"><span><b>${esc(c.author_name || "Family member")}</b> <span class="muted">· ${esc(fmtDateTime(c.created_at))}</span>
      <div class="wall-body">${esc(c.body)}</div></span>
      ${c.can_delete ? `<button type="button" class="ghost" title="Delete" onclick="wallDeleteComment('${esc(c.id)}','${esc(postId)}','${ctx}')">🗑</button>` : ""}</div>`).join("");
  box.innerHTML = `${list || '<p class="muted" style="margin:0 0 8px">Abhi koi comment nahi.</p>'}
    <div class="wall-cform"><input id="wci-${k}" maxlength="1000" placeholder="Write a comment…" onkeydown="if(event.key==='Enter'){wallAddComment('${esc(postId)}','${ctx}')}"><button type="button" class="primary" onclick="wallAddComment('${esc(postId)}','${ctx}')">Send</button></div>`;
  const inp = document.getElementById("wci-" + k); if (inp) inp.value = typed;
  const n = document.getElementById("wcn-" + k); if (n) n.textContent = (data || []).length;
}
async function wallAddComment(postId, ctx) {
  const inp = document.getElementById("wci-" + ctx + "-" + postId); const body = (inp?.value || "").trim();
  if (!body) return;
  const { error } = await supabase.rpc("add_wall_comment", { p_post_id: postId, p_body: body });
  if (error) { toast(wallErr(error)); return; }
  inp.value = ""; wallLoadComments(postId, ctx);
}
async function wallDeleteComment(id, postId, ctx) {
  if (!confirm("Delete this comment?")) return;
  const { error } = await supabase.rpc("delete_wall_comment", { p_id: id });
  if (error) { toast(wallErr(error)); return; }
  wallLoadComments(postId, ctx);
}
async function wallDeletePost(id, ctx) {
  if (!confirm("Delete this post?")) return;
  let paths = []; try { paths = JSON.parse(document.getElementById("wp-" + ctx + "-" + id)?.dataset.media || "[]"); } catch (e) {}
  const { error } = await supabase.rpc("delete_person_wall_post", { p_id: id });
  if (error) { toast(wallErr(error)); return; }
  if (paths.length) supabase.storage.from("wall-media").remove(paths).catch(() => {});   // only the uploader's own files can be removed
  wallOpenComments.delete(ctx + ":" + id); wallRefresh(ctx);
}
/* Popup that shows a person's profile (opened by clicking a card in the tree). */
let popupPersonId = null;
function openProfilePopup(id) {
  const p = personById(id); if (!p) return;
  if (treeViewing?.friend) {
    profileModalShell(`<div class="modal-head"><h3>Profile</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="modal-body"><div style="display:flex;gap:14px;align-items:center">${avatarHTML(p, "lg")}<div><div style="font-family:var(--font-display);font-size:20px;font-weight:700">${esc(p.name)}</div>
    <div class="muted" style="font-size:12.5px">${p.id === me().id ? "Aapke friend" : esc(deriveRelationship(me().id, p.id).label) + " · " + esc(me().name) + " ke"}</div></div></div></div>`);
    return;
  }
  popupPersonId = id;
  profileModalOrigin = "view";
  profileModalLocked = false;
  const rel = p.me ? "Self" : deriveRelationship(me().id, p.id).label;
  profileModalShell(`<div class="modal-head"><h3>Profile</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="modal-body">
      <div style="display:flex;gap:14px;align-items:center">${avatarHTML(p, "lg " + (p.me ? "gold" : ""))}
        <div><div style="font-family:var(--font-display);font-size:20px;font-weight:700">${esc(p.name)}</div>
        <div class="muted" style="font-size:12.5px;margin:2px 0 2px">${esc(rel)} · ${esc(p.personCode || p.id)}</div>
        ${kinLine(p) ? `<div class="person-kin" style="margin:0 0 6px">${esc(kinLine(p))}</div>` : '<div style="margin-bottom:4px"></div>'}
        ${p.status === "unclaimed" ? '<span class="badge">Unclaimed</span>' : '<span class="badge sage">Claimed</span>'}</div></div>
      <div>${filledDetailsHTML(p)}</div>
      ${linksCardHTML(p)}
    </div>
    <div class="actions modal-foot">
      <button type="button" class="secondary" onclick="openPersonWall('${esc(p.id)}')">📝 Wall</button>
      <button type="button" class="secondary" onclick="openEditLog('${esc(p.id)}')">📜 Log</button>
      ${me() && p.id === me().id ? "" : `<button type="button" class="secondary rel-btn" onclick="openRelationChart('${esc(p.id)}')" title="Aapse kya rishta hai, chart me dekhein">${REL_ICON_SVG} Relation</button>`}
      ${canAddRelativeTo(p.id) ? `<button type="button" class="primary" onclick="openAddRelativeWizard('${esc(p.id)}')">➕ Add Relative</button>` : ""}
      <button type="button" class="ghost" onclick="openFullProfile('${esc(p.id)}')">Open full profile</button>
      ${treeFoldable.has(p.id) || treeExpandable.has(p.id) || treeOpened.has(p.id) ? `<button type="button" class="secondary" onclick="openFamilyOf('${esc(p.id)}')">🌳 Tree kholein</button>` : ""}
      ${canEditPerson(p) ? `<button type="button" class="primary" onclick="openEditProfile('${esc(p.id)}', true)">✏️ Edit</button>` : ""}
    </div>`);
}
function openFullProfile(id) { closeEditProfile(); openProfile(id); }
/* ---------------- Edit log: who changed what, and when (needs supabase-edit-log.sql) ---------------- */
const LOG_FIELDS = { full_name: "Name", dob: "Date of birth", gender: "Gender", mobile: "Mobile", email: "Email", avatar_url: "Profile photo", status: "Profile status",
  claimed_by: "Profile claimed", nickname: "Nickname", show_nickname: "Show nickname", birth_place: "Birth place", current_place: "Current place", life_status: "Life status", Relationship: "Relationship" };
const LOG_ACTIONS = { created: "Profile created", updated: "Edited", relationship_added: "Relationship added", relationship_removed: "Relationship removed" };
function logFieldLabel(f) {
  if (LOG_FIELDS[f]) return LOG_FIELDS[f];
  const base = f.replace(/^details\./, "").replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  return base ? base[0].toUpperCase() + base.slice(1) : f;
}
function logVal(v) { return v == null || v === "" ? "—" : v === "true" ? "Yes" : v === "false" ? "No" : v; }
function logChangeHTML(c) {
  if (c.field === "Relationship") return `<li>${esc(c.new || "")}</li>`;
  const label = `<b>${esc(logFieldLabel(c.field))}</b>`;
  if (!("old" in c) && !("new" in c)) return `<li>${label} <span class="muted">changed</span></li>`;     // hidden (private) value
  if (c.old == null || c.old === "") return `<li>${label} <span class="muted">added:</span> ${esc(logVal(c.new))}</li>`;
  if (c.new == null || c.new === "") return `<li>${label} <span class="muted">removed</span> <s>${esc(logVal(c.old))}</s></li>`;
  return `<li>${label}: <s class="muted">${esc(logVal(c.old))}</s> → ${esc(logVal(c.new))}</li>`;
}
function logTime(iso) {
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}
async function fillEditLog(body, id) {
  if (!supabase || !currentUser) { body.innerHTML = `<p class="muted">Edit log sirf Supabase se connected app mein dikhta hai.</p>`; return; }
  const { data, error } = await supabase.rpc("list_person_edit_log", { p_person_id: id });
  if (!body.isConnected) return;          // user moved on
  if (error) {
    const missing = /list_person_edit_log|schema cache|does not exist/i.test(error.message || "");
    body.innerHTML = `<p class="muted">${missing ? "Pehle Supabase mein <b>supabase-edit-log.sql</b> chalaiye." : esc(error.message || "Log load nahi ho paaya")}</p>`;
    return;
  }
  if (!data?.length) { body.innerHTML = `<p class="muted">Abhi koi edit record nahi hua. Log tab se shuru hota hai jab se <b>supabase-edit-log.sql</b> chali hai.</p>`; return; }
  body.innerHTML = `<div class="edit-log">${data.map(e => {
    const mine = currentUser && e.actor_id === currentUser.id;
    const items = (e.changes || []).map(logChangeHTML).join("");
    return `<div class="edit-log-item"><div class="edit-log-head"><b>${esc(e.actor_name || "Family member")}${mine ? " (aap)" : ""}</b> <span class="badge ${e.action === "updated" ? "plum" : "sage"}">${esc(LOG_ACTIONS[e.action] || e.action)}</span></div>
      <div class="muted" style="font-size:12px;margin:2px 0 4px">${esc(logTime(e.created_at))}</div>${items ? `<ul>${items}</ul>` : ""}</div>`;
  }).join("")}</div>`;
}
async function openEditLog(id) {            // popup version (used from the profile popup)
  const p = personById(id); if (!p) return;
  profileModalOrigin = "view"; profileModalLocked = false;
  const back = `<button type="button" class="ghost" onclick="openProfilePopup('${esc(id)}')">← Profile</button>`;
  profileModalShell(`<div class="modal-head"><h3>📜 Edit log — ${esc(p.name)}</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="modal-body" id="editLogBody"><p class="muted">Loading…</p></div><div class="actions modal-foot">${back}</div>`);
  await fillEditLog(document.getElementById("editLogBody"), id);
}
/* Full profile page: Edit / Edit log / Delete swap the area below the header instead of opening a popup. */
let profilePanelMode = "details", profileInline = false;
function profilePanelDefault(p) { return canEditPerson(p) ? personDetailsCard(p) : ""; }
function setProfilePanel(mode, id) {
  const p = personById(id), box = document.getElementById("profilePanel"); if (!p || !box) return;
  if (mode === profilePanelMode) mode = "details";            // tapping the active button again goes back to the details
  profilePanelMode = mode; profileInline = false;
  document.querySelectorAll(".profile-actions [data-pp]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.pp === mode)));
  const back = `<button type="button" class="ghost" onclick="setProfilePanel('details','${esc(id)}')">← Back</button>`;
  if (mode === "details") box.innerHTML = profilePanelDefault(p);
  else if (mode === "edit") {
    if (!canEditPerson(p)) { toast("You can't edit this profile"); return setProfilePanel("details", id); }
    profileInline = true;
    box.innerHTML = `<div class="card"><h3>✏️ ${p.me ? "Edit my details" : "Edit details of " + esc(p.name)}</h3><div class="form">${editProfileFormHTML(p)}</div>
      <div class="actions" style="margin-top:12px"><button type="button" class="ghost" onclick="setProfilePanel('details','${esc(id)}')">Cancel</button><button type="button" class="primary" onclick="saveProfileEdits('${esc(id)}')">Save changes</button></div></div>`;
    document.getElementById("mpFirst")?.focus({ preventScroll: true });
  } else if (mode === "log") {
    box.innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px"><h3 style="margin:0">📜 Edit log</h3>${back}</div><div id="editLogBody"><p class="muted">Loading…</p></div></div>`;
    fillEditLog(document.getElementById("editLogBody"), id);
  } else if (mode === "delete") {
    if (!canDeletePerson(p)) { toast("You can't delete this profile"); return setProfilePanel("details", id); }
    const links = state.relationships.filter(r => r.from === id || r.to === id).length;
    box.innerHTML = `<div class="card"><h3>🗑 Delete profile</h3>
      <p><b>${esc(p.name)}</b> ko delete karna hai?</p>
      <p class="muted" style="font-size:13.5px">Isse tree ke <b>${links}</b> relationship link${links === 1 ? "" : "s"} bhi hat jayenge. Jo log sirf is insaan ke through jude hain wo tree se gayab ho sakte hain. Ye wapas nahi ho sakta.</p>
      <div class="actions" style="margin-top:12px"><button type="button" class="ghost" onclick="setProfilePanel('details','${esc(id)}')">Cancel</button><button type="button" class="danger" onclick="deletePerson('${esc(id)}', true)">🗑 Haan, delete karo</button></div></div>`;
  }
  box.scrollIntoView({ behavior: "smooth", block: "start" });
}
/* ---------------- Activity Log (tree owner / admin): every edit in the tree, with filters (needs supabase-edit-log-admin.sql) ---------------- */
const EL = { tab: "activity", f: { person: "", actor: "", action: "", from: "", to: "" }, rows: [], done: false, loading: false, error: "", actors: [] };
const EL_PAGE = 50;
function editlogTreeId() { return state.joined ? state.joined.treeId : state.treeId; }
const editlogSeenKey = () => `ft_editlog_seen:${currentUser?.id || "x"}:${editlogTreeId() || "t"}`;
function editlogMarkSeen() { try { localStorage.setItem(editlogSeenKey(), new Date().toISOString()); } catch (e) {} state.editLogNew = 0; notifUpdateBadge(); }
async function loadEditLogCount() {      // bell badge: changes made by OTHER people since this admin last opened the Activity Log
  state.editLogNew = 0;
  try {
    if (!supabase || !currentUser || !canEditTree()) return;
    const tid = editlogTreeId(); if (!tid) return;
    let since = null; try { since = localStorage.getItem(editlogSeenKey()); } catch (e) {}
    if (!since) { editlogMarkSeen(); return; }        // first time: count from now on, don't flood with old history
    const { data, error } = await supabase.rpc("count_tree_edit_log_since", { p_tree_id: tid, p_since: since });
    if (!error) state.editLogNew = Number(data) || 0;
  } catch (e) { state.editLogNew = 0; }
}
function editlogPage() {
  if (!supabase) return `<div class="empty card"><span class="big">📜</span><h3>Activity Log</h3><p class="muted">Ye sirf Supabase se connected app mein chalta hai.</p></div>`;
  const people = state.people.filter(p => !p.external).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  const sel = (key, list) => list.map(([v, l]) => `<option value="${esc(v)}" ${EL.f[key] === v ? "selected" : ""}>${esc(l)}</option>`).join("");
  return `<div class="page-head"><h2>📜 Activity Log</h2><p class="muted">Poore tree mein kisne, kab, kya badla. Sirf tree owner / admin ko dikhta hai.</p></div>
  <div class="card"><div class="el-filters">
    <div class="field"><label>Person</label><select onchange="elFilter('person',this.value)">${sel("person", [["", "Sab log"], ...people.map(p => [p.id, p.name])])}</select></div>
    <div class="field"><label>Kisne badla</label><select id="elActor" onchange="elFilter('actor',this.value)">${elActorOptions()}</select></div>
    <div class="field"><label>Type</label><select onchange="elFilter('action',this.value)">${sel("action", [["", "Sab"], ["updated", "Edit"], ["created", "Profile bana"], ["relationship_added", "Relation juda"], ["relationship_removed", "Relation hata"]])}</select></div>
    <div class="field"><label>From</label><input type="date" value="${esc(EL.f.from)}" onchange="elFilter('from',this.value)"></div>
    <div class="field"><label>To</label><input type="date" value="${esc(EL.f.to)}" onchange="elFilter('to',this.value)"></div>
    <div class="field" style="align-self:end"><button type="button" class="ghost" onclick="elReset()">Reset</button></div>
  </div></div>
  <div class="actions" id="elTabs" style="margin:2px 0 10px">${elTabsHTML()}</div>
  <div id="elList"></div>`;
}
function elActorOptions() { return `<option value="">Sab</option>` + EL.actors.map(a => `<option value="${esc(a.actor_id)}" ${EL.f.actor === a.actor_id ? "selected" : ""}>${esc(a.actor_name || "Family member")}</option>`).join(""); }
function elTabsHTML() {
  return [["activity", "Activity"], ["changes", "Changes"], ["deleted", "🗑️ Deleted"]].map(([k, l]) => `<button type="button" class="${EL.tab === k ? "primary" : "secondary"}" onclick="elTab('${jsq(k)}')">${l}</button>`).join("");
}
function elTab(k) { EL.tab = k; const t = document.getElementById("elTabs"); if (t) t.innerHTML = elTabsHTML(); if (k === "deleted") loadDeletedList(); else elRenderList(); }
/* 🗑️ Deleted tab: permanent copies of deleted profiles. Owner + admins see them; only the OWNER gets "Restore". */
const DEL = { rows: [], loading: false, error: "" };
async function loadDeletedList() {
  DEL.loading = true; DEL.error = ""; elRenderList();
  const { data, error } = await supabase.rpc("list_deleted_persons", { p_tree_id: editlogTreeId() });
  DEL.loading = false;
  if (error) DEL.error = /list_deleted_persons|schema cache|does not exist/i.test(error.message || "") ? "Pehle Supabase mein <b>supabase-trash.sql</b> chalaiye." : esc(error.message || "Load nahi ho paaya");
  else DEL.rows = data || [];
  elRenderList();
}
function elDeletedHTML() {
  if (DEL.error) return `<div class="card"><p class="muted">${DEL.error}</p></div>`;
  if (DEL.loading) return `<p class="muted" style="text-align:center">Loading…</p>`;
  if (!DEL.rows.length) return `<div class="card"><p class="muted">Abhi koi delete hua profile nahi hai. 🎉</p></div>`;
  const owner = isTreeOwner();
  return `<div class="edit-log">${DEL.rows.map(r => `<div class="edit-log-item"><div class="edit-log-head"><b>${esc(r.name || "Unknown")}</b> <span class="badge ${r.restored_at ? "sage" : ""}">${r.restored_at ? "Restored" : "Deleted"}</span>
      <span class="muted"> · ${esc(r.person_code || "")}${r.dob ? " · " + esc(fmtDate(r.dob)) : ""}</span></div>
      <div class="muted" style="font-size:12px;margin:2px 0 4px">${esc(r.deleted_by_name || "Family member")} ne delete kiya · ${esc(logTime(r.deleted_at))} · ${r.rel_count} rishte${r.restored_at ? " · restored " + esc(logTime(r.restored_at)) : ""}</div>
      ${!r.restored_at && owner ? `<button type="button" class="primary" style="padding:6px 14px;font-size:13px;min-height:0" onclick="restoreDeleted('${esc(r.id)}','${esc(r.name || "")}')">♻️ Restore</button>` : (!r.restored_at ? `<span class="muted" style="font-size:12.5px">Sirf tree owner restore kar sakta hai</span>` : "")}</div>`).join("")}</div>`;
}
async function restoreDeleted(id, name) {
  if (!isTreeOwner()) { toast("Sirf tree owner restore kar sakta hai"); return; }
  if (!confirm(`"${name}" ko wapas tree me laayein? Unke rishte bhi wapas judenge (jin logon se wo jude the wo abhi tree me hon to).`)) return;
  const { error } = await supabase.rpc("restore_deleted_person", { p_id: id });
  if (error) { toast("Restore nahi hua: " + error.message); return; }
  toast(`${name} wapas aa gaye ✅`);
  try { await loadProductionState(currentUser); } catch (e) { logErr("loadProductionState", e); }
  render();
  setTimeout(() => { EL.tab = "deleted"; const t = document.getElementById("elTabs"); if (t) t.innerHTML = elTabsHTML(); loadDeletedList(); }, 50);
}
function elFilter(k, v) { EL.f[k] = v; editlogLoad(false); }
function elReset() { EL.f = { person: "", actor: "", action: "", from: "", to: "" }; render(); }
async function editlogInit() {
  if (!canEditTree() || !supabase) return;
  editlogMarkSeen();
  editlogLoad(false);
  const { data } = await supabase.rpc("list_tree_edit_actors", { p_tree_id: editlogTreeId() });
  if (data) { EL.actors = data; const a = document.getElementById("elActor"); if (a) a.innerHTML = elActorOptions(); }
}
async function editlogLoad(more) {
  if (EL.loading) return;
  EL.loading = true; EL.error = "";
  if (!more) { EL.rows = []; EL.done = false; }
  elRenderList();
  const f = EL.f, last = EL.rows[EL.rows.length - 1];
  const { data, error } = await supabase.rpc("list_tree_edit_log", {
    p_tree_id: editlogTreeId(), p_person: f.person || null, p_actor: f.actor || null, p_action: f.action || null,
    p_from: f.from ? new Date(f.from + "T00:00:00").toISOString() : null,
    p_to: f.to ? new Date(new Date(f.to + "T00:00:00").getTime() + 86400000).toISOString() : null,
    p_before: more && last ? last.created_at : null, p_before_id: more && last ? last.id : null, p_limit: EL_PAGE });
  EL.loading = false;
  if (error) { EL.error = /list_tree_edit_log|schema cache|does not exist/i.test(error.message || "") ? "Pehle Supabase mein <b>supabase-edit-log-admin.sql</b> chalaiye." : esc(error.message || "Log load nahi ho paaya"); }
  else { EL.rows.push(...(data || [])); EL.done = (data || []).length < EL_PAGE; }
  elRenderList();
}
function elPersonLink(r) { return personById(r.person_id) ? `<a href="#" onclick="event.preventDefault();openProfilePopup('${esc(r.person_id)}')">${esc(r.person_name || "")}</a>` : esc(r.person_name || ""); }
function elSummary(r) {
  const ch = r.changes || [];
  if (r.action === "created") return "Profile banaya gaya" + (r.mergedRels && r.mergedRels.length ? `<div class="muted" style="font-size:12.5px;margin-top:3px">${r.mergedRels.map(x => "↳ " + esc(x)).join("<br>")}</div>` : "");
  if (r.action === "relationship_added" || r.action === "relationship_removed") return esc((ch[0] && ch[0].new) || "");
  const names = [...new Set(ch.map(c => logFieldLabel(c.field)))];
  return `${names.length} cheez badli: ${esc(names.slice(0, 4).join(", "))}${names.length > 4 ? ` +${names.length - 4} aur` : ""}`;
}
/* Adding ONE person writes several log rows (the profile + each relationship link made with it). Show them as ONE entry:
   a relationship row made by the same actor within 2 minutes of a "created" row, and naming that person, is folded into
   that "Profile created" entry (listed under it) instead of appearing as its own row. */
function elMergeCreates(rows) {
  const WIN = 120000, t = r => new Date(r.created_at).getTime();
  const used = new Set(), merged = new Map();
  rows.filter(r => r.action === "created").forEach(c => {
    const name = String(c.person_name || "").trim().toLowerCase(); if (!name) return;
    rows.forEach(r => {
      if (r.action !== "relationship_added" || used.has(r.id) || r.actor_id !== c.actor_id) return;
      if (Math.abs(t(r) - t(c)) > WIN) return;
      const txt = String((r.changes && r.changes[0] && r.changes[0].new) || "");
      if (!(r.person_id === c.person_id || txt.toLowerCase().includes(name))) return;
      used.add(r.id);
      if (!merged.has(c.id)) merged.set(c.id, []);
      merged.get(c.id).push(txt);
    });
  });
  return rows.filter(r => !used.has(r.id)).map(r => merged.has(r.id) ? { ...r, mergedRels: merged.get(r.id) } : r);
}
function elRenderList() {
  const box = document.getElementById("elList"); if (!box) return;
  if (EL.tab === "deleted") { box.innerHTML = elDeletedHTML(); return; }
  if (EL.error) { box.innerHTML = `<div class="card"><p class="muted">${EL.error}</p></div>`; return; }
  let rows = elMergeCreates(EL.rows);
  if (EL.tab === "changes") rows = rows.filter(r => r.action !== "created");
  const item = r => {
    const mine = currentUser && r.actor_id === currentUser.id;
    const head = `<div class="edit-log-head"><b>${esc(r.actor_name || "Family member")}${mine ? " (aap)" : ""}</b> <span class="badge ${r.action === "updated" ? "plum" : "sage"}">${esc(LOG_ACTIONS[r.action] || r.action)}</span> <span class="muted">·</span> ${elPersonLink(r)}</div>
      <div class="muted" style="font-size:12px;margin:2px 0 4px">${esc(logTime(r.created_at))}</div>`;
    return EL.tab === "activity"
      ? `<div class="edit-log-item">${head}<div style="font-size:13.5px">${elSummary(r)}</div></div>`
      : `<div class="edit-log-item">${head}<ul>${(r.changes || []).map(logChangeHTML).join("")}</ul></div>`;
  };
  box.innerHTML = (rows.length ? `<div class="edit-log">${rows.map(item).join("")}</div>` : (EL.loading ? "" : `<div class="card"><p class="muted">Is filter mein koi record nahi mila.</p></div>`))
    + (EL.loading ? `<p class="muted" style="text-align:center">Loading…</p>` : (!EL.done && EL.rows.length ? `<div style="text-align:center;margin:12px 0"><button type="button" class="secondary" onclick="editlogLoad(true)">Aur dikhao</button></div>` : ""));
}
/* "Relation" button in the profile popup: shows how this person is related to ME, drawn as a small family chart. */
const REL_ICON_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" style="vertical-align:-3px;margin-right:4px"><circle cx="12" cy="5" r="3" fill="currentColor"/><circle cx="5" cy="19" r="3" fill="currentColor"/><circle cx="19" cy="19" r="3" fill="currentColor"/><path d="M12 8v4M12 12H5v4M12 12h7v4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function openRelationChart(id) {
  const p = personById(id), m = me(); if (!p || !m) return;   // me() = same starting person the profile popup uses (the tree owner when viewing someone else's tree)
  const r = deriveRelationship(m.id, p.id), whose = treeViewing ? esc(m.name) + " ke" : "aapke";
  const body = r.path === null
    ? `<p><b>${esc(p.name)}</b> abhi ${treeViewing ? esc(m.name) + " se" : "aapse"} tree me juda hua nahi hai.</p><p class="muted" style="font-size:13px">Parent, spouse ya child ka link jodo to rishta aur chart yahan dikhne lagega.</p>`
    : `<p style="margin:0 0 4px"><b>${esc(p.name)}</b> ${whose} <b>${esc(r.label)}</b> hain.</p>${r.path.length ? relationTreeHTML(m.id, r.path) : ""}`;
  profileModalOrigin = "view"; profileModalLocked = false;
  profileModalShell(`<div class="modal-head"><h3>${REL_ICON_SVG} Relation chart</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="modal-body">${body}</div>
    <div class="actions modal-foot"><button type="button" class="ghost" onclick="openProfilePopup('${esc(id)}')">← Profile</button></div>`);
  fitRelTrees();
}
/* Full edit form. fromView = true when it was reached from the profile popup. */
function openEditProfile(id, fromView) {
  const p = personById(id);
  if (!p || !canEditPerson(p)) { toast("You can't edit this profile"); return; }
  profileInline = false; profileModalOrigin = fromView ? "view" : "edit";
  profileModalLocked = true;
  profileModalShell(`<div class="modal-head"><h3>✏️ ${p.me ? "Edit my details" : "Edit details of " + esc(p.name)}</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="form modal-body">${editProfileFormHTML(p)}</div>
    <div class="actions modal-foot"><button type="button" class="ghost" onclick="cancelEditProfile('${esc(p.id)}')">Cancel</button><button type="button" class="primary" onclick="saveProfileEdits('${esc(p.id)}')">Save changes</button></div>`);
  document.getElementById("mpFirst")?.focus();
}
/* Change your own contact email from the profile page (updates your person card + account profile). */
function openChangeEmail(id) {
  const p = personById(id);
  if (!p || !p.me) { toast("You can only change your own email"); return; }
  profileModalOrigin = "edit";
  profileModalLocked = true;
  profileModalShell(`<div class="modal-head"><h3>✉️ Change email</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="form modal-body">
      <p class="muted" style="font-size:13px;margin:0 0 8px">Current email: <strong>${esc(p.email || state.account.email || "not set")}</strong></p>
      <div class="field"><label>New email</label><input id="mpNewEmail" type="email" placeholder="name@gmail.com" autocomplete="email"></div>
    </div>
    <div class="actions modal-foot"><button type="button" class="ghost" onclick="closeEditProfile()">Cancel</button><button type="button" class="primary" onclick="saveNewEmail('${esc(p.id)}')">Save email</button></div>`);
  document.getElementById("mpNewEmail")?.focus();
}
/* Changes the LOGIN (auth) email. Supabase may require the new address to be confirmed first. */
async function changeLoginEmail(email) {
  if (!supabase || !currentUser) return { status: "applied" }; // demo mode
  const { data, error } = await supabase.auth.updateUser({ email }, { emailRedirectTo: window.location.origin });
  if (error) {
    const taken = error.code === "email_exists" || /already (been )?registered|already exists|already in use/i.test(error.message || "");
    return { status: "error", message: taken ? `${email} pehle se kisi aur account mein registered hai. Koi doosra email daalo, ya us email wale account se login karo.` : error.message };
  }
  if ((data?.user?.email || "").toLowerCase() === email.toLowerCase()) { currentUser = data.user; return { status: "applied" }; }
  try { localStorage.setItem("ft_pending_email", JSON.stringify({ uid: currentUser.id, email: email.toLowerCase() })); } catch (e) {}
  return { status: "pending" };
}
async function saveNewEmail(id) {
  const p = personById(id);
  if (!p || !p.me) { toast("You can only change your own email"); return; }
  const email = document.getElementById("mpNewEmail").value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast("Please enter a valid email"); return; }
  if (email === (p.email || "").toLowerCase() && email === (currentUser?.email || "").toLowerCase()) { toast("This is already your email"); return; }
  const res = await changeLoginEmail(email);
  if (res.status === "error") { toast("Login email change failed: " + res.message); return; }
  if (res.status === "pending") {
    toast(`${email} par confirmation link bheja gaya hai. Link par click karte hi aapka login email badal jayega.`);
    closeEditProfile(); render(); return; // card + profile email are synced automatically after you confirm
  }
  p.email = email;
  state.account.email = email;
  await save();
  if (supabase && currentUser) {
    const { error } = await supabase.from("profiles").update({ email }).eq("id", currentUser.id);
    if (error) { toast("Saved on your card, but account email failed: " + error.message); render(); closeEditProfile(); return; }
  }
  toast("Email updated");
  closeEditProfile();
  render();
}
function cancelEditProfile(id) { if (profileModalOrigin === "view") openProfilePopup(id); else closeEditProfile(); }
function closeEditProfile() {
  popupPersonId = null;
  profileModalLocked = false;
  document.getElementById("editModal")?.remove();
  document.body.style.overflow = "";
}
document.addEventListener("keydown", e => { if (e.key === "Escape" && !profileModalLocked) closeEditProfile(); });
async function saveProfileEdits(id) {
  const p = personById(id); if (!p || !canEditPerson(p)) { toast("You can't edit this profile"); return; }
  const g = id => document.getElementById(id).value.trim();
  const first = g("mpFirst"), middle = g("mpMiddle"), last = g("mpSurname");
  if (!first || !last) { toast("First name and surname are required"); return; }
  let email = g("mpEmail");
  if (!p.me && email === maskEmail(p.email)) email = p.email || "";   // masked value left as it was = no change
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast("Please enter a valid email"); return; }
  let mobile = g("mpMobile");
  if (!p.me && mobile === maskMobile(p.mobile)) mobile = p.mobile || "";
  if (mobile && !/^[+\d][\d\s-]{6,17}$/.test(mobile)) { toast("Please enter a valid mobile number"); return; }
  // my own card: the email is also my login email, so change it in the account too
  let emailPending = false;
  const oldCardEmail = p.email;
  if (p.me && email && supabase && currentUser && email.toLowerCase() !== (currentUser.email || "").toLowerCase()) {
    const res = await changeLoginEmail(email);
    if (res.status === "error") { toast("Login email change failed: " + res.message); return; }
    emailPending = res.status === "pending";
  }
  const dob = g("mpDob"), dod = g("mpDod");
  if (dob && dod && dod < dob) { toast("Date of death can't be before date of birth"); return; }
  p.name = [first, middle, last].filter(Boolean).join(" ");
  p.gender = document.getElementById("mpGender").value || undefined;
  p.dob = dob || undefined;
  p.mobile = mobile || undefined;
  p.email = emailPending ? oldCardEmail : (email || undefined);
  p.lifeStatus = (dod || g("mpLife") === "deceased") ? "deceased" : "living";   // date of death is optional
  p.details = { ...(p.details || {}), firstName: first, middleName: middle, surname: last, dod: dod || "", birth_time: g("mpBirthTime"), state: g("mpState"), city: g("mpCity"), married: document.getElementById("mpMarried").value, marriage: { ...((p.details || {}).marriage || {}), date: g("mpMarriageDate") } };
  if (p.details.marriage?.date) syncMarriageDate(id); else clearSpouseMarriageDate(id);   // husband / wife get the same anniversary
  if (p.me) { state.account.name = p.name; if (email && !emailPending) state.account.email = email; }
  const saved = await save();
  if (saved === false) { toast("Profile edit server par save nahi hua. Error dekh kar dobara try karein."); return; }
  if (p.me && supabase && currentUser) { try { const { error } = await supabase.from("profiles").update({ display_name: p.name, ...(email && !emailPending ? { email } : {}) }).eq("id", currentUser.id); if (error) throw error; } catch (e) { console.warn("display_name update failed", e); toast("Profile saved, but account display name update failed: " + (e?.message || e)); } }
  toast(emailPending ? `Profile updated. ${email} par confirmation link bheja gaya hai — click karte hi login email badal jayega.` : "Profile updated");
  render();
  if (profileInline) { profileInline = false; return; }          // edited inside the profile page: render() above already refreshed it
  if (profileModalOrigin === "view") openProfilePopup(id); else closeEditProfile();
}
function setPrivacy(id, val) { const p = state.people.find(x => x.id === id); if (p) { p.privacy = val; save(); toast("Privacy set to " + val); } }

/* ---------------- Profile photo: Camera / Gallery + square crop ---------------- */
function closePhotoSheet() { document.getElementById("photoSheet")?.remove(); }
function closePhotoCrop() { document.getElementById("photoCrop")?.remove(); }
function changePhoto(id) {
  if (!supabase || !currentUser) { toast("Please sign in to upload a photo"); return; }
  if (!canChangePhoto(personById(id))) { toast("Aap is profile ki photo nahi badal sakte"); return; }
  closePhotoSheet();
  const el = document.createElement("div");
  el.id = "photoSheet"; el.className = "modal-overlay"; el.style.zIndex = 120;
  el.innerHTML = `<div class="modal-card" style="max-width:360px"><div class="modal-head"><h3>Profile photo</h3><button type="button" class="ghost" id="phClose" aria-label="Close">✕</button></div>
    <div class="modal-body"><button type="button" class="primary" id="phCam">📷 Camera se photo lein</button><button type="button" class="secondary" id="phGal">🖼️ Gallery se chunein</button></div></div>`;
  document.body.appendChild(el);
  const pick = useCamera => {          // must run inside the click handler so the browser allows the picker
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/*";
    if (useCamera) input.setAttribute("capture", "user");   // opens the camera on phones; desktops show the normal file picker
    input.onchange = () => { const f = input.files && input.files[0]; closePhotoSheet(); if (f) openPhotoCrop(id, f); };
    input.click();
  };
  el.addEventListener("click", e => { if (e.target === el) closePhotoSheet(); });
  document.getElementById("phClose").onclick = closePhotoSheet;
  document.getElementById("phCam").onclick = () => pick(true);
  document.getElementById("phGal").onclick = () => pick(false);
}
async function openPhotoCrop(id, file) {
  if (!file.type.startsWith("image/")) { toast("Please choose an image file"); return; }
  if (file.size > 25 * 1024 * 1024) { toast("Image is too large (max 25MB)"); return; }
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch (e) {
    try { bmp = await new Promise((res, rej) => { const im = new Image(), u = URL.createObjectURL(file); im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = rej; im.src = u; }); }
    catch (e2) { toast("Ye photo khul nahi paayi. JPG ya PNG try karein."); return; }
  }
  const W = bmp.width, H = bmp.height, S = Math.max(220, Math.min(320, window.innerWidth - 72)), OUT = 512;
  const base = Math.max(S / W, S / H);                    // smallest scale that still covers the square
  let zoom = 1, ox = 0, oy = 0;                           // ox/oy = image-centre offset from the crop-square centre (view pixels)
  closePhotoCrop();
  const el = document.createElement("div");
  el.id = "photoCrop"; el.className = "modal-overlay"; el.style.zIndex = 130;
  el.innerHTML = `<div class="modal-card" style="max-width:380px"><div class="modal-head"><h3>Photo crop karein</h3><button type="button" class="ghost" id="pcX" aria-label="Close">✕</button></div>
    <div class="modal-body" style="justify-items:center"><canvas id="pcCanvas" class="crop-stage" width="${S}" height="${S}" style="width:${S}px;height:${S}px"></canvas>
      <div class="muted" style="font-size:12.5px">Photo ko khinch kar sahi jagah layein · zoom ke liye slider</div>
      <input id="pcZoom" type="range" min="1" max="4" step="0.01" value="1" style="width:${S}px" aria-label="Zoom"></div>
    <div class="actions modal-foot"><button type="button" class="ghost" id="pcCancel">Cancel</button><button type="button" class="primary" id="pcSave">Save photo</button></div></div>`;
  document.body.appendChild(el);
  const cv = document.getElementById("pcCanvas"), ctx = cv.getContext("2d");
  const clamp = () => { const k = base * zoom, mx = Math.max(0, (W * k - S) / 2), my = Math.max(0, (H * k - S) / 2); ox = Math.min(mx, Math.max(-mx, ox)); oy = Math.min(my, Math.max(-my, oy)); };
  const paint = (c, size, overlay) => {
    const f = size / S, k = base * zoom * f;
    c.fillStyle = "#111"; c.fillRect(0, 0, size, size);
    c.drawImage(bmp, size / 2 + ox * f - W * k / 2, size / 2 + oy * f - H * k / 2, W * k, H * k);
    if (overlay) {                                          // dim everything outside the circle so the final round avatar is visible
      c.save(); c.beginPath(); c.rect(0, 0, size, size); c.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2, true);
      c.fillStyle = "rgba(0,0,0,.5)"; c.fill("evenodd"); c.restore();
      c.beginPath(); c.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2); c.strokeStyle = "rgba(255,255,255,.85)"; c.lineWidth = 2; c.stroke();
    }
  };
  const redraw = () => { clamp(); paint(ctx, S, true); };
  const setZoom = z => { zoom = Math.min(4, Math.max(1, z)); document.getElementById("pcZoom").value = zoom; redraw(); };
  redraw();
  // drag to pan, pinch to zoom, wheel to zoom
  const ptrs = new Map(); let lastDist = 0;
  cv.addEventListener("pointerdown", e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); lastDist = 0; cv.style.cursor = "grabbing"; });
  cv.addEventListener("pointermove", e => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const nx = e.clientX, ny = e.clientY;
    if (ptrs.size === 1) { ox += nx - p.x; oy += ny - p.y; ptrs.set(e.pointerId, { x: nx, y: ny }); redraw(); }
    else { ptrs.set(e.pointerId, { x: nx, y: ny }); const [a, b2] = [...ptrs.values()], d = Math.hypot(a.x - b2.x, a.y - b2.y); if (lastDist) setZoom(zoom * d / lastDist); lastDist = d; }
  });
  const up = e => { ptrs.delete(e.pointerId); lastDist = 0; cv.style.cursor = "grab"; };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  cv.addEventListener("wheel", e => { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
  document.getElementById("pcZoom").oninput = e => setZoom(parseFloat(e.target.value));
  const close = () => { closePhotoCrop(); bmp.close?.(); };
  document.getElementById("pcX").onclick = close; document.getElementById("pcCancel").onclick = close;
  document.getElementById("pcSave").onclick = async () => {
    const btn = document.getElementById("pcSave"); btn.disabled = true; btn.textContent = "Saving…";
    const out = document.createElement("canvas"); out.width = out.height = OUT;
    paint(out.getContext("2d"), OUT, false);
    const blob = await new Promise(r => out.toBlob(r, "image/jpeg", 0.9));
    close();
    if (!blob) { toast("Photo save nahi ho paayi"); return; }
    await uploadAvatarBlob(id, blob);
  };
}
async function uploadAvatarBlob(id, blob) {
  toast("Uploading photo…");
  try {
    const path = `${currentUser.id}/${id}-${Date.now()}.jpg`;
    const { error: upErr } = await supabase.storage.from("avatars").upload(path, blob, { upsert: true, cacheControl: "3600", contentType: "image/jpeg" });
    if (upErr) throw upErr;
    const { data: pub } = supabase.storage.from("avatars").getPublicUrl(path);
    const avatar_url = pub.publicUrl;
    const cur = state.people.find(x => x.id === id);
    let saved = false;
    if (cur && canEditPerson(cur)) {
      // .select() returns the rows really changed: row-level security can block an UPDATE WITHOUT an error (0 rows),
      // which used to show "Photo updated" and then lose the photo on refresh.
      const { data: rows, error: dbErr } = await supabase.from("persons").update({ avatar_url }).eq("id", id).select("id");
      if (dbErr) throw dbErr;
      saved = !!(rows && rows.length);
    }
    if (!saved) {   // someone else's profile (tree owner/admin changing it): goes through the database function
      const { error: dbErr } = await supabase.rpc("set_person_avatar", { p_person_id: id, p_avatar_url: avatar_url });
      if (dbErr) throw new Error(/set_person_avatar|function|schema cache/i.test(dbErr.message) ? "Run supabase-person-avatar.sql in Supabase first" : dbErr.message);
    }
    const p = state.people.find(x => x.id === id);
    if (p) p.avatar_url = avatar_url;
    toast("Photo updated");
    render();
  } catch (e) {
    console.error("Photo upload failed", e);
    toast("Photo upload failed: " + e.message);
  }
}

/* ---------------- V4: merge ---------------- */
function normName(s) { return String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim(); }
function sameNameLoose(a, b) {
  const x = normName(a).split(" ").filter(Boolean), y = normName(b).split(" ").filter(Boolean);
  if (!x.length || !y.length) return false;
  if (x.join(" ") === y.join(" ")) return true;
  if ([...x].sort().join(" ") === [...y].sort().join(" ")) return true;
  // "Karan Sharma" ~ "Karan Lal Sharma": the shorter name must be fully contained in the longer one.
  // (Different middle names, e.g. "Ram Kumar Sharma" vs "Ram Prakash Sharma", are NOT the same person.)
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return s.length > 1 && s[0] === l[0] && s[s.length - 1] === l[l.length - 1] && s.every(t => l.includes(t));
}
/* Father's / mother's name(s) of a person, taken from the relationship graph. */
function fatherNamesOf(id) {
  return parentsOf(id).map(personById).filter(x => x && x.gender === "Male" && x.name).map(x => x.name);
}
function motherNamesOf(id) {
  return parentsOf(id).map(personById).filter(x => x && x.gender === "Female" && x.name).map(x => x.name);
}
function namesOverlap(A, B) { return A.some(x => B.some(y => sameNameLoose(x, y))); }
/* Parent/child, grandparent, spouse or sibling of each other can never be duplicates of each other. */
function closeRelatives(aId, bId) {
  if (spousesOf(aId).includes(bId)) return true;
  const up = (id) => { const seen = new Set(), q = [id]; while (q.length) { const c = q.pop(); parentsOf(c).forEach(p => { if (!seen.has(p)) { seen.add(p); q.push(p); } }); } return seen; };
  if (up(aId).has(bId) || up(bId).has(aId)) return true;
  const pa = parentsOf(aId), pb = parentsOf(bId);
  return pa.length > 0 && pb.some(p => pa.includes(p));   // share a parent => siblings
}
/* Pairwise duplicate score. -1 = definitely not duplicates (conflict); otherwise higher = more evidence.
   Name match alone is NOT enough: at least one other positive signal (father / mother / spouse / DOB / children) is needed,
   and any conflicting signal (different father, mother, spouse, DOB) rules the pair out. */
const DUP_MIN_SCORE = 3;
function dupPairScore(a, b) {
  if (a.gender && b.gender && a.gender !== b.gender) return -1;
  if (!sameNameLoose(a.name, b.name)) return -1;
  if (closeRelatives(a.id, b.id)) return -1;
  let sc = 0;
  if (a.dob && b.dob) { if (String(a.dob) !== String(b.dob)) return -1; sc += 3; }
  const fa = fatherNamesOf(a.id), fb = fatherNamesOf(b.id);
  if (fa.length && fb.length) { if (!namesOverlap(fa, fb)) return -1; sc += 3; }
  const ma = motherNamesOf(a.id), mb = motherNamesOf(b.id);
  if (ma.length && mb.length) { if (!namesOverlap(ma, mb)) return -1; sc += 2; }
  const sa = spousesOf(a.id).map(personById).filter(x => x && x.name).map(x => x.name);
  const sb = spousesOf(b.id).map(personById).filter(x => x && x.name).map(x => x.name);
  if (sa.length && sb.length) { if (!namesOverlap(sa, sb)) return -1; sc += 3; }
  const ca = childrenOf(a.id).map(personById).filter(x => x && x.name).map(x => x.name);
  const cb = childrenOf(b.id).map(personById).filter(x => x && x.name).map(x => x.name);
  if (ca.length && cb.length && namesOverlap(ca, cb)) sc += 2;
  return sc;
}
function sameFatherLoose(a, b) { return dupPairScore(a, b) >= DUP_MIN_SCORE; }
function mergeCandidates() { return state.people.filter(p => p.status !== "merged" && !(p.details && p.details.deleted)); }
function personHint(p) {
  const bits = [];
  const par = parentsOf(p.id).map(personById).filter(Boolean).map(x => x.name);
  const sp = spousesOf(p.id).map(personById).filter(Boolean).map(x => x.name);
  const ch = childrenOf(p.id).length;
  if (par.length) bits.push("child of " + par.join(" & "));
  if (sp.length) bits.push("spouse of " + sp.join(", "));
  if (ch) bits.push(ch + " child" + (ch > 1 ? "ren" : ""));
  if (p.dob) bits.push("b. " + p.dob);
  if (p.details && p.details.gedcom_id) bits.push("imported");
  return bits.join(" · ") || "no details";
}
function mergeScore(p) {
  let s = 0;
  if (p.me) s += 1000;
  if (p.claimed_by) s += 500;
  ["dob", "mobile", "email", "avatar_url", "birthPlace", "currentPlace"].forEach(k => { if (p[k]) s += 10; });
  s += state.relationships.filter(r => r.from === p.id || r.to === p.id).length;
  return s;
}
/* Group likely duplicates. A group only forms if EVERY pair inside it is a valid duplicate pair (no chaining A~B, B~C => A~C). */
function findDuplicateGroups() {
  const list = mergeCandidates().slice().sort((x, y) => mergeScore(y) - mergeScore(x));
  const clusters = [];
  for (const p of list) {
    const home = clusters.find(c => c.every(q => dupPairScore(p, q) >= DUP_MIN_SCORE));
    if (home) home.push(p); else clusters.push([p]);
  }
  return clusters.filter(g => g.length > 1).map(g => ({ keep: g[0], remove: g.slice(1) }));
}
function canMergeDirect() { return canEditTree() || isStaff(); }

function merge() {
  const groups = findDuplicateGroups();
  const direct = canMergeDirect();
  const dupCard = groups.length ? `<div class="card">
    <h3>Suggested duplicates (${groups.length})</h3>
    <p class="muted">Same naam ke saath kam se kam ek aur cheez (father / mother / spouse / DOB) match hui, aur koi rishta conflict nahi karta. Jo merge karne hain unhe tick karo — pehla naam (✓ Keep) rakha jayega, baaki uske andar merge honge.</p>
    ${groups.map((g, i) => `<div class="row" style="align-items:flex-start">
      <label style="display:flex;gap:10px;align-items:flex-start;flex:1;cursor:pointer">
        <input type="checkbox" class="dupchk" value="${i}" checked style="margin-top:4px">
        <span><strong>✓ Keep: ${esc(g.keep.name)}${g.keep.me ? " (You)" : ""}</strong> <span class="muted">— ${esc(personHint(g.keep))}</span>
        ${g.remove.map(r => `<br><span class="muted">↳ merge: ${esc(r.name)} — ${esc(personHint(r))}</span>`).join("")}</span>
      </label></div>`).join("")}
    <div style="margin-top:12px"><button class="primary" onclick="mergeSelectedGroups()">${direct ? "Merge selected now" : "Send merge requests"}</button></div>
  </div>` : `<div class="card"><h3>Suggested duplicates</h3><p class="muted">Koi duplicate profile nahi mila.</p></div>`;
  return `<div class="page-head"><button type="button" class="secondary" style="margin-bottom:8px" onclick="go('people')">← Members</button><h2>Duplicates</h2><p class="muted">Duplicate profiles ko ek mein jodo. Saare rishte (relationships) kept profile par shift ho jayenge.</p></div>
  ${dupCard}
  <div class="card form">
    <h3>Manual merge</h3>
    ${mergePickerHTML("ma", "Profile A")}
    ${mergePickerHTML("mb", "Profile B")}
    <button class="secondary" style="justify-self:start" onclick="compareMerge()">Compare Profiles</button>
  </div>
  <div id="mergeCompare"></div>
  <div class="card"><h3>Requests</h3>${state.mergeRequests.length ? state.mergeRequests.map((r, i) => `<div class="row"><span>${esc(r.a)} ↔ ${esc(r.b)}</span><span class="badge ${r.status === "Merged" ? "sage" : ""}">${esc(r.status)}</span>${r.status === "Pending" && (isStaff() || canEditTree()) ? `<button class="secondary" onclick="approveMerge(${i})">Approve &amp; Merge</button>` : ""}</div>`).join("") : "<p class='muted'>No requests yet.</p>"}</div>`;
}
/* Type-to-search pickers for Profile A / B. The chosen person's id lives in a hidden input (#ma / #mb), so compareMerge() reads it as before. */
function mergePickerHTML(key, label) {
  return `<div class="field"><label>${label}</label><div class="mpick">
    <input type="hidden" id="${key}">
    <input type="text" id="${key}Text" autocomplete="off" placeholder="Naam, nickname, mobile ya Person ID type karo…" oninput="mergePickSearch('${key}', true)" onfocus="mergePickSearch('${key}')" onkeydown="mergePickKey(event, '${key}')">
    <div class="mpick-list" id="${key}List" hidden></div></div></div>`;
}
function mergePickSearch(key, typing) {
  const txt = document.getElementById(key + "Text"), hid = document.getElementById(key), box = document.getElementById(key + "List"); if (!txt || !box) return;
  if (typing) hid.value = "";                                   // typing again = no person chosen yet
  const words = txt.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hay = p => [p.name, p.nickname, p.personCode, showMobile(p), showEmail(p)].filter(Boolean).join(" ").toLowerCase();
  const hits = mergeCandidates().filter(p => words.every(w => hay(p).includes(w)))
    .sort((a, b) => (+b.name.toLowerCase().startsWith(words[0] || "") - +a.name.toLowerCase().startsWith(words[0] || "")) || a.name.localeCompare(b.name));
  box.innerHTML = hits.slice(0, 8).map(p => `<button type="button" class="mpick-item" onclick="mergePickChoose('${jsq(key)}','${esc(p.id)}')"><b>${esc(p.name)}</b>${p.me ? " (You)" : ""}${p.external ? " (dusri tree)" : ""}<small class="muted">${esc(personHint(p))}${p.personCode ? " · " + esc(p.personCode) : ""}</small></button>`).join("")
    + (hits.length > 8 ? `<div class="mpick-more muted">+${hits.length - 8} aur — naam ka aur hissa likho</div>` : "")
    || '<div class="mpick-more muted">Koi profile nahi mila</div>';
  box.hidden = false;
}
function mergePickChoose(key, id) {
  const p = personById(id); if (!p) return;
  document.getElementById(key).value = id; document.getElementById(key + "Text").value = p.name; document.getElementById(key + "List").hidden = true;
}
function mergePickKey(e, key) {
  if (e.key === "Enter") { e.preventDefault(); const first = document.querySelector(`#${key}List .mpick-item`); if (first) first.click(); }
  else if (e.key === "Escape") document.getElementById(key + "List").hidden = true;
}
let mergeOutsideBound = false;
function mergeInitSelects() {
  if (mergeOutsideBound) return; mergeOutsideBound = true;
  document.addEventListener("click", e => { if (!e.target.closest || !e.target.closest(".mpick")) document.querySelectorAll(".mpick-list").forEach(x => x.hidden = true); });
}
function compareMerge() {
  const a = personById(document.getElementById("ma").value);
  const b = personById(document.getElementById("mb").value);
  const box = document.getElementById("mergeCompare");
  if (!a || !b) { toast("Dono profile chuno: naam type karke list me se select karo"); return; }
  if (a.id === b.id) { box.innerHTML = `<div class="card"><p class="muted">Do alag profiles chuno (A aur B same hain).</p></div>`; return; }
  const same = (x, y) => x && y && x === y;
  const rowField = (label, av, bv) => `<div class="row"><span class="muted">${label}</span><span>${esc(av) || "—"}</span><span>${esc(bv) || "—"}</span></div>`;
  const matches = [], conflicts = [];
  if (same(a.dob, b.dob)) matches.push("DOB"); else if (a.dob || b.dob) conflicts.push("DOB");
  if (same(a.mobile, b.mobile)) matches.push("mobile"); else if (a.mobile || b.mobile) conflicts.push("mobile");
  if (normName(a.name) !== normName(b.name)) conflicts.push("display name"); else matches.push("name");
  const names = id => parentsOf(id).map(personById).filter(Boolean).map(x => x.name).join(", ");
  const spouses = id => spousesOf(id).map(personById).filter(Boolean).map(x => x.name).join(", ");
  const keepA = mergeScore(a) >= mergeScore(b);
  box.innerHTML = `<div class="card">
    <div class="row"><span></span><strong>${esc(a.name)}</strong><strong>${esc(b.name)}</strong></div>
    ${rowField("DOB", a.dob, b.dob)}${rowField("Mobile", showMobile(a), showMobile(b))}${rowField("Parents", names(a.id), names(b.id))}${rowField("Spouse", spouses(a.id), spouses(b.id))}
    ${matches.length ? `<div class="badge sage" style="margin-top:10px">✓ Matching: ${matches.join(", ")}</div>` : ""}
    ${conflicts.length ? `<div class="badge terracotta" style="margin-top:8px;margin-left:6px">! Conflict: ${conflicts.join(", ")}</div>` : ""}
    <hr class="divider">
    <label><input type="radio" name="keepname" value="${esc(a.id)}" ${keepA ? "checked" : ""}> Keep "${esc(a.name)}"</label><br>
    <label><input type="radio" name="keepname" value="${esc(b.id)}" ${keepA ? "" : "checked"}> Keep "${esc(b.name)}"</label>
    <p class="muted" style="margin-top:8px">Saare rishte kept profile par shift honge, duplicate edges hat jayenge, aur khali fields (DOB, mobile, photo…) dusre profile se bhar jayengi.</p>
    <button class="primary" onclick="requestMerge('${esc(a.id)}','${esc(b.id)}')">${canMergeDirect() ? "Merge now" : "Create Merge Request"}</button>
  </div>`;
}
/* Core merge: moves edges + empty fields onto kept person, soft-removes the duplicate. */
async function performMerge(keptId, removedId) {
  let kept = personById(keptId), removed = personById(removedId);
  if (!kept || !removed || kept.id === removed.id) return false;
  if (removed.me || (kept.external && !removed.external)) { [kept, removed] = [removed, kept]; }  // keep my own / my-tree profile
  if (kept.external) { toast("Kam se kam ek profile aapki apni tree ka hona chahiye"); return false; }
  ["dob", "mobile", "email", "avatar_url", "gender", "birthPlace", "currentPlace", "nickname"].forEach(k => { if (!kept[k] && removed[k]) kept[k] = removed[k]; });
  kept.details = { ...(removed.details || {}), ...(kept.details || {}) };
  kept.details.merged_from = [...(kept.details.merged_from || []), removed.id];
  // edges of the duplicate that live in ANOTHER tree can't be edited here: re-create them in my tree instead
  const oldEdgeIds = state.relationships.filter(r => r.from === removed.id || r.to === removed.id).map(r => r.id).filter(Boolean);
  state.relationships.forEach(r => { if ((r.from === removed.id || r.to === removed.id) && r.tree_id && r.tree_id !== state.treeId) { r.id = null; r.tree_id = null; } });
  reassignEdges(removed.id, kept.id);
  if (supabase) {
    if (oldEdgeIds.length) {
      const { error: re } = await supabase.from("relationships").delete().in("id", oldEdgeIds);
      if (re && !removed.external) { toast(re.message); return false; }
    } else if (!removed.external) {
      const { error: re } = await supabase.from("relationships").delete().eq("tree_id", state.treeId).or(`person_a_id.eq.${removed.id},person_b_id.eq.${removed.id}`);
      if (re) { toast(re.message); return false; }
    }
    const rdetails = { ...(removed.details || {}), deleted: true, merged_into: kept.id };
    let { error: pe } = await supabase.from("persons").update({ status: "merged", merged_into_person_id: kept.id, details: rdetails }).eq("id", removed.id);
    if (pe) { ({ error: pe } = await supabase.from("persons").update({ details: rdetails }).eq("id", removed.id)); }
    if (pe && !removed.external) { toast(pe.message); return false; }
    state.people = state.people.filter(p => p.id !== removed.id);
    await save();                                                   // writes kept person + re-pointed relationships
    try { await supabase.from("merge_requests").insert({ source_person_id: removed.id, target_person_id: kept.id, requested_by: currentUser.id, status: "completed", reviewed_by: currentUser.id }); } catch (e) { /* audit row is best-effort */ }
  } else {
    state.people = state.people.filter(p => p.id !== removed.id);
  }
  return kept.id;
}
async function mergeSelectedGroups() {
  const idx = [...document.querySelectorAll(".dupchk:checked")].map(x => +x.value);
  if (!idx.length) return toast("Kam se kam ek group tick karo");
  const groups = findDuplicateGroups();
  let done = 0;
  for (const i of idx) {
    const g = groups[i]; if (!g) continue;
    for (const r of g.remove) {
      if (canMergeDirect()) { if (await performMerge(g.keep.id, r.id)) done++; else break; }
      else if (await queueMergeRequest(g.keep.id, r.id)) done++;
    }
  }
  if (supabase) { try { await loadProductionState(currentUser); } catch (e) { console.error(e); } }
  toast(canMergeDirect() ? `${done} profile merge ho gaye` : `${done} merge request bhej di`);
  render();
}
async function queueMergeRequest(keptId, removedId) {
  if (supabase) { const { error } = await supabase.from("merge_requests").insert({ source_person_id: removedId, target_person_id: keptId, requested_by: currentUser.id }); if (error) { toast(error.message); return false; } }
  else state.mergeRequests.push({ a: personById(removedId)?.name, b: personById(keptId)?.name, keptId, removedId, status: "Pending" });
  return true;
}
async function requestMerge(a, b) {
  const keptId = document.querySelector('input[name="keepname"]:checked')?.value || a;
  const removedId = keptId === a ? b : a;
  if (canMergeDirect()) {
    if (!(await performMerge(keptId, removedId))) return;
    if (supabase) { try { await loadProductionState(currentUser); } catch (e) { console.error(e); } }
    toast("Profiles merge ho gaye"); go("merge"); return;
  }
  if (!(await queueMergeRequest(keptId, removedId))) return;
  if (supabase) await loadProductionState(currentUser);
  toast("Merge request admin review ke liye bhej di"); go("merge");
}
/* Admin / tree owner approves a pending request. */
async function approveMerge(i) {
  const req = state.mergeRequests[i];
  if (!req) return;
  if (!(await performMerge(req.keptId, req.removedId))) return;
  if (supabase && req.id) await supabase.from("merge_requests").update({ status: "completed", reviewed_by: currentUser.id }).eq("id", req.id);
  if (state.mergeRequests[i]) state.mergeRequests[i].status = "Merged";
  toast("Merge complete");
  if (supabase) { try { await loadProductionState(currentUser); } catch (e) { console.error(e); } }
  render();
}

/* ---------------- relationship finder — real graph traversal + path ---------------- */
/* Person pickers: alphabetical list + type-to-filter (native datalist). Label = "Name · Person ID" so equal names stay distinguishable. */
function relPickLabel(p) {
  const who = kinLine(p);
  const identity = who || ("ID: " + (p.personCode || p.id));
  return `${p.name} · ${identity} · ${p.personCode || p.id}`;
}
function relPickValue(inputId) {
  const v = (document.getElementById(inputId)?.value || "").trim().toLowerCase(); if (!v) return null;
  const all = state.people;
  return all.find(p => relPickLabel(p).toLowerCase() === v) || all.find(p => (p.name || "").trim().toLowerCase() === v) || null;
}
/* Dropdown row: photo thumbnail + name + "Father: X" / "Husband: Y" chips + Person ID. */
function relKinBits(p) {   // kinLine() = "Father: X · Husband: Y"  ->  [["Father","X"],["Husband","Y"]]
  return (kinLine(p) || "").split(" · ").filter(Boolean).map(s => { const i = s.indexOf(": "); return i < 0 ? ["", s] : [s.slice(0, i), s.slice(i + 2)]; });
}
function pickRowHTML(p, onclickJs) {   // photo + name + Father/Husband chips + ID  (used by Relationship + Invitation pickers)
  const kin = relKinBits(p).map(([k, v]) => `<span class="rel-kin">${k ? `<em>${esc(k)}</em>` : ""}${esc(v)}</span>`).join("");
  return `<button type="button" class="rel-pick-option" onmousedown="event.preventDefault()" onclick="${onclickJs}">${avatarHTML(p, "rel-pick-avatar")}<span class="rel-pick-copy"><strong>${esc(p.name)}</strong><span class="rel-kin-row">${kin || '<span class="rel-kin rel-kin-none">Family details not added</span>'}</span><small>ID: ${esc(p.personCode || p.id)}</small></span></button>`;
}
function relPickThumb(inputId) {   // small photo inside the input once a real person is selected
  const input = document.getElementById(inputId), box = document.getElementById(inputId + "Thumb"); if (!input || !box) return;
  const p = relPickValue(inputId);
  box.innerHTML = p ? avatarHTML(p, "rel-thumb-av") : "";
  box.hidden = !p; input.classList.toggle("has-thumb", !!p);
}
function relPickerResults(inputId) {
  const input = document.getElementById(inputId), menu = document.getElementById(inputId + "Menu");
  if (!input || !menu) return;
  relPickThumb(inputId);
  const q = input.value.trim().toLocaleLowerCase();
  const matches = [...state.people]
    .filter(p => !q || relPickLabel(p).toLocaleLowerCase().includes(q) || (p.name || "").toLocaleLowerCase().includes(q))
    .sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" }))
    .slice(0, 60);
  menu.innerHTML = matches.length ? matches.map(p => pickRowHTML(p, `relChoosePerson('${inputId}','${esc(p.id)}')`)).join("") : '<div class="rel-pick-empty">Koi matching member nahi mila</div>';
  menu.hidden = false;
}
function relChoosePerson(inputId, personId) {
  const p = personById(personId), input = document.getElementById(inputId), menu = document.getElementById(inputId + "Menu");
  if (!p || !input) return;
  input.value = relPickLabel(p);
  relPickThumb(inputId);
  if (menu) menu.hidden = true;
}
function relationship() {
  const mine = me();
  const field = (id, label, person) => `<div class="rel-pick-wrap"><div class="field rel-pick-field"><label for="${id}">${label}</label><div class="rel-input-row"><span id="${id}Thumb" class="rel-thumb" ${person ? "" : "hidden"}>${person ? avatarHTML(person, "rel-thumb-av") : ""}</span><input id="${id}" class="${person ? "has-thumb" : ""}" autocomplete="off" placeholder="Naam type karein — neeche list se select karein" value="${esc(person ? relPickLabel(person) : "")}" oninput="relPickerResults('${id}')" onfocus="relPickerResults('${id}')" onblur="setTimeout(()=>{const m=document.getElementById('${id}Menu');if(m)m.hidden=true},180)" onkeydown="if(event.key==='Enter'){event.preventDefault();const m=document.getElementById('${id}Menu');if(m)m.hidden=true;findRelation()}"></div></div><div id="${id}Menu" class="rel-pick-menu" hidden></div></div>`;
  return `<div class="page-head"><h2>Relationship Finder</h2><p class="muted" id="relIntro">Select any two people — the label and the full relationship path are derived live from the family graph.</p></div>
  <div class="card form" id="relForm">
  ${field("ra", "Person A", mine)}
  ${field("rb", "Person B", null)}
  ${field("rc", "Person C (optional)", null)}
  <button class="primary" style="justify-self:start" onclick="findRelation()">Find Relationship</button></div>
  <div id="relout"></div>`;
}
/* Relationship path drawn as a small family tree: parents sit above children, spouses side by side,
   and every line is labelled (Father, Wife, Son ...). A and B are highlighted. */
function relationTreeHTML(fromId, path) {
  const W = 132, H = 66, CX = 176, RY = 118, PAD = 24;
  const ids = [fromId, ...path.map(s => s.personId)];
  const pos = [{ col: 0, row: 0 }]; const taken = new Set(["0,0"]);
  path.forEach((st, i) => {
    const prev = pos[i]; let col = prev.col, row = prev.row + (st.dir === "up" ? -1 : st.dir === "down" ? 1 : 0);
    if (st.dir === "spouse" || taken.has(col + "," + row)) { col++; while (taken.has(col + "," + row)) col++; }
    taken.add(col + "," + row); pos.push({ col, row });
  });
  const minRow = Math.min(...pos.map(q => q.row)), maxRow = Math.max(...pos.map(q => q.row)), maxCol = Math.max(...pos.map(q => q.col));
  const X = q => PAD + q.col * CX, Y = q => PAD + (q.row - minRow) * RY;
  const totalW = PAD * 2 + maxCol * CX + W, totalH = PAD * 2 + (maxRow - minRow) * RY + H;
  const label = (st, person) => {
    const g = person && person.gender;
    if (st.dir === "up") return g === "Male" ? "Father" : g === "Female" ? "Mother" : "Parent";
    if (st.dir === "down") return g === "Male" ? "Son" : g === "Female" ? "Daughter" : "Child";
    return g === "Male" ? "Husband" : g === "Female" ? "Wife" : "Spouse";
  };
  let lines = "", pills = "";
  path.forEach((st, i) => {
    const A = pos[i], B = pos[i + 1], pr = personById(ids[i + 1]);
    let lx, ly;
    if (st.dir === "spouse") {
      const y = Y(A) + H / 2, x1 = X(A) + W, x2 = X(B);
      lines += `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" class="rt-spouse"/><circle cx="${(x1 + x2) / 2}" cy="${y}" r="5" class="rt-ring"/>`;
      lx = (x1 + x2) / 2; ly = y - 16;
    } else {
      const upper = st.dir === "up" ? B : A, lower = st.dir === "up" ? A : B;
      const x1 = X(upper) + W / 2, y1 = Y(upper) + H, x2 = X(lower) + W / 2, y2 = Y(lower), mid = (y1 + y2) / 2;
      lines += `<path d="M${x1} ${y1} V${mid} H${x2} V${y2}" class="rt-line"/>`;
      lx = (x1 + x2) / 2; ly = mid;
    }
    pills += `<span class="rt-pill" style="left:${lx}px;top:${ly}px">${esc(label(st, pr))}</span>`;
  });
  const cards = ids.map((id, i) => {
    const pp = personById(id) || { name: "?" }, q = pos[i], end = i === 0 ? "start" : i === ids.length - 1 ? "end" : "";
    return `<div class="rt-card ${end}" style="left:${X(q)}px;top:${Y(q)}px;width:${W}px;height:${H}px">${avatarHTML(pp, "rt-av")}<span class="rt-name">${esc(pp.name)}</span>${end ? `<span class="rt-tag">${end === "start" ? "A" : "B"}</span>` : ""}</div>`;
  }).join("");
  return `<div class="rt-box"><div class="rt-tools"><button type="button" class="secondary" onclick="relZoom(this,-0.2)" aria-label="Zoom out">−</button><span class="rt-pct">100%</span><button type="button" class="secondary" onclick="relZoom(this,0.2)" aria-label="Zoom in">＋</button><button type="button" class="ghost" onclick="relFit(this)">Fit</button></div><div class="rt-wrap" data-w="${totalW}" data-h="${totalH}"><div class="rt-sizer" style="width:${totalW}px;height:${totalH}px"><div class="rt-canvas" style="width:${totalW}px;height:${totalH}px"><svg width="${totalW}" height="${totalH}" class="rt-svg">${lines}</svg>${pills}${cards}</div></div></div></div>`;
}
/* Relation charts: auto-fit on open, then the user can zoom (− / ＋ / Fit buttons, Ctrl+scroll, pinch on phones)
   and drag to pan. A chart the user has zoomed keeps its zoom when the window is resized. */
const RT_MIN = 0.3, RT_MAX = 2.5;
function rtFitScale(w) {
  const W = +w.dataset.w, H = +w.dataset.h; if (!W || !H) return 1;
  const availW = w.clientWidth - 2, availH = Math.max(260, window.innerHeight * 0.72);
  return Math.max(0.5, Math.min(1, availW / W, availH / H));
}
function rtSet(w, sc, ax, ay) {   // zoom to sc keeping the point under (ax, ay) (px inside the box) fixed
  const sz = w.querySelector(".rt-sizer"), cv = w.querySelector(".rt-canvas"), W = +w.dataset.w, H = +w.dataset.h;
  if (!sz || !cv || !W) return;
  sc = Math.min(RT_MAX, Math.max(RT_MIN, sc));
  const old = +w.dataset.sc || 1;
  if (ax == null) ax = w.clientWidth / 2;
  if (ay == null) ay = w.clientHeight / 2;
  const cx = (w.scrollLeft + ax - sz.offsetLeft) / old, cy = (w.scrollTop + ay) / old;
  cv.style.transform = `scale(${sc})`; sz.style.width = W * sc + "px"; sz.style.height = H * sc + "px";
  w.dataset.sc = sc;
  w.scrollLeft = cx * sc + sz.offsetLeft - ax; w.scrollTop = cy * sc - ay;
  const pct = w.parentElement && w.parentElement.querySelector(".rt-pct"); if (pct) pct.textContent = Math.round(sc * 100) + "%";
}
function fitRelTrees(force) {
  document.querySelectorAll(".rt-wrap").forEach(w => {
    if (w.dataset.user && !force) return;
    if (force) delete w.dataset.user;
    w.dataset.sc = w.dataset.sc || "1";
    rtSet(w, rtFitScale(w));
    w.scrollLeft = 0; w.scrollTop = 0;
  });
}
function relZoom(btn, d) { const w = btn.closest(".rt-box").querySelector(".rt-wrap"); w.dataset.user = "1"; rtSet(w, (+w.dataset.sc || 1) + d); }
function relFit(btn) { const w = btn.closest(".rt-box").querySelector(".rt-wrap"); delete w.dataset.user; rtSet(w, rtFitScale(w)); w.scrollLeft = 0; w.scrollTop = 0; }
window.addEventListener("resize", () => fitRelTrees());
(function relChartGestures() {
  const ptrs = new Map(); let pinch = null, drag = null;
  const wrapOf = e => e.target && e.target.closest ? e.target.closest(".rt-wrap") : null;
  const rel = (w, x, y) => { const r = w.getBoundingClientRect(); return [x - r.left, y - r.top]; };
  document.addEventListener("pointerdown", e => {
    const w = wrapOf(e); if (!w) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, w });
    const mine = [...ptrs.values()].filter(p => p.w === w);
    if (mine.length === 2) { pinch = { w, d0: Math.hypot(mine[0].x - mine[1].x, mine[0].y - mine[1].y) || 1, s0: +w.dataset.sc || 1 }; drag = null; }
    else if (e.pointerType === "mouse" && e.button === 0) { drag = { w, x: e.clientX, y: e.clientY, l: w.scrollLeft, t: w.scrollTop }; w.classList.add("grabbing"); }
  });
  document.addEventListener("pointermove", e => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (pinch) {
      const mine = [...ptrs.values()].filter(q => q.w === pinch.w); if (mine.length < 2) return;
      const d = Math.hypot(mine[0].x - mine[1].x, mine[0].y - mine[1].y) || 1;
      const [ax, ay] = rel(pinch.w, (mine[0].x + mine[1].x) / 2, (mine[0].y + mine[1].y) / 2);
      pinch.w.dataset.user = "1"; rtSet(pinch.w, pinch.s0 * d / pinch.d0, ax, ay);
    } else if (drag) { drag.w.scrollLeft = drag.l - (e.clientX - drag.x); drag.w.scrollTop = drag.t - (e.clientY - drag.y); }
  });
  const up = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; if (drag && !ptrs.size) { drag.w.classList.remove("grabbing"); drag = null; } };
  document.addEventListener("pointerup", up); document.addEventListener("pointercancel", up);
  document.addEventListener("wheel", e => {   // Ctrl/⌘ + scroll (and trackpad pinch) zooms; plain scroll still scrolls the page
    const w = wrapOf(e); if (!w || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault(); const [ax, ay] = rel(w, e.clientX, e.clientY);
    w.dataset.user = "1"; rtSet(w, (+w.dataset.sc || 1) * Math.exp(-e.deltaY * 0.0015), ax, ay);
  }, { passive: false });
})();
/* All relationships in ONE chart: every person appears once, each relationship is drawn in its own colour.
   First path is laid out to the left of A's line, the others to the right. */
const RT_COLORS = ["#6b3fa0", "#d9730d", "#0f8a7e", "#c2255c"];
function relationCombinedHTML(fromId, list) {
  const W = 132, H = 66, CX = 190, RY = 122, PAD = 24;
  const pos = new Map([[fromId, { col: 0, row: 0 }]]), taken = new Set(["0,0"]), edges = new Map();
  // with a one-step relation (Husband/Wife), the longest route is laid out first (to the right) so the couple ends up side by side
  list.map((r, k) => [r, k]).sort((x, y) => list[0].path.length === 1 ? y[0].path.length - x[0].path.length : 0).forEach(([r, k], n) => {
    let prev = fromId; const side = (n === 0) === (list[0].path.length === 1) ? 1 : -1;
    r.path.forEach(st => {
      const id = st.personId;
      if (!pos.has(id)) {
        const q = pos.get(prev), row = q.row + (st.dir === "up" ? -1 : st.dir === "down" ? 1 : 0);
        let col = q.col + (st.dir === "spouse" ? side : 0);
        while (taken.has(col + "," + row)) col += side;
        taken.add(col + "," + row); pos.set(id, { col, row });
      }
      const key = [prev, id].sort().join("|");
      if (!edges.has(key)) edges.set(key, { a: prev, b: id, dir: st.dir, used: [] });
      edges.get(key).used.push(k);
      prev = id;
    });
  });
  const all = [...pos.values()], minRow = Math.min(...all.map(q => q.row)), maxRow = Math.max(...all.map(q => q.row));
  const minCol = Math.min(...all.map(q => q.col)), maxCol = Math.max(...all.map(q => q.col));
  const X = q => PAD + (q.col - minCol) * CX, Y = q => PAD + (q.row - minRow) * RY;
  const totalW = PAD * 2 + (maxCol - minCol) * CX + W, totalH = PAD * 2 + (maxRow - minRow) * RY + H + 30;
  const word = (dir, id) => {
    const g = personById(id)?.gender, pick = (m, f, n) => g === "Male" ? m : g === "Female" ? f : n;
    return dir === "up" ? pick("Father", "Mother", "Parent") : dir === "down" ? pick("Son", "Daughter", "Child") : pick("Husband", "Wife", "Spouse");
  };
  let lines = "", pills = "";
  const usedPills = new Set();
  edges.forEach(e => {
    const A = pos.get(e.a), B = pos.get(e.b);
    const color = e.used.length > 1 ? "#8d8579" : RT_COLORS[e.used[0] % RT_COLORS.length];
    let d, lx, ly;
    if (e.dir === "spouse" && A.row === B.row && Math.abs(A.col - B.col) === 1) {
      const y = Y(A) + H / 2, x1 = Math.min(X(A), X(B)) + W, x2 = Math.max(X(A), X(B));
      d = `M${x1} ${y} H${x2}`; lx = (x1 + x2) / 2; ly = y - 16;
    } else if (e.dir === "spouse") {          // far apart: go round underneath the cards
      const lane = Math.max(Y(A), Y(B)) + H + 38;
      d = `M${X(A) + W / 2} ${Y(A) + H} V${lane} H${X(B) + W / 2} V${Y(B) + H}`; lx = (X(A) + X(B) + W) / 2; ly = lane;
    } else {
      const up = e.dir === "up", U = up ? B : A, L = up ? A : B;
      const x1 = X(U) + W / 2, x2 = X(L) + W / 2, mid = Y(L) - (RY - H) / 2;
      d = `M${x1} ${Y(U) + H} V${mid} H${x2} V${Y(L)}`; lx = x2; ly = mid;
    }
    while (usedPills.has(lx + "," + ly)) ly -= 20;   // father and mother lines meet above the child: stack their labels
    usedPills.add(lx + "," + ly);
    lines += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.5"/>`;
    pills += `<span class="rt-pill" style="left:${lx}px;top:${ly}px;color:${color}">${esc(word(e.dir, e.b))}</span>`;
  });
  const bId = list[0].path[list[0].path.length - 1].personId;
  const cards = [...pos].map(([id, q]) => {
    const pp = personById(id) || { name: "?" }, end = id === fromId ? "start" : id === bId ? "end" : "";
    return `<div class="rt-card ${end}" style="left:${X(q)}px;top:${Y(q)}px;width:${W}px;height:${H}px">${avatarHTML(pp, "rt-av")}<span class="rt-name">${esc(pp.name)}</span>${end ? `<span class="rt-tag">${end === "start" ? "A" : "B"}</span>` : ""}</div>`;
  }).join("");
  const legend = list.map((r, i) => `<span style="display:inline-flex;align-items:center;gap:6px;margin-right:14px;font-weight:700"><span style="width:18px;height:4px;border-radius:2px;background:${RT_COLORS[i % RT_COLORS.length]}"></span>${esc(r.label)}</span>`).join("");
  return `<div style="margin-top:10px">${legend}</div><div class="rt-box"><div class="rt-tools"><button type="button" class="secondary" onclick="relZoom(this,-0.2)" aria-label="Zoom out">−</button><span class="rt-pct">100%</span><button type="button" class="secondary" onclick="relZoom(this,0.2)" aria-label="Zoom in">＋</button><button type="button" class="ghost" onclick="relFit(this)">Fit</button></div><div class="rt-wrap" data-w="${totalW}" data-h="${totalH}"><div class="rt-sizer" style="width:${totalW}px;height:${totalH}px"><div class="rt-canvas" style="width:${totalW}px;height:${totalH}px"><svg width="${totalW}" height="${totalH}" class="rt-svg">${lines}</svg>${pills}${cards}</div></div></div></div>`;
}
/* One result card: "<b> is <label> of <a>" + the path chart. */
function relResultHTML(a, b) {
  const result = deriveRelationship(a.id, b.id);
  if (result.path === null) return `<div class="card" style="margin-top:10px"><strong>${esc(b.name)} isn't connected to ${esc(a.name)} in the graph yet.</strong><p class="muted" style="margin-top:6px">Add a parent, spouse or child edge to connect them.</p></div>`;
  const all = a.id === b.id ? [] : findRelationshipPaths(a.id, b.id, 4);
  if (all.length > 1) {   // related in more than one way: say so and draw one chart per relationship
    const names = all.map(r => esc(r.label));
    const head = `${esc(b.name)} is ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} of ${esc(a.name)}.`;
    return `<div class="card" style="margin-top:10px">
      <strong>${head}</strong>
      <p class="muted" style="margin:6px 0 0">Dono ke beech ${all.length} alag rishte hain, har ek neeche dikhaya gaya hai.</p>
      ${relationCombinedHTML(a.id, all)}
      <details style="margin-top:12px" ontoggle="fitRelTrees()"><summary>Alag-alag chart dekhein</summary>
      ${all.map((r, i) => `<div class="rel-multi" style="margin-top:14px"><div style="font-weight:700;margin-bottom:4px"><span style="display:inline-block;min-width:22px;height:22px;line-height:22px;text-align:center;border-radius:11px;background:var(--plum,#4b2e6b);color:#fff;font-size:12px;margin-right:8px">${i + 1}</span>${esc(r.label)}</div>${relationTreeHTML(a.id, r.path)}</div>`).join("")}
      </details>
    </div>`;
  }
  return `<div class="card" style="margin-top:10px">
    <strong>${esc(b.name)} is ${a.id === b.id ? "" : `${result.label} of`} ${esc(a.name)}${a.id === b.id ? " (same person)" : ""}.</strong>
    ${result.path.length ? relationTreeHTML(a.id, result.path) : ""}
  </div>`;
}
function findRelation() {
  const a = relPickValue("ra"), b = relPickValue("rb"), cRaw = (document.getElementById("rc")?.value || "").trim(), c = cRaw ? relPickValue("rc") : null;
  if (!a || !b) { toast(!a ? "Person A list se chunein" : "Person B list se chunein"); return; }
  if (cRaw && !c) { toast("Person C list se chunein (ya khali chhod dein)"); return; }
  // A + B -> one result. With Person C: B->A, C->A and C->B, each with its own chart.
  const pairs = c ? [[a, b], [a, c], [b, c]] : [[a, b]];
  document.getElementById("relout").innerHTML = `<div class="rel-back"><button type="button" class="secondary" onclick="relBack()">← Back</button></div>` + pairs.map(([x, y]) => relResultHTML(x, y)).join("");
  document.getElementById("relForm").hidden = true;       // the three pickers + button hide, only the chart stays
  const intro = document.getElementById("relIntro"); if (intro) intro.hidden = true;
  window.scrollTo(0, 0);
  fitRelTrees(true);
}
function relBack() {   // pickers come back with whatever was selected
  document.getElementById("relout").innerHTML = "";
  document.getElementById("relForm").hidden = false;
  const intro = document.getElementById("relIntro"); if (intro) intro.hidden = false;
}

/* ---------------- Events: birthdays, marriage & death anniversaries (computed from the tree) + DB events ---------------- */
let evFilter = "all", evRange = 365;
const EV_FILTERS = [["all", "Sab"], ["birth", "🎂 Birthday"], ["marriage", "💍 Anniversary"], ["death", "🕯 Death anniv."], ["custom", "🎉 Other"]];
const EV_RANGES = [[30, "30 din"], [90, "90 din"], [365, "1 saal"]];
function evParse(v) {   // -> {y, m, d} (y may be 0 if unknown) or null
  if (!v) return null;
  const s = String(v), iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return { y: +iso[1], m: +iso[2], d: +iso[3] };
  const x = new Date(s); return Number.isNaN(x.getTime()) ? null : { y: x.getFullYear(), m: x.getMonth() + 1, d: x.getDate() };
}
function evNext(m, d, t0) {   // next date >= today on which month/day falls (Feb 29 -> Feb 28 in non-leap years)
  for (let y = t0.getFullYear(); y <= t0.getFullYear() + 1; y++) {
    let dt = new Date(y, m - 1, d); if (dt.getMonth() !== m - 1) dt = new Date(y, m - 1, d - 1);
    if (dt >= t0) return dt;
  }
  return null;
}
function evPrev(m, d, t0) {   // most recent date BEFORE today on which month/day fell
  for (let y = t0.getFullYear(); y >= t0.getFullYear() - 1; y--) {
    let dt = new Date(y, m - 1, d); if (dt.getMonth() !== m - 1) dt = new Date(y, m - 1, d - 1);
    if (dt < t0) return dt;
  }
  return null;
}
const EV_WISH_DAYS = 5;   // you can wish on the day itself and for 5 days after it
function buildFamilyEvents(days = 365) {
  const now = new Date(), t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()), out = [], seen = new Set();
  const push = e => { const n = Math.round((e.date - t0) / 864e5); if (n < -EV_WISH_DAYS || n > days || (n < 0 && e.type === "custom")) return; out.push({ ...e, daysAway: n }); };
  const occ = (m, d) => [evPrev(m, d, t0), evNext(m, d, t0)].filter(Boolean);   // last few days + the next time
  const gone = p => p.lifeStatus === "deceased" || !!p.details?.dod;
  state.people.forEach(p => {
    const b = evParse(p.dob), dd = evParse(p.details?.dod), marDate = marriageDateOf(p), mar = evParse(marDate);
    if (b && !gone(p)) occ(b.m, b.d).forEach(dt => push({ type: "birth", emoji: "🎂", date: dt, ids: [p.id], kin: kinLine(p), title: `${p.name} ka Birthday`, detail: p.gender === "Female"
      ? `Janm: ${new Date(2000, b.m - 1, b.d).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}`   // female: birth year and age are hidden
      : `Janm: ${fmtDate(p.dob)}` + (b.y ? ` · ${dt.getFullYear() - b.y} saal ka` : "") }));
    if (dd) occ(dd.m, dd.d).forEach(dt => push({ type: "death", emoji: "🕯", date: dt, ids: [p.id], kin: kinLine(p), title: `${p.name} ki Death Anniversary`, detail: `Dehant: ${fmtDate(p.details.dod)}` + (dd.y ? ` · ${dt.getFullYear() - dd.y} saal pehle` : "") }));
    if (mar) {
      const sp = spousesOf(p.id).map(personById).filter(Boolean)[0], key = sp ? [p.id, sp.id].sort().join("|") : p.id + "|" + marDate;
      if (!seen.has(key)) {   // husband and wife share ONE anniversary event
        seen.add(key);
        const spName = sp?.name || p.details?.marriage?.spouse;
        occ(mar.m, mar.d).forEach(dt => push({ type: "marriage", emoji: "💍", date: dt, ids: [p.id, sp?.id].filter(Boolean), kin: kinLine(p.gender !== "Female" && sp?.gender === "Female" ? sp : p), title: `${p.name}${spName ? " & " + spName : ""} ki Marriage Anniversary`, detail: `Shaadi: ${fmtDate(marDate)}` + (mar.y ? ` · ${dt.getFullYear() - mar.y} saal ki shaadi` : "") }));
      }
    }
  });
  (state.events || []).forEach(e => {   // one-time events saved in the database
    const x = evParse(e.date); if (!x) return;
    push({ type: "custom", emoji: e.emoji || "🎉", date: new Date(x.y, x.m - 1, x.d), ids: [], title: e.title, detail: String(e.type || "Event").replace(/_/g, " ") });
  });
  return out.sort((a, b) => a.date - b.date || a.title.localeCompare(b.title));
}
const evWhen = n => n === 0 ? "Aaj 🎉" : n === 1 ? "Kal" : n === -1 ? "Kal tha" : n < 0 ? `${-n} din pehle` : `${n} din baad`;
const evDateKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const evWishKey = e => `ft_wished:${e.type}:${e.ids.join("+")}:${evDateKey(e.date)}`;
function evWishedAlready(key) { try { return localStorage.getItem(key) === "1"; } catch (x) { return false; } }
/* Wish is open on the day itself and for EV_WISH_DAYS days after it. Not for my own birthday / anniversary or for DB "other" events. */
function evCanWish(e) { return e.type !== "custom" && e.daysAway <= 0 && e.daysAway >= -EV_WISH_DAYS && e.ids.length > 0 && !e.ids.some(id => personById(id)?.me); }
function evWishHTML(e) {
  if (!evCanWish(e)) return "";
  const key = evWishKey(e);
  return evWishedAlready(key)
    ? `<span class="ev-wished" data-wk="${esc(key)}">✓ Wish bheji</span>`
    : `<button type="button" class="ev-wish" data-wk="${esc(key)}" onclick="event.stopPropagation();openEventWish('${jsq(e.type)}','${esc(e.ids.join(","))}','${evDateKey(e.date)}')">🎁 Wish</button>`;
}
function evRowHTML(e) {
  const dt = e.date, mon = dt.toLocaleString("en-IN", { month: "short" }), wd = dt.toLocaleString("en-IN", { weekday: "short" });
  const attr = e.ids.length ? `role="button" tabindex="0" onclick="openProfilePopup('${esc(e.ids[0])}')" onkeydown="if(event.key==='Enter')openProfilePopup('${esc(e.ids[0])}')"` : "";
  return `<div class="ev-row ev-${e.type}${e.daysAway === 0 ? " today" : ""}${e.daysAway < 0 ? " past" : ""}" ${attr}>
    <span class="ev-date"><b>${dt.getDate()}</b><small>${mon}</small></span>
    <span class="ev-main"><strong>${e.emoji} ${esc(e.title)}</strong><span class="muted">${esc(e.detail)} · ${wd}</span>${e.kin ? `<span class="person-kin">${esc(e.kin)}</span>` : ""}</span>
    <span class="ev-side"><span class="ev-when">${evWhen(e.daysAway)}</span>${evWishHTML(e)}</span></div>`;
}
/* Wish = a post on the person's wall (anniversary: on the wife's wall, the husband is tagged). Opens the normal wall composer with a ready message. */
let wishKey = null;
function openEventWish(type, idsCsv, dateKey) {
  const people = idsCsv.split(",").map(personById).filter(Boolean); if (!people.length) return;
  let target = people[0], tags = [];
  if (type === "marriage" && people.length > 1) { target = people.find(x => x.gender === "Female") || people[0]; tags = people.filter(x => x !== target).map(x => x.id); }
  const names = people.map(x => x.name).join(" & ");
  const text = { birth: `🎂 Janmdin ki hardik shubhkamnayein, ${target.name}! Aapka naya saal khushiyon aur achhi sehat se bhara ho. 🎉`,
    marriage: `💍 ${names} ko shaadi ki saalgirah ki bahut bahut badhai! Aap dono hamesha saath aur khush rahein. 💐`,
    death: `🕯 ${target.name} ji ki punyatithi par shraddhanjali. Hum aapko hamesha yaad karte hain. 🙏` }[type] || "";
  const title = { birth: "🎂 Birthday wish", marriage: "💍 Anniversary wish", death: "🕯 Shraddhanjali" }[type] || "Wish";
  wallPersonId = target.id; wallFiles = []; wallTags = tags; wallOpenComments = new Set(); wallComposerOnly = true;
  wishKey = `ft_wished:${type}:${people.map(x => x.id).join("+")}:${dateKey}`;
  profileModalOrigin = "view"; profileModalLocked = false;
  profileModalShell(`<div class="modal-head"><h3>${title}</h3><button type="button" class="ghost" aria-label="Close" onclick="closeEditProfile()">✕</button></div>
    <div class="modal-body">
      ${wallComposerHTML("Wish likho…")}
      <p class="muted" style="font-size:12.5px;margin:0">Ye wish ${esc(target.name)} ki wall par jayegi${tags.length ? " aur " + esc(tags.map(t => personById(t)?.name).join(", ")) + " tag honge" : ""}, aur poori family ke feed me dikhegi. Message badal sakte ho.</p>
    </div>`);
  const t = document.getElementById("wallText"); if (t) t.value = text;
  wallRenderTags();
}
function evMarkWished() {
  if (!wishKey) return;
  const key = wishKey; wishKey = null;
  try { localStorage.setItem(key, "1"); } catch (x) {}
  document.querySelectorAll(".ev-wish").forEach(b => { if (b.dataset.wk === key) { const s = document.createElement("span"); s.className = "ev-wished"; s.textContent = "✓ Wish bheji"; b.replaceWith(s); } });
}
function evPreviewHTML() {
  const list = buildFamilyEvents(60).slice(0, 3);
  return (list.length ? list.map(evRowHTML).join("") : '<p class="muted">Agle 60 din me koi event nahi.</p>') + `<button class="ghost" style="margin-top:8px" onclick="go('events')">Sab events dekho →</button>`;
}
function setEvFilter(f) { evFilter = f; render(); }
function setEvRange(n) { evRange = n; render(); }
function eventsPage() {
  const list = buildFamilyEvents(evRange).filter(e => evFilter === "all" || e.type === evFilter);
  const chips = (arr, cur, fn) => `<div class="ev-chips">${arr.map(([k, l]) => `<button type="button" class="ev-chip${k === cur ? " on" : ""}" onclick="${fn}(${typeof k === "number" ? k : `'${k}'`})">${l}</button>`).join("")}</div>`;
  let lastMonth = "", body = "";
  list.forEach(e => {
    const mk = e.date.toLocaleString("en-IN", { month: "long", year: "numeric" });
    if (mk !== lastMonth) { body += `<h4 class="ev-month">${mk}</h4>`; lastMonth = mk; }
    body += evRowHTML(e);
  });
  return `<div class="page-head"><h2>Events</h2><p class="muted">Family ke birthday, marriage anniversary aur death anniversary, date ke hisaab se.</p></div>
  ${chips(EV_FILTERS, evFilter, "setEvFilter")}${chips(EV_RANGES, evRange, "setEvRange")}
  <div class="card ev-list">${body || '<p class="muted">Is range me koi event nahi. Profile me Date of Birth, Marriage date ya Date of Death bharo to yahan dikhenge.</p>'}</div>`;
}


/* ---------------- Private Invitation Checklist ---------------- */
let privateInvitationEvents = [], privateInvitationGuests = [], activeInvitationId = null, invitationLoading = false;
let invitationLoadedTreeId = null;
function invitationAgeGroup(dob) {
  if (!dob) return "adult";
  const d=new Date(dob), n=new Date(); if(Number.isNaN(d.getTime())) return "adult";
  let age=n.getFullYear()-d.getFullYear(); if(n.getMonth()<d.getMonth()||(n.getMonth()===d.getMonth()&&n.getDate()<d.getDate())) age--;
  return age<18?"child":"adult";
}
function invitationFamilyMembers(id) {
  const ids=new Set([id]); spousesOf(id).forEach(x=>ids.add(x)); childrenOf(id).forEach(x=>ids.add(x));
  spousesOf(id).forEach(sp=>childrenOf(sp).forEach(x=>ids.add(x)));
  return [...ids].map(personById).filter(p => p && (p.id === id || (!p.details?.deleted && p.lifeStatus !== "deceased")));
}
/* Family-head picker: male heads first, and nobody already on this guest list (head OR dependent) is offered again. */
function invAddedIds() { return new Set(privateInvitationGuests.filter(g => g.invitation_id === activeInvitationId && g.person_id).map(g => g.person_id)); }
function invHeadChoices() {
  const added = invAddedIds();
  const alive = p => p && !p.external && !p.details?.deleted && p.lifeStatus !== "deceased";
  return state.people.filter(p => {
    if (!alive(p) || added.has(p.id) || invitationAgeGroup(p.dob) === "child") return false;
    if (p.gender === "Female") {   // a wife comes along with her husband; show her alone only if he is not available
      const husband = spousesOf(p.id).map(personById).find(x => alive(x) && x.gender === "Male" && !added.has(x.id));
      if (husband) return false;
    }
    return true;
  }).sort((a, b) => ((b.gender === "Male") - (a.gender === "Male")) || (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" }));
}
function invHeadFieldHTML() {
  return `<div class="rel-pick-wrap"><div class="field rel-pick-field"><div class="rel-input-row"><span id="invFamilyHeadInputThumb" class="rel-thumb" hidden></span><input id="invFamilyHeadInput" aria-label="Family head" autocomplete="off" placeholder="Naam type karein — male head pehle dikhte hain" oninput="invHeadResults(true)" onfocus="this.select();invHeadResults(false)" onblur="setTimeout(()=>{const m=document.getElementById('invFamilyHeadMenu');if(m)m.hidden=true},180)"></div></div><input type="hidden" id="invFamilyHead"><div id="invFamilyHeadMenu" class="rel-pick-menu" hidden></div></div><p class="muted" id="invHeadPreview"></p>`;
}
function invHeadResults(typing) {
  const input = document.getElementById("invFamilyHeadInput"), menu = document.getElementById("invFamilyHeadMenu"), hid = document.getElementById("invFamilyHead");
  if (!input || !menu) return;
  if (typing && hid) {   // typing again = no head chosen yet
    hid.value = ""; const t = document.getElementById("invFamilyHeadInputThumb"); if (t) { t.hidden = true; t.innerHTML = ""; }
    input.classList.remove("has-thumb"); const pv = document.getElementById("invHeadPreview"); if (pv) pv.textContent = "";
  }
  const q = (typing || !hid?.value) ? input.value.trim().toLocaleLowerCase() : "";
  const list = invHeadChoices().filter(p => !q || relPickLabel(p).toLocaleLowerCase().includes(q) || (p.name || "").toLocaleLowerCase().includes(q)).slice(0, 80);
  menu.innerHTML = list.length ? list.map(p => pickRowHTML(p, `invPickHead('${esc(p.id)}')`)).join("") : '<div class="rel-pick-empty">Koi member nahi mila (ya sab pehle se add hain)</div>';
  menu.hidden = false;
}
function invPickHead(id) {
  const p = personById(id); if (!p) return;
  const input = document.getElementById("invFamilyHeadInput"), hid = document.getElementById("invFamilyHead"), menu = document.getElementById("invFamilyHeadMenu");
  if (!input || !hid) return;
  hid.value = id; input.value = relPickLabel(p);
  const t = document.getElementById("invFamilyHeadInputThumb"); if (t) { t.innerHTML = avatarHTML(p, "rel-thumb-av"); t.hidden = false; }
  input.classList.add("has-thumb"); if (menu) menu.hidden = true;
  const pv = document.getElementById("invHeadPreview");
  if (pv) pv.textContent = "";
  invitationAddFamily();   // select karte hi popup
}
/* Friends on the guest list. A friend is not a tree member, so their account id is stored as person_id: that stops duplicates. */
function invFriendsHTML() {
  const list = (state.friends || []).filter(f => f.status === "accepted"), added = invAddedIds();
  const rows = list.map(f => `<div class="inv-guest-row"><div style="display:flex;gap:10px;align-items:center;min-width:0">${avatarHTML({ id: f.user_id, name: f.name || "Friend", avatar_url: f.avatar_url })}<div class="inv-guest-main"><strong>${esc(f.name || "Friend")}</strong><small>${esc(f.person_code || "")}</small></div></div>${added.has(f.user_id) ? '<span class="muted">✓ Added</span>' : `<button type="button" class="secondary" onclick="invitationAddFriend('${jsq(f.user_id)}')">＋ Add</button>`}</div>`).join("");
  const left = list.filter(f => !added.has(f.user_id)).length;
  return `<div class="inv-section-head" style="margin-top:0"><h4>🧑‍🤝‍🧑 Add friends</h4>${left > 1 ? '<button type="button" class="ghost" onclick="invitationAddFriend()">Sab add karein</button>' : ""}</div>
    <div class="inv-guest-list" style="max-height:260px;overflow-y:auto">${rows || `<p class="muted">Abhi koi friend nahi hai. <a href="#friends">Friend add karein</a></p>`}</div>`;
}
async function invitationAddFriend(uid) {   // no uid = every friend not yet on this list
  const added = invAddedIds();
  const rows = (state.friends || []).filter(f => f.status === "accepted" && !added.has(f.user_id) && (!uid || f.user_id === uid))
    .map(f => ({ person_id: f.user_id, guest_name: (f.name || f.person_code || "Friend").slice(0, 120), age_group: "adult" }));
  if (!rows.length) return toast("Pehle se add hain");
  await invitationAddRows(rows);
}
function invitationsPage() {
  const ev=privateInvitationEvents.find(x=>x.id===activeInvitationId)||privateInvitationEvents[0]; if(ev) activeInvitationId=ev.id;
  const guests=ev?privateInvitationGuests.filter(x=>x.invitation_id===ev.id):[];
  const counts={total:guests.length,adults:guests.filter(x=>x.age_group!=="child").length,children:guests.filter(x=>x.age_group==="child").length};
  const events=privateInvitationEvents.map(x=>'<option value="'+esc(x.id)+'" '+(ev&&ev.id===x.id?'selected':'')+'>'+esc(x.title)+' · '+esc(x.invitation_date)+(x.venue?' · '+esc(x.venue):'')+'</option>').join("");
  const row=g=>'<div class="inv-guest-row"><div class="inv-guest-main"><strong>'+esc(g.guest_name)+'</strong><small>'+(friendById(g.person_id)?'Friend':g.is_family_head?'Family head':g.age_group==='child'?'Child':'Adult')+'</small><small>'+esc(g.mobile||'Mobile not added')+(g.location?' · '+esc(g.location):'')+'</small></div><div class="inv-guest-actions"><button class="ghost" onclick="invitationRemoveGuest(\''+g.id+'\')">✕</button></div></div>';
  /* ek card = ek line: head ka naam + total log; tap karne par sab members */
  const cards=new Map(); guests.forEach(g=>{const k=g.family_head_person_id||g.id;(cards.get(k)||cards.set(k,[]).get(k)).push(g);});
  const isSent=([k,v])=>{const h=v.find(g=>g.person_id===k)||v[0];return !!h.invitation_status&&h.invitation_status!=='pending';};
  const nSent=[...cards].filter(isSent).length, want=invOpen.filter||'all';
  const chips=[['all','Sab',cards.size],['pending','Pending',cards.size-nSent],['sent','Sent',nSent]].map(([id,label,n])=>'<button type="button" class="'+(want===id?'primary':'secondary')+'" aria-pressed="'+(want===id)+'" onclick="invitationFilter(\''+id+'\')">'+label+' ('+n+')</button>').join('');
  const rows=[...cards].filter(c=>want==='all'||isSent(c)===(want==='sent')).map(([k,v])=>{const head=v.find(g=>g.person_id===k)||v[0], open=invOpen['card_'+k]?' open':'';
    const sent=head.invitation_status&&head.invitation_status!=='pending';
    const when=sent&&head.sent_at?'<small>Sent: '+new Date(head.sent_at).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})+'</small>':'';
    const pick='<select aria-label="Card status" onclick="event.preventDefault();event.stopPropagation()" onchange="invitationSetCardStatus(\''+esc(k)+'\',this.value)"><option value="pending">Pending</option><option value="sent"'+(sent?' selected':'')+'>Sent</option></select>';
    return '<details class="inv-card"'+open+' ontoggle="invOpen[\'card_'+esc(k)+'\']=this.open"><summary><div><strong>'+esc(head.guest_name)+' ('+v.length+')</strong>'+when+'</div>'+pick+'</summary>'+[head,...v.filter(g=>g!==head)].map(row).join('')+'</details>';
  }).join('');
  return   '<div class="inv-top"><details class="card inv-create inv-fold"'+(invOpen.create?' open':'')+' ontoggle="invOpen.create=this.open"><summary>＋ Create invitation</summary><div class="inv-form-grid"><label>Event name<input id="invTitle" maxlength="120" placeholder="Family wedding"></label><label>Event date<input id="invDate" type="date"></label><label>Venue / location<input id="invVenue" maxlength="180" placeholder="Venue or city"></label></div><label>Private notes<textarea id="invNotes" rows="2" maxlength="1000"></textarea></label><button class="primary" onclick="invitationCreate()">Create checklist</button></details><button type="button" class="ghost" onclick="invitationRefresh()">↻ Refresh</button></div>'+
  '<div class="card"><select id="invEventSelect" class="inv-event-select" onchange="invitationChoose(this.value)">'+(events||'<option value="">No invitations yet</option>')+'</select>'+
  (ev?'<div class="inv-summary inv-summary4"><span><b>'+new Set(guests.map(g=>g.family_head_person_id||g.id)).size+'</b><small>Cards</small></span><span><b>'+counts.total+'</b><small>Total guests</small></span><span><b>'+counts.adults+'</b><small>Adults</small></span><span><b>'+counts.children+'</b><small>Children</small></span></div>'+
  '<div class="inv-add-grid"><section><h4>👨‍👩‍👧 Add relatives first</h4>'+invHeadFieldHTML()+'</section>'+
  '<section><details class="inv-fold"'+(invOpen.manual?' open':'')+' ontoggle="invOpen.manual=this.open"><summary>＋ Add manually</summary><label>Guest name<input id="invGuestName" maxlength="120" placeholder="Guest full name"></label><div class="inv-form-grid"><label>Mobile<input id="invGuestMobile" type="tel" maxlength="20"></label><label>Location<input id="invGuestLocation" maxlength="160"></label></div><label>Age group<select id="invGuestAge"><option value="adult">Adult (18+)</option><option value="child">Child (under 18)</option></select></label><button class="secondary" onclick="invitationAddManual()">＋ Add guest</button></details></section></div>'+
  '<div id="invFriends" style="border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:14px">'+invFriendsHTML()+'</div>'+
  '<div class="inv-section-head"><h4>Guest list</h4></div><div class="cal-tabs">'+chips+'</div><div class="inv-guest-list">'+(rows||'<p class="muted">'+(cards.size?'Is list mein koi card nahi.':'Abhi koi guest add nahi hua.')+'</p>')+'</div><button class="ghost inv-delete" onclick="invitationDelete(\''+ev.id+'\')">Delete this invitation</button>':'<p class="muted">Checklist shuru karne ke liye event create karein.</p>')+'</div>';
}
const invOpen = { create: false, manual: false };   // re-render ke baad bhi khula form khula rahe
function invitationFilter(f){invOpen.filter=f;render();}
function invitationRefresh() { invitationLoadedTreeId = state.treeId; loadPrivateInvitations(); }
async function loadPrivateInvitations() {
  const host=document.querySelector(".inv-top")?.nextElementSibling; if(!host||!supabase||!currentUser||!state.treeId||invitationLoading)return;
  invitationLoading=true;
  try {
    const {data,error}=await supabase.from("private_invitation_events").select("*").eq("tree_id",state.treeId).order("invitation_date");
    if(error)throw error; privateInvitationEvents=data||[]; const ids=privateInvitationEvents.map(x=>x.id);
    if(ids.length){const r=await supabase.from("private_invitation_guests").select("*").in("invitation_id",ids).order("created_at");if(r.error)throw r.error;privateInvitationGuests=r.data||[];}else privateInvitationGuests=[];
    if(!ids.includes(activeInvitationId))activeInvitationId=ids[0]||null; render();
  } catch(e){console.error(e);if(host.isConnected)host.innerHTML='<p class="muted">Checklist load nahi hui: '+esc(e.message)+'. Supabase SQL migration run karein.</p>';}
  finally{invitationLoading=false;}
}
async function invitationCreate(){
  const title=document.getElementById("invTitle")?.value.trim(),date=document.getElementById("invDate")?.value;
  if(!title||!date)return toast("Event name aur date zaroori hain");
  const r=await supabase.from("private_invitation_events").insert({tree_id:state.treeId,created_by:currentUser.id,title,invitation_date:date,venue:document.getElementById("invVenue")?.value.trim()||null,notes:document.getElementById("invNotes")?.value.trim()||null}).select().single();
  if(r.error)return toast("Save failed: "+r.error.message);privateInvitationEvents.push(r.data);activeInvitationId=r.data.id;render();toast("Invitation checklist created");
}
async function invitationAddRows(rows){
  if(!activeInvitationId||!rows.length)return toast("Pehle invitation select karein");
  const existing=new Set(privateInvitationGuests.filter(g=>g.invitation_id===activeInvitationId&&g.person_id).map(g=>g.person_id));
  const unique=rows.filter(g=>!g.person_id||!existing.has(g.person_id));if(!unique.length)return toast("Ye family members pehle se add hain");
  const payload=unique.map(g=>({invitation_id:activeInvitationId,tree_id:state.treeId,created_by:currentUser.id,person_id:g.person_id||null,family_head_person_id:g.family_head_person_id||null,is_family_head:!!g.is_family_head,guest_name:g.guest_name,mobile:g.mobile||null,location:g.location||null,age_group:g.age_group||"adult",invitation_status:"pending"}));
  const r=await supabase.from("private_invitation_guests").insert(payload).select();if(r.error)return toast("Guest save failed: "+r.error.message);privateInvitationGuests.push(...(r.data||[]));render();toast(payload.length+" guest add hue");
}
/* Family popup: head, uske mata-pita aur bhai (wife + bache) check-box ke saath. Card = family_head_person_id. */
function invFamilyGroups(id) {
  const added = invAddedIds();
  const open = p => p && !added.has(p.id) && !p.details?.deleted && p.lifeStatus !== "deceased";
  const parents = state.people.filter(p => childrenOf(p.id).includes(id));
  const brothers = [...new Set(parents.flatMap(p => childrenOf(p.id)))].filter(x => x !== id).map(personById).filter(p => p && p.gender === "Male");
  const used = new Set();
  const group = (key, title, people) => ({ key, title, people: people.filter(p => open(p) && !used.has(p.id) && used.add(p.id)) });
  const family = pid => invitationFamilyMembers(pid);
  return [
    group(id, personById(id).name + " ki family", family(id)),
    group(parents[0]?.id, "Mata-Pita", parents),
    ...brothers.map(b => group(b.id, "Bhai: " + b.name, family(b.id)))
  ].filter(g => g.people.length);
}
function invFamilyClose() { document.getElementById("invFamilyModal")?.remove(); }
function invitationAddFamily() {
  const id = document.getElementById("invFamilyHead")?.value;
  if (!personById(id)) return toast("Family head select karein");
  const groups = invFamilyGroups(id);
  if (!groups.length) return toast("Ye family pehle se add hai");
  invFamilyClose();
  const el = document.createElement("div");
  el.id = "invFamilyModal"; el.className = "modal-overlay"; el.dataset.head = id;
  el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Family select karein");
  el.innerHTML = `<div class="modal-card"><div class="modal-head"><h3>Family select karein</h3><button type="button" class="iconbtn" aria-label="Close" onclick="invFamilyClose()">✕</button></div>
    <div class="modal-body" onchange="invFamilyCount()">${groups.map(g => `<fieldset class="inv-group" data-key="${esc(g.key)}"><legend>${esc(g.title)}</legend>
      ${g.people.map(p => `<label><input type="checkbox" value="${esc(p.id)}" checked> ${esc(p.name)}${invitationAgeGroup(p.dob) === "child" ? " (bachcha)" : ""}</label>`).join("")}
      ${g.key === id ? "" : `<select aria-label="${esc(g.title)} ka card"><option value="own"${g.title === "Mata-Pita" ? "" : " selected"}>Alag card</option><option value="same"${g.title === "Mata-Pita" ? " selected" : ""}>Isi card mein</option></select>`}</fieldset>`).join("")}
      <p id="invFamilyTotal"></p><button type="button" class="primary" onclick="invFamilySave()">Guest list mein add karein</button></div></div>`;
  document.body.appendChild(el);
  invFamilyCount();
}
function invFamilyPicked() {
  const el = document.getElementById("invFamilyModal"), head = el.dataset.head;
  return [...el.querySelectorAll(".inv-group")].flatMap(g => {
    const ids = [...g.querySelectorAll("input:checked")].map(i => i.value);
    const key = g.querySelector("select")?.value === "own" ? g.dataset.key : head;
    const lead = ids.includes(key) ? key : ids[0];
    return ids.map(pid => ({ p: personById(pid), card: key === head ? head : lead }));
  });
}
function invFamilyCount() {
  const rows = invFamilyPicked(), kids = rows.filter(r => invitationAgeGroup(r.p.dob) === "child").length;
  document.getElementById("invFamilyTotal").innerHTML = `<b>${new Set(rows.map(r => r.card)).size} card</b> dene par <b>${rows.length} log</b> aa sakte hain (${rows.length - kids} adult + ${kids} child)`;
}
async function invFamilySave() {
  const rows = invFamilyPicked();
  if (!rows.length) return toast("Kam se kam ek naam check karein");
  invFamilyClose();
  await invitationAddRows(rows.map(({ p, card }) => ({ person_id: p.id, family_head_person_id: card, is_family_head: p.id === card, guest_name: p.name, mobile: p.mobile, location: p.currentPlace || p.birthPlace, age_group: invitationAgeGroup(p.dob) })));
}
async function invitationAddManual(){
  const name=document.getElementById("invGuestName")?.value.trim();if(!name)return toast("Guest name likhein");
  await invitationAddRows([{guest_name:name,mobile:document.getElementById("invGuestMobile")?.value.trim(),location:document.getElementById("invGuestLocation")?.value.trim(),age_group:document.getElementById("invGuestAge")?.value||"adult"}]);
}
function invitationChoose(id){activeInvitationId=id||null;render();}
async function invitationSetCardStatus(card,status){   // poore card (family) ka ek hi status
  if(!["pending","sent"].includes(status))return;
  const list=privateInvitationGuests.filter(g=>g.invitation_id===activeInvitationId&&(g.family_head_person_id||g.id)===card);
  if(!list.length)return;
  const ids=list.map(g=>g.id), patch={invitation_status:status,sent_at:status==="sent"?new Date().toISOString():null};
  const table=()=>supabase.from("private_invitation_guests");
  let r=await table().update(patch).in("id",ids), noDate=false;
  if(r.error&&/sent_at/.test(r.error.message)){ noDate=true; delete patch.sent_at; r=await table().update(patch).in("id",ids); }
  if(r.error){toast(r.error.message);return render();}
  list.forEach(g=>Object.assign(g,patch)); render();
  if(noDate)toast("Status save hua. Date ke liye SQL migration chalayein");
}
async function invitationRemoveGuest(id){
  if(!confirm("Guest remove karein?"))return;const r=await supabase.from("private_invitation_guests").delete().eq("id",id);if(r.error)return toast(r.error.message);
  privateInvitationGuests=privateInvitationGuests.filter(x=>x.id!==id);render();
}
async function invitationDelete(id){
  if(!confirm("Invitation aur guest list delete karein?"))return;const r=await supabase.from("private_invitation_events").delete().eq("id",id);if(r.error)return toast(r.error.message);
  privateInvitationEvents=privateInvitationEvents.filter(x=>x.id!==id);privateInvitationGuests=privateInvitationGuests.filter(x=>x.invitation_id!==id);activeInvitationId=privateInvitationEvents[0]?.id||null;render();
}

/* ---------------- V6: family wall ---------------- */
function wall() {
  return `<div class="page-head"><h2>Family Wall</h2><p class="muted">Poori family ki posts ek jagah. Apni wall par likhne ke liye "New post" dabao.</p></div>
  <div class="actions" style="margin-bottom:12px"><button class="primary" onclick="openNewWallPost()">＋ New post</button></div>
  <div class="card"><h3>Aane wale events</h3>${evPreviewHTML()}</div>
  <div class="card" id="feed"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px"><h3 style="margin:0">Feed</h3><button type="button" class="secondary" onclick="openChatSheet()">💬 Chat<span class="dm-badge" hidden></span></button></div><div id="wallFeed" class="wall-feed"><p class="muted">Loading…</p></div></div>`;
}
function postHTML(p) { return `<div class="post" data-id="${p.id}"><div class="post-head"><div class="avatar">${esc(initials(p.author))}</div><strong>${esc(p.author)}</strong></div><p>${esc(p.text)}</p><div class="actions"><button class="ghost" onclick="likePost(${p.id})">❤️ ${p.likes}</button><button class="ghost">💬 ${p.comments}</button></div></div>`; }
async function publishPost() {
  const t = document.getElementById("postText").value.trim(); if (!t) return;
  if (supabase) { const {error}=await supabase.from('posts').insert({author_profile_id:currentUser.id,tree_id:state.treeId,body:t,post_type:'text',visibility:'family'}); if(error) return toast(error.message); await loadProductionState(currentUser); }
  else state.posts.unshift({ id: crypto.randomUUID(), author: state.account.name, text: t, likes: 0, comments: 0 });
  document.getElementById("postText").value = ""; go("wall");
}
function likePost(id) { const p = state.posts.find(x => x.id === id); if (p) { p.likes++; save(); go("wall"); } }

/* ---------------- Chat: 1-to-1 messages (the old common group chat is gone) ----------------
   Admins/owner are listed with a direct "Chat" button; every other member is found with the search box.
   A message is visible only to the two people in it (RLS in supabase-direct-chat.sql). Group talk happens on the Family Wall (post + comments). */
let dmMessages = [];        // all messages I sent/received in this tree, oldest first
let dmChannel = null;       // Realtime: presence + incoming messages
let dmLocalOnly = false;    // true when direct_messages isn't installed yet / no Supabase (demo)
let chatOnline = new Set(); // profile ids currently on the chat page (presence)
let dmOpenWith = null;      // profile id of the open conversation (null = list)
let dmSearchQ = "";
let dmUnread = 0, dmBadgeAt = 0;

function chatTime(iso) {
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return "";
  const today = new Date().toDateString() === d.toDateString();
  const t = d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  return today ? t : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) + ", " + t;
}
const dmKey = p => p.claimed_by || p.id;                       // the account id of a person (demo mode: person id)
const dmMine = m => m.sender_id ? (!!currentUser && m.sender_id === currentUser.id) : m.local === true;
const dmIsAdmin = p => p.treeRole === "owner" || p.treeRole === "admin";
const dmPersonByKey = k => state.people.find(p => dmKey(p) === k);
function dmPeople() {   // real people (claimed) of THIS tree that I can message
  return state.people.filter(p => p.status === "claimed" && !p.me && !p.external && !(p.details && p.details.deleted) && (!currentUser || p.claimed_by !== currentUser.id));
}
function dmWith(k) { return dmMessages.filter(m => m.local ? m.recipient_id === k : (m.sender_id === k || m.recipient_id === k)); }
function dmThreads() {  // conversations, newest first
  const by = new Map();
  dmMessages.forEach(m => {
    const other = m.local ? m.recipient_id : (dmMine(m) ? m.recipient_id : m.sender_id);
    const t = by.get(other) || { key: other, last: m, unread: 0, name: "" };
    t.last = m;
    if (!dmMine(m) && !m.read_at) t.unread++;
    if (!dmMine(m) && m.sender_name) t.name = m.sender_name;
    by.set(other, t);
  });
  return [...by.values()].sort((a, b) => String(b.last.created_at).localeCompare(String(a.last.created_at)));
}
function dmRowHTML(p) {
  const k = dmKey(p), on = chatOnline.has(k);
  const role = p.treeRole === "owner" ? "Owner" : p.treeRole === "admin" ? "Admin" : "";
  return `<div class="chat-member dm-row" data-dmkey="${esc(k)}" onclick="dmOpen('${esc(k)}')">
    <span class="chat-member-av">${avatarHTML(p)}<i class="presence ${on ? "on" : ""}"></i></span>
    <span class="chat-member-name">${esc(p.name)}<small class="muted">${role ? role + " · " : ""}<span class="dm-status ${on ? "online-txt" : "muted"}">${on ? "Online" : "Offline"}</span></small></span>
    <button type="button" class="secondary dm-btn" onclick="event.stopPropagation();dmOpen('${esc(k)}')">💬 Chat</button></div>`;
}
function dmRecentHTML(t) {
  const p = dmPersonByKey(t.key), name = p ? p.name : (t.name || "Family Member"), on = chatOnline.has(t.key);
  const prev = (dmMine(t.last) ? "Aap: " : "") + String(t.last.body).replace(/\s+/g, " ").slice(0, 42);
  return `<div class="chat-member dm-row" data-dmkey="${esc(t.key)}" onclick="dmOpen('${esc(t.key)}')">
    <span class="chat-member-av">${p ? avatarHTML(p) : `<div class="avatar">${esc(initials(name))}</div>`}<i class="presence ${on ? "on" : ""}"></i></span>
    <span class="chat-member-name">${esc(name)}<small class="muted">${esc(prev)}</small></span>
    <span class="muted" style="font-size:11px;white-space:nowrap">${esc(chatTime(t.last.created_at))}</span>${t.unread ? `<span class="dm-unread">${t.unread}</span>` : ""}</div>`;
}
function dmSearchResultsHTML() {
  const q = dmSearchQ.trim().toLowerCase();
  if (!q) return `<p class="muted" style="font-size:13px;margin:6px 0 0">Member ka naam likhkar search karo, phir 💬 Chat dabao.</p>`;
  const hits = dmPeople().filter(p => [p.name, p.nickname, p.personCode].some(v => (v || "").toString().toLowerCase().includes(q))).slice(0, 20);
  return hits.length ? hits.map(dmRowHTML).join("") : `<p class="muted" style="font-size:13px;margin:6px 0 0">Koi member nahi mila. Sirf wahi log milenge jinhone apna profile claim kiya hai.</p>`;
}
function dmListHTML() {
  const admins = dmPeople().filter(dmIsAdmin).sort((a, b) => (b.treeRole === "owner") - (a.treeRole === "owner") || (a.name || "").localeCompare(b.name || ""));
  const recent = dmThreads();
  return `<p class="muted" style="margin:0 0 12px">Kisi ek member se seedha baat karo. Poore parivaar ko kuch batana ho to Family Wall par post karo; sabko feed me dikhega aur baat comments me ho jayegi.</p>
  ${recent.length ? `<div class="card"><h3>Recent chats</h3>${recent.map(dmRecentHTML).join("")}</div>` : ""}
  ${admins.length ? `<div class="card"><h3>Admins</h3>${admins.map(dmRowHTML).join("")}</div>` : ""}
  <div class="card"><h3>Members</h3>
    <div style="display:flex;gap:8px"><input id="dmSearch" type="search" value="${esc(dmSearchQ)}" placeholder="🔍 Member ka naam search karo" autocomplete="off" style="flex:1" oninput="dmSearchInput(this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();dmSearchInput(this.value)}"><button type="button" class="secondary" aria-label="Search" onclick="dmSearchInput(document.getElementById('dmSearch').value)">🔍</button></div>
    <div id="dmSearchResults" style="margin-top:6px">${dmSearchResultsHTML()}</div></div>`;
}
function dmThreadHTML() {
  const p = dmPersonByKey(dmOpenWith), on = chatOnline.has(dmOpenWith);
  const name = p ? p.name : (dmThreads().find(t => t.key === dmOpenWith)?.name || "Family Member");
  return `<div class="card chat-card dm-thread">
    <div class="dm-head" data-dmkey="${esc(dmOpenWith)}"><button type="button" class="ghost" onclick="dmBack()" aria-label="Back to chats">←</button>
      <span class="chat-member-av">${p ? avatarHTML(p) : `<div class="avatar">${esc(initials(name))}</div>`}<i class="presence ${on ? "on" : ""}"></i></span>
      <span class="chat-member-name" style="flex:1;${p ? "cursor:pointer" : ""}" ${p ? `onclick="openProfilePopup('${esc(p.id)}')"` : ""}>${esc(name)}<small class="muted"><span class="dm-status ${on ? "online-txt" : "muted"}">${on ? "Online" : "Offline"}</span></small></span></div>
    <div class="chat-room" id="chatBox"><p class="muted" style="text-align:center">Loading…</p></div>
    <div class="chat-compose">
      <textarea id="chatInput" rows="1" placeholder="${esc(name)} ko message likhiye…" maxlength="2000" onkeydown="chatKey(event)" oninput="this.style.height='auto';this.style.height=Math.min(this.scrollHeight,120)+'px'"></textarea>
      <button class="primary" onclick="sendChat()">Send ➤</button>
    </div>
    <div id="chatNote" class="muted" style="font-size:12px;margin-top:6px"></div>
  </div>`;
}
function dmRootHTML() {
  if (isPendingJoiner()) return `<div class="card"><p class="muted">Join request approve hone ke baad aap chat kar paoge.</p></div>`;
  return dmOpenWith ? dmThreadHTML() : dmListHTML();
}
function openChatSheet() {
  if (document.getElementById("chatSheet")) return;
  const ov = document.createElement("div"); ov.id = "chatSheet"; ov.className = "modal-overlay";
  ov.setAttribute("role", "dialog"); ov.setAttribute("aria-label", "Chat");
  ov.addEventListener("click", e => { if (e.target === ov) closeChatSheet(); });
  ov.innerHTML = `<div class="chat-sheet-card"><div class="chat-sheet-top"><strong>💬 Chat</strong><button type="button" class="iconbtn" aria-label="Close chat" onclick="closeChatSheet()">✕</button></div><div class="chat-sheet-body"><div id="dmRoot">${dmRootHTML()}</div></div></div>`;
  document.body.appendChild(ov);
  initChat();
}
function closeChatSheet() { document.getElementById("chatSheet")?.remove(); teardownChat(); refreshDmBadge(true); }
function refreshDmRoot() {
  const root = document.getElementById("dmRoot"); if (!root) return;
  root.innerHTML = dmRootHTML();
  if (dmOpenWith) renderChatMessages(true);
}
function dmSetNote(t) { const n = document.getElementById("chatNote"); if (n) n.textContent = t || ""; }
function dmBubbleHTML(m) {
  return `<div class="chat-msg ${dmMine(m) ? "mine" : "theirs"}"><div class="chat-bubble"><div class="chat-text">${esc(m.body)}</div><div class="chat-time">${esc(chatTime(m.created_at))}</div></div></div>`;
}
function renderChatMessages(stick = true) {
  const box = document.getElementById("chatBox"); if (!box || !dmOpenWith) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const list = dmWith(dmOpenWith);
  box.innerHTML = list.length ? list.map(dmBubbleHTML).join("") : `<div class="empty"><span class="big">💬</span><p class="muted">Abhi koi message nahi. Pehla message bhejiye!</p></div>`;
  if (stick || nearBottom) box.scrollTop = box.scrollHeight;
}
function dmSearchInput(v) {
  dmSearchQ = v || "";
  const r = document.getElementById("dmSearchResults"); if (r) r.innerHTML = dmSearchResultsHTML();
}
async function dmOpen(k) {
  if (isPendingJoiner()) { toast("Join request approve hone ke baad aap chat kar paoge"); return; }
  dmOpenWith = k;
  refreshDmRoot();
  requestAnimationFrame(() => document.getElementById("chatInput")?.focus());
  await dmMarkRead(k);
}
function dmBack() { dmOpenWith = null; dmSearchQ = ""; refreshDmRoot(); }
async function dmMarkRead(k) {
  let any = false;
  dmMessages.forEach(m => { if (!m.local && m.sender_id === k && !m.read_at) { m.read_at = new Date().toISOString(); any = true; } });
  if (!any || !supabase || dmLocalOnly) return;
  try { await supabase.rpc("mark_dm_read", { p_tree: state.treeId, p_other: k }); } catch (e) { logErr("mark_dm_read", e); }
  refreshDmBadge(true);
}
function dmPresenceRefresh() {   // update the dots in place so a search box being typed in is never re-rendered
  document.querySelectorAll("[data-dmkey]").forEach(el => {
    const on = chatOnline.has(el.dataset.dmkey);
    el.querySelector(".presence")?.classList.toggle("on", on);
    const st = el.querySelector(".dm-status"); if (st) { st.textContent = on ? "Online" : "Offline"; st.className = "dm-status " + (on ? "online-txt" : "muted"); }
  });
}
function dmIncoming(m) {
  if (!m || m.tree_id !== state.treeId || dmMessages.some(x => x.id === m.id)) return;
  dmMessages.push(m);
  if (dmOpenWith === m.sender_id) { renderChatMessages(false); dmMarkRead(m.sender_id); return; }
  const p = dmPersonByKey(m.sender_id);
  toast(`💬 ${(p && p.name) || m.sender_name || "Family Member"}: ${String(m.body).slice(0, 40)}`);
  if (!dmOpenWith) { const q = document.getElementById("dmSearch"); if (!q || document.activeElement !== q) refreshDmRoot(); }
}
async function initChat() {
  chatOnline = new Set();
  if (!supabase || !currentUser || !state.treeId) {
    dmLocalOnly = true; refreshDmRoot(); dmSetNote("Demo mode: messages sirf is session mein dikhenge."); return;
  }
  if (isPendingJoiner()) return;
  const { data, error } = await supabase.from("direct_messages").select("*").eq("tree_id", state.treeId).order("created_at", { ascending: false }).limit(500);
  if (error) {
    dmLocalOnly = true; dmMessages = dmMessages.filter(m => m.local); refreshDmRoot();
    dmSetNote(/direct_messages|relation|schema cache/i.test(error.message) ? "Chat shuru karne ke liye Supabase mein supabase-direct-chat.sql run kijiye." : error.message);
    return;
  }
  dmLocalOnly = false;
  dmMessages = (data || []).reverse();
  refreshDmRoot();
  if (dmOpenWith) dmMarkRead(dmOpenWith);
  teardownChat(true);
  chatOnline = new Set([currentUser.id]); dmPresenceRefresh();
  dmChannel = supabase.channel("dm-" + state.treeId, { config: { presence: { key: currentUser.id } } })
    .on("presence", { event: "sync" }, () => { chatOnline = new Set(Object.keys(dmChannel.presenceState())); dmPresenceRefresh(); })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages", filter: "recipient_id=eq." + currentUser.id }, payload => dmIncoming(payload.new))
    .subscribe(status => { if (status === "SUBSCRIBED") dmChannel.track({ name: state.account.name || "", at: new Date().toISOString() }); });
}
function teardownChat(keepMessages) {
  if (dmChannel && supabase) { try { dmChannel.untrack(); } catch (e) {} supabase.removeChannel(dmChannel); dmChannel = null; }
  if (!keepMessages) { chatOnline = new Set(); dmOpenWith = null; dmSearchQ = ""; }
}
function chatKey(e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); } }
async function sendChat() {
  const box = document.getElementById("chatInput"); if (!box || !dmOpenWith) return;
  const body = box.value.trim(); if (!body) return;
  if (body.length > 2000) return toast("Message bahut lamba hai (max 2000)");
  const name = state.account.name || "Family Member";
  if (!dmLocalOnly && supabase && currentUser && state.treeId) {
    box.disabled = true;
    const { data, error } = await supabase.from("direct_messages").insert({ tree_id: state.treeId, sender_id: currentUser.id, recipient_id: dmOpenWith, sender_name: name, body }).select().single();
    box.disabled = false;
    if (error) { toast(error.message); box.focus(); return; }
    if (!dmMessages.some(m => m.id === data.id)) dmMessages.push(data);
  } else {
    dmMessages.push({ id: crypto.randomUUID(), local: true, recipient_id: dmOpenWith, sender_name: name, body, created_at: new Date().toISOString() });
  }
  box.value = ""; box.style.height = "auto"; renderChatMessages(true); box.focus();
}
/* Unread badge on the Chat button (Wall header) and a dot on the Wall tab. Fetched at most every 20s; it updates when you move between pages. */
function dmPaintBadge() {
  document.querySelectorAll(".dm-badge").forEach(el => { if (!el.classList.contains("dm-dot")) el.textContent = dmUnread > 99 ? "99+" : String(dmUnread); el.hidden = !dmUnread; });
}
async function refreshDmBadge(force) {
  dmPaintBadge();
  if (!supabase || !currentUser || !state.treeId || isPendingJoiner() || dmLocalOnly) return;
  if (!force && Date.now() - dmBadgeAt < 20000) return;
  dmBadgeAt = Date.now();
  try { const r = await supabase.rpc("dm_unread_count", { p_tree: state.treeId }); if (!r.error) { dmUnread = Number(r.data) || 0; dmPaintBadge(); } } catch (e) { logErr("dm_unread_count", e); }
}


/* ---------------- V9: connections & sharing ---------------- */
function sharing() {
  const myId = me().personCode || me().id;
  return `<div class="page-head"><h2>Connections &amp; Sharing</h2><p class="muted">Share your profile and manage connections.</p></div>
  <div class="card"><h3>Share My Person Profile</h3>
    <div class="card" style="text-align:center;background:var(--plum-tint);border:none;font-family:var(--font-display);font-size:22px;font-weight:600;letter-spacing:.06em;color:var(--plum-deep)">${myId}</div>
    <p class="muted" style="margin-top:10px">Unique Person ID — safe to share. Private contact information is not shown.</p>
    <div class="actions"><button class="primary" onclick="shareId('${jsq(myId)}')">Share ID</button><button class="secondary" onclick="toast('Demo: QR code generated')">▦ QR Code</button><button class="secondary" onclick="toast('Demo: invite link copied')">🔗 Invite Link</button></div>
  </div>
  <div class="card"><h3>Invite Relative</h3>
    <div class="field"><label>Mobile number or email</label><input id="inviteContact" placeholder="e.g. 98XXXXXXXX"></div>
    <div class="field"><label>Scope</label><select id="inviteScope"><option>Person profile</option><option>Family tree</option></select></div>
    <button class="primary" style="justify-self:start" onclick="invite()">Send Invite</button>
  </div>
  ${(state.incomingJoins || []).length ? `<div class="card"><h3>🙋 Tree join requests</h3>${state.incomingJoins.map(r => `<div class="row"><span><b>${esc(r.requester_name)}</b> tree join karna chahta hai${r.person_name ? ` (profile: <b>${esc(r.person_name)}</b>)` : ""}.<br><span class="muted" style="font-size:12.5px">Ab tak ${esc(r.added_profiles)} naye profile add kiye. Approve karne par wo purane profiles bhi edit kar sakega. Reject karne par uske add kiye sab profiles hat jayenge.</span></span>
      <span style="display:flex;gap:8px"><button class="primary" onclick="approveJoin('${esc(r.request_id)}')">Approve</button><button class="danger" onclick="rejectJoin('${esc(r.request_id)}', ${Number(r.added_profiles) || 0})">Reject</button></span></div>`).join("")}</div>` : ""}
  ${(state.incomingClaims || []).length ? `<div class="card"><h3>Profile claim requests</h3>${state.incomingClaims.map(r => `<div class="row"><span><b>${esc(r.requester_name || "Someone")}</b> says the profile <b>${esc(r.person_name)}</b> is them.<br><span class="muted" style="font-size:12.5px">Any tree admin can approve. Approve only if you know this person. They will get control of that profile.</span></span>
      <span style="display:flex;gap:8px"><button class="primary" onclick="approveClaim('${esc(r.request_id)}')">Approve</button><button class="ghost" onclick="rejectClaim('${esc(r.request_id)}')">Decline</button></span></div>`).join("")}</div>` : ""}
  ${(state.incoming || []).length ? `<div class="card"><h3>Connection requests for you</h3>${state.incoming.map(r => {
    const rl = RELATION_TYPES[r.relation_type]?.label;
    return `<div class="row"><span><b>${esc(r.requester_name || "A family member")}</b> wants to add you${rl && r.target_name ? ` as <b>${esc(rl)}</b> of <b>${esc(r.target_name)}</b>` : ""} in their family tree<br><span class="muted" style="font-size:12.5px">${esc(r.tree_name || "")}</span></span>
      <span style="display:flex;gap:8px"><button class="primary" onclick="approveIncoming('${esc(r.request_id)}')">Accept</button><button class="ghost" onclick="rejectIncoming('${esc(r.request_id)}')">Decline</button></span></div>`;
  }).join("")}</div>` : ""}
  <div class="card"><h3>Connections</h3>${state.connections.map((c, i) => `<div class="row"><span><b>${esc(c.name)}</b><br><span class="muted" style="font-size:12.5px">${c.relation}</span></span>${c.status === "connected" ? '<span class="muted">Connected</span>' : `<button class="secondary" onclick="acceptConnection(${i})">Accept</button>`}</div>`).join("") || "<p class='muted'>No connections yet.</p>"}</div>
  <div class="card"><h3>Privacy rule</h3><p>🔒 A social connection does not automatically grant access to a private family tree. Access follows the tree's permissions. Accepted friends (Friends page) can view your tree and timeline, read-only.</p></div>`;
}
function shareId(id) { navigator.clipboard?.writeText(id).catch(() => {}); toast("Person ID copied: " + id); }
function invite() { const x = document.getElementById("inviteContact").value.trim(); if (!x) { toast("Enter mobile or email"); return; } toast("Invite sent to " + x); }
async function approveIncoming(requestId) {
  if (!supabase || !currentUser) return;
  const { error } = await supabase.rpc("approve_connection", { p_request_id: requestId });
  if (error) { toast(error.message); return; }
  toast("Accepted — you're now linked in their family tree");
  try { await loadProductionState(currentUser); } catch (e) { console.error(e); }
  render();
}
async function rejectIncoming(requestId) {
  if (!supabase || !currentUser) return;
  const { error } = await supabase.rpc("reject_connection", { p_request_id: requestId });
  if (error) { toast(error.message); return; }
  toast("Request declined");
  try { await loadProductionState(currentUser); } catch (e) { console.error(e); }
  render();
}
function acceptConnection(i) { state.connections[i].status = "connected"; save(); go("sharing"); }

/* ---------------- Friends: add by Person ID, then view their timeline + tree (needs supabase/supabase-friends.sql) ---------------- */
function friendErr(e) { const m = e?.message || ""; return /schema cache|does not exist|could not find/i.test(m) ? "Pehle Supabase mein supabase-friends.sql run karein" : (m || "Something went wrong"); }
const friendById = uid => (state.friends || []).find(f => f.user_id === uid && f.status === "accepted");
const friendRequestCount = () => (state.friends || []).filter(f => f.status === "pending" && f.incoming).length;
async function loadFriends() {
  if (!supabase || !currentUser) return "Sign in karein";
  const before = friendRequestCount();
  const { data, error } = await supabase.rpc("my_friends");
  if (error) return friendErr(error);
  state.friends = data || [];
  if (friendRequestCount() > before) toast(`${friendRequestCount()} friend request. "Friends" page dekhein`);
  return "";
}
function friendsPage() {
  const uid = (location.hash || "").split("/")[1];
  if (uid) return `<div class="page-head"><h2 id="friendName">Timeline</h2><div class="actions" id="friendHeadActions"><button type="button" class="ghost" onclick="go('friends')">← Friends</button></div></div><div class="card"><div id="friendTimeline"><p class="muted">Loading…</p></div></div>`;
  return `<div class="page-head"><h2>Friends</h2><p class="muted">Person ID se friend add karein. Accept hone ke baad dono ek-dusre ki timeline aur family tree dekh sakte hain (sirf dekhne ke liye).</p></div>
  <div class="card"><h3>Add friend</h3>
    <form onsubmit="event.preventDefault();addFriend(this)"><div class="field"><label>Friend ki Person ID</label><input name="code" placeholder="e.g. P-20899" autocomplete="off" required></div>
    <button class="primary" type="submit" style="margin-top:10px">Send request</button></form>
    <p class="muted" style="margin-top:10px">Aapki ID: <b>${esc(myself()?.personCode || "")}</b> <button type="button" class="ghost" onclick="shareId('${jsq(myself()?.personCode || "")}')">Copy</button></p>
  </div>
  <div id="friendsBox" style="margin-top:14px">${friendsListHTML()}</div>`;
}
function friendsListHTML() {
  const all = state.friends || [];
  const row = (f, buttons) => `<div class="row"><span style="display:flex;gap:10px;align-items:center">${avatarHTML({ id: f.user_id, name: f.name || f.person_code || "?", avatar_url: f.avatar_url })}<span><b>${esc(f.name || f.person_code || "Friend")}</b><br><span class="muted" style="font-size:12.5px">${esc(f.person_code || "")}</span></span></span><span style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">${buttons}</span></div>`;
  const incoming = all.filter(f => f.status === "pending" && f.incoming), sent = all.filter(f => f.status === "pending" && !f.incoming), friends = all.filter(f => f.status === "accepted");
  return `${incoming.length ? `<div class="card"><h3>Friend requests</h3><p class="muted" style="font-size:12.5px">Accept karne par yeh aapki timeline aur family tree dekh sakenge.</p>${incoming.map(f => row(f, `<button type="button" class="primary" onclick="respondFriend('${jsq(f.id)}',true)">Accept</button><button type="button" class="ghost" onclick="respondFriend('${jsq(f.id)}',false)">Decline</button>`)).join("")}</div>` : ""}
  <div class="card"><h3>My friends</h3>${friends.map(f => row(f, `<button type="button" class="secondary" onclick="go('friends/${jsq(f.user_id)}')">📝 Timeline</button><button type="button" class="secondary" onclick="openFriendTree('${jsq(f.user_id)}')">🌳 Tree</button><button type="button" class="ghost" onclick="removeFriend('${jsq(f.id)}',true)">Unfriend</button>`)).join("") || '<p class="muted">Abhi koi friend nahi hai.</p>'}</div>
  ${sent.length ? `<div class="card"><h3>Sent requests</h3>${sent.map(f => row(f, `<button type="button" class="ghost" onclick="removeFriend('${jsq(f.id)}')">Cancel</button>`)).join("")}</div>` : ""}`;
}
async function friendsAfterRender() {
  const uid = (location.hash || "").split("/")[1];
  const err = await loadFriends();
  if (uid) { loadFriendTimeline(uid, err); return; }
  const box = document.getElementById("friendsBox"); if (!box) return;
  box.innerHTML = err ? `<div class="card"><p class="muted">${esc(err)}</p></div>` : friendsListHTML();
}
async function loadFriendTimeline(uid, err) {
  const here = () => (location.hash || "") === "#friends/" + uid && document.getElementById("friendTimeline");
  const f = friendById(uid);
  if (!here()) return;
  if (err || !f) { here().innerHTML = `<p class="muted">${esc(err || "Aap dono friends nahi hain")}</p>`; return; }
  document.getElementById("friendName").textContent = (f.name || "Friend") + " ki timeline";
  document.getElementById("friendHeadActions").insertAdjacentHTML("beforeend", `<button type="button" class="secondary" onclick="openFriendTree('${jsq(uid)}')">🌳 Family tree</button>`);
  const { data, error } = await supabase.rpc("friend_timeline", { p_user: uid });
  const box = here(); if (!box) return;
  if (error) { box.innerHTML = `<p class="muted">${esc(friendErr(error))}</p>`; return; }
  box.innerHTML = (data || []).map(friendPostHTML).join("") || '<p class="muted">Timeline par abhi koi post nahi hai.</p>';
  wallHydrateMedia(box);
}
function friendPostHTML(m) { // read-only version of a wall post
  const media = Array.isArray(m.media) ? m.media : [];
  const mediaHTML = media.length ? `<div class="wall-media n${Math.min(media.length, 4)}">${media.map(x => x.type === "video"
    ? `<video data-wm="${esc(x.path)}" controls playsinline preload="metadata"></video>`
    : `<img data-wm="${esc(x.path)}" alt="Post photo" loading="lazy" onclick="wallViewImage(this.src)">`).join("")}</div>` : "";
  return `<div class="wall-post"><div class="wall-post-head"><span><b>${esc(m.author_name || "Family member")}</b> <span class="muted">· ${esc(fmtDateTime(m.created_at))}</span></span></div>
    ${m.body ? `<div class="wall-body">${esc(m.body)}</div>` : ""}${mediaHTML}${wallLocTagHTML(m)}
    <div class="muted" style="font-size:12.5px;margin-top:8px">❤️ ${Number(m.like_count) || 0} · 💬 ${Number(m.comment_count) || 0}</div></div>`;
}
async function addFriend(form) {
  if (!supabase || !currentUser) { toast("Sign in karein"); return; }
  const { data, error } = await supabase.rpc("send_friend_request", { p_code: form.code.value.trim() });
  if (error) { toast(friendErr(error)); return; }
  form.reset(); toast(data === "accepted" ? "Ab aap friends hain" : "Request bhej di");
  friendsAfterRender();
}
async function respondFriend(id, accept) {
  const { error } = await supabase.rpc("respond_friend_request", { p_id: id, p_accept: accept });
  if (error) { toast(friendErr(error)); return; }
  toast(accept ? "Friend ban gaye" : "Request declined");
  await loadFriends(); render();
}
async function removeFriend(id, confirmFirst) {
  if (confirmFirst && !confirm("Unfriend karein? Dono ek-dusre ki timeline aur tree nahi dekh payenge.")) return;
  const { error } = await supabase.rpc("remove_friend", { p_id: id });
  if (error) { toast(friendErr(error)); return; }
  await loadFriends(); render();
}
async function openFriendTree(uid) {
  if (!supabase || !currentUser) return;
  toast("Tree khul rahi hai…");
  const { data, error } = await supabase.rpc("friend_tree", { p_user: uid });
  if (error) { toast(friendErr(error)); return; }
  const people = (data.persons || []).map(x => ({
    id: x.id, personCode: x.person_code, name: x.full_name, gender: x.gender, status: x.status, dob: x.birth_year ? String(x.birth_year) : null,
    avatar_url: x.avatar_url, me: false, privacy: "Family only", lifeStatus: x.life_status, details: x.details || {}, treeRole: "member", external: true
  }));
  const owner = people.find(p => p.id === data.focus_person_id);
  if (!owner) { toast("Inki tree abhi nahi bani"); return; }
  exitTreeView(false);
  treeViewing = { friend: true, trail: [], ownerId: owner.id, ownerName: owner.name, defaultRules: false,
    backup: { people: state.people, relationships: state.relationships, treeCenterId, treeExpanded, treeScale } };
  state.people = people;
  state.relationships = (data.relationships || []).filter(r => people.some(p => p.id === r.person_a_id) && people.some(p => p.id === r.person_b_id))
    .map(r => ({ id: r.id, from: r.person_a_id, to: r.person_b_id, type: r.relationship_type, status: "active" }));
  treeExpanded = new Set(); treeCenterId = owner.id; treeScale = 1;
  go("tree");
}

/* ---------------- V11 Support: tickets ---------------- */
/* ---------------- support desk: tickets + their messages ---------------- */
const TICKET_STATUS = { open: "Open", in_progress: "In Progress", resolved: "Resolved", closed: "Closed" };
const cap = s => String(s || "").charAt(0).toUpperCase() + String(s || "").slice(1);
async function loadSupportTickets(user) {
  state.ticketsError = null;
  const { data: tickets, error } = await supabase.from("support_tickets").select("*").order("created_at", { ascending: false }).limit(100);
  if (error) { console.warn("support_tickets", error); state.tickets = []; state.ticketsError = error.message; return; }
  const ids = (tickets || []).map(t => t.id);
  let msgs = [];
  if (ids.length) {
    const r = await supabase.from("support_messages").select("*").in("ticket_id", ids).order("created_at", { ascending: true });
    if (r.error) { console.warn("support_messages", r.error); state.ticketsError = r.error.message; } else msgs = r.data || [];
  }
  const names = {};
  try { // staff may not be allowed to read other profiles; then we simply show "User"
    const reqIds = [...new Set((tickets || []).map(t => t.requester_profile_id))];
    if (reqIds.length) { const r = await supabase.from("profiles").select("id,display_name,email").in("id", reqIds); (r.data || []).forEach(p => { names[p.id] = p.display_name || p.email; }); }
  } catch (e) { logErr("chat/dm block", e); }
  state.tickets = (tickets || []).map(t => {
    const ms = msgs.filter(m => m.ticket_id === t.id).map(m => ({ from: m.sender_profile_id === t.requester_profile_id ? "user" : "staff", text: m.message, at: m.created_at }));
    if (!ms.length && t.description) ms.push({ from: "user", text: t.description, at: t.created_at });
    const last = ms[ms.length - 1];
    return { id: t.ticket_code, uuid: t.id, subject: t.subject, category: t.category, priority: cap(t.priority || "medium"), status: TICKET_STATUS[t.status] || cap(String(t.status).replace("_", " ")),
      rawStatus: t.status, requester: names[t.requester_profile_id] || "User", assignedToMe: t.assigned_to === user.id, assigned: !!t.assigned_to, created_at: t.created_at,
      messages: ms, needsReply: !!last && last.from === "user" && !["resolved", "closed"].includes(t.status) };
  });
}
let supportPoll = null;
function startSupportPoll() { // staff: look for new tickets/messages every 60s while on the Support page
  if (supportPoll) return;
  supportPoll = setInterval(async () => {
    if (!currentUser || !supabase) return;
    if ((location.hash || "").replace("#", "") !== "support") return;
    const before = state.tickets.filter(t => t.needsReply).length;
    await loadSupportTickets(currentUser);
    const after = state.tickets.filter(t => t.needsReply).length;
    if (after > before) toast("Naya support message aaya hai");
    if (!document.activeElement || document.activeElement.id !== "reply") render();
  }, 60000);
}
async function refreshSupport() { await loadSupportTickets(currentUser); toast("Support list refresh ho gayi"); render(); }

function ticketThreadCard(active, staffView) {
  if (!active) return "";
  const fmt = d => { try { return new Date(d).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }); } catch (e) { return ""; } };
  const closed = ["Resolved", "Closed"].includes(active.status);
  return `<div class="card"><h3 id="ticketTitle">Ticket ${esc(active.id)} — ${esc(active.subject)}</h3>
  <p class="muted" style="margin:0 0 8px">${staffView ? `<b>${esc(active.requester)}</b> · ` : ""}${esc(active.category)} · ${esc(active.priority)} · <span class="badge plum">${esc(active.status)}</span>${active.assigned ? (active.assignedToMe ? " · assigned to you" : " · assigned") : ""}</p>
  <div class="chat" id="chat">${active.messages.map(m => `<div class="msg ${m.from}">${esc(m.text)}<br><small class="muted">${m.from === "user" ? (staffView ? esc(active.requester) : "You") : "Support"} · ${esc(fmt(m.at))}</small></div>`).join("")}</div>
  ${closed && !staffView ? `<p class="muted" style="margin-top:10px">Ye ticket resolved hai. Naya message likhne par wo dobara open ho jayega.</p>` : ""}
  <textarea id="reply" placeholder="${staffView ? "Write a reply..." : "Apna message likhein..."}" style="margin-top:10px"></textarea>
  <div class="actions" style="margin-top:8px">
    <button class="primary" onclick="sendReply()">${staffView ? "Send Reply" : "Send"}</button>
    ${staffView ? `<button class="secondary" onclick="assignTicket()">Assign to me</button><button class="danger" onclick="resolveTicket()">Resolve</button>` : ""}
  </div></div>`;
}
function support() {
  if (isStaff()) return supportDashboard();
  const mine = state.tickets;
  const active = mine.find(x => x.id === activeTicketId);
  return `<div class="page-head"><h2>Support</h2><p class="muted">Get help from the FamilyTree support team.</p></div>
  ${state.ticketsError ? `<div class="card" style="border-left:4px solid #c0392b"><b>Tickets load nahi hue:</b> ${esc(state.ticketsError)}<br><span class="muted">Admin ko batayein ki supabase-support.sql run karni hai.</span></div>` : ""}
  <div class="card"><h3>My Tickets</h3>${mine.length ? mine.map(t => `<div class="row"><span><b>${esc(t.id)}</b> · ${esc(t.category)}<br><small class="muted">${esc(t.subject)}</small></span><span class="badge ${t.priority === "Urgent" ? "terracotta" : t.priority === "High" ? "" : "plum"}">${esc(t.status)}</span><button class="secondary" onclick="openTicket('${esc(t.id)}')">${t.messages.some(m => m.from === "staff") ? "💬 View reply" : "View"}</button></div>`).join("") : `<p class="muted">Abhi koi ticket nahi.</p>`}</div>
  ${ticketThreadCard(active, false)}
  <div class="card"><h3>Create Ticket</h3>
    <div class="field"><label>Subject</label><input id="tSubject" placeholder="Briefly describe the issue"></div>
    <div class="field"><label>Category</label><select id="tCategory"><option>Login / OTP</option><option>Family Tree</option><option>Profile Claim</option><option>Duplicate / Merge</option><option>Reels / Media</option><option>Family Wall</option><option>Account</option><option>Other</option></select></div>
    <div class="field"><label>Priority</label><select id="tPriority"><option>Medium</option><option>Low</option><option>High</option><option>Urgent</option></select></div>
    <div class="field"><label>Description</label><textarea id="tDesc" placeholder="Describe your issue..."></textarea></div>
    <button class="primary" style="justify-self:start" onclick="createTicket()">Create Ticket</button>
  </div>`;
}
async function createTicket() {
  const subject = document.getElementById("tSubject").value.trim();
  if (!subject) { toast("Enter a subject"); return; }
  const code = "FT-" + Date.now().toString().slice(-7);
  const categoryMap={'Login / OTP':'login_otp','Family Tree':'family_tree','Profile Claim':'profile_claim','Duplicate / Merge':'duplicate_merge','Reels / Media':'reels_media','Family Wall':'family_wall','Account':'account','Other':'other'};
  if(supabase){ const {data,error}=await supabase.from('support_tickets').insert({ticket_code:code,requester_profile_id:currentUser.id,category:categoryMap[document.getElementById('tCategory').value]||'other',priority:document.getElementById('tPriority').value.toLowerCase(),subject,description:document.getElementById('tDesc').value||subject}).select().single(); if(error) return toast(error.message); await supabase.from('support_messages').insert({ticket_id:data.id,sender_profile_id:currentUser.id,message:document.getElementById('tDesc').value||subject}); await loadProductionState(currentUser); }
  else state.tickets.unshift({ id: code, subject, category: document.getElementById("tCategory").value, priority: document.getElementById("tPriority").value, status: "Open", messages: [{ from: "user", text: document.getElementById("tDesc").value || subject }] });
  toast("Ticket created — " + code); go("support");
}
/* V11 support dashboard (staff view) */
function supportDashboard() {
  const t = [...state.tickets].sort((a, b) => Number(b.needsReply) - Number(a.needsReply));
  const open = x => !["Resolved", "Closed"].includes(x.status);
  const counts = { reply: t.filter(x => x.needsReply).length, progress: t.filter(x => x.status === "In Progress").length, urgent: t.filter(x => x.priority === "Urgent" && open(x)).length, resolved: t.filter(x => x.status === "Resolved").length };
  const active = t.find(x => x.id === activeTicketId) || t[0];
  activeTicketId = active?.id;
  return `<div class="page-head" style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><div><h2>🎧 Support Center</h2><p class="muted">Support staff are not family members — access is limited to what's needed to resolve each ticket.</p></div><button class="secondary" onclick="refreshSupport()">🔄 Refresh</button></div>
  ${state.ticketsError ? `<div class="card" style="border-left:4px solid #c0392b"><b>Tickets load nahi hue:</b> ${esc(state.ticketsError)}<br><span class="muted">Supabase mein supabase-support.sql run karein.</span></div>` : ""}
  <div class="grid g4">
    <div class="card stat-card"><div class="muted">Waiting for reply</div><div class="stat" style="color:var(--terracotta)">${counts.reply}</div></div>
    <div class="card stat-card"><div class="muted">In Progress</div><div class="stat warn">${counts.progress}</div></div>
    <div class="card stat-card"><div class="muted">Urgent (open)</div><div class="stat" style="color:var(--terracotta)">${counts.urgent}</div></div>
    <div class="card stat-card"><div class="muted">Resolved</div><div class="stat ok">${counts.resolved}</div></div>
  </div>
  <div class="card"><h3>Support Queue</h3>${t.length ? t.map(x => `<div class="row" ${x.id === active?.id ? 'style="background:var(--plum-tint,#f6f0fa)"' : ""}><span>${x.needsReply ? "🔔 " : ""}<b>${esc(x.id)}</b> · ${esc(x.requester)} · ${esc(x.category)}<br><small class="muted">${esc(x.subject)} · ${esc(x.status)}</small></span><span class="badge ${x.priority === "Urgent" ? "terracotta" : "plum"}">${esc(x.priority)}</span><button class="secondary" onclick="openTicket('${esc(x.id)}')">Open</button></div>`).join("") : `<p class="muted">Koi ticket nahi hai.</p>`}</div>
  ${ticketThreadCard(active, true)}`;
}
function openTicket(id) { activeTicketId = id; go("support"); }
function ticketUuid() { return (state.tickets.find(x => x.id === activeTicketId) || {}).uuid; }
async function sendReply() {
  const box = document.getElementById("reply"); const val = box.value.trim(); if (!val) return;
  const uuid = ticketUuid(); if (!uuid) return;
  const { error } = await supabase.from("support_messages").insert({ ticket_id: uuid, sender_profile_id: currentUser.id, message: val });
  if (error) return toast(error.message);
  if (isStaff()) await supabase.from("support_ticket_events").insert({ ticket_id: uuid, actor_profile_id: currentUser.id, event_type: "staff_reply", metadata: {} });
  await loadSupportTickets(currentUser); toast(isStaff() ? "Reply bhej diya" : "Message bhej diya"); go("support");
}
async function assignTicket() {
  const uuid = ticketUuid(); if (!uuid) return;
  const { error } = await supabase.from("support_tickets").update({ assigned_to: currentUser.id }).eq("id", uuid);
  if (error) return toast(error.message);
  await supabase.from("support_ticket_events").insert({ ticket_id: uuid, actor_profile_id: currentUser.id, event_type: "assigned", metadata: {} });
  await loadSupportTickets(currentUser); toast("Ticket aapko assign ho gaya"); go("support");
}
async function resolveTicket() {
  const uuid = ticketUuid(); if (!uuid) return;
  const { error } = await supabase.from("support_tickets").update({ status: "resolved", resolved_at: new Date().toISOString() }).eq("id", uuid);
  if (error) return toast(error.message);
  await supabase.from("support_ticket_events").insert({ ticket_id: uuid, actor_profile_id: currentUser.id, event_type: "resolved", metadata: {} });
  await loadSupportTickets(currentUser); toast("Ticket marked resolved"); go("support");
}

/* ---------------- V10: admin & safety ---------------- */
function admin() {
  return `<div class="page-head"><h2>🛡️ Admin &amp; Safety</h2><p class="muted">Management area. Admin privileges are separate from family-tree membership.</p></div>
  ${isMainAdmin() ? productionBlock() + `<h3 style="margin:18px 0 8px">This family tree</h3>` : ""}
  <div class="grid">
    <div class="card stat-card"><div class="muted">People in tree</div><div class="stat">${state.people.length}</div></div>
    <div class="card stat-card"><div class="muted">Duplicate Requests</div><div class="stat">${state.mergeRequests.length}</div></div>
    <div class="card stat-card"><div class="muted">Connections</div><div class="stat">${state.connections.length}</div></div>
  </div>
  <div class="card"><h3>Moderation Queue</h3>
    <div class="row"><span><b>Reported Profile</b><br><span class="muted" style="font-size:12.5px">Reason: duplicate/spam</span></span><button class="secondary" onclick="reviewItem(this)">Review</button></div>
    <div class="row"><span><b>Family Post</b><br><span class="muted" style="font-size:12.5px">Reason: reported by 2 users</span></span><button class="secondary" onclick="reviewItem(this)">Review</button></div>
  </div>
  <div class="card"><h3>Administrators</h3>
    <div class="row"><span>Super Admin</span><span class="badge plum">Full system</span></div>
    <div class="row"><span>Admin</span><span class="badge plum">Management</span></div>
    <div class="row"><span>Moderator</span><span class="badge plum">Content only</span></div>
  </div>
  <div class="card"><h3>Security Audit</h3>${state.audit.map(a => `<div class="row"><span>${esc(a.text)}</span><span class="muted" style="font-size:12.5px">${a.time}</span></div>`).join("")}</div>`;
}
function reviewItem(btn) { btn.textContent = "Reviewed"; btn.disabled = true; }

/* ---------------- Tree admin roles (UI now lives on the Members page) ---------------- */
/* An "admin" can add/edit relatives inside THIS family tree only — separate from state.account.role (system-wide staff/admin).
   Any claimed profile can be promoted from its row on the Members page by an owner/admin. */
async function setTreeRole(personId, role) {
  if (!canManageAdmins()) { toast("Only a tree owner or admin can change admin roles"); return; }
  const p = personById(personId);
  if (!p) return;
  if (personTreeRole(p) === "owner") { toast("Can't change the owner's role"); return; }
  if (role === "admin" && !(p.claimed_by || p.status === "claimed")) { toast("Only a claimed profile (a person with an account) can be made admin"); return; }
  if (role === "member" && !confirm(p.me ? "Aap khud ko admin se hata rahe hain. Profile aapki hi rahegi, par aap add/edit nahi kar paoge. Continue?" : `${p.name} ko admin se hatayein? Unki profile claimed hi rahegi.`)) return;
  if (supabase && currentUser) {
    // The database decides: caller must be owner/admin, target must be claimed, owner can't be touched.
    const { error } = await supabase.rpc("set_tree_admin", { p_tree_id: state.joined ? state.joined.treeId : state.treeId, p_person_id: p.id, p_make_admin: role === "admin" });
    if (error) { toast(/set_tree_admin|function|schema cache/i.test(error.message) ? "Run supabase-admin-claim.sql in Supabase first" : error.message); return; }
  }
  p.treeRole = role; p.savedRole = role;
  toast(role === "admin" ? `${p.name} is now an admin of this tree` : `${p.name} is no longer an admin`);
  refreshPeopleList();
}

/* ---------------- Transfer my claimed profile to another account ---------------- */
/* Single-use code, valid 48h, stored hashed in the database. The receiver redeems it on their first-login screen.
   After the transfer the receiver owns the profile (and is admin); the sender stays admin with a fresh empty card. The tree owner's profile can't be transferred. */
async function openTransferProfile(id) {
  const p = personById(id);
  if (!p || !p.me) { toast("You can only transfer your own profile"); return; }
  if (personTreeRole(p) === "owner") { toast("Tree owner ka profile transfer nahi ho sakta"); return; }
  if (!supabase || !currentUser) { toast("Please sign in"); return; }
  if (!confirm("Ye profile kisi doosre account ko transfer karein?\n\nTransfer hone par wo person is profile ka owner (aur admin) ban jayega, aur aap is tree mein admin bane rahoge (aapko ek naya khaali card milega). Jab tak koi doosra admin aapko na hataye, admin rahoge.\n\nPehle ek code banega jo aap us person ko doge.")) return;
  const { data, error } = await supabase.rpc("create_profile_transfer", { p_person_id: p.id });
  if (error) { toast(/create_profile_transfer|function|schema cache/i.test(error.message) ? "Run supabase-admin-claim.sql in Supabase first" : error.message); return; }
  document.getElementById("transferModal")?.remove();
  const ov = document.createElement("div"); ov.className = "modal-overlay"; ov.id = "transferModal";
  ov.innerHTML = `<div class="modal-card"><div class="modal-head"><h3>🔁 Transfer code</h3><button class="ghost" onclick="closeTransferModal()">✕</button></div>
    <div class="modal-body">
      <p class="muted" style="margin:0">Ye code us person ko bhejiye jo ye profile lega. Wo naye account se login karke <b>"Transfer code hai"</b> mein daalega. Code 48 ghante tak chalega aur sirf ek baar.</p>
      <div class="card" style="padding:16px;text-align:center"><div style="font-size:26px;letter-spacing:3px;font-weight:700" id="transferCodeText">${esc(data.code)}</div></div>
      <p class="muted" style="font-size:12.5px;margin:0">Valid till ${esc(fmtDate(data.expires_at))}. Isse sirf us insaan ko do jis par aap bharosa karte ho.</p>
    </div>
    <div class="modal-foot">
      <button class="ghost" onclick="cancelTransferProfile('${esc(p.id)}')">Cancel transfer</button>
      <button class="primary" onclick="copyTransferCode()">Copy code</button>
    </div></div>`;
  document.body.appendChild(ov);
}
function closeTransferModal() { document.getElementById("transferModal")?.remove(); }
async function copyTransferCode() {
  const t = document.getElementById("transferCodeText")?.textContent || "";
  try { await navigator.clipboard.writeText(t); toast("Code copy ho gaya"); } catch (e) { toast("Code select karke copy karo"); }
}
async function cancelTransferProfile(personId) {
  const { error } = await supabase.rpc("cancel_profile_transfer", { p_person_id: personId });
  closeTransferModal();
  toast(error ? error.message : "Transfer cancel ho gaya");
}
async function redeemTransferCode() {
  const code = document.getElementById("trCode")?.value.trim();
  if (!code) { toast("Transfer code daaliye"); return; }
  const { error } = await supabase.rpc("accept_profile_transfer", { p_code: code });
  if (error) { toast(/accept_profile_transfer|function|schema cache/i.test(error.message) ? "Run supabase-admin-claim.sql in Supabase first" : error.message); return; }
  toast("Profile aapko transfer ho gaya. Ab aap is tree ke admin hain.");
  location.hash = "tree"; bootAuthenticatedApp();
}

/* ---------------- Production dashboard (REAL data, main admin only) ----------------
   Numbers come from the database (production_stats, checked on the server); every health line is a live test. */
let prodCache = null; // { html, at }
function prodHTML(c) {
  const ok = "color:var(--sage)", warn = "color:var(--gold-deep)", bad = "color:#b3261e";
  const n = v => (v === null || v === undefined) ? "—" : Number(v).toLocaleString("en-IN");
  const row = (label, style, text) => `<div class="row"><span>${label}</span><b style="${style}">${text}</b></div>`;
  const when = d => { try { return new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }); } catch (e) { return String(d); } };
  const line = (label, r, okText) => r.ok ? row(label, ok, `✓ ${okText || "Healthy"} · ${r.ms} ms`) : row(label, bad, `✕ ${esc(r.err || "Failed").slice(0, 120)}`);
  const d = c.db.ok ? (c.db.v || {}) : null;
  let top = "", extra = "";
  if (!c.db.ok) {
    const denied = /not allowed|42501|permission/i.test(c.db.err || "");
    const missing = /could not find|does not exist|PGRST202|404/i.test(c.db.err || "");
    top = `<div class="card"><b style="${bad}">${denied ? "Access denied" : "Live numbers could not be loaded"}</b><p class="muted" style="margin:6px 0 0">${
      denied ? "Sirf main admin ye page dekh sakta hai." : missing ? "Supabase SQL Editor me <b>production-dashboard.sql</b> ek baar run karo." : esc(c.db.err || "")}</p></div>`;
  } else {
    const off = d.rls_off || [];
    top = `<div class="grid g3">
      <div class="card stat-card"><span class="muted">Users</span><div class="stat">${n(d.users)}</div><div class="muted" style="font-size:12px">+${n(d.users_7d)} in last 7 days</div></div>
      <div class="card stat-card"><span class="muted">Active (7 days)</span><div class="stat">${n(d.active_7d)}</div><div class="muted" style="font-size:12px">signed in this week</div></div>
      <div class="card stat-card"><span class="muted">Family Trees</span><div class="stat">${n(d.trees)}</div><div class="muted" style="font-size:12px">${n(d.people)} people · ${n(d.claimed)} claimed</div></div>
    </div>`;
    extra = (d.open_tickets !== undefined ? row("Support tickets", d.open_tickets > 0 ? warn : ok, d.open_tickets > 0 ? `${n(d.open_tickets)} open` : "✓ None open") : "")
      + row("Backups", d.last_backup ? ok : warn, d.last_backup ? `✓ Last mail sent ${esc(when(d.last_backup))}` : "⚠ No backup mail sent yet")
      + row("Row Level Security", off.length ? bad : ok, off.length ? `✕ OFF on ${off.length} table(s): ${esc(off.join(", "))}` : `✓ On for all ${n(d.tables)} tables`)
      + (d.db_size ? row("Database size", "", esc(d.db_size)) : "");
  }
  return `${top}<div class="card"><h3>Live checks</h3>
    ${line("Database", c.db, "Healthy")}${line("Authentication", c.auth, "Healthy")}${line("Storage", c.store, "Healthy")}${line("Edge functions", c.fn, "Reachable")}${extra}
    <p class="muted" style="font-size:12px;margin:10px 0 0">Checked ${esc(when(c.at))} · <a href="#" onclick="loadProduction(true);return false">Refresh</a></p></div>`;
}
function productionBlock() {
  const fresh = prodCache && Date.now() - prodCache.at < 30000;
  if (!fresh) setTimeout(() => loadProduction(false), 0);
  return `<h3 style="margin:6px 0 8px">🚀 Live system status <span class="muted" style="font-size:12px;font-weight:400">(main admin only)</span></h3>
  <div id="prodBody">${prodCache ? prodCache.html : `<div class="card"><p class="muted">Loading live data…</p></div>`}</div>`;
}
async function loadProduction(force) {
  const box = () => document.getElementById("prodBody");
  if (!box() || !supabase) return;
  if (force && !prodCache) box().innerHTML = `<div class="card"><p class="muted">Loading live data…</p></div>`;
  const timed = async fn => {
    const t0 = performance.now();
    try { const v = await fn(); return { ok: true, ms: Math.round(performance.now() - t0), v }; }
    catch (e) { return { ok: false, ms: Math.round(performance.now() - t0), err: String(e?.message || e?.code || e) }; }
  };
  const [db, auth, store, fn] = await Promise.all([
    timed(async () => { const { data, error } = await supabase.rpc("production_stats"); if (error) throw error; return data; }),
    timed(async () => { const { data, error } = await supabase.auth.getUser(); if (error || !data?.user) throw error || new Error("No session"); return true; }),
    timed(async () => { const { error } = await supabase.storage.from("avatars").list("", { limit: 1 }); if (error) throw error; return true; }),
    timed(async () => { // harmless request: the function answers 400 to it, which proves it is deployed and running
      const { error } = await supabase.functions.invoke("username-auth", { body: { action: "ping" } });
      const st = error?.context?.status;
      if (error && (/Fetch|Relay/i.test(error.name || "") || st === 404 || st >= 500)) throw new Error(st ? `HTTP ${st}` : "Not reachable");
      return true;
    })
  ]);
  const html = prodHTML({ db, auth, store, fn, at: Date.now() });
  prodCache = { html, at: Date.now() };
  if (box()) box().innerHTML = html;
}

/* ---- GEDCOM import ---- */
/* GEDCOM files carry photo URLs that can be short-lived (they 404 a day later). Copy each photo into our own
   "avatars" bucket right now; if a photo can't be fetched, drop the dead link so the card shows initials. */
async function persistImportedPhotos(people) {
  const list = people.filter(p => p.avatar_url && /^https?:/i.test(p.avatar_url) && !String(p.avatar_url).includes("/storage/v1/object/public/avatars/"));
  if (!list.length) return;
  toast(`${list.length} photo save ho rahi hain…`);
  let ok = 0, lost = 0, i = 0;
  const worker = async () => {
    while (i < list.length) {
      const p = list[i++];
      try {
        const res = await fetch(p.avatar_url);
        if (!res.ok) throw new Error("HTTP " + res.status);
        const blob = await res.blob();
        if (!/^image\//.test(blob.type)) throw new Error("not an image");
        const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg").split("+")[0];
        const path = `${currentUser.id}/${p.id}-${Date.now()}.${ext}`;
        const { error } = await supabase.storage.from("avatars").upload(path, blob, { upsert: true, cacheControl: "3600", contentType: blob.type });
        if (error) throw error;
        p.avatar_url = supabase.storage.from("avatars").getPublicUrl(path).data.publicUrl; ok++;
      } catch (e) { console.warn("photo import failed for", p.name, e); p.details = { ...(p.details || {}), source_photo: p.avatar_url }; p.avatar_url = null; lost++; }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  toast(`Photos: ${ok} save hui` + (lost ? `, ${lost} download nahi ho paayi` : ""));
}
async function importGedcomPicked(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  inputEl.value = "";                       // allow picking the same file again
  if (!file) return;
  if (treeViewing) return toast("Read-only while viewing another person's tree");
  if (state.joined) return toast("GEDCOM import sirf apni tree mein ho sakta hai");
  if (!currentUser || !state.treeId) return toast("Please sign in first");
  try {
    toast("Reading GEDCOM file…");
    const res = await importGedcomFile(file, {
      createdBy: currentUser.id,
      existingCodes: new Set(state.people.map(p => p.personCode).filter(Boolean)),
      existingGedIds: new Set(state.people.map(p => p.details && p.details.gedcom_id).filter(Boolean))
    });
    let people = res.people; const rels = res.relationships; const report = res.report;
    if (!people.length) return toast(report.skippedDuplicates ? "Is file ke sab log pehle se import ho chuke hain" : "File mein koi person nahi mila");

    // If the file contains the signed-in user, link to their existing card instead of creating a duplicate.
    const mine = myself();
    let linked = null;
    if (mine && mine.name) {
      const key = s => (s || "").toLowerCase().replace(/\s+/g, " ").trim();
      const hit = people.find(p => key(p.name) === key(mine.name)); // name match only: DOB in file may differ from profile; keep my own DOB
      if (hit) {
        rels.forEach(r => { if (r.from === hit.id) r.from = mine.id; if (r.to === hit.id) r.to = mine.id; });
        mine.details = { ...(mine.details || {}), gedcom_id: hit.details.gedcom_id };
        if (!mine.dob && hit.dob) mine.dob = hit.dob;
        if (!mine.birthPlace && hit.birthPlace) mine.birthPlace = hit.birthPlace;
        if (!mine.avatar_url && hit.avatar_url) mine.avatar_url = hit.avatar_url;
        people = people.filter(p => p !== hit);
        linked = mine.name;
      }
    }

    await persistImportedPhotos(people);
    const have = new Set(state.relationships.map(r => `${r.type}|${r.from}|${r.to}`));
    const newRels = rels.filter(r => !have.has(`${r.type}|${r.from}|${r.to}`));
    state.people.push(...people);
    state.relationships.push(...newRels);
    await save();
    render();
    toast(`${people.length} log aur ${newRels.length} rishte import hue` + (linked ? ` (${linked} aapke profile se jud gaye)` : ""));
  } catch (e) { console.error("GEDCOM import failed", e); toast("GEDCOM import failed: " + e.message); }
}

/* Expose functions referenced by inline onclick="..." handlers in the
   rendered HTML. Required because this file is loaded as an ES module
   (type="module"), and top-level function declarations in a module are
   scoped to the module — they are NOT attached to window automatically
   the way classic <script> globals are. */
Object.assign(window, {
  toggleSidebar,
  setLoginTab, setLoginMode, submitLogin, openSetPassword, saveNewPassword, openSetUsername, saveUsername,
  enableWebPushClick, restoreDeleted,
  relPickerResults, relChoosePerson, relPickThumb, invHeadResults, invPickHead, invFamilyClose, invFamilyCount, invFamilySave, invitationFilter,
  setProfilePanel, openEditLog, editlogLoad, elFilter, elReset, elTab, relBack, relZoom, relFit, setPeopleUnlinked, setPeopleAdmins, setPeopleClaimed, sortPeopleBy,
  toggleTheme,
  setHoroscope, loadHoroscope, openHoroscope, openAstroSage, loadAstroKundli, astroGeoSearch, astroGeoPick, astroGeoClear, setHoroCity, tarotDraw, wallPickMedia, wallRemoveFile, wallViewImage, wallMediaShare, wallMediaDownload, wallSaveMedia,
  avatarFallback, sendChat, chatKey,
  invitationAddFriend, addFriend, respondFriend, removeFriend, openFriendTree,
  openPersonTree, exitTreeView, openBranch, exitBranch,
  openChangeEmail, saveNewEmail,
  acceptConnection, addRelative, approveMerge, centerTree, changePhoto, compareMerge, mergeSelectedGroups, mergePickSearch, mergePickChoose, mergePickKey,
  createPerson, createTicket, facebookLogin, findPerson, findRelation, go, googleLogin,
  invite, likePost, logout, openAddRelative, openProfile, openTicket,
  phoneLogin, openPhoneLogin, closePhoneLogin, plSend, plResend, plBack, plVerify, newCaptcha, openLinkPhone, lpSend, lpVerify, useExistingLogin, forceNewPhoneProfile, pickAddRelativePhoto, publishPost, requestMerge, resolveTicket,
  reviewItem, saveAddRelative, sendReply, shareId, toast, treeFocusMe,
  treeReset, treeZoom, treeFit, toggleTreeExpand, toggleOpen, treeSearch, treeSearchInput, treeSearchKey, treeSearchPick, setTreeRole, toggleFold, openFamilyOf, openExternalUrl, openProfileInviteWhatsApp, closeDeleteMyProfile, confirmDeleteMyProfile,
  openTransferProfile, closeTransferModal, copyTransferCode, cancelTransferProfile, redeemTransferCode,
  openAddRelativeWizard, addRelativeWizardNext, addRelativeWizardGo, arPickRel, setAddRelativeMode, refreshExistingOptions, openMyProfile, saveProfileEdits, openEditProfile, closeEditProfile, openProfilePopup, openFullProfile, cancelEditProfile, deletePerson, removeLink, openDeleteMyProfile, searchRelativeByUid, linkByUniqueId, approveIncoming, rejectIncoming,
  loadMemories, addMemory, deleteMemory,
  runClaimSearch, requestClaim, cancelClaim, startFreshProfile, approveClaim, rejectClaim,
  openJoinPreview, closeJoinPreview, sendJoinRequest, approveJoin, rejectJoin, cancelJoin, ackJoinRejected,
  openProfileInvite, closeProfileInvite, generateProfileInvite, copyProfileInvite, revokeProfileInvite, acceptProfileInvite, declineProfileInvite,
  dmOpen, dmBack, dmSearchInput, openChatSheet, closeChatSheet,
  assignTicket, refreshSupport, arRelTypeChanged, cityPicked, cityStateChanged,
  importGedcomPicked, exportGedcom, setPeopleSearch, clearPeopleSearch, setPeopleSort, openMoreMenu, closeMoreMenu,
  /* these were used by inline onclick/onchange but never exported, so the Branch/Chart switch, the whole Chart toolbar and the profile Privacy dropdown did nothing */
  treeViewBack, openRelationChart, openNotifications, closeNotifications, notifAct, setEvFilter, setEvRange, openEventWish, dqAnother, dqShare, dqDownload, openPersonWall, openNewWallPost, wallToggleTagPicker, wallToggleLoc, wallLocRender, wallLocClear, wallLocGPS, wallLocSearch, wallLocPick, wallLocPaste, wallLocToggleMap, wallAddTag, wallRemoveTag, wallPost, wallReactToggle, wallReact, wallToggleComments, wallAddComment, wallDeleteComment, wallDeletePost, setTreeStyle, chartAddMenu, chartBack, chartFit, chartGoFamily, chartOpen, chartSetRoot, chartZoom, chartPanStart, chartWheel, setPrivacy, invitationCreate, invitationAddFamily, invitationAddManual, invitationChoose, invitationSetCardStatus, invitationRemoveGuest, invitationDelete, loadPrivateInvitations
});

window.addEventListener("hashchange", render);

/* Startup / login sequence.
   After Google login the browser comes back to the app with a code/token in the URL. Supabase exchanges it
   asynchronously, so the first boot used to run BEFORE the session existed and drew the login screen; the page
   only worked after a manual refresh. Now: (1) only ONE boot runs at a time (extra requests are queued),
   (2) getSession() is awaited - it waits for the redirect to be processed, (3) while that happens we show
   "Signing you in..." instead of the login screen. */
let bootRunning = false, bootQueued = false;
async function bootAuthenticatedApp() {
  if (bootRunning) { bootQueued = true; return; }
  bootRunning = true;
  try { await bootOnce(); }
  finally { bootRunning = false; if (bootQueued) { bootQueued = false; bootAuthenticatedApp(); } }
}
async function bootOnce() {
  if (!supabase) { renderLogin(); return; }
  const epoch = authEpoch;
  const returningFromLogin = /[?&#](code|access_token|refresh_token)=/.test(location.search + location.hash);
  if (!loggedIn && (returningFromLogin || hasStoredSession())) showBootLoader();
  let sdata = null;
  try { ({ data: sdata } = await supabase.auth.getSession()); } catch (e) { console.warn("getSession failed", e); } // waits until the OAuth redirect has been processed
  if (epoch !== authEpoch) return;   // user logged out while we were loading
  let user = sdata?.session?.user || null;
  if (user) {
    const { data: u, error: ue } = await supabase.auth.getUser();
    if (!ue && u?.user) user = u.user;
    else if (ue && (ue.status === 401 || ue.status === 403)) user = null; // token really invalid; other errors (offline) keep the session
  }
  if (epoch !== authEpoch) return;
  if (!user) { loggedIn = false; renderLogin(); return; }
  currentUser = user;
  loggedIn = true;
  try {
    await ensureProfileAndTree(user);
    await resolveJoinState(user);
    if (!state.joined && await showPendingInvite(user)) return;
    if (!state.joined && await phoneConflictStep(user)) return;
    if (!state.joined && await needsClaimStep(user)) { await renderClaimStep(); return; }
    await loadProductionState(user);
    render();
  } catch (e) { console.error(e); toast('Could not load your family data: ' + e.message); render(); }
}
// safety net: if the "Signing you in..." screen is still there after 15s and nobody is logged in, show the login page
setInterval(() => { if (!loggedIn && !bootRunning && document.getElementById("bootLoader")) renderLogin(); }, 15000);

/* ---------------- join someone's tree: preview -> request -> (pending: add only) -> approve / reject ---------------- */
async function resolveJoinState(user) {
  state.joined = null; state.joinNotice = null;
  let data = null;
  try { const r = await supabase.rpc("my_join_state"); if (!r.error) data = r.data; } catch (e) { logErr("my_join_state", e); }
  if (!data) return; // SQL not installed yet, or never asked to join -> normal behaviour
  if (data.status === "pending" || data.status === "approved") {
    state.joined = { requestId: data.request_id, treeId: data.tree_id, personId: data.person_id, status: data.status, treeName: data.tree_name, known: new Set(), knownRels: new Set() };
    state.treeId = data.tree_id;
    if (data.status === "pending") startJoinPoll();
  } else if (data.status === "rejected" && localStorage.getItem("ft_join_rej_" + data.request_id) !== "1") {
    state.joinNotice = { requestId: data.request_id, treeName: data.tree_name };
  }
}
let joinPoll = null;
/* While pending, check every 30s so the member sees the decision without logging in again. */
function startJoinPoll() {
  if (joinPoll) return;
  joinPoll = setInterval(async () => {
    if (!state.joined || state.joined.status !== "pending" || !currentUser) { clearInterval(joinPoll); joinPoll = null; return; }
    try {
      const r = await supabase.rpc("my_join_state"); const s = r.data && r.data.status;
      if (s && s !== "pending") { clearInterval(joinPoll); joinPoll = null; toast(s === "approved" ? "Aapki join request approve ho gayi!" : "Aapki join request reject ho gayi"); bootAuthenticatedApp(); }
    } catch (e) { logErr("join block", e); }
  }, 30000);
}
function joinBannerHTML() {
  if (!state.joined || state.joined.status !== "pending") return "";
  return `<div class="card" style="margin-bottom:14px;border-left:4px solid var(--gold,#e0a526)"><b>⏳ Join request pending</b> — ${esc(state.joined.treeName || "is tree")} ke admin ka approval baaki hai.<br>
    <span class="muted" style="font-size:13px">Abhi aap sirf <b>naye profiles add</b> kar sakte ho. Purane profiles edit/delete nahi ho sakte. Approve hone par edit bhi kar paoge. Agar request reject hui to aapke add kiye saare profiles bhi hata diye jayenge.</span>
    <div style="margin-top:8px"><button class="ghost" onclick="cancelJoin()">Request cancel karo</button></div></div>`;
}
async function cancelJoin() {
  if (!state.joined) return;
  if (!confirm("Request cancel karne par aapke add kiye hue naye profiles bhi hat jayenge. Cancel karein?")) return;
  const { error } = await supabase.rpc("cancel_join_request", { p_request_id: state.joined.requestId });
  if (error) { toast(error.message); return; }
  toast("Request cancel ho gayi");
  location.hash = "home"; bootAuthenticatedApp();
}
function previewTreeHTML(d, focusId) {
  const ppl = d.persons || [], rels = d.relationships || [];
  const gen = Object.fromEntries(ppl.map(p => [p.id, 0]));
  for (let i = 0; i < 40; i++) {
    let ch = false;
    rels.forEach(r => {
      if (!(r.person_a_id in gen) || !(r.person_b_id in gen)) return;
      if (r.relationship_type === "parent") { if (gen[r.person_b_id] < gen[r.person_a_id] + 1) { gen[r.person_b_id] = gen[r.person_a_id] + 1; ch = true; } }
      else if (r.relationship_type === "spouse") { const m = Math.max(gen[r.person_a_id], gen[r.person_b_id]); if (gen[r.person_a_id] !== m || gen[r.person_b_id] !== m) { gen[r.person_a_id] = gen[r.person_b_id] = m; ch = true; } }
    });
    if (!ch) break;
  }
  const rows = {};
  ppl.forEach(p => (rows[gen[p.id]] ||= []).push(p));
  return Object.keys(rows).map(Number).sort((a, b) => a - b).map(g => `<div class="jp-row"><div class="jp-label">Generation ${g + 1}</div><div class="jp-chips">${rows[g].map(p =>
    `<span class="jp-chip${p.id === focusId ? " focus" : ""}">${esc(p.full_name || "?")}${p.birth_year ? ` <small>${esc(p.birth_year)}</small>` : ""}${p.id === focusId ? " 👈" : ""}</span>`).join("")}</div></div>`).join("");
}
async function openJoinPreview(personId) {
  const { data: d, error } = await supabase.rpc("join_preview", { p_person_id: personId });
  if (error) { toast(/join_preview|function|schema cache/i.test(error.message) ? "Run supabase-join-tree.sql in Supabase first" : error.message); return; }
  const adm = (d.admins || []).map(a => `<div class="row"><span>${esc(a.name)}</span><span class="badge ${a.role === "owner" ? "sage" : "plum"}">${a.role === "owner" ? "Owner" : "Admin"}</span></div>`).join("") || "<p class='muted'>No admins listed.</p>";
  const ov = document.createElement("div"); ov.className = "modal-overlay"; ov.id = "joinPreview";
  ov.innerHTML = `<div class="modal-card"><div class="modal-head"><h3>🌳 ${esc(d.tree_name || "Family tree")}</h3><button class="ghost" onclick="closeJoinPreview()">✕</button></div>
    <div class="modal-body">
      <p class="muted" style="margin:0">Ye tree dekhiye. Agar isme aap hain (👈), to join request bhejiye. Sirf naam/saal dikhaye ja rahe hain — phone/email nahi.</p>
      <div class="card" style="padding:12px"><h4 style="margin:0 0 6px">Tree Admins</h4>${adm}</div>
      <div>${previewTreeHTML(d, d.focus_person_id) || "<p class='muted'>Tree khali hai.</p>"}</div>
    </div>
    <div class="modal-foot">
      <button class="ghost" onclick="closeJoinPreview()">Wapas</button>
      <button class="secondary" onclick="sendJoinRequest('${esc(d.tree_id)}', null)">Mera profile isme nahi — naya banao</button>
      <button class="primary" onclick="sendJoinRequest('${esc(d.tree_id)}', '${esc(d.focus_person_id)}')">✅ Ye main hu — Join karo</button>
    </div></div>`;
  document.body.appendChild(ov);
}
function closeJoinPreview() { document.getElementById("joinPreview")?.remove(); }
async function sendJoinRequest(treeId, personId) {
  const { error } = await supabase.rpc("request_join_tree", { p_tree_id: treeId, p_person_id: personId });
  if (error) {
    // A claimed profile can't be taken over with another email. Joining with a new profile is the safe route; an admin approves it.
    toast(/already belongs/i.test(error.message) ? "Ye profile pehle se claimed hai. \"Naya banao\" se join karo; admin approve karega to aap bhi admin ban jaoge." : error.message);
    return;
  }
  closeJoinPreview();
  toast("Join request bhej di gayi. Approval tak aap naye profiles add kar sakte hain.");
  location.hash = "tree"; bootAuthenticatedApp();
}
async function approveJoin(requestId) {
  if (!confirm("Approve karne par ye person is tree ka ADMIN ban jayega (profiles add aur edit kar sakega, aur doosre admin ko hata bhi sakega). Sirf tab approve karo jab aap isse jaante ho. Approve karein?")) return;
  const { error } = await supabase.rpc("approve_join_request", { p_request_id: requestId });
  if (error) { toast(error.message); return; }
  toast("Approved. Ye person ab tree admin hai.");
  try { await loadProductionState(currentUser); } catch (e) { console.error(e); }
  render();
}
async function rejectJoin(requestId, added) {
  if (!confirm(`Reject karne par is person ke add kiye ${added || 0} profile(s) aur unke links bhi hat jayenge. Reject karein?`)) return;
  const { data, error } = await supabase.rpc("reject_join_request", { p_request_id: requestId });
  if (error) { toast(error.message); return; }
  toast(`Rejected. ${data?.profiles_removed ?? 0} profile(s) hata diye gaye.`);
  try { await loadProductionState(currentUser); } catch (e) { console.error(e); }
  render();
}

/* ---------------- invite link for an unclaimed profile (admin optional) ---------------- */
/* An owner/admin picks an unclaimed profile in People and chooses "Admin bhi banao" or "Sirf member".
   The link is  <site>/?invite=TOKEN  (single-use, expires, hashed in the DB). It is stashed in localStorage on page load because the
   login redirect drops the URL; after sign-in the person sees a confirm screen and the server links them to exactly that profile. */
const INVITE_KEY = "ft_invite_token";
function canInviteProfile(p) { return !!supabase && !!currentUser && !!p && p.status === "unclaimed" && !p.claimed_by && !p.external && !treeViewing && canEditTree(); }
let inviteDraftPerson = null;
function openProfileInvite(id) {
  const p = personById(id);
  if (!canInviteProfile(p)) { toast("Sirf tree owner/admin unclaimed profile ka invite bana sakte hain"); return; }
  inviteDraftPerson = p.id;
  document.getElementById("inviteModal")?.remove();
  const ov = document.createElement("div"); ov.className = "modal-overlay"; ov.id = "inviteModal";
  ov.innerHTML = `<div class="modal-card"><div class="modal-head"><h3>🔗 Invite link — ${esc(p.name)}</h3><button class="ghost" onclick="closeProfileInvite()">✕</button></div>
    <div class="modal-body" id="inviteBody">
      <p class="muted" style="margin:0">Ye link jisko bhejoge, wo login karke <b>${esc(p.name)}</b> wali profile apni bana lega. Link ek hi baar chalega.</p>
      <label class="card" style="display:flex;gap:10px;align-items:flex-start;padding:12px;cursor:pointer"><input type="radio" name="invAdmin" value="0" checked style="margin-top:4px">
        <span><b>Sirf member</b><br><span class="muted" style="font-size:12.5px">Profile uski ho jayegi. Wo profiles add/edit kar sakta hai, par admin manage, join approve ya invite nahi bana sakta.</span></span></label>
      <label class="card" style="display:flex;gap:10px;align-items:flex-start;padding:12px;cursor:pointer"><input type="radio" name="invAdmin" value="1" style="margin-top:4px">
        <span><b>Admin bhi banao</b><br><span class="muted" style="font-size:12.5px">Profile uski ho jayegi aur wo tree ka <b>admin</b> banega: add/edit, join requests approve, doosre admin add/remove aur invite links.</span></span></label>
      <div class="field"><label>Link kitne din chale</label><select id="invDays"><option value="1">1 din</option><option value="7" selected>7 din</option><option value="30">30 din</option></select></div>
    </div>
    <div class="modal-foot"><button class="ghost" onclick="closeProfileInvite()">Cancel</button><button class="primary" onclick="generateProfileInvite()">Link banao</button></div></div>`;
  document.body.appendChild(ov);
}
function closeProfileInvite() { document.getElementById("inviteModal")?.remove(); }
let inviteWaUrl = "";
function openProfileInviteWhatsApp() { if (inviteWaUrl) openExternalUrl(inviteWaUrl).catch(() => toast("WhatsApp nahi khul paya - Copy link karke bhejo")); }
async function generateProfileInvite() {
  const p = personById(inviteDraftPerson);
  if (!p) return;
  const makeAdmin = document.querySelector('input[name="invAdmin"]:checked')?.value === "1";
  const days = Number(document.getElementById("invDays")?.value) || 7;
  if (makeAdmin && !confirm(`${p.name} wali profile jo bhi is link se kholega wo tree ka ADMIN ban jayega. Sirf usi ko bhejo jise aap jaante ho. Continue?`)) return;
  const { data, error } = await supabase.rpc("create_profile_invite", { p_person_id: p.id, p_make_admin: makeAdmin, p_days: days });
  if (error) { toast(/create_profile_invite|function|schema cache/i.test(error.message) ? "Run supabase-profile-invite.sql in Supabase first" : error.message); return; }
  const link = `${location.origin}${location.pathname}?invite=${data.token}`;
  inviteWaUrl = `https://wa.me/?text=${encodeURIComponent(`👋 Hi!\nआपको FamilyTree में शामिल होने के लिए आमंत्रित किया गया है।\n\n✅ अपना पारिवारिक वृक्ष बनाएं\n✅ परिवार के सदस्यों को जोड़ें\n✅ यादें, फोटो और जानकारी सुरक्षित रखें\n✅ कहीं से भी, कभी भी एक्सेस करें\n\n(${p.name} की प्रोफ़ाइल तैयार है)\nFamilyTree खोलें 👉 ${link}`)}`;
  const body = document.getElementById("inviteBody"), foot = document.querySelector("#inviteModal .modal-foot");
  if (!body || !foot) return;
  body.innerHTML = `<p style="margin:0">✅ Link ready — <b>${data.make_admin ? "Admin bhi banega" : "Sirf member banega"}</b>.</p>
    <input id="inviteLinkText" readonly value="${esc(link)}" onclick="this.select()" style="width:100%">
    <p class="muted" style="font-size:12.5px;margin:0">Valid till ${esc(fmtDate(data.expires_at))}, sirf ek baar chalega. Ye link dobara nahi dikhega, aur naya link banane par purana band ho jayega.</p>`;
  foot.innerHTML = `<button class="ghost" onclick="revokeProfileInvite('${esc(p.id)}')">Link band karo</button><button type="button" class="secondary" onclick="openProfileInviteWhatsApp()">WhatsApp</button><button class="primary" onclick="copyProfileInvite()">Copy link</button>`;
}
async function copyProfileInvite() {
  const t = document.getElementById("inviteLinkText")?.value || "";
  try { await navigator.clipboard.writeText(t); toast("Link copy ho gaya"); } catch (e) { document.getElementById("inviteLinkText")?.select(); toast("Link select karke copy karo"); }
}
async function revokeProfileInvite(personId) {
  const { error } = await supabase.rpc("revoke_profile_invite", { p_person_id: personId });
  closeProfileInvite();
  toast(error ? error.message : "Link band ho gaya");
}
/* Receiver side */
async function showPendingInvite(user) {
  const token = localStorage.getItem(INVITE_KEY);
  if (!token) return false;
  const { data: d, error } = await supabase.rpc("peek_profile_invite", { p_token: token });
  if (error) {
    if (/peek_profile_invite|function|schema cache/i.test(error.message)) { toast("Run supabase-profile-invite.sql in Supabase first"); return false; }
    localStorage.removeItem(INVITE_KEY);
    toast(/expired|invalid/i.test(error.message) ? "Ye invite link expire ho gaya ya band hai. Bhejne wale se naya link maango." : error.message);
    return false;
  }
  const invitePhoto = d.person_avatar_url
    ? `<img src="${esc(d.person_avatar_url)}" alt="${esc(d.person_name)}" style="width:104px;height:104px;border-radius:50%;object-fit:cover;border:3px solid var(--accent,#8b5cf6)">`
    : `<div style="width:104px;height:104px;border-radius:50%;display:grid;place-items:center;background:var(--surface-2,#eee8f5);color:var(--text,#514568);font-size:34px;font-weight:700;border:3px solid var(--accent,#8b5cf6)">${esc((d.person_name || "?").trim().split(/\\s+/).slice(0,2).map(x => x[0] || "").join("").toUpperCase())}</div>`;
  const familyLine = [
    d.father_name ? `Father: ${esc(d.father_name)}` : "",
    d.husband_name ? `Husband: ${esc(d.husband_name)}` : ""
  ].filter(Boolean).join(" · ");
  document.getElementById("app").innerHTML = `<main class="login"><section class="login-card" style="max-width:520px;text-align:center">
    <div class="eyebrow">Family invite</div>
    <h1 style="font-size:26px;margin-bottom:18px">🌳 ${esc(d.tree_name || "Family tree")}</h1>
    <div style="display:flex;flex-direction:column;align-items:center;gap:10px;padding:12px 0 18px">
      ${invitePhoto}
      <h2 style="font-size:22px;margin:2px 0 0">${esc(d.person_name || "Family member")}</h2>
      ${familyLine ? `<p class="muted" style="margin:0;font-size:14px">${familyLine}</p>` : ""}
      <p class="muted" style="margin:0;font-size:13px">Invited by ${esc(d.invited_by || "A family member")}</p>
    </div>
    <div class="card" style="margin:8px 0 14px;text-align:left"><b>Accept karne par:</b><br><span class="muted" style="font-size:13.5px">• Ye profile aapki ho jayegi<br>• ${d.make_admin ? "Aap is tree ke <b>admin</b> banoge (add/edit, join approve, admin manage, invite)" : "Aap tree ke <b>member</b> banoge (profiles add/edit kar sakoge)"}</span></div>
    <button class="primary full" onclick="acceptProfileInvite()">✅ Accept</button>
    <button class="ghost full" style="margin-top:8px" onclick="declineProfileInvite()">Abhi nahi</button>
    <button class="ghost full" style="margin-top:8px" onclick="logout()">Logout</button>
  </section></main>`;
  return true;
}
async function acceptProfileInvite() {
  const token = localStorage.getItem(INVITE_KEY);
  if (!token) { bootAuthenticatedApp(); return; }
  const { data, error } = await supabase.rpc("accept_profile_invite", { p_token: token });
  if (error) {
    toast(error.message);
    if (/expired|invalid|no longer|already/i.test(error.message)) { localStorage.removeItem(INVITE_KEY); setTimeout(bootAuthenticatedApp, 1200); }
    return;
  }
  localStorage.removeItem(INVITE_KEY);
  toast(data && data.admin ? "Profile aapki ho gayi. Ab aap is tree ke admin hain." : "Profile aapki ho gayi. Ab aap is tree ke member hain.");
  location.hash = "tree"; bootAuthenticatedApp();
}
function declineProfileInvite() { localStorage.removeItem(INVITE_KEY); bootAuthenticatedApp(); }

/* ---------------- first-login: find & claim a profile someone already made ---------------- */
let skipClaimSearch = false;
async function needsClaimStep(user) {
  if (skipClaimSearch) return false;
  const { data: mine, error } = await supabase.from('persons').select('id').eq('claimed_by', user.id).limit(1);
  if (error) { console.warn('claim check failed', error); return false; }
  if (mine && mine.length) return false;
  const { data: tree } = await supabase.from('family_trees').select('id').eq('owner_id', user.id).limit(1).maybeSingle();
  if (tree) {
    const { data: tm } = await supabase.from('tree_members').select('person_id').eq('tree_id', tree.id).limit(1);
    if (tm && tm.length) return false; // existing user who already has people in their tree
  }
  return true;
}
async function renderClaimStep() {
  let pending = [];
  try { const r = await supabase.rpc('my_pending_claims'); pending = r.error ? [] : (r.data || []); } catch (e) { logErr("my_pending_claims", e); }
  const f = (id, label, ph, extra = '') => `<div class="field"><label>${label}</label><input id="${id}" placeholder="${ph}" autocomplete="off" ${extra} onkeydown="if(event.key==='Enter'){event.preventDefault();runClaimSearch()}"></div>`;
  document.getElementById('app').innerHTML = `<main class="login"><section class="login-card" style="max-width:560px">
    <div class="eyebrow">Welcome</div>
    <h1 style="font-size:28px">Is your profile already made by someone?</h1>
    <p class="muted">A relative may already have added you to the family tree. Search below, tap <b>"Ye main hu"</b> to see that tree and its admins, then send a join request.</p>
    ${state.joinNotice ? `<div class="card" style="margin:12px 0;border-left:4px solid #c0392b"><b>Aapki join request reject ho gayi</b> (${esc(state.joinNotice.treeName || "tree")}). Us request ke saath add kiye profiles hata diye gaye hain. Aap dobara search kar sakte hain ya naya profile bana sakte hain.<br><button class="ghost" style="margin-top:6px" onclick="ackJoinRejected()">Theek hai</button></div>` : ""}
    ${pending.length ? `<div class="card" style="margin:12px 0"><h3>Waiting for approval</h3>${pending.map(r => `<div class="row"><span><b>${esc(r.person_name)}</b><br><span class="muted" style="font-size:12.5px">The person who added this profile must approve your request.</span></span><button class="ghost" onclick="cancelClaim('${esc(r.request_id)}')">Cancel</button></div>`).join('')}</div>` : ''}
    <div class="form" style="margin-top:10px">
      ${f('clName', 'Your name *', 'e.g. Pooja Sharma', `value="${esc(state.account?.name || '')}"`)}
      ${f('clFather', "Father's name", 'Optional')}
      ${f('clMother', "Mother's name", 'Optional')}
      ${f('clSpouse', 'Husband / Wife name', 'Optional')}
      ${f('clSibling', 'Brother / Sister name', 'Optional')}
      <button class="primary" onclick="runClaimSearch()">🔎 Search profile</button>
    </div>
    <div id="clResults" style="margin-top:14px"></div>
    <hr class="divider">
    <div class="card" style="margin:0 0 12px"><h3 style="margin-top:0">Transfer code hai?</h3>
      <p class="muted" style="font-size:12.5px;margin:0 0 8px">Agar kisi ne apna profile aapko transfer kiya hai, uska code yahan daaliye.</p>
      <div style="display:flex;gap:8px"><input id="trCode" placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off" style="flex:1" onkeydown="if(event.key==='Enter'){event.preventDefault();redeemTransferCode()}"><button class="secondary" onclick="redeemTransferCode()">Use code</button></div>
    </div>
    <button class="ghost full" onclick="startFreshProfile()">Not found — create a new profile</button>
    <button class="ghost full" style="margin-top:8px" onclick="logout()">Logout</button>
  </section></main>`;
}
async function runClaimSearch() {
  const v = id => document.getElementById(id)?.value.trim() || null;
  const name = v('clName');
  const box = document.getElementById('clResults');
  if (!name || name.length < 3) { toast('Enter at least 3 letters of your name'); return; }
  box.innerHTML = '<p class="muted">Searching…</p>';
  const { data, error } = await supabase.rpc('search_unclaimed_profiles', { p_name: name, p_father: v('clFather'), p_mother: v('clMother'), p_spouse: v('clSpouse'), p_sibling: v('clSibling') });
  if (error) { box.innerHTML = `<p class="muted">${/search_unclaimed_profiles|function|schema cache/i.test(error.message) ? 'Run claim-existing-profile.sql in Supabase first' : esc(error.message)}</p>`; return; }
  if (!data || !data.length) { box.innerHTML = '<p class="muted">No matching profile found. Try fewer fields, or create a new profile.</p>'; return; }
  box.innerHTML = data.map(r => `<div class="row"><span><b>${esc(r.full_name)}</b> <span class="muted" style="font-size:12.5px">${esc(r.person_code || '')}</span><br>
    <span class="muted" style="font-size:12.5px">${[r.birth_year ? 'Born ' + r.birth_year : '', r.current_place || '', r.added_by_name ? 'Added by ' + r.added_by_name : ''].filter(Boolean).map(esc).join(' · ')}</span></span>
    <button class="primary" onclick="openJoinPreview('${esc(r.person_id)}')">Ye main hu →</button></div>`).join('');
}
function ackJoinRejected() { if (state.joinNotice) localStorage.setItem("ft_join_rej_" + state.joinNotice.requestId, "1"); state.joinNotice = null; renderClaimStep(); }
async function requestClaim(personId) {
  const { error } = await supabase.rpc('request_profile_claim', { p_person_id: personId });
  if (error) { toast(error.message); return; }
  toast('Request sent. You will get access once they approve.');
  renderClaimStep();
}
async function cancelClaim(requestId) {
  const { error } = await supabase.rpc('cancel_profile_claim', { p_request_id: requestId });
  if (error) { toast(error.message); return; }
  renderClaimStep();
}
function startFreshProfile() { skipClaimSearch = true; bootAuthenticatedApp(); }
async function approveClaim(requestId) {
  const { error } = await supabase.rpc('approve_profile_claim', { p_request_id: requestId });
  if (error) { toast(error.message); return; }
  toast('Approved. This person can now sign in to their profile.');
  try { await loadProductionState(currentUser); } catch (e) { console.error(e); }
  render();
}
async function rejectClaim(requestId) {
  const { error } = await supabase.rpc('reject_profile_claim', { p_request_id: requestId });
  if (error) { toast(error.message); return; }
  toast('Request declined');
  try { await loadProductionState(currentUser); } catch (e) { console.error(e); }
  render();
}

async function ensureProfileAndTree(user) {
  const [profRes, treeRes] = await Promise.all([ // read both at once; each is created below only if missing
    supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
    supabase.from('family_trees').select('*').eq('owner_id', user.id).order('created_at').limit(1).maybeSingle()
  ]);
  let profile = profRes.data, error = profRes.error;
  if (error) throw error;
  if (!profile) {
    const { data, error: pe } = await supabase.from('profiles').insert({ id: user.id, display_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Family Member', email: (user.email && !isUsernameEmail(user.email)) ? user.email : null, phone: user.phone || null }).select().single();
    if (pe) throw pe; profile = data;
  }
  let tree = treeRes.data; const te = treeRes.error;
  if (te) throw te;
  if (!tree) { const { data: nt, error: ne } = await supabase.from('family_trees').insert({ name: (profile.display_name || 'My') + " Family Tree", owner_id: user.id }).select().single(); if (ne) throw ne; tree = nt; }
  state.account = { name: profile.display_name || 'Family Member', email: profile.email || (isUsernameEmail(user.email) ? '' : user.email) || '', role: 'member', profileId: user.id };
  state.treeId = tree.id;
}

async function loadJoinedState(user) {
  const j = state.joined;
  const { data, error } = await supabase.rpc("get_joined_tree", { p_tree_id: j.treeId });
  if (error) throw error;
  j.status = data.access === "pending" ? "pending" : "approved";
  const roleById = Object.fromEntries((data.members || []).map(m => [m.person_id, m.role]));
  const people = (data.persons || []).filter(p => p.status !== "merged");
  state.people = people.map(p => {
    const mine = p.id === j.personId || p.claimed_by === user.id;
    return { id: p.id, created_at: p.created_at, personCode: p.person_code, name: p.full_name, gender: p.gender, status: p.status, dob: p.dob, mobile: p.mobile, email: p.email, avatar_url: p.avatar_url,
      me: mine, claimed_by: p.claimed_by, created_by: p.created_by, privacy: "Family only", nickname: p.nickname, showNickname: p.show_nickname, birthPlace: p.birth_place, currentPlace: p.current_place,
      lifeStatus: p.life_status, details: p.details || {}, treeRole: roleById[p.id] || "member", savedRole: roleById[p.id] || "member", external: false };
  });
  const ids = new Set(state.people.map(p => p.id));
  state.relationships = (data.relationships || []).filter(r => ids.has(r.person_a_id) && ids.has(r.person_b_id))
    .map(r => ({ id: r.id, from: r.person_a_id, to: r.person_b_id, type: r.relationship_type, status: r.status, tree_id: r.tree_id }));
  j.known = new Set(state.people.map(p => p.id));
  j.knownRels = new Set(state.relationships.map(r => r.id));
  state.account.role = "member";
  state.posts = []; state.events = []; state.mergeRequests = []; state.connections = [];
  if (j.status === "approved") { // approved member/admin of this tree: show its Family Wall and Events too (skipped if the database does not allow it)
    try {
      const [pr, er] = await Promise.all([
        supabase.from("posts").select("*").eq("tree_id", j.treeId).order("created_at", { ascending: false }).limit(100),
        supabase.from("events").select("*").eq("tree_id", j.treeId).order("event_date").limit(100)
      ]);
      if (pr.error) logErr("joined posts", pr.error); else state.posts = (pr.data || []).map(p => ({ id: p.id, author: p.author_profile_id === user.id ? state.account.name : "Family Member", text: p.body || "", likes: 0, comments: 0, author_profile_id: p.author_profile_id }));
      if (er.error) logErr("joined events", er.error); else state.events = (er.data || []).map(e => ({ id: e.id, emoji: "🎉", title: e.title, sub: e.event_date + " · " + e.event_type, date: e.event_date, type: e.event_type }));
    } catch (e) { logErr("joined wall/events", e); }
  }
  try { await loadSupportTickets(user); } catch (e) { state.tickets = []; }
  state.incomingClaims = []; state.incoming = []; state.incomingJoins = []; state.adminNotes = [];
  activeTicketId = null;
  if (!state.people.some(p => p.me) && state.people[0]) state.people[0].me = true; // never leave the UI without a "me" card
}

async function loadProductionState(user) {
  treeViewing = null;
  if (state.joined) return loadJoinedState(user);
  const treeId = state.treeId;
  // Everything below that does not depend on the member list starts NOW, in parallel (was: one after another).
  const pre = Promise.all([
    supabase.from('posts').select('*').eq('tree_id', treeId).order('created_at',{ascending:false}).limit(100),
    supabase.from('events').select('*').eq('tree_id', treeId).order('event_date').limit(100),
    supabase.from('merge_requests').select('*').order('created_at',{ascending:false}).limit(100),
    supabase.from('connection_requests').select('*').eq('tree_id', treeId).order('created_at',{ascending:false}),
    supabase.from('support_staff').select('profile_id').eq('profile_id', user.id).eq('active',true).maybeSingle(),
    supabase.from('admin_roles').select('role').eq('profile_id', user.id).limit(1).maybeSingle(),
    supabase.from('relationships').select('*').eq('tree_id', treeId),
    Promise.resolve(supabase.rpc('family_one_hop', { p_tree_id: treeId })).catch(e => ({ data: null, error: e })),
    Promise.resolve(supabase.rpc('my_incoming_claims')).catch(() => ({ error: true })),
    Promise.resolve(supabase.rpc('my_incoming_connections')).catch(() => ({ error: true })),
    Promise.resolve(supabase.rpc('my_incoming_join_requests')).catch(() => ({ error: true })),
    loadSupportTickets(user).catch(e => { logErr('loadSupportTickets', e); state.tickets = []; }),
    loadAdminNotes(user),
    Promise.resolve(supabase.rpc('is_main_admin')).catch(() => ({ data: false }))
  ]);
  pre.catch(() => {}); // errors are re-thrown where the results are used below
  /* The tree owner used to see FEWER members than an admin of the same tree (195 vs 316): the owner read tree_members / persons
     straight from the tables, where row-level security (and one huge .in(...) URL) can hide rows, while an admin reads the whole
     tree through the security-definer get_joined_tree() function. Now the owner reads both ways and merges them. */
  const treeRpcP = Promise.resolve(supabase.rpc('get_joined_tree', { p_tree_id: treeId })).catch(e => ({ data: null, error: e }));
  const { data: members, error: me } = await supabase.from('tree_members').select('person_id, role').eq('tree_id', treeId); if (me) throw me;
  const treeRpc = await treeRpcP;
  if (treeRpc.error) logErr('get_joined_tree (owner view)', treeRpc.error);
  const rpcTree = treeRpc.error ? null : treeRpc.data;
  const memberRows = [...(members || [])];
  if (rpcTree) { const seen = new Set(memberRows.map(x => x.person_id)); (rpcTree.members || []).forEach(m => { if (!seen.has(m.person_id)) { memberRows.push({ person_id: m.person_id, role: m.role }); seen.add(m.person_id); } }); }
  const memberIds = memberRows.map(x => x.person_id);
  const memberRoleById = Object.fromEntries(memberRows.map(x => [x.person_id, x.role]));
  const rpcRels = (rpcTree && rpcTree.relationships) || [];
  let people = [];
  if (memberIds.length) {
    const byId = new Map();
    const addPeople = list => (list || []).forEach(p => { if (p && p.id && !byId.has(p.id)) byId.set(p.id, p); });
    // direct read, 80 ids per request (hundreds of ids in one .in() make the URL too long)
    let directErr = null;
    const chunks = []; for (let i = 0; i < memberIds.length; i += 80) chunks.push(memberIds.slice(i, i + 80));
    const parts = await Promise.all(chunks.map(c => supabase.from('persons').select('*').in('id', c)));
    parts.forEach(r => { if (r.error) directErr = directErr || r.error; else addPeople(r.data); });
    if (rpcTree) addPeople(rpcTree.persons);
    if (directErr && !rpcTree) throw directErr;
    people = [...byId.values()].filter(p => !(p.details && p.details.deleted) && p.status !== 'merged');
  }
  if (!people.some(p => p.claimed_by === user.id)) {
    const { data: mine, error } = await supabase.from('persons').select('*').eq('claimed_by', user.id).limit(1).maybeSingle();
    if (error) throw error;
    if (mine) { await supabase.from('tree_members').upsert({ tree_id: treeId, person_id: mine.id, added_by: user.id, role: 'owner' }, { onConflict: 'tree_id,person_id' }); people.push(mine); }
    else {
      const newPerson = { id: crypto.randomUUID(), person_code: 'P-' + Math.floor(10000 + Math.random()*89999), full_name: state.account.name, gender: null, status: 'claimed', claimed_by: user.id, created_by: user.id };
      const { data: inserted, error: ie } = await supabase.from('persons').insert(newPerson).select().single(); if (ie) throw ie;
      const { error: tmerr } = await supabase.from('tree_members').insert({ tree_id: treeId, person_id: inserted.id, added_by: user.id, role: 'owner' }); if (tmerr) throw tmerr;
      people.push(inserted);
    }
  }
  // Relatives linked from OTHER trees (e.g. a child added by the spouse in their own tree) - one hop only, read-only here.
  const [postsR, eventsR, mergesR, connsR, staffR, adminR, relR, extR, icR, incR, ijR, , , mainAdminR] = await pre;
  let extRels = [];
  try {
    const { data: ext, error: xe } = extR;
    if (!xe && ext) {
      const have = new Set(people.map(p => p.id));
      (ext.persons || []).forEach(p => { if (!have.has(p.id) && !(p.details && p.details.deleted)) { people.push({ ...p, __external: true }); have.add(p.id); } });
      extRels = ext.relationships || [];
    }
  } catch (e) { console.warn('family_one_hop unavailable', e); }
  const ids = people.map(p => p.id);
  let relationships=[]; if (ids.length) { const { data: relDirect, error } = relR; if (error) throw error; const haveRel = new Set((relDirect||[]).map(d => d.id)); const data = [...(relDirect||[]), ...rpcRels.filter(x => x && !haveRel.has(x.id))]; relationships=[...(data||[]), ...extRels.filter(x => !(data||[]).some(d => d.id === x.id))].filter(r=>{ if (r.status==='removed') { removedEdgeKeys.add(edgeKey(r.person_a_id, r.person_b_id, r.relationship_type)); return false; } return ids.includes(r.person_a_id) && ids.includes(r.person_b_id); }).map(r=>({id:r.id,from:r.person_a_id,to:r.person_b_id,type:r.relationship_type,status:r.status,tree_id:r.tree_id})); }
  const { data: posts, error: postErr } = postsR; if (postErr) throw postErr;
  const { data: events, error: eventErr } = eventsR; if (eventErr) throw eventErr;
  const { data: merges, error: mergeErr } = mergesR; if (mergeErr) throw mergeErr;
  const { data: conns, error: connErr } = connsR; if (connErr) throw connErr;
  const staff = staffR;
  const admin = adminR;
  state.account.role = admin.data?.role || (staff.data ? 'support' : 'member');
  state.account.mainAdmin = mainAdminR?.data === true;
  if (state.account.role !== 'member') startSupportPoll();
  const peopleById = Object.fromEntries(people.map(p=>[p.id,p]));
  state.people = people.map(p=>({id:p.id,created_at:p.created_at,personCode:p.person_code,name:p.full_name,gender:p.gender,status:p.status,dob:p.dob,mobile:p.mobile,email:p.email,avatar_url:p.avatar_url,me:p.claimed_by===user.id,claimed_by:p.claimed_by,created_by:p.created_by,privacy:'Family only',nickname:p.nickname,showNickname:p.show_nickname,birthPlace:p.birth_place,currentPlace:p.current_place,lifeStatus:p.life_status,details:p.details||{},treeRole:memberRoleById[p.id]||(p.claimed_by===user.id?'owner':'member'),savedRole:memberRoleById[p.id],external:!!p.__external}));
  state.relationships=relationships;
  try { // the user confirmed an email change from the link we sent -> now sync card + profile with the new login email
    const pend = JSON.parse(localStorage.getItem("ft_pending_email") || "null");
    if (pend && pend.uid === user.id && user.email && user.email.toLowerCase() === pend.email) {
      const mine = state.people.find(x => x.me); if (mine) mine.email = pend.email;
      state.account.email = pend.email;
      await supabase.from("profiles").update({ email: pend.email }).eq("id", user.id);
      localStorage.removeItem("ft_pending_email");
      save();
    }
  } catch (e) { console.warn("email sync failed", e); }
  if (syncSpouseParents()) save();
  state.posts=(posts||[]).map(p=>({id:p.id,author:p.author_profile_id===user.id?state.account.name:'Family Member',text:p.body||'',likes:0,comments:0,author_profile_id:p.author_profile_id}));
  state.events=(events||[]).map(e=>({id:e.id,emoji:'🎉',title:e.title,sub:e.event_date + ' · ' + e.event_type,date:e.event_date,type:e.event_type}));
  state.mergeRequests=(merges||[]).map(r=>({id:r.id,a:peopleById[r.source_person_id]?.full_name||r.source_person_id,b:peopleById[r.target_person_id]?.full_name||r.target_person_id,keptId:r.target_person_id,removedId:r.source_person_id,status:r.status==='completed'?'Merged':'Pending'}));
  state.connections=(conns||[]).map(c=>({id:c.id,name:peopleById[c.person_id]?.full_name||'Family member',relation:peopleById[c.person_id]?deriveRelationship(people.find(p=>p.claimed_by===user.id)?.id,c.person_id).label:'Family member',status:c.status==='approved'?'connected':'pending',requestId:c.id}));
  if (isStaff()) { const w = state.tickets.filter(t => t.needsReply).length; if (w) setTimeout(() => toast(`${w} support ticket(s) reply ka intezaar kar rahe hain`), 1200); }
  activeTicketId=state.tickets[0]?.id||null;
  state.incomingClaims = icR.error ? [] : (icR.data || []);
  state.incoming = incR.error ? [] : (incR.data || []);
  state.incomingJoins = ijR.error ? [] : (ijR.data || []);
  loadFriends().then(() => { if (friendRequestCount()) render(); }).catch(e => logErr("loadFriends", e));   // menu count; not awaited so login stays fast
  markPersonsPersisted();
  startNotifPoll();
  initNativePush();
  initWebPush();
  if (state.incomingJoins.length) setTimeout(() => toast(`${state.incomingJoins.length} naye member tree join karna chahte hain — Connections & Sharing mein dekhein`), 900);
  if (state.incoming.length) setTimeout(() => toast(`You have ${state.incoming.length} connection request${state.incoming.length === 1 ? "" : "s"} — see Connections & Sharing`), 600);
}

supabase?.auth.onAuthStateChange((event, session) => {
  if (event === 'SIGNED_OUT') { loggedIn = false; renderLogin(); return; }
  if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && session?.user) {
    // boot only when we are not already logged in as this user (SIGNED_IN also fires on tab refocus)
    if (!(loggedIn && currentUser?.id === session.user.id)) setTimeout(bootAuthenticatedApp, 0);
  }
  if ((event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') && session?.user) currentUser = session.user; // no full reload on every token refresh
});

/* An invite link is /?invite=TOKEN (or #invite=TOKEN). Keep the token, then clean the URL so it is not left in history. */
try {
  const sp = new URLSearchParams(location.search), hp = new URLSearchParams(location.hash.replace(/^#/, ""));
  const tk = sp.get("invite") || hp.get("invite");
  if (tk && /^[0-9a-f]{32,128}$/i.test(tk)) {
    localStorage.setItem(INVITE_KEY, tk);
    sp.delete("invite"); hp.delete("invite");
    const q = sp.toString(), h = hp.toString();
    history.replaceState(null, "", location.pathname + (q ? "?" + q : "") + (h ? "#" + h : ""));
  }
} catch (e) { console.warn("invite link parse failed", e); }

bootAuthenticatedApp();

/* Android app: Google login finishes in the phone's browser and returns here through com.sharma.familytree://login-callback */
try {
  const AppPlugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (AppPlugin && isNativeApp()) {
    const onUrl = async url => {
      try { if (await handleNativeAuthUrl(url)) bootAuthenticatedApp(); }
      catch (e) { toast("Google login failed: " + e.message); }
    };
    AppPlugin.addListener("appUrlOpen", e => onUrl(e && e.url));
    if (AppPlugin.getLaunchUrl) AppPlugin.getLaunchUrl().then(r => r && r.url && onUrl(r.url)).catch(() => {});
  }
} catch (e) { console.warn("native login listener failed", e); }
